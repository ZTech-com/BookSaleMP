import type { Prisma, PrismaClient, ShopStatus, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { type Access, requirePermission, staffWith } from './access.ts';
import { dropDraft, firstMissing, getDraft, regionKey } from './application.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { maskPhone } from './format.ts';
import { enqueue, type Notification } from './outbox.ts';
import { currentOffer } from './policy.ts';

export const REJECT_CODES = ['docs_unreadable', 'tax_mismatch', 'address_incomplete', 'other'] as const;
export type RejectCode = (typeof REJECT_CODES)[number];
export const isRejectCode = (v: string): v is RejectCode => (REJECT_CODES as readonly string[]).includes(v);
export const reasonKey = (code: string) => `reason.${code}` as TextKey;

/** Sabab: tayyor sabab oluvchi tilida chiqadi, izoh bo'lsa o'zi ko'rsatiladi. */
export const reasonOf = (shop: { statusCode: string | null; statusNote: string | null }): string | { t: TextKey } =>
  shop.statusNote ?? { t: reasonKey(shop.statusCode ?? 'other') };

export const ownShop = (db: Tx, ownerId: string) => db.shop.findUnique({ where: { ownerId } });

export async function submitApplication(db: PrismaClient, userId: string, offerVersion: number) {
  const draft = await getDraft(db, userId);
  if (!draft) throw new AppError('err.expiredButton');
  const missing = firstMissing(draft.data);
  if (missing) throw new AppError('err.incomplete', { field: missing });
  const d = draft.data as Required<typeof draft.data>;
  const offer = await currentOffer(db);
  if (!offer) throw new AppError('err.noOffer');
  if (offer.version !== offerVersion) throw new AppError('err.offerChanged');

  const fields = {
    name: d.name, phone: d.phone, region: d.region, address: d.address,
    latitude: d.location.latitude, longitude: d.location.longitude,
    opensAt: d.hours.opensAt, closesAt: d.hours.closesAt, workDays: d.days, taxId: d.taxId,
    status: 'PENDING' as const, statusCode: null, statusNote: null, submittedAt: new Date(),
  };
  try {
    return await db.$transaction(async (tx) => {
      const file = await tx.storedFile.findFirst({ where: { id: d.certificate, ownerId: userId } });
      if (!file) throw new AppError('err.incomplete', { field: 'certificate' });
      const existing = await tx.shop.findUnique({ where: { ownerId: userId } });
      let shopId: string;
      if (existing) {
        const { count } = await tx.shop.updateMany({ where: { id: existing.id, status: 'REJECTED' }, data: fields });
        if (!count) throw new AppError('err.shopExists');
        shopId = existing.id;
        await tx.branch.updateMany({
          where: { shopId, isDefault: true },
          data: { name: d.name, region: d.region, address: d.address, ...d.location },
        });
        await tx.shopDocument.updateMany({ where: { shopId, isCurrent: true }, data: { isCurrent: false } });
      } else {
        const created = await tx.shop.create({
          data: {
            ...fields, ownerId: userId,
            members: { create: { userId, role: 'OWNER' } },
            branches: { create: { name: d.name, region: d.region, address: d.address, ...d.location, isDefault: true } },
          },
        });
        shopId = created.id;
      }
      await tx.shopDocument.create({ data: { shopId, kind: 'CERTIFICATE', fileId: file.id } });
      await tx.consent.create({ data: { userId, shopId, policyId: offer.id } });
      await dropDraft(tx, userId);
      await audit(tx, {
        actorId: userId, action: existing ? 'shop.resubmit' : 'shop.submit', entity: 'shop', entityId: shopId,
        after: { name: d.name, phone: maskPhone(d.phone), region: d.region, offerVersion: offer.version },
      });
      await enqueue(tx, await staffWith(tx, 'shops.review'), {
        key: 'notify.newShop',
        params: { name: d.name, region: { t: regionKey(d.region) } },
        buttons: [{ key: 'notify.open', data: `a:shop:${shopId}` }],
      });
      return tx.shop.findUniqueOrThrow({ where: { id: shopId } });
    });
  } catch (error) {
    // Tugma ikki marta bosilganda ikkinchi ariza ochilmaydi.
    if ((error as { code?: string }).code === 'P2002') throw new AppError('err.shopExists');
    throw error;
  }
}

/** Holat faqat kutilgan holatdan o'zgaradi: ikki xodim bir vaqtda bossa, bittasi o'tadi. */
async function changeStatus(
  db: PrismaClient, access: Access, shopId: string, from: ShopStatus, to: ShopStatus, action: string,
  data: Prisma.ShopUpdateManyMutationInput, notification: (name: string) => Notification,
  extra?: (tx: Tx) => Promise<unknown>,
) {
  return db.$transaction(async (tx) => {
    const { count } = await tx.shop.updateMany({ where: { id: shopId, status: from }, data: { ...data, status: to } });
    const shop = await tx.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw notFound();
    if (!count) throw new AppError('err.stateChanged', {}, 409);
    await extra?.(tx);
    await audit(tx, {
      actorId: access.user.id, action, entity: 'shop', entityId: shopId, before: { status: from }, after: { status: to },
      ...(shop.statusCode || shop.statusNote ? { reason: [shop.statusCode, shop.statusNote].filter(Boolean).join(': ') } : {}),
    });
    await enqueue(tx, [shop.ownerId], notification(shop.name));
    return shop;
  });
}

export function approveShop(db: PrismaClient, access: Access, shopId: string, docExpiresOn: Date | null = null) {
  requirePermission(access, 'shops.review');
  return changeStatus(
    db, access, shopId, 'PENDING', 'APPROVED', 'shop.approve',
    { approvedAt: new Date(), statusCode: null, statusNote: null },
    (name) => ({ key: 'notify.approved', params: { name } }),
    (tx) => tx.shopDocument.updateMany({ where: { shopId, isCurrent: true }, data: { expiresOn: docExpiresOn, warnedAt: null } }),
  );
}

export function checkNote(note: string): string {
  const text = note.trim();
  if (text.length < 5 || text.length > 500) throw new AppError('err.reason');
  return text;
}

export function rejectShop(db: PrismaClient, access: Access, shopId: string, code: RejectCode, note = '') {
  requirePermission(access, 'shops.review');
  const statusNote = code === 'other' || note.trim() ? checkNote(note) : null;
  return changeStatus(
    db, access, shopId, 'PENDING', 'REJECTED', 'shop.reject', { statusCode: code, statusNote },
    (name) => ({
      key: 'notify.rejected', params: { name, reason: reasonOf({ statusCode: code, statusNote }) },
      buttons: [{ key: 'seller.fix', data: 's:apply' }],
    }),
  );
}

export function suspendShop(db: PrismaClient, access: Access, shopId: string, note: string) {
  requirePermission(access, 'shops.suspend');
  const reason = checkNote(note);
  return changeStatus(
    db, access, shopId, 'APPROVED', 'SUSPENDED', 'shop.suspend', { statusCode: null, statusNote: reason },
    (name) => ({ key: 'notify.suspended', params: { name, reason } }),
  );
}

export function resumeShop(db: PrismaClient, access: Access, shopId: string) {
  requirePermission(access, 'shops.suspend');
  return changeStatus(
    db, access, shopId, 'SUSPENDED', 'APPROVED', 'shop.resume', { statusCode: null, statusNote: null },
    (name) => ({ key: 'notify.resumed', params: { name } }),
  );
}

/** Xaridor faqat tasdiqlangan do'konni ko'radi. */
export async function listPublicShops(db: Tx, page: number, size: number) {
  const where = { status: 'APPROVED' as const };
  const [items, total] = await Promise.all([
    db.shop.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: page * size, take: size }),
    db.shop.count({ where }),
  ]);
  return { items, total };
}

