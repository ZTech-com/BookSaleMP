import type { Address, DeliveryMethod, Prisma, PrismaClient, Tx } from '@kb/db';
import { type DeliveryOption, deliveryOptions, estimateWeight } from './delivery.ts';
import { AppError } from './errors.ts';
import { onlineShops } from './money.ts';
import { activePromotions, bundleDiscount } from './promos.ts';
import { getSettings, tradeIsOpen } from './settings.ts';

export const MAX_CART = 50;

const offerInclude = { book: { include: { category: true } }, shop: true } satisfies Prisma.OfferInclude;
type CartOffer = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;

export const sellable = (o: CartOffer) =>
  o.status === 'ACTIVE' && !o.archivedAt && o.shop.status === 'APPROVED' && o.book.status === 'ACTIVE' && o.book.category.enabled;
export const unitPrice = (o: { price: bigint; salePrice: bigint | null }) => Number(o.salePrice ?? o.price);
/** Ulgurji narx: do'kon aytgan sondan kam bo'lmasa va muddati o'tmagan bo'lsa. Oddiy narx arzonlashib ketsa, o'sha olinadi. */
export function bulkPrice(item: { bulkPrice: bigint | null; bulkMin: number | null; bulkUntil: Date | null; quantity: number }, regular: number): number | null {
  const on = item.bulkPrice !== null && item.quantity >= (item.bulkMin ?? 0) && item.bulkUntil !== null && item.bulkUntil > new Date() && Number(item.bulkPrice) < regular;
  return on ? Number(item.bulkPrice) : null;
}

export async function requireTrade(db: Tx): Promise<void> {
  if (!tradeIsOpen(await getSettings(db))) throw new AppError('err.tradeClosed');
}

export async function setCartItem(db: PrismaClient, userId: string, offerId: string, quantity: number): Promise<void> {
  if (!quantity) {
    await db.cartItem.deleteMany({ where: { userId, offerId } });
    return;
  }
  await requireTrade(db);
  const offer = await db.offer.findUnique({ where: { id: offerId }, include: offerInclude });
  if (!offer || !sellable(offer) || !offer.quantity) throw new AppError('err.offerGone');
  // Oddiy tarifdagi do'kon kitobini ko'rsatadi, lekin onlayn sotmaydi: xaridor do'konga borib oladi.
  if (offer.shop.plan !== 'PRO') throw new AppError('err.shopBasic');
  // Do'kon egasi ham, xodimi ham o'z do'konidan buyurtma qilmaydi: savdo va reyting sun'iy oshmasin.
  if (offer.shop.ownerId === userId || (await db.shopMember.count({ where: { shopId: offer.shopId, userId } }))) throw new AppError('err.ownShop');
  if (quantity > offer.quantity) throw new AppError('err.notEnough', { title: offer.book.title, count: offer.quantity });
  if ((await db.cartItem.count({ where: { userId, offerId: { not: offerId } } })) >= MAX_CART) throw new AppError('err.cartFull', { count: MAX_CART });
  const fresh = !(await db.cartItem.count({ where: { userId, offerId } }));
  await db.cartItem.upsert({ where: { userId_offerId: { userId, offerId } }, create: { userId, offerId, quantity }, update: { quantity } });
  if (fresh) await countCart(db, userId, offerId, offer.bookId);
}

/** Voronka va kanal posti hisobi uchun: kitob savatga qo'yildi. */
async function countCart(db: Tx, userId: string, offerId: string, bookId: string): Promise<void> {
  await db.$executeRaw`INSERT INTO book_stats (book_id, day, views, carts) VALUES (${bookId}::uuid, (now() AT TIME ZONE 'Asia/Tashkent')::date, 0, 1) ON CONFLICT (book_id, day) DO UPDATE SET carts = book_stats.carts + 1`;
  await db.postVisit.updateMany({ where: { userId, cartAt: null, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) }, post: { offerId } }, data: { cartAt: new Date() } });
}

export const cartCount = async (db: Tx, userId: string) => (await db.cartItem.aggregate({ where: { userId }, _sum: { quantity: true } }))._sum.quantity ?? 0;

export interface CartLine {
  offer: CartOffer;
  quantity: number;
  /** Bir dona narxi: chegirma yoki ulgurji narx hisobga olingan. */
  price: number;
  bulk: boolean;
  /** Sotuvda bor va so'ralgan son yetadi. */
  available: boolean;
}
export interface CartShop {
  shop: CartOffer['shop'];
  lines: CartLine[];
  itemsTotal: number;
  /** Ulgurji narxdagi qatorlar summasi. */
  bulkTotal: number;
  /** To'plam chegirmasi. */
  bundle: number;
  /** Do'kon aksiyalari: savatda shart ko'rsatiladi. */
  bundles: { count: number; price: number }[];
  /** Kitoblar shu summadan oshsa, yetkazish bepul. */
  freeFrom: number | null;
  grams: number;
  options: DeliveryOption[];
  /** Do'konda onlayn to'lov bor. */
  online: boolean;
}

