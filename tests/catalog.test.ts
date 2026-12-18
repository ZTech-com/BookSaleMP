import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveBooks, loadAccess, mergeBooks, moderationDigest, patchOffer, processImports, removeUnusedImages, searchBooks, stepStock,
} from '@kb/core';
import type { BookStatus } from '@kb/db';
import { createWorld, type Person, SUPERADMIN, type World } from './harness.ts';

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(() => w.close());

const ISBN = '9789943000001';
const ISBN2 = '9789943000018';
const jpeg = (color: string) => sharp({ create: { width: 600, height: 900, channels: 3, background: color } }).jpeg().toBuffer();
const photo = (id: string) => ({ photo: [{ file_id: id, file_unique_id: id, width: 600, height: 900 }] });
const doc = (id: string) => ({ document: { file_id: id, file_unique_id: id, file_name: `${id}.csv`, mime_type: 'text/csv' } });
const sentTo = (id: number, text: string) => w.sent.some((s) => s.payload['chat_id'] === id && String(s.payload['text']).includes(text));

async function boss() {
  const person = w.person(SUPERADMIN);
  await person.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(SUPERADMIN) }, data: { language: 'uz' } });
  await person.press('sec:admin');
  const user = await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(SUPERADMIN) } });
  return { person, access: await loadAccess(w.db, user.id), token: await w.login(SUPERADMIN) };
}
async function buyer(id: number, lang = 'uz') {
  const p = w.person(id, lang);
  await p.write('/start');
  await w.db.user.updateMany({ where: { telegramId: BigInt(id) }, data: { language: lang as 'uz' } });
  await p.write('/start buyer');
  return p;
}

/** Bazadagi kitob: superadmin Excel orqali kiritgandagidek tayyor karta. */
async function base(title: string, authors: string[], extra: { barcode?: string; status?: BookStatus; lang?: 'uz' | 'ru'; categoryId?: string } = {}) {
  const { createBook } = await import('@kb/core');
  return w.db.$transaction((tx) => createBook(tx, {
    title, authors, lang: extra.lang ?? 'uz', script: 'LATIN', categoryId: extra.categoryId ?? 'fiction', barcode: extra.barcode ?? null,
  }, extra.status ?? 'ACTIVE', null));
}
const sell = async (token: string, bookId: string, price = 45_000, quantity = 3) =>
  (await w.request(token, 'POST', '/api/shop/offers', { bookId, price: price * 100, quantity })).body as { offerId: string };
const find = async (q: string, filter = {}) => (await searchBooks(w.db, { q, ...filter }, 0, 20)).items.map((i) => i.title);

