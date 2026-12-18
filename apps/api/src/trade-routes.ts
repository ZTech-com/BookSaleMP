import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { type Bot, InputFile } from 'grammy';
import * as c from '@kb/contracts';
import {
  addReview, adminOrder, adminOrders, answerRequest, AppError, askShop, attachReceipt, bookReviews, canDispute, canMove, cancelOrder, cartCount, cashBlocked, checkout, closeRequest, confirmReceived,
  contactsOpen, createRequest, decideDispute, deletePersonal, exportPersonal, type FullOrder, getOrder, getSettings, hideReview, isOpen, listAddresses, listDisputes, listOrders,
  listTariffs, MAX_FILE_SIZE, moveCart, moveOrder, myRequests, notFound, openDispute, orderLabel, quickSale, quote, readStored, rejectOrder, repeatOrder, replyDispute, replyReview,
  saveDocument, saveImage, saveTariffs, sendOrderMessage, setCartItem, shopRequests, tradeIsOpen, unitPrice,
} from '@kb/core';
import type { Ctx, Deps } from './bot/context.ts';

const SIZE = c.PAGE_SIZE;
const done = { ok: true as const };
const typed = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();
const iso = (d: Date | null) => d?.toISOString() ?? null;
type Viewer = 'buyer' | 'shop' | 'staff';
const BOUGHT = ['DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUNDED'];

export const orderJson = (o: FullOrder, viewer: Viewer) => {
  const open = viewer !== 'shop' || contactsOpen(o);
  return {
    id: o.id, code: o.code, status: o.status, method: o.method, itemsTotal: Number(o.itemsTotal), deliveryFee: Number(o.deliveryFee), shopDiscount: Number(o.shopDiscount), promoDiscount: Number(o.promoDiscount), bonusUsed: Number(o.bonusUsed), total: Number(o.total),
    createdAt: o.createdAt.toISOString(), deliveredAt: iso(o.deliveredAt), daysMin: o.daysMin, daysMax: o.daysMax,
    payment: o.payment, paidAt: iso(o.paidAt), payBy: iso(o.payBy), provider: o.payments[0]?.provider ?? null,
    refund: o.refunds[0] ? { amount: Number(o.refunds[0].amount), done: o.refunds[0].status === 'DONE', provider: o.payments.find((p) => p.id === o.refunds[0]!.paymentId)!.provider, at: (o.refunds[0].doneAt ?? o.refunds[0].createdAt).toISOString() } : null,
    shop: {
      id: o.shop.id, name: o.shop.name, phone: contactsOpen(o) || viewer !== 'buyer' ? o.shop.phone : null, region: o.shop.region, address: o.shop.address,
      latitude: o.shop.latitude, longitude: o.shop.longitude,
    },
    recipient: {
      name: o.name, phone: open ? o.phone : null, region: o.region, district: o.district, address: open ? o.address : null,
      latitude: open ? o.latitude : null, longitude: open ? o.longitude : null,
    },
    note: o.note, gift: o.gift, giftText: o.giftText, trackNumber: o.trackNumber, receiptUrl: o.receiptUrl, receiptFile: Boolean(o.receiptFileId), late: o.late,
    // Kodni faqat xaridor ko'radi: do'kon uni xaridordan eshitadi.
    pickupCode: viewer === 'buyer' && o.method === 'PICKUP' && ['ASSEMBLING', 'READY'].includes(o.status) ? o.pickupCode : null,
    items: o.items.map((i) => ({
      offerId: i.offerId, bookId: i.bookId, title: i.title, coverImageId: i.book.coverImageId, price: Number(i.price), quantity: i.quantity,
      rating: o.reviews.find((r) => r.bookId === i.bookId)?.rating ?? null,
    })),
    history: o.history.map((h) => ({ status: h.status, side: h.side, reason: h.reason, at: h.createdAt.toISOString() })),
    messages: o.messages.map((m) => ({ id: m.id, side: m.side, text: m.text, at: m.createdAt.toISOString() })),
    dispute: o.dispute && {
      reason: o.dispute.reason, note: o.dispute.note, images: o.dispute.imageIds, status: o.dispute.status, shopReply: o.dispute.shopReply, refund: o.dispute.refund,
      decision: o.dispute.decision, at: o.dispute.createdAt.toISOString(),
    },
    canCancel: viewer === 'buyer' && canMove('buyer', o, 'CANCELLED'), canDispute: viewer === 'buyer' && canDispute(o), canReview: viewer === 'buyer' && BOUGHT.includes(o.status),
  };
};
const pageJson = ({ items, total }: { items: FullOrder[]; total: number }, viewer: Viewer) => ({ items: items.map((o) => orderJson(o, viewer)), total });

