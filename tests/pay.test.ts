import { createHash, randomUUID } from 'node:crypto';
import readXlsx from 'read-excel-file/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { base32Decode, commissionOf, createBook, encrypt, issueInvoices, loadAccess, monthStart, orderTimers, paymentTimers, reconcile, setShopCommission, somToTiyin, tiyinToSom, totpAt, totpStep, updateSettings } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
let boss: string;
type Shop = Awaited<ReturnType<World['shop']>>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KASSA = '5e730e8e0b852a417aa49ceb';
const LIVE = 'L'.repeat(36);
const TEST = 'T'.repeat(36);
const SECRET = 'click-maxfiy-kalit';
const PRICE = 4_500_000;
const later = (ms: number) => new Date(Date.now() + ms);
const superadmin = async () => loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
const sentTo = (id: number, text: string) => w.sent.some((s) => s.payload['chat_id'] === id && String(s.payload['text']).includes(text));
const orderOf = (id: string) => w.db.order.findUniqueOrThrow({ where: { id } });
const stock = async (id: string) => (await w.db.offer.findUniqueOrThrow({ where: { id } })).quantity;

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  boss = await w.login(SUPERADMIN);
  await updateSettings(w.db, await superadmin(), { tradeOpen: true, payClick: true, payPayme: true, legalName: 'Sinov MChJ', legalTaxId: '301234567', legalBank: 'H/r 20208000, Sinov bank, MFO 00000' });
});
afterEach(() => w.close());

