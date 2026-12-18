import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBook, loadAccess, saveTariffs, scanFraud, updateSettings } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
type Shop = Awaited<ReturnType<World['shop']>>;
const place = { name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  await w.login(SUPERADMIN);
  const access = await superadmin();
  await updateSettings(w.db, access, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567' });
  await saveTariffs(w.db, access, { method: 'BTS', regions: ['TAS'], basePrice: 2_000_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });
});
afterEach(() => w.close());

const superadmin = async () => loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
const sentTo = (id: number, text: string) => w.sent.some((s) => s.payload['chat_id'] === id && String(s.payload['text'] ?? s.payload['caption']).includes(text));
const userId = async (telegramId: number) => (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(telegramId) } })).id;
const quantity = async (offerId: string) => (await w.db.offer.findUniqueOrThrow({ where: { id: offerId } })).quantity;

async function buyer(id: number) {
  const person = w.person(id);
  await person.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(id) }, data: { language: 'uz' } });
  await person.write('/start buyer');
  return { person, token: await w.login(id) };
}
async function sell(shop: Shop, title = 'O‘tkan kunlar', price = 45_000, count = 5) {
  const book = (await w.db.book.findFirst({ where: { title } }))
    ?? (await w.db.$transaction((tx) => createBook(tx, { title, authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null)));
  const { body } = await w.request(shop.token, 'POST', '/api/shop/offers', { bookId: book.id, price: price * 100, quantity: count });
  return { bookId: book.id, offerId: body.offerId as string };
}
async function order(token: string, offerId: string, count = 1, phone = place.phone) {
  expect((await w.request(token, 'PUT', '/api/cart', { offerId, quantity: count })).status).toBe(200);
  const cart = (await w.request(token, 'GET', '/api/cart?region=TAS')).body;
  const shop = cart.shops[0];
  const { status, body } = await w.request(token, 'POST', '/api/checkout', {
    requestId: randomUUID(), ...place, phone, shops: [{ shopId: shop.id, method: 'PICKUP' }], expectedTotal: shop.itemsTotal, consent: true,
  });
  expect(status, JSON.stringify(body)).toBe(200);
  return body.orderIds[0] as string;
}
/** Do'kon egasi havola yaratadi, xodim botda ochadi. */
async function join(shop: Shop, telegramId: number, role: 'MANAGER' | 'CLERK') {
  const { body } = await w.request(shop.token, 'POST', '/api/team/invites', { role });
  const token = /start=team_([\w-]+)$/.exec(body.link)![1]!;
  const person = w.person(telegramId);
  await person.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(telegramId) }, data: { language: 'uz' } });
  await person.write(`/start team_${token}`);
  return { person, token: await w.login(telegramId), invite: token };
}