describe('sotuvchi chatda', () => {
  it("bazadagi kitob shtrix-kod rasmi bilan 2 ta xabarda sotuvga chiqadi va xaridorga darhol ko'rinadi", async () => {
    await base('O‘tkan kunlar', ['Abdulla Qodiriy'], { barcode: ISBN });
    const { owner } = await w.shop(1);
    await owner.message(photo(`code${ISBN}`));
    expect(owner.screen).toContain('O‘tkan kunlar');
    await owner.write('45 000 3');
    expect(owner.screen).toContain('45 000 so‘m, 3 dona');
    expect(owner.screen).toContain('Kitob sotuvga chiqdi');
    // Ketma-ket kiritish: shu ekranning o'zida keyingi kod kutiladi.
    await owner.write(ISBN);
    expect(owner.screen).toContain('Sizda bor: 45 000 so‘m, 3 dona');

    const b = await buyer(2);
    await b.write('utkan kunlar');
    await b.tap('O‘tkan');
    expect(b.screen).toContain('45 000');
    expect((await w.db.stockMovement.findMany()).map((m) => m.delta)).toEqual([3]);
  });

  it("yangi kitob: karta, moderator tasdig'i, keyin xaridor; rasm 3 o'lchamda saqlanadi", async () => {
    const { owner } = await w.shop(1);
    w.files.set('cover', await jpeg('#336699'));
    await owner.write(ISBN);
    await owner.tap('Yangi karta');
    await owner.write('Mehrobdan chayon');
    await owner.write('Abdulla Qodiriy');
    await owner.tap('O‘zbekcha');
    await owner.tap('Lotin');
    await owner.tap('Badiiy');
    await owner.tap('Yangi');
    await owner.write('rasm emas');
    expect(owner.screen).toContain('rasm kerak');
    await owner.message(photo('cover'));
    await owner.write('52 ming');
    await owner.tap('5');
    expect(owner.screen).toContain('moderatorga yuborildi');
    const b = await buyer(2);
    await b.write('mehrobdan chayon');
    expect(b.screen).toContain('hozir sotuvda yo‘q');

    const { person: a } = await boss();
    await a.tap('Yangi kitoblar (1)');
    await a.tap('Mehrobdan');
    expect(a.photo).toBe(true);
    await a.tap('✅ Tasdiqlash');
    expect(a.screen).toContain('Tasdiqlangan');
    await w.deliver();
    expect(sentTo(1, 'Tasdiqlangan yangi kitoblaringiz: 1')).toBe(true);
    await b.write(ISBN);
    expect(b.screen).toContain('52 000');

    const image = await w.db.image.findFirstOrThrow();
    for (const [size, width] of [['s', 200], ['m', 480], ['l', 600]] as const) {
      const res = await w.request(null, 'GET', `/images/${image.id}/${size}.webp`);
      expect(await sharp(res.body).metadata()).toMatchObject({ format: 'webp', width });
    }
    expect((await w.request(null, 'GET', '/images/01a28312-b86b-76df-8a2c-8197aab077c8/s.webp')).status).toBe(404);
  });

  it('ishlatilgan kitob darajasiz va 2 ta rasmsiz qabul qilinmaydi; albom rasmlari yo‘qolmaydi', async () => {
    const book = await base('Sariq devni minib', ['Xudoyberdi To‘xtaboyev'], { barcode: ISBN });
    const { owner, token } = await w.shop(1);
    await owner.write(ISBN);
    await owner.tap('ishlatilgan');
    await owner.tap('yaxshi');
    await Promise.all([1, 2, 3].map(() => owner.message(photo('p'))));
    const form = await w.db.formDraft.findFirstOrThrow({ where: { form: 'add_book' } });
    expect((form.data as { images: string[] }).images).toHaveLength(3);
    await owner.press('s:img');
    await owner.write('20000');
    await owner.tap('1');
    expect(await w.db.offer.findFirstOrThrow({ include: { images: true } })).toMatchObject({ condition: 'USED', grade: 'GOOD', quantity: 1, images: { length: 3 } });
    const bad = await w.request(token, 'POST', '/api/shop/offers', { bookId: book.id, price: 2_000_000, quantity: 1, grade: 'GOOD', imageIds: [] });
    expect(bad.body.error).toBe('err.usedImages');
  });

  it("ro'yxatda narx, son, chegirma va yashirish; noto'g'ri narx savolni qaytaradi", async () => {
    const book = await base('Kecha va kunduz', ['Cho‘lpon']);
    const { owner, token } = await w.shop(1);
    await sell(token, book.id);
    await owner.tap('Kitoblarim');
    await owner.tap('Kecha va kunduz');
    await owner.tap('➖');
    expect(owner.screen).toContain('Qoldiq: <b>2</b>');
    await owner.tap('Narx');
    await owner.write('arzon');
    expect(owner.screen).toContain('Narx tushunarsiz');
    await owner.write('50 000');
    expect(owner.screen).toContain('50 000');
    await owner.tap('Chegirma');
    await owner.write('60000');
    expect(owner.screen).toContain('asosiy narxdan past');
    await owner.write('40000');
    expect(owner.screen).toContain('<s>50 000</s>');
    await owner.tap('Yashirish');
    expect(await find('kecha')).toEqual([]);
    await owner.tap('Ko‘rsatish');
    expect(await find('kecha')).toEqual(['Kecha va kunduz']);
    await owner.tap('O‘chirish');
    await owner.tap('Ha, olib tashlash');
    expect(owner.screen).toContain('bo‘sh');
    expect((await w.db.stockMovement.findMany({ orderBy: { id: 'asc' } })).map((m) => m.delta)).toEqual([3, -1, -2]);
  });
});