async function uploaded(req: FastifyRequest): Promise<Buffer> {
  const file = await req.file();
  if (!file) throw new AppError('err.imageNeeded');
  return file.toBuffer();
}
const uploads = (app: FastifyInstance) => app.register(multipart, { limits: { files: 1, fields: 0, fileSize: MAX_FILE_SIZE } });

export async function registerBuyerTrade(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, storage, texts } = deps;
  await uploads(plain);
  const app = typed(plain);
  const id = { params: c.idParams, response: { 200: c.ok } };
  const count = async (userId: string) => ({ count: await cartCount(db, userId) });

  app.get('/cart/count', { schema: { response: { 200: c.cartCount } } }, (req) => count(req.access.user.id));
  app.get('/cart', { schema: { querystring: c.cartQuery, response: { 200: c.cart } } }, async ({ access, query }) => {
    const userId = access.user.id;
    const lang = access.user.language ?? 'uz';
    const [addresses, settings, blocked] = await Promise.all([listAddresses(db, userId), getSettings(db), cashBlocked(db, userId)]);
    const { groups, tip, discounts, promoError, bonus } = await quote(db, userId, query.region ?? addresses[0]?.region ?? null, query.promo, query.bonus);
    return {
      open: tradeIsOpen(settings), bonus, promoError: promoError && texts.t(lang, promoError.key, promoError.params), tip, addresses, cashBlocked: blocked, legal: settings.legalName && `${settings.legalName}, STIR ${settings.legalTaxId}`,
      shops: groups.map(({ shop, lines, itemsTotal, options, online, bundles, freeFrom }) => ({
        discount: (discounts.get(shop.id)?.shopDiscount ?? 0) + (discounts.get(shop.id)?.promoDiscount ?? 0), bonusUsed: discounts.get(shop.id)?.bonusUsed ?? 0, bundles, freeFrom,
        id: shop.id, name: shop.name, region: shop.region, address: shop.address, itemsTotal, options, online,
        lines: lines.map(({ offer, quantity, available, price, bulk }) => ({
          offerId: offer.id, bookId: offer.bookId, title: offer.book.title, coverImageId: offer.book.coverImageId, price, bulk, quantity, stock: offer.quantity, available, grade: offer.grade,
        })),
      })),
    };
  });
  app.put('/cart', { schema: { body: c.cartBody, response: { 200: c.cartCount } } }, async ({ access, body }) => {
    await setCartItem(db, access.user.id, body.offerId, body.quantity);
    return count(access.user.id);
  });
  app.post('/cart/move', { schema: { body: c.moveCartBody, response: { 200: c.ok } } }, async ({ access, body }) => {
    await moveCart(db, access.user.id, body.shopId);
    return done;
  });
  app.post('/checkout', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: c.checkoutBody, response: { 200: c.checkoutReply } } }, ({ access, body }) =>
    checkout(db, access.user.id, body));

  app.get('/orders', { schema: { querystring: c.orderQuery, response: { 200: c.orderPage } } }, async ({ access, query }) =>
    pageJson(await listOrders(db, 'buyer', access.user.id, query.filter, query.page, SIZE), 'buyer'));
  app.get('/orders/:id', { schema: { params: c.idParams, response: { 200: c.order } } }, async ({ access, params }) => orderJson(await getOrder(db, 'buyer', access.user.id, params.id), 'buyer'));
  app.post('/orders/:id/cancel', { schema: { ...id, body: c.reasonBody } }, async ({ access, params, body }) => {
    await cancelOrder(db, access.user.id, params.id, body.reason);
    return done;
  });
  app.post('/orders/:id/received', { schema: id }, async ({ access, params }) => {
    await confirmReceived(db, access.user.id, params.id);
    return done;
  });
  app.post('/orders/:id/messages', { schema: { ...id, body: c.messageBody } }, async ({ access, params, body }) => {
    await sendOrderMessage(db, access.user.id, params.id, 'buyer', body.text);
    return done;
  });
  app.post('/orders/:id/dispute', { schema: { ...id, body: c.disputeBody } }, async ({ access, params, body }) => {
    await openDispute(db, access.user.id, params.id, body.reason, body.note, body.imageIds);
    return done;
  });
  app.post('/orders/:id/reviews', { schema: { ...id, body: c.reviewBody } }, async ({ access, params, body }) => {
    await addReview(db, access.user.id, params.id, body.bookId, body.rating, body.text);
    return done;
  });
  app.post('/orders/:id/repeat', { schema: { params: c.idParams, response: { 200: c.repeatReply } } }, ({ access, params }) => repeatOrder(db, access.user.id, params.id));
  // Chek rasmi uchun alohida yo'l: u shaxsiy, ochiq rasmlar orasida turmaydi.
  app.get('/orders/:id/receipt', { schema: { params: c.idParams } }, async ({ access, params }, reply) => sendReceipt(deps, await getOrder(db, 'buyer', access.user.id, params.id), reply));
  app.post('/orders/images', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { response: { 200: c.imageReply } } }, async (req) =>
    ({ id: (await saveImage(db, storage, req.access.user.id, await uploaded(req))).id }));

  app.get('/books/:id/reviews', { schema: { params: c.idParams, querystring: c.pageOnly, response: { 200: c.reviewPage } } }, async ({ access, params, query }) => {
    const { items, total, rating } = await bookReviews(db, params.id, query.page, SIZE);
    const mine = new Set((await db.shopMember.findMany({ where: { userId: access.user.id } })).map((m) => m.shopId));
    return {
      total, rating,
      items: items.map((r) => ({ id: r.id, name: r.user.firstName, shop: r.shop.name, rating: r.rating, text: r.text, reply: r.reply, at: r.createdAt.toISOString(), mine: mine.has(r.shopId) && !r.reply })),
    };
  });

  app.post('/offers/:id/questions', { schema: { ...id, body: c.questionBody } }, async ({ access, params, body }) => {
    await askShop(db, access.user.id, params.id, body.text);
    return done;
  });
  app.get('/requests', { schema: { response: { 200: c.myRequests } } }, async ({ access }) => (await myRequests(db, access.user.id)).map((r) => ({
    id: r.id, title: r.title, region: r.region, condition: r.condition, maxPrice: r.maxPrice === null ? null : Number(r.maxPrice), createdAt: r.createdAt.toISOString(), open: isOpen(r),
    answers: r.answers.map(({ offer, shop }) => ({
      offerId: offer.id, bookId: offer.bookId, title: offer.book.title, shop: shop.name, shopRegion: shop.region, price: unitPrice(offer), grade: offer.grade, images: offer.images.map((i) => i.imageId),
    })),
  })));
  app.post('/requests', { schema: { body: c.requestBody, response: { 200: c.ok } } }, async ({ access, body }) => {
    await createRequest(db, access.user.id, body);
    return done;
  });
  app.post('/requests/:id/close', { schema: id }, async ({ access, params }) => {
    await closeRequest(db, access.user.id, params.id);
    return done;
  });

  // Telegram ichidagi brauzer fayl saqlay olmaydi, shuning uchun ma'lumot chatga boradi.
  app.post('/me/export', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } }, schema: { response: { 200: c.ok } } }, async ({ access }) => {
    const lang = access.user.language ?? 'uz';
    await bot.api.sendDocument(Number(access.user.telegramId), new InputFile(await exportPersonal(db, access.user.id), 'malumot.json'), {
      caption: texts.t(lang, 'profile.exported'), protect_content: true, reply_markup: { inline_keyboard: [[{ text: texts.t(lang, 'btn.close'), callback_data: 'close' }]] },
    });
    return done;
  });
  app.post('/me/delete', { schema: { response: { 200: c.ok } } }, async ({ access }) => {
    await deletePersonal(db, access.user.id);
    return done;
  });
}

