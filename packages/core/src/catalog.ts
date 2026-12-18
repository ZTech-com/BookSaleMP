import { type BookLang, type BookScript, type ComplaintReason, type OfferCondition, Prisma, type PrismaClient, type Tx } from '@kb/db';
import { staffWith } from './access.ts';
import { normalizeBarcode } from './barcode.ts';
import { bookById, bookInclude } from './books.ts';
import { AppError, notFound } from './errors.ts';
import { tashkentNow } from './format.ts';
import { lastAddress } from './cart.ts';
import { deliveryOptions, estimateWeight } from './delivery.ts';
import { isStale } from './offers.ts';
import { bookReviews, shopRatings } from './reviews.ts';
import { enqueue } from './outbox.ts';
import { searchKey, typoScore } from './search-key.ts';

export const SORTS = ['match', 'new', 'cheap', 'expensive'] as const;
export type Sort = (typeof SORTS)[number];
export interface BookFilter {
  q?: string | undefined;
  category?: string | undefined;
  lang?: BookLang | undefined;
  script?: BookScript | undefined;
  condition?: OfferCondition | undefined;
  region?: string | undefined;
  /** tiyin */
  min?: number | undefined;
  max?: number | undefined;
  /** Do'kon bugun hali yopilmagan. */
  today?: boolean | undefined;
  shopId?: string | undefined;
  collection?: string | undefined;
  sort?: Sort | undefined;
}

/** Ro'yxat shu songacha varaqlanadi: undan ko'p natijani filtr bilan toraytirish kerak. */
export const MAX_RESULTS = 1000;
const { sql, join, raw } = Prisma;

/** Xaridorga ko'rinadigan taklif: do'kon tasdiqlangan, yashirilmagan, qoldiq bor. */
function onSale(f: BookFilter): Prisma.Sql {
  const parts = [sql`o.status = 'ACTIVE' AND o.archived_at IS NULL AND o.quantity > 0 AND s.status = 'APPROVED'`];
  if (f.condition) parts.push(sql`o.condition = ${f.condition}::"OfferCondition"`);
  if (f.region) parts.push(sql`s.region = ${f.region}`);
  if (f.shopId) parts.push(sql`s.id = ${f.shopId}::uuid`);
  if (f.min) parts.push(sql`coalesce(o.sale_price, o.price) >= ${f.min}`);
  if (f.max) parts.push(sql`coalesce(o.sale_price, o.price) <= ${f.max}`);
  if (f.today) {
    const { day, minute } = tashkentNow();
    parts.push(sql`${day} = ANY(s.work_days) AND s.closes_at > ${minute}`);
  }
  return join(parts, ' AND ');
}
const offers = raw('offers o JOIN shops s ON s.id = o.shop_id');

function shown(f: BookFilter): Prisma.Sql {
  const parts = [sql`b.status = 'ACTIVE' AND b.category_id IN (SELECT id FROM categories WHERE enabled)`];
  if (f.category) parts.push(sql`b.category_id = ${f.category}`);
  if (f.lang) parts.push(sql`b.lang = ${f.lang}::"BookLang"`);
  if (f.script) parts.push(sql`b.script = ${f.script}::"BookScript"`);
  if (f.collection) parts.push(sql`b.id IN (SELECT cb.book_id FROM collection_books cb JOIN collections cl ON cl.id = cb.collection_id WHERE cl.id = ${f.collection}::uuid AND cl.enabled)`);
  return join(parts, ' AND ');
}

const visible = (f: BookFilter) => sql`${shown(f)} AND EXISTS (SELECT 1 FROM ${offers} WHERE o.book_id = b.id AND ${onSale(f)})`;

