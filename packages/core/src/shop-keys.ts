// Superadmin do'konni o'zi tayyorlaydi va parol beradi. Sotuvchi botda yoki ilovada shu parolni yozib,
// ofertaga rozi bo'lgach, do'kon tasdiqlangan holda ochiladi va u egasi bo'ladi.
// Parolning o'zi hech qayerda saqlanmaydi: faqat scrypt xeshi. Bir parol bitta do'konni bir marta ochadi.
import type { PrismaClient, ShopKey, Tx } from '@kb/db';
import { type Access, requireSuperadmin, staffWith } from './access.ts';
import { ADMIN_LOCK_MS, ADMIN_MAX_FAILS, checkAdminLogin, hashAdminLogin } from './admin-login.ts';
import { isRegion, parseAddress, parseHours, parseLocation, parseName, parsePhone, parseTaxId, regionKey } from './application.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { DAY_SETS, type DaySet, maskPhone } from './format.ts';
import { enqueue } from './outbox.ts';
import { currentOffer } from './policy.ts';

export const SHOP_KEY_FORM = 'shop_key';
export const SHOP_KEY_MIN = 8;
export const SHOP_KEY_MAX = 64;

export interface ShopKeyInput {
  name: string;
  phone: string;
  region: string;
  address: string;
  /** "41.31, 69.24" yoki Google/Yandex xarita havolasi. */
  location: string;
  /** "9:00-20:00" */
  hours: string;
  days: string;
  taxId: string;
  password: string;
  /** Yangi do'kon tarifi. Berilmasa, Oddiy. */
  plan?: 'BASIC' | 'PRO' | undefined;
}

/**
 * Xarita havolasi yoki "kenglik, uzunlik" dan joy. Yandex havolasida tartib teskari (uzunlik, kenglik): O'zbekiston
 * chegarasiga qarab o'zi aniqlanadi.
 */
export function parseCoords(text: string) {
  const m = /(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(text.replace(/%2C/gi, ','));
  if (!m) throw new AppError('err.coords');
  const [a, b] = [Number(m[1]), Number(m[2])];
  const swap = a > 50 && b < 50;
  return parseLocation(swap ? b : a, swap ? a : b);
}

export function checkKeyPassword(password: string): string {
  const value = password.trim();
  if (value.length < SHOP_KEY_MIN || value.length > SHOP_KEY_MAX) throw new AppError('err.shopKeyLength', { min: SHOP_KEY_MIN });
  return value;
}

const open = { usedAt: null, revokedAt: null } as const;

/** Ikki ochiq taklifga bir xil parol berilsa, kim qaysi do'konga kirishini aniqlab bo'lmaydi. */
export async function assertPasswordFree(db: Tx, password: string, exceptId?: string) {
  const keys = await db.shopKey.findMany({ where: { ...open, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { passwordHash: true } });
  if (keys.some((k) => checkAdminLogin(password, k.passwordHash))) throw new AppError('err.shopKeyTaken');
}

export async function createShopKey(db: PrismaClient, access: Access, input: ShopKeyInput) {
  requireSuperadmin(access);
  if (!isRegion(input.region)) throw new AppError('err.expiredButton');
  if (!Object.hasOwn(DAY_SETS, input.days)) throw new AppError('err.expiredButton');
  const password = checkKeyPassword(input.password);
  const { opensAt, closesAt } = parseHours(input.hours);
  const { latitude, longitude } = parseCoords(input.location);
  const data = {
    name: parseName(input.name), phone: parsePhone(input.phone), region: input.region, address: parseAddress(input.address),
    latitude, longitude, opensAt, closesAt, workDays: [...DAY_SETS[input.days as DaySet]], taxId: parseTaxId(input.taxId),
    plan: input.plan === 'PRO' ? 'PRO' as const : 'BASIC' as const,
  };
  return db.$transaction(async (tx) => {
    await assertPasswordFree(tx, password);
    const key = await tx.shopKey.create({ data: { ...data, passwordHash: hashAdminLogin(password), createdById: access.user.id } });
    await audit(tx, {
      actorId: access.user.id, action: 'shopKey.create', entity: 'shopKey', entityId: key.id,
      after: { name: data.name, phone: maskPhone(data.phone), region: data.region },
    });
    return key;
  });
}

export async function listShopKeys(db: Tx, access: Access) {
  requireSuperadmin(access);
  return db.shopKey.findMany({ where: { transferShopId: null }, orderBy: { createdAt: 'desc' }, take: 100 });
}

async function openKey(tx: Tx, id: string): Promise<ShopKey> {
  const key = await tx.shopKey.findUnique({ where: { id } });
  if (!key) throw notFound();
  if (key.usedAt || key.revokedAt) throw new AppError('err.shopKeyClosed', {}, 409);
  return key;
}

export async function changeShopKeyPassword(db: PrismaClient, access: Access, id: string, raw: string) {
  requireSuperadmin(access);
  const password = checkKeyPassword(raw);
  await db.$transaction(async (tx) => {
    await openKey(tx, id);
    await assertPasswordFree(tx, password, id);
    await tx.shopKey.update({ where: { id }, data: { passwordHash: hashAdminLogin(password) } });
    await audit(tx, { actorId: access.user.id, action: 'shopKey.password', entity: 'shopKey', entityId: id });
  });
}

export async function revokeShopKey(db: PrismaClient, access: Access, id: string) {
  requireSuperadmin(access);
  await db.$transaction(async (tx) => {
    await openKey(tx, id);
    await tx.shopKey.update({ where: { id }, data: { revokedAt: new Date() } });
    await audit(tx, { actorId: access.user.id, action: 'shopKey.revoke', entity: 'shopKey', entityId: id });
  });
}

export type ShopKeyCheck =
  | { result: 'ok'; key: ShopKey }
  | { result: 'wrong'; left: number }
  | { result: 'locked'; minutes: number }
  | { result: 'hasShop' };

/**
 * Parolni tekshiradi. Xato urinishlar boshqaruv logini bilan bitta hisoblagichda: 5 marta xato bo'lsa 15 daqiqa qulf.
 * Parol taxmin qilib topilmasin, do'kon ochilmasin.
 */
export async function checkShopKey(db: PrismaClient, userId: string, raw: string, now = new Date()): Promise<ShopKeyCheck> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.adminLockedUntil && user.adminLockedUntil > now) return { result: 'locked', minutes: Math.ceil((user.adminLockedUntil.getTime() - now.getTime()) / 60_000) };
  if (await db.shopMember.findFirst({ where: { userId } })) return { result: 'hasShop' };
  const password = raw.trim();
  const keys = await db.shopKey.findMany({ where: open });
  const key = keys.find((k) => checkAdminLogin(password, k.passwordHash));
  if (key) {
    await db.user.update({ where: { id: userId }, data: { adminFailures: 0, adminLockedUntil: null } });
    return { result: 'ok', key };
  }
  const failures = user.adminFailures + 1;
  await audit(db, { actorId: userId, action: 'shopKey.failed', entity: 'user', entityId: userId });
  if (failures < ADMIN_MAX_FAILS) {
    await db.user.update({ where: { id: userId }, data: { adminFailures: failures } });
    return { result: 'wrong', left: ADMIN_MAX_FAILS - failures };
  }
  const until = new Date(now.getTime() + ADMIN_LOCK_MS);
  await db.user.update({ where: { id: userId }, data: { adminFailures: 0, adminLockedUntil: until } });
  return { result: 'locked', minutes: Math.ceil(ADMIN_LOCK_MS / 60_000) };
}