export async function publicShop(db: Tx, id: string) {
  const shop = await db.shop.findFirst({ where: { id, status: 'APPROVED' } });
  if (!shop) throw notFound();
  return shop;
}

export interface ShopFilter {
  status?: ShopStatus | undefined;
  query?: string | undefined;
}

export async function listShops(db: Tx, access: Access, filter: ShopFilter, page: number, size: number) {
  requirePermission(access, 'shops.view');
  const q = filter.query?.trim();
  const digits = q?.replace(/\D/g, '') ?? '';
  const where: Prisma.ShopWhereInput = {
    ...(filter.status ? { status: filter.status } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            ...(digits.length >= 3 ? [{ taxId: { startsWith: digits } }, { phone: { contains: digits } }] : []),
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    db.shop.findMany({
      where, skip: page * size, take: size,
      orderBy: [{ submittedAt: filter.status === 'PENDING' ? 'asc' : 'desc' }, { id: 'asc' }],
    }),
    db.shop.count({ where }),
  ]);
  return { items, total };
}

export async function shopDetails(db: Tx, access: Access, id: string) {
  requirePermission(access, 'shops.view');
  const shop = await db.shop.findUnique({
    where: { id },
    include: { owner: true, documents: { where: { isCurrent: true }, include: { file: true } } },
  });
  if (!shop) throw notFound();
  const sameTaxId = await db.shop.count({ where: { taxId: shop.taxId, id: { not: id } } });
  return { shop, sameTaxId };
}

export async function shopCertificate(db: Tx, access: Access, shopId: string) {
  requirePermission(access, 'shops.review');
  const doc = await db.shopDocument.findFirst({ where: { shopId, isCurrent: true }, include: { file: true } });
  if (!doc) throw notFound();
  return doc.file;
}

/** Muddati yaqinlashgan hujjat haqida do'kon egasiga bir marta xabar beradi. */
export async function warnExpiringDocuments(db: PrismaClient, warnDays: number): Promise<number> {
  const docs = await db.shopDocument.findMany({
    where: { isCurrent: true, warnedAt: null, expiresOn: { lte: new Date(Date.now() + warnDays * 86_400_000) }, shop: { status: 'APPROVED' } },
    include: { shop: true },
  });
  for (const doc of docs) {
    await db.$transaction(async (tx) => {
      const { count } = await tx.shopDocument.updateMany({ where: { id: doc.id, warnedAt: null }, data: { warnedAt: new Date() } });
      if (!count) return;
      await enqueue(tx, [doc.shop.ownerId], {
        key: 'notify.docExpiring', params: { name: doc.shop.name, date: { date: doc.expiresOn!.toISOString() } },
      });
    });
  }
  return docs.length;
}
