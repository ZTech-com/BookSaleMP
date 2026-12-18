import type { Prisma, PrismaClient, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { REGIONS } from './application.ts';
import { MAX_CART, requireTrade, setCartItem, unitPrice } from './cart.ts';
import { cards, searchBooks, searchTokens } from './catalog.ts';
import { AppError, notFound } from './errors.ts';
import { readTable } from './imports.ts';
import { readText } from './ocr.ts';
import { checkPrice, formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';

const DAY = 86_400_000;
export const MAX_ROWS = 60;
/** Shundan ko'p nusxa uchun do'konlardan ulgurji narx so'raladi. */
export const BULK_FROM = 11;
const MAX_QUOTES = 3;

export interface ListRow {
  text: string;
  quantity: number;
}
export interface ListItem extends ListRow {
  bookId: string | null;
  /** Boshqa mos kelgan kitoblar. */
  options: string[];
}

const UNIT = '(?:ta|dona|nusxa|шт|штук|экз|дона|та|нусха)';
const END = new RegExp(`(?:[-–—:×xх*(]\\s*)?(\\d{1,4})\\s*${UNIT}(?!\\p{L})[.)]?\\s*$`, 'iu');
const START = new RegExp(`^(\\d{1,4})\\s*${UNIT}(?!\\p{L})\\s+`, 'iu');
const TIMES = /\s*[×xх*]\s*(\d{1,4})\s*$/iu;
const HEADERS = /^(nomi?|kitob(lar)?( nomi)?|soni?|название|наименование|книга|количество|кол-во|номи?|китоб(лар)?( номи)?|сони?|№|t\/r|т\/р)$/iu;
const limit = (n: number) => Math.min(1000, Math.max(1, n));

/** "3. Ona tili 4-sinf — 2 ta" → nomi va soni. Birliksiz yozilgan raqam ("Matematika 5") son emas, sinf deb olinadi. */
export function parseRow(line: string): ListRow | null {
  let text = line.replace(/\s+/g, ' ').trim().replace(/^(?:\d{1,3}\s*[.)](?!\d)|[-•*–—·])\s*/, '');
  let quantity = 1;
  const found = END.exec(text) ?? TIMES.exec(text);
  const first = START.exec(text);
  if (found) {
    quantity = Number(found[1]);
    text = text.slice(0, found.index);
  } else if (first) {
    quantity = Number(first[1]);
    text = text.slice(first[0].length);
  }
  text = text.replace(/[\s\-–—:,;.(]+$/, '').trim().slice(0, 200);
  return searchTokens(text).join('').length < 3 || HEADERS.test(text) ? null : { text, quantity: limit(quantity) };
}

export function parseList(text: string): ListRow[] {
  return text.split(/\r?\n/).flatMap((line) => {
    if (line.includes('\t')) return cellRow(line.split('\t').map((c) => c.trim())) ?? [];
    return parseRow(line) ?? [];
  }).slice(0, MAX_ROWS);
}

/** Jadval qatori: eng uzun matnli katak nom, undan keyingi butun son soni. */
function cellRow(cells: string[]): ListRow | null {
  const at = cells.reduce((best, c, i) => (/\p{L}{2}/u.test(c) && c.length > (cells[best]?.length ?? 0) ? i : best), -1);
  if (at < 0) return null;
  const row = parseRow(cells[at]!);
  const count = cells.slice(at + 1).find((c) => /^\d{1,4}$/.test(c));
  return row && (count ? { ...row, quantity: limit(Number(count)) } : row);
}

/** Excel, CSV yoki ro'yxat rasmi. Rasm saqlanmaydi. */
export async function readList(file: Buffer): Promise<ListRow[]> {
  const image = (file[0] === 0xff && file[1] === 0xd8) || file.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n' || file.subarray(8, 12).toString('latin1') === 'WEBP';
  if (image) return parseList(await readText(file));
  return (await readTable(file)).flatMap((row) => cellRow(row) ?? []).slice(0, MAX_ROWS);
}

const NOISE = new Set(['darslik', 'darsligi', 'kitob', 'kitobi', 'uchun', 'sinf', 'dars', 'mashq', 'daftari']);
async function match(db: PrismaClient, row: ListRow): Promise<ListItem> {
  const found = await searchBooks(db, { q: row.text }, 0, 5);
  let ids = found.items.map((b) => b.id);
  let sure = ids.length > 0;
  if (!sure) {
    // "Algebra darsligi" kabi yozuvda ortiqcha so'z tashlab ko'riladi, raqam (sinf) esa qoladi.
    const core = searchTokens(row.text).filter((x) => !NOISE.has(x)).join(' ');
    if (core && core !== searchTokens(row.text).join(' ')) ids = (await searchBooks(db, { q: core }, 0, 5)).items.map((b) => b.id);
    sure = ids.length > 0;
  }
  if (!sure) ids = found.similar.map((b) => b.id);
  return { ...row, bookId: sure ? ids[0]! : null, options: ids };
}

export async function createList(db: PrismaClient, userId: string, rows: ListRow[]): Promise<string> {
  if (!rows.length) throw new AppError('err.listEmpty');
  if ((await db.schoolList.count({ where: { userId, createdAt: { gt: new Date(Date.now() - DAY) } } })) >= 30) throw new AppError('err.tooMany', {}, 429);
  const items: ListItem[] = [];
  for (const row of rows.slice(0, MAX_ROWS)) items.push(await match(db, row));
  return (await db.schoolList.create({ data: { userId, items: items as unknown as Prisma.InputJsonValue } })).id;
}

async function ownList(db: Tx, userId: string, id: string) {
  const list = await db.schoolList.findFirst({ where: { id, userId } });
  if (!list) throw notFound();
  return { id, items: list.items as unknown as ListItem[] };
}

export async function getList(db: Tx, userId: string, id: string) {
  const { items } = await ownList(db, userId, id);
  const books = new Map((await cards(db, [...new Set(items.flatMap((i) => i.options))])).map((b) => [b.id, b]));
  return { id, items: items.map((i) => ({ text: i.text, quantity: i.quantity, bookId: i.bookId && books.has(i.bookId) ? i.bookId : null, options: i.options.flatMap((o) => books.get(o) ?? []) })) };
}

/** Odam sonini yoki topilgan kitobni tuzatadi. Faqat shu qatorga mos kelgan kitobni tanlash mumkin. */
export async function saveList(db: Tx, userId: string, id: string, changes: { quantity: number; bookId: string | null }[]): Promise<void> {
  const { items } = await ownList(db, userId, id);
  if (changes.length !== items.length) throw new AppError('err.validation', { field: 'items' });
  const next = items.map((item, i) => {
    const { quantity, bookId } = changes[i]!;
    return { ...item, quantity: limit(quantity), bookId: bookId && item.options.includes(bookId) ? bookId : null };
  });
  await db.schoolList.update({ where: { id }, data: { items: next as unknown as Prisma.InputJsonValue } });
}

const wanted = (items: ListItem[]) => {
  const need = new Map<string, number>();
  for (const i of items) if (i.bookId) need.set(i.bookId, (need.get(i.bookId) ?? 0) + i.quantity);
  return need;
};

/** Kitoblarni iloji boricha kam do'kondan yig'adi: har qadamda eng ko'p kitobi bor, teng bo'lsa arzon do'kon olinadi. */
export async function listToCart(db: PrismaClient, userId: string, id: string): Promise<{ added: number; missing: string[] }> {
  await requireTrade(db);
  const { items } = await ownList(db, userId, id);
  const need = wanted(items);
  const offers = (await db.offer.findMany({
    where: { bookId: { in: [...need.keys()] }, condition: 'NEW', status: 'ACTIVE', archivedAt: null, shop: { status: 'APPROVED', ownerId: { not: userId } }, book: { status: 'ACTIVE', category: { enabled: true } } },
    select: { id: true, shopId: true, bookId: true, price: true, salePrice: true, quantity: true },
  })).filter((o) => o.quantity >= need.get(o.bookId)!);
  const picked = new Map<string, string>();
  while (picked.size < need.size) {
    const byShop = [...Map.groupBy(offers.filter((o) => !picked.has(o.bookId)), (o) => o.shopId).values()].map((list) => {
      const best = new Map<string, (typeof list)[number]>();
      for (const o of list) if (!best.has(o.bookId) || unitPrice(o) < unitPrice(best.get(o.bookId)!)) best.set(o.bookId, o);
      const chosen = [...best.values()];
      return { chosen, sum: chosen.reduce((s, o) => s + unitPrice(o) * need.get(o.bookId)!, 0) };
    }).sort((a, b) => b.chosen.length - a.chosen.length || a.sum - b.sum)[0];
    if (!byShop) break;
    for (const o of byShop.chosen) picked.set(o.bookId, o.id);
  }
  if (!picked.size) throw new AppError('err.listNone');
  const inCart = new Set((await db.cartItem.findMany({ where: { userId }, select: { offerId: true } })).map((c) => c.offerId));
  if (new Set([...inCart, ...picked.values()]).size > MAX_CART) throw new AppError('err.cartFull', { count: MAX_CART });
  for (const [bookId, offerId] of picked) await setCartItem(db, userId, offerId, need.get(bookId)!);
  return { added: picked.size, missing: items.filter((i) => !i.bookId || !picked.has(i.bookId)).map((i) => i.text) };
}

// ---------- Ulgurji narx so'rovi ----------

interface QuoteItem {
  bookId: string;
  title: string;
  quantity: number;
}
interface AnswerLine {
  offerId: string;
  bookId: string;
  title: string;
  quantity: number;
  /** Bir dona uchun, tiyin. */
  price: number;
}
const openQuote = () => ({ closedAt: null, expiresAt: { gt: new Date() } });
const itemsOf = (q: { items: Prisma.JsonValue }) => q.items as unknown as QuoteItem[];
const linesOf = (a: { lines: Prisma.JsonValue }) => a.lines as unknown as AnswerLine[];

export async function createQuote(db: PrismaClient, userId: string, listId: string, region: string): Promise<void> {
  if (!(REGIONS as readonly string[]).includes(region)) throw new AppError('err.address2');
  const { items } = await ownList(db, userId, listId);
  const need = [...wanted(items)].filter(([, quantity]) => quantity >= BULK_FROM);
  if (!need.length) throw new AppError('err.bulkFew', { count: BULK_FROM });
  const titles = new Map((await db.book.findMany({ where: { id: { in: need.map(([id]) => id) } }, select: { id: true, title: true } })).map((b) => [b.id, b.title]));
  const rows: QuoteItem[] = need.map(([bookId, quantity]) => ({ bookId, title: titles.get(bookId)!, quantity }));
  await db.$transaction(async (tx) => {
    await requireTrade(tx);
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    if ((await tx.bulkQuote.count({ where: { userId, ...openQuote() } })) >= MAX_QUOTES) throw new AppError('err.requestLimit', { count: MAX_QUOTES });
    const quote = await tx.bulkQuote.create({ data: { userId, region, items: rows as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 3 * DAY) } });
    const members = await tx.shopMember.findMany({
      where: { role: { in: ['OWNER', 'MANAGER'] }, userId: { not: userId }, shop: { status: 'APPROVED', OR: [{ region }, { offers: { some: { bookId: { in: need.map(([id]) => id) }, archivedAt: null } } }] } }, select: { userId: true },
    });
    await enqueue(tx, [...new Set(members.map((m) => m.userId))], {
      key: 'notify.bulkQuote', params: { region: { t: `region.${region}` as TextKey }, list: rows.slice(0, 10).map((r) => `• ${r.title} × ${r.quantity}`).join('\n') }, buttons: [{ key: 'bulk.answer', data: `o:bq:${quote.id}` }],
    });
  });
}

export async function myQuotes(db: Tx, userId: string) {
  const rows = await db.bulkQuote.findMany({ where: { userId, createdAt: { gt: new Date(Date.now() - 30 * DAY) } }, include: { answers: { include: { shop: true }, orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 20 });
  return rows.map((q) => ({
    id: q.id, region: q.region, createdAt: q.createdAt, open: !q.closedAt && q.expiresAt > new Date(), items: itemsOf(q),
    answers: q.answers.map((a) => ({ shopId: a.shopId, shop: a.shop.name, region: a.shop.region, note: a.note, lines: linesOf(a), total: linesOf(a).reduce((sum, l) => sum + l.price * l.quantity, 0) })),
  }));
}

const workShop = async (db: Tx, userId: string) => {
  const member = await db.shopMember.findFirst({ where: { userId, role: { in: ['OWNER', 'MANAGER'] }, shop: { status: 'APPROVED' } }, include: { shop: true } });
  if (!member) throw notFound();
  return member.shop;
};

/** Do'konga ochiq so'rovlar: yonida o'z ro'yxatidagi shu kitob narxi va qoldig'i bilan. */
export async function shopQuotes(db: Tx, userId: string) {
  const shop = await workShop(db, userId);
  const rows = await db.bulkQuote.findMany({ where: { ...openQuote(), ...(shop.ownerId ? { userId: { not: shop.ownerId } } : {}) }, include: { answers: { where: { shopId: shop.id } } }, orderBy: { createdAt: 'desc' }, take: 50 });
  const offers = await db.offer.findMany({ where: { shopId: shop.id, bookId: { in: rows.flatMap((q) => itemsOf(q).map((i) => i.bookId)) }, condition: 'NEW', status: 'ACTIVE', archivedAt: null } });
  return rows.map((q) => ({
    id: q.id, region: q.region, createdAt: q.createdAt, answered: q.answers.length > 0,
    items: itemsOf(q).map((i) => {
      const offer = offers.find((o) => o.bookId === i.bookId);
      const said = q.answers[0] && linesOf(q.answers[0]).find((l) => l.bookId === i.bookId);
      return { ...i, offerId: offer?.id ?? null, price: offer ? unitPrice(offer) : null, stock: offer?.quantity ?? 0, answered: said?.price ?? null };
    }),
  }));
}

/** Narx oddiy narxdan past, qoldiq yetarli bo'lishi shart: xaridor tanlaganda va'da haqiqiy bo'lsin. */
export async function answerQuote(db: PrismaClient, userId: string, id: string, prices: { offerId: string; price: number }[], note: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const shop = await workShop(tx, userId);
    if (shop.plan !== 'PRO') throw new AppError('err.planPro');
    await tx.$queryRaw`SELECT id FROM bulk_quotes WHERE id = ${id}::uuid FOR UPDATE`;
    const quote = await tx.bulkQuote.findFirst({ where: { id, ...openQuote(), ...(shop.ownerId ? { userId: { not: shop.ownerId } } : {}) } });
    if (!quote) throw new AppError('err.requestClosed', {}, 409);
    const lines: AnswerLine[] = [];
    for (const { offerId, price } of prices) {
      const offer = await tx.offer.findFirst({ where: { id: offerId, shopId: shop.id, condition: 'NEW', status: 'ACTIVE', archivedAt: null } });
      const item = offer && itemsOf(quote).find((i) => i.bookId === offer.bookId);
      if (!offer || !item) throw notFound();
      checkPrice(price);
      if (price >= unitPrice(offer)) throw new AppError('err.bulkPrice', { title: item.title });
      if (offer.quantity < item.quantity) throw new AppError('err.notEnough', { title: item.title, count: offer.quantity });
      if (!lines.some((l) => l.bookId === item.bookId)) lines.push({ ...item, offerId, price });
    }
    if (!lines.length) throw new AppError('err.bulkEmpty');
    const data = { lines: lines as unknown as Prisma.InputJsonValue, note: note.trim().slice(0, 300) || null };
    await tx.bulkAnswer.upsert({ where: { quoteId_shopId: { quoteId: id, shopId: shop.id } }, create: { quoteId: id, shopId: shop.id, ...data }, update: data });
    await enqueue(tx, [quote.userId], { key: 'notify.bulkAnswer', params: { shop: shop.name, total: formatSom(lines.reduce((sum, l) => sum + l.price * l.quantity, 0)) }, buttons: [{ key: 'bulk.open', data: 'o:mybq' }] });
  });
}

/** Tanlangan taklif savatga ulgurji narxda tushadi. Narx 3 kun va shu sondan kam bo'lmagan nusxa uchun amal qiladi. */
export async function acceptQuote(db: PrismaClient, userId: string, id: string, shopId: string): Promise<void> {
  const quote = await db.bulkQuote.findFirst({ where: { id, userId, ...openQuote() }, include: { answers: { where: { shopId } } } });
  const answer = quote?.answers[0];
  if (!answer) throw new AppError('err.requestClosed', {}, 409);
  for (const l of linesOf(answer)) {
    await setCartItem(db, userId, l.offerId, l.quantity);
    await db.cartItem.update({ where: { userId_offerId: { userId, offerId: l.offerId } }, data: { bulkPrice: BigInt(l.price), bulkMin: l.quantity, bulkUntil: new Date(Date.now() + 3 * DAY) } });
  }
  await db.bulkQuote.update({ where: { id }, data: { closedAt: new Date() } });
}

export async function closeQuote(db: Tx, userId: string, id: string): Promise<void> {
  const { count } = await db.bulkQuote.updateMany({ where: { id, userId, closedAt: null }, data: { closedAt: new Date() } });
  if (!count) throw notFound();
}
