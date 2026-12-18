import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  adSender, base32Decode, bundleDiscount, type ChannelSender, createBook, dailyReports, decrypt, disputeTimers, loadAccess, nextSlots, orderTimers, Pace, parseList, processBroadcast, readText, runChannels, saveTariffs, splitDiscounts, stopBroadcast,
  stopOcr, totpAt, totpStep, updateSettings, watchPrices,
} from '@kb/core';
import type { Prisma } from '@kb/db';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
let boss: string;
type Shop = Awaited<ReturnType<World['shop']>>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const som = (n: number) => n * 100;
const later = (ms: number) => new Date(Date.now() + ms);
/** Bugungi kun, Toshkent vaqti bilan shu soat. */
const at = (hour: number, dayOffset = 0) => new Date(new Date(`${new Date(Date.now() + 5 * HOUR).toISOString().slice(0, 10)}T00:00:00+05:00`).getTime() + dayOffset * DAY + hour * HOUR);
const place = { name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  boss = await w.login(SUPERADMIN);
  const access = await superadmin();
  await updateSettings(w.db, access, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567', commissionBps: 1000, commissionFreeDays: 0 });
  await saveTariffs(w.db, access, { method: 'BTS', regions: ['TAS', 'SA'], basePrice: som(20_000), perKg: som(5_000), daysMin: 1, daysMax: 3, enabled: true });
});
afterEach(() => w.close());
afterAll(() => stopOcr());

const superadmin = async () => loadAccess(w.db, (await userOf(SUPERADMIN)).id);
const userOf = (id: number) => w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(id) } });
const get = async (token: string, url: string) => {
  const { status, body } = await w.request(token, 'GET', url);
  expect(status, `${url}: ${JSON.stringify(body)}`).toBe(200);
  return body;
};
const post = (token: string, url: string, body: object = {}) => w.request(token, 'POST', url, body);
const fine = async (res: ReturnType<typeof post>) => {
  const { status, body } = await res;
  expect(status, JSON.stringify(body)).toBe(200);
  return body;
};
const sentTo = (id: number, text: string) => w.sent.filter((s) => s.payload['chat_id'] === id && String(s.payload['text'] ?? s.payload['caption']).includes(text)).length;

