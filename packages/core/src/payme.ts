import type { PayAccount, Payment, Prisma, PrismaClient, Tx } from '@kb/db';
import { decrypt, safeEqual } from './crypto.ts';
import { PAYME_TIMEOUT, payPending } from './money.ts';
import { firstContact, lockPayment, lockTarget, orderPaid, paymentReturned, testCode } from './payments.ts';

// Payme Merchant API, rasmiy hujjat: https://developer.help.paycom.uz/metody-merchant-api/

/** Xato matnlarini Payme o'z ilovasida ko'rsatadi, hujjat uch tilni so'raydi. */
const TEXT = {
  amount: { uz: 'Summa noto‘g‘ri', ru: 'Неверная сумма', en: 'Incorrect amount' },
  noOrder: { uz: 'Buyurtma topilmadi', ru: 'Заказ не найден', en: 'Order not found' },
  closed: { uz: 'Buyurtma to‘langan yoki yopilgan', ru: 'Заказ уже оплачен или закрыт', en: 'Order is already paid or closed' },
  busy: { uz: 'Bu buyurtma uchun boshqa to‘lov boshlangan', ru: 'По этому заказу уже начата другая оплата', en: 'Another payment is in progress' },
  state: { uz: 'Amalni bajarib bo‘lmaydi', ru: 'Невозможно выполнить операцию', en: 'Operation is not possible' },
  noPayment: { uz: 'Tranzaksiya topilmadi', ru: 'Транзакция не найдена', en: 'Transaction not found' },
  shipped: { uz: 'Buyurtma topshirilgan, to‘lovni bekor qilib bo‘lmaydi', ru: 'Заказ выполнен, отмена невозможна', en: 'The order is fulfilled, cancellation is not possible' },
  auth: { uz: 'Ruxsat yo‘q', ru: 'Недостаточно привилегий', en: 'Insufficient privileges' },
  format: { uz: 'So‘rov noto‘g‘ri', ru: 'Неверный запрос', en: 'Invalid request' },
  method: { uz: 'Metod topilmadi', ru: 'Метод не найден', en: 'Method not found' },
  system: { uz: 'Tizim xatosi', ru: 'Системная ошибка', en: 'System error' },
};

class PaymeError extends Error {
  readonly code: number;
  readonly text: keyof typeof TEXT;
  readonly data: string | undefined;