describe('qidiruv', () => {
  beforeEach(async () => {
    const { token } = await w.shop(1);
    for (const [title, author, barcode] of [
      ['O‘tkan kunlar', 'Abdulla Qodiriy', ISBN], ['Mehrobdan chayon', 'Abdulla Qodiriy'], ['Yulduzli tunlar', 'Pirimqul Qodirov'],
      ['Хамса', 'Alisher Navoiy'], ['Shum bola', 'G‘afur G‘ulom'], ['Ikki eshik orasi', 'O‘tkir Hoshimov'],
    ] as const) await sell(token, (await base(title, [author], barcode ? { barcode } : {})).id);
  });

  it('lotin, kirill va har xil apostrof bir xil natija beradi', async () => {
    for (const q of ['O‘tkan kunlar', "o'tkan kunlar", 'oʻtkan kunlar', 'o`tkan kunlar', 'Ўткан кунлар', 'утган кунлар', 'УТКАН КУНЛАР', 'qodiriy kunlar', ISBN, 'ISBN 978-9943-0000-0-1'])
      expect(await find(q), q).toEqual(['O‘tkan kunlar']);
    for (const q of ['xamsa', 'hamsa', 'Хамса', 'ҳамса']) expect(await find(q), q).toEqual(['Хамса']);
    for (const q of ['gafur gulom', 'Ғафур Ғулом', 'g‘ofur g‘ulom']) expect(await find(q), q).toEqual(['Shum bola']);
  });

  it('1-2 harf xato kechiriladi, boshqa kitob qo‘shilib ketmaydi', async () => {
    for (const q of ['otkan kunla', 'o‘tgan kunlar', 'utkn kunlar']) expect((await find(q))[0], q).toBe('O‘tkan kunlar');
    expect(await find('yuldzli tunlar')).toEqual(['Yulduzli tunlar']);
    expect(await find('shum bla')).toEqual(['Shum bola']);
  });

  it("topilmasa bo'sh ekran chiqmaydi", async () => {
    const b = await buyer(2);
    await b.write('garri potter va falsafa toshi');
    expect(b.screen).toContain('Bunday kitob hozir sotuvda yo‘q');
    expect(b.buttons.length).toBeGreaterThan(0);
    const { body } = await w.request(await w.login(2), 'GET', `/api/books?q=${encodeURIComponent('kunlar')}&lang=ru`);
    expect(body).toMatchObject({ total: 0, items: [] });
    expect(body.similar[0].title).toBe('O‘tkan kunlar');
    const logged = await w.db.searchLog.findFirstOrThrow({ where: { found: 0 } });
    expect(Object.keys(logged)).not.toContain('userId');
  });

  it('filtrlar va saralash', async () => {
    const { token } = await w.shop(3, 'Ikkinchi');
    await w.db.shop.updateMany({ where: { name: 'Ikkinchi' }, data: { region: 'SA', workDays: [] } });
    const hamsa = await w.db.book.findFirstOrThrow({ where: { title: 'Хамса' } });
    await sell(token, hamsa.id, 10_000);
    const get = async (query: string) => (await w.request(token, 'GET', `/api/books?${query}`)).body.items.map((i: { title: string }) => i.title);
    expect(await get('region=SA')).toEqual(['Хамса']);
    expect(await get('region=SA&today=true')).toEqual([]);
    expect(await get('max=2000000')).toEqual(['Хамса']);
    expect((await get('sort=cheap'))[0]).toBe('Хамса');
    expect(await get('condition=USED')).toEqual([]);
    expect(await get('category=children')).toEqual([]);
    const card = (await w.request(token, 'GET', `/api/books/${hamsa.id}`)).body;
    expect(card.offers.map((o: { price: number }) => o.price)).toEqual([1_000_000, 4_500_000]);
  });

  it("inline rejim kitob kartasiga olib boradi, sevimli va shikoyat ishlaydi", async () => {
    const b = await buyer(2);
    const calls = await b.inline('shum');
    const [result] = calls.find((c) => c.method === 'answerInlineQuery')!.payload['results'];
    expect(JSON.stringify(result)).toContain('Shum bola');
    const start = /start=(book_[\w-]+)/.exec(JSON.stringify(result))![1];
    await b.write(`/start ${start}`);
    expect(b.screen).toContain('Shum bola');
    await b.tap('Sevimli');
    await b.tap('Shikoyat');
    await b.tap('Qaroqchi');
    expect(await w.db.complaint.count()).toBe(1);
    await b.write('/start buyer');
    await b.tap('Sevimlilar');
    expect(b.buttons.some((x) => x.text.includes('Shum bola'))).toBe(true);
    await boss();
    const book = await w.db.book.findFirstOrThrow({ where: { title: 'Shum bola' } });
    const { body } = await w.request(await w.login(SUPERADMIN), 'GET', '/api/admin/complaints');
    expect(body.items).toMatchObject([{ id: book.id, count: 1 }]);
  });
});