async function buyer(id: number) {
  const person = w.person(id);
  await person.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(id) }, data: { language: 'uz' } });
  await person.write('/start buyer');
  return { person, token: await w.login(id) };
}
async function sell(shop: Shop, quantity = 5) {
  const title = 'O‘tkan kunlar';
  const book = (await w.db.book.findFirst({ where: { title } }))
    ?? (await w.db.$transaction((tx) => createBook(tx, { title, authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null)));
  return (await w.request(shop.token, 'POST', '/api/shop/offers', { bookId: book.id, price: PRICE, quantity })).body.offerId as string;
}
/** Do'kon kalitlarini ilovadan kiritadi, sinovdan o'tadi va xaridorlarga ochadi. */
async function connect(shop: Shop, provider: 'PAYME' | 'CLICK') {
  const body = provider === 'PAYME' ? { provider, merchantId: KASSA, secret: LIVE, testSecret: TEST } : { provider, merchantId: '11111', serviceId: '22222', secret: SECRET };
  const saved = await w.request(shop.token, 'PUT', '/api/trade/money/account', body);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect((await w.request(shop.token, 'POST', '/api/trade/money/switch', { provider, enabled: true })).body.error).toBe('err.payNotChecked');
  const account = await w.db.payAccount.findFirstOrThrow({ where: { shopId: shop.id, provider } });
  if (provider === 'PAYME') await payme(account.id, 'CheckPerformTransaction', { amount: 100_000, account: { order_id: `TEST-${account.number}` } }, TEST);
  else await click(account.id, 'prepare', { merchant_trans_id: `TEST-${account.number}`, amount: '1000', click_trans_id: '1' });
  expect((await w.request(shop.token, 'POST', '/api/trade/money/switch', { provider, enabled: true })).status).toBe(200);
  return account;
}
async function checkout(token: string, shop: Shop, offerId: string, payment = 'ONLINE') {
  await w.request(token, 'PUT', '/api/cart', { offerId, quantity: 1 });
  return w.request(token, 'POST', '/api/checkout', {
    requestId: randomUUID(), name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: null, district: '', line: '', shops: [{ shopId: shop.id, method: 'PICKUP', payment }], expectedTotal: PRICE, consent: true,
  });
}
const move = (shop: Shop, id: string, to: string, extra = {}) => w.request(shop.token, 'POST', `/api/trade/orders/${id}/move`, { to, ...extra });
/** Do'kon qabul qilgan, to'lovni kutayotgan buyurtma. */
async function waiting(shop: Shop, token: string, offerId: string) {
  const { status, body } = await checkout(token, shop, offerId);
  expect(status, JSON.stringify(body)).toBe(200);
  const id = body.orderIds[0] as string;
  expect((await move(shop, id, 'ASSEMBLING')).status).toBe(200);
  return orderOf(id);
}
async function hand(shop: Shop, id: string) {
  await move(shop, id, 'READY');
  expect((await move(shop, id, 'DELIVERED', { code: (await orderOf(id)).pickupCode })).status).toBe(200);
}

async function payme(accountId: string, method: string, params: object, key = LIVE) {
  const res = await w.app.inject({
    method: 'POST', url: `/pay/payme/${accountId}`, payload: JSON.stringify({ method, params, id: 7 }), headers: { 'content-type': 'text/json; charset=UTF-8', authorization: `Basic ${Buffer.from(`Paycom:${key}`).toString('base64')}` },
  });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.id).toBe(7);
  return body;
}
async function click(accountId: string, step: 'prepare' | 'complete', over: Record<string, string>, secret = SECRET) {
  const f: Record<string, string> = {
    click_trans_id: '900', service_id: '22222', click_paydoc_id: '555', merchant_trans_id: '1001', amount: '45000', action: step === 'prepare' ? '0' : '1', error: '0', error_note: 'Success', sign_time: '2026-12-17 10:00:00', ...over,
  };
  f['sign_string'] ??= createHash('md5').update(`${f['click_trans_id']}${f['service_id']}${secret}${f['merchant_trans_id']}${step === 'complete' ? f['merchant_prepare_id'] : ''}${f['amount']}${f['action']}${f['sign_time']}`).digest('hex');
  const res = await w.app.inject({ method: 'POST', url: `/pay/click/${accountId}/${step}`, payload: new URLSearchParams(f).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  expect(res.statusCode).toBe(200);
  return res.json();
}
async function ready(provider: 'PAYME' | 'CLICK') {
  const shop = await w.shop(1, 'Ziyo');
  const offerId = await sell(shop);
  const account = await connect(shop, provider);
  const b = await buyer(2);
  const order = await waiting(shop, b.token, offerId);
  return { shop, offerId, account, b, order, id: order.id };
}

describe('Payme', () => {
  it("to'liq yo'l: tekshirish, yaratish, o'tkazish; har takror so'rov bir xil javob oladi va pul bir marta hisoblanadi", async () => {
    const { shop, account, b, order, id } = await ready('PAYME');
    expect(order).toMatchObject({ status: 'AWAITING_PAYMENT', payment: 'ONLINE', paidAt: null });
    const [link] = (await w.request(b.token, 'GET', `/api/orders/${id}/pay`)).body;
    expect(Buffer.from(link.url.replace('https://checkout.paycom.uz/', ''), 'base64').toString()).toBe(`m=${KASSA};ac.order_id=${order.code};a=${PRICE};l=uz;c=https://t.me/test_bot?start=order_${id}`);

    const target = { amount: PRICE, account: { order_id: order.code } };
    expect((await payme(account.id, 'CheckPerformTransaction', target)).result).toEqual({ allow: true });
    const create = { id: 'a'.repeat(24), time: Date.now(), ...target };
    const created = await payme(account.id, 'CreateTransaction', create);
    expect(created.result.state).toBe(1);
    expect(await payme(account.id, 'CreateTransaction', create)).toEqual(created);
    // Shu buyurtmaga ikkinchi tranzaksiya ochilmaydi.
    expect((await payme(account.id, 'CreateTransaction', { ...create, id: 'b'.repeat(24) })).error.code).toBe(-31008);
    // Pul yechilayotganda xaridor ham buyurtmani bekor qila olmaydi.
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/cancel`, {})).body.error).toBe('err.payInProgress');

    const performed = await payme(account.id, 'PerformTransaction', { id: create.id });
    expect(performed.result).toMatchObject({ state: 2, transaction: created.result.transaction });
    expect(await payme(account.id, 'PerformTransaction', { id: create.id })).toEqual(performed);
    expect((await payme(account.id, 'CheckTransaction', { id: create.id })).result).toEqual({
      create_time: created.result.create_time, perform_time: performed.result.perform_time, cancel_time: 0, transaction: created.result.transaction, state: 2, reason: null,
    });
    expect(await orderOf(id)).toMatchObject({ status: 'ASSEMBLING', payBy: null });
    expect(await w.db.payment.count({ where: { orderId: id, state: 'PAID' } })).toBe(1);
    await w.deliver();
    expect(w.sent.filter((s) => s.payload['chat_id'] === 1 && String(s.payload['text']).includes('orqali to‘landi'))).toHaveLength(1);
    expect((await payme(account.id, 'CheckPerformTransaction', target)).error).toMatchObject({ code: -31051, data: 'order_id' });
    const statement = (await payme(account.id, 'GetStatement', { from: create.time, to: create.time })).result.transactions;
    expect(statement).toMatchObject([{ id: create.id, time: create.time, amount: PRICE, account: { order_id: order.code }, state: 2 }]);
    expect((await w.request(b.token, 'GET', `/api/orders/${id}/pay`)).body).toEqual([]);

    // Soliq chekini Payme yuboradi, do'kon qo'lda biriktirmaydi.
    const fiscal = { receipt_id: 1, status_code: 0, message: 'ok', terminal_id: 'EP1', fiscal_sign: '1', qr_code_url: 'https://ofd.soliq.uz/check?t=EP1&r=1', date: '20261217100000' };
    expect((await payme(account.id, 'SetFiscalData', { id: create.id, type: 'PERFORM', fiscal_data: fiscal })).result).toEqual({ success: true });
    expect((await orderOf(id)).receiptUrl).toBe(fiscal.qr_code_url);
    expect((await w.request(shop.token, 'GET', `/api/trade/orders/${id}`)).body).toMatchObject({ payment: 'ONLINE', provider: 'PAYME' });
  });

  it("noto'g'ri kalit, summa, buyurtma, metod va buzilgan so'rov hujjatdagi xato kodini oladi", async () => {
    const { account, order, id } = await ready('PAYME');
    const target = { amount: PRICE, account: { order_id: order.code } };
    const code = async (...args: Parameters<typeof payme>) => (await payme(...args)).error.code;
    expect(await code(account.id, 'CheckPerformTransaction', target, 'X'.repeat(36))).toBe(-32504);
    expect(await code(randomUUID(), 'CheckPerformTransaction', target)).toBe(-32504);
    // So'mda yuborilgan summa ham, bir tiyinlik farq ham o'tmaydi.
    for (const amount of [PRICE / 100, PRICE * 100, PRICE + 1, PRICE - 1, 0, -PRICE, PRICE + 0.5, String(PRICE), null]) {
      expect(await code(account.id, 'CheckPerformTransaction', { ...target, amount })).toBe(-31001);
      expect(await code(account.id, 'CreateTransaction', { id: 'a'.repeat(24), time: Date.now(), ...target, amount })).toBe(-31001);
    }
    const missing = await payme(account.id, 'CheckPerformTransaction', { amount: PRICE, account: { order_id: '999999' } });
    expect(missing.error).toMatchObject({ code: -31050, data: 'order_id' });
    expect(Object.keys(missing.error.message).sort()).toEqual(['en', 'ru', 'uz']);
    expect(await code(account.id, 'PerformTransaction', { id: 'yoq' })).toBe(-31003);
    expect((await payme(account.id, 'DeleteEverything', {})).error).toMatchObject({ code: -32601, data: 'DeleteEverything' });
    expect(await code(account.id, 'CreateTransaction', { ...target, time: Date.now() })).toBe(-32600);
    const raw = (method: 'GET' | 'POST', payload?: string) => w.app.inject({ method, url: `/pay/payme/${account.id}`, ...(payload ? { payload, headers: { 'content-type': 'text/json' } } : {}) });
    expect((await raw('GET')).json().error.code).toBe(-32300);
    expect((await raw('POST', '{buzuq')).json().error.code).toBe(-32700);
    expect(await w.db.payment.count()).toBe(0);
    expect(await orderOf(id)).toMatchObject({ status: 'AWAITING_PAYMENT', paidAt: null });
    // Jurnalda har tasdiqlangan so'rov bor, uni o'zgartirib bo'lmaydi.
    expect(await w.db.paymentEvent.count({ where: { result: -31001 } })).toBe(18);
    await expect(w.db.paymentEvent.deleteMany()).rejects.toThrow();
  });

  it("sinov kaliti haqiqiy buyurtmani to'langan qila olmaydi, ishchi kalit sinov buyurtmasini ochmaydi", async () => {
    const { account, order } = await ready('PAYME');
    const real = { amount: PRICE, account: { order_id: order.code } };
    expect((await payme(account.id, 'CheckPerformTransaction', real, TEST)).error.code).toBe(-31050);
    const test = { amount: 100_000, account: { order_id: `TEST-${account.number}` } };
    expect((await payme(account.id, 'CheckPerformTransaction', test)).error.code).toBe(-31050);
    const tx = { id: 'c'.repeat(24), time: Date.now(), ...test };
    expect((await payme(account.id, 'CreateTransaction', tx, TEST)).result.state).toBe(1);
    expect((await payme(account.id, 'PerformTransaction', { id: tx.id }, TEST)).result.state).toBe(2);
    expect((await payme(account.id, 'CancelTransaction', { id: tx.id, reason: 5 }, TEST)).result.state).toBe(-2);
    // Sinov kaliti haqiqiy tranzaksiyaga ham tega olmaydi.
    await payme(account.id, 'CreateTransaction', { id: 'd'.repeat(24), time: Date.now(), ...real });
    expect((await payme(account.id, 'PerformTransaction', { id: 'd'.repeat(24) }, TEST)).error.code).toBe(-31003);
  });

  it("bir vaqtda kelgan 6 ta so'rovdan bitta to'lov chiqadi; 12 soatdan o'tgani bekor bo'ladi", async () => {
    const { account, order, id } = await ready('PAYME');
    const target = { amount: PRICE, account: { order_id: order.code } };
    const many = await Promise.all(Array.from({ length: 6 }, (_, i) => payme(account.id, 'CreateTransaction', { id: String(i).repeat(24), time: Date.now(), ...target })));
    expect(many.filter((r) => r.result)).toHaveLength(1);
    const first = (await w.db.payment.findFirstOrThrow({ where: { state: 'CREATED' } }));
    const performs = await Promise.all(Array.from({ length: 5 }, () => payme(account.id, 'PerformTransaction', { id: first.externalId })));
    expect(new Set(performs.map((r) => JSON.stringify(r.result))).size).toBe(1);
    expect(await w.db.orderHistory.count({ where: { orderId: id, status: 'ASSEMBLING' } })).toBe(1);

    const b = await buyer(3);
    const shop = { id: order.shopId, token: await w.login(1) } as Shop;
    const second = await waiting(shop, b.token, (await w.db.offer.findFirstOrThrow()).id);
    const old = { id: 'e'.repeat(24), time: Date.now() - 12 * HOUR - 1000, amount: PRICE, account: { order_id: second.code } };
    expect((await payme(account.id, 'CreateTransaction', old)).error.code).toBe(-31008);
    const almost = { ...old, id: 'f'.repeat(24), time: Date.now() - 12 * HOUR + 60_000 };
    expect((await payme(account.id, 'CreateTransaction', almost)).result.state).toBe(1);
    await w.db.payment.updateMany({ where: { externalId: almost.id }, data: { externalTime: new Date(old.time) } });
    expect((await payme(account.id, 'PerformTransaction', { id: almost.id })).error.code).toBe(-31008);
    expect((await payme(account.id, 'CheckTransaction', { id: almost.id })).result).toMatchObject({ state: -1, reason: 4, perform_time: 0 });
  });

  it("qaytarish: yig'ilayotgan buyurtma bekor bo'ladi va kitob qoldiqqa qaytadi, yo'ldagisi uchun -31007", async () => {
    const { shop, account, b, order, id, offerId } = await ready('PAYME');
    const pay = async (code: string, tx: string) => {
      await payme(account.id, 'CreateTransaction', { id: tx, time: Date.now(), amount: PRICE, account: { order_id: code } });
      expect((await payme(account.id, 'PerformTransaction', { id: tx })).result.state).toBe(2);
    };
    await pay(order.code, 'a'.repeat(24));
    expect(await stock(offerId)).toBe(4);
    const cancelled = await payme(account.id, 'CancelTransaction', { id: 'a'.repeat(24), reason: 5 });
    expect(cancelled.result.state).toBe(-2);
    expect(await payme(account.id, 'CancelTransaction', { id: 'a'.repeat(24), reason: 5 })).toEqual(cancelled);
    expect(await stock(offerId)).toBe(5);
    expect((await orderOf(id)).status).toBe('CANCELLED');
    expect(await w.db.refund.findMany()).toMatchObject([{ status: 'DONE' }]);

    const second = await waiting(shop, b.token, offerId);
    await pay(second.code, 'b'.repeat(24));
    await hand(shop, second.id);
    expect((await payme(account.id, 'CancelTransaction', { id: 'b'.repeat(24), reason: 5 })).error.code).toBe(-31007);
  });
});

describe('Click', () => {
  it("to'liq yo'l: Prepare, Complete; takror so'rov -4 oladi va pul bir marta hisoblanadi", async () => {
    const { account, b, order, id } = await ready('CLICK');
    const [link] = (await w.request(b.token, 'GET', `/api/orders/${id}/pay`)).body;
    expect(Object.fromEntries(new URL(link.url).searchParams)).toMatchObject({ service_id: '22222', merchant_id: '11111', amount: '45000.00', transaction_param: order.code });
    const f = { merchant_trans_id: order.code, amount: '45000.00' };
    const prepared = await click(account.id, 'prepare', f);
    expect(prepared).toMatchObject({ error: 0, click_trans_id: '900', merchant_trans_id: order.code });
    expect((await click(account.id, 'prepare', f)).merchant_prepare_id).toBe(prepared.merchant_prepare_id);
    const confirm = { ...f, merchant_prepare_id: String(prepared.merchant_prepare_id) };
    const all = await Promise.all([1, 2, 3].map(() => click(account.id, 'complete', confirm)));
    expect(all.map((r) => r.error).sort()).toEqual([-4, -4, 0]);
    expect(await orderOf(id)).toMatchObject({ status: 'ASSEMBLING' });
    expect((await click(account.id, 'prepare', { ...f, click_trans_id: '901' })).error).toBe(-4);
    expect(await w.db.payment.count({ where: { orderId: id, state: 'PAID' } })).toBe(1);
  });

  it("noto'g'ri imzo, summa, buyurtma va amal rad etiladi", async () => {
    const { account, order, id } = await ready('CLICK');
    const f = { merchant_trans_id: order.code };
    expect((await click(account.id, 'prepare', f, 'begona')).error).toBe(-1);
    expect((await click(account.id, 'prepare', { ...f, sign_string: '0'.repeat(32) })).error).toBe(-1);
    expect((await click(account.id, 'prepare', { ...f, service_id: '33333' })).error).toBe(-1);
    expect((await click(randomUUID(), 'prepare', f)).error).toBe(-1);
    // Tiyindagi summa (4 500 000) so'm deb qabul qilinmaydi.
    for (const amount of ['4500000', '450', '45000.01', '44999.99', '45 000', '4.5e4', '-45000', '45000.005']) expect((await click(account.id, 'prepare', { ...f, amount })).error).toBe(-2);
    expect((await click(account.id, 'prepare', { merchant_trans_id: '999999' })).error).toBe(-5);
    expect((await click(account.id, 'prepare', { ...f, action: '1' })).error).toBe(-3);
    expect((await click(account.id, 'prepare', { ...f, click_paydoc_id: '' })).error).toBe(-8);
    expect((await click(account.id, 'complete', { ...f, merchant_prepare_id: '77' })).error).toBe(-6);

    const { merchant_prepare_id: number } = await click(account.id, 'prepare', f);
    const confirm = { ...f, merchant_prepare_id: String(number) };
    expect((await click(account.id, 'complete', { ...confirm, amount: '1000' })).error).toBe(-2);
    expect((await click(account.id, 'complete', { ...confirm, sign_string: 'x' })).error).toBe(-1);
    expect((await click(account.id, 'complete', { ...confirm, error: '-5017' })).error).toBe(-9);
    expect((await click(account.id, 'complete', confirm)).error).toBe(-9);
    expect(await orderOf(id)).toMatchObject({ status: 'AWAITING_PAYMENT', paidAt: null });
  });

  it("kech kelgan pul yo'qolmaydi: bekor bo'lgan buyurtma uchun qaytarish majburiyati yoziladi", async () => {
    const { shop, account, b, order, id, offerId } = await ready('CLICK');
    const f = { merchant_trans_id: order.code };
    const { merchant_prepare_id } = await click(account.id, 'prepare', f);
    await w.db.payment.updateMany({ data: { createdAt: later(-16 * 60_000) } });
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/cancel`, {})).status).toBe(200);
    expect((await click(account.id, 'complete', { ...f, merchant_prepare_id: String(merchant_prepare_id) })).error).toBe(0);
    expect((await orderOf(id)).status).toBe('CANCELLED');
    expect(await stock(offerId)).toBe(5);
    expect(await w.db.refund.findMany()).toMatchObject([{ status: 'REQUIRED', amount: BigInt(PRICE) }]);
    await w.deliver();
    expect(sentTo(1, 'Xaridorga <b>45 000 so‘m</b> qaytaring')).toBe(true);
    // Pul qaytmaguncha xaridor akkauntini o'chira olmaydi, begona do'kon esa belgilay olmaydi.
    expect((await w.request(b.token, 'POST', '/api/me/delete')).body.error).toBe('err.deleteRefund');
    const stranger = await w.shop(5, 'Begona');
    expect((await w.request(stranger.token, 'POST', `/api/trade/orders/${id}/refunded`)).status).toBe(404);
    await shop.owner.press('o:mon');
    expect(shop.owner.screen).toContain('Qaytarilishi kerak bo‘lgan to‘lovlar: 1');
    await shop.owner.tap(order.code);
    await shop.owner.tap('Pulni qaytardim');
    await shop.owner.tap('Ha, qaytardim');
    expect(await w.db.refund.findMany()).toMatchObject([{ status: 'DONE' }]);
    await w.deliver();
    expect(sentTo(2, 'orqali qaytarildi')).toBe(true);
    expect((await w.request(b.token, 'POST', '/api/me/delete')).status).toBe(200);
  });
});

