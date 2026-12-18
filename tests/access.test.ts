import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { base32Decode, totpAt, totpStep } from '@kb/core';
import { createWorld, signInitData, SUPERADMIN, type World } from './harness.ts';

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(() => w.close());

const ID = '01a28312-b86b-76df-8a2c-8197aab077c8';
const ADMIN_ROUTES: [string, string, unknown?][] = [
  ['GET', '/api/admin/dashboard'], ['GET', '/api/admin/shops'], ['GET', `/api/admin/shops/${ID}`], ['GET', `/api/admin/shops/${ID}/certificate`],
  ['POST', `/api/admin/shops/${ID}/certificate/send`], ['POST', `/api/admin/shops/${ID}/approve`, {}],
  ['POST', `/api/admin/shops/${ID}/reject`, { code: 'tax_mismatch' }], ['POST', `/api/admin/shops/${ID}/suspend`, { note: 'sabab bor' }],
  ['POST', `/api/admin/shops/${ID}/resume`], ['GET', '/api/admin/audit'], ['GET', '/api/admin/settings'],
  ['PATCH', '/api/admin/settings', { brandName: 'Boshqa' }], ['GET', '/api/admin/texts?lang=uz'],
  ['PUT', '/api/admin/texts', { lang: 'uz', key: 'btn.home', value: 'x' }], ['GET', '/api/admin/offers'], ['POST', '/api/admin/offers', {}],
  ['GET', '/api/admin/staff'], ['POST', '/api/admin/staff/invites', {}], ['PUT', `/api/admin/staff/${ID}`, {}],
  ['POST', `/api/admin/staff/${ID}/remove`, {}], ['GET', '/api/admin/totp'], ['POST', '/api/admin/totp/begin'],
  ['POST', '/api/admin/totp/confirm', {}], ['GET', '/api/admin/books'], ['GET', `/api/admin/books/${ID}`], ['PUT', `/api/admin/books/${ID}`, {}],
  ['POST', '/api/admin/books/approve', { ids: [ID] }], ['POST', `/api/admin/books/${ID}/block`, { code: 'pirated' }], ['POST', `/api/admin/books/${ID}/unblock`],
  ['POST', `/api/admin/books/${ID}/merge`, { intoId: ID }], ['POST', `/api/admin/books/${ID}/complaints/close`], ['GET', '/api/admin/complaints'],
  ['POST', '/api/admin/images'], ['POST', '/api/admin/imports'], ['GET', '/api/admin/categories'], ['PUT', '/api/admin/categories/fiction', {}],
  ['GET', '/api/admin/orders'], ['GET', `/api/admin/orders/${ID}`], ['GET', `/api/admin/orders/${ID}/receipt`], ['POST', `/api/admin/orders/${ID}/decide`, { refund: true, text: 'sabab bor' }],
  ['GET', '/api/admin/disputes'], ['POST', `/api/admin/reviews/${ID}/hide`, { reason: 'sabab bor' }], ['GET', '/api/admin/tariffs'], ['PUT', '/api/admin/tariffs', {}],
  ['GET', '/api/admin/finance'], ['POST', '/api/admin/finance/excel'], ['GET', '/api/admin/invoices'], ['POST', `/api/admin/invoices/${ID}/paid`, { paid: true, note: 'hujjat 1' }],
  ['POST', `/api/admin/shops/${ID}/commission`, { bps: 0, code: '000000' }],
  ['GET', '/api/admin/promos'], ['POST', '/api/admin/promos', {}], ['POST', `/api/admin/promos/${ID}/switch`, { enabled: false }], ['GET', '/api/admin/targets?q=a'], ['POST', '/api/admin/marketing/images'],
  ['GET', '/api/admin/broadcasts'], ['POST', '/api/admin/broadcasts', {}], ['GET', `/api/admin/broadcasts/${ID}`], ['PUT', `/api/admin/broadcasts/${ID}`, {}],
  ['POST', `/api/admin/broadcasts/${ID}/remove`], ['POST', `/api/admin/broadcasts/${ID}/test`], ['POST', `/api/admin/broadcasts/${ID}/start`, { code: '000000' }], ['POST', `/api/admin/broadcasts/${ID}/stop`],
  ['GET', '/api/admin/banners'], ['POST', '/api/admin/banners', {}], ['PUT', `/api/admin/banners/${ID}`, {}], ['POST', `/api/admin/banners/${ID}/remove`],
  ['GET', '/api/admin/collections'], ['POST', '/api/admin/collections', {}], ['PUT', `/api/admin/collections/${ID}`, {}], ['POST', `/api/admin/collections/${ID}/remove`],
  ['GET', '/api/admin/sources'], ['POST', '/api/admin/sources', {}], ['GET', '/api/admin/analytics'],
  ['GET', '/api/admin/names/authors'], ['PUT', `/api/admin/names/authors/${ID}`, {}],
  ['GET', '/api/admin/users?q=&page=0'], ['GET', `/api/admin/users/${ID}`], ['POST', `/api/admin/users/${ID}/block`, {}], ['POST', `/api/admin/users/${ID}/unblock`],
  ['POST', `/api/admin/users/${ID}/export`, {}], ['GET', '/api/admin/signals?page=0'], ['POST', `/api/admin/signals/${ID}/seen`],
  ['GET', `/api/admin/shops/${ID}/metrics`], ['GET', '/api/admin/ai'],
  ['GET', '/api/admin/shop-keys'], ['POST', '/api/admin/shop-keys', {}], ['POST', `/api/admin/shop-keys/${ID}/password`, { password: 'x' }], ['POST', `/api/admin/shop-keys/${ID}/revoke`],
  ['PUT', `/api/admin/shops/${ID}`, {}], ['PUT', `/api/admin/shops/${ID}/plan`, { plan: 'PRO' }], ['GET', `/api/admin/shops/${ID}/notes`], ['POST', `/api/admin/shops/${ID}/notes`, { text: 'x' }], ['POST', `/api/admin/shops/${ID}/transfer`, { password: 'x' }],
  ['GET', `/api/admin/shops/${ID}/inspect?view=offers`],
];