describe('do‘kon jamoasi', () => {
  it('sotuvchi faqat buyurtma va sotuvni, menejer pul va jamoadan boshqasini ko‘radi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId } = await sell(shop);
    const clerk = await join(shop, 2, 'CLERK');
    expect(sentTo(2, 'jamoasiga qo‘shildingiz')).toBe(true);
    expect(clerk.person.screen).toContain('Sotuvchi');
    const me = (await w.request(clerk.token, 'GET', '/api/me')).body;
    expect([me.shop.name, me.role]).toEqual(['Ziyo', 'CLERK']);
    await w.deliver();
    expect(sentTo(1, 'jamoaga qo‘shildi')).toBe(true);

    expect((await w.request(clerk.token, 'GET', '/api/trade/orders?page=0')).status).toBe(200);
    expect((await w.request(clerk.token, 'POST', '/api/trade/sale', { offerId, quantity: 1 })).status).toBe(200);
    expect(await quantity(offerId)).toBe(4);
    for (const url of ['/api/shop/offers?page=0', '/api/trade/report?period=today', '/api/team', '/api/branches', '/api/api-tokens'])
      expect((await w.request(clerk.token, 'GET', url)).status, url).toBe(404);
    // Xodim o'z do'konidan buyurtma qila olmaydi.
    expect((await w.request(clerk.token, 'PUT', '/api/cart', { offerId, quantity: 1 })).body.error).toBe('err.ownShop');

    const manager = await join(shop, 3, 'MANAGER');
    expect((await w.request(manager.token, 'GET', '/api/shop/offers?page=0')).status).toBe(200);
    expect((await w.request(manager.token, 'GET', '/api/branches')).status).toBe(200);
    for (const url of ['/api/trade/report?period=today', '/api/team', '/api/api-tokens', '/api/trade/money'])
      expect((await w.request(manager.token, 'GET', url)).status, url).toBe(404);

    // Havola bir marta ishlaydi, boshqa do'kon xodimi ikkinchi do'konga qo'shilmaydi.
    const again = w.person(4);
    await again.write('/start');
    await again.write(`/start team_${clerk.invite}`);
    expect(sentTo(4, 'muddati tugagan')).toBe(true);
    const other = await w.shop(5, 'Boshqa');
    const { body } = await w.request(other.token, 'POST', '/api/team/invites', { role: 'CLERK' });
    await clerk.person.write(`/start team_${/team_([\w-]+)$/.exec(body.link)![1]}`);
    expect(sentTo(2, 'boshqa do‘konda ishlaysiz')).toBe(true);

    const team = (await w.request(shop.token, 'GET', '/api/team')).body;
    expect(team.members.map((m: { role: string }) => m.role).sort()).toEqual(['CLERK', 'MANAGER', 'OWNER']);
    const clerkId = await userId(2);
    expect((await w.request(shop.token, 'PUT', `/api/team/${clerkId}`, { role: 'MANAGER' })).status).toBe(200);
    expect((await w.request(clerk.token, 'GET', '/api/shop/offers?page=0')).status).toBe(200);
    expect((await w.request(shop.token, 'POST', `/api/team/${clerkId}/remove`)).status).toBe(200);
    expect((await w.request(clerk.token, 'GET', '/api/trade/orders?page=0')).body.total).toBe(0);
    expect((await w.request(clerk.token, 'GET', '/api/me')).body.role).toBeNull();
    // Egasini chiqarib bo'lmaydi, menejer jamoani boshqara olmaydi.
    expect((await w.request(manager.token, 'POST', `/api/team/${await userId(1)}/remove`)).status).toBe(404);
    expect(await w.db.auditLog.count({ where: { action: { startsWith: 'team.' } } })).toBeGreaterThanOrEqual(4);
  });

  it('xodim botdan o‘zi chiqib ketadi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const clerk = await join(shop, 2, 'CLERK');
    await clerk.person.tap('Jamoadan chiqish');
    await clerk.person.tap('Ha, chiqaman');
    expect(await w.db.shopMember.count({ where: { userId: await userId(2) } })).toBe(0);
    await w.deliver();
    expect(sentTo(1, 'jamoadan chiqdi')).toBe(true);
  });
});

