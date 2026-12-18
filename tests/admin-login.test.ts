import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkAdminLogin, hashAdminLogin } from '@kb/core';
import { createWorld, SUPERADMIN, type World } from './harness.ts';

const LOGIN = 'Sinov-Login-2026';
const HASH = hashAdminLogin(LOGIN);

describe('login xeshi', () => {
  it("to'g'ri login mos keladi, boshqasi va buzilgan xesh mos kelmaydi; xeshda login o'zi yo'q", () => {
    expect(checkAdminLogin(LOGIN, HASH)).toBe(true);
    expect(checkAdminLogin('sinov-login-2026', HASH)).toBe(false);
    expect(checkAdminLogin(LOGIN, 'scrypt$16384$xx')).toBe(false);
    expect(HASH).not.toContain(LOGIN);
    expect(hashAdminLogin(LOGIN)).not.toBe(HASH);
  });
});

let w: World;
beforeEach(async () => {
  w = await createWorld({ ADMIN_LOGIN_HASH: HASH });
});
afterEach(() => w.close());

/** Odam yozgan xabarlar o'chirilgani. Harness da odam xabari 50 dan kichik raqam oladi, bot xabari va tugmali xabar 50 va undan katta. */
const deleted = () => w.sent.filter((s) => s.method === 'deleteMessage' && Number(s.payload['message_id']) < 50).length;

async function start(id: number) {
  const p = w.person(id);
  await p.write('/start');
  await p.tap('O‘zbekcha');
  return p;
}

describe('boshqaruvga kirish chatda', () => {
  it("1-oyna til, 2-oyna olaman/sotaman va burchakda kichik Superadmin; login bilan kiradi, login xabari o'chadi, chiqadi", async () => {
    const boss = w.person(SUPERADMIN);
    await boss.write('/start');
    expect(boss.buttons.map((b) => b.text)).toEqual(expect.arrayContaining(['O‘zbekcha', 'Ўзбекча', 'Русский']));
    await boss.tap('O‘zbekcha');
    expect(boss.buttons.map((b) => b.text)).toEqual(['📚 Kitoblar', '🏪 Do‘konlar', '🔍 Qidirish', '❓ Yordam', '🔐 Do‘kon kirish', '🌐 Til', '🔐 Superadmin']);

    await boss.tap('Superadmin');
    expect(boss.screen).toContain('Loginni yozib yuboring');
    const before = deleted();
    await boss.write('notogri');
    expect(deleted()).toBe(before + 1);
    expect(boss.screen).toContain('4 ta urinish qoldi');
    await boss.write(LOGIN);
    expect(deleted()).toBe(before + 2);
    expect(boss.screen).toContain('Boshqaruv</b>');

    // Login 12 soat amal qiladi: /start yana boshqaruvni ochadi.
    await boss.write('/start');
    expect(boss.screen).toContain('Boshqaruv</b>');
    await boss.tap('Boshqaruvdan chiqish');
    expect(boss.buttons.map((b) => b.text)).toContain('🔐 Superadmin');
    await boss.press('a:shops:0');
    expect(boss.screen).not.toContain('Ishlayotgan do‘konlar');
    const actions = (await w.db.auditLog.findMany({ where: { action: { startsWith: 'admin.' } }, orderBy: { id: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['admin.loginFailed', 'admin.login', 'admin.logout']);
  });

  it("oddiy foydalanuvchi to'g'ri loginni bilsa ham kira olmaydi va xodim bilan bir xil javob oladi", async () => {
    const stranger = await start(7);
    // Oddiy odamga Superadmin tugmasi ko'rsatilmaydi; tugma ma'lumotini qo'lda yuborsa ham bir xil javob oladi.
    expect(stranger.buttons.map((b) => b.text)).not.toContain('🔐 Superadmin');
    await stranger.press('sec:admin');
    await stranger.write(LOGIN);
    expect(stranger.screen).toContain('Login noto‘g‘ri');
    await stranger.press('a:shops:0');
    expect(stranger.screen).not.toContain('Ishlayotgan do‘konlar');
  });

  it("5 marta xato: 15 daqiqa qulf, to'g'ri login ham o'tmaydi, superadminga xabar boradi", async () => {
    const boss = await start(SUPERADMIN);
    await boss.tap('Superadmin');
    for (let i = 0; i < 4; i++) await boss.write(`xato-${i}`);
    expect(boss.screen).toContain('1 ta urinish qoldi');
    await boss.write('xato-5');
    expect(boss.screen).toContain('15 daqiqadan keyin');
    await boss.tap('Bosh menyu');
    await boss.tap('Superadmin');
    await boss.write(LOGIN);
    expect(boss.screen).toContain('daqiqadan keyin');
    await w.deliver();
    expect(w.sent.some((s) => String(s.payload['text']).includes('5 marta noto‘g‘ri kiritishdi'))).toBe(true);
  });
});

describe('boshqaruvga kirish ilovada (API)', () => {
  it("login kiritilmaguncha /api/admin yo'qdek; kiritilgach ochiladi; chiqqach yana yopiladi", async () => {
    const token = await w.login(SUPERADMIN);
    expect((await w.request(token, 'GET', '/api/me')).body).toMatchObject({ isStaff: false, adminGate: true });
    expect((await w.request(token, 'GET', '/api/admin/dashboard')).status).toBe(404);

    const wrong = await w.request(token, 'POST', '/api/me/admin-login', { login: 'xato' });
    expect(wrong).toMatchObject({ status: 400, body: { error: 'err.loginWrong' } });
    expect((await w.request(token, 'POST', '/api/me/admin-login', { login: LOGIN })).status).toBe(200);
    expect((await w.request(token, 'GET', '/api/me')).body).toMatchObject({ isStaff: true, isSuperadmin: true });
    expect((await w.request(token, 'GET', '/api/admin/dashboard')).status).toBe(200);

    expect((await w.request(token, 'POST', '/api/me/admin-logout')).status).toBe(200);
    expect((await w.request(token, 'GET', '/api/admin/dashboard')).status).toBe(404);
  });

  it("oddiy foydalanuvchiga to'g'ri login ham boshqaruvni ochmaydi", async () => {
    await start(8);
    const token = await w.login(8);
    expect((await w.request(token, 'POST', '/api/me/admin-login', { login: LOGIN })).body).toMatchObject({ error: 'err.loginWrong' });
    expect((await w.request(token, 'GET', '/api/admin/dashboard')).status).toBe(404);
  });
});
