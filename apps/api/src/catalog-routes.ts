import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { type Bot, InputFile } from 'grammy';
import { z } from 'zod';
import * as c from '@kb/contracts';
import {
  addNewBook, addOffer, allCategories, AppError, approveBooks, archiveOffer, blockBook, blockReason, bookByBarcode, bookById, bookCard, bookDetails, bulkOffers,
  canFixBook, categoryName, closeComplaints, complain, complainedBooks, countView, draftBaseImport, draftShopImport, editBook, findForSeller, fixBook, type FullBook, getImport,
  imageKey, type ImportError, isStale, needsConfirm, listBooks, listCategories, listFavorites, listNames, listShopOffers, logSearch, MAX_FILE_SIZE, mergeBooks,
  isbnSuggestion, normalizeBarcode, notFound, opensToday, patchOffer, renameName, requirePermission, requireShop, saveCategory, saveImage, searchBooks, searchTokens, setFavorite,
  type ShopOffer, shopOffer, startImport, stepStock, unblockBook, priceHint } from '@kb/core';
import type { BookImport } from '@kb/db';
import type { LangCode } from '@kb/i18n';
import { templateFile } from './bot/books.ts';
import type { Ctx, Deps } from './bot/context.ts';

const SIZE = c.PAGE_SIZE;
const done = { ok: true as const };
const langOf = (req: FastifyRequest): LangCode => req.access.user.language ?? 'uz';
const typed = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();

const bookJson = (b: FullBook, lang: LangCode) => ({
  ...b, authors: b.authors.map((a) => a.author.name), category: categoryName(b.category, lang), publisher: b.publisher?.name ?? null,
});

function reasonText(deps: Deps, book: FullBook, lang: LangCode): string | null {
  if (book.status !== 'BLOCKED') return null;
  const reason = blockReason(book);
  return typeof reason === 'string' ? reason : deps.texts.t(lang, reason.t);
}

const offerJson = (deps: Deps, o: ShopOffer, lang: LangCode) => ({
  ...o, price: Number(o.price), salePrice: o.salePrice === null ? null : Number(o.salePrice), stale: o.quantity > 0 && needsConfirm(o), images: o.images.map((i) => i.imageId),
  book: { ...bookJson(o.book, lang), canFix: canFixBook(o.book, o.shopId), reason: reasonText(deps, o.book, lang) },
});

const importJson = (deps: Deps, item: BookImport, lang: LangCode) => ({
  ...item, errors: (item.errors as unknown as ImportError[]).map((e) => ({ row: e.row, message: deps.texts.t(lang, e.key, e.params) })),
});

/** Bo'sh kod null bo'ladi, noto'g'ri kod aniq xato beradi. */
function readBook(body: c.BookBody) {
  const barcode = body.barcode?.trim() ? normalizeBarcode(body.barcode) : null;
  if (body.barcode?.trim() && !barcode) throw new AppError('err.barcodeWrong');
  return { ...body, barcode };
}

async function upload(req: FastifyRequest): Promise<Buffer> {
  const file = await req.file();
  if (!file) throw new AppError('err.imageNeeded');
  return file.toBuffer();
}
const withUploads = (app: FastifyInstance) => app.register(multipart, { limits: { files: 1, fields: 0, fileSize: MAX_FILE_SIZE } });

/** Muqovalar ochiq: ular inline natijada ham, ilovada ham ko'rinadi. Guvohnomalar bu yo'lda yo'q. */
export function registerImages(root: FastifyInstance, { storage }: Deps) {
  typed(root).get('/images/:id/:file', {
    schema: { hide: true, params: z.object({ id: z.uuid(), file: z.enum(['s.webp', 'm.webp', 'l.webp']) }) },
  }, async ({ params }, reply) => {
    const body = await storage.get(imageKey(params.id, params.file[0] as 's' | 'm' | 'l'));
    if (!body) throw notFound();
    return reply.type('image/webp').header('Cache-Control', 'public, max-age=31536000, immutable').send(body);
  });
}

