import { type BookLang, Prisma, type Tx } from '@kb/db';
import { isIsbn } from './barcode.ts';

/** Tashqi bazada topilgan kitob ma'lumoti. Faqat formani to'ldiradi: sotuvchi tekshirib, o'zi saqlaydi. */
export interface IsbnFound {
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
  pages: number | null;
  /** Manba tilni aytmasa, null: sotuvchi o'zi tanlaydi. */
  lang: BookLang | null;
  source: 'openlibrary' | 'google';
}

/** Tashqi manba. Javob bermasa yoki xato qaytarsa, istisno tashlaydi: bunday natija keshga yozilmaydi. */
export type IsbnSource = (isbn: string) => Promise<IsbnFound | null>;

const FOUND_DAYS = 90;
const MISSING_DAYS = 7;
const TIMEOUT = 5000;
const DAY = 86_400_000;
const HEADERS = { 'User-Agent': 'KitobBor (book marketplace catalog lookup)', Accept: 'application/json' };

const text = (v: unknown, max: number) => {
  if (typeof v !== 'string') return null;
  const clean = v.replace(/\s+/g, ' ').trim();
  return clean && clean.length <= max ? clean : null;
};
const yearOf = (v: unknown) => {
  const year = Number(/\b(1[89]\d\d|20\d\d)\b/.exec(typeof v === 'string' ? v : String(v ?? ''))?.[1]);
  return year >= 1800 && year <= 2100 ? year : null;
};
const pagesOf = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10_000 ? (v as number) : null);
const LANGS: Record<string, BookLang> = { uz: 'uz', uzb: 'uz', ru: 'ru', rus: 'ru', en: 'en', eng: 'en', kaa: 'qr' };

/** Manba nima bersa ham, natija kitob formasining chegaralariga sig'adi. Nomi yoki muallifi yo'q natija qabul qilinmaydi. */
export function cleanFound(raw: { title?: unknown; subtitle?: unknown; authors?: unknown[]; publisher?: unknown; year?: unknown; pages?: unknown; lang?: unknown }, source: IsbnFound['source']): IsbnFound | null {
  const title = text(raw.title, 200);
  const subtitle = text(raw.subtitle, 200);
  const full = title && subtitle && `${title}: ${subtitle}`.length <= 200 ? `${title}: ${subtitle}` : title;
  const authors = [...new Set((raw.authors ?? []).map((a) => text(a, 100)).filter((a) => a !== null))].slice(0, 10);
  if (!full || authors.length === 0) return null;
  return {
    title: full, authors, publisher: text(raw.publisher, 120), year: yearOf(raw.year), pages: pagesOf(raw.pages),
    lang: typeof raw.lang === 'string' ? (LANGS[raw.lang.toLowerCase()] ?? null) : null, source,
  };
}

async function getJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  const res = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.json();
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null ? (v as Obj) : {});
const names = (v: unknown) => (Array.isArray(v) ? v.map((x) => obj(x)['name']) : []);

/** https://openlibrary.org/dev/docs/api/books: kalit kerak emas. */
async function openLibrary(isbn: string, fetcher: typeof fetch): Promise<IsbnFound | null> {
  const body = obj(await getJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, fetcher));
  const book = obj(body[`ISBN:${isbn}`]);
  if (!Object.keys(book).length) return null;
  return cleanFound({
    title: book['title'], subtitle: book['subtitle'], authors: names(book['authors']), publisher: names(book['publishers'])[0],
    year: book['publish_date'], pages: book['number_of_pages'],
  }, 'openlibrary');
}

/** https://developers.google.com/books/docs/v1/using: kalitsiz ham ishlaydi, lekin kalitsiz kunlik umumiy limit tez tugaydi (429). Qidiruv taxminiy, shuning uchun ISBN aynan mos kelishi tekshiriladi. */
async function googleBooks(isbn: string, fetcher: typeof fetch, key: string): Promise<IsbnFound | null> {
  const body = obj(await getJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&maxResults=5${key ? `&key=${encodeURIComponent(key)}` : ''}`, fetcher));
  const isbn10 = isbn.startsWith('978') ? isbn.slice(3, 12) : null;
  for (const item of Array.isArray(body['items']) ? body['items'] : []) {
    const info = obj(obj(item)['volumeInfo']);
    const ids = (Array.isArray(info['industryIdentifiers']) ? info['industryIdentifiers'] : []).map((x) => String(obj(x)['identifier'] ?? '').toUpperCase());
    if (!ids.some((id) => id === isbn || (isbn10 !== null && id.length === 10 && id.startsWith(isbn10)))) continue;
    const found = cleanFound({
      title: info['title'], subtitle: info['subtitle'], authors: Array.isArray(info['authors']) ? info['authors'] : [], publisher: info['publisher'],
      year: info['publishedDate'], pages: info['pageCount'], lang: info['language'],
    }, 'google');
    if (found) return found;
  }
  return null;
}

/**
 * Avval Open Library, topilmasa Google Books. Biror manba javob bermagan bo'lsa va hech narsa topilmasa, istisno:
 * "topilmadi" faqat hamma manba haqiqatan javob berganda keshga yoziladi, aks holda keyingi safar qayta so'raladi.
 */
export function remoteIsbnSource({ fetcher = fetch, googleKey = '' }: { fetcher?: typeof fetch; googleKey?: string } = {}): IsbnSource {
  const providers = [(isbn: string) => openLibrary(isbn, fetcher), (isbn: string) => googleBooks(isbn, fetcher, googleKey)];
  return async (isbn) => {
    const failures: unknown[] = [];
    for (const provider of providers) {
      try {
        const found = await provider(isbn);
        if (found) return found;
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'ISBN manbasi javob bermadi');
    return null;
  };
}

/**
 * Umumiy bazada yo'q ISBN uchun tashqi manbadagi ma'lumot. Hech narsa o'ylab topilmaydi: manba bermagan maydon bo'sh qoladi.
 * Natija keshlanadi (topilgani 90, topilmagani 7 kun). Manba ishlamasa, null: sotuvchi kartani qo'lda to'ldiradi.
 */
export async function isbnSuggestion(db: Tx, source: IsbnSource | null, barcode: string, onError?: (error: unknown) => void): Promise<IsbnFound | null> {
  if (!source || !isIsbn(barcode)) return null;
  const cached = await db.isbnMetadata.findUnique({ where: { barcode } });
  if (cached && Date.now() - cached.fetchedAt.getTime() < (cached.data ? FOUND_DAYS : MISSING_DAYS) * DAY) return cached.data as unknown as IsbnFound | null;
  let found: IsbnFound | null;
  try {
    found = await source(barcode);
  } catch (error) {
    onError?.(error);
    return null;
  }
  const value = { data: found ? (found as unknown as Prisma.InputJsonValue) : Prisma.DbNull, source: found?.source ?? null, fetchedAt: new Date() };
  await db.isbnMetadata.upsert({ where: { barcode }, create: { barcode, ...value }, update: value });
  return found;
}