  constructor(code: number, text: keyof typeof TEXT, data?: string) {
    super(text);
    this.code = code;
    this.text = text;
    this.data = data;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < 8.64e15;
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isCode = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number';
function need<T>(value: unknown, check: (v: unknown) => v is T): T {
  if (!check(value)) throw new PaymeError(-32600, 'format');
  return value;
}

const STATE = { CREATED: 1, PAID: 2, CANCELLED: -1, REFUNDED: -2 } as const;
const ms = (d: Date | null) => d?.getTime() ?? 0;
const view = (p: Payment) => ({ create_time: ms(p.createdAt), perform_time: ms(p.paidAt), cancel_time: ms(p.cancelledAt), transaction: String(p.number), state: STATE[p.state], reason: p.reason });

async function call(db: PrismaClient, account: PayAccount, sandbox: boolean, method: string, p: Obj): Promise<Obj> {
  const now = new Date();
  const expired = (payment: Payment) => now.getTime() - payment.externalTime.getTime() > PAYME_TIMEOUT;
  const timeOut = (tx: Tx, payment: Payment) => tx.payment.update({ where: { id: payment.id }, data: { state: 'CANCELLED', reason: 4, cancelledAt: now } });
  const find = async (tx: Tx) => {
    const payment = await tx.payment.findFirst({ where: { accountId: account.id, externalId: need(p['id'], isId), ...(sandbox ? { sandbox } : {}) } });
    if (!payment) throw new PaymeError(-31003, 'noPayment');
    return lockPayment(tx, payment);
  };
  const target = async (tx: Tx) => {
    const code = String(need(need(p['account'], isObj)['order_id'], isCode)).trim();
    const found = await lockTarget(tx, account, code, sandbox);
    if (!found) throw new PaymeError(-31050, 'noOrder', 'order_id');
    if (!isInt(p['amount']) || BigInt(p['amount']) !== found.amount) throw new PaymeError(-31001, 'amount');
    return found;
  };

  switch (method) {
    case 'CheckPerformTransaction':
      return db.$transaction(async (tx) => {
        if (!(await target(tx)).open) throw new PaymeError(-31051, 'closed', 'order_id');
        return { allow: true };
      });

    case 'CreateTransaction': {
      const externalId = need(p['id'], isId);
      const time = need(p['time'], isTime);
      // Muddat o'tgani bazada qolishi kerak, shuning uchun xato tranzaksiyadan keyin qaytariladi.
      const payment = await db.$transaction(async (tx) => {
        const { amount, orderId, open } = await target(tx);
        const earlier = await tx.payment.findUnique({ where: { accountId_externalId: { accountId: account.id, externalId } } });
        if (earlier) {
          if (earlier.state !== 'CREATED' || earlier.orderId !== orderId) throw new PaymeError(-31008, 'state');
          if (!expired(earlier)) return earlier;
          await timeOut(tx, earlier);
          return null;
        }
        if (now.getTime() - time > PAYME_TIMEOUT) throw new PaymeError(-31008, 'state');
        if (!open) throw new PaymeError(-31051, 'closed', 'order_id');
        const busy = orderId
          ? await payPending(tx, orderId, now)
          : (await tx.payment.count({ where: { accountId: account.id, orderId: null, state: 'CREATED', externalTime: { gt: new Date(now.getTime() - PAYME_TIMEOUT) } } })) > 0;
        if (busy) throw new PaymeError(-31008, 'busy');
        return tx.payment.create({ data: { accountId: account.id, orderId, provider: 'PAYME', externalId, externalTime: new Date(time), amount, sandbox: !orderId, createdAt: now } });
      });
      if (!payment) throw new PaymeError(-31008, 'state');
      const { create_time, transaction, state } = view(payment);
      return { create_time, transaction, state };
    }

    case 'PerformTransaction': {
      const payment = await db.$transaction(async (tx) => {
        const { payment, order } = await find(tx);
        if (payment.state === 'PAID') return payment;
        if (payment.state !== 'CREATED') throw new PaymeError(-31008, 'state');
        if (expired(payment)) {
          await timeOut(tx, payment);
          return null;
        }
        if (order?.paidAt) throw new PaymeError(-31008, 'closed');
        const paid = await tx.payment.update({ where: { id: payment.id }, data: { state: 'PAID', paidAt: now } });
        if (order) await orderPaid(tx, order, 'PAYME');
        return paid;
      });
      if (!payment) throw new PaymeError(-31008, 'state');
      const { perform_time, transaction, state } = view(payment);
      return { transaction, perform_time, state };
    }

    case 'CancelTransaction': {
      const reason = need(p['reason'], isInt);
      const payment = await db.$transaction(async (tx) => {
        const { payment, order } = await find(tx);
        if (payment.state === 'CANCELLED' || payment.state === 'REFUNDED') return payment;
        if (payment.state === 'CREATED') return tx.payment.update({ where: { id: payment.id }, data: { state: 'CANCELLED', reason, cancelledAt: now } });
        // Kitob yo'lda yoki xaridorda: avval qaytarish arizasi hal bo'ladi.
        if (order && ['SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED'].includes(order.status)) throw new PaymeError(-31007, 'shipped');
        await paymentReturned(tx, order, payment, null, reason);
        return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      });
      const { cancel_time, transaction, state } = view(payment);
      return { transaction, cancel_time, state };
    }

    case 'CheckTransaction':
      return view((await db.$transaction(find)).payment);

    case 'GetStatement': {
      const externalTime = { gte: new Date(need(p['from'], isTime)), lte: new Date(need(p['to'], isTime)) };
      const rows = await db.payment.findMany({ where: { accountId: account.id, sandbox, externalTime }, include: { order: { select: { code: true } } }, orderBy: { externalTime: 'asc' } });
      return { transactions: rows.map((r) => ({ id: r.externalId, time: ms(r.externalTime), amount: Number(r.amount), account: { order_id: r.order?.code ?? testCode(account) }, ...view(r), receivers: null })) };
    }

    case 'SetFiscalData': {
      const data = need(p['fiscal_data'], isObj);
      const type = p['type'] === 'CANCEL' ? 'CANCEL' : 'PERFORM';
      const payment = await db.payment.findFirst({ where: { accountId: account.id, externalId: need(p['id'], isId), ...(sandbox ? { sandbox } : {}) } });
      if (!payment) throw new PaymeError(-32001, 'noPayment');
      await db.payment.update({ where: { id: payment.id }, data: { fiscal: { ...(isObj(payment.fiscal) ? payment.fiscal : {}), [type]: data } as Prisma.InputJsonValue } });
      const url = typeof data['qr_code_url'] === 'string' ? URL.parse(data['qr_code_url']) : null;
      // To'lov tizimi ro'yxatdan o'tkazgan chek buyurtmaga o'zi biriktiriladi.
      if (type === 'PERFORM' && payment.orderId && data['status_code'] === 0 && url?.protocol === 'https:' && /(^|\.)soliq\.uz$/.test(url.hostname))
        await db.order.updateMany({ where: { id: payment.orderId, receiptUrl: null, receiptFileId: null }, data: { receiptUrl: url.href } });
      return { success: true };
    }

    default:
      throw new PaymeError(-32601, 'method', method.slice(0, 60));
  }
}

/** Javob doim HTTP 200, xato JSON ichida bo'ladi: hujjat shuni talab qiladi. raw = null: so'rov POST emas. */
export async function paymeRequest(
  db: PrismaClient, key: Buffer, accountId: string, authorization: string | undefined, raw: string | null, onError: (error: unknown) => void,
): Promise<Obj> {
  let id: unknown = null;
  let account: PayAccount | null = null;
  let method = '';
  let params: Obj = {};
  let result = 0;
  let reply: Obj;
  try {
    if (raw === null) throw new PaymeError(-32300, 'format');
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new PaymeError(-32700, 'format');
    }
    if (isObj(body)) id = body['id'] ?? null;
    const found = await db.payAccount.findFirst({ where: { id: accountId, provider: 'PAYME' } });
    const pair = Buffer.from(/^Basic ([\w+/=-]+)$/.exec(authorization ?? '')?.[1] ?? '', 'base64').toString();
    const password = pair.slice(pair.indexOf(':') + 1);
    const matches = (sealed: string | null | undefined) => Boolean(sealed && password && safeEqual(password, decrypt(sealed, key)));
    const live = matches(found?.secretEnc);
    if (!found || (!live && !matches(found.testEnc))) throw new PaymeError(-32504, 'auth');
    account = found;
    if (!isObj(body) || typeof body['method'] !== 'string' || !isObj(body['params'])) throw new PaymeError(-32600, 'format');
    ({ method, params } = body as { method: string; params: Obj });
    await firstContact(db, found);
    reply = { result: await call(db, found, !live, method, params) };
  } catch (error) {
    const known = error instanceof PaymeError ? error : new PaymeError(-32400, 'system');
    if (known !== error) onError(error);
    result = known.code;
    reply = { error: { code: known.code, message: TEXT[known.text], ...(known.data ? { data: known.data } : {}) } };
  }
  if (account) {
    const externalId = params['id'];
    await db.paymentEvent.create({
      data: { accountId: account.id, method: method.slice(0, 60), externalId: isId(externalId) ? externalId : null, result, payload: params as Prisma.InputJsonValue },
    }).catch(onError);
  }
  return { ...reply, id };
}