export function registerBuyer(plain: FastifyInstance, deps: Deps, botUsername: string) {
  const { db } = deps;
  const app = typed(plain);
  app.get('/api/categories', { schema: { response: { 200: c.categoryList } } }, async (req) =>
    (await listCategories(db)).map((x) => ({ id: x.id, name: categoryName(x, langOf(req)) })));
  app.get('/api/books', { schema: { querystring: c.bookQuery, response: { 200: c.bookPage } } }, async ({ query: { page, submitted, ...filter } }) => {
    const result = await searchBooks(db, filter, page, SIZE);
    // Filtrdan bo'sh natija chiqqani kitob yo'qligini bildirmaydi, shuning uchun faqat sof qidiruv yoziladi.
    const { q, sort: _sort, ...narrowed } = filter;
    if (q && page === 0 && (submitted || !result.total) && Object.values(narrowed).every((v) => !v)) await logSearch(db, q, result.total);
    return result;
  });
  app.get('/api/books/:id', { schema: { params: c.idParams, response: { 200: c.bookCard } } }, async (req) => {
    const { book, offers, favorite, rating, reviewCount } = await bookCard(db, req.params.id, req.access.user.id);
    await countView(db, book.id);
    return {
      ...bookJson(book, langOf(req)), favorite, rating, reviewCount, shareUrl: `https://t.me/${botUsername}?start=book_${book.id}`,
      offers: offers.map((o) => ({
        id: o.id, shopId: o.shopId, shopName: o.shop.name, region: o.shop.region, address: o.shop.address, latitude: o.shop.latitude, longitude: o.shop.longitude,
        today: opensToday(o.shop), price: Number(o.salePrice ?? o.price), oldPrice: o.salePrice === null ? null : Number(o.price),
        condition: o.condition, grade: o.grade, note: o.note, stale: isStale(o), images: o.images.map((i) => i.imageId),
        stock: o.quantity, deliveryFee: o.deliveryFee, pro: o.shop.plan === 'PRO', shopRating: o.shopRating,
      })),
    };
  });
  app.put('/api/books/:id/favorite', { schema: { params: c.idParams, body: c.favoriteBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await setFavorite(db, access.user.id, params.id, body.on);
    return done;
  });
  app.post('/api/books/:id/complaints', { schema: { params: c.idParams, body: c.complaintBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await complain(db, access.user.id, params.id, body.reason, body.note);
    return done;
  });
  app.get('/api/favorites', { schema: { querystring: c.pageQuery, response: { 200: c.bookPage } } }, async ({ access, query }) =>
    ({ ...(await listFavorites(db, access.user.id, query.page, SIZE)), similar: [] }));
  // Importni faqat uni yuklagan odam ko'radi: sotuvchi ham, baza muharriri ham shu yo'ldan foydalanadi.
  app.get('/api/imports/:id', { schema: { params: c.idParams, response: { 200: c.importReply } } }, async (req) =>
    importJson(deps, await getImport(db, req.access.user.id, req.params.id), langOf(req)));
  app.post('/api/imports/:id/start', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
    await startImport(db, access.user.id, params.id);
    return done;
  });
}

/** /api/shop: har manzil faqat so'rov egasining do'koni bilan ishlaydi. */
export async function registerSeller(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, texts, storage } = deps;
  await withUploads(plain);
  const app = typed(plain);
  app.get('/lookup', { schema: { querystring: c.lookupQuery, response: { 200: c.lookupReply } } }, async ({ access, query }) => {
    const shop = await requireShop(db, access.user.id);
    const barcode = normalizeBarcode(query.q);
    if (!barcode) return { barcode: null, blocked: false, mine: null, found: null, items: await findForSeller(db, shop.id, query.q, SIZE) };
    const book = await bookByBarcode(db, barcode);
    if (!book) {
      const found = await isbnSuggestion(db, deps.isbn, barcode, (err) => deps.log.warn({ err }, 'ISBN manbasi javob bermadi'));
      return { barcode, blocked: false, mine: null, found, items: [] };
    }
    const mine = await db.offer.findFirst({ where: { shopId: shop.id, bookId: book.id, condition: 'NEW', archivedAt: null } });
    return {
      barcode, blocked: book.status === 'BLOCKED', mine: mine && { price: Number(mine.price), quantity: mine.quantity }, found: null,
      items: [{ id: book.id, title: book.title, authors: book.authors.map((a) => a.author.name), coverImageId: book.coverImageId, price: null, shops: 0 }],
    };
  });
  app.post('/images', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { response: { 200: c.imageReply } } }, async (req) => {
    await requireShop(db, req.access.user.id);
    return { id: (await saveImage(db, storage, req.access.user.id, await upload(req))).id };
  });
  const saved = async (offerId: string, bookId: string) => ({ offerId, bookId, bookStatus: (await bookById(db, bookId)).status });
  app.post('/books', { schema: { body: c.newBookBody, response: { 200: c.offerSaved } } }, async ({ access, body }) => {
    // Chatdagi kabi: yangi kitobga muqova rasmi shart.
    if (!body.book.coverImageId) throw new AppError('err.imageNeeded');
    const result = await addNewBook(db, access.user.id, readBook(body.book), body.offer);
    return saved(result.offerId, result.bookId);
  });
  app.put('/books/:id', { schema: { params: c.idParams, body: c.bookBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await fixBook(db, access.user.id, params.id, readBook(body));
    return done;
  });
  app.get('/offers', { schema: { querystring: c.offerQuery, response: { 200: c.shopOfferPage } } }, async (req) => {
    const { items, total } = await listShopOffers(db, req.access.user.id, req.query.filter, searchTokens(req.query.q), req.query.page, SIZE);
    return { items: items.map((o) => offerJson(deps, o, langOf(req))), total };
  });
  app.get('/price-hint/:id', { schema: { params: c.idParams, response: { 200: c.priceHint } } }, ({ access, params }) => priceHint(db, access.user.id, params.id));
  app.post('/offers', { schema: { body: c.newOfferBody, response: { 200: c.offerSaved } } }, async ({ access, body: { bookId, ...offer } }) => {
    const result = await addOffer(db, access.user.id, bookId, offer);
    return saved(result.offerId, bookId);
  });
  app.get('/offers/:id', { schema: { params: c.idParams, response: { 200: c.shopOffer } } }, async (req) =>
    offerJson(deps, await shopOffer(db, req.access.user.id, req.params.id), langOf(req)));
  app.patch('/offers/:id', { schema: { params: c.idParams, body: c.offerPatch, response: { 200: c.shopOffer } } }, async (req) => {
    await patchOffer(db, req.access.user.id, req.params.id, req.body);
    return offerJson(deps, await shopOffer(db, req.access.user.id, req.params.id), langOf(req));
  });
  app.post('/offers/:id/step', { schema: { params: c.idParams, body: c.stepBody, response: { 200: c.shopOffer } } }, async (req) => {
    await stepStock(db, req.access.user.id, req.params.id, req.body.delta);
    return offerJson(deps, await shopOffer(db, req.access.user.id, req.params.id), langOf(req));
  });
  app.post('/offers/:id/archive', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
    await archiveOffer(db, access.user.id, params.id);
    return done;
  });
  app.post('/offers/bulk', { schema: { body: c.bulkBody, response: { 200: c.bulkReply } } }, async ({ access, body }) =>
    bulkOffers(db, access.user.id, body.ids ? { ids: body.ids } : { filter: body.filter, tokens: searchTokens(body.q) }, body.action));
  app.post('/imports', { schema: { response: { 200: c.importReply } } }, async (req) => {
    await requireShop(db, req.access.user.id);
    return importJson(deps, await draftShopImport(db, req.access.user.id, await upload(req)), langOf(req));
  });
  // Telegram ichidagi brauzer fayl saqlay olmaydi, shuning uchun namuna chatga boradi.
  app.post('/imports/template', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { response: { 200: c.ok } } }, async (req) => {
    await requireShop(db, req.access.user.id);
    const lang = langOf(req);
    await bot.api.sendDocument(Number(req.access.user.telegramId), new InputFile(await templateFile(), 'namuna.xlsx'), {
      caption: texts.t(lang, 'import.hint'), reply_markup: { inline_keyboard: [[{ text: texts.t(lang, 'btn.close'), callback_data: 'close' }]] },
    });
    return done;
  });
}

