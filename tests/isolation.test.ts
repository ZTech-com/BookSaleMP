// Do'konlar bir-biridan ajralgan: A do'kon egasi va xodimi B do'konning hech narsasini ko'ra olmaydi va o'zgartira olmaydi.
// Do'kon ID si ilovadan olinmaydi, server uni foydalanuvchining a'zoligidan topadi. Shuning uchun bu yerda B ning
// narsalariga URL dagi ID orqali to'g'ridan-to'g'ri murojaat qilib ko'riladi.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBook, loadAccess, saveTariffs, updateSettings } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
type Shop = Awaited<ReturnType<World['shop']>>;
let A: Shop;
let B: Shop;
/** B do'konga tegishli narsalar. */
const b = { offerId: '', orderId: '', branchId: '', tokenId: '', memberId: '', bookId: '' };

const place = { name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  const boss = await loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
  await updateSettings(w.db, boss, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567' });
  await saveTariffs(w.db, boss, { method: 'BTS', regions: ['TAS'], basePrice: 2_000_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });

  A = await w.shop(1, 'A do‘kon');
  B = await w.shop(3, 'B do‘kon');
  const book = await w.db.$transaction((tx) => createBook(tx, { title: 'O‘tkan kunlar', authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null));
  b.bookId = book.id;
  await w.request(A.token, 'POST', '/api/shop/offers', { bookId: book.id, price: 4_000_000, quantity: 2 });
  b.offerId = (await w.request(B.token, 'POST', '/api/shop/offers', { bookId: book.id, price: 4_500_000, quantity: 3 })).body.offerId;

  // Xaridor B dan buyurtma beradi.
  const buyer = w.person(5);
  await buyer.write('/start');
  await w.db.user.updateMany({ where: { telegramId: 5n }, data: { language: 'uz' } });
  const token = await w.login(5);
  await w.request(token, 'PUT', '/api/cart', { offerId: b.offerId, quantity: 1 });
  const cart = (await w.request(token, 'GET', '/api/cart?region=TAS')).body;
  const shop = cart.shops.find((s: any) => s.id === B.id);
  const fee = shop.options.find((o: any) => o.method === 'PICKUP').fee;
  const placed = await w.request(token, 'POST', '/api/checkout', { requestId: randomUUID(), ...place, shops: [{ shopId: B.id, method: 'PICKUP' }], expectedTotal: shop.itemsTotal + fee, consent: true });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  b.orderId = placed.body.orderIds[0];

  await w.request(B.token, 'POST', '/api/branches', { name: 'B filiali', region: 'TAS', address: 'Bunyodkor 1', latitude: 41.28, longitude: 69.2 });
  b.branchId = (await w.request(B.token, 'GET', '/api/branches')).body.find((x: any) => !x.isDefault).id;
  const made = await w.request(B.token, 'POST', '/api/api-tokens', { name: 'B kaliti' });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  b.tokenId = made.body.id;
  const invite = (await w.request(B.token, 'POST', '/api/team/invites', { role: 'CLERK' })).body.link as string;
  const clerk = w.person(7);
  await clerk.write('/start');
  await w.db.user.updateMany({ where: { telegramId: 7n }, data: { language: 'uz' } });
  await clerk.write(`/start team_${/start=team_([\w-]+)$/.exec(invite)![1]}`);
  b.memberId = (await w.db.shopMember.findFirstOrThrow({ where: { shopId: B.id, role: 'CLERK' } })).userId;
});
afterEach(() => w.close());

/** Rad etildi: 2xx emas. Narsa borligi ham bilinmasligi uchun odatda 404. */
const refused = (r: { status: number; body: any }, what: string) => {
  expect(r.status, `${what}: ${JSON.stringify(r.body)}`).toBeGreaterThanOrEqual(400);
};

describe('do‘konlar orasida ma’lumot aralashmaydi', () => {
  it('1-2. A ning ro‘yxatlarida B ning kitobi va buyurtmasi yo‘q, B ning buyurtmasini ID orqali ham ocholmaydi', async () => {
    const offers = (await w.request(A.token, 'GET', '/api/shop/offers?page=0')).body.items;
    expect(offers.map((o: any) => o.id)).not.toContain(b.offerId);
    const orders = (await w.request(A.token, 'GET', '/api/trade/orders?page=0')).body.items;
    expect(orders.map((o: any) => o.id)).not.toContain(b.orderId);
    refused(await w.request(A.token, 'GET', `/api/trade/orders/${b.orderId}`), 'buyurtma');
    refused(await w.request(A.token, 'GET', `/api/trade/orders/${b.orderId}/receipt`), 'chek');
    refused(await w.request(A.token, 'GET', `/api/shop/offers/${b.offerId}`), 'kitob kartasi');
  });

  it('3. A B ning xaridorini (buyurtma, ism, telefon) ko‘rmaydi', async () => {
    const text = JSON.stringify((await w.request(A.token, 'GET', '/api/trade/orders?page=0')).body);
    expect(text).not.toContain('Aziza');
    expect(text).not.toContain('123 45 67');
  });

  it('4. A ning moliya va hisobotida B ning savdosi yo‘q', async () => {
    const report = await w.request(A.token, 'GET', '/api/trade/report?period=month');
    expect(report.status).toBe(200);
    expect(JSON.stringify(report.body)).not.toContain('O‘tkan kunlar');
    const money = await w.request(A.token, 'GET', '/api/trade/money');
    expect(money.status).toBe(200);
    expect(JSON.stringify(money.body)).not.toContain(b.orderId);
  });

  it('5. A B ning qoldig‘i, narxi va buyurtma holatini o‘zgartira olmaydi', async () => {
    refused(await w.request(A.token, 'PATCH', `/api/shop/offers/${b.offerId}`, { price: 100, quantity: 99 }), 'narx/qoldiq');
    refused(await w.request(A.token, 'POST', `/api/shop/offers/${b.offerId}/step`, { delta: 1 }), 'qoldiq +1');
    refused(await w.request(A.token, 'POST', `/api/shop/offers/${b.offerId}/archive`, {}), 'arxivlash');
    refused(await w.request(A.token, 'PATCH', `/api/offers/${b.offerId}`, { quantity: 99 }), 'filial qoldig‘i');
    refused(await w.request(A.token, 'PUT', `/api/offers/${b.offerId}/branches`, { items: [] }), 'filiallarga bo‘lish');
    refused(await w.request(A.token, 'POST', `/api/offers/${b.offerId}/move`, { fromBranchId: b.branchId, toBranchId: b.branchId, quantity: 1 }), 'ko‘chirish');
    refused(await w.request(A.token, 'POST', `/api/trade/orders/${b.orderId}/move`, { to: 'ASSEMBLING' }), 'buyurtma holati');
    refused(await w.request(A.token, 'POST', `/api/trade/orders/${b.orderId}/reject`, { code: 'no_stock' }), 'rad etish');
    const offer = await w.db.offer.findUniqueOrThrow({ where: { id: b.offerId } });
    expect([offer.quantity, Number(offer.price), offer.archivedAt]).toEqual([2, 4_500_000, null]);
    expect((await w.db.order.findUniqueOrThrow({ where: { id: b.orderId } })).status).toBe('NEW');
  });

  it('6. A B ning hujjatini, filialini, kalitini va xodimini ochmaydi va o‘chirmaydi', async () => {
    refused(await w.request(A.token, 'GET', `/api/admin/shops/${B.id}/certificate`), 'guvohnoma');
    refused(await w.request(A.token, 'PUT', `/api/branches/${b.branchId}`, { name: 'Buzildi', region: 'TAS', address: 'Bunyodkor 1', latitude: 41.28, longitude: 69.2 }), 'filial');
    refused(await w.request(A.token, 'POST', `/api/branches/${b.branchId}/remove`), 'filialni o‘chirish');
    refused(await w.request(A.token, 'POST', `/api/api-tokens/${b.tokenId}/revoke`), 'API kalit');
    refused(await w.request(A.token, 'PUT', `/api/team/${b.memberId}`, { role: 'MANAGER' }), 'xodim roli');
    refused(await w.request(A.token, 'POST', `/api/team/${b.memberId}/remove`), 'xodimni chiqarish');
    expect((await w.request(A.token, 'GET', '/api/team')).body.members?.map((m: any) => m.id) ?? []).not.toContain(b.memberId);
    expect(await w.db.branch.findUniqueOrThrow({ where: { id: b.branchId } })).toMatchObject({ name: 'B filiali', archivedAt: null });
    expect(await w.db.apiToken.findUniqueOrThrow({ where: { id: b.tokenId } })).toMatchObject({ revokedAt: null });
    expect(await w.db.shopMember.findFirstOrThrow({ where: { shopId: B.id, userId: b.memberId } })).toMatchObject({ role: 'CLERK' });
  });

  it('7. B ning xodimi A ga kira olmaydi, A ning kitoblarini ko‘rmaydi', async () => {
    const clerk = await w.login(7);
    const offers = (await w.request(clerk, 'GET', '/api/shop/offers?page=0')).body.items ?? [];
    const aOffer = await w.db.offer.findFirstOrThrow({ where: { shopId: A.id } });
    expect(offers.map((o: any) => o.id)).not.toContain(aOffer.id);
    refused(await w.request(clerk, 'PATCH', `/api/shop/offers/${aOffer.id}`, { quantity: 99 }), 'A ning qoldig‘i');
  });

  it('8. superadmin umumiy boshqaruvda ikkala do‘konni ham ko‘radi', async () => {
    const boss = await w.login(SUPERADMIN);
    const shops = (await w.request(boss, 'GET', '/api/admin/shops?page=0')).body.items.map((s: any) => s.id);
    expect(shops).toEqual(expect.arrayContaining([A.id, B.id]));
    expect((await w.request(boss, 'GET', `/api/admin/orders/${b.orderId}`)).status).toBe(200);
  });
});
