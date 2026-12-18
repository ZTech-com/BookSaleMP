import type { PrismaClient, PromoCode, Promotion, Tx } from '@kb/db';
import { type Access, requirePermission } from './access.ts';
import { requirePro, shopWithRight } from './team.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { formatSom, MIN_PRICE, TIYIN } from './offers.ts';
import { getSettings } from './settings.ts';
import { consumeTotp } from './staff.ts';

/** Chegirma butun so'mgacha pastga yaxlitlanadi: chekda tiyin qolmaydi. */
const whole = (tiyin: number) => Math.floor(tiyin / TIYIN) * TIYIN;
const share = (sum: number, bps: number) => whole((sum * bps) / 10_000);
const MAX_CODES = 50;
const MAX_BUNDLES = 10;

export interface PricedLine {
  offerId: string;
  price: number;
  quantity: number;
  /** Ulgurji narx berilgan qatorga boshqa chegirma qo'shilmaydi. */
  bulk: boolean;
}

/** "3 ta kitob 100 000 so'm": to'plamga eng qimmat kitoblar tushadi, bitta kitob faqat bitta to'plamda. Foydasi yo'q to'plam qo'llanmaydi. */
export function bundleDiscount(bundles: Pick<Promotion, 'count' | 'price' | 'offerIds'>[], lines: PricedLine[]): number {
  const left = new Map(lines.filter((l) => !l.bulk).map((l) => [l.offerId, l.quantity]));
  const priceOf = new Map(lines.map((l) => [l.offerId, l.price]));
  let saved = 0;
  for (const b of bundles) {
    const units = b.offerIds.flatMap((id) => Array<string>(left.get(id) ?? 0).fill(id)).sort((x, y) => priceOf.get(y)! - priceOf.get(x)!);
    for (let at = 0; at + b.count! <= units.length; at += b.count!) {
      const set = units.slice(at, at + b.count!);
      const gain = set.reduce((sum, id) => sum + priceOf.get(id)!, 0) - Number(b.price);
      if (gain <= 0) break;
      saved += gain;
      for (const id of set) left.set(id, left.get(id)! - 1);
    }
  }
  return saved;
}

const live = (now = new Date()) => ({ enabled: true, OR: [{ endsAt: null }, { endsAt: { gt: now } }] });
export async function activePromotions(db: Tx, shopIds: string[]): Promise<Map<string, Promotion[]>> {
  return Map.groupBy(await db.promotion.findMany({ where: { shopId: { in: shopIds }, ...live() }, orderBy: { id: 'asc' } }), (p) => p.shopId);
}

export const promoKey = (text: string) => text.trim().toUpperCase();

/** Kodni topadi va shu odam uchun ishlashini tekshiradi. lock: oxirgi foydalanishni ikki kishi birga olmasin. */
export async function findPromo(db: Tx, userId: string, text: string, lock = false): Promise<PromoCode> {
  const code = promoKey(text);
  if (lock) await db.$queryRaw`SELECT id FROM promo_codes WHERE code = ${code} FOR UPDATE`;
  const promo = await db.promoCode.findUnique({ where: { code } });
  if (!promo || !promo.enabled) throw new AppError('err.promoUnknown');
  if (promo.endsAt && promo.endsAt <= new Date()) throw new AppError('err.promoEnded');
  if (promo.usageLimit !== null && (await db.promoUse.count({ where: { promoId: promo.id, releasedAt: null } })) >= promo.usageLimit) throw new AppError('err.promoUsedUp');
  if ((await db.promoUse.count({ where: { promoId: promo.id, userId, releasedAt: null } })) >= promo.perUser) throw new AppError('err.promoYours');
  return promo;
}

export interface Priced {
  shopId: string;
  itemsTotal: number;
  /** Ulgurji narxdagi qatorlar summasi: promokod ularga tegmaydi. */
  bulkTotal: number;
  bundle: number;
}
export interface Discount {
  shopDiscount: number;
  promoDiscount: number;
  bonusUsed: number;
}

/**
 * Har do'kon buyurtmasiga chegirmani taqsimlaydi. Tartib: to'plam, promokod, bonus.
 * Har buyurtmada kitob uchun kamida 1 000 so'm to'lanadi: nolga teng summani to'lov tizimi qabul qilmaydi.
 */