async function sendReceipt({ db, config }: Deps, order: FullOrder, reply: { type(t: string): { header(n: string, v: string): { send(b: Buffer): unknown } } }) {
  const file = order.receiptFileId && (await db.storedFile.findUnique({ where: { id: order.receiptFileId } }));
  if (!file) throw notFound();
  return reply.type(file.mime).header('Cache-Control', 'no-store').send(await readStored(config.UPLOAD_DIR, file));
}

/** /api/trade: do'kon xodimlari uchun. Har manzil faqat so'rov egasining do'koni bilan ishlaydi. */
export async function registerShopTrade(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, config, texts } = deps;
  await uploads(plain);
  const app = typed(plain);
  const id = { params: c.idParams, response: { 200: c.ok } };
  app.get('/orders', { schema: { querystring: c.orderQuery, response: { 200: c.orderPage } } }, async ({ access, query }) =>
    pageJson(await listOrders(db, 'shop', access.user.id, query.filter, query.page, SIZE), 'shop'));
  app.get('/orders/:id', { schema: { params: c.idParams, response: { 200: c.order } } }, async ({ access, params }) => orderJson(await getOrder(db, 'shop', access.user.id, params.id), 'shop'));
  app.post('/orders/:id/move', { schema: { ...id, body: c.moveBody } }, async ({ access, params, body }) => {
    await moveOrder(db, access.user.id, params.id, body.to, body);
    return done;
  });
  app.post('/orders/:id/reject', { schema: { ...id, body: c.orderRejectBody } }, async ({ access, params, body }) => {
    await rejectOrder(db, access.user.id, params.id, body.reason, body.note, body.missing);
    return done;
  });
  app.post('/orders/:id/messages', { schema: { ...id, body: c.messageBody } }, async ({ access, params, body }) => {
    await sendOrderMessage(db, access.user.id, params.id, 'shop', body.text);
    return done;
  });
  app.post('/orders/:id/receipt', { schema: { ...id, body: c.receiptBody } }, async ({ access, params, body }) => {
    await attachReceipt(db, access.user.id, params.id, { url: body.url });
    return done;
  });
  app.post('/orders/:id/receipt-photo', { schema: id }, async (req) => {
    const { access, params } = req;
    await getOrder(db, 'shop', access.user.id, params.id);
    const file = await saveDocument(db, config.UPLOAD_DIR, access.user.id, await uploaded(req));
    await attachReceipt(db, access.user.id, params.id, { fileId: file.id });
    return done;
  });
  app.get('/orders/:id/receipt', { schema: { params: c.idParams } }, async ({ access, params }, reply) => sendReceipt(deps, await getOrder(db, 'shop', access.user.id, params.id), reply));
  app.post('/orders/:id/label', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: id }, async ({ access, params }) => {
    const order = await getOrder(db, 'shop', access.user.id, params.id);
    if (!contactsOpen(order)) throw new AppError('err.orderState', {}, 409);
    const lang = access.user.language ?? 'uz';
    await bot.api.sendDocument(Number(access.user.telegramId), new InputFile(await orderLabel(texts, lang, order, bot.botInfo.username!), `${order.code}.pdf`), {
      reply_markup: { inline_keyboard: [[{ text: texts.t(lang, 'btn.close'), callback_data: 'close' }]] },
    });
    return done;
  });
  app.post('/orders/:id/dispute', { schema: { ...id, body: c.disputeReplyBody } }, async ({ access, params, body }) => {
    await replyDispute(db, access.user.id, params.id, body.agree, body.text);
    return done;
  });
  app.post('/reviews/:id/reply', { schema: { ...id, body: c.messageBody } }, async ({ access, params, body }) => {
    await replyReview(db, access.user.id, params.id, body.text);
    return done;
  });
  app.post('/sale', { schema: { body: c.saleBody, response: { 200: c.saleReply } } }, ({ access, body }) => quickSale(db, access.user.id, body.offerId, body.quantity));
  app.get('/requests', { schema: { querystring: c.pageOnly, response: { 200: c.shopRequestPage } } }, async ({ access, query }) => {
    const { items, total } = await shopRequests(db, access.user.id, query.page, SIZE);
    return { total, items: items.map((r) => ({ id: r.id, title: r.title, region: r.region, condition: r.condition, maxPrice: r.maxPrice === null ? null : Number(r.maxPrice), createdAt: r.createdAt.toISOString() })) };
  });
  app.post('/requests/:id/answer', { schema: { ...id, body: c.answerBody } }, async ({ access, params, body }) => {
    await answerRequest(db, access.user.id, params.id, body.offerId);
    return done;
  });
}

