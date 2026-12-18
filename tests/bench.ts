// 100 000 kitobda qidiruv tezligi. Ishlatish: npm run bench
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { searchBooks, type BookFilter, searchKey } from '@kb/core';
import { createDb } from '@kb/db';
import { latinToCyrillic } from '@kb/i18n';
import { migrate, startLocalDb } from '../scripts/local-db.ts';

const BOOKS = Number(process.env.BOOKS ?? 100_000);
const LIMIT_MS = 500;
const { stop, url } = await startLocalDb(path.join(os.tmpdir(), `kitobbor-bench-${process.pid}`), 55435, false);
migrate(url);
const db = createDb(url);

// Bir xil urug' har safar bir xil ma'lumot beradi, natijalarni solishtirsa bo'ladi.
let seed = 42;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
/** Haqiqiy matndagidek: ba'zi so'zlar juda ko'p, ko'plari kam uchraydi. */
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() ** 2 * list.length)]!;
const START = ['qo‘', 'ma', 'sha', 'bo', 'ki', 'tu', 'o‘t', 'yu', 'da', 'ha', 'sa', 'cho‘', 'ni', 'be', 'gu', 'zi', 'ra', 'mu', 'to‘', 'in', 'ol', 'qa', 'sho', 'ti', 'fa', 'la', 'je', 'un', 'or', 'ax'];
const MIDDLE = ['r', 'lg', 'sh', 'mb', 'nd', 'b', 'q', 'st', 'vr', 'yl', 'h', 'rt', 'z', 'ng', 'm', 'ch', 'ld', 'k'];
const END = ['on', 'lar', 'ish', 'a', 'oq', 'i', 'in', 'iya', 'or', 'at', 'ul', 'im', 'ar', 'ona', 'ik', 'uz'];
const WORDS = [...new Set(Array.from({ length: 9000 }, () => `${START[Math.floor(random() * START.length)]}${MIDDLE[Math.floor(random() * MIDDLE.length)]}${END[Math.floor(random() * END.length)]}`))];
const COMMON = ['kitob', 'hayot', 'kunlar', 'sinf', 'tarix', 'uchun', 'bolalar', 'dunyo', 'ona tili', 'matematika', 'sevgi', 'asosiy'];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const word = () => (random() < 0.25 ? pick(COMMON) : pick(WORDS));
const people = Array.from({ length: 5000 }, () => `${cap(WORDS[Math.floor(random() * WORDS.length)]!)} ${cap(WORDS[Math.floor(random() * WORDS.length)]!)}ov`);

