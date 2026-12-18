import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBook, disputeTimers, loadAccess, orderTimers, removeUnusedImages, requestTimers, saveTariffs, stockDigest, updateSettings, workMinutes } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
let boss: string;
type Shop = Awaited<ReturnType<World['shop']>>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const later = (ms: number) => new Date(Date.now() + ms);
const place = { name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  boss = await w.login(SUPERADMIN);
  const access = await superadmin();
  await updateSettings(w.db, access, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567' });
  await saveTariffs(w.db, access, { method: 'BTS', regions: ['TAS', 'SA'], basePrice: 2_000_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });
});
afterEach(() => w.close());

const superadmin = async () => loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
const sentTo = (id: number, text: string) => w.sent.some((s) => s.payload['chat_id'] === id && String(s.payload['text']).includes(text));
const stock = async (offerId: string) => (await w.db.offer.findUniqueOrThrow({ where: { id: offerId } })).quantity;
const statusOf = async (id: string) => (await w.db.order.findUniqueOrThrow({ where: { id } })).status;

async function buyer(id: number) {
  const person = w.person(id);
  await person.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(id) }, data: { language: 'uz' } });
  await person.write('/start buyer');
  return { person, token: await w.login(id) };
}
async function sell(shop: Shop, title = 'O‘tkan kunlar', price = 45_000, quantity = 3) {
  const book = (await w.db.book.findFirst({ where: { title } }))
    ?? (await w.db.$transaction((tx) => createBook(tx, { title, authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null)));
  const { body } = await w.request(shop.token, 'POST', '/api/shop/offers', { bookId: book.id, price: price * 100, quantity });
  return { bookId: book.id, offerId: body.offerId as string };
}
const put = (token: string, offerId: string, quantity = 1) => w.request(token, 'PUT', '/api/cart', { offerId, quantity });

async function order(token: string, offerId: string, { quantity = 1, method = 'PICKUP', extra = {} }: { quantity?: number; method?: string; extra?: object } = {}) {
  const added = await put(token, offerId, quantity);
  if (added.status !== 200) return added;
  const cart = (await w.request(token, 'GET', '/api/cart?region=TAS')).body;
  const shop = cart.shops.find((s: any) => s.lines.some((l: any) => l.offerId === offerId));
  const fee = shop.options.find((o: any) => o.method === method).fee;
  return w.request(token, 'POST', '/api/checkout', { requestId: randomUUID(), ...place, shops: [{ shopId: shop.id, method }], expectedTotal: shop.itemsTotal + fee, consent: true, ...extra });
}
const ordered = async (...args: Parameters<typeof order>) => {
  const { status, body } = await order(...args);
  expect(status, JSON.stringify(body)).toBe(200);
  return body.orderIds[0] as string;
};
const shopPost = (shop: Shop, id: string, verb: string, body: object = {}) => w.request(shop.token, 'POST', `/api/trade/orders/${id}/${verb}`, body);
async function delivered(shop: Shop, token: string, offerId: string) {
  const id = await ordered(token, offerId);
  await shopPost(shop, id, 'move', { to: 'ASSEMBLING' });
  await shopPost(shop, id, 'move', { to: 'READY' });
  const { pickupCode } = await w.db.order.findUniqueOrThrow({ where: { id } });
  expect((await shopPost(shop, id, 'move', { to: 'DELIVERED', code: pickupCode })).status).toBe(200);
  return id;
}

describe("xaridordan 'Yakunlandi' gacha", () => {
  it('yetkazish: savat, buyurtma, chatda qabul, trek, olindi, chek, yakun, sharh', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId, bookId } = await sell(shop);
    const b = await buyer(2);

    await b.person.write('utkan kunlar');
    await b.person.tap('O‘tkan');
    await b.person.tap('45 000');
    await b.person.tap('Savatga');
    expect(b.person.toast).toBe('Savatga qo‘shildi');
    expect((await w.request(b.token, 'GET', '/api/cart/count')).body.count).toBe(1);
    const id = await ordered(b.token, offerId, { quantity: 2, method: 'BTS' });
    expect(await stock(offerId)).toBe(1);
    expect((await w.request(b.token, 'GET', '/api/cart')).body.shops).toEqual([]);

    await w.deliver();
    expect(sentTo(1, 'Yangi buyurtma № 1001')).toBe(true);
    // 90 000 kitob + 20 000 birinchi kg + 5 000 ikkinchi kg.
    expect(sentTo(1, '115 000')).toBe(true);
    // Qabul qilinguncha do'kon telefonni ham, uyni ham ko'rmaydi.
    const before = (await w.request(shop.token, 'GET', `/api/trade/orders/${id}`)).body;
    expect(before.recipient).toMatchObject({ phone: null, address: null });
    await shop.owner.press(`o:s:${id}`);
    expect(shop.owner.screen).not.toContain('901234567');

    await shop.owner.tap('Qabul');
    expect(shop.owner.screen).toContain('+998901234567');
    expect(await statusOf(id)).toBe('ASSEMBLING');
    await shop.owner.tap('Jo‘natildi');
    await shop.owner.write('BTS-778899');
    expect(shop.owner.screen).toContain('BTS-778899');
    await w.deliver();
    expect(sentTo(2, 'BTS-778899')).toBe(true);

    await b.person.press(`o:b:${id}`);
    await b.person.tap('Kitobni oldim');
    expect(await statusOf(id)).toBe('DELIVERED');

    // Cheksiz buyurtma yakunlanmaydi.
    await orderTimers(w.db, later(4 * DAY));
    expect(await statusOf(id)).toBe('DELIVERED');
    await w.deliver();
    expect(sentTo(1, 'fiskal chekni biriktiring')).toBe(true);
    await shop.owner.press(`o:rc:${id}`);
    await shop.owner.write('https://example.com/chek');
    expect(shop.owner.screen).toContain('soliq.uz');
    await shop.owner.write('https://ofd.soliq.uz/check?t=1&r=2');
    await orderTimers(w.db, later(2 * DAY));
    expect(await statusOf(id)).toBe('DELIVERED');
    await orderTimers(w.db, later(3 * DAY + HOUR));
    expect(await statusOf(id)).toBe('COMPLETED');

    const review = { bookId, rating: 5, text: 'Zo‘r holatda keldi' };
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/reviews`, review)).status).toBe(200);
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/reviews`, review)).body.error).toBe('err.reviewExists');
    const { body } = await w.request(b.token, 'GET', `/api/books/${bookId}`);
    expect(body).toMatchObject({ rating: 5, reviewCount: 1 });
    expect(body.offers[0].shopRating).toEqual({ rating: 5, count: 1 });
    expect((await w.db.orderHistory.findMany({ where: { orderId: id }, orderBy: { id: 'asc' } })).map((h) => h.status))
      .toEqual(['NEW', 'ACCEPTED', 'ASSEMBLING', 'SHIPPED', 'DELIVERED', 'COMPLETED']);
  });

  it("olib ketish: 4 xonali kod to'g'ri bo'lmasa, topshirilmaydi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId);
    await shopPost(shop, id, 'move', { to: 'ASSEMBLING' });
    expect((await shopPost(shop, id, 'move', { to: 'SHIPPED', track: '1' })).body.error).toBe('err.orderState');
    await shopPost(shop, id, 'move', { to: 'READY' });
    const { pickupCode } = (await w.request(b.token, 'GET', `/api/orders/${id}`)).body;
    expect((await w.request(shop.token, 'GET', `/api/trade/orders/${id}`)).body.pickupCode).toBeNull();
    await shop.owner.press(`o:mv:${id}:DELIVERED`);
    await shop.owner.write(pickupCode === '0000' ? '0001' : '0000');
    expect(shop.owner.screen).toContain('Kod mos kelmadi');
    await shop.owner.write(pickupCode);
    expect(await statusOf(id)).toBe('DELIVERED');
  });
});