export function registerTradeAdmin(plain: FastifyInstance, deps: Deps) {
  const { db } = deps;
  const app = typed(plain);
  app.get('/orders', { schema: { querystring: c.adminOrderQuery, response: { 200: c.orderPage } } }, async ({ access, query }) =>
    pageJson(await adminOrders(db, access, query.filter, query.q, query.page, SIZE), 'staff'));
  app.get('/orders/:id', { schema: { params: c.idParams, response: { 200: c.order } } }, async ({ access, params }) => orderJson(await adminOrder(db, access, params.id), 'staff'));
  app.get('/orders/:id/receipt', { schema: { params: c.idParams } }, async ({ access, params }, reply) => sendReceipt(deps, await adminOrder(db, access, params.id), reply));
  app.get('/disputes', { schema: { querystring: c.pageOnly, response: { 200: c.orderPage } } }, async ({ access, query }) => pageJson(await listDisputes(db, access, query.page, SIZE), 'staff'));
  app.post('/orders/:id/decide', { schema: { params: c.idParams, body: c.decideBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await decideDispute(db, access, params.id, body.refund, body.text);
    return done;
  });
  app.post('/reviews/:id/hide', { schema: { params: c.idParams, body: c.reasonBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
    await hideReview(db, access, params.id, body.reason);
    return done;
  });
  app.get('/tariffs', { schema: { response: { 200: c.tariffList } } }, async ({ access }) =>
    (await listTariffs(db, access)).map((x) => ({ ...x, method: x.method as c.Tariff['method'], basePrice: Number(x.basePrice), perKg: Number(x.perKg) })));
  app.put('/tariffs', { schema: { body: c.tariffBody, response: { 200: c.ok } } }, async ({ access, body }) => {
    await saveTariffs(db, access, body);
    return done;
  });
}