describe('filiallar', () => {
  it('har filialda alohida son, ko‘chirish, filialdan sotish, buyurtmada taqsimlash', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId } = await sell(shop, 'O‘tkan kunlar', 45_000, 2);
    expect((await w.request(shop.token, 'POST', '/api/branches', { name: 'Chilonzor filiali', region: 'TAS', address: 'Bunyodkor 1', latitude: 41.28, longitude: 69.2 })).status).toBe(200);
    const branches = (await w.request(shop.token, 'GET', '/api/branches')).body;
    const main = branches.find((b: { isDefault: boolean }) => b.isDefault);
    const second = branches.find((b: { isDefault: boolean }) => !b.isDefault);
    expect(main.quantity).toBe(2);

    expect((await w.request(shop.token, 'PUT', `/api/offers/${offerId}/branches`, { branchId: second.id, quantity: 3 })).status).toBe(200);
    expect(await quantity(offerId)).toBe(5);
    expect((await w.request(shop.token, 'POST', `/api/offers/${offerId}/move`, { from: main.id, to: second.id, quantity: 5 })).body.error).toBe('err.branchStock');
    expect((await w.request(shop.token, 'POST', `/api/offers/${offerId}/move`, { from: main.id, to: second.id, quantity: 1 })).status).toBe(200);
    expect(await quantity(offerId)).toBe(5);
    const rows = (await w.request(shop.token, 'GET', `/api/offers/${offerId}/branches`)).body;
    expect(rows.map((r: { quantity: number }) => r.quantity)).toEqual([1, 4]);

    expect((await w.request(shop.token, 'POST', '/api/sale/branch', { offerId, quantity: 1, branchId: second.id })).body.left).toBe(4);
    // Buyurtma: asosiy filialda 1 ta, qolgani ikkinchi filialdan olinadi.
    const b = await buyer(2);
    await order(b.token, offerId, 3);
    const after = (await w.request(shop.token, 'GET', `/api/offers/${offerId}/branches`)).body;
    expect(after.map((r: { quantity: number }) => r.quantity)).toEqual([0, 1]);
    expect(await quantity(offerId)).toBe(1);

    expect((await w.request(shop.token, 'POST', `/api/branches/${main.id}/remove`)).body.error).toBe('err.branchMain');
    expect((await w.request(shop.token, 'POST', `/api/branches/${second.id}/remove`)).body.error).toBe('err.branchNotEmpty');
    await w.request(shop.token, 'PUT', `/api/offers/${offerId}/branches`, { branchId: second.id, quantity: 0 });
    expect((await w.request(shop.token, 'POST', `/api/branches/${second.id}/remove`)).status).toBe(200);
    expect((await w.request(shop.token, 'GET', '/api/branches')).body).toHaveLength(1);
    // Yopilgan filialning harakatlar tarixi saqlanadi.
    expect(await w.db.stockMovement.count({ where: { branchId: second.id } })).toBeGreaterThan(0);
    const reasons = (await w.db.stockMovement.findMany({ where: { offerId }, select: { reason: true } })).map((m) => m.reason);
    expect(reasons).toContain('TRANSFER');

    // Xaridor do'kon sahifasida filiallarni ko'radi (yopilgani chiqmaydi).
    expect((await w.request(b.token, 'GET', `/api/shops/${shop.id}/branches`)).body).toEqual([]);
  });

  it('do‘kon tasdiqlagan og‘irlik yetkazish narxiga kiradi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    await w.request(b.token, 'PUT', '/api/cart', { offerId, quantity: 1 });
    const fee = async () => (await w.request(b.token, 'GET', '/api/cart?region=TAS')).body.shops[0].options.find((o: { method: string }) => o.method === 'BTS').fee;
    expect(await fee()).toBe(2_000_000);
    expect((await w.request(shop.token, 'PATCH', `/api/shop/offers/${offerId}`, { weightGrams: 2500 })).body.weightGrams).toBe(2500);
    expect(await fee()).toBe(3_000_000);
    expect((await w.request(shop.token, 'PATCH', `/api/shop/offers/${offerId}`, { weightGrams: 5 })).status).toBe(400);
  });
});

