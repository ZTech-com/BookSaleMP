// Do'kon hisoblari va oddiy do'kon ishi.
// Superadmin do'konni ochadi va login + boshlang'ich parol beradi. Egasi botda shu bilan kiradi,
// birinchi kirishda parolni almashtiradi. Parol faqat scrypt xeshi bo'lib saqlanadi, jurnalga hech qachon yozilmaydi.
// Do'kon faqat serverdagi bog'lanishdan aniqlanadi: mijoz yuborgan do'kon ID siga hech qachon ishonilmaydi.
import { randomBytes } from 'node:crypto';
import type { Prisma, PrismaClient, Shop, Tx } from '@kb/db';
import { type Access, requireSuperadmin, staffWith } from './access.ts';
import { ADMIN_LOCK_MS, ADMIN_MAX_FAILS, checkAdminLogin, hashAdminLogin } from './admin-login.ts';
import { parsePhone } from './application.ts';
import { audit } from './audit.ts';
import { createBook, guessScript, parseAuthors, parseTitle, retitleBook } from './books.ts';
import { searchTokens } from './catalog.ts';
import { AppError, notFound } from './errors.ts';
import { requireOwnImages } from './images.ts';
import { MAX_QUANTITY, putOffer, requireShop } from './offers.ts';
import { enqueue } from './outbox.ts';
import { currentOffer } from './policy.ts';
import { searchKey } from './search-key.ts';

export const STORE_LOGIN_FORM = 'store_login';
export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 100;

// ---------- Kiritilgan qiymatlar ----------

/** "@Kitob_Uyi " → "kitob_uyi". Faqat lotin harf, raqam va pastki chiziq. */
export function parseUsername(text: string): string {
  const value = text.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{4,32}$/.test(value)) throw new AppError('err.username');
  return value;
}

export function checkPassword(text: string): string {
  const value = text.trim();
  if (value.length < PASSWORD_MIN || value.length > PASSWORD_MAX) throw new AppError('err.passwordLength', { min: PASSWORD_MIN });
  return value;
}

const cleanName = (text: string, max: number, key: 'err.storeName' | 'err.ownerName') => {
  const value = text.replace(/\s+/g, ' ').trim();
  if (value.length < 2 || value.length > max) throw new AppError(key);
  return value;
};

/** O'qishga oson, adashtiradigan belgilarsiz (0/o, 1/l) 12 belgili parol. */
export function generatePassword(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...randomBytes(12)].map((b) => abc[b % abc.length]).join('');
}

// ---------- Superadmin: do'kon ochish ----------

export interface NewStore {
  name: string;
  ownerName: string;
  username: string;
  password: string;
  phone?: string | undefined;
  address?: string | undefined;
}

