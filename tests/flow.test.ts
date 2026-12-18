import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approveShop, loadAccess, processOutbox, submitApplication, warnExpiringDocuments } from '@kb/core';
import { createWorld, type Person, SUPERADMIN, type World } from './harness.ts';

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(() => w.close());

const body = { uz: 'Sinov matni '.repeat(8), cy: 'Синов матни '.repeat(8), ru: 'Тестовый текст '.repeat(8) };
const publishOffer = () =>
  w.db.policyVersion.create({ data: { kind: 'SELLER_OFFER', version: 1, body, effectiveAt: new Date(Date.now() - 1000) } });

async function fill(p: Person) {
  await p.write('/start seller');
  await p.tap('Ariza to‘ldirish');
  await p.write('Ziyo kitoblari');
  await p.write('90 123 45 67');
  await p.tap('Samarqand');
  await p.write('Registon ko‘chasi 5, bozor yonida');
  await p.message({ location: { latitude: 39.65, longitude: 66.97 } });
  await p.tap('09:00-20:00');
  await p.tap('Har kuni');
  await p.write('301234567');
  await p.message({ photo: [{ file_id: 'p', file_unique_id: 'p', width: 60, height: 40 }] });
}

async function admin() {
  const a = w.person(SUPERADMIN);
  await a.write('/start');
  await a.tap('O‘zbekcha');
  await a.tap('Superadmin');
  return a;
}

async function submitted() {
  await publishOffer();
  const p = w.person(1);
  await fill(p);
  await p.tap('Roziman');
  return p;
}

const sentTo = (id: number, text: string) => w.sent.some((s) => s.payload['chat_id'] === id && String(s.payload['text']).includes(text));

describe('kirish', () => {
  it("til, bo'lim va oxirgi bo'limni eslab qolish", async () => {
    const p = w.person(1, 'ru');
    await p.write('/start src_reklama1');
    expect(p.buttons.map((b) => b.text)).toEqual(['Русский', 'O‘zbekcha', 'Ўзбекча']);
    await p.tap('Ўзбекча');
    expect(p.buttons.map((b) => b.text)).toEqual(['📚 Китоблар', '🏪 Дўконлар', '🔍 Қидириш', '❓ Ёрдам', '🔐 Дўкон кириш', '🌐 Тил']);
    await p.tap('Дўкон кириш');
    await p.tap('ариза');
    await p.write('/start');
    expect(p.screen).toContain('Сотувчи бўлими');
    expect((await w.db.user.findFirstOrThrow()).trafficSource).toBe('reklama1');
  });
  it('Telegram bir yangilanishni ikki marta yuborsa, bir marta bajariladi', async () => {
    const p = w.person(1);
    await p.write('/start');
    await w.db.processedUpdate.create({ data: { updateId: 2n } });
    expect(await p.write('/start')).toEqual([]);
  });
  it('texnik ish rejimida faqat xodim kiradi', async () => {
    const a = await admin();
    await w.db.setting.create({ data: { key: 'maintenance', value: true } });
    const p = w.person(1);
    await p.write('/start');
    expect(sentTo(1, 'Texnik ishlar')).toBe(true);
    await a.write('/start');
    expect(a.screen).toContain('Texnik ish rejimi yoqilgan');
  });
});

