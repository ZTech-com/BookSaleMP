import type { Book, BookCover, BookLang, BookScript, BookStatus, Category, Tx } from '@kb/db';
import type { LangCode } from '@kb/i18n';
import { AppError } from './errors.ts';
import { searchKey } from './search-key.ts';

export const BOOK_LANGS = ['uz', 'ru', 'en', 'qr', 'other'] as const satisfies readonly BookLang[];
export const BOOK_SCRIPTS = ['LATIN', 'CYRILLIC', 'OTHER'] as const satisfies readonly BookScript[];
export const BOOK_COVERS = ['HARD', 'SOFT'] as const satisfies readonly BookCover[];

export interface BookInput {
  title: string;
  authors: string[];
  lang: BookLang;
  script: BookScript;
  categoryId: string;
  barcode?: string | null | undefined;
  publisher?: string | null | undefined;
  year?: number | null | undefined;
  pages?: number | null | undefined;
  cover?: BookCover | null | undefined;
  description?: string | null | undefined;
  coverImageId?: string | null | undefined;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

export function parseTitle(text: string): string {
  const title = clean(text);
  if (title.length > 200 || searchKey(title).length < 2) throw new AppError('err.bookTitle');
  return title;
}

/** "Abdulla Qodiriy, Cho‘lpon" → ikki muallif. */
export function parseAuthors(text: string): string[] {
  const names = [...new Map(text.split(/[,;]/).map(clean).filter((n) => searchKey(n)).map((n) => [searchKey(n), n])).values()];
  if (!names.length || names.length > 10 || names.some((n) => n.length > 100)) throw new AppError('err.bookAuthor');
  return names;
}

export const guessScript = (title: string): BookScript =>
  /\p{Script=Cyrillic}/u.test(title) ? 'CYRILLIC' : /\p{Script=Latin}/u.test(title) ? 'LATIN' : 'OTHER';

/** Sotuvchi va xaridorga ko'rinadigan bo'limlar. */
export const listCategories = (db: Tx) => db.category.findMany({ where: { enabled: true }, orderBy: { sort: 'asc' } });
export const categoryName = (category: Category, lang: LangCode) => (category.name as Record<LangCode, string>)[lang];

export const bookInclude = {
  authors: { orderBy: { position: 'asc' as const }, include: { author: true } }, publisher: true, category: true,
};
export type FullBook = Awaited<ReturnType<typeof bookById>>;
export const authorNames = (book: { authors: { author: { name: string } }[] }) => book.authors.map((a) => a.author.name).join(', ');

/** Birlashtirilgan kartaning eski havolasi yangi kartani ochadi. */
async function followMerge(db: Tx, book: { id: string; mergedIntoId: string | null } | null): Promise<string | null> {
  let current = book;
  for (let i = 0; current?.mergedIntoId && i < 20; i += 1)
    current = await db.book.findUnique({ where: { id: current.mergedIntoId }, select: { id: true, mergedIntoId: true } });
  return current?.id ?? null;
}

export async function bookById(db: Tx, id: string) {
  const book = await db.book.findUnique({ where: { id }, include: bookInclude });
  const target = await followMerge(db, book);
  if (!target) throw new AppError('err.notFound', {}, 404);
  return target === id ? book! : db.book.findUniqueOrThrow({ where: { id: target }, include: bookInclude });
}

export async function bookByBarcode(db: Tx, barcode: string) {
  const id = await followMerge(db, await db.book.findUnique({ where: { barcode }, select: { id: true, mergedIntoId: true } }));
  return id ? db.book.findUniqueOrThrow({ where: { id }, include: bookInclude }) : null;
}

async function setAuthors(tx: Tx, bookId: string, names: string[]) {
  await tx.bookAuthor.deleteMany({ where: { bookId } });
  for (const [position, name] of names.entries()) {
    const key = searchKey(name);
    const author = await tx.author.upsert({ where: { key }, create: { key, name }, update: {} });
    await tx.bookAuthor.create({ data: { bookId, authorId: author.id, position } });
  }
}

/** Nom, muallif, nashriyot yoki shtrix-kod o'zgarganda chaqiriladi. */
export async function refreshSearch(tx: Tx, bookId: string): Promise<void> {
  const book = await tx.book.findUniqueOrThrow({
    where: { id: bookId }, include: { ...bookInclude, aliases: true, mergedFrom: { select: { barcode: true } } },
  });
  const titles = new Set([searchKey(book.title), ...book.aliases.map((a) => a.key)]);
  const rest = [...book.authors.map((a) => a.author.key), book.publisher?.key, book.barcode, ...book.mergedFrom.map((m) => m.barcode)];
  await tx.book.update({ where: { id: bookId }, data: { titleKey: searchKey(book.title), searchText: [...titles, ...rest.filter(Boolean)].join(' ') } });
}

async function columns(tx: Tx, input: BookInput) {
  const category = await tx.category.findUnique({ where: { id: input.categoryId } });
  if (!category?.enabled) throw new AppError('err.category');
  const name = input.publisher ? clean(input.publisher) : '';
  const key = searchKey(name);
  const publisher = key ? await tx.publisher.upsert({ where: { key }, create: { key, name }, update: {} }) : null;
  return {
    title: parseTitle(input.title), titleKey: '', searchText: '', lang: input.lang, script: input.script, categoryId: category.id,
    publisherId: publisher?.id ?? null, barcode: input.barcode ?? null, year: input.year ?? null, pages: input.pages ?? null,
    cover: input.cover ?? null, description: input.description?.trim() || null, coverImageId: input.coverImageId ?? null,
  };
}

/** Bir shtrix-kod ikki kartada bo'lmaydi: band bo'lsa, aniq xato qaytadi. */
async function freeBarcode(tx: Tx, barcode: string | null | undefined, exceptId?: string) {
  if (!barcode) return;
  const taken = await tx.book.findUnique({ where: { barcode }, select: { id: true } });
  if (taken && taken.id !== exceptId) throw new AppError('err.barcodeTaken', { barcode });
}

export async function createBook(tx: Tx, input: BookInput, status: BookStatus, createdByShop: string | null): Promise<Book> {
  await freeBarcode(tx, input.barcode);
  // Do'kon tez qo'shganda muallif ixtiyoriy: bo'sh ro'yxat ham qabul qilinadi (shakllar muallifni o'zi talab qiladi).
  const authors = input.authors.length ? parseAuthors(input.authors.join(',')) : [];
  const book = await tx.book.create({ data: { ...(await columns(tx, input)), status, createdByShop } });
  await setAuthors(tx, book.id, authors);
  await refreshSearch(tx, book.id);
  return book;
}

export async function updateBook(tx: Tx, id: string, input: BookInput): Promise<void> {
  await freeBarcode(tx, input.barcode, id);
  const authors = parseAuthors(input.authors.join(','));
  await tx.book.update({ where: { id }, data: await columns(tx, input) });
  await setAuthors(tx, id, authors);
  await refreshSearch(tx, id);
}

/** Shtrix-kodi yo'q kitob ikkinchi marta karta bo'lib ochilmasin: nomi, tili, yozuvi va birinchi muallifi bir xil kartani topadi. */
export async function findTwin(db: Tx, input: Pick<BookInput, 'title' | 'authors' | 'lang' | 'script' | 'publisher'>) {
  const publisher = searchKey(input.publisher ?? '');
  return db.book.findFirst({
    where: {
      titleKey: searchKey(input.title), lang: input.lang, script: input.script, status: { in: ['ACTIVE', 'PENDING'] },
      authors: { some: { author: { key: searchKey(input.authors[0] ?? '') } } }, ...(publisher ? { OR: [{ publisherId: null }, { publisher: { key: publisher } }] } : {}),
    },
    include: bookInclude, orderBy: [{ status: 'desc' }, { createdAt: 'asc' }],
  });
}

/** Faqat nom va muallifni almashtiradi, kartaning boshqa ma'lumotlari o'zgarmaydi. */
export async function retitleBook(tx: Tx, id: string, title: string | undefined, authors: string[] | undefined): Promise<void> {
  if (title !== undefined) await tx.book.update({ where: { id }, data: { title: parseTitle(title) } });
  if (authors !== undefined) await setAuthors(tx, id, authors.length ? parseAuthors(authors.join(',')) : []);
  await refreshSearch(tx, id);
}