export async function createStore(db: PrismaClient, access: Access, input: NewStore) {
  requireSuperadmin(access);
  const name = cleanName(input.name, 100, 'err.storeName');
  const ownerName = cleanName(input.ownerName, 100, 'err.ownerName');
  const username = parseUsername(input.username);
  const password = checkPassword(input.password);
  const phone = input.phone?.trim() ? parsePhone(input.phone) : '';
  const address = input.address?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? '';
  const now = new Date();
  try {
    return await db.$transaction(async (tx) => {
      if (await tx.storeAccount.findUnique({ where: { username } })) throw new AppError('err.usernameTaken', { username });
      // Aloqa ma'lumotlari ixtiyoriy: bo'sh joy xaridorga ko'rsatilmaydi. Ish vaqti "har kuni" bo'lib turadi.
      const place = { name, region: '', address, latitude: 0, longitude: 0 };
      const shop = await tx.shop.create({
        data: {
          ...place, ownerId: null, phone, opensAt: 0, closesAt: 1440, workDays: [1, 2, 3, 4, 5, 6, 7], taxId: '',
          status: 'APPROVED', plan: 'BASIC', submittedAt: now, approvedAt: now,
          branches: { create: { ...place, isDefault: true } },
          account: { create: { username, ownerName, passwordHash: hashAdminLogin(password) } },
        },
      });
      await audit(tx, { actorId: access.user.id, action: 'store.create', entity: 'shop', entityId: shop.id, after: { name, ownerName, username } });
      return { shopId: shop.id, number: shop.number, username };
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new AppError('err.usernameTaken', { username });
    throw error;
  }
}

/** Login berilmagan (eski) do'konga login beradi. Hozirgi egasi shu hisobga bog'lanadi. */
export async function giveStoreLogin(db: PrismaClient, access: Access, shopId: string, input: { username: string; ownerName: string }) {
  requireSuperadmin(access);
  const username = parseUsername(input.username);
  const ownerName = cleanName(input.ownerName, 100, 'err.ownerName');
  const password = generatePassword();
  try {
    await db.$transaction(async (tx) => {
      const shop = await tx.shop.findUnique({ where: { id: shopId }, include: { account: true } });
      if (!shop) throw notFound();
      if (shop.account) throw new AppError('err.storeHasLogin');
      if (await tx.storeAccount.findUnique({ where: { username } })) throw new AppError('err.usernameTaken', { username });
      await tx.storeAccount.create({ data: { shopId, username, ownerName, passwordHash: hashAdminLogin(password), boundUserId: shop.ownerId } });
      await audit(tx, { actorId: access.user.id, action: 'store.loginGiven', entity: 'shop', entityId: shopId, after: { username } });
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw new AppError('err.usernameTaken', { username });
    throw error;
  }
  return { username, password };
}

/** Yangi vaqtinchalik parol. Hozir kirib turgan odam chiqariladi va hisob boshqa Telegram'dan kirishi mumkin bo'ladi. */
export async function resetStorePassword(db: PrismaClient, access: Access, shopId: string) {
  requireSuperadmin(access);
  const password = generatePassword();
  const username = await db.$transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, include: { account: true } });
    if (!shop?.account) throw notFound();
    await tx.storeAccount.update({
      where: { shopId }, data: { passwordHash: hashAdminLogin(password), mustChange: true, boundUserId: null, failures: 0, lockedUntil: null },
    });
    if (shop.ownerId) await unbind(tx, shop.id, shop.ownerId);
    await audit(tx, { actorId: access.user.id, action: 'store.passwordReset', entity: 'shop', entityId: shopId });
    await enqueue(tx, [shop.ownerId], { key: 'notify.storeReset', params: { name: shop.name } });
    return shop.account.username;
  });
  return { username, password };
}

export async function editStore(db: PrismaClient, access: Access, shopId: string, patch: { name?: string; ownerName?: string; phone?: string; address?: string }) {
  requireSuperadmin(access);
  await db.$transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, include: { account: true } });
    if (!shop) throw notFound();
    const data: Prisma.ShopUpdateInput = {};
    if (patch.name !== undefined) data.name = cleanName(patch.name, 100, 'err.storeName');
    if (patch.phone !== undefined) data.phone = patch.phone.trim() ? parsePhone(patch.phone) : '';
    if (patch.address !== undefined) data.address = patch.address.replace(/\s+/g, ' ').trim().slice(0, 200);
    await tx.shop.update({ where: { id: shopId }, data });
    if (data.name || data.address !== undefined) {
      await tx.branch.updateMany({ where: { shopId, isDefault: true }, data: { ...(data.name ? { name: data.name as string } : {}), ...(data.address !== undefined ? { address: data.address as string } : {}) } });
    }
    if (patch.ownerName !== undefined) {
      if (!shop.account) throw new AppError('err.storeNoLogin');
      await tx.storeAccount.update({ where: { shopId }, data: { ownerName: cleanName(patch.ownerName, 100, 'err.ownerName') } });
    }
    await audit(tx, { actorId: access.user.id, action: 'store.edit', entity: 'shop', entityId: shopId, before: { name: shop.name }, after: { ...patch } });
  });
}