describe("do'kon arizasi", () => {
  it("arizadan xaridorga ko'ringuncha to'liq yo'l", async () => {
    const seller = await submitted();
    expect(seller.screen).toContain('tekshirilmoqda');
    const buyer = w.person(2);
    await buyer.write('/start buyer');
    await buyer.tap('Do‘konlar');
    expect(buyer.screen).toContain('Hali birorta');

    const a = await admin();
    expect(a.screen).toContain('Yangi arizalar: <b>1</b>');
    await a.tap('Arizalar (1)');
    await a.tap('Ziyo');
    expect(a.screen).toContain('301234567');
    const calls = await a.press(a.buttons.find((b) => b.data?.startsWith('a:doc:'))!.data!);
    expect(calls.find((c) => c.method === 'sendPhoto')?.payload['protect_content']).toBe(true);
    await a.tap('✅ Tasdiqlash');
    await a.tap('Ha, tasdiqlash');
    expect(a.screen).toContain('✅ Tasdiqlangan');

    await w.deliver();
    expect(sentTo(1, 'tasdiqlandi')).toBe(true);
    await buyer.write('/start buyer');
    await buyer.tap('Do‘konlar');
    await buyer.tap('Ziyo');
    expect(buyer.screen).toContain('Registon');
    expect(buyer.screen).not.toContain('901234567');

    const log = await w.db.auditLog.findMany({ select: { action: true, after: true } });
    expect(log.map((r) => r.action).sort()).toEqual(['shop.approve', 'shop.submit', 'staff.bootstrap']);
    expect(JSON.stringify(log)).not.toContain('901234567');
  });

  it("to'xtab, shu joydan davom etadi; boshqa bo'limda yozilgan matn arizaga tushmaydi", async () => {
    const p = w.person(1);
    await p.write('/start seller');
    await p.tap('Ariza');
    await p.write('Ziyo');
    await p.write('/start buyer');
    await p.write('901234567');
    await p.write('/start seller');
    expect(p.screen).toContain('2-qadam');
    await p.tap('Davom');
    expect(p.screen).toContain('telefon raqamini yozing');
    await p.write('901234567');
    expect(p.screen).toContain('qaysi hududda');
  });

  it('xato kiritilsa, sabab va savol birga chiqadi', async () => {
    const p = w.person(1);
    await p.write('/start seller');
    await p.tap('Ariza');
    await p.write('x');
    expect(p.screen).toContain('2 tadan 80 tagacha');
    await p.write('Ziyo');
    await p.message({ contact: { phone_number: '998901234567', first_name: 'B', user_id: 999 } });
    expect(p.screen).toContain('boshqa odamning');
    await p.write('salom');
    expect(p.screen).toContain('Raqam tushunarsiz');
    expect(p.screen).toContain('telefon raqamini yozing');
  });

  it("rasm o'rniga boshqa fayl yuborilsa, qabul qilinmaydi", async () => {
    const p = w.person(1);
    await fill(p);
    await p.tap('Guvohnoma');
    await p.message({ document: { file_id: 'bad', file_unique_id: 'b', file_name: 'x.jpg' } });
    expect(p.screen).toContain('fayl turi');
    await p.message({ document: { file_id: 'b2', file_unique_id: 'b', file_size: 11 * 1024 * 1024 } });
    expect(p.screen).toContain('10 MB');
  });

  it("oferta bo'lmasa, ariza yuborilmaydi", async () => {
    const p = w.person(1);
    await fill(p);
    expect(p.screen).toContain('hali e’lon qilinmagan');
    expect(p.buttons.some((b) => b.text.includes('Roziman'))).toBe(false);
    await p.press('s:submit:1');
    expect(p.toast).toContain('oferta');
    expect(await w.db.shop.count()).toBe(0);
  });

  it("nomdagi HTML belgilar xabarni buzmaydi", async () => {
    await publishOffer();
    const p = w.person(1);
    await fill(p);
    await p.tap('✏️ Nomi');
    await p.write('<b>Ziyo & Co');
    expect(p.screen).toContain('&lt;b&gt;Ziyo &amp; Co');
    await p.tap('Roziman');
    const a = await admin();
    await w.deliver();
    const shop = await w.db.shop.findFirstOrThrow();
    await a.press(`a:shop:${shop.id}`);
    expect(a.screen).toContain('&lt;b&gt;Ziyo &amp; Co');
  });

  it("qaytarilgan ariza tuzatilib qayta yuboriladi, oldingi ma'lumot saqlanadi", async () => {
    const p = await submitted();
    const a = await admin();
    const shop = await w.db.shop.findFirstOrThrow();
    await a.press(`a:rej:${shop.id}`);
    await a.tap('Boshqa sabab');
    await a.write('yoq');
    expect(a.screen).toContain('Sabab 5 tadan');
    await a.write('Manzilda uy raqami yo‘q');
    expect(a.screen).toContain('Qaytarilgan');
    await p.write('/start');
    expect(p.screen).toContain('uy raqami yo‘q');
    await p.tap('Tuzatib');
    expect(p.screen).toContain('Registon');
    await p.tap('✏️ Manzil');
    await p.write('Registon ko‘chasi 5, 12-uy, bozor yonida');
    await p.tap('Roziman');
    expect(p.screen).toContain('tekshirilmoqda');
    expect(await w.db.shop.count()).toBe(1);
    expect(await w.db.shopDocument.count({ where: { isCurrent: true } })).toBe(1);
    expect((await w.db.branch.findFirstOrThrow()).address).toContain('12-uy');
    expect(await w.db.consent.count()).toBe(2);
  });

  it('bir vaqtda bosilgan tugmalar bitta ariza va bitta tasdiq beradi', async () => {
    await publishOffer();
    await fill(w.person(1));
    const user = await w.db.user.findFirstOrThrow();
    const submits = await Promise.allSettled([1, 2, 3].map(() => submitApplication(w.db, user.id, 1)));
    expect(submits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await w.db.shop.count()).toBe(1);

    await admin();
    const boss = await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } });
    const access = await loadAccess(w.db, boss.id);
    const shop = await w.db.shop.findFirstOrThrow();
    const approvals = await Promise.allSettled([1, 2, 3, 4].map(() => approveShop(w.db, access, shop.id)));
    expect(approvals.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await w.db.auditLog.count({ where: { action: 'shop.approve' } })).toBe(1);
  });

  it("to'xtatilgan do'kon xaridordan yashirinadi", async () => {
    await submitted();
    const a = await admin();
    const shop = await w.db.shop.findFirstOrThrow();
    await a.press(`a:okc:${shop.id}`);
    await a.tap('To‘xtatish');
    await a.write('Hujjat muddati tugagan');
    expect(a.screen).toContain('⏸ To‘xtatilgan');
    const buyer = w.person(2);
    await buyer.write(`/start shop_${shop.id}`);
    expect(buyer.screen).not.toContain('Registon');
    await a.tap('Qayta ochish');
    await a.tap('Ha, ochish');
    await buyer.write(`/start shop_${shop.id}`);
    expect(buyer.screen).toContain('Registon');
  });
});

