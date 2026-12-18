import { parse } from 'csv-parse/sync';
import readXlsxFile from 'read-excel-file/node';
import type { BookCover, BookImport, BookLang, BookScript, Category, Prisma, PrismaClient, Tx } from '@kb/db';
import type { Params } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { normalizeBarcode } from './barcode.ts';
import { bookByBarcode, type BookInput, createBook, findTwin, guessScript, listCategories, parseAuthors, parseTitle } from './books.ts';
import { AppError, type ErrorKey, notFound } from './errors.ts';
import { parsePrice, parseQuantity, putOffer, requireShop } from './offers.ts';
import { enqueue } from './outbox.ts';
import { searchKey } from './search-key.ts';

export const MAX_IMPORT_SIZE = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
const MAX_UNPACKED = 80 * 1024 * 1024;

const COLUMNS = {
  barcode: ['Shtrix-kod', 'ISBN', 'Barcode', 'Штрих-код'],
  title: ['Nomi', 'Nom', 'Kitob nomi', 'Название', 'Наименование'],
  authors: ['Muallif', 'Muallifi', 'Mualliflar', 'Автор', 'Авторы'],
  price: ['Narxi', 'Narx', 'Цена'],
  quantity: ['Soni', 'Son', 'Qoldiq', 'Количество', 'Остаток'],
  lang: ['Tili', 'Til', 'Язык'],
  script: ['Yozuvi', 'Yozuv', 'Письменность', 'Алфавит'],
  category: ['Bo‘limi', 'Bo‘lim', 'Раздел', 'Категория'],
  publisher: ['Nashriyot', 'Nashriyoti', 'Издательство'],
  year: ['Yili', 'Yil', 'Год'],
  pages: ['Betlar soni', 'Bet soni', 'Bet', 'Страниц', 'Страницы'],
  cover: ['Muqovasi', 'Muqova', 'Обложка', 'Переплёт'],
  description: ['Tavsif', 'Описание'],
  condition: ['Holati', 'Holat', 'Состояние'],
} as const;
type Column = keyof typeof COLUMNS;

const table = <T extends string>(values: Record<T, string[]>) =>
  new Map(Object.entries<string[]>(values).flatMap(([value, names]) => names.map((n) => [searchKey(n), value as T] as const)));
const LANGS = table<BookLang>({
  uz: ['uz', 'o‘zbek', 'o‘zbekcha', 'o‘zbek tili', 'узбекский'], ru: ['ru', 'rus', 'ruscha', 'rus tili', 'русский'],
  en: ['en', 'ingliz', 'inglizcha', 'ingliz tili', 'английский'], qr: ['qr', 'qoraqalpoq', 'qoraqalpoqcha', 'каракалпакский'], other: ['boshqa', 'другой'],
});
const SCRIPTS = table<BookScript>({ LATIN: ['lotin', 'lotincha', 'латиница'], CYRILLIC: ['kirill', 'kirillcha', 'krill', 'кириллица'], OTHER: ['boshqa', 'другой'] });
const COVERS = table<BookCover>({ HARD: ['qattiq', 'твёрдый', 'твёрдая'], SOFT: ['yumshoq', 'мягкий', 'мягкая'] });
const NEW_WORDS = new Set(['yangi', 'новый', 'новая', 'new'].map(searchKey));

/** Siqilgan fayl ochilganda xotirani to'ldirib yubormasligi uchun, hajmi ochishdan oldin ZIP ro'yxatidan o'qiladi. */
function unpackedSize(zip: Buffer): number {
  const mark = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let total = 0;
  for (let at = zip.indexOf(mark); at >= 0 && at + 28 <= zip.length; at = zip.indexOf(mark, at + 4)) total += zip.readUInt32LE(at + 24);
  return total;
}