// ---------- Do'kon egasi: kirish va chiqish ----------

export type StoreLoginResult =
  | { result: 'ok'; shopId: string; name: string; mustChange: boolean }
  | { result: 'wrong'; left: number }
  | { result: 'locked'; minutes: number }
  | { result: 'suspended' | 'bound' | 'busy' };

/** Hisob bilan bog'lanish: do'kon egasi shu Telegram akkaunti bo'ladi. */
async function bind(tx: Tx, shopId: string, userId: string) {
  await tx.shop.update({ where: { id: shopId }, data: { ownerId: userId } });
  await tx.shopMember.upsert({ where: { shopId_userId: { shopId, userId } }, create: { shopId, userId, role: 'OWNER' }, update: { role: 'OWNER' } });
}
async function unbind(tx: Tx, shopId: string, userId: string) {
  await tx.shopMember.deleteMany({ where: { shopId, userId } });
  await tx.shop.update({ where: { id: shopId }, data: { ownerId: null } });
}

/**
 * Login va parolni tekshiradi. Noto'g'ri urinishlar ham foydalanuvchi, ham hisob bo'yicha sanaladi:
 * 5 ta xatodan keyin 15 daqiqa kutiladi va superadminga xabar boradi.
 */
export async function storeLogin(db: PrismaClient, userId: string, usernameText: string, passwordText: string, now = new Date()): Promise<StoreLoginResult> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const minutes = (until: Date) => Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  if (user.storeLockedUntil && user.storeLockedUntil > now) return { result: 'locked', minutes: minutes(user.storeLockedUntil) };
  const username = usernameText.trim().replace(/^@/, '').toLowerCase().slice(0, 40);
  const account = await db.storeAccount.findUnique({ where: { username }, include: { shop: true } });
  if (account?.lockedUntil && account.lockedUntil > now) return { result: 'locked', minutes: minutes(account.lockedUntil) };
  const ok = Boolean(account) && passwordText.length <= PASSWORD_MAX && checkAdminLogin(passwordText.trim(), account!.passwordHash);
  return db.$transaction(async (tx) => {
    if (!ok || !account) {
      const failures = user.storeFailures + 1;
      const lock = failures >= ADMIN_MAX_FAILS ? new Date(now.getTime() + ADMIN_LOCK_MS) : null;
      await tx.user.update({ where: { id: userId }, data: lock ? { storeFailures: 0, storeLockedUntil: lock } : { storeFailures: failures } });
      if (account) {
        const own = account.failures + 1;
        await tx.storeAccount.update({ where: { shopId: account.shopId }, data: own >= ADMIN_MAX_FAILS ? { failures: 0, lockedUntil: new Date(now.getTime() + ADMIN_LOCK_MS) } : { failures: own } });
      }
      await audit(tx, { actorId: userId, action: lock ? 'store.loginLocked' : 'store.loginFailed', entity: account ? 'shop' : 'user', entityId: account?.shopId ?? userId, after: { username } });
      if (lock) await enqueue(tx, await staffWith(tx, 'shops.suspend'), { key: 'notify.storeLocked', params: { username, id: String(user.telegramId) } });
      return lock ? { result: 'locked', minutes: minutes(lock) } : { result: 'wrong', left: ADMIN_MAX_FAILS - failures };
    }
    await tx.$queryRaw`SELECT shop_id FROM store_accounts WHERE shop_id = ${account.shopId}::uuid FOR UPDATE`;
    const fresh = await tx.storeAccount.findUniqueOrThrow({ where: { shopId: account.shopId }, include: { shop: true } });
    if (fresh.shop.status === 'SUSPENDED' || fresh.shop.status === 'REJECTED') return { result: 'suspended' };
    if (fresh.boundUserId && fresh.boundUserId !== userId) return { result: 'bound' };
    const mine = await tx.shopMember.findFirst({ where: { userId, NOT: { shopId: account.shopId } } });
    if (mine || (await tx.shop.findFirst({ where: { ownerId: userId, NOT: { id: account.shopId } } }))) return { result: 'busy' };
    if (fresh.shop.ownerId && fresh.shop.ownerId !== userId) await unbind(tx, fresh.shopId, fresh.shop.ownerId);
    await bind(tx, fresh.shopId, userId);
    await tx.storeAccount.update({ where: { shopId: fresh.shopId }, data: { boundUserId: userId, failures: 0, lockedUntil: null, lastLoginAt: now } });
    await tx.user.update({ where: { id: userId }, data: { storeFailures: 0, storeLockedUntil: null, lastSection: 'seller' } });
    await audit(tx, { actorId: userId, action: 'store.login', entity: 'shop', entityId: fresh.shopId });
    return { result: 'ok', shopId: fresh.shopId, name: fresh.shop.name, mustChange: fresh.mustChange };
  });
}

