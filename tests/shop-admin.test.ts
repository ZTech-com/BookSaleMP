// Superadmin do'konni bir joydan boshqaradi: tahrir, ichki izoh, egani almashtirish, faqat o'qish uchun ko'rish.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

const body = { uz: 'Sinov matni '.repeat(8), cy: 'Синов матни '.repeat(8), ru: 'Тестовый текст '.repeat(8) };
const edit = {
  name: 'Ziyo kitoblari', phone: '90 765 43 21', region: 'SA', address: 'Registon ko‘chasi 5, bozor yonida',
  location: '39.6542, 66.9597', hours: '8:00-20:00', days: 'all', taxId: '309 876 543',
};

let w: World;
let shop: Awaited<ReturnType<World['shop']>>;
let boss: string;
beforeEach(async () => {
  w = await createWorld();
  await w.db.policyVersion.create({ data: { kind: 'SELLER_OFFER', version: 1, body, effectiveAt: new Date(Date.now() - 1000) } });
  await w.person(SUPERADMIN).write('/start');
  boss = await w.login(SUPERADMIN);
  shop = await w.shop(1, 'Ziyo');
});
afterEach(() => w.close());

const logged = (action: string) => w.db.auditLog.count({ where: { action, entityId: shop.id } });

describe('superadmin do‘konni boshqaradi', () => {
  it('ma’lumotni tahrirlaydi: asosiy filial ham yangilanadi, egaga xabar boradi, jurnalga yoziladi', async () => {
    const r = await w.request(boss, 'PUT', `/api/admin/shops/${shop.id}`, edit);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const s = await w.db.shop.findUniqueOrThrow({ where: { id: shop.id }, include: { branches: { where: { isDefault: true } } } });
    expect(s).toMatchObject({ name: 'Ziyo kitoblari', phone: '+998907654321', region: 'SA', taxId: '309876543', opensAt: 480, closesAt: 1200, latitude: 39.6542 });
    expect(s.branches[0]).toMatchObject({ name: 'Ziyo kitoblari', region: 'SA' });
    expect(await logged('shop.edit')).toBe(1);
    await w.deliver();
    expect(w.sent.some((m) => m.payload['chat_id'] === 1 && String(m.payload['text']).includes('ma’lumotini yangiladi'))).toBe(true);
    expect((await w.request(boss, 'PUT', `/api/admin/shops/${shop.id}`, { ...edit, location: 'xato' })).body.error).toBe('err.coords');
  });

  it('ichki izoh: sotuvchiga ko‘rinmaydi, faqat boshqaruvda', async () => {
    expect((await w.request(boss, 'POST', `/api/admin/shops/${shop.id}/notes`, { text: 'x' })).body.error).toBe('err.note');
    expect((await w.request(boss, 'POST', `/api/admin/shops/${shop.id}/notes`, { text: 'Hujjati yangilanishi kerak' })).status).toBe(200);
    const notes = (await w.request(boss, 'GET', `/api/admin/shops/${shop.id}/notes`)).body;
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe('Hujjati yangilanishi kerak');
    expect((await w.request(shop.token, 'GET', `/api/admin/shops/${shop.id}/notes`)).status).toBe(404);
  });

  it('faqat o‘qish uchun ko‘rish: har ochilish jurnalga yoziladi, sotuvchi uchun yopiq', async () => {
    const r = await w.request(boss, 'GET', `/api/admin/shops/${shop.id}/inspect?view=team`);
    expect(r.status).toBe(200);
    expect(r.body.items[0].line).toBe('OWNER');
    expect((await w.request(boss, 'GET', `/api/admin/shops/${shop.id}/inspect?view=offers`)).body.total).toBe(0);
    expect(await logged('shop.inspect')).toBe(2);
    expect((await w.request(shop.token, 'GET', `/api/admin/shops/${shop.id}/inspect?view=orders`)).status).toBe(404);
  });

  it('egani parol bilan almashtiradi: yangi ega kiradi, eski ega chiqadi, xodimlar va kitoblar joyida', async () => {
    expect((await w.request(shop.token, 'POST', `/api/admin/shops/${shop.id}/transfer`, { password: 'yangi-ega-1' })).status).toBe(404);
    expect((await w.request(boss, 'POST', `/api/admin/shops/${shop.id}/transfer`, { password: 'yangi-ega-1' })).status).toBe(200);
    // Ikkinchi parol birinchisini bekor qiladi.
    expect((await w.request(boss, 'POST', `/api/admin/shops/${shop.id}/transfer`, { password: 'yangi-ega-2' })).status).toBe(200);
    expect((await w.request(boss, 'GET', '/api/admin/shop-keys')).body).toHaveLength(0);

    const heir = w.person(60);
    await heir.write('/start');
    await heir.tap('O‘zbekcha');
    await heir.tap('Do‘kon kirish');
    await heir.tap('ariza');
    await heir.tap('Parol bilan kirish');
    await heir.write('yangi-ega-1');
    expect(heir.screen).toContain('urinish qoldi');
    await heir.write('yangi-ega-2');
    expect(heir.screen).toContain('Ziyo');
    await heir.tap('Roziman');

    const after = await w.db.shop.findUniqueOrThrow({ where: { id: shop.id }, include: { members: true, owner: true } });
    expect(after.owner?.telegramId).toBe(60n);
    expect(after.members).toHaveLength(1);
    expect(after.members[0]).toMatchObject({ role: 'OWNER', userId: after.ownerId });
    expect(after.status).toBe('APPROVED');
    expect(await w.db.shop.count()).toBe(2 - 1);
    expect((await w.request(shop.token, 'GET', '/api/shop/offers?page=0')).status).toBe(404);
    await w.deliver();
    expect(w.sent.some((m) => m.payload['chat_id'] === 1 && String(m.payload['text']).includes('boshqa egaga o‘tkazildi'))).toBe(true);
    expect(await w.db.auditLog.count({ where: { action: 'shop.transferByKey' } })).toBe(1);
  });
});