/** Har kod bir marta ishlaydi, shuning uchun test oldingi va keyingi oraliq kodlaridan ham foydalanadi. */
async function enableTotp(token: string) {
  const { body } = await w.request(token, 'POST', '/api/admin/totp/begin');
  const secret = base32Decode(body.secret);
  const at = (offset: bigint) => totpAt(secret, totpStep() + offset);
  expect((await w.request(token, 'POST', '/api/admin/totp/confirm', { code: at(-1n) })).status).toBe(200);
  return at;
}

it('komissiya va savdoni ochish ikki bosqichli kodsiz o\'zgarmaydi', async () => {
  await w.person(SUPERADMIN).write('/start');
  const boss = await w.login(SUPERADMIN);
  const patch = (body: object) => w.request(boss, 'PATCH', '/api/admin/settings', body);
  expect((await patch({ commissionBps: 700 })).body.error).toBe('err.totpRequired');
  const at = await enableTotp(boss);
  expect((await patch({ commissionBps: 700, code: '000000' })).body.error).toBe('err.totpInvalid');
  expect((await patch({ tradeOpen: true, code: at(0n) })).body.error).toBe('err.tradeLegal');
  const opened = await patch({ tradeOpen: true, legalName: 'Sinov MChJ', legalTaxId: '301234567', commissionBps: 700, code: at(1n) });
  expect(opened.body).toMatchObject({ tradeOpen: true, commissionBps: 700 });
  expect((await patch({ brandName: 'Kitob uyi', tradeOpen: false })).body).toMatchObject({ tradeOpen: false, brandName: 'Kitob uyi' });
});