export async function readTable(file: Buffer): Promise<string[][]> {
  if (file.length > MAX_IMPORT_SIZE) throw new AppError('err.importSize');
  const cell = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();
  try {
    if (file.subarray(0, 2).toString('latin1') === 'PK') {
      if (unpackedSize(file) > MAX_UNPACKED) throw new Error('zip');
      return ((await readXlsxFile(file))[0]?.data ?? []).map((row) => row.map(cell));
    }
    // Excel CSV ni ko'pincha UTF-8 emas, windows-1251 da saqlaydi.
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file);
    } catch {
      text = new TextDecoder('windows-1251').decode(file);
    }
    if (text.includes('\0')) throw new Error('binary');
    const rows = parse(text, { bom: true, delimiter: [';', ',', '\t'], relax_column_count: true, relax_quotes: true, skip_empty_lines: false }) as string[][];
    return rows.map((row) => row.map(cell));
  } catch {
    throw new AppError('err.importFile');
  }
}

function findColumns(header: string[]): Map<Column, number> {
  const found = new Map<Column, number>();
  const titles = header.map(searchKey);
  for (const [column, names] of Object.entries(COLUMNS) as [Column, readonly string[]][]) {
    const keys = names.map(searchKey);
    const exact = titles.findIndex((title) => keys.includes(title));
    const index = exact >= 0 ? exact : titles.findIndex((title) => keys.some((k) => title.startsWith(`${k} `)));
    if (index >= 0) found.set(column, index);
  }
  return found;
}

export interface ImportRow {
  row: number;
  book: Partial<BookInput> & { barcode: string | null };
  price: number;
  quantity: number;
}
export interface ImportError {
  row: number;
  key: ErrorKey;
  params?: Params;
}

/** Bo'sh katak null, chegaradan chiqqan yoki raqam bo'lmagani NaN. */
const numberIn = (text: string, min: number, max: number): number | null => {
  if (!text) return null;
  const n = Number(text.replace(/\s/g, ''));
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
};

function readRow(get: (c: Column) => string, categories: Category[], forShop: boolean, inBase: boolean): Omit<ImportRow, 'row'> {
  const bad = (column: Column) => new AppError('err.importCell', { column: COLUMNS[column][0], value: get(column).slice(0, 40) || '—' });
  const pick = <T>(column: Column, values: Map<string, T>): T | undefined => {
    if (!get(column)) return undefined;
    const value = values.get(searchKey(get(column)));
    if (value === undefined) throw bad(column);
    return value;
  };
  const rawBarcode = get('barcode');
  const barcode = rawBarcode ? normalizeBarcode(rawBarcode) : null;
  if (rawBarcode && !barcode) throw bad('barcode');
  if (get('condition') && !NEW_WORDS.has(searchKey(get('condition')))) throw new AppError('err.importUsed');
  const price = forShop ? parsePrice(get('price').replace(/[.,]0{1,2}$/, '')) : 0;
  const quantity = forShop ? parseQuantity(get('quantity').replace(/[.,]0{1,2}$/, '')) : 0;
  // Bazadagi kitob uchun shtrix-kod, narx va son yetadi, qolgan ustunlar e'tiborga olinmaydi.
  if (inBase) return { book: { barcode }, price, quantity };

  if (!get('title')) throw barcode ? new AppError('err.importUnknown') : new AppError('err.bookTitle');
  const title = parseTitle(get('title'));
  const year = numberIn(get('year'), 1800, new Date().getFullYear() + 1);
  const pages = numberIn(get('pages'), 1, 10_000);
  if (Number.isNaN(year)) throw bad('year');
  if (Number.isNaN(pages)) throw bad('pages');
  const names = new Map(categories.flatMap((c) => [c.id, ...Object.values(c.name as Record<string, string>)].map((n) => [searchKey(n), c.id] as const)));
  const categoryId = pick('category', names);
  const lang = pick('lang', LANGS);
  if (!categoryId) throw bad('category');
  if (!lang) throw bad('lang');
  return {
    book: {
      barcode, title, authors: parseAuthors(get('authors')), lang, script: pick('script', SCRIPTS) ?? guessScript(title), categoryId, year, pages,
      cover: pick('cover', COVERS) ?? null, publisher: get('publisher').slice(0, 120) || null, description: get('description').slice(0, 2000) || null,
    },
    price, quantity,
  };
}