describe('moderatsiya', () => {
  it('kitob barcha do‘konlarda birdaniga yashirinadi va qayta ochiladi', async () => {
    const book = await base('Taqiqlangan', ['Noma’lum'], { barcode: ISBN });
    const one = await w.shop(1);
    const two = await w.shop(2);
    await sell(one.token, book.id);
    await sell(two.token, book.id);
    const { person: a } = await boss();
    await a.press(`a:bk:${book.id}`);
    await a.tap('Yashirish');
    await a.tap('Boshqa sabab');
    await a.write('Nashr huquqi shubhali');
    expect(a.screen).toContain('Yashirilgan');
    await w.deliver();
    for (const id of [1, 2]) expect(sentTo(id, 'Nashr huquqi shubhali')).toBe(true);
    expect(await find('taqiqlangan')).toEqual([]);
    expect((await w.request(one.token, 'GET', `/api/books/${book.id}`)).status).toBe(404);
    expect((await w.request(one.token, 'POST', '/api/shop/offers', { bookId: book.id, price: 4_000_000, quantity: 1 })).body.error).toBe('err.bookBlocked');
    await a.tap('Qayta ochish');
    expect(await find('taqiqlangan')).toEqual(['Taqiqlangan']);
  });

  it('dublikat birlashganda qoldiq, sevimli, eski havola va shtrix-kod saqlanadi', async () => {
    const into = await base('O‘tkan kunlar', ['Abdulla Qodiriy'], { barcode: ISBN });
    const from = await base('Utgan kunlar', ['A. Qodiriy'], { barcode: ISBN2 });
    const one = await w.shop(1);
    const two = await w.shop(2);
    await sell(one.token, into.id, 45_000, 3);
    await sell(one.token, from.id, 40_000, 2);
    await sell(two.token, from.id, 42_000, 4);
    await w.request(one.token, 'PUT', `/api/books/${from.id}/favorite`, { on: true });
    const { access } = await boss();
    await mergeBooks(w.db, access, from.id, into.id);
    const card = (await w.request(one.token, 'GET', `/api/books/${from.id}`)).body;
    expect(card).toMatchObject({ id: into.id, favorite: true });
    expect(card.offers.map((o: { price: number }) => o.price)).toEqual([4_200_000, 4_500_000]);
    const live = await w.db.offer.findMany({ where: { archivedAt: null }, orderBy: { quantity: 'asc' } });
    expect(live.map((o) => o.quantity)).toEqual([4, 5]);
    for (const q of [ISBN2, 'utgan kunlar', 'O‘tkan kunlar']) expect(await find(q), q).toEqual(['O‘tkan kunlar']);
    await expect(mergeBooks(w.db, access, into.id, into.id)).rejects.toThrow('err.mergeSame');
  });

  it("diniy bo'lim yopiq, moderatorga xabar soatiga bittadan ko'p ketmaydi", async () => {
    const { token, access } = await boss();
    const name = { uz: 'Diniy', cy: 'Диний', ru: 'Религия' };
    expect((await w.request(token, 'PUT', '/api/admin/categories/religious', { name, enabled: true, sort: 8 })).body.error).toBe('err.religiousClosed');
    await expect(base('Diniy kitob', ['Muallif'], { categoryId: 'religious' })).rejects.toThrow('err.category');
    const book = await base('Yangi kitob', ['Muallif'], { status: 'PENDING' });
    const noon = new Date(new Date().toISOString().slice(0, 10) + 'T07:00:00Z');
    await moderationDigest(w.db, new Date(noon.getTime() + 9 * 3_600_000));
    expect(await w.db.outboxMessage.count()).toBe(0);
    const day = new Date(Math.max(noon.getTime(), Date.now() + 1000));
    day.setUTCHours(7);
    if (day.getTime() < Date.now()) day.setUTCDate(day.getUTCDate() + 1);
    await moderationDigest(w.db, day);
    await moderationDigest(w.db, day);
    expect(await w.db.outboxMessage.count()).toBe(1);
    expect(await Promise.all([approveBooks(w.db, access, [book.id]), approveBooks(w.db, access, [book.id])]).then((r) => r.sort())).toEqual([0, 1]);
  });
});