describe('bloklash va signallar', () => {
  it('superadmin sabab va muddat bilan bloklaydi, xaridor sababni ko‘radi', async () => {
    const boss = await w.login(SUPERADMIN);
    const b = await buyer(2);
    const id = await userId(2);
    const found = (await w.request(boss, 'GET', '/api/admin/users?q=2&page=0')).body;
    expect(found.items.some((u: { id: string }) => u.id === id)).toBe(true);

    expect((await w.request(boss, 'POST', `/api/admin/users/${id}/block`, { days: 7, reason: 'Soxta buyurtmalar' })).status).toBe(200);
    expect((await w.request(b.token, 'GET', '/api/me')).status).toBe(401);
    const fresh = await w.login(2);
    const denied = await w.request(fresh, 'GET', '/api/me');
    expect(denied.status).toBe(403);
    expect(denied.body.message).toContain('Soxta buyurtmalar');
    await b.person.write('kitob');
    expect(sentTo(2, 'Soxta buyurtmalar')).toBe(true);

    const card = (await w.request(boss, 'GET', `/api/admin/users/${id}`)).body;
    expect([card.blockReason, card.forever]).toEqual(['Soxta buyurtmalar', false]);
    expect((await w.request(boss, 'POST', `/api/admin/users/${id}/unblock`)).status).toBe(200);
    expect((await w.request(fresh, 'GET', '/api/me')).status).toBe(200);
    await w.deliver();
    expect(sentTo(2, 'cheklov olib tashlandi')).toBe(true);
    // Xodim va superadminning o'zi bloklanmaydi.
    expect((await w.request(boss, 'POST', `/api/admin/users/${await userId(SUPERADMIN)}/block`, { days: 0, reason: 'Sinov uchun' })).body.error).toBe('err.blockStaff');
    // Huquqi yo'q odam bu bo'limni ko'rmaydi.
    expect((await w.request(fresh, 'GET', '/api/admin/users?q=&page=0')).status).toBe(404);
    expect(await w.db.auditLog.count({ where: { action: { in: ['user.block', 'user.unblock'] } } })).toBe(2);
  });

  it('shubhali holat signal bo‘ladi, bir marta yoziladi, hech kim avtomatik bloklanmaydi', async () => {
    const boss = await w.login(SUPERADMIN);
    const shop = await w.shop(1, 'Ziyo');
    const { offerId } = await sell(shop, 'O‘tkan kunlar', 45_000, 10);
    const buyers = [await buyer(2), await buyer(3), await buyer(4)];
    for (const b of buyers) await order(b.token, offerId, 1, '+998 93 111 22 33');
    // Buyurtma qilgan odam keyin shu do'konga xodim bo'ladi.
    await join(shop, 2, 'CLERK');
    expect(await scanFraud(w.db)).toBe(2);
    expect(await scanFraud(w.db)).toBe(0);
    await w.deliver();
    expect(sentTo(SUPERADMIN, 'shubhali holatlar: 2')).toBe(true);
    const list = (await w.request(boss, 'GET', '/api/admin/signals?all=0&page=0')).body;
    expect(list.items.map((s: { kind: string }) => s.kind).sort()).toEqual(['selfOrder', 'sharedPhone']);
    expect(JSON.stringify(list)).not.toContain('111 22 33');
    expect((await w.request(boss, 'POST', `/api/admin/signals/${list.items[0].id}/seen`)).status).toBe(200);
    expect((await w.request(boss, 'GET', '/api/admin/signals?all=0&page=0')).body.total).toBe(1);
    expect(await w.db.user.count({ where: { blockedUntil: { not: null } } })).toBe(0);

    const metrics = (await w.request(boss, 'GET', `/api/admin/shops/${shop.id}/metrics`)).body;
    expect([metrics.orders, metrics.team, metrics.branches, metrics.signals]).toEqual([3, 2, 1, 1]);
  });
});