/** Egani almashtirish: yangi ega OWNER bo'ladi, eski ega do'kondan chiqadi. Qolgan xodimlar joyida qoladi. */
async function transfer(tx: Tx, key: ShopKey, userId: string, policyId: string, now: Date) {
  const shop = await tx.shop.findUnique({ where: { id: key.transferShopId! } });
  if (!shop) throw notFound();
  const oldOwner = shop.ownerId;
  const { count } = await tx.shopKey.updateMany({ where: { id: key.id, ...open }, data: { usedAt: now, shopId: shop.id } });
  if (!count) throw new AppError('err.shopKeyClosed', {}, 409);
  if (oldOwner) await tx.shopMember.deleteMany({ where: { shopId: shop.id, userId: oldOwner } });
  const updated = await tx.shop.update({ where: { id: shop.id }, data: { ownerId: userId } });
  await tx.shopMember.create({ data: { shopId: shop.id, userId, role: 'OWNER' } });
  await tx.consent.create({ data: { userId, shopId: shop.id, policyId } });
  await audit(tx, { actorId: userId, action: 'shop.transferByKey', entity: 'shop', entityId: shop.id, before: { ownerId: oldOwner }, after: { ownerId: userId, keyId: key.id } });
  await enqueue(tx, [oldOwner], { key: 'notify.ownerChanged', params: { name: shop.name } });
  await enqueue(tx, await staffWith(tx, 'shops.review'), {
    key: 'notify.shopKeyUsed', params: { name: shop.name, region: { t: regionKey(shop.region) } },
    buttons: [{ key: 'notify.open', data: `a:shop:${shop.id}` }],
  });
  return updated;
}

/** Ofertaga rozilik bilan do'konni ochadi: tasdiqlangan holat, egasi, asosiy filial va rozilik yozuvi birga yoziladi. */
export async function redeemShopKey(db: PrismaClient, userId: string, keyId: string, offerVersion: number) {
  const offer = await currentOffer(db);
  if (!offer) throw new AppError('err.noOffer');
  if (offer.version !== offerVersion) throw new AppError('err.offerChanged');
  try {
    return await db.$transaction(async (tx) => {
      const key = await openKey(tx, keyId);
      if (await tx.shopMember.findFirst({ where: { userId } })) throw new AppError('err.shopExists');
      const now = new Date();
      if (key.transferShopId) return transfer(tx, key, userId, offer.id, now);
      const place = { name: key.name, region: key.region, address: key.address, latitude: key.latitude, longitude: key.longitude };
      const shop = await tx.shop.create({
        data: {
          ownerId: userId, phone: key.phone, opensAt: key.opensAt, closesAt: key.closesAt, workDays: key.workDays, taxId: key.taxId,
          ...place, plan: key.plan, status: 'APPROVED', submittedAt: now, approvedAt: now,
          members: { create: { userId, role: 'OWNER' } },
          branches: { create: { ...place, isDefault: true } },
        },
      });
      // Ikki qurilmadan bir vaqtda kiritilsa, faqat bittasi o'tadi.
      const { count } = await tx.shopKey.updateMany({ where: { id: key.id, ...open }, data: { usedAt: now, shopId: shop.id } });
      if (!count) throw new AppError('err.shopKeyClosed', {}, 409);
      await tx.consent.create({ data: { userId, shopId: shop.id, policyId: offer.id } });
      await audit(tx, {
        actorId: userId, action: 'shop.openByKey', entity: 'shop', entityId: shop.id,
        after: { name: shop.name, region: shop.region, offerVersion: offer.version, keyId: key.id },
      });
      await enqueue(tx, await staffWith(tx, 'shops.review'), {
        key: 'notify.shopKeyUsed', params: { name: shop.name, region: { t: regionKey(shop.region) } },
        buttons: [{ key: 'notify.open', data: `a:shop:${shop.id}` }],
      });
      return shop;
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new AppError('err.shopExists');
    throw error;
  }
}