describe('import', () => {
  const run = async () => {
    while (await processImports(w.db));
    await w.deliver();
  };

  it("chatda: xato qatorlar oldin ko'rinadi, to'g'rilari kiradi, qayta yuborilsa yangilanadi", async () => {
    await base('O‘tkan kunlar', ['Abdulla Qodiriy'], { barcode: ISBN });
    const { owner } = await w.shop(1);
    const csv = [
      'Shtrix-kod;Nomi;Muallif;Narxi;Soni;Tili;Bo‘limi', `${ISBN};;;45000;3;;`, ';Yangi kitob;Yangi Muallif;30 000;2;o‘zbekcha;Badiiy',
      ';Narxsiz;Kimdir;arzon;1;o‘zbekcha;Badiiy', `${ISBN2};;;20000;1;;`, `${ISBN};;;46000;1;;`,
    ].join('\r\n');
    w.files.set('csv', Buffer.from(csv));
    await owner.message(doc('csv'));
    expect(owner.screen).toContain('To‘g‘ri qatorlar: 2');
    expect(owner.screen).toContain('Xato qatorlar: 3');
    expect(owner.screen).toContain('4-qator');
    expect(await w.db.offer.count()).toBe(0);
    await owner.tap('To‘g‘ri qatorlarni');
    await run();
    expect(sentTo(1, 'Qo‘shildi: 2')).toBe(true);
    expect(await find('utkan kunlar')).toEqual(['O‘tkan kunlar']);
    expect((await w.db.book.findFirstOrThrow({ where: { title: 'Yangi kitob' } })).status).toBe('PENDING');

    w.files.set('csv', Buffer.from(csv.replace('45000;3', '47000;9')));
    await owner.message(doc('csv'));
    await owner.tap('To‘g‘ri qatorlarni');
    await run();
    expect(sentTo(1, 'Yangilandi: 2')).toBe(true);
    expect(await w.db.offer.count()).toBe(2);
    expect((await w.db.offer.findFirstOrThrow({ where: { book: { barcode: ISBN } } })).quantity).toBe(9);
  });

  it('namuna Excel fayl xatosiz o‘qiladi; buzuq fayl aniq xato beradi; boshqa odam importni ko‘rmaydi', async () => {
    const { token } = await w.shop(1);
    const other = await w.shop(2);
    const template = fs.readFileSync(path.join(import.meta.dirname, '../apps/api/assets/namuna.xlsx'));
    const { body } = await w.upload(token, '/api/shop/imports', template);
    expect(body).toMatchObject({ status: 'DRAFT', total: 2, errors: [] });
    expect((await w.upload(token, '/api/shop/imports', Buffer.from([0x50, 0x4b, 1, 2, 3]))).body.error).toBe('err.importFile');
    expect((await w.upload(token, '/api/shop/imports', Buffer.from('a;b\n1;2'))).body.error).toBe('err.importColumns');
    expect((await w.request(other.token, 'GET', `/api/imports/${body.id}`)).status).toBe(404);
    expect((await w.request(other.token, 'POST', `/api/imports/${body.id}/start`)).status).toBe(404);
    expect((await w.request(token, 'POST', `/api/imports/${body.id}/start`)).status).toBe(200);
    expect((await w.request(token, 'POST', `/api/imports/${body.id}/start`)).body.error).toBe('err.importStarted');
    await run();
    expect((await w.request(token, 'GET', `/api/imports/${body.id}`)).body).toMatchObject({ status: 'DONE', added: 2, processed: 2 });
  });

  it('superadmin bazaga kiritadi, bor kitob takrorlanmaydi', async () => {
    await base('O‘tkan kunlar', ['Abdulla Qodiriy'], { barcode: ISBN });
    const { token } = await boss();
    const csv = `Nomi,Muallif,Tili,Bo‘limi,Shtrix-kod\nO‘tkan kunlar,Abdulla Qodiriy,o‘zbekcha,Badiiy,${ISBN}\nХамса,Алишер Навоий,ўзбекча,Бадиий,${ISBN2}`;
    const { body } = await w.upload(token, '/api/admin/imports', Buffer.from(csv));
    expect(body).toMatchObject({ total: 2, errors: [] });
    await w.request(token, 'POST', `/api/imports/${body.id}/start`);
    await run();
    expect(await w.db.book.count()).toBe(2);
    expect(await w.db.book.findFirstOrThrow({ where: { barcode: ISBN2 } })).toMatchObject({ status: 'ACTIVE', script: 'CYRILLIC' });
  });
});