describe('AI yordamchi', () => {
  async function enable() {
    await updateSettings(w.db, await superadmin(), { aiEnabled: true });
  }

  it('kalitsiz yoki o‘chiq bo‘lsa yashirin, qolgan tizim ishlaydi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    await sell(shop);
    const b = await buyer(2);
    expect((await w.request(b.token, 'GET', '/api/me')).body.ai).toBe(false);
    expect((await w.request(b.token, 'POST', '/api/ai/pick', { q: 'qiziqarli kitob' })).status).toBe(404);
    await enable();
    w.deps.ai = null;
    expect((await w.request(b.token, 'GET', '/api/me')).body.ai).toBe(false);
    expect((await w.request(b.token, 'POST', '/api/ai/pick', { q: 'qiziqarli kitob' })).status).toBe(404);
    await b.person.write('/start buyer');
    expect(b.person.buttons.some((x) => x.text.includes('AI'))).toBe(false);
    expect((await w.request(b.token, 'GET', '/api/books?q=otkan&page=0')).body.total).toBe(1);
    expect(w.ai.calls).toHaveLength(0);
  });

  it('faqat sotuvdagi kitobni tavsiya qiladi, narx bazadan, shaxsiy ma’lumot yuborilmaydi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    await sell(shop, 'O‘tkan kunlar', 45_000);
    await sell(shop, 'Mehrobdan chayon', 90_000);
    await sell(shop, 'Kecha va kunduz', 40_000, 0);
    await enable();
    const b = await buyer(2);
    expect((await w.request(b.token, 'GET', '/api/me')).body.ai).toBe(true);
    await b.person.write('/start buyer');
    expect(b.person.buttons.some((x) => x.text.includes('AI maslahatchi'))).toBe(true);

    w.ai.replies.push({ keywords: ['roman'], categories: ['fiction', 'yoq'], maxPrice: 60_000 }, { picks: [{ n: 1, reason: 'Klassik roman' }, { n: 7, reason: 'yo‘q kitob' }, { n: 1, reason: 'takror' }] });
    const { status, body } = await w.request(b.token, 'POST', '/api/ai/pick', { q: '10 yoshli qizimga qiziqarli kitob, 60 ming so‘mgacha' });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toHaveLength(1);
    expect([body[0].title, body[0].price, body[0].reason]).toEqual(['O‘tkan kunlar', 4_500_000, 'Klassik roman']);
    const list = w.ai.calls[1]!.prompt;
    expect(list).toContain('O‘tkan kunlar');
    expect(list).not.toContain('Mehrobdan chayon');
    expect(list).not.toContain('Kecha va kunduz');
    const sentText = JSON.stringify(w.ai.calls);
    for (const secret of ['Aziza', String(2), place.phone]) expect(sentText.includes(`"${secret}"`) || sentText.includes(place.phone)).toBe(false);
    expect(await w.db.order.count()).toBe(0);
    expect(await w.db.cartItem.count()).toBe(0);
    expect(await w.db.aiUsage.count()).toBe(2);

    // Model rad etsa yoki javob buzuq bo'lsa, tushunarli xato.
    w.ai.replies.push({ keywords: [], categories: [], maxPrice: null });
    expect((await w.request(b.token, 'POST', '/api/ai/pick', { q: 'nimadir' })).body.error).toBe('err.aiNone');
  });

  it('kunlik limit va oylik chegara', async () => {
    const shop = await w.shop(1, 'Ziyo');
    await sell(shop);
    await enable();
    await updateSettings(w.db, await superadmin(), { aiDailyLimit: 1 });
    const b = await buyer(2);
    w.ai.replies.push({ keywords: [], categories: [], maxPrice: null }, { picks: [] });
    expect((await w.request(b.token, 'POST', '/api/ai/pick', { q: 'roman kerak' })).body).toEqual([]);
    expect((await w.request(b.token, 'POST', '/api/ai/pick', { q: 'roman kerak' })).body.error).toBe('err.aiDaily');

    const other = await buyer(3);
    await w.db.aiUsage.create({ data: { userId: await userId(3), kind: 'pick.filters', inputTokens: 0, outputTokens: 0, costMicros: 20_000_000n } });
    const blocked = await w.request(other.token, 'POST', '/api/ai/pick', { q: 'roman kerak' });
    expect([blocked.status, blocked.body.error]).toEqual([429, 'err.aiBudget']);
    expect((await w.request(other.token, 'GET', '/api/books?q=otkan&page=0')).status).toBe(200);
  });

  it('sotuvchiga tavsif va post qoralamasi: saqlanmaydi, sotuvchi o‘zi tasdiqlaydi', async () => {
    const shop = await w.shop(1, 'Ziyo');
    await sell(shop);
    await enable();
    w.ai.replies.push({ text: 'Mustaqillik davri romani.' });
    const draft = await w.request(shop.token, 'POST', '/api/ai/draft', { kind: 'description', title: 'O‘tkan kunlar', authors: ['Abdulla Qodiriy'], categoryId: 'fiction', year: 1926, pages: 400, description: null });
    expect(draft.body).toEqual({ text: 'Mustaqillik davri romani.' });
    expect((await w.db.book.findFirstOrThrow({ where: { title: 'O‘tkan kunlar' } })).description).toBeNull();
    const b = await buyer(2);
    expect((await w.request(b.token, 'POST', '/api/ai/draft', { kind: 'description', title: 'X', authors: [], categoryId: 'fiction', year: null, pages: null, description: null })).status).toBe(404);
  });
});

