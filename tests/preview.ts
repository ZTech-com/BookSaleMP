// Mini App ni brauzerda ko'rish uchun: namunaviy ma'lumot, Telegramga ulanmaydi. Ishlatish: npm run preview
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Bot } from 'grammy';
import sharp from 'sharp';
import { beat, checkout, connectChannel, createBundle, createList, createQuote, createShopCode, parseList, planPosts, saveBanner, saveCollection, complain, createBook, createStorage, encrypt, loadConfig, loadAccess, openDispute, putOffer, saveImage, saveTariffs, setCartItem, Texts, updateSettings, upsertUser, moveOrder } from '@kb/core';
import { createDb } from '@kb/db';
import type { Ctx } from '../apps/api/src/bot/context.ts';
import { buildServer } from '../apps/api/src/server.ts';
import { seedDevOffer } from '../packages/db/src/seed.ts';
import { migrate, startLocalDb } from '../scripts/local-db.ts';
import { createHmac } from 'node:crypto';

const { stop: stopDb, url } = await startLocalDb(path.join(os.tmpdir(), `kitobbor-preview-${process.pid}`), 55434, false);
migrate(url);
await seedDevOffer(url);
const token = `42:${'A'.repeat(35)}`;
const db = createDb(url);
const config = loadConfig({
  NODE_ENV: 'test', DATABASE_URL: url, BOT_TOKEN: token, SUPERADMIN_TELEGRAM_ID: '1000', UPLOAD_DIR: path.join(os.tmpdir(), `kitobbor-preview-files-${process.pid}`),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'), PORT: '3199', PUBLIC_URL: 'https://namuna.test',
  // e2e boshqaruv loginini ham sinaydi. Oddiy ko'rishda login so'ralmaydi.
  ADMIN_LOGIN_HASH: process.env.ADMIN_LOGIN_HASH ?? '',
});
const names = ['Ziyo kitoblari', 'Samarqand kitob olami', 'Bolalar uchun eng yaxshi kitoblar do‘koni', 'Asaxiy burchagi'];
for (const [i, name] of names.entries()) {
  const owner = await upsertUser(db, { id: 10 + i, first_name: `Egasi ${i + 1}`, username: `egasi${i}` }, 1000n);
  await db.shop.create({
    data: {
      ownerId: owner.id, name, phone: `+99890123450${i}`, region: ['TAS', 'SA', 'QA', 'SU'][i]!, address: `Navoiy ko‘chasi ${i + 3}, bozor yonida`,
      latitude: 41.3, longitude: 69.2, opensAt: 540, closesAt: 1200, workDays: [1, 2, 3, 4, 5, 6], taxId: '301234567',
      status: i === 0 ? 'PENDING' : 'APPROVED', plan: i === 3 ? 'BASIC' : 'PRO',
    },
  });
}
await seedCatalog();
if (process.env.TRADE !== '0') await seedTrade();
if (process.env.TRADE !== '0') await seedGrowth();
// EMPTY=1: endigina ishga tushgan bozor ko'rinishi, sotuvda kitob yo'q.
if (process.env.EMPTY === '1') await db.shop.updateMany({ data: { status: 'PENDING' } });
await beat(db, 'worker');