describe('ilova API', () => {
  it("boshqa do'kon ID si bilan so'rov har manzilda 404 beradi", async () => {
    const book = await base('Kitob', ['Muallif']);
    const mine = await w.shop(1);
    const other = await w.shop(2);
    const { offerId } = await sell(mine.token, book.id);
    const pending = await w.db.$transaction(async (tx) => (await import('@kb/core')).createBook(tx,
      { title: 'Tekshiruvdagi', authors: ['Muallif'], lang: 'uz', script: 'LATIN', categoryId: 'fiction' }, 'PENDING', mine.id));
    const bookBody = { title: 'Boshqa', authors: ['X'], lang: 'uz', script: 'LATIN', categoryId: 'fiction' };
    const routes: [string, string, unknown?][] = [
      ['GET', `/api/shop/offers/${offerId}`], ['PATCH', `/api/shop/offers/${offerId}`, { price: 100_000 }], ['POST', `/api/shop/offers/${offerId}/archive`],
      ['POST', `/api/shop/offers/${offerId}/step`, { delta: 1 }], ['PUT', `/api/shop/books/${pending.id}`, bookBody],
    ];
    for (const [m, url, b] of routes) expect((await w.request(other.token, m, url, b)).status, `${m} ${url}`).toBe(404);
    const bulk = await w.request(other.token, 'POST', '/api/shop/offers/bulk', { ids: [offerId], action: { type: 'hide' } });
    expect(bulk.body).toEqual({ changed: 0, skipped: 0 });
    for (const data of ['of', 'inc', 'dec', 'vis', 'del', 'delc', 'conf', 'nosale']) {
      await other.owner.press(`s:${data}:${offerId}`);
      expect(other.owner.toast, data).toContain('topilmadi');
    }
    const image = (await w.upload(mine.token, '/api/shop/images', await jpeg('red'))).body.id;
    const stolen = await w.request(other.token, 'POST', '/api/shop/books', { book: { ...bookBody, coverImageId: image }, offer: { price: 2_000_000, quantity: 1 } });
    expect(stolen.body.error).toBe('err.imageMissing');
    expect(await w.db.offer.findFirstOrThrow()).toMatchObject({ quantity: 3, status: 'ACTIVE', price: 4_500_000n });

    // Do'koni yo'q odamga sotuvchi manzillari umuman yo'q.
    await buyer(3);
    const stranger = await w.login(3);
    const spec = (await w.request(null, 'GET', '/api/openapi.json')).body.paths as Record<string, object>;
    const shopRoutes = Object.entries(spec).filter(([url]) => url.startsWith('/api/shop/')).flatMap(([url, methods]) => Object.keys(methods).map((m) => [m.toUpperCase(), url] as const));
    expect(shopRoutes).toHaveLength(14);
    const bodies: Record<string, unknown> = {
      'POST /api/shop/books': { book: { ...bookBody, coverImageId: image }, offer: { price: 2_000_000, quantity: 1 } }, 'PUT /api/shop/books/{id}': bookBody,
      'POST /api/shop/offers': { bookId: book.id, price: 2_000_000, quantity: 1 }, 'PATCH /api/shop/offers/{id}': { price: 2_000_000 }, 'POST /api/shop/offers/{id}/step': { delta: 1 },
      'POST /api/shop/offers/bulk': { ids: null, action: { type: 'hide' } },
    };
    for (const [m, url] of shopRoutes) {
      const real = url.replace('{id}', offerId) + (url.endsWith('lookup') ? '?q=kitob' : '');
      expect((await w.request(stranger, m, real, bodies[`${m} ${url}`])).status, `${m} ${url}`).toBe(404);
      expect((await w.request(null, m, real, bodies[`${m} ${url}`])).status, `tokensiz ${m} ${url}`).toBe(401);
    }
  });

  it('yangi kitob, ommaviy amallar, kartani tuzatish', async () => {
    const { token } = await w.shop(1);
    const cover = (await w.upload(token, '/api/shop/images', await jpeg('blue'))).body.id;
    const book = { title: 'Yangi', authors: ['A'], lang: 'uz', script: 'LATIN', categoryId: 'fiction', barcode: '978-9943-0000-0-1', coverImageId: cover };
    const made = await w.request(token, 'POST', '/api/shop/books', { book, offer: { price: 3_000_000, quantity: 2 } });
    expect(made.body).toMatchObject({ bookStatus: 'PENDING' });
    expect((await w.request(token, 'POST', '/api/shop/books', { book, offer: { price: 3_000_000, quantity: 2 } })).body.error).toBe('err.barcodeTaken');
    expect((await w.request(token, 'PUT', `/api/shop/books/${made.body.bookId}`, { ...book, title: 'Yangi nom' })).status).toBe(200);
    expect((await w.request(token, 'GET', `/api/shop/lookup?q=${ISBN}`)).body).toMatchObject({ barcode: ISBN, mine: { quantity: 2 }, items: [{ title: 'Yangi nom' }] });

    await sell(token, (await base('Arzon', ['B'])).id, 1_000);
    const bulk = async (action: object) => (await w.request(token, 'POST', '/api/shop/offers/bulk', { ids: null, action })).body;
    expect(await bulk({ type: 'price', percent: -50 })).toEqual({ changed: 1, skipped: 1 });
    expect(await bulk({ type: 'discount', percent: 10 })).toEqual({ changed: 1, skipped: 1 });
    const { items } = (await w.request(token, 'GET', '/api/shop/offers?q=yangi')).body;
    expect(items).toMatchObject([{ price: 1_500_000, salePrice: 1_350_000, quantity: 2 }]);
    expect(await bulk({ type: 'discount', percent: 0 })).toEqual({ changed: 2, skipped: 0 });
    expect(await bulk({ type: 'hide' })).toEqual({ changed: 2, skipped: 0 });
    expect((await w.request(token, 'GET', '/api/shop/offers?filter=hidden')).body.total).toBe(2);
    expect((await w.request(token, 'POST', '/api/shop/imports/template')).status).toBe(200);
    expect(w.sent.at(-1)?.method).toBe('sendDocument');
    expect((await w.upload(token, '/api/shop/images', Buffer.from('rasm emas'))).body.error).toBe('err.imageType');
    const huge = await w.upload(token, '/api/shop/images', Buffer.alloc(11 * 1024 * 1024));
    expect([huge.status, huge.body.error]).toEqual([413, 'err.fileSize']);
  });
});