describe('buyurtma berish', () => {
  it("oxirgi nusxani bir vaqtda so'ragan 8 kishidan faqat bittasi oladi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop, 'Yagona', 30_000, 1);
    const buyers = await Promise.all([2, 3, 4, 5, 6, 7, 8, 9].map(async (id) => (await buyer(id)).token));
    for (const token of buyers) await put(token, offerId);
    const results = await Promise.all(buyers.map((token) => w.request(token, 'POST', '/api/checkout', {
      requestId: randomUUID(), ...place, shops: [{ shopId: shop.id, method: 'PICKUP' }], expectedTotal: 3_000_000, consent: true,
    })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.body.error === 'err.notEnough')).toHaveLength(7);
    expect(await stock(offerId)).toBe(0);
  });

  it('bir so‘rov ikki marta kelsa, bitta buyurtma ochiladi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    await put(b.token, offerId);
    const body = { requestId: randomUUID(), ...place, shops: [{ shopId: shop.id, method: 'PICKUP' }], expectedTotal: 4_500_000, consent: true };
    const replies = await Promise.all([1, 2, 3].map(() => w.request(b.token, 'POST', '/api/checkout', body)));
    expect(new Set(replies.map((r) => r.body.number)).size).toBe(1);
    expect(await w.db.order.count()).toBe(1);
    expect(await stock(offerId)).toBe(2);
  });

  it("bir necha do'kon: har biriga alohida buyurtma, komissiya buyurtma ichida qotadi", async () => {
    const [one, two] = [await w.shop(1, 'Bir'), await w.shop(3, 'Ikki')];
    await w.db.shop.update({ where: { id: two.id }, data: { approvedAt: new Date(Date.now() - 100 * DAY) } });
    const a = await sell(one, 'Birinchi', 10_000);
    const c = await sell(two, 'Ikkinchi', 20_000);
    const b = await buyer(2);
    await put(b.token, a.offerId);
    await put(b.token, c.offerId);
    const shops = [{ shopId: one.id, method: 'PICKUP' }, { shopId: two.id, method: 'BTS' }];
    const base = { ...place, shops, consent: true };
    const wrong = await w.request(b.token, 'POST', '/api/checkout', { ...base, requestId: randomUUID(), expectedTotal: 3_000_000 });
    expect(wrong.body).toMatchObject({ error: 'err.priceChanged' });
    const { body } = await w.request(b.token, 'POST', '/api/checkout', { ...base, requestId: randomUUID(), expectedTotal: 5_000_000 });
    expect(body.orderIds).toHaveLength(2);
    const orders = await w.db.order.findMany({ orderBy: { code: 'asc' } });
    expect(orders.map((o) => [o.code.slice(-2), o.commissionBps, Number(o.total)])).toEqual([['-1', 0, 1_000_000], ['-2', 500, 4_000_000]]);
    // Boshqa do'kon qo'shnisining buyurtmasini ko'rmaydi.
    expect((await w.request(one.token, 'GET', '/api/trade/orders')).body.total).toBe(1);
  });

  it("qoldiqdan ko'p, o'z do'koni, yopiq savdo va manzilsiz yetkazish rad etiladi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    expect((await put(b.token, offerId, 4)).body.error).toBe('err.notEnough');
    expect((await put(shop.token, offerId)).body.error).toBe('err.ownShop');
    expect((await order(b.token, offerId, { method: 'BTS', extra: { line: '' } })).body.error).toBe('err.address2');
    expect((await order(b.token, offerId, { extra: { phone: '12' } })).body.error).toBe('err.phone');
    expect((await order(b.token, offerId, { extra: { consent: false } })).status).toBe(400);
    await updateSettings(w.db, await superadmin(), { tradeOpen: false });
    expect((await order(b.token, offerId)).body.error).toBe('err.tradeClosed');
    await b.person.press(`b:of:${offerId}`);
    expect(b.person.buttons.map((x) => x.text).join()).not.toContain('Savat');
    await expect(updateSettings(w.db, await superadmin(), { tradeOpen: true, legalName: '' })).rejects.toMatchObject({ key: 'err.tradeLegal' });
  });

  it('hammasi bitta do‘konda arzonroq bo‘lsa, shuni taklif qiladi', async () => {
    const [one, two, all] = [await w.shop(1, 'Bir'), await w.shop(3, 'Ikki'), await w.shop(4, 'Hammasi')];
    const a = await sell(one, 'Birinchi', 10_000);
    const c = await sell(two, 'Ikkinchi', 10_000);
    await sell(all, 'Birinchi', 12_000);
    await sell(all, 'Ikkinchi', 12_000);
    const b = await buyer(2);
    await put(b.token, a.offerId);
    await put(b.token, c.offerId);
    const { tip } = (await w.request(b.token, 'GET', '/api/cart?region=TAS')).body;
    expect(tip).toEqual({ shopId: all.id, shop: 'Hammasi', saving: 1_100_000 });
    await w.request(b.token, 'POST', '/api/cart/move', { shopId: all.id });
    expect((await w.request(b.token, 'GET', '/api/cart?region=TAS')).body.shops.map((s: any) => s.name)).toEqual(['Hammasi']);
  });
});