/** Muqovalar shu yerda chiziladi, hech kimning rasmi ishlatilmaydi. */
async function seedCatalog() {
  const storage = createStorage(config);
  const shops = await db.shop.findMany({ where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' } });
  const boss = await upsertUser(db, { id: 1000, first_name: 'Admin' }, 1000n);
  await db.user.update({ where: { id: boss.id }, data: { language: process.env.PREVIEW_LANG === 'ru' ? 'ru' : 'uz' } });
  // Ko'rish qulay bo'lsin: bitta odam ham boshqaruvchi, ham sotuvchi.
  await db.shopMember.create({ data: { shopId: shops[0]!.id, userId: boss.id, role: 'OWNER' } });
  await db.shop.update({ where: { id: shops[0]!.id }, data: { ownerId: boss.id } });
  for (const s of shops) await db.branch.create({ data: { shopId: s.id, name: s.name, region: s.region, address: s.address, latitude: s.latitude, longitude: s.longitude, isDefault: true } });
  const books = [
    ['O‘tkan kunlar', 'Abdulla Qodiriy', '#7a3b2e'], ['Mehrobdan chayon', 'Abdulla Qodiriy', '#2e5a7a'], ['Yulduzli tunlar', 'Pirimqul Qodirov', '#23315c'],
    ['Kecha va kunduz', 'Cho‘lpon', '#4c4f2a'], ['Shum bola', 'G‘afur G‘ulom', '#a0692b'], ['Sariq devni minib', 'Xudoyberdi To‘xtaboyev', '#b58a1b'],
    ['Ikki eshik orasi', 'O‘tkir Hoshimov', '#5b3a66'], ['Dunyoning ishlari', 'O‘tkir Hoshimov', '#2f6b52'],
  ] as const;
  for (const [i, [title, author, color]] of books.entries()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="860"><rect width="600" height="860" fill="${color}"/><text x="300" y="380" font-size="54" font-family="serif" fill="#fff" text-anchor="middle">${title}</text><text x="300" y="470" font-size="32" font-family="serif" fill="#fff" text-anchor="middle">${author}</text></svg>`;
    const cover = i === 3 ? null : await saveImage(db, storage, boss.id, await sharp(Buffer.from(svg)).png().toBuffer());
    const book = await db.$transaction((tx) => createBook(tx, {
      title, authors: [author], lang: 'uz', script: 'LATIN', categoryId: i === 5 ? 'children' : 'fiction', year: 2020 + (i % 5), pages: 200 + i * 37, cover: 'HARD', publisher: 'Namuna nashriyoti',
      description: 'Sahifani ko‘rish uchun yozilgan namunaviy tavsif.', coverImageId: cover?.id ?? null, barcode: i === 0 ? '9789943000001' : null,
    }, i === 7 ? 'PENDING' : 'ACTIVE', shops[0]!.id));
    for (const shop of shops.slice(0, 1 + (i % 3)))
      await db.$transaction((tx) => putOffer(tx, shop, shop.ownerId!, book.id, { price: (30_000 + i * 4_000 + shops.indexOf(shop) * 2_500) * 100, quantity: 1 + (i % 3) }));
    if (i === 4) await complain(db, shops[1]!.ownerId!, book.id, 'WRONG_INFO', 'Muallif ismi xato yozilgan');
  }
}

/** Savdo ochiq, tarif bor. Birinchi do'konda: yangi buyurtma, tayyor buyurtma va nizo. */
async function seedTrade() {
  const boss = await db.user.findUniqueOrThrow({ where: { telegramId: 1000n } });
  const access = await loadAccess(db, boss.id);
  await updateSettings(db, access, { tradeOpen: true, legalName: 'Namuna MChJ', legalTaxId: '301234567', legalBank: 'H/r 20208000, Namuna bank, MFO 00000', payClick: true, payPayme: true });
  await saveTariffs(db, access, { method: 'BTS', regions: ['TAS', 'SA', 'QA'], basePrice: 2_500_000, perKg: 500_000, daysMin: 1, daysMax: 3, enabled: true });
  const shop = await db.shop.findFirstOrThrow({ where: { ownerId: boss.id } });
  const offer = await db.offer.findFirstOrThrow({ where: { shopId: shop.id, quantity: 3 }, orderBy: { createdAt: 'asc' } });
  for (const [i, name] of ['Aziza Karimova', 'Bobur Aliyev', 'Dilnoza Rahimova'].entries()) {
    const person = await upsertUser(db, { id: 500 + i, first_name: name.split(' ')[0]! }, 1000n);
    await setCartItem(db, person.id, offer.id, 1);
    const { orderIds } = await checkout(db, person.id, { requestId: randomUUID(), shops: [{ shopId: shop.id, method: 'PICKUP' }], name, phone: `+99893765432${i}`, expectedTotal: Number(offer.price) });
    if (i === 0) continue;
    await moveOrder(db, boss.id, orderIds[0]!, 'ASSEMBLING');
    await moveOrder(db, boss.id, orderIds[0]!, 'READY');
    if (i === 1) continue;
    const { pickupCode } = await db.order.findUniqueOrThrow({ where: { id: orderIds[0]! } });
    await moveOrder(db, boss.id, orderIds[0]!, 'DELIVERED', { code: pickupCode });
    await openDispute(db, person.id, orderIds[0]!, 'MISSING', 'Ikkinchi kitob qutida yo‘q edi', []);
  }
  // Boshqa do'konlarda Payme ulangan. № 1004 to'lovni kutmoqda. Kalitlar o'ylab topilgan.
  const others = await db.shop.findMany({ where: { status: 'APPROVED', ownerId: { not: boss.id } }, orderBy: { createdAt: 'asc' } });
  for (const s of others) {
    await db.shopMember.create({ data: { shopId: s.id, userId: s.ownerId!, role: 'OWNER' } });
    await db.payAccount.create({ data: { shopId: s.id, provider: 'PAYME', merchantId: 'a'.repeat(24), secretEnc: encrypt('namuna-kalit', config.ENCRYPTION_KEY), enabled: true, checkedAt: new Date() } });
  }
  const other = await db.offer.findFirstOrThrow({ where: { shopId: others[0]!.id, quantity: { gt: 1 }, book: { status: 'ACTIVE' } }, orderBy: { createdAt: 'desc' } });
  await setCartItem(db, boss.id, other.id, 1);
  const { orderIds } = await checkout(db, boss.id, { requestId: randomUUID(), shops: [{ shopId: others[0]!.id, method: 'PICKUP', payment: 'ONLINE' }], name: 'Admin', phone: '+998937654329', expectedTotal: Number(other.price) });
  await moveOrder(db, others[0]!.ownerId!, orderIds[0]!, 'ASSEMBLING');
  const yesterday = new Date(Date.now() - 86_400_000);
  await db.invoice.create({ data: { shopId: shop.id, month: new Date('2026-11-01'), amount: 22_500_000, dueAt: yesterday } });
  const account = await db.payAccount.findFirstOrThrow({ where: { shopId: others[0]!.id } });
  await db.reconciliation.create({ data: { accountId: account.id, day: yesterday, status: 'DIFF', ours: 4_500_000, theirs: 0, details: [{ code: '1004', ours: '4500000', theirs: null }] } });
}

/** Bosh sahifa, aksiyalar, kanal navbati va ulgurji so'rov. */
async function seedGrowth() {
  const boss = await db.user.findUniqueOrThrow({ where: { telegramId: 1000n } });
  const access = await loadAccess(db, boss.id);
  await updateSettings(db, access, { bonusOpen: true, bonusBps: 200, referralReward: 1_000_000 });
  const books = await db.book.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, take: 4 });
  await saveCollection(db, access, null, { title: 'O‘zbek klassikasi', titleRu: 'Узбекская классика', enabled: true, sort: 0, bookIds: books.map((b) => b.id) });
  const collection = await db.collection.findFirstOrThrow();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="#1f6f5c"/><text x="90" y="320" font-size="90" font-family="serif" fill="#fff">O‘zbek klassikasi</text></svg>';
  const image = await saveImage(db, createStorage(config), boss.id, await sharp(Buffer.from(svg)).png().toBuffer());
  await saveBanner(db, access, null, { title: 'O‘zbek klassikasi', titleRu: '', imageId: image.id, target: `collection:${collection.id}`, ad: true, enabled: true, sort: 0, endsAt: null });
  const shop = await db.shop.findFirstOrThrow({ where: { ownerId: boss.id } });
  const offers = await db.offer.findMany({ where: { shopId: shop.id, book: { status: 'ACTIVE' } }, orderBy: { createdAt: 'asc' }, take: 3 });
  await createShopCode(db, boss.id, { code: 'KITOB10', percent: 10, amount: null, maxDiscount: 2_000_000, minTotal: 5_000_000, usageLimit: 100, perUser: 1, endsAt: null });
  await createBundle(db, boss.id, { count: 3, price: 9_000_000, offerIds: offers.map((o) => o.id), endsAt: null });
  const other = await db.shop.findFirstOrThrow({ where: { status: 'APPROVED', ownerId: { not: boss.id } }, orderBy: { createdAt: 'asc' } });
  await createShopCode(db, other.ownerId!, { code: 'YANGI', percent: 20, amount: null, maxDiscount: null, minTotal: 0, usageLimit: null, perUser: 5, endsAt: null });
  await connectChannel(db, boss.id, { id: -1001, title: 'Samarqand kitob olami', username: 'namuna_kanal' });
  await db.shopChannel.updateMany({ data: { since: new Date(0) } });
  await planPosts(db);
  const teacher = await upsertUser(db, { id: 600, first_name: 'Ustoz' }, 1000n);
  await db.user.updateMany({ where: { language: null }, data: { language: 'uz' } });
  await createQuote(db, teacher.id, await createList(db, teacher.id, parseList('O‘tkan kunlar — 30 ta\nMehrobdan chayon — 25 ta')), 'SA');
}

const bot = { botInfo: { username: 'preview_bot' }, api: { sendDocument: async () => ({}), sendMessage: async () => ({}), sendPhoto: async () => ({ photo: [] }) } } as unknown as Bot<Ctx>;
const app = await buildServer({ db, config, texts: new Texts(db), storage: createStorage(config), log: console, download: async () => Buffer.alloc(0), ai: null,
  // Namuna: tarmoqsiz, faqat shu bitta ISBN tashqi manbada "topiladi".
  isbn: async (code) => (code === '9780140449136' ? { title: 'Crime and Punishment', authors: ['Fyodor Dostoyevsky'], publisher: 'Penguin Classics', year: 2003, pages: 671, lang: 'en', source: 'openlibrary' } : null) }, bot);
await app.listen({ port: config.PORT, host: '127.0.0.1' });

const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 1000, first_name: 'Admin' }) });
const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
const secret = createHmac('sha256', 'WebAppData').update(token).digest();
params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
console.log(`http://127.0.0.1:${config.PORT}/app/?s=${process.env.SECTION ?? 'buyer'}#tgWebAppData=${encodeURIComponent(params.toString())}&tgWebAppVersion=8.0&tgWebAppPlatform=web`);
const stop = async () => {
  await app.close().catch(() => {});
  await db.$disconnect();
  await stopDb();
  fs.rmSync(config.UPLOAD_DIR, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', stop);
// E2E test shu yo'l bilan to'xtatadi: Windows da signal jarayonni bazasi bilan birga yopmaydi.
process.on('disconnect', stop);
