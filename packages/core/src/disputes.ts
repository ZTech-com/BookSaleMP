import type { DisputeReason, PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission, staffWith } from './access.ts';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';
import { requireOwnImages } from './images.ts';
import { asBuyer, asShop, type FullOrder, lockOrder, orderInclude, shopStaff, workMinutes, writeStatus } from './orders.ts';
import { enqueue } from './outbox.ts';

export const DISPUTE_REASONS = ['DEFECT', 'WRONG', 'MISSING'] as const satisfies readonly DisputeReason[];
/** Qaytarish arizasi topshirilgan kundan boshlab 10 kun ochiq, buyurtma yakunlangan bo'lsa ham. */
export const RETURN_DAYS = 10;
const DAY = 86_400_000;

export function canDispute(order: Pick<FullOrder, 'status' | 'deliveredAt' | 'dispute' | 'history' | 'daysMax'>, now = new Date()): boolean {
  if (order.dispute) return false;
  if (order.status === 'DELIVERED' || order.status === 'COMPLETED') return now.getTime() - order.deliveredAt!.getTime() < RETURN_DAYS * DAY;
  // Va'da qilingan muddat o'tib ham kelmagan jo'natma.
  const shipped = order.history.find((h) => h.status === 'SHIPPED');
  return order.status === 'SHIPPED' && Boolean(shipped) && now.getTime() - shipped!.createdAt.getTime() > Math.max(1, order.daysMax) * DAY;
}

export async function openDispute(db: PrismaClient, userId: string, orderId: string, reason: DisputeReason, note: string, imageIds: string[]): Promise<void> {
  const text = note.trim().slice(0, 1000);
  if (text.length < 5) throw new AppError('err.reason');
  if (reason !== 'MISSING' && !imageIds.length) throw new AppError('err.disputePhoto');
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, asBuyer(userId));
    if (!canDispute(order) || (order.status === 'SHIPPED' && reason !== 'MISSING')) throw new AppError('err.disputeClosed', { days: RETURN_DAYS }, 409);
    await requireOwnImages(tx, userId, imageIds);
    await tx.dispute.create({ data: { orderId, reason, note: text, imageIds } });
    await writeStatus(tx, order, 'DISPUTED', { side: 'buyer', userId, reason: text });
    await enqueue(tx, await shopStaff(tx, order.shopId), {
      key: 'notify.disputeNew', params: { code: order.code, reason: { t: `dispute.${reason}` }, text }, buttons: [{ key: 'notify.openOrder', data: `o:s:${orderId}` }],
    });
  });
}

async function settle(tx: Tx, order: FullOrder, refund: boolean, by: { side: 'shop' | 'staff'; userId: string }, decision: string) {
  await tx.dispute.update({ where: { orderId: order.id }, data: { status: 'RESOLVED', refund, decision, resolvedAt: new Date() } });
  // Cheksiz buyurtma yakunlanmaydi: chek biriktirilguncha "Topshirildi" holatida turadi.
  const receipt = Boolean(order.receiptUrl || order.receiptFileId);
  const status = refund ? 'REFUNDED' : receipt ? 'COMPLETED' : 'DELIVERED';
  await writeStatus(tx, order, status, { ...by, reason: decision }, {
    ...(status === 'COMPLETED' ? { completedAt: order.completedAt ?? new Date() } : {}), ...(refund ? {} : { deliveredAt: order.deliveredAt ?? new Date() }),
  });
  const people = { buyer: [order.userId], shop: await shopStaff(tx, order.shopId) };
  for (const side of ['buyer', 'shop'] as const) {
    await enqueue(tx, people[side], {
      key: refund ? 'notify.disputeRefund' : 'notify.disputeRejected', params: { code: order.code, text: decision }, buttons: [{ key: 'notify.openOrder', data: `o:${side[0]}:${order.id}` }],
    });
  }
}

/** Do'kon rozi bo'lsa, qaytarish tasdiqlanadi. Rad etsa, qarorni superadmin chiqaradi. */
export async function replyDispute(db: PrismaClient, userId: string, orderId: string, agree: boolean, text: string): Promise<void> {
  const reply = text.trim().slice(0, 1000);
  if (reply.length < 5) throw new AppError('err.reason');
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, asShop(userId));
    if (order.dispute?.status !== 'OPEN') throw new AppError('err.orderState', {}, 409);
    await tx.dispute.update({ where: { orderId }, data: { shopReply: reply, ...(agree ? {} : { status: 'ESCALATED' }) } });
    if (agree) return settle(tx, order, true, { side: 'shop', userId }, reply);
    await escalated(tx, order);
  });
}

async function escalated(tx: Tx, order: FullOrder) {
  await enqueue(tx, await staffWith(tx, 'disputes.decide'), { key: 'notify.disputeStaff', params: { code: order.code, shop: order.shop.name }, buttons: [{ key: 'notify.openOrder', data: `o:a:${order.id}` }] });
  await enqueue(tx, [order.userId], { key: 'notify.disputeEscalated', params: { code: order.code }, buttons: [{ key: 'notify.openOrder', data: `o:b:${order.id}` }] });
}

export async function decideDispute(db: PrismaClient, access: Access, orderId: string, refund: boolean, text: string): Promise<void> {
  requirePermission(access, 'disputes.decide');
  const decision = text.trim().slice(0, 1000);
  if (decision.length < 5) throw new AppError('err.reason');
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, {});
    if (!order.dispute || order.dispute.status === 'RESOLVED') throw new AppError('err.orderState', {}, 409);
    // O'z do'konining yoki o'z xaridining nizosini xodim o'zi hal qilmaydi.
    if (order.shop.ownerId === access.user.id || order.userId === access.user.id) throw new AppError('err.ownDispute');
    await settle(tx, order, refund, { side: 'staff', userId: access.user.id }, decision);
    await audit(tx, { actorId: access.user.id, action: 'dispute.decide', entity: 'order', entityId: orderId, after: { code: order.code, refund }, reason: decision });
  });
}

export async function listDisputes(db: Tx, access: Access, page: number, size: number) {
  requirePermission(access, 'disputes.decide');
  const where = { dispute: { status: { in: ['OPEN' as const, 'ESCALATED' as const] } } };
  const [items, total] = await Promise.all([
    db.order.findMany({ where, include: orderInclude, orderBy: [{ dispute: { status: 'desc' } }, { dispute: { createdAt: 'asc' } }], skip: page * size, take: size }), db.order.count({ where }),
  ]);
  return { items, total };
}

/** Do'kon 2 ish kunida javob bermasa, ariza superadminga o'tadi. */
export async function disputeTimers(db: PrismaClient, now = new Date()): Promise<void> {
  for (const { orderId, createdAt, order: { shop } } of await db.dispute.findMany({ where: { status: 'OPEN' }, include: { order: { include: { shop: true } } }, take: 500 })) {
    if (workMinutes(shop, createdAt, now) < 2 * (shop.closesAt - shop.opensAt)) continue;
    await db.$transaction(async (tx) => {
      const order = await lockOrder(tx, orderId, {});
      if (order.dispute?.status !== 'OPEN') return;
      await tx.dispute.update({ where: { orderId }, data: { status: 'ESCALATED' } });
      await escalated(tx, order);
    });
  }
}
