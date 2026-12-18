// Do'kon hisoblari va oddiy bot: superadmin do'kon ochadi, egasi login bilan kiradi va faqat o'z kitoblarini boshqaradi,
// xaridor kirishsiz ko'radi. Hammasi chat orqali, haqiqiy tugmalar bilan.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, type Person, SUPERADMIN, type World } from './harness.ts';

let w: World;
beforeEach(async () => {
  // Botdagi cheklov 10 soniyada 25 ta bosish. Bu sinovlar odamdan tezroq bosadi: soat har chaqiruvda biroz oldinga suriladi.
  const real = Date.now.bind(Date);
  let shift = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => real() + (shift += 450));
  w = await createWorld();
  // Haqiqiy standart: botda ochiq ariza yo'q.
  await w.db.setting.deleteMany({ where: { key: 'sellerApply' } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await w.close();
});

async function boss(): Promise<Person> {
  const a = w.person(SUPERADMIN);
  await a.write('/start');
  await a.tap('O‘zbekcha');
  await a.tap('Superadmin');
  return a;
}

/** Superadmin botda do'kon ochadi; ekranda chiqqan login va parolni qaytaradi. */
async function createStore(a: Person, name: string, owner: string, username: string) {
  await a.press('z:home');
  await a.tap('Yangi do‘kon');
  await a.write(name);
  await a.write(owner);
  await a.write(username);
  await a.tap('Avtomatik');
  await a.tap('O‘tkazib');
  await a.tap('O‘tkazib');
  expect(a.screen).toContain('Tekshiring');
  expect(a.screen).toContain('********');
  await a.tap('Tasdiqlash va yaratish');
  expect(a.screen).toContain('Do‘kon yaratildi');
  const password = /Parol: <code>([a-z0-9]+)<\/code>/.exec(a.screen)![1]!;
  return { username, password };
}

async function login(p: Person, username: string, password: string, next = 'Uchinchi_parol1') {
  await p.write('/start');
  if (p.buttons.some((b) => b.text === 'O‘zbekcha')) await p.tap('O‘zbekcha');
  await p.tap('Do‘kon kirish');
  await p.write(username);
  await p.write(password);
  if (p.screen.includes('vaqtinchalik parol')) {
    await p.write(next);
    await p.write(next);
    expect(p.screen).toContain('Parol almashtirildi');
    await p.tap('Menyu');
  }
}

async function addBook(p: Person, title: string, price: string, qty: string) {
  await p.press('m:home');
  await p.tap('Yangi kitob');
  expect(p.screen).toContain('Kitob nomini kiriting');
  await p.write(title);
  expect(p.screen).toContain('so‘mda');
  await p.write(price);
  expect(p.screen).toContain('Nechta mavjud');
  await p.write(qty);
  await p.tap('Davom etish');
  await p.tap('Saqlash');
  expect(p.screen).toContain('Kitob muvaffaqiyatli qo‘shildi');
}

describe('superadmin', () => {
  it('do‘kon ochadi: login takrorlanmaydi, parol faqat xesh, ro‘yxat, tahrir, to‘xtatish va tiklash', async () => {
    const a = await boss();
    expect(a.screen).toContain('Boshqaruv');
    const { password } = await createStore(a, 'Kitob uyi', 'Aziz Karimov', 'kitob_uyi');

    // Bir xil login ikkinchi marta berilmaydi: qadamda darhol aytiladi va yaratilmaydi.
    await a.press('z:home');
    await a.tap('Yangi do‘kon');
    await a.write('Boshqa do‘kon');
    await a.write('Vali Aliyev');
    await a.write('KITOB_UYI');
    await a.write('juda-yaxshi-parol');
    await a.tap('O‘tkazib');
    await a.tap('O‘tkazib');
    await a.tap('Tasdiqlash va yaratish');
    expect(a.screen).toContain('logini band');
    expect(await w.db.shop.count()).toBe(1);

    // Parol hech qayerda ochiq yozilmagan.
    const account = await w.db.storeAccount.findFirstOrThrow();
    expect(account.passwordHash).toMatch(/^scrypt\$/);
    const dump = JSON.stringify([await w.db.auditLog.findMany(), await w.db.formDraft.findMany(), account], (_k, v) => (typeof v === 'bigint' ? String(v) : v));
    expect(dump).not.toContain(password);
    expect(dump).not.toContain('juda-yaxshi-parol');

    await a.press('z:home');
    await a.tap('Barcha do‘konlar');
    expect(a.screen).toContain('Kitob uyi');
    expect(a.screen).toContain('Aziz Karimov');
    await a.tap('1. Kitob uyi');
    expect(a.screen).toContain('kitob_uyi');
    await a.tap('Tahrirlash');
    await a.tap('Nomi');
    await a.write('Kitob uyi Chilonzor');
    expect(a.screen).toContain('Kitob uyi Chilonzor');

    await a.tap('To‘xtatish');
    await a.tap('Ha, to‘xtatish');
    expect(a.screen).toContain('Do‘kon to‘xtatildi');
    await a.tap('Faollashtirish');
    expect(a.screen).toContain('Do‘kon yana faol');

    await a.tap('Tarix');
    expect(a.screen).toContain('Do‘kon yaratildi');
    expect(a.screen).toContain('Do‘kon to‘xtatildi');
  });
});

describe('do‘kon egasi', () => {
  it('login → majburiy parol almashtirish → kitob qo‘shish, narx va son, qidiruv, chiqish', async () => {
    const a = await boss();
    const { username, password } = await createStore(a, 'Kitob uyi', 'Aziz Karimov', 'kitob_uyi');
    const owner = w.person(1);
    await owner.write('/start');
    await owner.tap('O‘zbekcha');
    await owner.tap('Do‘kon kirish');
    await owner.write(username);
    const deleted = await owner.write('xato-parol-123');
    expect(deleted.some((c) => c.method === 'deleteMessage')).toBe(true);
    expect(owner.screen).toContain('noto‘g‘ri');
    await owner.write(password);
    expect(owner.screen).toContain('vaqtinchalik parol');
    // Menyuga parolsiz o'tib bo'lmaydi.
    await owner.press('m:bk:all:0');
    expect(owner.screen).toContain('vaqtinchalik parol');
    await owner.write('yangi-parol-1');
    await owner.write('boshqa-parol-2');
    expect(owner.screen).toContain('bir xil emas');
    await owner.write('yangi-parol-1');
    await owner.write('yangi-parol-1');
    await owner.tap('Menyu');
    expect(owner.screen).toContain('Xush kelibsiz, Kitob uyi');
    expect(owner.buttons.map((b) => b.text)).toEqual(expect.arrayContaining(['📚 Kitoblarim', '➕ Yangi kitob', '📦 Ombor', '🏪 Do‘konim', '👤 Hisob sozlamalari', '🚪 Chiqish']));

    // Noto'g'ri narx va son tushunarli xato bilan qayta so'raladi.
    await owner.tap('Yangi kitob');
    await owner.write('Atomic Habits');
    await owner.write('bepul');
    expect(owner.screen).toContain('Narx tushunarsiz');
    await owner.write('85 000');
    await owner.write('-3');
    expect(owner.screen).toContain('Sonini');
    await owner.write('12');
    await owner.tap('Muallif');
    await owner.write('James Clear');
    expect(owner.screen).toContain('James Clear');
    await owner.tap('Davom etish');
    expect(owner.screen).toContain('Hammasi to‘g‘rimi');
    // Ikki marta bosilgan "Saqlash" bitta kitob ochadi.
    const save = owner.buttons.find((b) => b.text.includes('Saqlash'))!.data!;
    await Promise.all([owner.press(save), owner.press(save)]);
    expect(await w.db.offer.count()).toBe(1);

    const offer = await w.db.offer.findFirstOrThrow({ include: { book: true } });
    expect(offer).toMatchObject({ price: 8_500_000n, quantity: 12 });
    expect(offer.book.status).toBe('ACTIVE');

    await owner.press(`m:b:${offer.id}`);
    await owner.tap('Narx');
    await owner.write('90000');
    expect(owner.screen).toContain('90 000');
    await owner.tap('Soni');
    await owner.write('0');
    expect(owner.screen).toContain('Tugagan');
    await owner.tap('➕ 1');
    expect(owner.screen).toContain('Mavjud: <b>1 dona</b>');

    await addBook(owner, 'Rich Dad Poor Dad', '75000', '5');
    // Bir xil kitob ikkinchi marta qo'shilmaydi.
    await owner.press('m:home');
    await owner.tap('Yangi kitob');
    await owner.write('rich dad poor dad');
    await owner.write('70000');
    await owner.write('2');
    await owner.tap('Davom etish');
    await owner.tap('Saqlash');
    expect(owner.screen).toContain('allaqachon bor');
    expect(await w.db.offer.count()).toBe(2);

    await owner.press('m:bk:all:0');
    await owner.tap('Qidirish');
    await owner.write('atomic');
    expect(owner.screen).toContain('Atomic Habits');
    expect(owner.screen).not.toContain('Rich Dad');

    await owner.press('m:inv');
    expect(owner.screen).toContain('Kitob turlari: 2');
    expect(owner.screen).toContain('Jami nusxa: <b>6 dona</b>');

    await owner.press('m:home');
    await owner.tap('Chiqish');
    await owner.tap('Ha, chiqish');
    expect(owner.screen).toContain('Kitoblarni kashf eting');
    expect((await w.db.shop.findFirstOrThrow()).ownerId).toBeNull();
    // Chiqqandan keyin do'kon tugmalari ishlamaydi.
    await owner.press(`m:b:${offer.id}`);
    expect(owner.screen).not.toContain('Narx: <b>');
    expect(await w.db.offer.count()).toBe(2);

    // Shu Telegram'dan qayta kirish mumkin; boshqa Telegram'dan — faqat parol tiklangandan keyin.
    const other = w.person(2);
    await login(other, username, 'yangi-parol-1');
    expect(other.screen).toContain('boshqa Telegram');
    await login(owner, username, 'yangi-parol-1');
    expect(owner.screen).toContain('Xush kelibsiz');

    await a.press(`z:st:${(await w.db.shop.findFirstOrThrow()).id}`);
    await a.tap('Parolni tiklash');
    await a.tap('Ha, tiklash');
    const fresh = /Yangi parol: <code>([a-z0-9]+)<\/code>/.exec(a.screen)![1]!;
    expect((await w.db.shop.findFirstOrThrow()).ownerId).toBeNull();
    await login(other, username, fresh);
    expect(other.screen).toContain('Xush kelibsiz');
  });

  it('5 ta xato paroldan keyin kirish bloklanadi va superadminga xabar boradi', async () => {
    const a = await boss();
    const { username } = await createStore(a, 'Kitob uyi', 'Aziz Karimov', 'kitob_uyi');
    const p = w.person(1);
    await p.write('/start');
    await p.tap('O‘zbekcha');
    for (let i = 0; i < 5; i += 1) {
      await p.press('m:login');
      await p.write(username);
      await p.write(`xato-${i}-parol`);
    }
    expect(p.screen).toContain('daqiqadan keyin');
    await w.deliver();
    expect(w.sent.some((s) => s.payload['chat_id'] === SUPERADMIN && String(s.payload['text']).includes('kitob_uyi'))).toBe(true);
  });
});

describe('xaridor', () => {
  it('kirishsiz: bosh menyu, barcha kitoblar narx va son bilan, tugagan kitob yo‘q, do‘konlar, qidiruv', async () => {
    const a = await boss();
    const s1 = await createStore(a, 'Kitob uyi', 'Aziz Karimov', 'kitob_uyi');
    const s2 = await createStore(a, 'Bilim do‘koni', 'Vali Aliyev', 'bilim');
    const o1 = w.person(1);
    await login(o1, s1.username, s1.password);
    await addBook(o1, 'Atomic Habits', '85000', '12');
    await addBook(o1, 'Psychology of Money', '90000', '0');
    const o2 = w.person(2);
    await login(o2, s2.username, s2.password);
    await addBook(o2, 'Atomic Habits', '80000', '3');

    const c = w.person(5);
    await c.write('/start');
    await c.tap('O‘zbekcha');
    expect(c.screen).toContain('Kitoblarni kashf eting');
    expect(c.buttons.map((b) => b.text)).toEqual(['📚 Kitoblar', '🏪 Do‘konlar', '🔍 Qidirish', '❓ Yordam', '🔐 Do‘kon kirish', '🌐 Til']);
    await c.tap('Kitoblar');
    // Har do'konning taklifi alohida, tugagan kitob ko'rinmaydi.
    expect(c.screen).toContain('Kitob uyi · 85 000 so‘m · 12 dona');
    expect(c.screen).toContain('Bilim do‘koni · 80 000 so‘m · 3 dona');
    expect(c.screen).not.toContain('Psychology of Money');
    expect(c.screen).not.toContain('kitob_uyi');

    await c.press('home');
    await c.tap('Do‘konlar');
    expect(c.buttons.map((b) => b.text)).toEqual(expect.arrayContaining(['Kitob uyi', 'Bilim do‘koni']));
    await c.tap('Kitob uyi');
    expect(c.screen).not.toContain('kitob_uyi');

    await c.press('home');
    await c.tap('Qidirish');
    await c.write('АТОМИК');
    expect(c.screen).toContain('Topildi: 1');
    expect(c.buttons.map((b) => b.text).join(' ')).toContain('Atomic Habits');

    // Xaridor do'kon va boshqaruv tugmalarini bosa olmaydi.
    const offer = await w.db.offer.findFirstOrThrow({ where: { quantity: 12 } });
    for (const data of [`m:b:${offer.id}`, `m:e:price:${offer.id}`, 'z:home', 'z:ls:all:new:0']) {
      await c.press(data);
      expect(c.screen).not.toContain('Narx: <b>');
      expect(c.screen).not.toContain('Boshqaruv</b>');
    }
    expect(await w.db.offer.findUniqueOrThrow({ where: { id: offer.id } })).toMatchObject({ price: 8_500_000n });
  });
});

describe('ajratish', () => {
  it('A do‘kon B ning kitobini ko‘ra, o‘zgartira, o‘chira olmaydi; to‘xtatilgan do‘kon kitobi ko‘rinmaydi; superadmin ikkalasini ko‘radi', async () => {
    const a = await boss();
    const s1 = await createStore(a, 'Kitob uyi', 'Aziz Karimov', 'kitob_uyi');
    const s2 = await createStore(a, 'Bilim do‘koni', 'Vali Aliyev', 'bilim');
    const o1 = w.person(1);
    await login(o1, s1.username, s1.password);
    await addBook(o1, 'Atomic Habits', '85000', '12');
    const o2 = w.person(2);
    await login(o2, s2.username, s2.password);
    await addBook(o2, 'Ikigai', '60000', '4');
    const theirs = await w.db.offer.findFirstOrThrow({ where: { shop: { name: 'Bilim do‘koni' } } });

    for (const data of [`m:b:${theirs.id}`, `m:e:price:${theirs.id}`, `m:st:${theirs.id}:+`, `m:vis:${theirs.id}:0`, `m:delok:${theirs.id}`, `m:na:${theirs.id}`]) {
      await o1.press(data);
      expect(o1.screen).not.toContain('Ikigai');
    }
    // Forma orqali ham: boshqa do'kon kitobining narxini yozib bo'lmaydi.
    await w.db.formDraft.upsert({
      where: { userId_form: { userId: (await w.db.user.findFirstOrThrow({ where: { telegramId: 1n } })).id, form: 'store_edit' } },
      create: { userId: (await w.db.user.findFirstOrThrow({ where: { telegramId: 1n } })).id, form: 'store_edit', step: 'price', data: { offerId: theirs.id }, active: true },
      update: { step: 'price', data: { offerId: theirs.id }, active: true },
    });
    await o1.write('1000');
    expect(await w.db.offer.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({ price: 6_000_000n, quantity: 4, status: 'ACTIVE', archivedAt: null });
    // A boshqaruvga kira olmaydi.
    await o1.press('z:home');
    expect(o1.screen).not.toContain('Boshqaruv</b>');
    await o1.press('z:new');
    expect(await w.db.formDraft.count({ where: { form: 'super_new' } })).toBe(0);

    // To'xtatilgan do'kon kitoblari katalogdan yo'qoladi, ma'lumot saqlanadi.
    await a.press(`z:st:${theirs.shopId}`);
    await a.tap('To‘xtatish');
    await a.tap('Ha, to‘xtatish');
    const c = w.person(5);
    await c.write('/start');
    await c.tap('O‘zbekcha');
    await c.tap('Kitoblar');
    expect(c.screen).toContain('Atomic Habits');
    expect(c.screen).not.toContain('Ikigai');
    expect(await w.db.offer.count({ where: { shopId: theirs.shopId } })).toBe(1);
    // To'xtatilgan do'kon egasi kitob qo'sha olmaydi.
    await o2.press('m:home');
    expect(o2.screen).toContain('to‘xtatilgan');

    // Superadmin ikkala do'konni va umumiy katalogni ko'radi.
    await a.press('z:cat:0');
    expect(a.screen).toContain('Atomic Habits');
    expect(a.screen).toContain('Ikigai');
  });

  it('ochiq ariza standart holatda yo‘q: "sotaman" havolasi login ekranini ochadi', async () => {
    const p = w.person(1);
    await p.write('/start seller');
    expect(p.screen).toContain('Loginingizni yozing');
    expect(p.buttons.map((b) => b.text).join(' ')).not.toContain('ariza');
  });
});