/** Faylni tekshiradi va natijani saqlaydi. Kitoblar hali kiritilmaydi: egasi xatolarni ko'rib, tasdiqlaydi. */
async function draftImport(db: PrismaClient, userId: string, shopId: string | null, file: Buffer): Promise<BookImport> {
  const [cells, categories] = await Promise.all([readTable(file), listCategories(db)]);
  const headerAt = cells.findIndex((row) => row.some(Boolean));
  const columns = findColumns(cells[headerAt] ?? []);
  const required: Column[] = shopId ? ['price', 'quantity'] : ['title', 'authors'];
  if (shopId && !columns.has('barcode') && !columns.has('title')) required.push('title');
  const missing = required.filter((c) => !columns.has(c));
  if (missing.length) throw new AppError('err.importColumns', { columns: missing.map((c) => COLUMNS[c][0]).join(', ') });
  const body = cells.map((row, i) => ({ row: i + 1, cells: row })).slice(headerAt + 1).filter((r) => r.cells.some(Boolean));
  if (!body.length) throw new AppError('err.importEmpty');
  if (body.length > MAX_IMPORT_ROWS) throw new AppError('err.importRows', { max: MAX_IMPORT_ROWS });

  const at = (line: string[], c: Column) => line[columns.get(c) ?? -1] ?? '';
  const codes = body.map((r) => normalizeBarcode(at(r.cells, 'barcode'))).filter((c) => c !== null);
  const known = new Map((await db.book.findMany({ where: { barcode: { in: codes } }, select: { barcode: true, status: true } })).map((b) => [b.barcode, b.status]));
  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  const errors: ImportError[] = [];
  for (const { row, cells: line } of body) {
    const get = (c: Column) => at(line, c);
    try {
      const barcode = normalizeBarcode(get('barcode'));
      const status = barcode ? known.get(barcode) : undefined;
      if (status === 'BLOCKED') throw new AppError('err.bookBlocked');
      const parsed = readRow(get, categories, shopId !== null, shopId !== null && status !== undefined);
      const { book } = parsed;
      const id = book.barcode ?? [book.title, book.authors?.[0], book.lang, book.script, book.publisher].map((v) => searchKey(v ?? '')).join('|');
      if (seen.has(id)) throw new AppError('err.importTwice', { row: seen.get(id)! });
      seen.set(id, row);
      rows.push({ row, ...parsed });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      errors.push({ row, key: error.key, params: error.params });
    }
  }
  const json = (value: unknown) => value as Prisma.InputJsonValue;
  return db.bookImport.create({ data: { userId, shopId, rows: json(rows), errors: json(errors), total: rows.length } });
}

export async function draftShopImport(db: PrismaClient, userId: string, file: Buffer) {
  const shop = await requireShop(db, userId);
  if (shop.status === 'SUSPENDED') throw new AppError('err.shopSuspended');
  return draftImport(db, userId, shop.id, file);
}
export async function draftBaseImport(db: PrismaClient, access: Access, file: Buffer) {
  requirePermission(access, 'books.edit');
  return draftImport(db, access.user.id, null, file);
}

/** Import faqat uni yuklagan odamga ko'rinadi. */
export async function getImport(db: Tx, userId: string, id: string): Promise<BookImport> {
  const item = await db.bookImport.findFirst({ where: { id, userId } });
  if (!item) throw notFound();
  return item;
}

export async function startImport(db: PrismaClient, userId: string, id: string): Promise<void> {
  const item = await getImport(db, userId, id);
  if (!item.total) throw new AppError('err.importEmpty');
  const { count } = await db.bookImport.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'QUEUED' } });
  if (!count) throw new AppError('err.importStarted');
}