/** Narx bo'yicha tartib uchun har kitobning eng arzon taklifi. So'z bilan qidirilganda kam kitob uchun, aks holda hammasi uchun birdan hisoblanadi. */
const cheapest = (f: BookFilter, few: boolean) => (few
  ? sql`JOIN LATERAL (SELECT min(coalesce(o.sale_price, o.price)) AS price FROM ${offers} WHERE o.book_id = b.id AND ${onSale(f)}) m ON m.price IS NOT NULL`
  : sql`JOIN (SELECT o.book_id, min(coalesce(o.sale_price, o.price)) AS price FROM ${offers} WHERE ${onSale(f)} GROUP BY o.book_id) m ON m.book_id = b.id`);

/** Bir harfli bo'laklar indeksni ishlatmaydi va ma'no bermaydi, boshqa so'z bo'lsa tashlanadi. */
export function searchTokens(q: string): string[] {
  const barcode = normalizeBarcode(q);
  if (barcode) return [barcode];
  const tokens = [...new Set(searchKey(q.slice(0, 120)).split(' ').filter(Boolean))].slice(0, 8);
  const long = tokens.filter((token) => token.length > 1);
  return long.length ? long : tokens;
}

export interface BookCardRow {
  id: string;
  title: string;
  authors: string[];
  coverImageId: string | null;
  /** tiyin, eng arzon taklif */
  price: number | null;
  shops: number;
}

/** ID lar tartibini saqlab, ro'yxat uchun ma'lumot va eng arzon narxni qo'shadi. */
export async function cards(db: Tx, ids: string[], f: BookFilter = {}): Promise<BookCardRow[]> {
  if (!ids.length) return [];
  const [books, prices] = await Promise.all([
    db.book.findMany({ where: { id: { in: ids } }, include: { authors: bookInclude.authors } }),
    db.$queryRaw<{ id: string; price: bigint; shops: number }[]>`
      SELECT o.book_id AS id, min(coalesce(o.sale_price, o.price)) AS price, count(DISTINCT o.shop_id)::int AS shops
      FROM ${offers} WHERE o.book_id = ANY(${ids}::uuid[]) AND ${onSale(f)} GROUP BY o.book_id`,
  ]);
  const byId = new Map(books.map((b) => [b.id, b]));
  const priceOf = new Map(prices.map((p) => [p.id, p]));
  return ids.filter((id) => byId.has(id)).map((id) => {
    const book = byId.get(id)!;
    const price = priceOf.get(id);
    return {
      id, title: book.title, authors: book.authors.map((a) => a.author.name), coverImageId: book.coverImageId,
      price: price ? Number(price.price) : null, shops: price?.shops ?? 0,
    };
  });
}