console.log(`Tayyorlanmoqda: ${BOOKS} ta kitob, 200 ta do'kon…`);
const isbn = (n: number) => {
  const body = `978${String(n).padStart(9, '0')}`;
  return body + ((10 - ([...body].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
};
const authors = [...new Map(people.map((name) => [searchKey(name), { id: randomUUID(), name, key: searchKey(name) }])).values()];
await db.author.createMany({ data: authors });
const owners = Array.from({ length: 200 }, (_, i) => ({ id: randomUUID(), telegramId: BigInt(i + 1), firstName: `Ega ${i}` }));
await db.user.createMany({ data: owners });
const REGIONS = ['TAS', 'SA', 'BU', 'FA', 'AN'];
const shops = owners.map((o, i) => ({
  id: randomUUID(), ownerId: o.id, name: `Do‘kon ${i}`, phone: '+998901234567', region: REGIONS[i % 5]!, address: 'manzil', latitude: 41, longitude: 69,
  opensAt: 0, closesAt: 1440, workDays: [1, 2, 3, 4, 5, 6, 7], taxId: '301234567', status: 'APPROVED' as const,
}));
await db.shop.createMany({ data: shops });
const branches = shops.map((s) => ({ id: randomUUID(), shopId: s.id, name: s.name, region: s.region, address: 'manzil', latitude: 41, longitude: 69, isDefault: true }));
await db.branch.createMany({ data: branches });
const branchOf = new Map(branches.map((b) => [b.shopId, b.id]));
const CATEGORIES = ['fiction', 'children', 'textbooks', 'languages', 'business', 'science'];

const sample: { title: string; author: string; barcode: string }[] = [];
for (let from = 0; from < BOOKS; from += 2500) {
  const chunk = Array.from({ length: Math.min(2500, BOOKS - from) }, (_, i) => {
    const title = cap(Array.from({ length: 1 + Math.floor(random() * 4) }, word).join(' '));
    const author = pick(authors);
    const barcode = isbn(from + i);
    if (random() < 300 / BOOKS) sample.push({ title, author: author.name, barcode });
    return {
      author, data: {
        id: randomUUID(), title, titleKey: searchKey(title), searchText: `${searchKey(title)} ${author.key} ${barcode}`, lang: random() < 0.8 ? ('uz' as const) : ('ru' as const),
        script: random() < 0.7 ? ('LATIN' as const) : ('CYRILLIC' as const), categoryId: pick(CATEGORIES), barcode, status: 'ACTIVE' as const,
        createdAt: new Date(Date.now() - random() * 1e10),
      },
    };
  });
  await db.book.createMany({ data: chunk.map((c) => c.data) });
  await db.bookAuthor.createMany({ data: chunk.map((c) => ({ bookId: c.data.id, authorId: c.author.id, position: 0 })) });
  const offers = chunk.flatMap(({ data }) => [...new Set(Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(shops)))].map((s) => (
    { id: randomUUID(), bookId: data.id, shopId: s.id, price: BigInt(Math.round(10 + random() * 190) * 100_000), condition: 'NEW' as const })));
  await db.offer.createMany({ data: offers });
  await db.stockMovement.createMany({ data: offers.map((o) => ({ offerId: o.id, branchId: branchOf.get(o.shopId)!, delta: 3, reason: 'INITIAL' as const })) });
}
await db.$executeRawUnsafe('VACUUM ANALYZE');

const typo = (s: string) => {
  const at = 1 + Math.floor(s.length / 2);
  return s.slice(0, at) + s.slice(at + 1);
};
const from = (make: (s: (typeof sample)[number]) => BookFilter) => Array.from({ length: 60 }, (_, i) => make(sample[i % sample.length]!));
const cases: Record<string, BookFilter[]> = {
  'nomi bo‘yicha': from((s) => ({ q: s.title })),
  'kirillda': from((s) => ({ q: latinToCyrillic(s.title) })),
  'nom boshlanishi': from((s) => ({ q: s.title.slice(0, 5) })),
  'muallif': from((s) => ({ q: s.author })),
  'ISBN': from((s) => ({ q: s.barcode })),
  'bitta ko‘p uchraydigan so‘z': COMMON.map((q) => ({ q })),
  'xato bilan': from((s) => ({ q: typo(`${s.title} ${s.author}`) })),
  'bazada yo‘q': from((s) => ({ q: `zzq ${s.author.split('').reverse().join('')}` })),
  'bo‘lim va filtr': CATEGORIES.map((category) => ({ category, region: 'SA', min: 3_000_000, max: 9_000_000 })),
  'bo‘lim, arzoni oldin': CATEGORIES.map((category) => ({ category, sort: 'cheap' as const })),
  'so‘z, arzoni oldin': COMMON.map((q) => ({ q, sort: 'cheap' as const })),
  'bosh sahifa': Array.from({ length: 20 }, () => ({})),
  'oxirgi varaq': CATEGORIES.map((category) => ({ category })),
};
const percentile = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]!;
const all: number[] = [];
const run = async (name: string, f: BookFilter) => {
  const start = performance.now();
  await searchBooks(db, f, name === 'oxirgi varaq' ? 49 : 0, 20);
  return performance.now() - start;
};
console.log('\nTur                             p50      p95      eng ko‘p (ms)');
const line = (name: string, times: number[]) =>
  console.log(`${name.padEnd(30)} ${[0.5, 0.95, 1].map((p) => percentile(times, p).toFixed(0).padStart(6)).join('   ')}`);
for (const [name, filters] of Object.entries(cases)) {
  const times: number[] = [];
  for (const f of filters) times.push(await run(name, f));
  all.push(...times);
  line(name, times);
}
line('hammasi', all);
// 20 odam bir vaqtda qidirganda.
const mixed = Object.entries(cases).flatMap(([name, list]) => list.slice(0, 30).map((f) => [name, f] as const)).sort(() => random() - 0.5);
const busy: number[] = [];
await Promise.all(Array.from({ length: 20 }, async () => {
  for (let next = mixed.pop(); next; next = mixed.pop()) busy.push(await run(...next));
}));
line('20 ta so‘rov bir vaqtda', busy);
await db.$disconnect();
await stop();
const ok = percentile(all, 0.95) < LIMIT_MS;
console.log(ok ? `\n95% so'rov ${LIMIT_MS} ms dan tez` : `\nTalab bajarilmadi: 95% so'rov ${LIMIT_MS} ms dan sekin`);
process.exit(ok ? 0 : 1);