async function applyRow(tx: Tx, item: BookImport, row: ImportRow): Promise<'added' | 'updated' | 'same'> {
  const input = row.book as BookInput;
  const existing = input.barcode ? await bookByBarcode(tx, input.barcode) : await findTwin(tx, input);
  if (!existing && !input.title) throw new AppError('err.importUnknown');
  if (!item.shopId) {
    if (existing) return 'same';
    await createBook(tx, input, 'ACTIVE', null);
    return 'added';
  }
  const shop = await tx.shop.findUniqueOrThrow({ where: { id: item.shopId } });
  if (shop.status === 'SUSPENDED') throw new AppError('err.shopSuspended');
  const bookId = existing?.id ?? (await createBook(tx, input, 'PENDING', shop.id)).id;
  const { created } = await putOffer(tx, shop, item.userId, bookId, { price: row.price, quantity: row.quantity }, 'IMPORT');
  return created ? 'added' : 'updated';
}

/**
 * Navbatdagi importdan bir bo'lak bajaradi, xabar yuborish to'xtab qolmasligi uchun.
 * Har qator o'z hisobi bilan bitta tranzaksiyada: worker o'chib qolsa, to'xtagan joyidan davom etadi, qator ikki marta kirmaydi.
 */
export async function processImports(db: PrismaClient, slice = 50): Promise<boolean> {
  const [claim] = await db.$queryRaw<{ id: string }[]>`
    UPDATE book_imports SET status = 'RUNNING', locked_at = now() WHERE id = (
      SELECT id FROM book_imports WHERE status IN ('QUEUED', 'RUNNING') AND (locked_at IS NULL OR locked_at < now() - interval '2 minutes')
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`;
  if (!claim) return false;
  const item = await db.bookImport.findUniqueOrThrow({ where: { id: claim.id } });
  const rows = item.rows as unknown as ImportRow[];
  const errors = item.errors as unknown as ImportError[];
  const end = Math.min(rows.length, item.processed + slice);
  for (let i = item.processed; i < end; i += 1) {
    const row = rows[i]!;
    const where = { id: item.id, processed: i };
    const step = { processed: i + 1, lockedAt: new Date() };
    try {
      await db.$transaction(async (tx) => {
        const { count } = await tx.bookImport.updateMany({ where, data: step });
        if (!count) throw new Error('Importni boshqa worker davom ettiryapti');
        const result = await applyRow(tx, item, row);
        if (result !== 'same') await tx.bookImport.update({ where: { id: item.id }, data: { [result]: { increment: 1 } } });
      });
    } catch (error) {
      const taken = (error as { code?: string }).code === 'P2002';
      if (!(error instanceof AppError) && !taken) throw error;
      const failure = error instanceof AppError ? error : new AppError('err.barcodeTaken', { barcode: row.book.barcode ?? '—' });
      errors.push({ row: row.row, key: failure.key, params: failure.params });
      await db.bookImport.updateMany({ where, data: { ...step, errors: errors as unknown as Prisma.InputJsonValue } });
    }
  }
  if (end < rows.length) {
    await db.bookImport.update({ where: { id: item.id }, data: { lockedAt: null } });
    return true;
  }
  await db.$transaction(async (tx) => {
    const { count } = await tx.bookImport.updateMany({ where: { id: item.id, status: 'RUNNING' }, data: { status: 'DONE', rows: [], lockedAt: null } });
    if (!count) return;
    const { added, updated } = await tx.bookImport.findUniqueOrThrow({ where: { id: item.id } });
    const result = { added, updated, errors: errors.length };
    await audit(tx, { actorId: item.userId, action: 'import.done', entity: item.shopId ? 'shop' : 'import', entityId: item.shopId ?? item.id, after: result });
    await enqueue(tx, [item.userId], { key: 'notify.importDone', params: result });
  });
  return true;
}