describe("to'lov qoidalari", () => {
  it("so'm va tiyin aralashmaydi", () => {
    expect(['45000', '45000.00', '45000.5', '0.01', '45000.000'].map(somToTiyin)).toEqual([4_500_000n, 4_500_000n, 4_500_050n, 1n, 4_500_000n]);
    expect(['', '45 000', '4e4', '-1', '1.005', '1,5', 'NaN', '0x10'].map(somToTiyin)).toEqual(Array(8).fill(null));
    expect([4_500_000n, 1n, 4_500_050n].map(tiyinToSom)).toEqual(['45000.00', '0.01', '45000.50']);
    for (const n of [1n, 99n, 100n, 123_456_789_012n]) expect(somToTiyin(tiyinToSom(n))).toBe(n);
    expect(commissionOf(4_500_000n, 500)).toBe(225_000n);
    expect(commissionOf(199n, 500)).toBe(9n);
  });

  it("to'lanmagan buyurtma eslatmadan keyin o'zi bekor bo'ladi; boshlangan to'lov uni ushlab turadi", async () => {
    const { account, order, id, offerId } = await ready('PAYME');
    await paymentTimers(w.db, later(13 * HOUR));
    await w.deliver();
    expect(sentTo(2, 'to‘lovni kutmoqda')).toBe(true);
    expect((await orderOf(id)).status).toBe('AWAITING_PAYMENT');
    const tx = { id: 'a'.repeat(24), time: Date.now(), amount: PRICE, account: { order_id: order.code } };
    await payme(account.id, 'CreateTransaction', tx);
    await w.db.order.update({ where: { id }, data: { payBy: later(-1000) } });
    await paymentTimers(w.db);
    expect((await orderOf(id)).status).toBe('AWAITING_PAYMENT');
    await payme(account.id, 'CancelTransaction', { id: tx.id, reason: 3 });
    await paymentTimers(w.db);
    expect((await orderOf(id)).status).toBe('CANCELLED');
    expect(await stock(offerId)).toBe(5);
    expect((await payme(account.id, 'CreateTransaction', { ...tx, id: 'b'.repeat(24) })).error.code).toBe(-31051);
  });

  it("ishonchli do'konga javobini kutmasdan to'lanadi; u rad etsa, pul qaytariladi", async () => {
    const shop = await w.shop(1);
    const offerId = await sell(shop);
    const account = await connect(shop, 'PAYME');
    const b = await buyer(2);
    const id = (await checkout(b.token, shop, offerId)).body.orderIds[0];
    const order = await orderOf(id);
    expect((await w.request(b.token, 'GET', `/api/orders/${id}/pay`)).body).toEqual([]);
    const target = { amount: PRICE, account: { order_id: order.code } };
    expect((await payme(account.id, 'CheckPerformTransaction', target)).error.code).toBe(-31051);

    // 50 ta yakunlangan buyurtma: 48 tasi qabul qilingan (96%).
    const { id: _, code: __, groupId, number: ___, ...copy } = order as any;
    for (let i = 0; i < 50; i++) {
      const past = await w.db.order.create({ data: { ...copy, groupId, code: `P${i}`, status: i < 2 ? 'REJECTED' : 'COMPLETED', payment: 'CASH', createdAt: later(-DAY) } });
      if (i >= 2) await w.db.orderHistory.create({ data: { orderId: past.id, status: 'ACCEPTED', side: 'shop' } });
    }
    expect((await w.request(b.token, 'GET', `/api/orders/${id}/pay`)).body).toHaveLength(1);
    await payme(account.id, 'CreateTransaction', { id: 'a'.repeat(24), time: Date.now(), ...target });
    expect((await w.request(shop.token, 'POST', `/api/trade/orders/${id}/reject`, { reason: 'OTHER', note: 'Yopiqmiz bugun', missing: [] })).body.error).toBe('err.payInProgress');
    await payme(account.id, 'PerformTransaction', { id: 'a'.repeat(24) });
    expect(await orderOf(id)).toMatchObject({ status: 'NEW', paidAt: expect.any(Date) });
    expect((await w.request(shop.token, 'POST', `/api/trade/orders/${id}/reject`, { reason: 'OTHER', note: 'Yopiqmiz bugun', missing: [] })).status).toBe(200);
    expect(await w.db.refund.findMany()).toMatchObject([{ status: 'REQUIRED' }]);
    // Payme qaytarishini do'kon o'zi belgilamaydi: uni faqat Payme tasdiqlaydi.
    expect((await w.request(shop.token, 'POST', `/api/trade/orders/${id}/refunded`)).body.error).toBe('err.refundPayme');
    expect((await payme(account.id, 'CancelTransaction', { id: 'a'.repeat(24), reason: 5 })).result.state).toBe(-2);
    expect(await w.db.refund.findMany()).toMatchObject([{ status: 'DONE' }]);
  });

  it("3 marta olmagan xaridor faqat onlayn to'laydi; hisobi yo'q do'konda onlayn taklif qilinmaydi", async () => {
    const shop = await w.shop(1);
    const offerId = await sell(shop);
    const b = await buyer(2);
    expect((await checkout(b.token, shop, offerId)).body.error).toBe('err.noOnline');
    const id = (await checkout(b.token, shop, offerId, 'CASH')).body.orderIds[0];
    const { id: _, code: __, ...copy } = (await orderOf(id)) as any;
    for (let i = 0; i < 3; i++) await w.db.order.create({ data: { ...copy, code: `N${i}`, status: 'NOT_TAKEN' } });
    await connect(shop, 'CLICK');
    await w.request(b.token, 'PUT', '/api/cart', { offerId, quantity: 1 });
    expect((await w.request(b.token, 'GET', '/api/cart')).body).toMatchObject({ cashBlocked: true, shops: [{ online: true }] });
    expect((await checkout(b.token, shop, offerId, 'CASH')).body.error).toBe('err.cashBlocked');
    expect((await checkout(b.token, shop, offerId)).status).toBe(200);
  });

  it("kalitlar shifrlangan, qaytarilmaydi, jurnalga tushmaydi; almashsa hisob yopiladi; begonaga 404", async () => {
    const { shop } = await ready('PAYME');
    const row = await w.db.payAccount.findFirstOrThrow();
    const { body } = await w.request(shop.token, 'GET', '/api/trade/money');
    const everything = JSON.stringify([row, body, await w.db.auditLog.findMany(), await w.db.outboxMessage.findMany(), await w.db.paymentEvent.findMany()], (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(everything).not.toContain(LIVE);
    expect(everything).not.toContain(TEST);
    expect(body.accounts).toMatchObject([{ provider: 'PAYME', merchantId: KASSA, enabled: true, urls: [`https://kitob.test/pay/payme/${row.id}`] }]);
    // Yakunlanmagan to'lov paytida kalit almashtirilmaydi, keyin esa hisob qayta tekshiriladi.
    expect((await w.request(shop.token, 'PUT', '/api/trade/money/account', { provider: 'PAYME', merchantId: KASSA, secret: 'N'.repeat(36) })).status).toBe(200);
    expect(await w.db.payAccount.findFirstOrThrow()).toMatchObject({ enabled: false, checkedAt: null });
    const b = await buyer(9);
    expect((await w.request(b.token, 'GET', '/api/trade/money')).status).toBe(404);
    expect((await w.request(b.token, 'PUT', '/api/trade/money/account', { provider: 'CLICK', merchantId: '1', serviceId: '1', secret: 'abcdefg' })).status).toBe(404);
  });
});

describe('komissiya va hisob', () => {
  async function completed(shop: Shop, token: string, offerId: string) {
    const id = (await checkout(token, shop, offerId, 'CASH')).body.orderIds[0] as string;
    await move(shop, id, 'ASSEMBLING');
    await hand(shop, id);
    await w.db.order.update({ where: { id }, data: { receiptUrl: 'https://ofd.soliq.uz/check?t=1' } });
    await orderTimers(w.db, later(3 * DAY + HOUR));
    expect((await orderOf(id)).status).toBe('COMPLETED');
    return id;
  }

  it("bepul muddat, komissiya, qaytarish, oylik hisob, PDF, Excel va to'langan belgisi", async () => {
    const shop = await w.shop(1, '=Ziyo & "Co"');
    const offerId = await sell(shop);
    const b = await buyer(2);
    await completed(shop, b.token, offerId);
    expect(await w.db.commissionEntry.count()).toBe(0);
    await w.db.shop.update({ where: { id: shop.id }, data: { approvedAt: later(-100 * DAY) } });
    await completed(shop, b.token, offerId);
    const returned = await completed(shop, b.token, offerId);
    expect((await w.db.commissionEntry.findMany()).map((e) => e.amount)).toEqual([225_000n, 225_000n]);

    // Yakunlangandan keyin qaytarilgan buyurtmaning komissiyasi ham qaytadi, ikki marta emas.
    const open = await w.request(b.token, 'POST', `/api/orders/${returned}/dispute`, { reason: 'MISSING', note: 'Ikkinchi jild yo‘q', imageIds: [] });
    expect(open.status, JSON.stringify(open.body)).toBe(200);
    const decide = () => w.request(boss, 'POST', `/api/admin/orders/${returned}/decide`, { refund: true, text: 'Pul qaytarilsin' });
    expect((await decide()).status).toBe(200);
    expect((await decide()).status).toBe(409);
    const entries = await w.db.commissionEntry.findMany({ orderBy: { id: 'asc' } });
    expect(entries.map((e) => [e.kind, e.amount])).toEqual([['CHARGE', 225_000n], ['CHARGE', 225_000n], ['REVERSAL', -225_000n]]);
    await expect(w.db.commissionEntry.updateMany({ data: { amount: 1n } })).rejects.toThrow();

    // Oy tugamaguncha hisob yo'q. Keyingi oy boshida bitta hisob chiqadi, takror ishga tushsa ham bitta.
    expect(await issueInvoices(w.db)).toBe(0);
    const nextMonth = new Date(monthStart(new Date(), -1).getTime() + HOUR);
    expect(await issueInvoices(w.db, nextMonth)).toBe(1);
    expect(await issueInvoices(w.db, nextMonth)).toBe(0);
    const invoice = await w.db.invoice.findFirstOrThrow();
    expect(invoice.amount).toBe(225_000n);
    await w.deliver();
    expect(sentTo(1, '2 250 so‘m')).toBe(true);

    await shop.owner.press('o:mon');
    expect(shop.owner.screen).toContain('To‘lanmagan hisoblar: <b>2 250 so‘m</b>');
    await shop.owner.tap('2 250');
    expect(w.sent.at(-1)!.method === 'answerCallbackQuery' ? w.sent.at(-2)!.method : w.sent.at(-1)!.method).toBe('sendDocument');
    expect((await w.request(b.token, 'POST', `/api/invoices/${invoice.id}/pdf`)).status).toBe(404);
    expect((await w.request(boss, 'POST', `/api/invoices/${invoice.id}/pdf`)).status).toBe(200);
    expect((await w.request(boss, 'POST', '/api/admin/finance/excel')).status).toBe(200);
    const doc = w.sent.filter((s) => s.method === 'sendDocument').at(-1)!.payload['document'];
    const book = await readXlsx(Buffer.from(doc.fileData)) as any[];
    const rows = (book[0]?.data ? book : [{ data: book }]) as { data: unknown[][] }[];
    expect(rows[0]!.data[1]).toEqual(expect.arrayContaining(['=Ziyo & "Co"', 2250]));
    expect(rows[1]!.data.slice(1).map((r) => r[5])).toEqual([2250, 2250, -2250]);

    expect((await w.request(boss, 'GET', '/api/admin/finance')).body).toMatchObject({ debt: 225_000, openCount: 1, current: 0 });
    expect((await w.request(boss, 'POST', `/api/admin/invoices/${invoice.id}/paid`, { paid: true, note: '' })).body.error).toBe('err.payNote');
    const paid = { paid: true, note: 'To‘lov topshiriqnomasi 15, 03.01' };
    expect((await w.request(boss, 'POST', `/api/admin/invoices/${invoice.id}/paid`, paid)).status).toBe(200);
    expect((await w.request(boss, 'POST', `/api/admin/invoices/${invoice.id}/paid`, paid)).status).toBe(409);
    expect((await w.request(boss, 'GET', '/api/admin/invoices?filter=paid')).body.items).toMatchObject([{ paid: true, shop: '=Ziyo & "Co"', payNote: paid.note }]);
  });

  it("do'konga alohida foiz faqat yangi buyurtmaga ta'sir qiladi va ikki bosqichli kod so'raydi", async () => {
    const shop = await w.shop(1);
    const offerId = await sell(shop);
    const b = await buyer(2);
    const old = (await checkout(b.token, shop, offerId, 'CASH')).body.orderIds[0];
    const access = await superadmin();
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    const key = w.deps.config.ENCRYPTION_KEY;
    await w.db.totpSecret.create({ data: { userId: access.user.id, secretEnc: encrypt(secret, key), confirmedAt: new Date() } });
    await expect(setShopCommission(w.db, access, key, shop.id, 300, '000000')).rejects.toThrow();
    await setShopCommission(w.db, access, key, shop.id, 300, totpAt(base32Decode(secret), totpStep()));
    const next = (await checkout(b.token, shop, offerId, 'CASH')).body.orderIds[0];
    expect([(await orderOf(old)).commissionBps, (await orderOf(next)).commissionBps]).toEqual([0, 300]);
  });
});

describe('solishtiruv', () => {
  it("mos kun OK, farq bo'lsa moliyachiga xabar, Payme javob bermasa 'solishtirilmadi' va qayta urinish", async () => {
    const { account, order, id } = await ready('PAYME');
    await payme(account.id, 'CreateTransaction', { id: 'a'.repeat(24), time: Date.now(), amount: PRICE, account: { order_id: order.code } });
    await payme(account.id, 'PerformTransaction', { id: 'a'.repeat(24) });
    const tomorrow = new Date(Math.floor((Date.now() + 5 * HOUR) / DAY) * DAY + DAY + 2 * HOUR);
    const calls: any[] = [];
    const answer = (rows: object[], status = 200) => (async (url: string, init: any) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ result: rows }), { status });
    }) as unknown as typeof fetch;
    const row = (amount: number, code = order.code, state = 4) => ({ _id: 'x', create_time: Date.now(), state, amount, account: [{ name: 'order_id', value: code }] });
    const key = w.deps.config.ENCRYPTION_KEY;
    const last = () => w.db.reconciliation.findFirstOrThrow();

    await reconcile(w.db, key, new Date(tomorrow.getTime() - 3 * HOUR), answer([]));
    expect(calls).toHaveLength(0);
    await reconcile(w.db, key, tomorrow, answer([], 500));
    expect(await last()).toMatchObject({ status: 'FAILED', theirs: null });
    await reconcile(w.db, key, tomorrow, answer([row(PRICE), row(PRICE, '5555', 50)]));
    expect(await last()).toMatchObject({ status: 'OK', ours: BigInt(PRICE), theirs: BigInt(PRICE) });
    expect(calls.at(-1)).toMatchObject({ url: 'https://checkout.paycom.uz/api', headers: { 'X-Auth': `${KASSA}:${LIVE}` }, body: { method: 'receipts.get_all' } });
    const before = calls.length;
    await reconcile(w.db, key, tomorrow, answer([]));
    expect(calls).toHaveLength(before);

    await w.db.reconciliation.deleteMany();
    await reconcile(w.db, key, tomorrow, answer([row(PRICE / 100), row(700_000, '7777')]));
    expect(await last()).toMatchObject({ status: 'DIFF' });
    expect(((await last()).details as object[])).toHaveLength(3);
    await w.deliver();
    expect(sentTo(SUPERADMIN, '3 ta farq bor')).toBe(true);
    expect((await w.request(boss, 'GET', '/api/admin/finance')).body.reconciliations).toMatchObject([{ status: 'DIFF', shop: 'Ziyo' }]);
    expect((await w.request(boss, 'GET', '/api/admin/dashboard')).body.alerts.map((a: any) => a.key)).toContain('admin.alertDiff');
    expect((await orderOf(id)).status).toBe('ASSEMBLING');
  });
});