describe('bekor qilish va javobsiz buyurtma', () => {
  it("xaridor bekor qilsa, qoldiq qaytadi; jo'natilgandan keyin bekor bo'lmaydi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId, { quantity: 2 });
    await b.person.press(`o:b:${id}`);
    await b.person.tap('bekor qilish');
    await b.person.tap('Ha');
    expect(await statusOf(id)).toBe('CANCELLED');
    expect(await stock(offerId)).toBe(3);
    const sent = await ordered(b.token, offerId, { method: 'BTS' });
    await shopPost(shop, sent, 'move', { to: 'ASSEMBLING' });
    await shopPost(shop, sent, 'move', { to: 'SHIPPED', track: 'X1' });
    expect((await w.request(b.token, 'POST', `/api/orders/${sent}/cancel`, {})).body.error).toBe('err.orderState');
  });

  it("'Qolmagan' rad etsa, qoldiq 0 bo'ladi va boshqa do'kon taklif qilinadi", async () => {
    const [shop, other] = [await w.shop(1, 'Bir'), await w.shop(3, 'Ikki')];
    const { offerId } = await sell(shop);
    await sell(other, undefined, 50_000);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId);
    await shop.owner.press(`o:rej:${id}`);
    await shop.owner.tap('qolmagan');
    expect(await statusOf(id)).toBe('REJECTED');
    expect(await stock(offerId)).toBe(0);
    await w.deliver();
    const note = w.sent.findLast((s) => s.payload['chat_id'] === 2 && String(s.payload['text']).includes('boshqa do‘konda bor'))!;
    await b.person.press(JSON.stringify(note.payload['buttons']).match(/b:bk:[\w-]+/)![0]);
    expect(b.person.screen).toContain('O‘tkan kunlar');
  });

  it('30 va 60 daqiqada eslatma, 2 ish soatida bekor; tungi vaqt hisobga kirmaydi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId);
    const { createdAt } = await w.db.order.findUniqueOrThrow({ where: { id } });
    const at = (minutes: number) => new Date(createdAt.getTime() + minutes * 60_000 + 1000);
    await orderTimers(w.db, at(31));
    await orderTimers(w.db, at(40));
    await orderTimers(w.db, at(61));
    await w.deliver();
    expect(w.sent.filter((s) => s.payload['chat_id'] === 1 && String(s.payload['text']).includes('javob kutmoqda'))).toHaveLength(2);
    await orderTimers(w.db, at(119));
    expect(await statusOf(id)).toBe('NEW');
    await Promise.all([orderTimers(w.db, at(121)), orderTimers(w.db, at(121))]);
    expect(await statusOf(id)).toBe('CANCELLED');
    expect(await stock(offerId)).toBe(3);

    // Juma 18:30 dagi buyurtma: do'kon 9-19, dush-shan. 30 daqiqa juma, qolgani shanba ertalab.
    const hours = { workDays: [1, 2, 3, 4, 5, 6], opensAt: 540, closesAt: 1140 };
    const friday = new Date('2026-12-18T18:30:00+05:00');
    expect(workMinutes(hours, friday, new Date('2026-12-19T08:00:00+05:00'))).toBe(30);
    expect(workMinutes(hours, friday, new Date('2026-12-19T10:30:00+05:00'))).toBe(120);
    expect(workMinutes(hours, new Date('2026-12-19T19:00:00+05:00'), new Date('2026-12-21T09:15:00+05:00'))).toBe(15);
  });

  it('3 marta olinmagan buyurtmadan keyin naqd buyurtma yopiladi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    for (let i = 0; i < 3; i += 1) {
      const id = await ordered(b.token, offerId);
      for (const to of ['ASSEMBLING', 'READY', 'NOT_TAKEN']) expect((await shopPost(shop, id, 'move', { to })).status).toBe(200);
    }
    expect(await stock(offerId)).toBe(3);
    expect((await order(b.token, offerId)).body.error).toBe('err.cashBlocked');
  });
});