export function splitDiscounts(shops: Priced[], promo: PromoCode | null, bonus: { balance: number; maxBps: number }): Map<string, Discount> {
  const out = new Map(shops.map((s) => [s.shopId, { shopDiscount: Math.min(s.bundle, Math.max(0, s.itemsTotal - MIN_PRICE)), promoDiscount: 0, bonusUsed: 0 }]));
  const room = (s: Priced) => {
    const d = out.get(s.shopId)!;
    return Math.max(0, s.itemsTotal - MIN_PRICE - d.shopDiscount - d.promoDiscount - d.bonusUsed);
  };
  if (promo) {
    const mine = promo.shopId ? shops.filter((s) => s.shopId === promo.shopId) : shops;
    if (!mine.length) throw new AppError('err.promoShop');
    const base = (s: Priced) => Math.max(0, s.itemsTotal - s.bulkTotal - out.get(s.shopId)!.shopDiscount);
    const total = mine.reduce((sum, s) => sum + base(s), 0);
    if (total < Number(promo.minTotal) || !total) throw new AppError('err.promoMin', { min: formatSom(promo.minTotal) });
    const full = Math.min(total, promo.amount !== null ? Number(promo.amount) : share(total, promo.percent! * 100), Number(promo.maxDiscount ?? Number.MAX_SAFE_INTEGER));
    let left = full;
    for (const [i, s] of mine.entries()) {
      const part = Math.min(room(s), i === mine.length - 1 ? left : Math.min(left, whole((full * base(s)) / total)));
      const d = out.get(s.shopId)!;
      if (promo.shopId) d.shopDiscount += part;
      else d.promoDiscount = part;
      left -= part;
    }
    if (left === full) throw new AppError('err.promoMin', { min: formatSom(promo.minTotal) });
  }
  let balance = whole(Math.max(0, bonus.balance));
  for (const s of shops) {
    const d = out.get(s.shopId)!;
    d.bonusUsed = Math.min(balance, room(s), share(s.itemsTotal - d.shopDiscount - d.promoDiscount, bonus.maxBps));
    balance -= d.bonusUsed;
  }
  return out;
}

/** Xariddagi hamma buyurtma bekor bo'lsa, kod odamga qaytadi. */
export async function releasePromo(tx: Tx, groupId: string): Promise<void> {
  if (await tx.order.count({ where: { groupId, status: { notIn: ['CANCELLED', 'REJECTED', 'NOT_TAKEN', 'REFUNDED'] } } })) return;
  await tx.promoUse.updateMany({ where: { groupId, releasedAt: null }, data: { releasedAt: new Date() } });
}

// ---------- Do'kon va platforma boshqaruvi ----------

export interface CodeInput {
  code: string;
  percent: number | null;
  amount: number | null;
  maxDiscount: number | null;
  minTotal: number;
  usageLimit: number | null;
  perUser: number;
  endsAt: Date | null;
}

async function createCode(db: PrismaClient, userId: string, shopId: string | null, input: CodeInput): Promise<void> {
  const code = promoKey(input.code);
  if (!/^[A-Z0-9]{3,20}$/.test(code)) throw new AppError('err.promoCode');
  const { percent, amount } = input;
  if ((percent === null) === (amount === null) || (percent !== null && (percent < 1 || percent > 90)) || (amount !== null && amount < MIN_PRICE)) throw new AppError('err.promoValue');
  if (input.endsAt && input.endsAt <= new Date()) throw new AppError('err.promoDate');
  if ((await db.promoCode.count({ where: { shopId, enabled: true } })) >= MAX_CODES) throw new AppError('err.promoMany', { count: MAX_CODES });
  try {
    await db.$transaction(async (tx) => {
      const promo = await tx.promoCode.create({
        data: {
          code, shopId, percent, amount: amount === null ? null : BigInt(amount), maxDiscount: percent !== null && input.maxDiscount ? BigInt(input.maxDiscount) : null,
          minTotal: BigInt(input.minTotal), usageLimit: input.usageLimit, perUser: input.perUser, endsAt: input.endsAt, createdById: userId,
        },
      });
      await audit(tx, { actorId: userId, action: 'promo.create', entity: 'promo', entityId: promo.id, after: { code, shopId, percent, amount, usageLimit: input.usageLimit } });
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new AppError('err.promoTaken');
    throw error;
  }
}

async function switchCode(db: PrismaClient, userId: string, shopId: string | null, id: string, enabled: boolean): Promise<void> {
  const { count } = await db.promoCode.updateMany({ where: { id, shopId }, data: { enabled } });
  if (!count) throw notFound();
  await audit(db, { actorId: userId, action: 'promo.switch', entity: 'promo', entityId: id, after: { enabled } });
}

async function listCodes(db: Tx, shopId: string | null) {
  const codes = await db.promoCode.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' }, take: 100 });
  const uses = await db.promoUse.groupBy({ by: ['promoId'], where: { promoId: { in: codes.map((c) => c.id) }, releasedAt: null }, _count: true, _sum: { amount: true } });
  return codes.map((c) => {
    const u = uses.find((x) => x.promoId === c.id);
    return { ...c, used: u?._count ?? 0, given: u?._sum.amount ?? 0n };
  });
}

/** Do'kon chegirmalari egasining puli: menejer va sotuvchiga yopiq. */
export async function shopPromos(db: Tx, userId: string) {
  const shop = await shopWithRight(db, userId, 'managerPromos');
  const [promotions, codes] = await Promise.all([db.promotion.findMany({ where: { shopId: shop.id }, orderBy: { id: 'asc' } }), listCodes(db, shop.id)]);
  const offers = await db.offer.findMany({ where: { id: { in: promotions.flatMap((p) => p.offerIds) } }, select: { id: true, book: { select: { title: true } } } });
  const title = new Map(offers.map((o) => [o.id, o.book.title]));
  return { promotions: promotions.map((p) => ({ ...p, titles: p.offerIds.map((id) => title.get(id) ?? '—') })), codes };
}

export async function createShopCode(db: PrismaClient, userId: string, input: CodeInput) {
  const shop = await shopWithRight(db, userId, 'managerPromos');
  requirePro(shop);
  return createCode(db, userId, shop.id, input);
}
export const switchShopCode = async (db: PrismaClient, userId: string, id: string, enabled: boolean) => switchCode(db, userId, (await shopWithRight(db, userId, 'managerPromos')).id, id, enabled);

/** null: bepul yetkazish o'chadi. */
export async function setFreeDelivery(db: PrismaClient, userId: string, minTotal: number | null): Promise<void> {
  const shop = await shopWithRight(db, userId, 'managerPromos');
  if (minTotal !== null) requirePro(shop);
  if (minTotal !== null && minTotal < MIN_PRICE) throw new AppError('err.price');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    await tx.promotion.deleteMany({ where: { shopId: shop.id, kind: 'FREE_DELIVERY' } });
    if (minTotal !== null) await tx.promotion.create({ data: { shopId: shop.id, kind: 'FREE_DELIVERY', minTotal: BigInt(minTotal) } });
    await audit(tx, { actorId: userId, action: 'promo.freeDelivery', entity: 'shop', entityId: shop.id, after: { minTotal } });
  });
}

