import type { OrderStatus, PrismaClient, Tx } from '@kb/db';
import { audit } from './audit.ts';
import { randomToken, sha256 } from './crypto.ts';
import { AppError, notFound } from './errors.ts';
import { type OfferPatch, patchOffer } from './offers.ts';
import { getSettings } from './settings.ts';

/** Bir do'konga ko'pi bilan shuncha faol kalit. */
export const MAX_TOKENS = 5;
const PREFIX = 'kb_';

/** Kalitni faqat do'kon egasi yaratadi: u do'kon nomidan narx va qoldiqni o'zgartira oladi. */
async function ownerShop(db: Tx, userId: string) {
  const shop = await db.shop.findUnique({ where: { ownerId: userId } });
  if (!shop || shop.status !== 'APPROVED') throw notFound();
  return shop;
}

/** Kalit faqat bir marta, yaratilganda ko'rsatiladi. Bazada xeshi turadi. */
export async function createApiToken(db: PrismaClient, userId: string, name: string): Promise<{ id: string; token: string }> {
  const label = name.replace(/\s+/g, ' ').trim();
  if (label.length < 2 || label.length > 60) throw new AppError('err.tokenName');
  const token = `${PREFIX}${randomToken(32)}`;
  const id = await db.$transaction(async (tx) => {
    const shop = await ownerShop(tx, userId);
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    if ((await tx.apiToken.count({ where: { shopId: shop.id, revokedAt: null } })) >= MAX_TOKENS) throw new AppError('err.tokenLimit', { count: MAX_TOKENS });
    const row = await tx.apiToken.create({ data: { shopId: shop.id, name: label, tokenHash: sha256(token), prefix: token.slice(0, 8), createdById: userId } });
    await audit(tx, { actorId: userId, action: 'api.token', entity: 'shop', entityId: shop.id, after: { token: row.id, name: label } });
    return row.id;
  });
  return { id, token };
}

export async function listApiTokens(db: Tx, userId: string) {
  const shop = await ownerShop(db, userId);
  return db.apiToken.findMany({ where: { shopId: shop.id, revokedAt: null }, orderBy: { createdAt: 'desc' } });
}

export async function revokeApiToken(db: PrismaClient, userId: string, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const shop = await ownerShop(tx, userId);
    const { count } = await tx.apiToken.updateMany({ where: { id, shopId: shop.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!count) throw notFound();
    await audit(tx, { actorId: userId, action: 'api.revoke', entity: 'shop', entityId: shop.id, after: { token: id } });
  });
}

export interface ApiCaller {
  tokenId: string;
  shopId: string;
  /** Kalitni yaratgan do'kon egasi: o'zgarishlar uning nomidan yoziladi. */
  ownerId: string;
}

/** Kalit to'g'ri, bekor qilinmagan, do'kon tasdiqlangan va API yoqilgan bo'lsagina ishlaydi. Aks holda null (401). */
export async function apiCaller(db: PrismaClient, header: string | undefined): Promise<ApiCaller | null> {
  const token = /^Bearer\s+(kb_[A-Za-z0-9_-]{20,80})$/.exec(header ?? '')?.[1];
  if (!token || !(await getSettings(db)).apiEnabled) return null;
  const row = await db.apiToken.findUnique({ where: { tokenHash: sha256(token) }, include: { shop: true } });
  if (!row || row.revokedAt || row.shop.status !== 'APPROVED' || row.shop.ownerId !== row.createdById) return null;
  // Har so'rovda yozilmaydi: daqiqasiga bir marta yetarli.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) await db.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  return { tokenId: row.id, shopId: row.shopId, ownerId: row.createdById };
}

// ---------- Tashqi dastur uchun amallar ----------

export async function apiOffers(db: Tx, caller: ApiCaller, page: number, size: number, barcode: string | null) {
  const where = { shopId: caller.shopId, archivedAt: null, ...(barcode ? { book: { barcode } } : {}) };
  const [items, total] = await Promise.all([
    db.offer.findMany({
      where, include: { book: { select: { title: true, barcode: true } }, stock: { include: { branch: { select: { name: true, archivedAt: true } } } } },
      orderBy: { createdAt: 'asc' }, skip: page * size, take: size,
    }),
    db.offer.count({ where }),
  ]);
  return {
    total,
    items: items.map((o) => ({
      id: o.id, bookId: o.bookId, title: o.book.title, barcode: o.book.barcode, condition: o.condition, status: o.status,
      price: Number(o.price), salePrice: o.salePrice === null ? null : Number(o.salePrice), quantity: o.quantity, weightGrams: o.weightGrams,
      branches: o.stock.filter((s) => !s.branch.archivedAt).map((s) => ({ branchId: s.branchId, name: s.branch.name, quantity: s.quantity })),
      updatedAt: o.updatedAt.toISOString(),
    })),
  };
}

/** Narx va jami qoldiq. Qoldiq har doim stock_movements orqali, "API" sababi bilan yoziladi. */
export async function apiPatchOffer(db: PrismaClient, caller: ApiCaller, offerId: string, patch: Pick<OfferPatch, 'price' | 'salePrice' | 'quantity'>): Promise<void> {
  const offer = await db.offer.findFirst({ where: { id: offerId, shopId: caller.shopId, archivedAt: null } });
  if (!offer) throw notFound();
  await patchOffer(db, caller.ownerId, offerId, patch, 'API');
  await audit(db, { actorId: caller.ownerId, action: 'api.offer', entity: 'offer', entityId: offerId, after: { token: caller.tokenId, ...patch } });
}

/** Buyurtmalar xaridorning shaxsiy ma'lumotisiz: ism, telefon va manzil faqat botda ko'rinadi. */
export async function apiOrders(db: Tx, caller: ApiCaller, page: number, size: number, status: OrderStatus | null, since: Date | null) {
  const where = { shopId: caller.shopId, ...(status ? { status } : {}), ...(since ? { updatedAt: { gt: since } } : {}) };
  const [items, total] = await Promise.all([
    db.order.findMany({ where, include: { items: { include: { book: { select: { barcode: true } } } } }, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }),
    db.order.count({ where }),
  ]);
  return {
    total,
    items: items.map((o) => ({
      id: o.id, code: o.code, status: o.status, method: o.method, payment: o.payment, paid: Boolean(o.paidAt),
      itemsTotal: Number(o.itemsTotal), deliveryFee: Number(o.deliveryFee), total: Number(o.total), region: o.region,
      items: o.items.map((i) => ({ offerId: i.offerId, title: i.title, barcode: i.book.barcode, quantity: i.quantity, price: Number(i.price) })),
      createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(),
    })),
  };
}