/** Hozirgi foydalanuvchining login bilan ochilgan do'koni. */
export async function myStore(db: Tx, userId: string) {
  return db.shop.findFirst({ where: { ownerId: userId }, include: { account: true } });
}

export async function changeStorePassword(db: PrismaClient, userId: string, nextText: string, currentText?: string) {
  const next = checkPassword(nextText);
  await db.$transaction(async (tx) => {
    const shop = await myStore(tx, userId);
    if (!shop?.account) throw notFound();
    // Vaqtinchalik paroldan keyin darhol so'raladi: eski parolni qayta yozish shart emas.
    if (!shop.account.mustChange && !(currentText !== undefined && checkAdminLogin(currentText.trim(), shop.account.passwordHash))) throw new AppError('err.passwordCurrent');
    if (checkAdminLogin(next, shop.account.passwordHash)) throw new AppError('err.passwordSame');
    await tx.storeAccount.update({ where: { shopId: shop.id }, data: { passwordHash: hashAdminLogin(next), mustChange: false, passwordChangedAt: new Date() } });
    await audit(tx, { actorId: userId, action: 'store.passwordChange', entity: 'shop', entityId: shop.id });
  });
}

/** Chiqish: bog'lanish uziladi, do'kon va kitoblar joyida qoladi. Shu Telegram'dan qayta kirish mumkin. */
export async function storeLogout(db: PrismaClient, userId: string) {
  await db.$transaction(async (tx) => {
    const shop = await myStore(tx, userId);
    if (!shop?.account) throw new AppError('err.storeNoLogin');
    await unbind(tx, shop.id, userId);
    await tx.user.update({ where: { id: userId }, data: { lastSection: 'buyer' } });
    await audit(tx, { actorId: userId, action: 'store.logout', entity: 'shop', entityId: shop.id });
  });
}

/** Birinchi kirishda ommaviy oferta bilan tanishib rozilik beriladi (oferta e'lon qilingan bo'lsa). */
export async function storeNeedsConsent(db: Tx, userId: string, shopId: string) {
  const offer = await currentOffer(db);
  if (!offer) return null;
  const done = await db.consent.findFirst({ where: { userId, shopId, policyId: offer.id } });
  return done ? null : offer;
}
export async function acceptStoreOffer(db: PrismaClient, userId: string, version: number) {
  await db.$transaction(async (tx) => {
    const shop = await myStore(tx, userId);
    if (!shop) throw notFound();
    const offer = await currentOffer(tx);
    if (!offer) return;
    if (offer.version !== version) throw new AppError('err.offerChanged');
    if (await tx.consent.findFirst({ where: { userId, shopId: shop.id, policyId: offer.id } })) return;
    await tx.consent.create({ data: { userId, shopId: shop.id, policyId: offer.id } });
  });
}

// ---------- Do'kon egasi: kitoblar ----------

export interface NewStoreBook {
  title: string;
  price: number;
  quantity: number;
  author?: string | null | undefined;
  imageId?: string | null | undefined;
}