export async function createBundle(db: PrismaClient, userId: string, input: { count: number; price: number; offerIds: string[]; endsAt: Date | null }): Promise<void> {
  const shop = await shopWithRight(db, userId, 'managerPromos');
  requirePro(shop);
  const offerIds = [...new Set(input.offerIds)];
  if (input.price < MIN_PRICE) throw new AppError('err.price');
  if (input.endsAt && input.endsAt <= new Date()) throw new AppError('err.promoDate');
  const offers = await db.offer.findMany({ where: { id: { in: offerIds }, shopId: shop.id, archivedAt: null } });
  if (!offerIds.length || offers.length !== offerIds.length) throw notFound();
  // Eng qimmat kitoblar bilan ham arzon chiqmasa, to'plam hech qachon ishlamaydi.
  const best = Math.max(...offers.map((o) => Number(o.salePrice ?? o.price)));
  if (best * input.count <= input.price) throw new AppError('err.bundlePrice');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    if ((await tx.promotion.count({ where: { shopId: shop.id, kind: 'BUNDLE' } })) >= MAX_BUNDLES) throw new AppError('err.promoMany', { count: MAX_BUNDLES });
    const row = await tx.promotion.create({ data: { shopId: shop.id, kind: 'BUNDLE', count: input.count, price: BigInt(input.price), offerIds, endsAt: input.endsAt } });
    await audit(tx, { actorId: userId, action: 'promo.bundle', entity: 'shop', entityId: shop.id, after: { id: row.id, count: input.count, price: input.price, offers: offerIds.length } });
  });
}

export async function removeBundle(db: PrismaClient, userId: string, id: string): Promise<void> {
  const shop = await shopWithRight(db, userId, 'managerPromos');
  const { count } = await db.promotion.deleteMany({ where: { id, shopId: shop.id, kind: 'BUNDLE' } });
  if (!count) throw notFound();
  await audit(db, { actorId: userId, action: 'promo.bundleRemove', entity: 'shop', entityId: shop.id, before: { id } });
}

export async function adminCodes(db: Tx, access: Access) {
  requirePermission(access, 'marketing.edit');
  return listCodes(db, null);
}
/** Platforma promokodi platforma pulini sarflaydi, shuning uchun ikki bosqichli kod so'raladi. O'chirish kodsiz. */
export async function createPlatformCode(db: PrismaClient, access: Access, key: Buffer, input: CodeInput, code: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  await consumeTotp(db, access.user.id, key, code);
  await createCode(db, access.user.id, null, input);
}
export async function switchPlatformCode(db: PrismaClient, access: Access, key: Buffer, id: string, enabled: boolean, code: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  if (enabled) await consumeTotp(db, access.user.id, key, code);
  await switchCode(db, access.user.id, null, id, enabled);
}

/** Bonus bilan to'lash mumkin bo'lgan ulush: bonus yopiq bo'lsa 0. */
export async function bonusTerms(db: Tx, balance: number, wanted: boolean) {
  const s = await getSettings(db);
  return { balance: wanted && s.bonusOpen ? balance : 0, maxBps: s.bonusMaxBps };
}
