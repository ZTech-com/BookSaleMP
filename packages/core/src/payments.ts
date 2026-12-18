import type { PayAccount, Payment, PayProvider, PrismaClient, Tx } from '@kb/db';
import { AppError, notFound } from './errors.ts';
import { enabledProviders, PAYME_TIMEOUT, payPending, requireRefund, shopOwners, tiyinToSom } from './money.ts';
import { formatSom } from './offers.ts';
import { asBuyer, type FullOrder, lockOrder, orderInclude, shopStaff, writeStatus } from './orders.ts';
import { enqueue } from './outbox.ts';

/** Sinov to'lovi: 1 000 so'm, hech qaysi buyurtmaga tegmaydi. */
export const TEST_AMOUNT = 100_000n;
export const testCode = (account: Pick<PayAccount, 'number'>) => `TEST-${account.number}`;

/** Oxirgi 50 buyurtmaning kamida 95% ini qabul qilgan do'konga javobini kutmasdan to'lash mumkin. */
export async function isTrusted(db: Tx, shopId: string): Promise<boolean> {
  const [row] = await db.$queryRaw<{ total: number; accepted: number }[]>`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE t.accepted)::int AS accepted FROM (
      SELECT * FROM (
        SELECT o.created_at, o.late, o.status::text AS status, EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.status::text = 'ACCEPTED') AS accepted
        FROM orders o WHERE o.shop_id = ${shopId}::uuid AND o.status::text <> 'NEW'
      ) d WHERE d.accepted OR d.late OR d.status = 'REJECTED' ORDER BY d.created_at DESC LIMIT 50
    ) t`;
  return row!.total === 50 && row!.accepted * 100 >= row!.total * 95;
}

const waitsPayment = async (db: Tx, o: FullOrder) =>
  o.payment === 'ONLINE' && !o.paidAt && o.shop.status === 'APPROVED' && (o.status === 'AWAITING_PAYMENT' || (o.status === 'NEW' && (await isTrusted(db, o.shopId))));

export interface PayLink {
  provider: PayProvider;
  url: string;
}
// Payme: developer.help.paycom.uz, "Отправка чека по методу GET". Click: click-llc modullaridagi to'lov manzili.
const LINK: Record<PayProvider, (a: PayAccount, code: string, amount: bigint, back: string, sandbox: boolean) => string> = {
  PAYME: (a, code, amount, back, sandbox) =>
    `https://${sandbox ? 'test' : 'checkout'}.paycom.uz/${Buffer.from(`m=${a.merchantId};ac.order_id=${code};a=${amount};l=uz;c=${back}`).toString('base64')}`,
  CLICK: (a, code, amount, back) =>
    `https://my.click.uz/services/pay?${new URLSearchParams({ service_id: a.serviceId!, merchant_id: a.merchantId, amount: tiyinToSom(amount), transaction_param: code, return_url: back })}`,
};

/** Xaridor uchun to'lov havolalari. Do'kon hali qabul qilmagan bo'lsa, bo'sh ro'yxat. */
export async function payLinks(db: Tx, userId: string, orderId: string, botUsername: string): Promise<PayLink[]> {
  const order = await db.order.findFirst({ where: { ...asBuyer(userId), id: orderId }, include: orderInclude });
  if (!order) throw notFound();
  if (!(await waitsPayment(db, order))) return [];
  const accounts = await db.payAccount.findMany({ where: { shopId: order.shopId, enabled: true, provider: { in: await enabledProviders(db) } }, orderBy: { provider: 'asc' } });
  return accounts.map((a) => ({ provider: a.provider, url: LINK[a.provider](a, order.code, order.total, `https://t.me/${botUsername}?start=order_${order.id}`, false) }));
}
export const testLink = (a: PayAccount, botUsername: string) => LINK[a.provider](a, testCode(a), TEST_AMOUNT, `https://t.me/${botUsername}`, a.provider === 'PAYME');