export function checkQuantity(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) throw new AppError('err.quantity');
  return quantity;
}

/**
 * Kitob qo'shish: nom, narx, son (+ ixtiyoriy muallif va rasm). Shu nom va muallifli faol karta bo'lsa, o'shanga ulanadi;
 * aks holda yangi karta darhol faol ochiladi (superadmin umumiy katalogdan nazorat qiladi). Har do'konning narxi va soni alohida.
 */
export async function addStoreBook(db: PrismaClient, userId: string, input: NewStoreBook) {
  const title = parseTitle(input.title);
  const authors = input.author?.trim() ? parseAuthors(input.author) : [];
  checkQuantity(input.quantity);
  return db.$transaction(async (tx) => {
    const shop = await requireShop(tx, userId);
    if (shop.status !== 'APPROVED') throw new AppError('err.shopSuspended');
    if (input.imageId) await requireOwnImages(tx, userId, [input.imageId]);
    const twin = await tx.book.findFirst({
      where: {
        titleKey: searchKey(title), status: 'ACTIVE',
        authors: authors.length ? { some: { author: { key: searchKey(authors[0]!) } } } : { none: {} },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (twin && (await tx.offer.findFirst({ where: { shopId: shop.id, bookId: twin.id, condition: 'NEW', archivedAt: null } }))) {
      throw new AppError('err.bookDuplicate', { title });
    }
    const script = guessScript(title);
    const book = twin ?? (await createBook(tx, { title, authors, lang: 'other', script, categoryId: 'other', barcode: null }, 'ACTIVE', shop.id));
    const { offerId } = await putOffer(tx, shop, userId, book.id, { price: input.price, quantity: input.quantity, imageIds: input.imageId ? [input.imageId] : [] });
    await audit(tx, { actorId: userId, action: 'store.bookAdd', entity: 'offer', entityId: offerId, after: { title, price: input.price, quantity: input.quantity } });
    return { offerId, bookId: book.id };
  });
}

/**
 * Nom yoki muallifni almashtirish. Karta faqat shu do'konniki bo'lsa, o'zi tuzatiladi; boshqa do'kon ham sotayotgan bo'lsa,
 * shu do'kon uchun yangi karta ochiladi: boshqa do'konning kitobi hech qachon o'zgarmaydi.
 */
export async function renameStoreBook(db: PrismaClient, userId: string, offerId: string, patch: { title?: string; author?: string | null }) {
  await db.$transaction(async (tx) => {
    const shop = await requireShop(tx, userId);
    const offer = await tx.offer.findFirst({ where: { id: offerId, shopId: shop.id, archivedAt: null }, include: { book: { include: { authors: { orderBy: { position: 'asc' }, include: { author: true } } } } } });
    if (!offer) throw notFound();
    const title = patch.title === undefined ? offer.book.title : parseTitle(patch.title);
    const authors = patch.author === undefined ? offer.book.authors.map((a) => a.author.name) : patch.author?.trim() ? parseAuthors(patch.author) : [];
    const shared = await tx.offer.count({ where: { bookId: offer.bookId, NOT: { shopId: shop.id }, archivedAt: null } });
    if (offer.book.createdByShop === shop.id && !shared) {
      await retitleBook(tx, offer.bookId, title, authors);
    } else {
      const book = await createBook(tx, { title, authors, lang: offer.book.lang, script: guessScript(title), categoryId: offer.book.categoryId, barcode: null }, 'ACTIVE', shop.id);
      await tx.offer.update({ where: { id: offer.id }, data: { bookId: book.id } });
    }
    await audit(tx, { actorId: userId, action: 'store.bookRename', entity: 'offer', entityId: offer.id, before: { title: offer.book.title }, after: { title, authors } });
  });
}

/** Ombor: nechta kitob turi, nechtasi bor, nechtasi tugagan va jami nusxa. */
export async function storeInventory(db: Tx, userId: string) {
  const shop = await requireShop(db, userId);
  const where = { shopId: shop.id, archivedAt: null };
  const [listings, available, hidden, sum] = await Promise.all([
    db.offer.count({ where }),
    db.offer.count({ where: { ...where, status: 'ACTIVE', quantity: { gt: 0 } } }),
    db.offer.count({ where: { ...where, status: 'HIDDEN' } }),
    db.offer.aggregate({ where, _sum: { quantity: true } }),
  ]);
  const empty = await db.offer.count({ where: { ...where, quantity: 0 } });
  return { shop, listings, available, empty, hidden, copies: sum._sum.quantity ?? 0 };
}

// ---------- Xaridor: umumiy katalog ----------

/** Xaridorga ko'rinadigan taklif: do'kon faol, kitob faol, yashirilmagan va soni bor. */
export const publicOfferWhere = (): Prisma.OfferWhereInput => ({
  archivedAt: null, status: 'ACTIVE', quantity: { gt: 0 }, shop: { status: 'APPROVED' }, book: { status: 'ACTIVE', category: { enabled: true } },
});

export async function publicOffers(db: Tx, page: number, size: number) {
  const where = publicOfferWhere();
  const [items, total] = await Promise.all([
    db.offer.findMany({ where, include: { book: true, shop: true }, orderBy: [{ book: { title: 'asc' } }, { price: 'asc' }, { id: 'asc' }], skip: page * size, take: size }),
    db.offer.count({ where }),
  ]);
  return { items, total };
}

// ---------- Superadmin: umumiy ko'rinish ----------

export async function platformDashboard(db: Tx, access: Access) {
  requireSuperadmin(access);
  const live = { archivedAt: null };
  const [shops, active, suspended, listings, stock, unavailable, recentShops, recentOffers] = await Promise.all([
    db.shop.count(),
    db.shop.count({ where: { status: 'APPROVED' } }),
    db.shop.count({ where: { status: 'SUSPENDED' } }),
    db.offer.count({ where: live }),
    db.offer.aggregate({ where: live, _sum: { quantity: true } }),
    db.offer.count({ where: { ...live, OR: [{ quantity: 0 }, { status: 'HIDDEN' }] } }),
    db.shop.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
    db.offer.findMany({ where: live, include: { book: true, shop: true }, orderBy: { updatedAt: 'desc' }, take: 5 }),
  ]);
  return { shops, active, suspended, listings, stock: stock._sum.quantity ?? 0, unavailable, recentShops, recentOffers };
}

export const STORE_SORTS = ['new', 'name', 'books'] as const;
export type StoreSort = (typeof STORE_SORTS)[number];
export const STORE_STATUSES = ['all', 'APPROVED', 'SUSPENDED'] as const;
export type StoreStatusFilter = (typeof STORE_STATUSES)[number];

export async function listStores(db: Tx, access: Access, filter: { status: StoreStatusFilter; q: string; sort: StoreSort }, page: number, size: number) {
  requireSuperadmin(access);
  const q = filter.q.trim();
  const where: Prisma.ShopWhereInput = {
    ...(filter.status === 'all' ? {} : { status: filter.status }),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { account: { username: { contains: q.toLowerCase() } } }, { account: { ownerName: { contains: q, mode: 'insensitive' } } }, ...(/^\d+$/.test(q) ? [{ number: Number(q) }] : [])] } : {}),
  };
  const orderBy: Prisma.ShopOrderByWithRelationInput[] = filter.sort === 'name' ? [{ name: 'asc' }] : filter.sort === 'books' ? [{ offers: { _count: 'desc' } }] : [{ createdAt: 'desc' }];
  const [items, total] = await Promise.all([
    db.shop.findMany({ where, include: { account: true }, orderBy: [...orderBy, { id: 'asc' }], skip: page * size, take: size }),
    db.shop.count({ where }),
  ]);
  const stats = await stockByShop(db, items.map((s) => s.id));
  return { items: items.map((s) => ({ ...s, books: stats.get(s.id)?.books ?? 0, copies: stats.get(s.id)?.copies ?? 0 })), total };
}