describe('qaytarish va nizo', () => {
  it("do'kon rozi bo'lsa, qaytariladi; rad etsa, superadmin sababi bilan hal qiladi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const first = await delivered(shop, b.token, offerId);
    const dispute = (id: string, body: object) => w.request(b.token, 'POST', `/api/orders/${id}/dispute`, body);
    expect((await dispute(first, { reason: 'DEFECT', note: 'Sahifalari yirtilgan' })).body.error).toBe('err.disputePhoto');
    const photo = (await w.upload(b.token, '/api/orders/images', await w.deps.download('rasm'))).body.id;
    expect((await dispute(first, { reason: 'DEFECT', note: 'Sahifalari yirtilgan', imageIds: [photo] })).status).toBe(200);
    expect((await shopPost(shop, first, 'dispute', { agree: true, text: 'Almashtirib beramiz' })).status).toBe(200);
    expect(await statusOf(first)).toBe('REFUNDED');

    const second = await delivered(shop, b.token, offerId);
    await dispute(second, { reason: 'WRONG', note: 'Boshqa kitob keldi', imageIds: [photo] });
    await shopPost(shop, second, 'dispute', { agree: false, text: 'To‘g‘ri kitob berilgan' });
    await w.deliver();
    expect(sentTo(SUPERADMIN, 'qaror kutmoqda')).toBe(true);
    expect((await w.request(boss, 'GET', '/api/admin/disputes')).body.total).toBe(1);
    expect((await w.request(boss, 'POST', `/api/admin/orders/${second}/decide`, { refund: true, text: 'yo‘q' })).body.error).toBe('err.reason');
    expect((await w.request(boss, 'POST', `/api/admin/orders/${second}/decide`, { refund: true, text: 'Rasmda boshqa kitob' })).status).toBe(200);
    expect(await statusOf(second)).toBe('REFUNDED');
    expect(await w.db.auditLog.count({ where: { action: 'dispute.decide', entityId: second } })).toBe(1);
  });

  it('2 ish kunida javob bo‘lmasa, superadminga o‘tadi; 10 kundan keyin ariza ochilmaydi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await delivered(shop, b.token, offerId);
    const photo = (await w.upload(b.token, '/api/orders/images', await w.deps.download('rasm'))).body.id;
    const body = { reason: 'DEFECT', note: 'Muqovasi yirtiq', imageIds: [photo] };
    await w.db.order.update({ where: { id }, data: { deliveredAt: later(-11 * DAY) } });
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/dispute`, body)).body.error).toBe('err.disputeClosed');
    await w.db.order.update({ where: { id }, data: { deliveredAt: later(-9 * DAY) } });
    expect((await w.request(b.token, 'POST', `/api/orders/${id}/dispute`, body)).status).toBe(200);
    await disputeTimers(w.db, later(DAY));
    expect((await w.db.dispute.findFirstOrThrow()).status).toBe('OPEN');
    await disputeTimers(w.db, later(2 * DAY + HOUR));
    expect((await w.db.dispute.findFirstOrThrow()).status).toBe('ESCALATED');
  });
});

describe('begona odam', () => {
  it("boshqa xaridor va do'kon buyurtmaga hech qanday yo'l bilan tega olmaydi", async () => {
    const [shop, stranger] = [await w.shop(1), await w.shop(3)];
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId);
    const spec = (await w.request(null, 'GET', '/api/openapi.json')).body.paths ?? w.app.swagger().paths;
    const image = (await w.upload(b.token, '/api/orders/images', await w.deps.download('rasm'))).body.id;
    const bodies: Record<string, object> = {
      move: { to: 'ASSEMBLING' }, reject: { reason: 'CLOSED' }, messages: { text: 'salom' }, receipt: { url: 'https://ofd.soliq.uz/1' }, dispute: { agree: true, text: 'roziman', reason: 'WRONG', note: 'boshqa kitob', imageIds: [image] },
      cancel: {}, reviews: { bookId: randomUUID(), rating: 5 }, decide: { refund: true, text: 'sababi bor' }, reply: { text: 'javob' },
    };
    let checked = 0;
    for (const [url, methods] of Object.entries(spec as Record<string, object>)) {
      if (!/^\/api\/(trade\/(orders|reviews)|orders|admin\/orders)/.test(url) || !url.includes('{id}')) continue;
      for (const method of Object.keys(methods)) {
        const verb = url.split('{id}')[1]!.slice(1);
        const path = url.replace('{id}', id);
        const res = verb === 'receipt-photo' ? await w.upload(stranger.token, path, await w.deps.download('rasm')) : await w.request(stranger.token, method.toUpperCase(), path, bodies[verb]);
        expect(res.status, `${method} ${url}`).toBe(404);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(18);
    for (const data of [`o:b:${id}`, `o:s:${id}`, `o:a:${id}`, `o:acc:${id}`, `o:cano:${id}`, `o:pdf:${id}`, `o:got:${id}`]) {
      await stranger.owner.press(data);
      expect(stranger.owner.screen).not.toContain('1001');
    }
    expect(await statusOf(id)).toBe('NEW');
    // Xaridor do'kon amalini o'zi bajara olmaydi.
    expect((await w.request(b.token, 'POST', `/api/trade/orders/${id}/move`, { to: 'ASSEMBLING' })).status).toBe(404);
  });
});

describe("qo'shimcha oqimlar", () => {
  it("yozishma bot orqali boradi va yorliq PDF bo'lib keladi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId, { method: 'BTS', extra: { gift: true, giftText: 'Tug‘ilgan kuning bilan' } });
    await b.person.press(`o:bm:${id}`);
    await b.person.write('Bugun <b>jo‘natasizmi</b>?');
    await w.deliver();
    expect(sentTo(1, 'Bugun &lt;b&gt;jo‘natasizmi')).toBe(true);
    await shop.owner.press(`o:sm:${id}`);
    await shop.owner.write('Ha, bugun');
    await w.deliver();
    expect(sentTo(2, 'Ha, bugun')).toBe(true);
    await shop.owner.press(`o:acc:${id}`);
    await shop.owner.tap('yorlig‘i');
    const doc = w.sent.findLast((s) => s.method === 'sendDocument')!;
    const { orderLabel, getOrder } = await import('@kb/core');
    const owner = await w.db.user.findUniqueOrThrow({ where: { telegramId: 1n } });
    const pdf = await orderLabel(w.deps.texts, 'cy', await getOrder(w.db, 'shop', owner.id, id), 'test_bot');
    expect(doc.payload['document'].filename).toBe('1001.pdf');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });

  it('tez sotuv qoldiqni bittaga kamaytiradi, 0 dan pastga tushmaydi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop, 'Shum bola', 20_000, 1);
    await shop.owner.press('o:qs');
    await shop.owner.write('shum bola');
    await shop.owner.tap('Shum bola');
    expect(shop.owner.toast).toContain('Qoldiq: 0');
    await shop.owner.press(`o:qso:${offerId}`);
    expect(await stock(offerId)).toBe(0);
    expect(await w.db.stockMovement.count({ where: { offerId, reason: 'QUICK_SALE' } })).toBe(1);
  });

  it("do'konga savol: javob xaridorga boradi, begona do'kon ko'rmaydi", async () => {
    const [shop, stranger] = [await w.shop(1, 'Ziyo'), await w.shop(3)];
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    await b.person.press(`b:of:${offerId}`);
    await b.person.tap('savol');
    await b.person.write('Muqovasi qattiqmi?');
    await w.deliver();
    expect(sentTo(1, 'Muqovasi qattiqmi?')).toBe(true);
    const { id } = await w.db.question.findFirstOrThrow();
    await stranger.owner.press(`o:ans:${id}`);
    expect(stranger.owner.screen).not.toContain('Muqovasi');
    await shop.owner.press(`o:ans:${id}`);
    await shop.owner.write('Ha, qattiq');
    await w.deliver();
    expect(sentTo(2, 'Ha, qattiq')).toBe(true);
    await shop.owner.press(`o:ans:${id}`);
    expect(shop.owner.toast).toContain('javob berilgan');
    expect((await w.request(shop.token, 'POST', `/api/offers/${offerId}/questions`, { text: 'salom' })).body.error).toBe('err.ownShop');
    for (let i = 0; i < 9; i += 1) await w.request(b.token, 'POST', `/api/offers/${offerId}/questions`, { text: 'yana savol' });
    expect((await w.request(b.token, 'POST', `/api/offers/${offerId}/questions`, { text: 'yana savol' })).body.error).toBe('err.questionLimit');
  });

  it('ertalabki xabar: kam qolgani va haftada bir tasdiqlash', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop, 'Shum bola', 20_000, 2);
    const monday = new Date('2026-12-21T09:30:00+05:00');
    await w.request(shop.token, 'POST', '/api/trade/sale', { offerId, quantity: 1 });
    await w.db.offer.update({ where: { id: offerId }, data: { confirmedAt: new Date(monday.getTime() - 15 * DAY) } });
    // Toshkent vaqti bilan eng yaqin 09:30–12:00 oralig'i (test qaysi soatda ishga tushmasin).
    const local = Date.now() + 5 * HOUR;
    const morning = Math.floor(local / DAY) * DAY + 9.5 * HOUR;
    const at = local >= morning + 2 * HOUR ? morning + DAY : Math.max(morning, local + 60_000);
    const soon = new Date(at - 5 * HOUR);
    await stockDigest(w.db, new Date('2026-12-21T07:00:00+05:00'));
    expect(await w.db.outboxMessage.count()).toBe(0);
    await stockDigest(w.db, monday);
    await stockDigest(w.db, new Date(monday.getTime() + HOUR));
    await w.deliver();
    expect(w.sent.filter((s) => String(s.payload['text']).includes('14 kundan beri yangilanmagan')).length).toBe(1);
    await w.db.heartbeat.deleteMany({ where: { name: { startsWith: 'stock-digest' } } });
    await stockDigest(w.db, soon);
    await w.deliver();
    expect(sentTo(1, 'Shum bola: 1')).toBe(true);
  });

  it("nizodagi dalil rasmi tozalashda o'chmaydi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await delivered(shop, b.token, offerId);
    const load = async () => (await w.upload(b.token, '/api/orders/images', await w.deps.download('rasm'))).body.id as string;
    const [proof, spare] = [await load(), await load()];
    await w.request(b.token, 'POST', `/api/orders/${id}/dispute`, { reason: 'DEFECT', note: 'Sahifasi yirtiq', imageIds: [proof] });
    await w.db.image.updateMany({ data: { createdAt: later(-8 * DAY) } });
    expect(await removeUnusedImages(w.db, w.deps.storage)).toBe(1);
    expect((await w.db.image.findMany()).map((i) => i.id)).toEqual([proof]);
    expect(spare).not.toBe(proof);
  });

  it("'Topib bering': o'z viloyati, 2 soatdan keyin respublika, taklif xaridorga boradi", async () => {
    const [near, far] = [await w.shop(1, 'Yaqin'), await w.shop(3, 'Uzoq')];
    await w.db.shop.update({ where: { id: far.id }, data: { region: 'SA' } });
    const { offerId } = await sell(far, 'Yulduzli tunlar', 60_000);
    const b = await buyer(2);
    await b.person.press('o:ask');
    await b.person.write('Yulduzli tunlar');
    await b.person.tap('Toshkent shahri');
    await w.deliver();
    expect(sentTo(1, 'Yulduzli tunlar')).toBe(true);
    expect(sentTo(3, 'Yulduzli tunlar')).toBe(false);
    const { id } = await w.db.bookRequest.findFirstOrThrow();
    await w.request(far.token, 'POST', `/api/trade/requests/${id}/answer`, { offerId }).then((r) => expect(r.body.error).toBe('err.requestClosed'));
    await requestTimers(w.db, later(3 * HOUR));
    await w.deliver();
    expect(sentTo(3, 'Yulduzli tunlar')).toBe(true);
    await far.owner.press(`o:rq:${id}`);
    await far.owner.tap('Yulduzli');
    await w.deliver();
    expect(sentTo(2, 'Uzoq, 60 000')).toBe(true);
    expect((await w.request(b.token, 'GET', '/api/requests')).body[0].answers[0]).toMatchObject({ offerId, price: 6_000_000 });
    expect((await w.request(near.token, 'GET', '/api/trade/requests')).body.total).toBe(1);
    for (let i = 0; i < 4; i += 1) await w.request(b.token, 'POST', '/api/requests', { title: `Kitob ${i}`, region: 'TAS' });
    expect((await w.request(b.token, 'POST', '/api/requests', { title: 'Oltinchi', region: 'TAS' })).body.error).toBe('err.requestLimit');
  });

  it("ma'lumotni yuklab olish va akkauntni o'chirish", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    const id = await ordered(b.token, offerId, { method: 'BTS' });
    expect((await w.request(b.token, 'POST', '/api/me/export')).status).toBe(200);
    expect(w.sent.at(-1)!.method).toBe('sendDocument');
    expect((await w.request(b.token, 'POST', '/api/me/delete')).body.error).toBe('err.deleteOrders');
    expect((await w.request(shop.token, 'POST', '/api/me/delete')).body.error).toBe('err.deleteShop');
    await w.request(b.token, 'POST', `/api/orders/${id}/cancel`, {});
    expect((await w.request(b.token, 'POST', '/api/me/delete')).status).toBe(200);
    expect((await w.request(b.token, 'GET', '/api/me')).status).toBe(401);
    expect(await w.db.order.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: '—', phone: '—', address: null });
    expect(await w.db.user.count({ where: { telegramId: 2n } })).toBe(0);
    expect(await w.db.address.count()).toBe(0);
  });

  it("buyurtma tarixi va sharh matni bazada ham o'zgarmaydi", async () => {
    const shop = await w.shop(1);
    const { offerId, bookId } = await sell(shop);
    const b = await buyer(2);
    const id = await delivered(shop, b.token, offerId);
    await w.request(b.token, 'POST', `/api/orders/${id}/reviews`, { bookId, rating: 1, text: 'Yomon' });
    await expect(w.db.$executeRaw`UPDATE order_status_history SET reason = 'x'`).rejects.toThrow();
    await expect(w.db.$executeRaw`DELETE FROM order_status_history`).rejects.toThrow();
    await expect(w.db.$executeRaw`UPDATE reviews SET rating = 5`).rejects.toThrow();
    const { items } = (await w.request(shop.token, 'GET', `/api/books/${bookId}/reviews`)).body;
    expect((await w.request(shop.token, 'POST', `/api/trade/reviews/${items[0].id}/reply`, { text: 'Uzr so‘raymiz' })).status).toBe(200);
    expect((await w.request(shop.token, 'POST', `/api/trade/reviews/${items[0].id}/reply`, { text: 'Yana' })).body.error).toBe('err.reviewReplied');
    expect((await w.request(boss, 'POST', `/api/admin/reviews/${items[0].id}/hide`, { reason: 'Haqoratli so‘zlar bor' })).status).toBe(200);
    expect((await w.request(b.token, 'GET', `/api/books/${bookId}/reviews`)).body.total).toBe(0);
  });
});
