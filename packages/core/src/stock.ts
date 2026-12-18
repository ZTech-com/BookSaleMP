import type { PrismaClient, StockReason, Tx } from '@kb/db';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';

/**
 * Qoldiq harakatini filiallarga taqsimlab yozadi. Taklif qatori chaqiruvchida qulflangan bo'lishi kerak.
 * Filial aytilmasa: qo'shilgani asosiy filialga tushadi, ayirilgani avval asosiy filialdan, keyin eng ko'p qolgan filialdan olinadi.
 */
/** unit: do'kondagi sotuvda bir dona narxi (tiyin). Har yozuvga dona × narx summasi yoziladi: hisob-kitob shundan. */
export async function applyStock(tx: Tx, offerId: string, shopId: string, delta: number, reason: StockReason, actorId: string | null, branchId?: string | null, unit?: number): Promise<void> {
  if (!delta) return;
  const amount = (d: number) => (unit === undefined ? null : BigInt(unit * Math.abs(d)));
  if (branchId) {
    const branch = await tx.branch.findFirst({ where: { id: branchId, shopId, archivedAt: null } });
    if (!branch) throw notFound();
    if (delta < 0) {
      const row = await tx.stock.findUnique({ where: { offerId_branchId: { offerId, branchId } } });
      if ((row?.quantity ?? 0) + delta < 0) throw new AppError('err.branchStock', { count: row?.quantity ?? 0 }, 409);
    }
    await tx.stockMovement.create({ data: { offerId, branchId, delta, reason, actorId, amount: amount(delta) } });
    return;
  }
  const branches = await tx.branch.findMany({ where: { shopId, archivedAt: null }, include: { stock: { where: { offerId } } } });
  const main = branches.find((b) => b.isDefault) ?? branches[0];
  if (!main) throw notFound();
  if (delta > 0) {
    await tx.stockMovement.create({ data: { offerId, branchId: main.id, delta, reason, actorId, amount: amount(delta) } });
    return;
  }
  const order = [...branches].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (b.stock[0]?.quantity ?? 0) - (a.stock[0]?.quantity ?? 0));
  let need = -delta;
  for (const branch of order) {
    const take = Math.min(need, branch.stock[0]?.quantity ?? 0);
    if (take > 0) await tx.stockMovement.create({ data: { offerId, branchId: branch.id, delta: -take, reason, actorId, amount: amount(take) } });
    need -= take;
    if (!need) return;
  }
  throw new AppError('err.offerGone', {}, 409);
}

// ---------- Filiallar ----------

export interface BranchInput {
  name: string;
  region: string;
  address: string;
  latitude: number;
  longitude: number;
}
export const MAX_BRANCHES = 20;

/** Filialni do'kon egasi va menejeri boshqaradi. */
async function managedShop(db: Tx, userId: string) {
  const member = await db.shopMember.findFirst({ where: { userId, role: { in: ['OWNER', 'MANAGER'] } }, include: { shop: true } });
  if (!member || member.shop.status === 'SUSPENDED') throw notFound();
  return member.shop;
}

function cleanBranch(input: BranchInput): BranchInput {
  const name = input.name.replace(/\s+/g, ' ').trim();
  const address = input.address.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 80) throw new AppError('err.branchName');
  if (address.length < 5 || address.length > 200) throw new AppError('err.address2');
  if (Math.abs(input.latitude) > 90 || Math.abs(input.longitude) > 180) throw new AppError('err.location');
  return { ...input, name, address };
}