async function stockByShop(db: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, { books: number; copies: number }>();
  const rows = await db.offer.groupBy({ by: ['shopId'], where: { shopId: { in: ids }, archivedAt: null }, _count: { _all: true }, _sum: { quantity: true } });
  return new Map(rows.map((r) => [r.shopId, { books: r._count._all, copies: r._sum.quantity ?? 0 }]));
}

export async function storeDetail(db: Tx, access: Access, shopId: string) {
  requireSuperadmin(access);
  const shop = await db.shop.findUnique({ where: { id: shopId }, include: { account: true, owner: true } });
  if (!shop) throw notFound();
  const stats = (await stockByShop(db, [shop.id])).get(shop.id) ?? { books: 0, copies: 0 };
  const empty = await db.offer.count({ where: { shopId, archivedAt: null, quantity: 0 } });
  return { shop, ...stats, empty };
}

/** Do'kon tarixi: hisob, holat va kitob amallari (eng yangisi birinchi). */
export async function storeActivity(db: Tx, access: Access, shopId: string, take = 15) {
  requireSuperadmin(access);
  const offerIds = (await db.offer.findMany({ where: { shopId }, select: { id: true } })).map((o) => o.id);
  return db.auditLog.findMany({
    where: { OR: [{ entity: 'shop', entityId: shopId }, ...(offerIds.length ? [{ entity: 'offer', entityId: { in: offerIds } }] : [])] },
    orderBy: { createdAt: 'desc' }, take,
  });
}

