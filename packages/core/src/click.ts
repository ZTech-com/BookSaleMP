import { createHash } from 'node:crypto';
import type { PayAccount, Prisma, PrismaClient } from '@kb/db';
import { decrypt, safeEqual } from './crypto.ts';
import { PAYME_TIMEOUT, somToTiyin } from './money.ts';
import { firstContact, lockPayment, lockTarget, orderPaid, testCode } from './payments.ts';

// Click SHOP API. Maydonlar, imzo tartibi va xato kodlari click-llc ning rasmiy modullaridagi bilan bir xil:
// github.com/click-llc/click-integration-php, click-integration-django, woocommerce-clickuz-gateway

const NOTE: Record<number, string> = {
  0: 'Success', [-1]: 'SIGN CHECK FAILED!', [-2]: 'Incorrect parameter amount', [-3]: 'Action not found', [-4]: 'Already paid', [-5]: 'Order does not exist',
  [-6]: 'Transaction does not exist', [-7]: 'Failed to update order', [-8]: 'Error in request from click', [-9]: 'Transaction cancelled',
};
type Form = Record<string, string | undefined>;
interface Outcome {
  error: number;
  number?: number;
}

/** Imzo summani Click yozgan ko'rinishda oladi: "1000" va "1000.00" boshqa-boshqa imzo beradi. */
export const clickSign = (f: Form, secret: string, step: 'prepare' | 'complete') => createHash('md5').update([
  f['click_trans_id'], f['service_id'], secret, f['merchant_trans_id'], step === 'complete' ? f['merchant_prepare_id'] : '', f['amount'], f['action'], f['sign_time'],
].join('')).digest('hex');

const prepare = (db: PrismaClient, account: PayAccount, f: Form): Promise<Outcome> => db.$transaction(async (tx) => {
  const now = new Date();
  const target = await lockTarget(tx, account, f['merchant_trans_id']!, false);
  if (!target) return { error: -5 };
  const { order, orderId, amount, open } = target;
  if (order?.paidAt) return { error: -4 };
  if (somToTiyin(f['amount']!) !== amount) return { error: -2 };
  const externalId = f['click_trans_id']!;
  const earlier = await tx.payment.findUnique({ where: { accountId_externalId: { accountId: account.id, externalId } } });
  if (earlier) {
    if (earlier.state === 'PAID') return { error: -4 };
    return earlier.state === 'CREATED' && earlier.orderId === orderId ? { error: 0, number: earlier.number } : { error: -9 };
  }
  if (!open) return { error: -9 };
  // Payme orqali boshlangan to'lov tugaguncha ikkinchi tizim ochilmaydi. Click ning o'zida odam qayta urina oladi.
  const payme = { orderId: orderId!, provider: 'PAYME' as const, state: 'CREATED' as const, externalTime: { gt: new Date(now.getTime() - PAYME_TIMEOUT) } };
  if (orderId && (await tx.payment.count({ where: payme }))) return { error: -9 };
  const signed = new Date(`${f['sign_time']!.replace(' ', 'T')}+05:00`);
  const payment = await tx.payment.create({
    data: {
      accountId: account.id, orderId, provider: 'CLICK', externalId, externalTime: Number.isNaN(signed.getTime()) ? now : signed, docId: f['click_paydoc_id']!, amount, sandbox: !orderId, createdAt: now,
    },
  });
  return { error: 0, number: payment.number };
});

const complete = (db: PrismaClient, account: PayAccount, f: Form): Promise<Outcome> => db.$transaction(async (tx) => {
  const number = /^\d{1,9}$/.test(f['merchant_prepare_id']!) ? Number(f['merchant_prepare_id']) : 0;
  const found = await tx.payment.findFirst({ where: { accountId: account.id, number, externalId: f['click_trans_id']! } });
  if (!found) return { error: -6 };
  const { payment, order } = await lockPayment(tx, found);
  if ((order?.code ?? testCode(account)) !== f['merchant_trans_id']) return { error: -5 };
  if (somToTiyin(f['amount']!) !== payment.amount) return { error: -2 };
  if (payment.state === 'PAID') return { error: -4, number };
  if (payment.state !== 'CREATED') return { error: -9, number };
  const failure = /^-?\d{1,9}$/.test(f['error']!) ? Number(f['error']) : -8;
  if (failure < 0) {
    await tx.payment.update({ where: { id: payment.id }, data: { state: 'CANCELLED', cancelledAt: new Date(), reason: failure } });
    return { error: -9, number };
  }
  if (order?.paidAt) return { error: -4, number };
  await tx.payment.update({ where: { id: payment.id }, data: { state: 'PAID', paidAt: new Date(), docId: f['click_paydoc_id']! } });
  if (order) await orderPaid(tx, order, 'CLICK');
  return { error: 0, number };
});

const FIELDS = ['click_trans_id', 'service_id', 'click_paydoc_id', 'merchant_trans_id', 'amount', 'action', 'error', 'sign_time', 'sign_string'];

export async function clickRequest(db: PrismaClient, key: Buffer, accountId: string, step: 'prepare' | 'complete', f: Form, onError: (error: unknown) => void): Promise<Record<string, unknown>> {
  let account: PayAccount | null = null;
  let outcome: Outcome;
  try {
    const found = await db.payAccount.findFirst({ where: { id: accountId, provider: 'CLICK' } });
    if (FIELDS.some((k) => !f[k] || f[k].length > 200) || (step === 'complete' && !f['merchant_prepare_id'])) outcome = { error: -8 };
    else if (!found || f['service_id'] !== found.serviceId || !safeEqual(clickSign(f, decrypt(found.secretEnc, key), step), f['sign_string']!.toLowerCase())) outcome = { error: -1 };
    else {
      account = found;
      await firstContact(db, found);
      outcome = f['action'] !== (step === 'prepare' ? '0' : '1') ? { error: -3 } : await (step === 'prepare' ? prepare : complete)(db, found, f);
    }
  } catch (error) {
    onError(error);
    outcome = { error: -7 };
  }
  if (account) {
    const { sign_string: _, ...payload } = f;
    await db.paymentEvent.create({ data: { accountId: account.id, method: step, externalId: f['click_trans_id']!, result: outcome.error, payload: payload as Prisma.InputJsonValue } }).catch(onError);
  }
  return {
    click_trans_id: f['click_trans_id'] ?? null, merchant_trans_id: f['merchant_trans_id'] ?? null,
    ...(outcome.number ? { [step === 'prepare' ? 'merchant_prepare_id' : 'merchant_confirm_id']: outcome.number } : {}), error: outcome.error, error_note: NOTE[outcome.error],
  };
}