describe('tashqi API', () => {
  it('kalit bilan narx va qoldiq, buyurtmalar shaxsiy ma’lumotsiz; bekor qilinsa yoki o‘chirilsa 401', async () => {
    const shop = await w.shop(1, 'Ziyo');
    const { offerId } = await sell(shop);
    const b = await buyer(2);
    await order(b.token, offerId, 2);
    const created = (await w.request(shop.token, 'POST', '/api/api-tokens', { name: '1C kassa' })).body;
    expect(created.token).toMatch(/^kb_/);
    expect(await w.db.apiToken.count({ where: { tokenHash: created.token } })).toBe(0);

    const offers = await w.request(created.token, 'GET', '/v1/offers');
    expect(offers.status).toBe(200);
    expect(offers.body.items[0]).toMatchObject({ id: offerId, quantity: 3, price: 4_500_000 });
    expect((await w.request(created.token, 'PATCH', `/v1/offers/${offerId}`, { quantity: 10, price: 5_000_000 })).status).toBe(200);
    expect(await quantity(offerId)).toBe(10);
    expect(await w.db.stockMovement.count({ where: { offerId, reason: 'API' } })).toBe(1);
    expect((await w.request(created.token, 'PATCH', `/v1/offers/${offerId}`, { quantity: -1 })).status).toBe(400);

    const orders = (await w.request(created.token, 'GET', '/v1/orders?status=NEW')).body;
    expect(orders.total).toBe(1);
    expect(JSON.stringify(orders)).not.toContain('Aziza');
    expect(JSON.stringify(orders)).not.toContain('45 67');

    // Kalit faqat /v1 da, ilova sessiyasi esa /v1 da ishlamaydi.
    expect((await w.request(created.token, 'GET', '/api/me')).status).toBe(401);
    expect((await w.request(shop.token, 'GET', '/v1/offers')).status).toBe(401);
    // Boshqa do'konning kitobiga tegolmaydi.
    const other = await w.shop(3, 'Boshqa');
    const foreign = await sell(other, 'Boshqa kitob');
    expect((await w.request(created.token, 'PATCH', `/v1/offers/${foreign.offerId}`, { quantity: 1 })).status).toBe(404);

    await updateSettings(w.db, await superadmin(), { apiEnabled: false });
    expect((await w.request(created.token, 'GET', '/v1/offers')).status).toBe(401);
    expect((await w.request(shop.token, 'GET', '/api/shop/offers?page=0')).status).toBe(200);
    await updateSettings(w.db, await superadmin(), { apiEnabled: true });
    expect((await w.request(shop.token, 'POST', `/api/api-tokens/${created.id}/revoke`)).status).toBe(200);
    expect((await w.request(created.token, 'GET', '/v1/offers')).status).toBe(401);
    expect((await w.request(b.token, 'POST', '/api/api-tokens', { name: 'begona' })).status).toBe(404);

    const doc = await w.app.inject({ method: 'GET', url: '/v1/openapi.json' });
    expect(Object.keys(doc.json().paths).sort()).toEqual(['/v1/offers', '/v1/offers/{id}', '/v1/orders']);
  });
});

describe('“Topib bering” sozlamasi', () => {
  it('xabarni o‘chirgan do‘konga so‘rov kelmaydi, ro‘yxat ochiq qoladi', async () => {
    const quiet = await w.shop(1, 'Jim');
    const loud = await w.shop(3, 'Ochiq');
    expect((await w.request(quiet.token, 'PUT', '/api/shop-prefs', { requestMode: 'off' })).status).toBe(200);
    expect((await w.request(quiet.token, 'GET', '/api/shop-prefs')).body.requestMode).toBe('off');
    const b = await buyer(2);
    expect((await w.request(b.token, 'POST', '/api/requests', { title: 'Sariq devni minib', region: 'TAS' })).status).toBe(200);
    await w.deliver();
    expect(sentTo(3, 'Sariq devni minib')).toBe(true);
    expect(sentTo(1, 'Sariq devni minib')).toBe(false);
    expect((await w.request(quiet.token, 'GET', '/api/trade/requests?page=0')).body.total).toBe(1);
    void loud;
  });
});
