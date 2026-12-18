// Superadmin do'konni bir joydan boshqaradi: ma'lumotni tahrirlash, ichki izoh, egani parol bilan almashtirish,
// do'kon ichini faqat o'qish uchun ko'rish. Hammasi jurnalga yoziladi. Superadmin sotuvchi bo'lib "yashirincha" kirmaydi.
import type { PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission, requireSuperadmin } from './access.ts';
import { hashAdminLogin } from './admin-login.ts';
import { isRegion, parseAddress, parseHours, parseName, parsePhone, parseTaxId } from './application.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { DAY_SETS, type DaySet, maskPhone } from './format.ts';
import { enqueue } from './outbox.ts';
import { assertPasswordFree, checkKeyPassword, parseCoords } from './shop-keys.ts';

export interface ShopEdit {
  name: string;
  phone: string;
  region: string;
  address: string;
  /** Bo'sh bo'lsa, joy o'zgarmaydi. */
  location: string;
  hours: string;
  days: string;
  taxId: string;
}

export async function editShop(db: PrismaClient, access: Access, shopId: string, input: ShopEdit) {
  requireSuperadmin(access);
  if (!isRegion(input.region) || !Object.hasOwn(DAY_SETS, input.days)) throw new AppError('err.expiredButton');
  const { opensAt, closesAt } = parseHours(input.hours);
  const data = {
    name: parseName(input.name), phone: parsePhone(input.phone), region: input.region, address: parseAddress(input.address),
    opensAt, closesAt, workDays: [...DAY_SETS[input.days as DaySet]], taxId: parseTaxId(input.taxId),
    ...(input.location.trim() ? parseCoords(input.location) : {}),
  };
  await db.$transaction(async (tx) => {
    const before = await tx.shop.findUnique({ where: { id: shopId } });
    if (!before) throw notFound();
    const shop = await tx.shop.update({ where: { id: shopId }, data });
    await tx.branch.updateMany({
      where: { shopId, isDefault: true },
      data: { name: shop.name, region: shop.region, address: shop.address, latitude: shop.latitude, longitude: shop.longitude },
    });
    const view = (s: typeof shop) => ({ name: s.name, phone: maskPhone(s.phone), region: s.region, address: s.address, taxId: s.taxId, hours: `${s.opensAt}-${s.closesAt}` });
    await audit(tx, { actorId: access.user.id, action: 'shop.edit', entity: 'shop', entityId: shopId, before: view(before), after: view(shop) });
    await enqueue(tx, [shop.ownerId], { key: 'notify.shopEdited', params: { name: shop.name } });
  });
}

export async function listShopNotes(db: Tx, access: Access, shopId: string) {
  requirePermission(access, 'shops.view');
  const notes = await db.shopNote.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' }, take: 100 });
  const authors = await db.user.findMany({ where: { id: { in: [...new Set(notes.map((n) => n.authorId))] } }, select: { id: true, firstName: true, lastName: true } });
  const name = (id: string) => { const u = authors.find((a) => a.id === id); return u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : ''; };
  return notes.map((n) => ({ id: n.id, text: n.text, author: name(n.authorId), createdAt: n.createdAt.toISOString() }));
}

export async function addShopNote(db: PrismaClient, access: Access, shopId: string, raw: string) {
  requirePermission(access, 'shops.view');
  const text = raw.trim();
  if (text.length < 2 || text.length > 1000) throw new AppError('err.note');
  await db.$transaction(async (tx) => {
    if (!(await tx.shop.findUnique({ where: { id: shopId }, select: { id: true } }))) throw notFound();
    const note = await tx.shopNote.create({ data: { shopId, authorId: access.user.id, text } });
    await audit(tx, { actorId: access.user.id, action: 'shop.note', entity: 'shop', entityId: shopId, after: { noteId: note.id } });
  });
}

/**
 * Egani almashtirish paroli. Kim shu parolni yozib ofertaga rozi bo'lsa, do'kon egasi o'sha bo'ladi, eski ega do'kondan chiqadi.
 * Sotuvchi Telegram akkauntini yo'qotganda yoki do'kon sotilganda ishlatiladi. Shu do'konning oldingi ochiq paroli bekor bo'ladi.
 */