/** Trigramma bo'yicha yaqin kitoblar. Aniq moslik topilmagandagina ishlaydi. */
async function nearest(db: PrismaClient, key: string, where: Prisma.Sql, limit: number) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL pg_trgm.word_similarity_threshold = 0.35`;
    return tx.$queryRaw<{ id: string; text: string }[]>`
      SELECT b.id, b.search_text AS text FROM books b WHERE ${key} <% b.search_text AND ${where}
      ORDER BY word_similarity(${key}, b.search_text) DESC, b.id LIMIT ${limit}`;
  });
}

export interface SearchResult {
  items: BookCardRow[];
  total: number;
  /** Natija bo'lmaganda o'xshash kitoblar. */
  similar: BookCardRow[];
}

export async function searchBooks(db: PrismaClient, f: BookFilter, page: number, size: number): Promise<SearchResult> {
  const tokens = searchTokens(f.q ?? '');
  const where = visible(f);
  const having = (condition: Prisma.Sql) =>
    (tokens.length ? sql`${join(tokens.map((token) => sql`b.search_text LIKE ${`%${token}%`}`), ' AND ')} AND ${condition}` : condition);
  const match = having(where);
  const key = tokens.join(' ');
  const sort = f.sort ?? 'match';
  const order = sort === 'match' && key ? sql`(b.title_key = ${key}) DESC, (b.title_key LIKE ${`${key}%`}) DESC, (strpos(b.title_key, ${key}) > 0) DESC, length(b.title_key), b.id`
    : sql`b.created_at DESC, b.id`;
  const [rows, [count]] = await Promise.all([
    sort === 'cheap' || sort === 'expensive'
      ? db.$queryRaw<{ id: string }[]>`SELECT b.id FROM books b ${cheapest(f, tokens.length > 0)} WHERE ${having(shown(f))}
          ORDER BY m.price ${raw(sort === 'cheap' ? 'ASC' : 'DESC')}, b.id LIMIT ${size} OFFSET ${page * size}`
      : db.$queryRaw<{ id: string }[]>`SELECT b.id FROM books b WHERE ${match} ORDER BY ${order} LIMIT ${size} OFFSET ${page * size}`,
    db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM (SELECT 1 FROM books b WHERE ${match} LIMIT ${MAX_RESULTS}) found`,
  ]);
  const total = count!.total;
  if (total || !key) return { items: await cards(db, rows.map((r) => r.id), f), total, similar: [] };

  const near = await nearest(db, key, where, 200);
  const close = near.map((r) => ({ id: r.id, score: typoScore(key, r.text) })).filter((r) => r.score !== null).sort((a, b) => a.score! - b.score!);
  if (close.length) return { items: await cards(db, close.slice(page * size, (page + 1) * size).map((r) => r.id), f), total: close.length, similar: [] };
  // Filtr xalaqit bergan bo'lishi mumkin, shuning uchun o'xshashlar filtrsiz olinadi.
  const loose = near.length ? near : await nearest(db, key, visible({}), 5);
  return { items: [], total: 0, similar: await cards(db, loose.slice(0, 5).map((r) => r.id)) };
}

/** Faqat tayyor so'rov yoziladi, kim qidirgani saqlanmaydi. */
export async function logSearch(db: Tx, q: string, found: number): Promise<void> {
  const key = searchTokens(q).join(' ');
  if (key.length >= 2) await db.searchLog.create({ data: { query: q.trim().slice(0, 120), key, found } });
}

/** Sotuvchi uchun: sotuvda bo'lmagan kartalar ham chiqadi. Tekshiruvdagilardan faqat shu do'konniki. */
export async function findForSeller(db: PrismaClient, shopId: string, q: string, limit: number): Promise<BookCardRow[]> {
  const tokens = searchTokens(q);
  if (!tokens.length) return [];
  const key = tokens.join(' ');
  const where = sql`(b.status = 'ACTIVE' OR (b.status = 'PENDING' AND b.created_by_shop = ${shopId}::uuid)) AND b.category_id IN (SELECT id FROM categories WHERE enabled)`;
  const exact = await db.$queryRaw<{ id: string }[]>`
    SELECT b.id FROM books b WHERE ${join(tokens.map((token) => sql`b.search_text LIKE ${`%${token}%`}`), ' AND ')} AND ${where}
    ORDER BY (b.title_key = ${key}) DESC, (b.title_key LIKE ${`${key}%`}) DESC, length(b.title_key), b.id LIMIT ${limit}`;
  const rows = exact.length ? exact : (await nearest(db, key, where, 50)).filter((r) => typoScore(key, r.text) !== null).slice(0, limit);
  return cards(db, rows.map((r) => r.id));
}

/** Karta ochilgani sanaladi. Kim ochgani yozilmaydi. */
export const countView = (db: Tx, bookId: string) =>
  db.$executeRaw`INSERT INTO book_stats (book_id, day, views, carts) VALUES (${bookId}::uuid, (now() AT TIME ZONE 'Asia/Tashkent')::date, 1, 0) ON CONFLICT (book_id, day) DO UPDATE SET views = book_stats.views + 1`;