async function buyer(id: number, start = '/start') {
  const person = w.person(id);
  await person.write(start);
  await w.db.user.updateMany({ where: { telegramId: BigInt(id) }, data: { language: 'uz' } });
  await person.write('/start buyer');
  return { person, token: await w.login(id), id: (await userOf(id)).id };
}
async function sell(shop: Shop, title = 'O‘tkan kunlar', price = 50_000, quantity = 20) {
  const book = (await w.db.book.findFirst({ where: { title } }))
    ?? (await w.db.$transaction((tx) => createBook(tx, { title, authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null)));
  const body = await fine(post(shop.token, '/api/shop/offers', { bookId: book.id, price: som(price), quantity }));
  return { bookId: book.id, offerId: body.offerId as string };
}
const put = (token: string, offerId: string, quantity = 1) => fine(w.request(token, 'PUT', '/api/cart', { offerId, quantity }));
const cartOf = (token: string, query = '') => get(token, `/api/cart?region=TAS${query}`);

/** Savatdagi hamma narsani ilovadagidek hisoblab rasmiylashtiradi. */
async function checkout(token: string, { promo = '', bonus = false, method = 'PICKUP' }: { promo?: string; bonus?: boolean; method?: string } = {}) {
  const cart = await cartOf(token, `&promo=${promo}&bonus=${bonus}`);
  const total = cart.shops.reduce((sum: number, s: any) => sum + s.itemsTotal - s.discount - s.bonusUsed + s.options.find((o: any) => o.method === method).fee, 0);
  return post(token, '/api/checkout', { requestId: randomUUID(), ...place, shops: cart.shops.map((s: any) => ({ shopId: s.id, method })), expectedTotal: total, consent: true, promo, bonus });
}
const buy = async (...args: Parameters<typeof checkout>) => (await fine(checkout(...args))).orderIds as string[];
const order = (id: string) => w.db.order.findUniqueOrThrow({ where: { id } });
async function complete(shop: Shop, id: string) {
  const move = (body: object) => fine(post(shop.token, `/api/trade/orders/${id}/move`, body));
  await move({ to: 'ASSEMBLING' });
  await move({ to: 'READY' });
  await move({ to: 'DELIVERED', code: (await order(id)).pickupCode });
  await w.db.order.update({ where: { id }, data: { receiptUrl: 'https://ofd.soliq.uz/check?t=1' } });
  await orderTimers(w.db, later(4 * DAY));
  expect((await order(id)).status).toBe('COMPLETED');
}
const ledger = async (orderId: string) => (await w.db.commissionEntry.findMany({ where: { orderId }, orderBy: { id: 'asc' } })).map((e) => [e.kind, Number(e.amount)]);
const points = async (id: string) => Number((await w.db.bonusEntry.aggregate({ where: { userId: id }, _sum: { amount: true } }))._sum.amount ?? 0n);

async function totp() {
  const { body } = await w.request(boss, 'POST', '/api/admin/totp/begin');
  const secret = base32Decode(body.secret);
  const code = (offset: bigint) => totpAt(secret, totpStep() + offset);
  await fine(post(boss, '/api/admin/totp/confirm', { code: code(-1n) }));
  /** Har kod bir marta ishlaydi: testda oxirgi ishlatilgan oraliq orqaga suriladi. */
  return async () => {
    await w.db.totpSecret.updateMany({ data: { lastUsedStep: 0n } });
    return code(0n);
  };
}
const code = (patch: object) => ({ code: 'KITOB10', percent: 10, ...patch });

describe('chegirma hisobi', () => {
  const shop = (shopId: string, itemsTotal: number, rest: object = {}) => ({ shopId, itemsTotal, bulkTotal: 0, bundle: 0, ...rest });
  const promo = (patch: object) => ({ shopId: null, percent: 10, amount: null, maxDiscount: null, minTotal: 0n, ...patch }) as never;
  const none = { balance: 0, maxBps: 0 };
  it("to'plamga eng qimmat kitoblar tushadi, foydasiz to'plam qo'llanmaydi", () => {
    const line = (offerId: string, price: number, quantity = 1) => ({ offerId, price: som(price), quantity, bulk: false });
    const three = { count: 3, price: BigInt(som(100_000)), offerIds: ['a', 'b', 'c'] };
    expect(bundleDiscount([three], [line('a', 50_000), line('b', 40_000, 2), line('c', 10_000)])).toBe(som(30_000));
    expect(bundleDiscount([three], [line('c', 10_000, 3)])).toBe(0);
    expect(bundleDiscount([three], [line('a', 50_000, 6)])).toBe(som(100_000));
    expect(bundleDiscount([three], [{ ...line('a', 50_000, 3), bulk: true }])).toBe(0);
  });
  it("platforma kodi do'konlarga bo'linadi, tiyin yo'qolmaydi, kitob puli 1 000 so'mdan pastga tushmaydi", () => {
    const split = splitDiscounts([shop('a', som(33_333)), shop('b', som(66_667))], promo({ percent: null, amount: BigInt(som(10_001)) }), none);
    expect([...split.values()].reduce((sum, d) => sum + d.promoDiscount, 0)).toBe(som(10_001));
    expect([...split.values()].every((d) => d.promoDiscount % 100 === 0)).toBe(true);
    expect(splitDiscounts([shop('a', som(5_000))], promo({ percent: null, amount: BigInt(som(50_000)) }), none).get('a')!.promoDiscount).toBe(som(4_000));
    expect(splitDiscounts([shop('a', som(100_000))], null, { balance: som(90_000), maxBps: 2000 }).get('a')!.bonusUsed).toBe(som(20_000));
  });
});

describe('promokod va aksiya', () => {
  it("do'kon kodi: chegirma do'kon hisobidan, komissiya chegirmadan keyin, kod bekor qilinganda qaytadi", async () => {
    const shop = await w.shop(1);
    const other = await w.shop(2);
    const { offerId } = await sell(shop);
    const b = await buyer(3);
    await fine(post(shop.token, '/api/trade/promos/codes', code({ code: 'kitob10', minTotal: som(60_000), usageLimit: 1 })));
    expect((await post(other.token, '/api/trade/promos/codes', code({}))).body.error).toBe('err.promoTaken');
    await put(b.token, offerId);
    expect((await cartOf(b.token, '&promo=YOQ')).promoError).toContain('yo‘q');
    expect((await cartOf(b.token, '&promo=kitob10')).promoError).toContain('60 000');
    await put(b.token, offerId, 2);
    expect((await cartOf(b.token, '&promo=kitob10')).shops[0]).toMatchObject({ itemsTotal: som(100_000), discount: som(10_000) });

    const [id] = await buy(b.token, { promo: 'kitob10' });
    expect(await order(id!)).toMatchObject({ itemsTotal: BigInt(som(100_000)), shopDiscount: BigInt(som(10_000)), promoDiscount: 0n, total: BigInt(som(90_000)) });
    // Kod bitta edi: ikkinchi odamga yetmaydi.
    const c = await buyer(4);
    await put(c.token, offerId, 2);
    expect((await checkout(c.token, { promo: 'KITOB10' })).body.error).toBe('err.promoUsedUp');
    await fine(post(b.token, `/api/orders/${id}/cancel`, { reason: 'CHANGED' }));
    const [again] = await buy(c.token, { promo: 'KITOB10' });
    await complete(shop, again!);
    expect(await ledger(again!)).toEqual([['CHARGE', som(9_000)]]);
    expect((await get(shop.token, '/api/trade/promos')).codes[0]).toMatchObject({ used: 1, given: som(10_000), enabled: true });
  });

  it('oxirgi kodni ikki kishi bir vaqtda ololmaydi', async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    await fine(post(shop.token, '/api/trade/promos/codes', code({ usageLimit: 1 })));
    const people = await Promise.all([3, 4, 5].map((id) => buyer(id)));
    for (const p of people) await put(p.token, offerId, 2);
    const results = await Promise.all(people.map((p) => checkout(p.token, { promo: 'KITOB10' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await w.db.promoUse.count()).toBe(1);
  });

  it("to'plam narxi va bepul yetkazish savatda o'zi qo'llanadi", async () => {
    const shop = await w.shop(1);
    const [a, c] = [await sell(shop, 'Birinchi kitob', 50_000), await sell(shop, 'Ikkinchi kitob', 40_000)];
    const b = await buyer(3);
    const bundle = { count: 3, price: som(100_000), offerIds: [a.offerId, c.offerId] };
    expect((await post(shop.token, '/api/trade/promos/bundles', { ...bundle, price: som(150_000) })).body.error).toBe('err.bundlePrice');
    await fine(post(shop.token, '/api/trade/promos/bundles', bundle));
    await fine(w.request(shop.token, 'PUT', '/api/trade/promos/free-delivery', { minTotal: som(90_000) }));
    await put(b.token, a.offerId, 2);
    let cart = (await cartOf(b.token)).shops[0];
    expect(cart).toMatchObject({ discount: 0, freeFrom: som(90_000), bundles: [{ count: 3, price: som(100_000) }] });
    expect(cart.options.find((o: any) => o.method === 'BTS').fee).toBe(0);
    await put(b.token, c.offerId, 1);
    cart = (await cartOf(b.token)).shops[0];
    expect(cart.discount).toBe(som(40_000));
    const [id] = await buy(b.token, { method: 'BTS' });
    expect(await order(id!)).toMatchObject({ shopDiscount: BigInt(som(40_000)), deliveryFee: 0n, total: BigInt(som(100_000)) });
    expect((await w.request((await buyer(4)).token, 'GET', '/api/trade/promos')).status).toBe(404);
  });

  it("platforma kodi ikki bosqichli kod bilan ochiladi, do'konga komissiyadan qoplanadi, qaytarishda bekor bo'ladi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop);
    const b = await buyer(3);
    expect((await post(boss, '/api/admin/promos', { promo: code({}), code: '000000' })).body.error).toBe('err.totpRequired');
    const next = await totp();
    await fine(post(boss, '/api/admin/promos', { promo: code({ code: 'BAHOR', percent: 20, maxDiscount: som(15_000) }), code: await next() }));
    await put(b.token, offerId, 2);
    const [id] = await buy(b.token, { promo: 'bahor' });
    expect(await order(id!)).toMatchObject({ promoDiscount: BigInt(som(15_000)), shopDiscount: 0n, total: BigInt(som(85_000)) });
    await complete(shop, id!);
    expect(await ledger(id!)).toEqual([['CHARGE', som(10_000)], ['COMPENSATION', -som(15_000)]]);
    await refund(b.token, id!);
    expect((await ledger(id!)).reduce((sum, [, amount]) => sum + (amount as number), 0)).toBe(0);
    expect((await ledger(id!)).map(([kind]) => kind)).toEqual(['CHARGE', 'COMPENSATION', 'REVERSAL', 'RECLAIM']);
  });
});

async function refund(token: string, id: string) {
  // Yakunlangan buyurtma nizo orqali qaytadi.
  const image = (await w.upload(token, '/api/orders/images', await w.deps.download('rasm'))).body.id;
  const opened = await post(token, `/api/orders/${id}/dispute`, { reason: 'WRONG', note: 'boshqa kitob keldi', imageIds: [image] });
  if (opened.status !== 200) await w.db.$transaction(async (tx) => {
    await tx.order.update({ where: { id }, data: { status: 'DELIVERED' } });
  });
  if (opened.status !== 200) await fine(post(token, `/api/orders/${id}/dispute`, { reason: 'WRONG', note: 'boshqa kitob keldi', imageIds: [image] }));
  await disputeTimers(w.db, later(10 * DAY));
  await fine(post(boss, `/api/admin/orders/${id}/decide`, { refund: true, text: 'Boshqa kitob yuborilgan' }));
  expect((await order(id)).status).toBe('REFUNDED');
}

describe('bonus va taklif', () => {
  it("xariddan ball, ball bilan to'lov, bekor va qaytarishda ball ham qaytadi", async () => {
    const shop = await w.shop(1);
    const { offerId } = await sell(shop, 'O‘tkan kunlar', 50_000, 50);
    const b = await buyer(3);
    await put(b.token, offerId, 2);
    const [before] = await buy(b.token);
    await complete(shop, before!);
    expect(await points(b.id)).toBe(0); // Bonus yopiq paytda ball yo'q.

    await updateSettings(w.db, await superadmin(), { bonusOpen: true, bonusBps: 500, bonusMaxBps: 2000 });
    await put(b.token, offerId, 2);
    const [first] = await buy(b.token);
    await complete(shop, first!);
    expect(await points(b.id)).toBe(som(5_000));
    await w.db.bonusEntry.create({ data: { userId: b.id, orderId: before!, kind: 'EARN', amount: BigInt(som(45_000)) } });

    await put(b.token, offerId, 2);
    expect((await cartOf(b.token, '&bonus=true')).shops[0].bonusUsed).toBe(som(20_000));
    const [second] = await buy(b.token, { bonus: true });
    expect((await order(second!)).total).toBe(BigInt(som(80_000)));
    expect(await points(b.id)).toBe(som(30_000));
    await fine(post(b.token, `/api/orders/${second}/cancel`, { reason: 'CHANGED' }));
    expect(await points(b.id)).toBe(som(50_000));

    await put(b.token, offerId, 2);
    const [third] = await buy(b.token, { bonus: true });
    await complete(shop, third!);
    expect(await ledger(third!)).toEqual([['CHARGE', som(10_000)], ['COMPENSATION', -som(20_000)]]);
    expect(await points(b.id)).toBe(som(34_000)); // 50 000 − 20 000 + 80 000 ning 5%.
    await refund(b.token, third!);
    expect(await points(b.id)).toBe(som(50_000));
    const page = await get(b.token, '/api/me/bonus');
    expect(page).toMatchObject({ open: true, balance: som(50_000), ads: true, inviteUrl: `https://t.me/test_bot?start=ref_${b.id}` });
    await b.person.press('o:bon');
    expect(b.person.screen).toContain('50 000');
    await expect(w.db.bonusEntry.deleteMany()).rejects.toThrow();
  });

  it("taklif mukofoti faqat yangi odamning yetarli birinchi xaridi yakunlangach, bir marta beriladi", async () => {
    await updateSettings(w.db, await superadmin(), { bonusOpen: true, bonusBps: 0, referralReward: som(10_000) });
    const shop = await w.shop(1);
    const { offerId } = await sell(shop, 'O‘tkan kunlar', 15_000, 50);
    const inviter = await buyer(3);
    const old = await buyer(4);
    await old.person.write(`/start ref_${inviter.id}`);
    await inviter.person.write(`/start ref_${inviter.id}`);
    expect(await w.db.referral.count()).toBe(0);
    const friend = await buyer(5, `/start ref_${inviter.id}`);
    expect(await w.db.referral.count()).toBe(1);
    await put(friend.token, offerId, 1);
    const [small] = await buy(friend.token);
    await complete(shop, small!);
    expect(await points(inviter.id)).toBe(0); // 15 000 < 2 × 10 000.
    for (const expected of [som(10_000), som(10_000)]) {
      await put(friend.token, offerId, 2);
      const [id] = await buy(friend.token);
      await complete(shop, id!);
      expect(await points(inviter.id)).toBe(expected);
    }
    await w.deliver();
    expect(sentTo(3, '10 000 so‘m ball')).toBe(1);
  });
});

describe('narx xabari', () => {
  it("sevimli kitob arzonlashganda va qaytganda bitta xabar, kechasi va mayda farqda yo'q", async () => {
    const shop = await w.shop(1);
    const { offerId, bookId } = await sell(shop);
    const b = await buyer(3);
    await w.db.favorite.create({ data: { userId: b.id, bookId, lastPrice: BigInt(som(50_000)), seenAt: new Date() } });
    const price = (n: number) => w.db.offer.update({ where: { id: offerId }, data: { price: BigInt(som(n)) } });
    const run = async (day: number, hour = 12) => {
      await watchPrices(w.db, at(hour, day));
      await w.deliver();
      return [sentTo(3, 'arzonladi'), sentTo(3, 'yana sotuvda')];
    };
    await price(49_500);
    expect(await run(0)).toEqual([0, 0]);
    await price(40_000);
    expect(await run(0, 23)).toEqual([0, 0]);
    expect(await run(0)).toEqual([1, 0]);
    await price(30_000);
    expect(await run(1)).toEqual([1, 0]); // 3 kun o'tmadi.
    expect(await run(4)).toEqual([2, 0]);
    await w.db.offer.update({ where: { id: offerId }, data: { status: 'HIDDEN' } });
    await run(8);
    await w.db.offer.update({ where: { id: offerId }, data: { status: 'ACTIVE' } });
    expect(await run(9)).toEqual([2, 1]);
    await fine(w.request(b.token, 'PUT', '/api/me/notify', { priceAlerts: false }));
    await price(10_000);
    expect(await run(20)).toEqual([2, 1]);
  });
});

describe("maktab ro'yxati", () => {
  it("qatorlardan nom va son ajratiladi", () => {
    const rows = parseList(['Kitoblar', '1. Ona tili 4-sinf — 2 ta', '2) Matematika 5', '- Algebra 7-sinf x 3', '12 dona Fizika 8-sinf', 'Nomi\tSoni', 'Kimyo 9-sinf\t25', 'Родная речь 2 класс - 4 шт.', '', '—'].join('\n'));
    expect(rows).toEqual([
      { text: 'Ona tili 4-sinf', quantity: 2 }, { text: 'Matematika 5', quantity: 1 }, { text: 'Algebra 7-sinf', quantity: 3 }, { text: 'Fizika 8-sinf', quantity: 12 }, { text: 'Kimyo 9-sinf', quantity: 25 },
      { text: 'Родная речь 2 класс', quantity: 4 },
    ]);
  });

  it("chatda: ro'yxat, savat eng kam do'kondan, ulgurji so'rov, taklif va ulgurji narxda xarid", async () => {
    const [one, two] = [await w.shop(1, 'Ziyo'), await w.shop(2, 'Nur')];
    const a = await sell(one, 'Ona tili 4-sinf', 30_000, 40);
    await sell(one, 'Matematika 4-sinf', 30_000, 40);
    await sell(two, 'Ona tili 4-sinf', 25_000, 5);
    const b = await buyer(3);
    await b.person.press('o:sl');
    await b.person.write('1. Ona tili 4-sinf — 2 ta\n2. Matematika 4-sinf — 2 ta\n3. Yo‘q bo‘lgan qandaydir asar');
    expect(b.person.screen).toContain('2 / 3');
    await b.person.tap('Hammasini savatga');
    expect(b.person.screen).toContain('Yo‘q bo‘lgan');
    const cart = await cartOf(b.token);
    expect(cart.shops.map((s: any) => s.name)).toEqual(['Ziyo']);
    await w.db.cartItem.deleteMany();

    const { id } = await fine(post(b.token, '/api/lists', { text: 'Ona tili 4-sinf — 30 ta' }));
    const stranger = await buyer(4);
    expect((await w.request(stranger.token, 'GET', `/api/lists/${id}`)).status).toBe(404);
    await fine(post(b.token, `/api/lists/${id}/quote`, { region: 'SA' }));
    await w.deliver();
    expect(sentTo(1, 'Ulgurji narx so‘raldi')).toBe(1);
    const [q] = await get(one.token, '/api/trade/quotes');
    expect(q.items[0]).toMatchObject({ offerId: a.offerId, quantity: 30, stock: 40, price: som(30_000) });
    const answer = (price: number) => post(one.token, `/api/trade/quotes/${q.id}/answer`, { prices: [{ offerId: a.offerId, price: som(price) }], note: 'Yetkazib beramiz' });
    expect((await answer(30_000)).body.error).toBe('err.bulkPrice');
    await fine(answer(22_000));
    expect((await post(two.token, `/api/trade/quotes/${q.id}/answer`, { prices: [{ offerId: a.offerId, price: som(20_000) }] })).status).toBe(404);
    const [mine] = await get(b.token, '/api/quotes');
    expect(mine.answers[0]).toMatchObject({ shop: 'Ziyo', total: som(660_000) });
    await b.person.press('o:mybq');
    await b.person.tap('Ziyo');
    const bulk = await cartOf(b.token);
    expect(bulk.shops[0]).toMatchObject({ itemsTotal: som(660_000) });
    expect(bulk.shops[0].lines[0]).toMatchObject({ bulk: true, price: som(22_000) });
    // Son kamaytirilsa, ulgurji narx ham yo'qoladi.
    await put(b.token, a.offerId, 5);
    expect((await cartOf(b.token)).shops[0].lines[0]).toMatchObject({ bulk: false, price: som(30_000) });
    await put(b.token, a.offerId, 30);
    const [bought] = await buy(b.token);
    expect((await order(bought!)).itemsTotal).toBe(BigInt(som(660_000)));
    expect((await w.db.offer.findUniqueOrThrow({ where: { id: a.offerId } })).quantity).toBe(10);
  });

  it("CSV fayl va rasm o'qiladi", async () => {
    const shop = await w.shop(1);
    await sell(shop, 'Ona tili', 30_000);
    await sell(shop, 'Matematika', 30_000);
    const b = await buyer(3);
    const csv = await w.upload(b.token, '/api/lists/file', Buffer.from('Nomi;Soni\nOna tili;3\nMatematika;4\n'));
    expect(csv.status, JSON.stringify(csv.body)).toBe(200);
    const list = await get(b.token, `/api/lists/${csv.body.id}`);
    expect(list.items.map((i: any) => [i.quantity, i.bookId !== null])).toEqual([[3, true], [4, true]]);

    const lines = ['1. Ona tili - 2 ta', '2. Matematika - 3 ta'];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="500"><rect width="1200" height="500" fill="#fff"/>${lines.map((l, i) => `<text x="80" y="${160 + i * 130}" font-size="64" font-family="Arial">${l}</text>`).join('')}</svg>`;
    const photo = await sharp(Buffer.from(svg)).rotate(1, { background: '#fff' }).jpeg({ quality: 80 }).toBuffer();
    expect(await readText(photo)).toMatch(/Matematika/);
    w.files.set('royxat', photo);
    await b.person.press('o:sl');
    await b.person.message({ photo: [{ file_id: 'royxat', file_unique_id: 'r', width: 1200, height: 500 }] });
    await expect.poll(() => w.sent.some((s) => s.payload['chat_id'] === 3 && String(s.payload['text']).includes('2 / 2')), { timeout: 60_000 }).toBe(true);
    const photoList = await w.db.schoolList.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect((photoList.items as any[]).map((i) => i.quantity)).toEqual([2, 3]);
  }, 120_000);
});

describe('kanal', () => {
  const channel = { id: -1001, type: 'channel', title: 'Ziyo kitoblari', username: 'ziyo_kitob' };
  const member = (id: number, status: string, rights: object = { can_post_messages: true }) => w.person(id).raw({
    my_chat_member: { chat: channel, from: { id, is_bot: false, first_name: 'U' }, date: 0, old_chat_member: { user: { id: 42, is_bot: true, first_name: 'T' }, status: 'left' }, new_chat_member: { user: { id: 42, is_bot: true, first_name: 'T' }, status, ...rights } },
  } as never);
  function fake() {
    const posts: { text: string; url: string; button: string }[] = [];
    let fail: object | null = null;
    const sender: ChannelSender = {
      send: async (_chat, m) => {
        if (fail) throw fail;
        posts.push({ text: m.text, url: m.button.url, button: m.button.text });
        return { messageId: posts.length };
      },
      setButton: async (_chat, id, button) => {
        posts[id - 1]!.button = button.text;
      },
    };
    return { posts, sender, setFail: (e: object | null) => { fail = e; } };
  }
  const run = (sender: ChannelSender, now = new Date()) => runChannels(w.db, w.deps.texts, w.deps.storage, sender, 'test_bot', now);

  it("begona odam ulay olmaydi, ega ulaydi, yangi kitob va chegirma jadval bilan chiqadi, tugasa «Tugadi»", async () => {
    const shop = await w.shop(1, 'Ziyo');
    await sell(shop, 'Eski kitob');
    await buyer(3);
    await member(3, 'administrator');
    expect(await w.db.shopChannel.count()).toBe(0);
    await w.deliver();
    expect(sentTo(3, 'faqat tasdiqlangan')).toBe(1);
    await member(1, 'administrator');
    await w.deliver();
    expect(sentTo(1, 'ulandi')).toBe(1);

    const { offerId, bookId } = await sell(shop, 'Yangi <kitob>', 50_000, 1);
    const { posts, sender, setFail } = fake();
    await run(sender);
    let page = await get(shop.token, '/api/trade/channel');
    expect(page.channel).toMatchObject({ title: 'Ziyo kitoblari', lost: false, enabled: true });
    // Kanal ulanishidan oldingi kitob navbatga tushmaydi, post esa kamida 30 daqiqa ko'rib chiqishga turadi.
    expect(page.posts.map((p: any) => [p.title, p.status, p.kind])).toEqual([['Yangi <kitob>', 'QUEUED', 'NEW']]);
    expect(new Date(page.posts[0].dueAt).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(posts).toHaveLength(0);
    const [{ id }] = page.posts;
    await fine(w.request(shop.token, 'PUT', `/api/trade/channel/posts/${id}`, { text: 'Juda qiziq & yangi' }));
    await fine(post(shop.token, `/api/trade/channel/posts/${id}/now`));
    await run(sender);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.text).toContain('Yangi &lt;kitob&gt;');
    expect(posts[0]!.text).toContain('Juda qiziq &amp; yangi');
    expect(posts[0]!.text).toContain('50 000');
    await run(sender);
    expect(posts).toHaveLength(1);

    const b = await buyer(4, '/start');
    await b.person.write(`/start ${new URL(posts[0]!.url).searchParams.get('start')}`);
    expect(b.person.screen).toContain('Yangi');
    await put(b.token, offerId);
    const [orderId] = await buy(b.token);
    await run(sender);
    expect(posts[0]!.button).toBe('Tugadi');
    page = await get(shop.token, '/api/trade/channel');
    expect(page.posts[0]).toMatchObject({ opened: 1, carts: 1, orders: 1, soldOut: true, url: 'https://t.me/ziyo_kitob/1' });
    await fine(post(b.token, `/api/orders/${orderId}/cancel`, { reason: 'CHANGED' }));
    await run(sender);
    expect(posts[0]!.button).toContain('Buyurtma');

    await w.db.offer.update({ where: { id: offerId }, data: { salePrice: BigInt(som(35_000)) } });
    await run(sender);
    page = await get(shop.token, '/api/trade/channel');
    expect(page.posts.filter((p: any) => p.status === 'QUEUED').map((p: any) => p.kind)).toEqual(['SALE']);

    // Huquq olinsa, post yo'qolmaydi: kanal uziladi, qayta ulangach chiqadi.
    const sale = page.posts.find((p: any) => p.kind === 'SALE');
    await fine(post(shop.token, `/api/trade/channel/posts/${sale.id}/now`));
    setFail({ error_code: 403, message: 'Forbidden: bot is not a member' });
    await run(sender);
    expect((await get(shop.token, '/api/trade/channel')).channel.lost).toBe(true);
    await w.deliver();
    expect(sentTo(1, 'Postlar to‘xtadi')).toBe(1);
    setFail(null);
    await member(1, 'administrator');
    await run(sender);
    expect(posts).toHaveLength(2);
    expect(posts[1]!.text).toContain('35 000');
    expect(bookId).toBeTruthy();
    await member(1, 'administrator', { can_post_messages: false });
    expect((await w.db.shopChannel.findFirstOrThrow()).enabled).toBe(false);
  });

  it('jadval: vaqtlar ish soatida, takrorlanmaydi', () => {
    const settings = { perDay: 3, fromHour: 9, toHour: 21 };
    const slots = nextSlots(settings, [at(11, 1)], 5, at(22));
    expect(slots).toEqual([at(15, 1), at(19, 1), at(11, 2), at(15, 2), at(19, 2)]);
  });
});

describe('xabar tarqatish', () => {
  /** Telegramning o'zi: sekundiga 30 tadan oshsa, 429 qaytaradi. */
  function telegram(clock: { now: number }) {
    const times: number[] = [];
    const got = new Map<number, number>();
    let refused = 0;
    let worst = 0;
    return {
      got, stats: () => ({ refused, worst }),
      accept(id: number) {
        while (times.length && times[0]! <= clock.now - 1000) times.shift();
        if (times.length >= 30) {
          refused += 1;
          throw Object.assign(new Error('Too Many Requests'), { error_code: 429, parameters: { retry_after: 3 } });
        }
        times.push(clock.now);
        worst = Math.max(worst, times.length);
        got.set(id, (got.get(id) ?? 0) + 1);
      },
    };
  }
  async function prepare(people: number, patch: object = {}) {
    await w.db.$executeRaw`INSERT INTO users (id, telegram_id, first_name, language, updated_at) SELECT gen_random_uuid(), 5000000 + n, 'Odam', (ARRAY['uz','cy','ru'])[1 + n % 3]::"Lang", now() FROM generate_series(1, ${people}::int) n`;
    const next = await totp();
    const { id } = await fine(post(boss, '/api/admin/broadcasts', { text: 'Yangi kitoblar keldi', textRu: 'Новые книги', segment: {}, ...patch }));
    expect((await post(boss, `/api/admin/broadcasts/${id}/start`, { code: await next() })).body.error).toBe('err.broadcastTest');
    await fine(post(boss, `/api/admin/broadcasts/${id}/test`));
    return { id, start: async () => fine(post(boss, `/api/admin/broadcasts/${id}/start`, { code: await next() })) };
  }
  const virtual = (start = at(10)) => {
    const clock = { now: start.getTime() };
    return { clock, now: () => new Date(clock.now), pace: new Pace(25, () => clock.now, async (ms) => { clock.now += ms; }) };
  };

  it("10 000 kishiga: limitdan oshmaydi, har kimga bir marta, to'xtatilganda darhol to'xtaydi va davom etadi", async () => {
    const { id, start } = await prepare(10_000);
    const expected = await w.db.user.count({ where: { language: { not: null } } });
    await start();
    const { clock, now, pace } = virtual();
    const tg = telegram(clock);
    const access = await superadmin();
    let sent = 0;
    let stopAt = 3_333;
    const send = async (telegramId: bigint) => {
      tg.accept(Number(telegramId));
      clock.now += 3;
      sent += 1;
      if (sent === stopAt) await stopBroadcast(w.db, access, id);
      return undefined;
    };
    const drain = async () => {
      while (await processBroadcast(w.db, w.deps.texts, w.deps.storage, send, pace, now));
    };
    await drain();
    expect(sent).toBe(3_333); // To'xtatilgach, bitta ham xabar ketmadi.
    const stopped = await get(boss, `/api/admin/broadcasts/${id}`);
    expect(stopped).toMatchObject({ status: 'STOPPED', sent: 3_333, left: expected - 3_333 });
    await drain();
    expect(sent).toBe(3_333);

    stopAt = -1;
    await start();
    await drain();
    expect(tg.stats().refused).toBe(0);
    expect(tg.stats().worst).toBeLessThanOrEqual(25);
    expect(tg.got.size).toBe(expected);
    expect([...tg.got.values()].every((n) => n === 1)).toBe(true);
    expect(await get(boss, `/api/admin/broadcasts/${id}`)).toMatchObject({ status: 'DONE', sent: expected, left: 0, failed: 0 });
    // 25 tadan: 10 000 xabar 400 soniyadan tez ketmaydi.
    expect(clock.now - at(10).getTime()).toBeGreaterThan(395_000);
    await w.deliver();
    expect(sentTo(SUPERADMIN, 'Xabar tarqatildi')).toBe(1);
  }, 600_000);

  it("bloklagan va o'chirgan odam kirmaydi, haftasiga ko'pi bilan 2 ta, 429 da kutadi, kechasi yubormaydi", async () => {
    const b = await buyer(3);
    const c = await buyer(4);
    await w.db.user.update({ where: { id: c.id }, data: { botBlockedAt: new Date() } });
    const off = await buyer(6);
    await off.person.press('ads:off');
    const blocks = await buyer(7);
    await w.db.user.update({ where: { telegramId: BigInt(SUPERADMIN) }, data: { language: 'uz' } });
    const { start, id } = await prepare(0, { segment: { role: 'buyer' } });
    const got: number[] = [];
    let limited = true;
    const { clock, now, pace } = virtual();
    const send = async (telegramId: bigint) => {
      if (limited) {
        limited = false;
        throw Object.assign(new Error('Too Many Requests'), { error_code: 429, parameters: { retry_after: 30 } });
      }
      if (telegramId === 7n) throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { error_code: 403 });
      got.push(Number(telegramId));
      return undefined;
    };
    const step = () => processBroadcast(w.db, w.deps.texts, w.deps.storage, send, pace, now);
    await start();
    expect(await processBroadcast(w.db, w.deps.texts, w.deps.storage, send, pace, () => at(23))).toBe(false);
    await step();
    expect(got).toEqual([]);
    expect(await step()).toBe(false); // Telegram 30 soniya so'radi.
    clock.now += 31_000;
    while (await step());
    expect(new Set(got)).toEqual(new Set([3, SUPERADMIN]));
    expect(await get(boss, `/api/admin/broadcasts/${id}`)).toMatchObject({ status: 'DONE', sent: 2, failed: 1 });
    expect((await userOf(7)).botBlockedAt).not.toBeNull();
    expect(blocks.id).toBeTruthy();

    for (const expected of [2, 0]) {
      got.length = 0;
      const again = (await fine(post(boss, '/api/admin/broadcasts', { text: 'Yana bitta xabar', segment: { role: 'buyer' } }))).id;
      await fine(post(boss, `/api/admin/broadcasts/${again}/test`));
      await w.db.totpSecret.updateMany({ data: { lastUsedStep: 0n } });
      const secret = await currentCode();
      await fine(post(boss, `/api/admin/broadcasts/${again}/start`, { code: secret }));
      while (await step());
      expect(got).toHaveLength(expected);
    }
    expect(b.id).toBeTruthy();
  });
  async function currentCode() {
    const row = await w.db.totpSecret.findFirstOrThrow();
    return totpAt(base32Decode(decrypt(row.secretEnc, w.deps.config.ENCRYPTION_KEY)), totpStep());
  }

  it("sinov xabari haqiqiysi bilan bir xil: rasm, havola va «o'chirish» tugmasi", async () => {
    const shop = await w.shop(1);
    const { bookId } = await sell(shop);
    const image = (await w.upload(boss, '/api/admin/marketing/images', await w.deps.download('rasm'))).body.id;
    await prepare(0, { imageId: image, target: `book:${bookId}`, text: 'Kitob & <chegirma> @ziyo_kitob' });
    const ad = w.sent.findLast((s) => s.method === 'sendPhoto' && s.payload['chat_id'] === SUPERADMIN)!;
    expect(ad.payload['caption']).toBe('Kitob &amp; &lt;chegirma&gt; @ziyo_kitob');
    expect(ad.payload['reply_markup'].inline_keyboard.flat().map((x: any) => x.callback_data)).toEqual([`b:bk:${bookId}`, 'ads:off']);
    expect(typeof adSender).toBe('function');
    const p = w.person(SUPERADMIN);
    await p.press('ads:off');
    expect(p.toast).toContain('o‘chirildi');
    expect((await userOf(SUPERADMIN)).ads).toBe(false);
  });
});

describe("bosh sahifa, havola va hisobot", () => {
  it("banner, to'plam va reklama havolasi", async () => {
    const shop = await w.shop(1);
    const { bookId, offerId } = await sell(shop);
    await sell(shop, 'Boshqa kitob');
    const image = (await w.upload(boss, '/api/admin/marketing/images', await w.deps.download('rasm'))).body.id;
    expect((await post(boss, '/api/admin/collections', { title: 'Bahor kitoblari', enabled: true, bookIds: [randomUUID()] })).body.error).toBe('err.target');
    await fine(post(boss, '/api/admin/collections', { title: 'Bahor kitoblari', enabled: true, bookIds: [bookId] }));
    const [collection] = await get(boss, '/api/admin/collections');
    await fine(post(boss, '/api/admin/banners', { title: 'Aksiya', imageId: image, target: `collection:${collection.id}`, ad: true, enabled: true }));
    await fine(post(boss, '/api/admin/banners', { title: 'Yashirin', imageId: image, ad: false, enabled: false }));
    const b = await buyer(3);
    const front = await get(b.token, '/api/storefront');
    expect(front.banners.map((x: any) => [x.title, x.ad])).toEqual([['Aksiya', true]]);
    expect(front.collections).toEqual([{ id: collection.id, title: 'Bahor kitoblari' }]);
    expect((await get(b.token, `/api/books?collection=${collection.id}`)).items.map((x: any) => x.id)).toEqual([bookId]);

    await fine(post(boss, '/api/admin/sources', { code: 'insta-1', name: 'Instagram', target: `book:${bookId}` }));
    const fresh = await buyer(5, '/start src_insta-1');
    await put(fresh.token, offerId);
    await buy(fresh.token);
    await b.person.write('/start src_insta-1');
    expect(b.person.screen).toContain('O‘tkan kunlar');
    const [source] = await get(boss, '/api/admin/sources');
    expect(source).toMatchObject({ clicks: 2, users: 1, buyers: 1, orders: 1, turnover: som(50_000), url: 'https://t.me/test_bot?start=src_insta-1' });
  });

  it("analitika, do'kon hisoboti, Excel va kunlik xabarlar", async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId, bookId } = await sell(shop);
    const b = await buyer(3);
    await get(b.token, '/api/books?q=kimyo%2011-sinf');
    await get(b.token, `/api/books/${bookId}`);
    await put(b.token, offerId, 2);
    const [id] = await buy(b.token);
    await complete(shop, id!);
    const stats = await get(boss, '/api/admin/analytics?days=7');
    expect(stats).toMatchObject({ orders: 1, turnover: som(100_000), average: som(100_000), buyers: 1, shops: 1, funnel: { orders: 1, completed: 1 }, regions: [{ region: 'TAS', orders: 1 }] });
    expect(stats.funnel.views).toBeGreaterThan(0);
    expect(stats.notFound.map((n: any) => n.query)).toContain('kimyo 11-sinf');
    const report = await get(shop.token, '/api/trade/report?period=today');
    expect(report).toMatchObject({ orders: 1, revenue: som(100_000), top: [{ title: 'O‘tkan kunlar', count: 2, sum: som(100_000) }] });
    expect(report.wanted.map((x: any) => x.query)).toContain('kimyo 11-sinf');
    await w.db.shopMember.create({ data: { shopId: shop.id, userId: (await buyer(9)).id, role: 'MANAGER' } });
    expect((await w.request(await w.login(9), 'GET', '/api/trade/report')).status).toBe(404);

    await fine(post(shop.token, '/api/trade/report/excel', { period: 'month' }));
    const file = w.sent.findLast((s) => s.method === 'sendDocument')!.payload['document'];
    const sheet = Buffer.from(unzipSync(await file.toRaw())['xl/worksheets/sheet1.xml']!).toString();
    expect(sheet).toContain('100000');

    for (const time of [at(8), at(9.5), at(9.6), at(20), at(21.2), at(21.5)]) await dailyReports(w.db, time);
    await w.deliver();
    expect(sentTo(SUPERADMIN, 'yakuni')).toBe(1);
    expect(sentTo(1, 'Bugungi yakun')).toBe(1);
    await shop.owner.press('s:rep:today');
    expect(shop.owner.screen).toContain('100 000');
    await shop.owner.tap('Excel');
    expect(w.sent.filter((s) => s.method === 'sendDocument')).toHaveLength(2);
  });

  it("marketing huquqi bo'lmagan xodim reklama bo'limini ko'rmaydi", async () => {
    const staff = await buyer(8);
    await w.db.userRole.create({ data: { userId: staff.id, role: 'SUPPORT' } });
    await w.db.staffPermission.create({ data: { userId: staff.id, permission: 'shops.view' } });
    for (const url of ['broadcasts', 'banners', 'collections', 'sources', 'promos', 'analytics', 'targets?q=ab']) expect((await w.request(staff.token, 'GET', `/api/admin/${url}`)).status, url).toBe(404);
    const body: Prisma.InputJsonObject = { text: 'Salom hammaga', segment: {} };
    expect((await post(staff.token, '/api/admin/broadcasts', body)).status).toBe(404);
  });
});