export async function registerCatalogAdmin(plain: FastifyInstance, deps: Deps) {
  const { db, storage } = deps;
  await withUploads(plain);
  const app = typed(plain);
  app.get('/books', { schema: { querystring: c.adminBookQuery, response: { 200: c.adminBookPage } } }, async (req) => {
    const { items, total } = await listBooks(db, req.access, req.query, req.query.page, SIZE);
    return { items: items.map((b) => ({ ...bookJson(b, langOf(req)), complaints: b._count.complaints })), total };
  });
  app.get('/books/:id', { schema: { params: c.idParams, response: { 200: c.adminBook } } }, async (req) => {
    const { book, offers, complaints, shop, twins } = await bookDetails(db, req.access, req.params.id);
    const lang = langOf(req);
    return {
      ...bookJson(book, lang), reason: reasonText(deps, book, lang), addedBy: shop?.name ?? null,
      offers: offers.map((o) => ({
        id: o.id, shop: o.shop.name, shopId: o.shopId, price: Number(o.salePrice ?? o.price), quantity: o.quantity, grade: o.grade, images: o.images.map((i) => i.imageId),
      })),
      complaints: complaints.map((x) => ({ id: x.id, reason: x.reason, note: x.note, createdAt: x.createdAt.toISOString() })),
      twins: twins.map((x) => ({ id: x.id, title: x.title, authors: x.authors.map((a) => a.author.name), status: x.status })),
    };
  });
  app.put('/books/:id', { schema: { params: c.idParams, body: c.bookBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await editBook(db, access, params.id, readBook(body));
    return done;
  });
  app.post('/books/approve', { schema: { body: c.idsBody, response: { 200: c.countReply } } }, async ({ access, body }) =>
    ({ count: await approveBooks(db, access, body.ids) }));
  app.post('/books/:id/block', { schema: { params: c.idParams, body: c.blockBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await blockBook(db, access, params.id, body.code, body.note);
    return done;
  });
  app.post('/books/:id/unblock', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
    await unblockBook(db, access, params.id);
    return done;
  });
  app.post('/books/:id/merge', { schema: { params: c.idParams, body: c.mergeBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await mergeBooks(db, access, params.id, body.intoId);
    return done;
  });
  app.post('/books/:id/complaints/close', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
    await closeComplaints(db, access, params.id);
    return done;
  });
  app.get('/complaints', { schema: { querystring: c.pageQuery, response: { 200: c.complainedPage } } }, async ({ access, query }) => {
    const { items, total } = await complainedBooks(db, access, query.page, SIZE);
    return { items: items.map((i) => ({ ...i, since: i.since.toISOString() })), total };
  });
  app.post('/images', { schema: { response: { 200: c.imageReply } } }, async (req) => {
    requirePermission(req.access, 'books.edit');
    return { id: (await saveImage(db, storage, req.access.user.id, await upload(req))).id };
  });
  app.post('/imports', { schema: { response: { 200: c.importReply } } }, async (req) => {
    requirePermission(req.access, 'books.edit');
    return importJson(deps, await draftBaseImport(db, req.access, await upload(req)), langOf(req));
  });
  app.get('/categories', { schema: { response: { 200: c.adminCategoryList } } }, async ({ access }) =>
    (await allCategories(db, access)).map((x) => ({ ...x, name: x.name as c.AdminCategory['name'] })));
  app.put('/categories/:id', { schema: { params: c.categoryParams, body: c.categoryBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await saveCategory(db, access, params.id, body);
    return done;
  });
  app.get('/names/:kind', { schema: { params: c.nameParams, querystring: c.nameQuery, response: { 200: c.namePage } } }, async ({ access, params, query }) =>
    listNames(db, access, params.kind, query.q, query.page, SIZE));
  app.put('/names/:kind/:id', { schema: { params: c.nameIdParams, body: c.nameBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await renameName(db, access, params.kind, params.id, body.name);
    return done;
  });
}
