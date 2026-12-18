import { Prisma, type OfferGrade, type OfferStatus, type PrismaClient, type Shop, type StockReason, type Tx } from '@kb/db';
import { audit } from './audit.ts';
import { hasRight, myShop } from './team.ts';
import { type BookInput, bookInclude, createBook, findTwin, updateBook } from './books.ts';
import { AppError, notFound } from './errors.ts';
import { requireOwnImages } from './images.ts';
import { applyStock } from './stock.ts';

/** Narx tiyinda saqlanadi, odam so'mda yozadi. */
export const TIYIN = 100;
export const MIN_PRICE = 1_000 * TIYIN;
export const MAX_PRICE = 100_000_000 * TIYIN;
export const MAX_QUANTITY = 100_000;
export const MAX_IMAGES = 6;
const STALE_MS = 30 * 86_400_000;
export const GRADES = ['EXCELLENT', 'GOOD', 'FAIR'] as const satisfies readonly OfferGrade[];

export const isStale = (offer: { confirmedAt: Date }) => Date.now() - offer.confirmedAt.getTime() > STALE_MS;
/** Do'kondan qoldiqni tasdiqlash so'raladigan vaqt. */
const CONFIRM_MS = 14 * 86_400_000;
export const needsConfirm = (offer: { confirmedAt: Date }) => Date.now() - offer.confirmedAt.getTime() > CONFIRM_MS;
export const formatSom = (tiyin: number | bigint) => String(Math.round(Number(tiyin) / TIYIN)).replace(/\B(?=(\d{3})+$)/g, ' ');

