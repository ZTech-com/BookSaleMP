import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanFound, type IsbnFound, remoteIsbnSource } from '@kb/core';
import { createWorld, type World } from './harness.ts';

const ISBN = '9780140449136';
const LOCAL = '4780000000007';
const FOUND: IsbnFound = {
  title: 'Crime and Punishment', authors: ['Fyodor Dostoyevsky'], publisher: 'Penguin Classics', year: 2003, pages: 671, lang: 'en', source: 'openlibrary',
};

/** Tashqi manbalar o'rnida: manzil bo'yicha tayyor javob, qolganiga 404. */
function fakeFetch(routes: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    const body = key === undefined ? undefined : routes[key];
    if (body instanceof Error) throw body;
    return body === undefined ? new Response('no', { status: 404 }) : Response.json(body);
  }) as typeof fetch;
}

describe('ISBN manbalari', () => {
  it("Open Library javobidan forma maydonlari olinadi, chegaradan oshgani tashlanadi", async () => {
    const source = remoteIsbnSource({ fetcher: fakeFetch({
      'openlibrary.org': {
        [`ISBN:${ISBN}`]: {
          title: '  Crime  and Punishment ', authors: [{ name: 'Fyodor Dostoyevsky' }, { name: 'Fyodor Dostoyevsky' }], publishers: [{ name: 'Penguin Classics' }],
          publish_date: 'March 2003', number_of_pages: 671,
        },
      },
    }) });
    expect(await source(ISBN)).toEqual({ ...FOUND, lang: null });
  });

  it("Open Library da yo'q bo'lsa Google Books; ISBN aynan mos kelmagan natija olinmaydi", async () => {
    const calls: string[] = [];
    const volume = (id: string, title: string) => ({
      volumeInfo: { title, authors: ['A. Author'], language: 'ru', publishedDate: '2019-05-01', pageCount: 0, industryIdentifiers: [{ type: 'ISBN_13', identifier: id }] },
    });
    const source = remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': {}, 'googleapis.com': { items: [volume('9999999999999', 'Boshqa kitob'), volume(ISBN, 'To‘g‘ri kitob')] } }, calls) });
    expect(await source(ISBN)).toEqual({ title: 'To‘g‘ri kitob', authors: ['A. Author'], publisher: null, year: 2019, pages: null, lang: 'ru', source: 'google' });
    expect(calls).toHaveLength(2);
    expect(await remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': {}, 'googleapis.com': { items: [volume('9999999999999', 'Boshqa')] } }) })(ISBN)).toBeNull();
  });

  it("biror manba ishlamasa va hech narsa topilmasa xato beradi (keshga yozilmaydi); hammasi javob bersa topilmadi deydi", async () => {
    await expect(remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': new Error('tarmoq'), 'googleapis.com': new Error('tarmoq') }) })(ISBN)).rejects.toThrow();
    await expect(remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': new Error('tarmoq'), 'googleapis.com': {} }) })(ISBN)).rejects.toThrow();
    expect(await remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': {}, 'googleapis.com': {} }) })(ISBN)).toBeNull();
    const urls: string[] = [];
    await remoteIsbnSource({ fetcher: fakeFetch({ 'openlibrary.org': {}, 'googleapis.com': {} }, urls), googleKey: 'k-1' })(ISBN);
    expect(urls[1]).toContain('&key=k-1');
  });

  it("nomi yoki muallifi yo'q natija qabul qilinmaydi, hech narsa o'ylab topilmaydi", () => {
    expect(cleanFound({ title: 'Nom', authors: [] }, 'google')).toBeNull();
    expect(cleanFound({ title: '', authors: ['A'] }, 'google')).toBeNull();
    expect(cleanFound({ title: 'x'.repeat(201), authors: ['A'] }, 'google')).toBeNull();
    expect(cleanFound({ title: 'Nom', authors: ['A'], year: 'n.d.', pages: -5, lang: 'fr', publisher: 'p'.repeat(121) }, 'google'))
      .toEqual({ title: 'Nom', authors: ['A'], publisher: null, year: null, pages: null, lang: null, source: 'google' });
  });
});

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(() => w.close());

describe("noma'lum ISBN sotuvchiga", () => {
  it("ilovada topilgan ma'lumot qaytadi va keshlanadi; mahalliy shtrix-kod va bazadagi kitob tashqariga so'ralmaydi", async () => {
    w.isbn.books.set(ISBN, FOUND);
    const { token } = await w.shop(1);
    const first = await w.request(token, 'GET', `/api/shop/lookup?q=${ISBN}`);
    expect(first.body).toMatchObject({ barcode: ISBN, items: [], found: FOUND });
    await w.request(token, 'GET', `/api/shop/lookup?q=978-0-14-044913-6`);
    expect(w.isbn.calls).toEqual([ISBN]);

    expect((await w.request(token, 'GET', `/api/shop/lookup?q=${LOCAL}`)).body).toMatchObject({ barcode: LOCAL, found: null });
    expect(w.isbn.calls).toEqual([ISBN]);
  });

  it("manba ishlamasa karta qo'lda ochiladi va keyingi safar qayta so'raladi", async () => {
    w.isbn.down = true;
    const { token } = await w.shop(1);
    expect((await w.request(token, 'GET', `/api/shop/lookup?q=${ISBN}`)).body).toMatchObject({ barcode: ISBN, found: null });
    expect(await w.db.isbnMetadata.count()).toBe(0);
    w.isbn.down = false;
    w.isbn.books.set(ISBN, FOUND);
    expect((await w.request(token, 'GET', `/api/shop/lookup?q=${ISBN}`)).body).toMatchObject({ found: { title: FOUND.title } });
    expect(w.isbn.calls).toEqual([ISBN, ISBN]);
  });

  it("chatda: ma'lumot ko'rsatiladi, tasdiqlansa nom va muallif so'ralmaydi, nashriyot va yil kartaga yoziladi", async () => {
    w.isbn.books.set(ISBN, FOUND);
    const { owner } = await w.shop(1);
    w.files.set('cover', await sharp({ create: { width: 600, height: 900, channels: 3, background: '#884422' } }).jpeg().toBuffer());
    await owner.write(ISBN);
    expect(owner.screen).toContain('Crime and Punishment');
    expect(owner.screen).toContain('Open Library');
    expect(owner.screen).toContain('671 bet');
    await owner.tap('To‘g‘ri, davom etish');
    expect(owner.screen).toContain('Fyodor Dostoyevsky');
    await owner.tap('Inglizcha');
    await owner.tap('Lotin');
    await owner.tap('Badiiy');
    await owner.tap('Yangi');
    await owner.message({ photo: [{ file_id: 'cover', file_unique_id: 'cover', width: 600, height: 900 }] });
    await owner.write('90 ming');
    await owner.tap('2');
    expect(owner.screen).toContain('moderatorga yuborildi');
    const book = await w.db.book.findUniqueOrThrow({ where: { barcode: ISBN }, include: { publisher: true, authors: { include: { author: true } } } });
    expect(book).toMatchObject({ title: FOUND.title, year: 2003, pages: 671, status: 'PENDING', publisher: { name: 'Penguin Classics' } });
    expect(book.authors.map((a) => a.author.name)).toEqual(['Fyodor Dostoyevsky']);
  });

  it("chatda: «Qo'lda kiritish» oddiy forma bilan boshlanadi", async () => {
    w.isbn.books.set(ISBN, FOUND);
    const { owner } = await w.shop(1);
    await owner.write(ISBN);
    await owner.tap('Qo‘lda kiritish');
    expect(owner.screen).not.toContain('Crime');
    await owner.write('Jinoyat va jazo');
    expect(owner.screen).toContain('Jinoyat va jazo');
  });
});