export async function listBranches(db: Tx, userId: string) {
  const shop = await managedShop(db, userId);
  const branches = await db.branch.findMany({ where: { shopId: shop.id, archivedAt: null }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  const sums = await db.stock.groupBy({ by: ['branchId'], where: { branchId: { in: branches.map((b) => b.id) } }, _sum: { quantity: true } });
  const count = new Map(sums.map((s) => [s.branchId, s._sum.quantity ?? 0]));
  return branches.map((b) => ({ ...b, quantity: count.get(b.id) ?? 0 }));
}

export async function saveBranch(db: PrismaClient, userId: string, id: string | null, input: BranchInput): Promise<string> {
  const data = cleanBranch(input);
  return db.$transaction(async (tx) => {
    const shop = await managedShop(tx, userId);
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    if (id) {
      const { count } = await tx.branch.updateMany({ where: { id, shopId: shop.id, archivedAt: null }, data });
      if (!count) throw notFound();
    } else {
      if ((await tx.branch.count({ where: { shopId: shop.id, archivedAt: null } })) >= MAX_BRANCHES) throw new AppError('err.branchLimit', { count: MAX_BRANCHES });
      id = (await tx.branch.create({ data: { ...data, shopId: shop.id } })).id;
    }
    await audit(tx, { actorId: userId, action: 'branch.save', entity: 'branch', entityId: id, after: { ...data } });
    return id;
  });
}

/** Asosiy filial va ichida kitob qolgan filial yopilmaydi: avval kitoblar boshqa filialga ko'chiriladi. */
export async function removeBranch(db: PrismaClient, userId: string, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const shop = await managedShop(tx, userId);
    const branch = await tx.branch.findFirst({ where: { id, shopId: shop.id, archivedAt: null } });
    if (!branch) throw notFound();
    if (branch.isDefault) throw new AppError('err.branchMain');
    const left = await tx.stock.aggregate({ where: { branchId: id }, _sum: { quantity: true } });
    if ((left._sum.quantity ?? 0) > 0) throw new AppError('err.branchNotEmpty');
    // Harakatlar tarixi saqlanadi: filial yozuvi qoladi, lekin ro'yxatdan chiqadi.
    await tx.branch.update({ where: { id }, data: { archivedAt: new Date() } });
    await audit(tx, { actorId: userId, action: 'branch.remove', entity: 'branch', entityId: id, before: { name: branch.name } });
  });
}

/** Bitta kitobning har filialdagi soni. */
export async function offerStock(db: Tx, userId: string, offerId: string) {
  const shop = await managedShop(db, userId);
  const offer = await db.offer.findFirst({ where: { id: offerId, shopId: shop.id } });
  if (!offer) throw notFound();
  const branches = await db.branch.findMany({ where: { shopId: shop.id, archivedAt: null }, include: { stock: { where: { offerId } } }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  return branches.map((b) => ({ id: b.id, name: b.name, isDefault: b.isDefault, quantity: b.stock[0]?.quantity ?? 0 }));
}

/** Bir filialdagi sonni yozadi. Jami son trigger orqali o'zi yangilanadi. */
export async function setBranchStock(db: PrismaClient, userId: string, offerId: string, branchId: string, quantity: number, reason: StockReason = 'MANUAL'): Promise<void> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 100_000) throw new AppError('err.quantity');
  await db.$transaction(async (tx) => {
    const shop = await managedShop(tx, userId);
    const [row] = await tx.$queryRaw<{ shop_id: string }[]>`SELECT shop_id FROM offers WHERE id = ${offerId}::uuid AND archived_at IS NULL FOR UPDATE`;
    if (row?.shop_id !== shop.id) throw notFound();
    const current = await tx.stock.findUnique({ where: { offerId_branchId: { offerId, branchId } } });
    await applyStock(tx, offerId, shop.id, quantity - (current?.quantity ?? 0), reason, userId, branchId);
  });
}

/** Filiallar orasida ko'chirish: jami son o'zgarmaydi, ikki harakat bitta tranzaksiyada yoziladi. */
export async function moveStock(db: PrismaClient, userId: string, offerId: string, from: string, to: string, quantity: number): Promise<void> {
  if (from === to) throw new AppError('err.branchSame');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) throw new AppError('err.quantity');
  await db.$transaction(async (tx) => {
    const shop = await managedShop(tx, userId);
    const [row] = await tx.$queryRaw<{ shop_id: string }[]>`SELECT shop_id FROM offers WHERE id = ${offerId}::uuid AND archived_at IS NULL FOR UPDATE`;
    if (row?.shop_id !== shop.id) throw notFound();
    await applyStock(tx, offerId, shop.id, -quantity, 'TRANSFER', userId, from);
    await applyStock(tx, offerId, shop.id, quantity, 'TRANSFER', userId, to);
  });
}

/** Ikki nuqta orasidagi masofa, km (gaversinus). */
export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
