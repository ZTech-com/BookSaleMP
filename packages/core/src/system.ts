import type { PrismaClient, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import type { Access } from './access.ts';
import { notFound } from './errors.ts';
import { startOfToday } from './format.ts';
import { currentOffer } from './policy.ts';
import { getSettings } from './settings.ts';
import { hasTotp } from './staff.ts';

export type Service = 'api' | 'worker';
const STALE_MS = 3 * 60_000;

export const beat = (db: Tx, name: Service) =>
  db.heartbeat.upsert({ where: { name }, create: { name, at: new Date() }, update: { at: new Date(), alertedAt: null } });

/** Xizmat to'xtagan bo'lsa, har to'xtashda bir marta signal beradi. */
export async function detectDown(db: Tx, name: Service): Promise<number | null> {
  const { count } = await db.heartbeat.updateMany({
    where: { name, alertedAt: null, at: { lt: new Date(Date.now() - STALE_MS) } }, data: { alertedAt: new Date() },
  });
  if (!count) return null;
  const row = await db.heartbeat.findUniqueOrThrow({ where: { name } });
  return Math.round((Date.now() - row.at.getTime()) / 60_000);
}

export async function isAlive(db: Tx, name: Service): Promise<boolean> {
  const row = await db.heartbeat.findUnique({ where: { name } });
  return Boolean(row && Date.now() - row.at.getTime() < STALE_MS);
}

export async function dashboard(db: Tx, access: Access) {
  if (!access.isStaff) throw notFound();
  const settings = await getSettings(db);
  const [byStatus, users, usersToday, offer, worker, totp, expiringDocs, pendingBooks, activeBooks, complained, disputes, waitingOrders, today, lateInvoices, lateRefunds, diffs, unbilled] = await Promise.all([
    db.shop.groupBy({ by: ['status'], _count: true }),
    db.user.count(),
    db.user.count({ where: { createdAt: { gte: startOfToday() } } }),
    currentOffer(db),
    isAlive(db, 'worker'),
    hasTotp(db, access.user.id),
    db.shopDocument.count({
      where: { isCurrent: true, expiresOn: { lte: new Date(Date.now() + settings.docsWarnDays * 86_400_000) }, shop: { status: 'APPROVED' } },
    }),
    db.book.count({ where: { status: 'PENDING' } }),
    db.book.count({ where: { status: 'ACTIVE' } }),
    db.complaint.groupBy({ by: ['bookId'], where: { closedAt: null } }),
    db.dispute.count({ where: { status: { not: 'RESOLVED' } } }),
    db.order.count({ where: { status: 'NEW' } }),
    db.order.aggregate({ where: { createdAt: { gte: startOfToday() }, status: { notIn: ['REJECTED', 'CANCELLED'] } }, _count: true, _sum: { total: true } }),
    db.invoice.count({ where: { status: 'ISSUED', dueAt: { lt: new Date() } } }),
    db.refund.count({ where: { status: 'REQUIRED', createdAt: { lt: new Date(Date.now() - 3 * 86_400_000) } } }),
    db.reconciliation.count({ where: { status: 'DIFF', day: { gte: new Date(Date.now() - 8 * 86_400_000) } } }),
    db.commissionEntry.count({ where: { invoiceId: null } }),
  ]);
  const count = (status: string) => byStatus.find((s) => s.status === status)?._count ?? 0;
  const alerts: { key: TextKey; params?: { count: number } }[] = [];
  if (!worker) alerts.push({ key: 'admin.alertWorker' });
  if (settings.maintenance) alerts.push({ key: 'admin.alertMaintenance' });
  if (!offer) alerts.push({ key: 'admin.alertOffer' });
  if (expiringDocs) alerts.push({ key: 'admin.alertDocs', params: { count: expiringDocs } });
  if (access.permissions.has('finance.edit')) {
    if (unbilled && !settings.legalBank) alerts.push({ key: 'admin.alertBank' });
    if (lateInvoices) alerts.push({ key: 'admin.alertInvoices', params: { count: lateInvoices } });
    if (lateRefunds) alerts.push({ key: 'admin.alertRefunds', params: { count: lateRefunds } });
    if (diffs) alerts.push({ key: 'admin.alertDiff', params: { count: diffs } });
  }
  if (access.isSuperadmin && !totp) alerts.push({ key: 'admin.alertTotp' });
  return { pending: count('PENDING'), approved: count('APPROVED'), suspended: count('SUSPENDED'), users, usersToday, pendingBooks, activeBooks, complaints: complained.length, disputes, waitingOrders,
    ordersToday: today._count, turnoverToday: Number(today._sum.total ?? 0), alerts };
}

/** Eskirgan texnik yozuvlarni tozalaydi. Jurnal va rozilik yozuvlariga tegmaydi. */
export async function cleanup(db: PrismaClient): Promise<void> {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await db.processedUpdate.deleteMany({ where: { createdAt: { lt: daysAgo(2) } } });
  await db.outboxMessage.deleteMany({ where: { sentAt: { lt: daysAgo(30) } } });
  await db.searchLog.deleteMany({ where: { createdAt: { lt: daysAgo(180) } } });
  // Ishlatilmagan do'kon taklifi va eski AI hisobi: limit hisobi uchun oxirgi 13 oy yetadi.
  await db.shopInvite.deleteMany({ where: { usedAt: null, expiresAt: { lt: daysAgo(7) } } });
  await db.aiUsage.deleteMany({ where: { createdAt: { lt: daysAgo(400) } } });
  await db.bookImport.deleteMany({ where: { status: 'DRAFT', createdAt: { lt: daysAgo(2) } } });
}