/** To'lov qabul qilindi. Buyurtma chaqiruvchida qulflangan bo'ladi. */
export async function orderPaid(tx: Tx, order: FullOrder, provider: PayProvider): Promise<void> {
  const now = new Date();
  // Pul kelguncha buyurtma yopilgan bo'lsa, pul baribir hisobga olinadi va darhol qaytarishga qo'yiladi.
  if (!['NEW', 'AWAITING_PAYMENT'].includes(order.status)) {
    await tx.order.update({ where: { id: order.id }, data: { paidAt: now } });
    return requireRefund(tx, order);
  }
  if (order.status === 'AWAITING_PAYMENT') await writeStatus(tx, order, 'ASSEMBLING', { side: 'system', userId: null }, { paidAt: now, payBy: null });
  else await tx.order.update({ where: { id: order.id }, data: { paidAt: now } });
  const params = { code: order.code, amount: formatSom(order.total), provider: { t: `pay.${provider}` as const }, shop: order.shop.name };
  await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.paidShop', params, buttons: [{ key: 'notify.openOrder', data: `o:s:${order.id}` }] });
  await enqueue(tx, [order.userId], { key: 'notify.paidBuyer', params, buttons: [{ key: 'notify.openOrder', data: `o:b:${order.id}` }] });
}

/** Do'kon pulni to'lov kabinetida qaytardi. */
export async function paymentReturned(tx: Tx, order: FullOrder | null, payment: Payment, doneById: string | null, reason: number | null): Promise<void> {
  const now = new Date();
  await tx.payment.update({ where: { id: payment.id }, data: { state: 'REFUNDED', cancelledAt: now, reason } });
  if (!order) return;
  const done = { status: 'DONE' as const, doneAt: now, doneById };
  await tx.refund.upsert({ where: { paymentId: payment.id }, create: { paymentId: payment.id, orderId: order.id, amount: payment.amount, ...done }, update: done });
  if (['NEW', 'ASSEMBLING', 'READY'].includes(order.status)) await writeStatus(tx, order, 'CANCELLED', { side: 'system', userId: null, reason: 'refunded' });
  await enqueue(tx, [order.userId], {
    key: 'notify.refundDone', params: { code: order.code, amount: formatSom(payment.amount), provider: { t: `pay.${payment.provider}` } }, buttons: [{ key: 'notify.openOrder', data: `o:b:${order.id}` }],
  });
}

/** Click qaytarish haqida xabar yubormaydi, shuning uchun uni do'kon egasi belgilaydi. */
export async function markRefunded(db: PrismaClient, userId: string, orderId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, { shop: { members: { some: { userId, role: 'OWNER' } } } });
    const refund = await tx.refund.findFirst({ where: { orderId, status: 'REQUIRED' }, include: { payment: true } });
    if (!refund) throw new AppError('err.orderState', {}, 409);
    if (refund.payment.provider === 'PAYME') throw new AppError('err.refundPayme');
    await paymentReturned(tx, order, refund.payment, userId, null);
  });
}