/** "45 000", "45000 so‘m", "45 ming" → tiyin. */
export function parsePrice(text: string): number {
  const m = /^(\d{1,3}(?:[ .,'’]\d{3})+|\d+)\s*(ming|минг|тыс\.?)?\s*(so[‘’'`ʻ]?m|сўм|сум)?$/i.exec(text.replace(/\s+/g, ' ').trim());
  const price = Number(m?.[1]?.replace(/\D/g, '')) * (m?.[2] ? 1000 : 1) * TIYIN;
  return checkPrice(m ? price : 0);
}
export function checkPrice(price: number): number {
  if (!Number.isSafeInteger(price) || price < MIN_PRICE || price > MAX_PRICE) throw new AppError('err.price');
  return price;
}
export function parseQuantity(text: string): number {
  const quantity = /^\d{1,6}$/.test(text.trim()) ? Number(text) : NaN;
  if (!(quantity >= 0 && quantity <= MAX_QUANTITY)) throw new AppError('err.quantity');
  return quantity;
}

/** Kitob bilan ishlash huquqi: do'kon egasi yoki menejeri. Begona odamga do'kon bo'limi yo'qdek ko'rinadi. */
/** Kitob va qoldiq bilan ishlash: egasi, menejer yoki egasi ruxsat bergan sotuvchi. */
export async function requireShop(db: Tx, userId: string): Promise<Shop> {
  const mine = await myShop(db, userId);
  if (!mine || (mine.role === 'CLERK' && !hasRight(mine, 'clerkCatalog'))) throw notFound();
  return mine.shop;
}
async function writableShop(db: Tx, userId: string): Promise<Shop> {
  const shop = await requireShop(db, userId);
  if (shop.status === 'SUSPENDED') throw new AppError('err.shopSuspended');
  return shop;
}

export interface OfferInput {
  price: number;
  quantity: number;
  grade?: OfferGrade | null | undefined;
  note?: string | null | undefined;
  imageIds?: string[] | undefined;
}

/** Qatorni qulflab, kerakli songa yetkazadigan harakatni yozadi. Boshqa amal qoldiqni shu orada o'zgartira olmaydi. */
export async function setQuantity(tx: Tx, offerId: string, shopId: string, quantity: number, reason: StockReason, actorId: string) {
  const [row] = await tx.$queryRaw<{ quantity: number }[]>`SELECT quantity FROM offers WHERE id = ${offerId}::uuid FOR UPDATE`;
  await applyStock(tx, offerId, shopId, quantity - row!.quantity, reason, actorId);
}

async function attachImages(tx: Tx, offerId: string, imageIds: string[]) {
  await tx.offerImage.deleteMany({ where: { offerId } });
  await tx.offerImage.createMany({ data: [...new Set(imageIds)].map((imageId, position) => ({ offerId, imageId, position })) });
}

/** Ishlatilgan kitobga holat darajasi va kamida 2 ta haqiqiy rasm shart. */
function checkUsed(input: OfferInput) {
  if (!input.grade) return;
  const count = new Set(input.imageIds).size;
  if (count < 2 || count > MAX_IMAGES) throw new AppError('err.usedImages');
}

/** Yangi kitob do'konda bor bo'lsa, narx va qoldiq yangilanadi, ikkinchi taklif ochilmaydi. */
export async function putOffer(tx: Tx, shop: Shop, userId: string, bookId: string, input: OfferInput, reason: StockReason = 'INITIAL') {
  const book = await tx.book.findUnique({ where: { id: bookId } });
  if (!book || book.status === 'MERGED') throw notFound();
  if (book.status === 'BLOCKED') throw new AppError('err.bookBlocked');
  checkUsed(input);
  checkPrice(input.price);
  // Shu do'konning parallel so'rovlari navbatda turadi: bir kitobga ikki taklif ochilmaydi.
  await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
  const data = { price: BigInt(input.price), salePrice: null, status: 'ACTIVE' as const, confirmedAt: new Date(), note: input.note?.trim() || null };
  const existing = input.grade ? null : await tx.offer.findFirst({ where: { shopId: shop.id, bookId, condition: 'NEW', archivedAt: null } });
  const offer = existing
    ? await tx.offer.update({ where: { id: existing.id }, data })
    : await tx.offer.create({ data: { ...data, shopId: shop.id, bookId, condition: input.grade ? 'USED' : 'NEW', grade: input.grade ?? null } });
  if (input.imageIds?.length) {
    await requireOwnImages(tx, userId, input.imageIds);
    await attachImages(tx, offer.id, input.imageIds);
  }
  await setQuantity(tx, offer.id, shop.id, input.quantity, existing && reason === 'INITIAL' ? 'MANUAL' : reason, userId);
  return { offerId: offer.id, created: !existing };
}

export const addOffer = (db: PrismaClient, userId: string, bookId: string, input: OfferInput) =>
  db.$transaction(async (tx) => putOffer(tx, await writableShop(tx, userId), userId, bookId, input));

/** Bazada yo'q kitob: karta moderatorga boradi, taklif esa darhol do'kon ro'yxatiga tushadi. */
export async function addNewBook(db: PrismaClient, userId: string, book: BookInput, offer: OfferInput) {
  try {
    return await db.$transaction(async (tx) => {
      const shop = await writableShop(tx, userId);
      if (book.coverImageId) await requireOwnImages(tx, userId, [book.coverImageId]);
      const twin = book.barcode ? null : await findTwin(tx, book);
      const bookId = twin?.id ?? (await createBook(tx, book, 'PENDING', shop.id)).id;
      return { ...(await putOffer(tx, shop, userId, bookId, offer)), bookId };
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002' && book.barcode) throw new AppError('err.barcodeTaken', { barcode: book.barcode });
    throw error;
  }
}

/** Kartani ochgan do'kon uni tasdiqlanguncha yoki "ma'lumoti xato" deb qaytarilganda tuzata oladi. */
export const canFixBook = (book: { createdByShop: string | null; status: string; statusCode: string | null }, shopId: string) =>
  book.createdByShop === shopId && (book.status === 'PENDING' || (book.status === 'BLOCKED' && book.statusCode === 'wrong_info'));

export const fixBook = (db: PrismaClient, userId: string, bookId: string, input: BookInput) =>
  db.$transaction(async (tx) => {
    const shop = await writableShop(tx, userId);
    const book = await tx.book.findUnique({ where: { id: bookId } });
    if (!book || !canFixBook(book, shop.id)) throw notFound();
    if (input.coverImageId && input.coverImageId !== book.coverImageId) await requireOwnImages(tx, userId, [input.coverImageId]);
    await updateBook(tx, bookId, input);
    const { count } = await tx.book.updateMany({
      where: { id: bookId, status: book.status }, data: { status: 'PENDING', statusCode: null, statusNote: null },
    });
    if (!count) throw new AppError('err.bookChanged', {}, 409);
  });

const offerInclude = {
  book: { include: bookInclude }, images: { orderBy: { position: 'asc' as const } },
} satisfies Prisma.OfferInclude;
export type ShopOffer = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;

export const OFFER_FILTERS = ['all', 'empty', 'hidden', 'stale', 'pending'] as const;
export type OfferFilter = (typeof OFFER_FILTERS)[number];
export const isOfferFilter = (v: string): v is OfferFilter => (OFFER_FILTERS as readonly string[]).includes(v);

function filterWhere(shopId: string, filter: OfferFilter, tokens: string[]): Prisma.OfferWhereInput {
  const by: Record<OfferFilter, Prisma.OfferWhereInput> = {
    all: {}, empty: { quantity: 0 }, hidden: { status: 'HIDDEN' }, stale: { quantity: { gt: 0 }, confirmedAt: { lt: new Date(Date.now() - CONFIRM_MS) } },
    pending: { book: { status: { in: ['PENDING', 'BLOCKED'] } } },
  };
  return { shopId, archivedAt: null, AND: [by[filter], ...tokens.map((token) => ({ book: { searchText: { contains: token } } }))] };
}

export async function listShopOffers(db: Tx, userId: string, filter: OfferFilter, tokens: string[], page: number, size: number) {
  const shop = await requireShop(db, userId);
  const where = filterWhere(shop.id, filter, tokens);
  const [items, total] = await Promise.all([
    db.offer.findMany({ where, include: offerInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page * size, take: size }),
    db.offer.count({ where }),
  ]);
  return { items, total, shop };
}

/** Do'kon faqat o'z taklifini oladi. Boshqasining ID si yo'q sahifadek javob beradi. */
export async function shopOffer(db: Tx, userId: string, offerId: string): Promise<ShopOffer> {
  const shop = await requireShop(db, userId);
  const offer = await db.offer.findFirst({ where: { id: offerId, shopId: shop.id, archivedAt: null }, include: offerInclude });
  if (!offer) throw notFound();
  return offer;
}

export interface OfferPatch {
  price?: number | undefined;
  salePrice?: number | null | undefined;
  quantity?: number | undefined;
  status?: OfferStatus | undefined;
  note?: string | null | undefined;
  grade?: OfferGrade | undefined;
  imageIds?: string[] | undefined;
  /** Do'kon tortib tasdiqlagan og'irlik, gramm. null: taxminiy og'irlikka qaytadi. */
  weightGrams?: number | null | undefined;
}

export async function patchOffer(db: PrismaClient, userId: string, offerId: string, patch: OfferPatch, reason: StockReason = 'MANUAL'): Promise<void> {
  if (patch.weightGrams != null && (!Number.isInteger(patch.weightGrams) || patch.weightGrams < 10 || patch.weightGrams > 30_000)) throw new AppError('err.weight');
  await db.$transaction(async (tx) => {
    const shop = await writableShop(tx, userId);
    await tx.$queryRaw`SELECT id FROM offers WHERE id = ${offerId}::uuid FOR UPDATE`;
    const offer = await shopOffer(tx, userId, offerId);
    const price = patch.price === undefined ? Number(offer.price) : checkPrice(patch.price);
    const current = offer.salePrice === null ? null : Number(offer.salePrice);
    // Asosiy narx chegirmadagi narxdan pastga tushsa, chegirmaning ma'nosi qolmaydi.
    const salePrice = patch.salePrice === undefined ? (current !== null && current < price ? current : null) : patch.salePrice;
    if (salePrice !== null && (checkPrice(salePrice), salePrice >= price)) throw new AppError('err.salePrice');
    if (patch.grade && offer.condition !== 'USED') throw new AppError('err.usedImages');
    if (patch.imageIds) {
      if (offer.condition === 'USED') checkUsed({ price, quantity: 0, grade: patch.grade ?? offer.grade, imageIds: patch.imageIds });
      const known = new Set(offer.images.map((i) => i.imageId));
      await requireOwnImages(tx, userId, patch.imageIds.filter((id) => !known.has(id)));
      await attachImages(tx, offerId, patch.imageIds);
    }
    await tx.offer.update({
      where: { id: offerId },
      data: {
        price: BigInt(price), salePrice: salePrice === null ? null : BigInt(salePrice),
        ...(patch.status ? { status: patch.status } : {}), ...(patch.grade ? { grade: patch.grade } : {}),
        ...(patch.note === undefined ? {} : { note: patch.note?.trim() || null }),
        ...(patch.quantity === undefined ? {} : { confirmedAt: new Date() }),
        ...(patch.weightGrams === undefined ? {} : { weightGrams: patch.weightGrams }),
      },
    });
    if (patch.quantity !== undefined) await setQuantity(tx, offerId, shop.id, patch.quantity, reason, userId);
  });
}

/** Ro'yxatdagi +1 / −1. Ikki marta bosilsa ham, nolinchi qoldiqdan pastga tushmaydi. */
export async function stepStock(db: PrismaClient, userId: string, offerId: string, delta: 1 | -1): Promise<void> {
  await db.$transaction(async (tx) => {
    const shop = await writableShop(tx, userId);
    await tx.$queryRaw`SELECT id FROM offers WHERE id = ${offerId}::uuid FOR UPDATE`;
    const { quantity } = await shopOffer(tx, userId, offerId);
    const next = Math.min(MAX_QUANTITY, Math.max(0, quantity + delta));
    await setQuantity(tx, offerId, shop.id, next, 'MANUAL', userId);
    await tx.offer.update({ where: { id: offerId }, data: { confirmedAt: new Date() } });
  });
}

/** Ro'yxatdan olib tashlanadi, lekin qoldiq tarixi saqlanadi. */
export const archiveOffer = (db: PrismaClient, userId: string, offerId: string) =>
  db.$transaction(async (tx) => {
    const shop = await writableShop(tx, userId);
    const offer = await shopOffer(tx, userId, offerId);
    await setQuantity(tx, offerId, shop.id, 0, 'ARCHIVE', userId);
    await tx.offer.update({ where: { id: offer.id }, data: { archivedAt: new Date() } });
  });

export type BulkAction = { type: 'price' | 'discount'; percent: number } | { type: 'hide' | 'show' | 'confirm' };

/** Narx 100 so'mgacha yaxlitlanadi. Chegaradan chiqadigan kitoblar o'zgarmaydi va soni qaytariladi. */
export async function bulkOffers(
  db: PrismaClient, userId: string, scope: { ids: string[] } | { filter: OfferFilter; tokens: string[] }, action: BulkAction,
): Promise<{ changed: number; skipped: number }> {
  return db.$transaction(async (tx) => {
    const shop = await writableShop(tx, userId);
    const where: Prisma.OfferWhereInput = 'ids' in scope ? { shopId: shop.id, archivedAt: null, id: { in: scope.ids } } : filterWhere(shop.id, scope.filter, scope.tokens);
    const ids = (await tx.offer.findMany({ where, select: { id: true } })).map((o) => o.id);
    if (!ids.length) return { changed: 0, skipped: 0 };
    const mine = Prisma.sql`id = ANY(${ids}::uuid[])`;
    const step = 100 * TIYIN;
    let changed: number;
    if (action.type === 'price') {
      const factor = (100 + action.percent) / 100;
      const price = Prisma.sql`(round(price * ${factor}::numeric / ${step}) * ${step})::bigint`;
      const sale = Prisma.sql`(round(sale_price * ${factor}::numeric / ${step}) * ${step})::bigint`;
      changed = await tx.$executeRaw`UPDATE offers SET price = ${price}, sale_price = CASE WHEN ${sale} < ${price} THEN ${sale} END, updated_at = now()
        WHERE ${mine} AND ${price} BETWEEN ${MIN_PRICE} AND ${MAX_PRICE} AND (sale_price IS NULL OR ${sale} > 0)`;
    } else if (action.type === 'discount') {
      const sale = Prisma.sql`(round(price * ${(100 - action.percent) / 100}::numeric / ${step}) * ${step})::bigint`;
      changed = action.percent === 0
        ? await tx.$executeRaw`UPDATE offers SET sale_price = NULL, updated_at = now() WHERE ${mine}`
        : await tx.$executeRaw`UPDATE offers SET sale_price = ${sale}, updated_at = now() WHERE ${mine} AND ${sale} >= ${MIN_PRICE} AND ${sale} < price`;
    } else {
      const data = action.type === 'confirm' ? { confirmedAt: new Date() } : { status: action.type === 'hide' ? ('HIDDEN' as const) : ('ACTIVE' as const) };
      changed = (await tx.offer.updateMany({ where: { id: { in: ids } }, data })).count;
    }
    await audit(tx, {
      actorId: userId, action: `offers.${action.type}`, entity: 'shop', entityId: shop.id,
      after: { changed, ...('percent' in action ? { percent: action.percent } : {}) },
    });
    return { changed, skipped: ids.length - changed };
  });
}

/**
 * Bozordagi narx: shu kitobni boshqa tasdiqlangan do'konlar yangi holatda qanchaga sotmoqda.
 * Sotuvchi narx qo'yishdan oldin ko'radi. Narxlar xaridorga baribir ochiq, do'kon nomi ko'rsatilmaydi.
 */
export async function priceHint(db: Tx, userId: string, bookId: string) {
  const shop = await requireShop(db, userId);
  const rows = await db.offer.findMany({
    where: { bookId, shopId: { not: shop.id }, archivedAt: null, status: 'ACTIVE', grade: null, quantity: { gt: 0 }, shop: { status: 'APPROVED' } },
    select: { price: true, salePrice: true },
  });
  const prices = rows.map((r) => Number(r.salePrice ?? r.price)).sort((a, b) => a - b);
  if (!prices.length) return { shops: 0, min: null, median: null, max: null };
  const mid = prices.length >> 1;
  const median = prices.length % 2 ? prices[mid]! : Math.round((prices[mid - 1]! + prices[mid]!) / 2);
  return { shops: prices.length, min: prices[0]!, median, max: prices.at(-1)! };
}