/** Kitob kartasi va uni sotayotgan barcha do'konlar. Tartib: yangilangan qoldiq oldin, keyin arzon narx. */
export async function bookCard(db: Tx, id: string, userId: string) {
  const book = await bookById(db, id);
  if (book.status !== 'ACTIVE' || !book.category.enabled) throw notFound();
  const [rows, favorite] = await Promise.all([
    db.offer.findMany({
      where: { bookId: book.id, status: 'ACTIVE', archivedAt: null, quantity: { gt: 0 }, shop: { status: 'APPROVED' } },
      include: { shop: true, images: { orderBy: { position: 'asc' } } }, take: 200,
    }),
    db.favorite.count({ where: { userId, bookId: book.id } }),
  ]);
  const region = (await lastAddress(db, userId))?.region ?? null;
  const [tariffs, ratings, reviews] = await Promise.all([
    db.deliveryTariff.findMany({ where: { enabled: true, region: region ?? '' } }), shopRatings(db, [...new Set(rows.map((o) => o.shopId))]), bookReviews(db, book.id, 0, 1),
  ]);
  const grams = estimateWeight(book);
  /** Oxirgi manzil viloyatiga eng arzon yetkazish. Tarif yoki manzil bo'lmasa, null. */
  const fee = (o: (typeof rows)[number]) => deliveryOptions(tariffs, o.shop.region, region, grams).find((x) => x.method !== 'PICKUP')?.fee ?? null;
  // Standart tartib: yetkazish bilan umumiy narx. O'z viloyatidagi do'kondan bepul olib ketish mumkin.
  const sorted = rows.map((o) => ({ ...o, stale: isStale(o), deliveryFee: fee(o), shopRating: ratings.get(o.shopId) ?? null }))
    .map((o) => ({ o, total: Number(o.salePrice ?? o.price) + (o.shop.region === region ? 0 : o.deliveryFee ?? 0) }))
    .sort((a, b) => Number(a.o.stale) - Number(b.o.stale) || a.total - b.total).map((x) => x.o);
  return { book, offers: sorted, favorite: favorite > 0, rating: reviews.rating, reviewCount: reviews.total };
}

/** Yopilgan yoki yashirilgan karta sevimlilarda ham ko'rinmaydi. */
export async function listFavorites(db: Tx, userId: string, page: number, size: number) {
  const where = { userId, book: { status: 'ACTIVE' as const, category: { enabled: true } } };
  const [rows, total] = await Promise.all([
    db.favorite.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }), db.favorite.count({ where }),
  ]);
  return { items: await cards(db, rows.map((r) => r.bookId)), total };
}

export async function setFavorite(db: Tx, userId: string, id: string, on: boolean): Promise<void> {
  const { id: bookId } = await bookById(db, id);
  if (on) await db.favorite.createMany({ data: { userId, bookId }, skipDuplicates: true });
  else await db.favorite.deleteMany({ where: { userId, bookId } });
}

export const COMPLAINT_REASONS = ['PIRATED', 'BANNED', 'WRONG_INFO', 'OTHER'] as const satisfies readonly ComplaintReason[];

/** Bir odamning shu kitobga ochiq shikoyati bitta bo'ladi: qayta yuborsa, o'shasi yangilanadi. */
export async function complain(db: PrismaClient, userId: string, id: string, reason: ComplaintReason, note = ''): Promise<void> {
  const book = await bookById(db, id);
  const text = note.trim().slice(0, 500) || null;
  if (reason === 'OTHER' && (text ?? '').length < 5) throw new AppError('err.reason');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const { count } = await tx.complaint.updateMany({ where: { userId, bookId: book.id, closedAt: null }, data: { reason, note: text } });
    if (count) return;
    if ((await tx.complaint.count({ where: { userId, createdAt: { gt: new Date(Date.now() - 86_400_000) } } })) >= 20) throw new AppError('err.tooMany', {}, 429);
    await tx.complaint.create({ data: { userId, bookId: book.id, reason, note: text } });
    await enqueue(tx, await staffWith(tx, 'books.review'), {
      key: 'notify.complaint', params: { title: book.title, reason: { t: `complaint.${reason}` } }, buttons: [{ key: 'notify.openBook', data: `a:bk:${book.id}` }],
    });
  });
}