export interface Target {
  amount: bigint;
  orderId: string | null;
  order: FullOrder | null;
  open: boolean;
}
const lockAccount = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM shop_payment_accounts WHERE id = ${id}::uuid FOR UPDATE`;

/** Buyurtmani (sinovda esa hisobni) qulflab oladi: bir buyurtmaga kelgan ikki so'rov navbat bilan ishlanadi. */
export async function lockTarget(tx: Tx, account: PayAccount, code: string, sandbox: boolean): Promise<Target | null> {
  // Payme ning sinov buyurtmasi faqat sinov kaliti bilan, Click da esa bitta kalit bor.
  if (code === testCode(account) && (sandbox || account.provider === 'CLICK')) {
    await lockAccount(tx, account.id);
    return { amount: TEST_AMOUNT, orderId: null, order: null, open: true };
  }
  // Sinov kaliti bilan kelgan so'rov haqiqiy buyurtmani hech qachon "to'langan" qila olmaydi.
  const found = sandbox ? null : await tx.order.findFirst({ where: { code, shopId: account.shopId, payment: 'ONLINE' }, select: { id: true } });
  if (!found) return null;
  const order = await lockOrder(tx, found.id, {});
  return { amount: order.total, orderId: order.id, order, open: account.enabled && (await enabledProviders(tx)).includes(account.provider) && (await waitsPayment(tx, order)) };
}
export async function lockPayment(tx: Tx, found: Payment): Promise<{ payment: Payment; order: FullOrder | null }> {
  const order = found.orderId ? await lockOrder(tx, found.orderId, {}) : null;
  if (!order) await lockAccount(tx, found.accountId);
  return { payment: await tx.payment.findUniqueOrThrow({ where: { id: found.id } }), order };
}
/** Imzosi to'g'ri birinchi so'rov: hisob to'g'ri ulangan. */
export const firstContact = (db: Tx, account: PayAccount) => db.payAccount.updateMany({ where: { id: account.id, checkedAt: null }, data: { checkedAt: new Date() } });

/** Muddati o'tgan to'lovlar, to'lanmagan buyurtmalar va qaytarilmagan pul. Worker har 30 soniyada chaqiradi. */
export async function paymentTimers(db: PrismaClient, now = new Date()): Promise<void> {
  const ago = (t: number) => new Date(now.getTime() - t);
  await db.payment.updateMany({ where: { state: 'CREATED', provider: 'PAYME', externalTime: { lt: ago(PAYME_TIMEOUT) } }, data: { state: 'CANCELLED', reason: 4, cancelledAt: now } });
  await db.payment.updateMany({ where: { state: 'CREATED', provider: 'CLICK', createdAt: { lt: ago(86_400_000) } }, data: { state: 'CANCELLED', cancelledAt: now } });
  const waiting = await db.order.findMany({ where: { status: 'AWAITING_PAYMENT', payBy: { not: null } }, orderBy: { payBy: 'asc' }, take: 500 });
  for (const { id, payBy, reminded, updatedAt } of waiting) {
    const late = now >= payBy!;
    const half = !reminded && now.getTime() - updatedAt.getTime() >= (payBy!.getTime() - updatedAt.getTime()) / 2;
    if (!late && !half) continue;
    await db.$transaction(async (tx) => {
      const order = await lockOrder(tx, id, {});
      if (order.status !== 'AWAITING_PAYMENT' || (late && (await payPending(tx, id, now)))) return;
      const params = { code: order.code, shop: order.shop.name, amount: formatSom(order.total) };
      if (late) {
        await writeStatus(tx, order, 'CANCELLED', { side: 'system', userId: null, reason: 'unpaid' });
        await enqueue(tx, [order.userId], { key: 'notify.unpaid', params, buttons: [{ key: 'notify.openOrder', data: `o:b:${id}` }] });
        await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.unpaidShop', params });
      } else {
        await tx.order.update({ where: { id }, data: { reminded: 1 } });
        await enqueue(tx, [order.userId], { key: 'notify.payRemind', params, buttons: [{ key: 'notify.openOrder', data: `o:b:${id}` }] });
      }
    });
  }
  const DAYS3 = 3 * 86_400_000;
  const refunds = await db.refund.findMany({
    where: { status: 'REQUIRED', createdAt: { lt: ago(DAYS3) }, OR: [{ remindedAt: null }, { remindedAt: { lt: ago(DAYS3) } }] }, include: { order: true, payment: true }, take: 200,
  });
  for (const r of refunds) {
    const { count } = await db.refund.updateMany({ where: { id: r.id, status: 'REQUIRED', remindedAt: r.remindedAt }, data: { remindedAt: now } });
    if (!count) continue;
    const params = { code: r.order.code, amount: formatSom(r.amount), provider: { t: `pay.${r.payment.provider}` as const } };
    await enqueue(db, await shopOwners(db, r.order.shopId), { key: 'notify.refundNeeded', params, buttons: [{ key: 'notify.openOrder', data: `o:s:${r.orderId}` }] });
  }
}