describe('xabarnoma', () => {
  it('429 da kutadi, bloklagan odamni belgilaydi, hujjat muddatini bir marta eslatadi', async () => {
    await submitted();
    const shop = await w.db.shop.findFirstOrThrow();
    await w.db.shop.update({ where: { id: shop.id }, data: { status: 'APPROVED' } });
    await w.db.shopDocument.updateMany({ data: { expiresOn: new Date(Date.now() + 5 * 86_400_000) } });
    await w.db.outboxMessage.deleteMany();
    expect(await warnExpiringDocuments(w.db, 30)).toBe(1);
    expect(await warnExpiringDocuments(w.db, 30)).toBe(0);

    const failWith = (details: object) => async () => {
      throw Object.assign(new Error('telegram'), details);
    };
    await processOutbox(w.db, w.deps.texts, failWith({ error_code: 429, parameters: { retry_after: 10 } }), 0);
    let row = await w.db.outboxMessage.findFirstOrThrow();
    expect(row.attempts).toBe(0);
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 9000);

    await w.db.outboxMessage.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await processOutbox(w.db, w.deps.texts, failWith({ error_code: 403 }), 0);
    row = await w.db.outboxMessage.findFirstOrThrow();
    expect(row.failedAt).not.toBeNull();
    expect((await w.db.user.findUniqueOrThrow({ where: { telegramId: 1n } })).botBlockedAt).not.toBeNull();
  });

  it('bir nechta worker bir xabarni ikki marta yubormaydi', async () => {
    await w.person(1).write('/start');
    const user = await w.db.user.findFirstOrThrow();
    await w.db.outboxMessage.createMany({ data: Array.from({ length: 30 }, () => ({ userId: user.id, payload: { key: 'done.lang' } })) });
    let count = 0;
    const send = async () => {
      count += 1;
    };
    await Promise.all([1, 2, 3].map(() => processOutbox(w.db, w.deps.texts, send, 0)));
    await processOutbox(w.db, w.deps.texts, send, 0);
    expect(count).toBe(30);
  });
});
