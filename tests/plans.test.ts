// Tariflar: Oddiy do'kon kitob va sonini ko'rsatadi, do'kondagi sotuvni hisoblaydi; onlayn savdo faqat PRO da.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBook, loadAccess, saveTariffs, updateSettings } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

let w: World;
let shop: Awaited<ReturnType<World['shop']>>;
let boss: string;
let offerId: string;
let bookId: string;

beforeEach(async () => {
  w = await createWorld({ PUBLIC_URL: 'https://kitob.test' });
  await w.person(SUPERADMIN).write('/start');
  boss = await w.login(SUPERADMIN);
  const access = await loadAccess(w.db, (await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } })).id);
  await updateSettings(w.db, access, { tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567' });
  await saveTariffs(w.db, access, { method: 'BTS', regions: ['TAS'], basePrice: 2_000_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });
  shop = await w.shop(1, 'Ziyo');
  const book = await w.db.$transaction((tx) => createBook(tx, { title: 'O‘tkan kunlar', authors: ['Abdulla Qodiriy'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: null }, 'ACTIVE', null));
  bookId = book.id;
  offerId = (await w.request(shop.token, 'POST', '/api/shop/offers', { bookId, price: 5_000_000, quantity: 4 })).body.offerId;
});
afterEach(() => w.close());

const toBasic = () => w.request(boss, 'PUT', `/api/admin/shops/${shop.id}/plan`, { plan: 'BASIC' });

describe('Oddiy tarif', () => {
  it('xaridor kitob va sonini ko‘radi, lekin savatga qo‘sha olmaydi; savatdagisi tozalanadi', async () => {
    await w.person(5).write('/start');
    const buyer = await w.login(5);
    expect((await w.request(buyer, 'PUT', '/api/cart', { offerId, quantity: 1 })).status).toBe(200);
    expect((await toBasic()).status).toBe(200);
    expect((await w.request(buyer, 'GET', '/api/cart/count')).body.count).toBe(0);
    const card = (await w.request(buyer, 'GET', `/api/books/${bookId}`)).body;
    expect(card.offers[0]).toMatchObject({ stock: 4, pro: false });
    expect((await w.request(buyer, 'PUT', '/api/cart', { offerId, quantity: 1 })).body.error).toBe('err.shopBasic');
    await w.deliver();
    expect(w.sent.some((m) => m.payload['chat_id'] === 1 && String(m.payload['text']).includes('Oddiy tarifga o‘tdi'))).toBe(true);
    expect(await w.db.auditLog.count({ where: { action: 'shop.plan' } })).toBe(1);
  });

  it('botda kitob kartasida savat yo‘q, "do‘konga borib oling" va son bor', async () => {
    await toBasic();
    const buyer = w.person(5);
    await buyer.write('/start');
    await buyer.tap('O‘zbekcha');
    await buyer.tap('Kitob olaman');
    await buyer.write('otkan kunlar');
    await buyer.tap('O‘tkan');
    await buyer.tap('50 000');
    expect(buyer.screen).toContain('4 dona');
    expect(buyer.screen).toContain('borib oling');
    expect(buyer.buttons.join(' ')).not.toContain('Savatga');
  });

  it('sotuvchi do‘kondagi sotuvni kiritadi: hisobotda tushum va ombor qiymati', async () => {
    await toBasic();
    expect((await w.request(shop.token, 'POST', '/api/trade/sale', { offerId, quantity: 2 })).status).toBe(200);
    const r = (await w.request(shop.token, 'GET', '/api/trade/report?period=today')).body;
    expect(r).toMatchObject({ quickSales: 2, quickRevenue: 10_000_000, total: 10_000_000, stockCount: 2, stockValue: 10_000_000 });
    // Pul va aksiya bo'limi Oddiy tarifda ham server tomonidan yopilmaydi: faqat ilova ko'rsatmaydi. Onlayn buyurtma esa yopiq.
    expect((await w.request(shop.token, 'GET', '/api/workspace')).body.steps.map((s: any) => s.key)).not.toContain('payment');
  });

  it('aksiya, bepul yetkazish va to‘lov hisobi faqat PRO da: server o‘zi rad etadi', async () => {
    await toBasic();
    const code = { code: 'KITOB10', percent: 10, amount: null, maxDiscount: null, minTotal: 0, usageLimit: null, perUser: 1, endsAt: null };
    expect((await w.request(shop.token, 'POST', '/api/trade/promos/codes', code)).body.error).toBe('err.planPro');
    expect((await w.request(shop.token, 'PUT', '/api/trade/promos/free-delivery', { minTotal: 10_000_000 })).body.error).toBe('err.planPro');
    // O'chirish va ko'rish ochiq: Oddiyga o'tgan do'kon eski aksiyasini to'xtata oladi.
    expect((await w.request(shop.token, 'PUT', '/api/trade/promos/free-delivery', { minTotal: null })).status).toBe(200);
    expect((await w.request(shop.token, 'GET', '/api/trade/promos')).status).toBe(200);
  });

  it('faqat superadmin tarifni o‘zgartiradi; PRO ga qaytsa savdo ochiladi', async () => {
    expect((await w.request(shop.token, 'PUT', `/api/admin/shops/${shop.id}/plan`, { plan: 'PRO' })).status).toBe(404);
    await toBasic();
    expect((await w.request(boss, 'PUT', `/api/admin/shops/${shop.id}/plan`, { plan: 'PRO' })).status).toBe(200);
    await w.person(5).write('/start');
    const buyer = await w.login(5);
    expect((await w.request(buyer, 'PUT', '/api/cart', { offerId, quantity: 1 })).status).toBe(200);
    const cart = (await w.request(buyer, 'GET', '/api/cart?region=TAS')).body;
    const s = cart.shops[0];
    const fee = s.options.find((o: any) => o.method === 'PICKUP').fee;
    const place = { name: 'Aziza', phone: '+998 90 123 45 67', region: 'TAS', district: 'Chilonzor', line: 'Bunyodkor 12, 34-xonadon' };
    const r = await w.request(buyer, 'POST', '/api/checkout', { requestId: randomUUID(), ...place, shops: [{ shopId: s.id, method: 'PICKUP' }], expectedTotal: s.itemsTotal + fee, consent: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });
});
