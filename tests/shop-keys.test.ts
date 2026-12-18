import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCoords } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

const body = { uz: 'Sinov matni '.repeat(8), cy: 'Синов матни '.repeat(8), ru: 'Тестовый текст '.repeat(8) };
const shop = {
  name: 'Navoiy kitoblari', phone: '90 123 45 67', region: 'SA', address: 'Registon ko‘chasi 12, bozor yonida',
  location: 'https://www.google.com/maps/@39.6542,66.9597,17z', hours: '9:00-19:00', days: 'monSat', taxId: '301 234 567', password: 'kitob-2027',
};

let w: World;
beforeEach(async () => {
  w = await createWorld();
  await w.db.policyVersion.create({ data: { kind: 'SELLER_OFFER', version: 1, body, effectiveAt: new Date(Date.now() - 1000) } });
});
afterEach(() => w.close());

async function bossToken() {
  return w.login(SUPERADMIN);
}

describe('xaritadagi joy', () => {
  it('koordinata, Google va Yandex havolasi (teskari tartib) tushuniladi; O‘zbekistondan tashqari rad etiladi', () => {
    expect(parseCoords('41.311, 69.279')).toEqual({ latitude: 41.311, longitude: 69.279 });
    expect(parseCoords('https://www.google.com/maps/@39.6542,66.9597,17z')).toEqual({ latitude: 39.6542, longitude: 66.9597 });
    expect(parseCoords('https://yandex.uz/maps/?ll=69.279%2C41.311&z=16')).toEqual({ latitude: 41.311, longitude: 69.279 });
    expect(() => parseCoords('55.75, 37.61')).toThrow();
    expect(() => parseCoords('manzil yo‘q')).toThrow();
  });
});

describe('superadmin parol bilan do‘kon tayyorlaydi', () => {
  it('faqat superadmin: oddiy foydalanuvchi va do‘kon egasi uchun bu bo‘lim yo‘q', async () => {
    const stranger = await w.login(5);
    expect((await w.request(stranger, 'GET', '/api/admin/shop-keys')).status).toBe(404);
    expect((await w.request(stranger, 'POST', '/api/admin/shop-keys', shop)).status).toBe(404);
  });

  it('sotuvchi botda parol bilan kiradi: xato parol sanaladi, to‘g‘risi ofertadan keyin tasdiqlangan do‘kon ochadi, parol ikkinchi marta ishlamaydi', async () => {
    const boss = await bossToken();
    expect((await w.request(boss, 'POST', '/api/admin/shop-keys', { ...shop, password: 'qisqa' })).body.error).toBe('err.shopKeyLength');
    expect((await w.request(boss, 'POST', '/api/admin/shop-keys', shop)).status).toBe(200);
    expect((await w.request(boss, 'POST', '/api/admin/shop-keys', { ...shop, name: 'Boshqa' })).body.error).toBe('err.shopKeyTaken');
    const [key] = (await w.request(boss, 'GET', '/api/admin/shop-keys')).body;
    expect(key).toMatchObject({ name: 'Navoiy kitoblari', phone: '+998901234567', taxId: '301234567', usedAt: null });
    expect(JSON.stringify(await w.db.shopKey.findMany())).not.toContain('kitob-2027');

    const seller = w.person(50);
    await seller.write('/start');
    await seller.tap('O‘zbekcha');
    await seller.tap('Do‘kon kirish');
    await seller.tap('ariza');
    await seller.tap('Parol bilan kirish');
    await seller.write('notogri-parol');
    expect(seller.screen).toContain('4 ta urinish qoldi');
    await seller.write('kitob-2027');
    expect(seller.screen).toContain('Navoiy kitoblari');
    await seller.tap('Roziman');
    expect(seller.screen).toContain('Navoiy kitoblari');

    const opened = await w.db.shop.findFirstOrThrow({ include: { members: true, branches: true } });
    expect(opened).toMatchObject({ status: 'APPROVED', region: 'SA', latitude: 39.6542, opensAt: 540, closesAt: 1140 });
    expect(opened.members).toMatchObject([{ role: 'OWNER' }]);
    expect(opened.branches).toMatchObject([{ isDefault: true }]);
    expect(await w.db.consent.count({ where: { shopId: opened.id } })).toBe(1);
    expect((await w.request(boss, 'GET', '/api/admin/shop-keys')).body[0]).toMatchObject({ shopId: opened.id });
    await w.deliver();
    expect(w.sent.some((s) => String(s.payload['text']).includes('parol bilan ochildi'))).toBe(true);

    // Shu parol bilan boshqa odam endi hech narsa ocha olmaydi.
    const other = await w.login(51);
    const again = await w.request(other, 'POST', '/api/me/shop-key', { password: 'kitob-2027', offerVersion: 1 });
    expect(again.body.error).toBe('err.shopKeyWrong');
    expect(await w.db.shop.count()).toBe(1);
  });

  it('ilovadan ham ochiladi; parol almashsa eskisi ishlamaydi; bekor qilingani ishlamaydi', async () => {
    const boss = await bossToken();
    await w.request(boss, 'POST', '/api/admin/shop-keys', shop);
    await w.request(boss, 'POST', '/api/admin/shop-keys', { ...shop, name: 'Ikkinchi do‘kon', password: 'ikkinchi-parol' });
    const [second, first] = (await w.request(boss, 'GET', '/api/admin/shop-keys')).body;
    expect((await w.request(boss, 'POST', `/api/admin/shop-keys/${first.id}/password`, { password: 'yangi-parol-1' })).status).toBe(200);
    expect((await w.request(boss, 'POST', `/api/admin/shop-keys/${second.id}/revoke`)).status).toBe(200);

    const seller = await w.login(60);
    expect((await w.request(seller, 'GET', '/api/offer')).body.version).toBe(1);
    expect((await w.request(seller, 'POST', '/api/me/shop-key', { password: 'kitob-2027', offerVersion: 1 })).body.error).toBe('err.shopKeyWrong');
    expect((await w.request(seller, 'POST', '/api/me/shop-key', { password: 'ikkinchi-parol', offerVersion: 1 })).body.error).toBe('err.shopKeyWrong');
    expect((await w.request(seller, 'POST', '/api/me/shop-key', { password: 'yangi-parol-1', offerVersion: 1 })).status).toBe(200);
    expect((await w.request(seller, 'GET', '/api/me')).body.shop).toMatchObject({ name: 'Navoiy kitoblari', status: 'APPROVED' });
    expect((await w.request(boss, 'POST', `/api/admin/shop-keys/${first.id}/password`, { password: 'yana-boshqa-1' })).body.error).toBe('err.shopKeyClosed');
  });

  it('5 marta xato parol: 15 daqiqa qulf, to‘g‘ri parol ham o‘tmaydi', async () => {
    const boss = await bossToken();
    await w.request(boss, 'POST', '/api/admin/shop-keys', shop);
    const guesser = await w.login(70);
    for (let i = 0; i < 5; i++) await w.request(guesser, 'POST', '/api/me/shop-key', { password: `taxmin-${i}-parol`, offerVersion: 1 });
    const locked = await w.request(guesser, 'POST', '/api/me/shop-key', { password: 'kitob-2027', offerVersion: 1 });
    expect(locked).toMatchObject({ status: 429, body: { error: 'err.loginLocked' } });
    expect(await w.db.shop.count()).toBe(0);
  });
});