/** Savat do'konlar bo'yicha guruhlanadi, yetkazish haqi har do'kon uchun alohida. */
export async function cartByShop(db: Tx, userId: string, region: string | null): Promise<CartShop[]> {
  const [rows, tariffs] = await Promise.all([
    db.cartItem.findMany({ where: { userId }, include: { offer: { include: offerInclude } }, orderBy: [{ createdAt: 'asc' }, { offerId: 'asc' }] }),
    db.deliveryTariff.findMany({ where: { enabled: true, region: region ?? '' } }),
  ]);
  const groups = new Map<string, CartShop>();
  for (const row of rows) {
    const { offer, quantity } = row;
    const group = groups.get(offer.shopId) ?? { shop: offer.shop, lines: [], itemsTotal: 0, bulkTotal: 0, bundle: 0, bundles: [], freeFrom: null, grams: 0, options: [], online: false };
    const special = bulkPrice(row, unitPrice(offer));
    const price = special ?? unitPrice(offer);
    const available = sellable(offer) && offer.quantity >= quantity;
    group.lines.push({ offer, quantity, price, bulk: special !== null, available });
    if (available) {
      group.itemsTotal += price * quantity;
      if (special !== null) group.bulkTotal += price * quantity;
      group.grams += (offer.weightGrams ?? estimateWeight(offer.book)) * quantity;
    }
    groups.set(offer.shopId, group);
  }
  const ids = [...groups.keys()];
  const [online, promotions] = await Promise.all([onlineShops(db, ids), activePromotions(db, ids)]);
  return [...groups.values()].map((g) => {
    const mine = promotions.get(g.shop.id) ?? [];
    const bundles = mine.filter((p) => p.kind === 'BUNDLE');
    const bundle = bundleDiscount(bundles, g.lines.filter((l) => l.available).map((l) => ({ offerId: l.offer.id, price: l.price, quantity: l.quantity, bulk: l.bulk })));
    const min = mine.find((p) => p.kind === 'FREE_DELIVERY')?.minTotal;
    const freeFrom = min ? Number(min) : null;
    const free = freeFrom !== null && g.itemsTotal - bundle >= freeFrom;
    return {
      ...g, online: online.has(g.shop.id), bundle, freeFrom, options: deliveryOptions(tariffs, g.shop.region, region, g.grams).map((o) => (free ? { ...o, fee: 0 } : o)),
      bundles: bundles.filter((p) => g.lines.some((l) => p.offerIds.includes(l.offer.id))).map((p) => ({ count: p.count!, price: Number(p.price) })),
    };
  });
}

const cheapestFee = (options: DeliveryOption[]) => options.filter((o) => o.method !== 'PICKUP')[0]?.fee;

/** Bir necha do'kondagi savatning hammasi bitta do'konda bo'lsa va jami arzon tushsa, shu do'kon taklif qilinadi. */
export async function singleShopTip(db: Tx, groups: CartShop[], region: string | null): Promise<{ shopId: string; shop: string; saving: number } | null> {
  if (groups.length < 2 || !region) return null;
  const lines = groups.flatMap((g) => g.lines);
  const fees = groups.map((g) => cheapestFee(g.options));
  if (lines.some((l) => !l.available || l.bulk || l.offer.condition !== 'NEW') || fees.some((f) => f === undefined)) return null;
  const now = groups.reduce((sum, g, i) => sum + g.itemsTotal - g.bundle + fees[i]!, 0);
  const need = new Map<string, number>();
  for (const l of lines) need.set(l.offer.bookId, (need.get(l.offer.bookId) ?? 0) + l.quantity);
  const offers = await db.offer.findMany({
    where: { bookId: { in: [...need.keys()] }, condition: 'NEW', status: 'ACTIVE', archivedAt: null, shop: { status: 'APPROVED' } }, include: offerInclude,
  });
  const tariffs = await db.deliveryTariff.findMany({ where: { enabled: true, region } });
  const byShop = Map.groupBy(offers.filter((o) => o.quantity >= need.get(o.bookId)!), (o) => o.shopId);
  let best: { shopId: string; shop: string; saving: number } | null = null;
  for (const [shopId, found] of byShop) {
    if (new Set(found.map((o) => o.bookId)).size < need.size) continue;
    const { shop } = found[0]!;
    const grams = found.reduce((sum, o) => sum + estimateWeight(o.book) * need.get(o.bookId)!, 0);
    const fee = cheapestFee(deliveryOptions(tariffs, shop.region, region, grams));
    if (fee === undefined) continue;
    const saving = now - fee - found.reduce((sum, o) => sum + unitPrice(o) * need.get(o.bookId)!, 0);
    if (saving > 0 && saving > (best?.saving ?? 0)) best = { shopId, shop: shop.name, saving };
  }
  return best;
}

/** Savatdagi kitoblarni bitta do'kondagi shunday kitoblarga almashtiradi. */
export async function moveCart(db: PrismaClient, userId: string, shopId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const rows = await tx.cartItem.findMany({ where: { userId }, include: { offer: true } });
    const need = new Map<string, number>();
    for (const r of rows) need.set(r.offer.bookId, (need.get(r.offer.bookId) ?? 0) + r.quantity);
    const offers = await tx.offer.findMany({ where: { shopId, bookId: { in: [...need.keys()] }, condition: 'NEW' }, include: offerInclude });
    const fit = offers.filter((o) => sellable(o) && o.quantity >= need.get(o.bookId)!);
    if (fit.length < need.size || !rows.length) throw new AppError('err.offerGone');
    await tx.cartItem.deleteMany({ where: { userId } });
    await tx.cartItem.createMany({ data: fit.map((o) => ({ userId, offerId: o.id, quantity: need.get(o.bookId)! })) });
  });
}

export const lastAddress = (db: Tx, userId: string): Promise<Address | null> => db.address.findFirst({ where: { userId }, orderBy: { usedAt: 'desc' } });
export const listAddresses = (db: Tx, userId: string): Promise<Address[]> => db.address.findMany({ where: { userId }, orderBy: { usedAt: 'desc' }, take: 10 });
export const isPickup = (method: DeliveryMethod) => method === 'PICKUP';