/** Superadmin: barcha do'konlarning kitoblari, qidiruv bilan. */
export async function globalCatalog(db: Tx, access: Access, q: string, page: number, size: number, shopId?: string) {
  requireSuperadmin(access);
  const tokens = searchTokens(q);
  const where: Prisma.OfferWhereInput = {
    archivedAt: null, ...(shopId ? { shopId } : {}),
    AND: tokens.map((token) => ({ book: { searchText: { contains: token } } })),
  };
  const [items, total] = await Promise.all([
    db.offer.findMany({ where, include: { book: true, shop: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: page * size, take: size }),
    db.offer.count({ where }),
  ]);
  return { items, total };
}

/** Moderatsiya: superadmin e'lonni xaridordan yashiradi yoki qaytaradi. Do'konning narxi va soni o'zgarmaydi. */
export async function moderateOffer(db: PrismaClient, access: Access, offerId: string, hidden: boolean) {
  requireSuperadmin(access);
  await db.$transaction(async (tx) => {
    const offer = await tx.offer.findUnique({ where: { id: offerId }, include: { book: true, shop: true } });
    if (!offer || offer.archivedAt) throw notFound();
    await tx.offer.update({ where: { id: offerId }, data: { status: hidden ? 'HIDDEN' : 'ACTIVE' } });
    await audit(tx, { actorId: access.user.id, action: hidden ? 'offer.adminHide' : 'offer.adminShow', entity: 'offer', entityId: offerId, after: { title: offer.book.title } });
    await enqueue(tx, [offer.shop.ownerId], { key: hidden ? 'notify.offerHidden' : 'notify.offerShown', params: { title: offer.book.title } });
  });
}

/** Superadmin uchun muhim voqealar: yangi do'kon, bloklangan kirish, to'xtatish, parol tiklash. */
export async function systemEvents(db: Tx, access: Access, take = 15) {
  requireSuperadmin(access);
  return db.auditLog.findMany({
    where: { action: { in: ['store.create', 'store.loginLocked', 'store.passwordReset', 'shop.suspend', 'shop.resume', 'offer.adminHide', 'admin.loginLocked'] } },
    orderBy: { createdAt: 'desc' }, take,
  });
}

export type StoreShop = Shop;
