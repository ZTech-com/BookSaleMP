import type { PayProvider, Prisma, Tx } from '@kb/db';
import { formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';
import { getSettings } from './settings.ts';

/** Payme hujjatidagi muddat: 12 soatda yakunlanmagan tranzaksiya bekor bo'ladi. */
export const PAYME_TIMEOUT = 43_200_000;
/** Click Prepare dan keyin Complete shu vaqtda kelmasa, buyurtma yana bo'shaydi. */
export const CLICK_HOLD = 15 * 60_000;
export const PROVIDERS = ['CLICK', 'PAYME'] as const satisfies readonly PayProvider[];

/** Do'konning pul ishlari faqat egasiga ko'rinadi. */
export const shopOwners = async (db: Tx, shopId: string) => (await db.shopMember.findMany({ where: { shopId, role: 'OWNER' }, select: { userId: true } })).map((m) => m.userId);

export async function enabledProviders(db: Tx): Promise<PayProvider[]> {
  const s = await getSettings(db);
  return PROVIDERS.filter((p) => (p === 'CLICK' ? s.payClick : s.payPayme));
}

/** Qaysi do'konda qaysi to'lov tizimi ishlaydi. Hisobi yo'q do'kon ro'yxatda bo'lmaydi. */
export async function onlineShops(db: Tx, shopIds: string[]): Promise<Map<string, PayProvider[]>> {
  const provider = { in: await enabledProviders(db) };
  const rows = await db.payAccount.findMany({ where: { shopId: { in: shopIds }, enabled: true, provider }, orderBy: { provider: 'asc' } });
  return new Map(shopIds.map((id) => [id, rows.filter((r) => r.shopId === id).map((r) => r.provider)] as const).filter(([, list]) => list.length));
}

/** Boshlangan, lekin hali yakunlanmagan to'lov: shu paytda buyurtmani bekor qilib bo'lmaydi. */
export const pendingWhere = (now = new Date()): Prisma.PaymentWhereInput => ({
  state: 'CREATED',
  OR: [{ provider: 'PAYME', externalTime: { gt: new Date(now.getTime() - PAYME_TIMEOUT) } }, { provider: 'CLICK', createdAt: { gt: new Date(now.getTime() - CLICK_HOLD) } }],
});
export const payPending = async (db: Tx, orderId: string, now = new Date()) => (await db.payment.count({ where: { orderId, ...pendingWhere(now) } })) > 0;

interface MoneyOrder {
  id: string;
  code: string;
  shopId: string;
  userId: string;
  itemsTotal: bigint;
  shopDiscount: bigint;
  promoDiscount: bigint;
  bonusUsed: bigint;
  commissionBps: number;
}

/** Pul do'konning o'z hisobida, shuning uchun uni do'kon qaytaradi. Dastur majburiyatni yozadi va kuzatadi. */
export async function requireRefund(tx: Tx, order: MoneyOrder): Promise<void> {
  const paid = await tx.payment.findFirst({ where: { orderId: order.id, state: 'PAID', refund: null } });
  if (!paid) return;
  await tx.refund.create({ data: { paymentId: paid.id, orderId: order.id, amount: paid.amount } });
  const params = { code: order.code, amount: formatSom(paid.amount), provider: { t: `pay.${paid.provider}` as const } };
  await enqueue(tx, await shopOwners(tx, order.shopId), { key: 'notify.refundNeeded', params, buttons: [{ key: 'notify.openOrder', data: `o:s:${order.id}` }] });
  await enqueue(tx, [order.userId], { key: 'notify.refundWait', params, buttons: [{ key: 'notify.openOrder', data: `o:b:${order.id}` }] });
}

/** Butun tiyinda, pastga yaxlitlanadi. Yetkazish haqidan va do'kon o'zi bergan chegirmadan komissiya olinmaydi. */
export const commissionOf = (itemsTotal: bigint, bps: number) => (itemsTotal * BigInt(bps)) / 10_000n;

/** Holat o'zgarganda komissiya va qaytarish majburiyati shu tranzaksiyaning o'zida yoziladi. */
export async function settleMoney(tx: Tx, order: MoneyOrder, status: string): Promise<void> {
  if (status === 'COMPLETED') {
    const entry = { orderId: order.id, shopId: order.shopId };
    const amount = commissionOf(order.itemsTotal - order.shopDiscount, order.commissionBps);
    if (amount > 0n) await tx.commissionEntry.createMany({ data: { ...entry, kind: 'CHARGE', amount, bps: order.commissionBps }, skipDuplicates: true });
    // Platforma promokodi va bonus tufayli xaridor kam to'lagan summani platforma do'konga qoplaydi.
    const covered = order.promoDiscount + order.bonusUsed;
    if (covered > 0n) await tx.commissionEntry.createMany({ data: { ...entry, kind: 'COMPENSATION', amount: -covered, bps: 0 }, skipDuplicates: true });
  }
  if (status === 'REFUNDED') {
    const entries = await tx.commissionEntry.findMany({ where: { orderId: order.id, kind: { in: ['CHARGE', 'COMPENSATION'] } } });
    await tx.commissionEntry.createMany({ data: entries.map((e) => ({ orderId: order.id, shopId: order.shopId, kind: e.kind === 'CHARGE' ? 'REVERSAL' as const : 'RECLAIM' as const, amount: -e.amount, bps: e.bps })), skipDuplicates: true });
  }
  if (['CANCELLED', 'REJECTED', 'NOT_TAKEN', 'REFUNDED'].includes(status)) await requireRefund(tx, order);
}

/** So'mdagi matn ("1000.50") tiyinga aylanadi. Float ishlatilmaydi. Noto'g'ri yozuvda null. */
export function somToTiyin(text: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(text.trim());
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null;
}
export const tiyinToSom = (tiyin: bigint) => `${tiyin / 100n}.${String(tiyin % 100n).padStart(2, '0')}`;