export async function createTransferKey(db: PrismaClient, access: Access, shopId: string, raw: string) {
  requireSuperadmin(access);
  const password = checkKeyPassword(raw);
  await db.$transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw notFound();
    if (shop.status !== 'APPROVED' && shop.status !== 'SUSPENDED') throw new AppError('err.stateChanged', {}, 409);
    await tx.shopKey.updateMany({ where: { transferShopId: shopId, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    await assertPasswordFree(tx, password);
    const key = await tx.shopKey.create({
      data: {
        name: shop.name, phone: shop.phone, region: shop.region, address: shop.address, latitude: shop.latitude, longitude: shop.longitude,
        opensAt: shop.opensAt, closesAt: shop.closesAt, workDays: shop.workDays, taxId: shop.taxId,
        passwordHash: hashAdminLogin(password), createdById: access.user.id, transferShopId: shopId,
      },
    });
    await audit(tx, { actorId: access.user.id, action: 'shopKey.transfer', entity: 'shop', entityId: shopId, after: { keyId: key.id } });
  });
}

export const INSPECT_VIEWS = ['offers', 'orders', 'team'] as const;
export type InspectView = (typeof INSPECT_VIEWS)[number];

/** Do'kon ichini faqat o'qish uchun ko'rish. Har ochilish jurnalga yoziladi: kim, qaysi do'kon, nimani. */
export async function inspectShop(db: PrismaClient, access: Access, shopId: string, view: InspectView, page: number, size: number) {
  requirePermission(access, view === 'orders' ? 'orders.view' : 'shops.view');
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { id: true } });
  if (!shop) throw notFound();
  await audit(db, { actorId: access.user.id, action: 'shop.inspect', entity: 'shop', entityId: shopId, after: { view, page } });
  if (view === 'offers') {
    const where = { shopId, archivedAt: null };
    const [items, total] = await Promise.all([
      db.offer.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: page * size, take: size, include: { book: { select: { title: true } } } }),
      db.offer.count({ where }),
    ]);
    return { total, items: items.map((o) => ({ id: o.id, title: o.book.title, line: `${Number(o.salePrice ?? o.price)}`, qty: o.quantity, at: o.updatedAt.toISOString() })) };
  }
  if (view === 'orders') {
    const [items, total] = await Promise.all([
      db.order.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }),
      db.order.count({ where: { shopId } }),
    ]);
    return { total, items: items.map((o) => ({ id: o.id, title: o.code, line: o.status, qty: Number(o.total), at: o.createdAt.toISOString() })) };
  }
  const members = await db.shopMember.findMany({ where: { shopId }, include: { user: { select: { firstName: true, lastName: true, username: true } } }, orderBy: { role: 'asc' } });
  return {
    total: members.length,
    items: members.map((m) => ({
      id: m.userId, title: [m.user.firstName, m.user.lastName].filter(Boolean).join(' ') + (m.user.username ? ` @${m.user.username}` : ''),
      line: m.role, qty: 0, at: '',
    })),
  };
}

/** Tarifni superadmin o'zgartiradi. BASIC ga o'tganda eski buyurtmalar o'z yo'lida tugaydi, yangisi ochilmaydi. */
export async function setShopPlan(db: PrismaClient, access: Access, shopId: string, plan: 'BASIC' | 'PRO') {
  requireSuperadmin(access);
  await db.$transaction(async (tx) => {
    const before = await tx.shop.findUnique({ where: { id: shopId } });
    if (!before) throw notFound();
    if (before.plan === plan) return;
    await tx.shop.update({ where: { id: shopId }, data: { plan } });
    // Oddiy tarifdagi do'kon kitobi savatlarda qolmasin: xaridor rasmiylashtirishda xatoga duch kelmaydi.
    if (plan === 'BASIC') await tx.cartItem.deleteMany({ where: { offer: { shopId } } });
    await audit(tx, { actorId: access.user.id, action: 'shop.plan', entity: 'shop', entityId: shopId, before: { plan: before.plan }, after: { plan } });
    await enqueue(tx, [before.ownerId], { key: plan === 'PRO' ? 'notify.planPro' : 'notify.planBasic', params: { name: before.name } });
  });
}
