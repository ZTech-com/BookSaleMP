// Do'kon bosh sahifasi: bugungi raqamlar, ishga tushirish qadamlari, xaridorlar ro'yxati.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBook, loadAccess, saveTariffs, updateSettings } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
let shop: Awaited<ReturnType<World['shop']>>;
const place = { name: 'Aziza Karimova', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  const boss = await loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
  await updateSettings(w.db, boss, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567' });
  await saveTariffs(w.db, boss, { method: 'BTS', regions: ['TAS'], basePrice: 2_000_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });
  shop = await w.shop(1, 'Ziyo');
});
afterEach(() => w.close());

async function offer(title: string, quantity: number) {
  const book = await w.db.$transaction((tx) => createBook(tx, { title, authors: ['Muallif'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null));
  return (await w.request(shop.token, 'POST', '/api/shop/offers', { bookId: book.id, price: 5_000_000, quantity })).body.offerId as string;
}
async function buy(id: number, offerId: string) {
  await w.person(id).write('/start');
  const token = await w.login(id);
  await w.request(token, 'PUT', '/api/cart', { offerId, quantity: 1 });
  const cart = (await w.request(token, 'GET', '/api/cart?region=TAS')).body;
  const s = cart.shops[0];
  const fee = s.options.find((o: any) => o.method === 'PICKUP').fee;
  const r = await w.request(token, 'POST', '/api/checkout', { requestId: randomUUID(), ...place, name: `Xaridor ${id}`, shops: [{ shopId: s.id, method: 'PICKUP' }], expectedTotal: s.itemsTotal + fee, consent: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

describe('do‘kon bosh sahifasi', () => {
  it('yangi do‘kon: qadamlar ko‘rinadi, birinchi kitobdan keyin belgilanadi', async () => {
    let r = (await w.request(shop.token, 'GET', '/api/workspace')).body;
    expect(r).toMatchObject({ role: 'OWNER', orders: 0, revenue: 0, waiting: 0, offers: 0 });
    expect(r.steps.map((s: any) => [s.key, s.done])).toEqual([['book', false], ['tenBooks', false], ['channel', false], ['payment', false]]);
    await offer('Birinchi', 3);
    r = (await w.request(shop.token, 'GET', '/api/workspace')).body;
    expect(r.steps[0].done).toBe(true);
    expect(r.offers).toBe(1);
  });

  it('bugungi buyurtma, kutayotgan, tugagan va 1 dona qolgan kitoblar sanaladi', async () => {
    const a = await offer('Oxirgisi', 1);
    const b = await offer('Ikkita', 2);
    await buy(5, a);
    await buy(6, b);
    const r = (await w.request(shop.token, 'GET', '/api/workspace')).body;
    expect(r).toMatchObject({ orders: 2, waiting: 2, soldOut: 1, lastOne: 1 });
    expect(r.revenue).toBe(10_000_000);
  });

  it('xaridorlar: faqat egasi ko‘radi, eng ko‘p xarid qilgan birinchi', async () => {
    const a = await offer('Bir', 5);
    await buy(5, a);
    await buy(5, a);
    await buy(6, a);
    const r = (await w.request(shop.token, 'GET', '/api/customers?page=0')).body;
    expect(r.total).toBe(2);
    expect(r.items[0]).toMatchObject({ name: 'Xaridor 5', orders: 2, spent: 10_000_000, phone: '+998901234567' });
    const stranger = await w.login(9);
    expect((await w.request(stranger, 'GET', '/api/customers?page=0')).status).toBe(404);
    expect((await w.request(stranger, 'GET', '/api/workspace')).status).toBe(404);
  });

  it('boshqa do‘konning raqamlari aralashmaydi', async () => {
    const other = await w.shop(3, 'Boshqa');
    const a = await offer('Bir', 5);
    await buy(5, a);
    const r = (await w.request(other.token, 'GET', '/api/workspace')).body;
    expect(r).toMatchObject({ orders: 0, waiting: 0, offers: 0 });
    expect((await w.request(other.token, 'GET', '/api/customers?page=0')).body.total).toBe(0);
  });
});

describe('egasi xodimlarga huquq beradi', () => {
  async function join(telegramId: number, role: 'MANAGER' | 'CLERK') {
    const link = (await w.request(shop.token, 'POST', '/api/team/invites', { role })).body.link as string;
    const person = w.person(telegramId);
    await person.write('/start');
    await w.db.user.updateMany({ where: { telegramId: BigInt(telegramId) }, data: { language: 'uz' } });
    await person.write(`/start team_${/start=team_([\w-]+)$/.exec(link)![1]}`);
    return w.login(telegramId);
  }

  it('odatda: menejer hisobot va aksiyani, sotuvchi kitobni ko‘rmaydi; huquq berilgach ochiladi; olib qo‘yilsa yopiladi', async () => {
    const manager = await join(20, 'MANAGER');
    const clerk = await join(21, 'CLERK');
    const a = await offer('Bir', 5);
    expect((await w.request(manager, 'GET', '/api/trade/report?period=today')).status).toBe(404);
    expect((await w.request(manager, 'GET', '/api/trade/promos')).status).toBe(404);
    expect((await w.request(manager, 'GET', '/api/customers?page=0')).status).toBe(404);
    expect((await w.request(manager, 'GET', '/api/workspace')).body.revenue).toBeNull();
    expect((await w.request(clerk, 'PATCH', `/api/shop/offers/${a}`, { price: 6_000_000, quantity: 5 })).status).toBe(404);

    // Faqat egasi huquq beradi.
    expect((await w.request(manager, 'PUT', '/api/team-rights', { rights: ['managerReports'] })).status).toBe(404);
    expect((await w.request(shop.token, 'PUT', '/api/team-rights', { rights: ['managerReports', 'managerPromos', 'clerkCatalog'] })).status).toBe(200);
    expect((await w.request(shop.token, 'GET', '/api/team')).body.rights).toEqual(['managerReports', 'managerPromos', 'clerkCatalog']);
    expect((await w.request(manager, 'GET', '/api/trade/report?period=today')).status).toBe(200);
    expect((await w.request(manager, 'GET', '/api/trade/promos')).status).toBe(200);
    expect((await w.request(manager, 'GET', '/api/customers?page=0')).status).toBe(200);
    expect((await w.request(clerk, 'PATCH', `/api/shop/offers/${a}`, { price: 6_000_000, quantity: 5 })).status).toBe(200);
    // Sotuvchiga menejer huquqi o'tmaydi, pul va jamoa baribir faqat egasida.
    expect((await w.request(clerk, 'GET', '/api/trade/report?period=today')).status).toBe(404);
    expect((await w.request(manager, 'GET', '/api/trade/money')).status).toBe(404);
    expect((await w.request(manager, 'GET', '/api/team')).status).toBe(404);

    expect((await w.request(shop.token, 'PUT', '/api/team-rights', { rights: [] })).status).toBe(200);
    expect((await w.request(manager, 'GET', '/api/trade/report?period=today')).status).toBe(404);
    expect((await w.request(clerk, 'PATCH', `/api/shop/offers/${a}`, { price: 6_000_000, quantity: 5 })).status).toBe(404);
    expect(await w.db.auditLog.count({ where: { action: 'team.rights' } })).toBe(2);
  });

  it('bildirishnoma o‘chirilsa, kechki yakun kelmaydi; /me da ko‘rinadi', async () => {
    expect((await w.request(shop.token, 'PUT', '/api/me/muted', { muted: ['daily', 'stock'] })).status).toBe(200);
    expect((await w.request(shop.token, 'GET', '/api/me')).body.muted).toEqual(['daily', 'stock']);
    const { audible } = await import('@kb/core');
    const owner = await w.db.user.findUniqueOrThrow({ where: { telegramId: 1n } });
    expect(await audible(w.db, [owner.id], 'daily')).toEqual([]);
    expect((await w.request(shop.token, 'PUT', '/api/me/muted', { muted: [] })).status).toBe(200);
    expect(await audible(w.db, [owner.id], 'daily')).toEqual([owner.id]);
  });
});

describe('bozordagi narx', () => {
  it('boshqa do‘konlarning yangi kitob narxi: o‘zinikini va tugaganini hisobga olmaydi', async () => {
    const book = await w.db.$transaction((tx) => createBook(tx, { title: 'Narx', authors: ['Muallif'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null));
    expect((await w.request(shop.token, 'GET', `/api/shop/price-hint/${book.id}`)).body).toEqual({ shops: 0, min: null, median: null, max: null });
    const others = [await w.shop(3, 'B'), await w.shop(5, 'C'), await w.shop(7, 'D')];
    const prices = [4_000_000, 5_000_000, 9_000_000];
    for (const [i, o] of others.entries()) await w.request(o.token, 'POST', '/api/shop/offers', { bookId: book.id, price: prices[i], quantity: i === 2 ? 0 : 2 });
    await w.request(shop.token, 'POST', '/api/shop/offers', { bookId: book.id, price: 100_000, quantity: 5 });
    expect((await w.request(shop.token, 'GET', `/api/shop/price-hint/${book.id}`)).body).toEqual({ shops: 2, min: 4_000_000, median: 4_500_000, max: 5_000_000 });
    expect((await w.request(await w.login(9), 'GET', `/api/shop/price-hint/${book.id}`)).status).toBe(404);
  });
});