describe('qoldiq', () => {
  it("parallel o'zgarishlar yo'qolmaydi, manfiyga tushmaydi, tarix va qoldiq bazada himoyalangan", async () => {
    const book = await base('Kitob', ['Muallif']);
    const { token, owner } = await w.shop(1);
    const user = await w.db.user.findUniqueOrThrow({ where: { telegramId: BigInt(owner.id) } });
    const { offerId } = await sell(token, book.id, 45_000, 5);
    await Promise.all(Array.from({ length: 12 }, () => stepStock(w.db, user.id, offerId, -1)));
    expect((await w.db.offer.findFirstOrThrow()).quantity).toBe(0);
    await Promise.all(Array.from({ length: 7 }, () => stepStock(w.db, user.id, offerId, 1)));
    await Promise.all([sell(token, book.id, 45_000, 4), sell(token, book.id, 45_000, 4)]);
    expect(await w.db.offer.count()).toBe(1);
    const sum = (await w.db.stockMovement.aggregate({ _sum: { delta: true } }))._sum.delta;
    expect([sum, (await w.db.offer.findFirstOrThrow()).quantity, (await w.db.stock.findFirstOrThrow()).quantity]).toEqual([4, 4, 4]);
    await expect(w.db.offer.update({ where: { id: offerId }, data: { quantity: 99 } })).rejects.toThrow(/stock_movements/);
    await expect(w.db.stock.updateMany({ data: { quantity: 99 } })).rejects.toThrow(/stock_movements/);
    await expect(w.db.stockMovement.deleteMany()).rejects.toThrow(/append-only/);
    await w.db.shop.updateMany({ data: { status: 'SUSPENDED' } });
    await expect(patchOffer(w.db, user.id, offerId, { price: 5_000_000 })).rejects.toThrow('err.shopSuspended');
  });
});