describe('begona odam', () => {
  it("testdagi ro'yxat boshqaruvning barcha manzillarini qamraydi", async () => {
    const spec = (await w.request(null, 'GET', '/api/openapi.json')).body;
    const real = Object.entries(spec.paths as Record<string, object>)
      .filter(([url]) => url.startsWith('/api/admin'))
      .flatMap(([url, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${url}`));
    expect(ADMIN_ROUTES.map(([m, url]) => `${m} ${url.split('?')[0]!.replace(ID, '{id}').replace('fiction', '{id}').replace('/authors', '/{kind}')}`).sort()).toEqual(real.sort());
  });

  it("boshqaruv manzillaridan mavjud bo'lmagan sahifadagi bilan bir xil javob oladi", async () => {
    const token = await w.login(7);
    const unknown = await w.request(token, 'GET', '/api/admin/yoq');
    expect(unknown.status).toBe(404);
    for (const [method, url, body] of ADMIN_ROUTES) {
      expect(await w.request(token, method, url, body), `${method} ${url}`).toEqual(unknown);
      expect((await w.request(null, method, url, body)).status, `tokensiz ${method} ${url}`).toBe(401);
    }
  });

  it("botda ham, ilovada ham boshqaruv bo'limini ko'rmaydi", async () => {
    const p = w.person(7);
    await p.write('/start');
    await p.tap('O‘zbekcha');
    expect(p.buttons.some((b) => b.data?.includes('admin'))).toBe(false);
    for (const data of ['sec:admin', 'a:pending:0', 'a:shops:0', 'a:audit:0', `a:okc:${ID}`, `a:doc:${ID}`, `a:sus:${ID}`, 'a:bks:0', 'a:cpl:0', `a:bk:${ID}`, `a:bok:${ID}`, `a:bbr:${ID}:pirated`, `a:bun:${ID}`, `a:bcl:${ID}`]) {
      await p.press(data);
      expect(p.toast, data).toContain('topilmadi');
      expect(p.screen, data).not.toContain('Yangi arizalar');
    }
    const me = (await w.request(await w.login(7), 'GET', '/api/me')).body;
    expect(me.isStaff).toBe(false);
    expect(Object.keys(me.texts).filter((k) => /^(adm|admin|mod|role|perm|section\.admin)\b/.test(k))).toEqual([]);
  });

  it("boshqaning ID si qo'yilgan initData bilan kira olmaydi", async () => {
    const params = new URLSearchParams(signInitData(7));
    params.set('user', JSON.stringify({ id: SUPERADMIN, first_name: 'X' }));
    expect((await w.request(null, 'POST', '/api/auth', { initData: params.toString() })).status).toBe(401);
  });
});

describe('xodimlar', () => {
  it('taklif bir marta ishlaydi, huquq chegarasi saqlanadi, chiqarilgan xodim seansi yopiladi', async () => {
    const boss = await w.login(SUPERADMIN);
    const invite = { role: 'SUPPORT', permissions: ['shops.view'] };
    expect((await w.request(boss, 'POST', '/api/admin/staff/invites', { ...invite, code: '123456' })).body.error).toBe('err.totpRequired');
    const at = await enableTotp(boss);
    const code = at(0n);
    const { body } = await w.request(boss, 'POST', '/api/admin/staff/invites', { ...invite, code });
    expect((await w.request(boss, 'POST', '/api/admin/staff/invites', { ...invite, code })).body.error).toBe('err.totpInvalid');
    const payload = new URL(body.url).searchParams.get('start')!;
    expect(payload.length).toBeLessThanOrEqual(64);

    const staff = w.person(8);
    await staff.write(`/start ${payload}`);
    expect(staff.screen).toContain('Boshqaruv');
    await w.person(9).write(`/start ${payload}`);
    expect(w.sent.some((s) => s.payload['chat_id'] === 9 && String(s.payload['text']).includes('ishlatilgan'))).toBe(true);

    const token = await w.login(8);
    expect((await w.request(token, 'GET', '/api/admin/shops')).status).toBe(200);
    const forbidden: [string, string, unknown?][] = [
      ['GET', '/api/admin/audit'], ['GET', '/api/admin/staff'], ['GET', '/api/admin/settings'], ['POST', `/api/admin/shops/${ID}/approve`, {}],
    ];
    for (const [m, url, b] of forbidden) expect((await w.request(token, m, url, b)).status, url).toBe(404);

    const user = await w.db.user.findUniqueOrThrow({ where: { telegramId: 8n } });
    expect((await w.request(boss, 'POST', `/api/admin/staff/${user.id}/remove`, { code: at(1n) })).status).toBe(200);
    expect((await w.request(token, 'GET', '/api/admin/shops')).status).toBe(401);
    expect((await w.request(await w.login(8), 'GET', '/api/admin/shops')).status).toBe(404);
  });

  it("kod 5 marta xato kiritilsa, to'g'ri kod ham qabul qilinmaydi", async () => {
    const boss = await w.login(SUPERADMIN);
    const at = await enableTotp(boss);
    const good = [at(0n), at(1n), at(2n)];
    const wrong = ['000000', '000001', '000002', '000003'].find((c) => !good.includes(c))!;
    const invite = (code: string) => w.request(boss, 'POST', '/api/admin/staff/invites', { role: 'SUPPORT', permissions: [], code });
    for (let i = 0; i < 5; i += 1) await invite(wrong);
    expect((await invite(at(0n))).body.error).toBe('err.totpLocked');
  });
});

describe('superadmin sozlamalari', () => {
  it("matn o'zgarishi botda ko'rinadi, buzuq matn rad etiladi, jurnalga yoziladi", async () => {
    const boss = await w.login(SUPERADMIN);
    const put = (value: string | null) => w.request(boss, 'PUT', '/api/admin/texts', { lang: 'uz', key: 'section.choose', value });
    expect((await put('Salom')).body.error).toBe('err.placeholders');
    expect((await put('<b>{brand}')).body.error).toBe('err.html');
    expect((await put('Xush kelibsiz, {brand}!')).status).toBe(200);
    expect((await w.request(boss, 'PATCH', '/api/admin/settings', { brandName: 'Kitob & Co' })).status).toBe(200);
    const p = w.person(3);
    await p.write('/start');
    await p.tap('O‘zbekcha');
    expect(p.screen).toBe('Xush kelibsiz, Kitob &amp; Co!');
    const { body } = await w.request(boss, 'GET', '/api/admin/audit');
    const changes = (body.items as { action: string; after: unknown }[]).map((r) => [r.action, r.after]);
    expect(changes).toContainEqual(['settings.update', 'Kitob & Co']);
    expect(changes).toContainEqual(['text.update', 'Xush kelibsiz, {brand}!']);
    expect((await put(null)).status).toBe(200);
    expect(await w.db.translation.count()).toBe(0);
  });

  it("do'konlar bor bo'lsa, yangi oferta kamida 30 kundan keyin kuchga kiradi", async () => {
    const boss = await w.login(SUPERADMIN);
    const text = { uz: 'Matn '.repeat(20), cy: 'Матн '.repeat(20), ru: 'Текст '.repeat(20) };
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const post = (effectiveOn: string | null) => w.request(boss, 'POST', '/api/admin/offers', { ...text, effectiveOn });
    expect((await post(null)).status).toBe(200);
    await w.person(1).write('/start');
    const owner = await w.db.user.findUniqueOrThrow({ where: { telegramId: 1n } });
    await w.db.shop.create({
      data: {
        ownerId: owner.id, name: 'A', phone: '+998901234567', region: 'TAS', address: 'manzil', latitude: 41, longitude: 69,
        opensAt: 1, closesAt: 2, workDays: [1], taxId: '301234567',
      },
    });
    expect((await post(day(10))).body.error).toBe('err.offerDate');
    expect((await post(day(40))).status).toBe(200);
    await w.deliver();
    expect(w.sent.some((s) => s.payload['chat_id'] === 1 && String(s.payload['text']).includes('2-versiyasi'))).toBe(true);
  });

  it("jurnalni bazaning o'zida ham o'zgartirib bo'lmaydi", async () => {
    await w.login(SUPERADMIN);
    expect(await w.db.auditLog.count()).toBe(1);
    await expect(w.db.auditLog.deleteMany()).rejects.toThrow(/append-only/);
    await expect(w.db.auditLog.updateMany({ data: { action: 'x' } })).rejects.toThrow(/append-only/);
    await expect(w.db.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });
});

it("webhook maxfiy tokensiz so'rovni qabul qilmaydi", async () => {
  await w.close();
  w = await createWorld({ BOT_MODE: 'webhook', PUBLIC_URL: 'https://bot.example.uz', WEBHOOK_SECRET: 's'.repeat(32) });
  const person = { id: 5, first_name: 'A' };
  const payload = {
    update_id: 900,
    message: {
      message_id: 1, date: 0, chat: { ...person, type: 'private' }, from: { ...person, is_bot: false }, text: '/start',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  };
  const send = (secret: string) =>
    w.app.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': secret }, payload });
  expect((await send('xato')).statusCode).toBe(401);
  expect(await w.db.user.count()).toBe(0);
  expect((await send('s'.repeat(32))).statusCode).toBe(200);
  expect(await w.db.user.count()).toBe(1);
});