it('har tugma Telegramning 64 bayt chegarasiga sig‘adi', async () => {
  await base('Kitob', ['Muallif'], { barcode: ISBN });
  const { owner, token } = await w.shop(1);
  await w.request(token, 'GET', '/api/me');
  const { person: a } = await boss();
  const walk = async (p: Person, start: string) => {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length && seen.size < 120) {
      const data = queue.shift()!;
      if (seen.has(data)) continue;
      seen.add(data);
      await p.press(data);
      queue.push(...p.buttons.flatMap((b) => (b.data && !seen.has(b.data) ? [b.data] : [])));
    }
    return [...seen];
  };
  await owner.write(`${ISBN}`);
  await owner.write('45000 3');
  const all = [...(await walk(owner, 's:bks:all:0')), ...(await walk(a, 'a:bks:0')), ...(await walk(a, 'sec:admin'))];
  expect(all.length).toBeGreaterThan(40);
  for (const data of all) expect(Buffer.byteLength(data), data).toBeLessThanOrEqual(64);
});

it("S3 ombori: rasm imzolangan so'rov bilan yoziladi va o'qiladi, yo'q rasm 404 beradi", async () => {
  const files = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const key = req.url!.split('?')[0]!;
    if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=kalit/')) return void res.writeHead(403).end();
    if (req.method === 'PUT') {
      const body: Buffer[] = [];
      for await (const part of req) body.push(part as Buffer);
      files.set(key, Buffer.concat(body));
      return void res.writeHead(200).end();
    }
    if (req.method === 'DELETE') {
      files.delete(key);
      return void res.writeHead(204).end();
    }
    const found = files.get(key);
    if (found) return void res.writeHead(200, { 'content-type': 'image/webp' }).end(found);
    res.writeHead(404, { 'content-type': 'application/xml' }).end('<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>yo\'q</Message></Error>');
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  await w.close();
  const S3_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  w = await createWorld({ S3_ENDPOINT, S3_REGION: 'uz', S3_BUCKET: 'kitoblar', S3_ACCESS_KEY: 'kalit', S3_SECRET_KEY: 'sir' });
  const { token } = await w.shop(1);
  const { body } = await w.upload(token, '/api/shop/images', await jpeg('green'));
  expect([...files.keys()].sort()).toEqual(['l', 'm', 's'].map((size) => `/kitoblar/images/${body.id}/${size}.webp`));
  const read = await w.request(null, 'GET', `/images/${body.id}/s.webp`);
  expect((await sharp(read.body).metadata()).format).toBe('webp');
  // Biriktirilmagan rasm bir hafta turadi, keyin bazadan ham, ombordan ham o'chadi.
  expect(await removeUnusedImages(w.db, w.deps.storage)).toBe(0);
  await w.db.image.update({ where: { id: body.id }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
  expect(await removeUnusedImages(w.db, w.deps.storage)).toBe(1);
  expect(files.size).toBe(0);
  expect((await w.request(null, 'GET', `/images/${body.id}/s.webp`)).status).toBe(404);
  server.close();
});
