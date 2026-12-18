import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { type Bot, InputFile } from 'grammy';
import * as c from '@kb/contracts';
import {
  acceptQuote, adminBanners, adminCodes, adminCollections, adSender, answerQuote, AppError, bonusPage, channelPage, closeQuote, type CodeInput, createBundle, createList, createPlatformCode, createQuote,
  createShopCode, createSource, editPost, findTargets, getBroadcast, getList, listBroadcasts, listSources, listToCart, MAX_FILE_SIZE, myQuotes, parseList, platformStats, statRange, lastDays, postNow, publicCollection, queuePost,
  readList, removeBanner, removeBroadcast, removeBundle, removeCollection, requirePermission, saveBanner, saveBroadcast, saveChannel, saveCollection, saveImage, saveList, setAds, setFreeDelivery, setPriceAlerts,
  shopPromos, shopQuotes, shopReport, shopReportExcel, skipPost, startBroadcast, stopBroadcast, storefront, switchPlatformCode, switchShopCode, targetNames, testBroadcast,
} from '@kb/core';
import type { LangCode } from '@kb/i18n';
import type { Ctx, Deps } from './bot/context.ts';

const SIZE = c.PAGE_SIZE;
const done = { ok: true as const };
const typed = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const num = (v: bigint | null) => (v === null ? null : Number(v));
const langOf = (req: Pick<FastifyRequest, 'access'>): LangCode => req.access.user.language ?? 'uz';
/** Tanlangan kun oxirigacha amal qiladi. */
const endOf = (day: string | null) => (day ? new Date(`${day}T23:59:59+05:00`) : null);
const ok = { response: { 200: c.ok } };
const withId = { params: c.idParams, ...ok };

async function uploaded(req: FastifyRequest): Promise<Buffer> {
  const file = await req.file();
  if (!file) throw new AppError('err.imageNeeded');
  return file.toBuffer();
}
const uploads = (app: FastifyInstance) => app.register(multipart, { limits: { files: 1, fields: 0, fileSize: MAX_FILE_SIZE } });
export const channelLink = (username: string) => `https://t.me/${username}?startchannel&admin=post_messages+edit_messages`;

type Code = Awaited<ReturnType<typeof adminCodes>>[number];
const codeJson = (p: Code) => ({
  id: p.id, code: p.code, percent: p.percent, amount: num(p.amount), maxDiscount: num(p.maxDiscount), minTotal: Number(p.minTotal), usageLimit: p.usageLimit, perUser: p.perUser, endsAt: iso(p.endsAt), enabled: p.enabled,
  used: p.used, given: Number(p.given),
});
const codeInput = ({ endsOn, ...rest }: ReturnType<typeof c.codeInput.parse>): CodeInput => ({ ...rest, endsAt: endOf(endsOn) });

export async function registerGrowth(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db } = deps;
  const username = bot.botInfo.username!;
  await uploads(plain);
  const app = typed(plain);
  app.get('/storefront', { schema: { response: { 200: c.storefront } } }, (req) => storefront(db, langOf(req)));
  app.get('/collections/:id', { schema: { params: c.idParams, response: { 200: c.collectionHead } } }, (req) => publicCollection(db, req.params.id, langOf(req)));

  app.get('/me/bonus', { schema: { response: { 200: c.bonus } } }, async ({ access: { user } }) => {
    const b = await bonusPage(db, user.id);
    return { ...b, inviteUrl: `https://t.me/${username}?start=ref_${user.id}`, ads: user.ads, priceAlerts: user.priceAlerts, entries: b.entries.map((e) => ({ ...e, at: e.at.toISOString() })) };
  });
  app.put('/me/notify', { schema: { body: c.notifyBody, ...ok } }, async ({ access, body }) => {
    if (body.ads !== undefined) await setAds(db, access.user.id, body.ads);
    if (body.priceAlerts !== undefined) await setPriceAlerts(db, access.user.id, body.priceAlerts);
    return done;
  });

  const few = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  app.post('/lists', { ...few, schema: { body: c.listBody, response: { 200: c.listReply } } }, async ({ access, body }) => ({ id: await createList(db, access.user.id, parseList(body.text)) }));
  app.post('/lists/file', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { response: { 200: c.listReply } } }, async (req) =>
    ({ id: await createList(db, req.access.user.id, await readList(await uploaded(req))) }));
  app.get('/lists/:id', { schema: { params: c.idParams, response: { 200: c.schoolList } } }, ({ access, params }) => getList(db, access.user.id, params.id));
  app.put('/lists/:id', { schema: { ...withId, body: c.saveListBody } }, async ({ access, params, body }) => {
    await saveList(db, access.user.id, params.id, body.items);
    return done;
  });
  app.post('/lists/:id/cart', { schema: { params: c.idParams, response: { 200: c.listCart } } }, ({ access, params }) => listToCart(db, access.user.id, params.id));
  app.post('/lists/:id/quote', { schema: { ...withId, body: c.regionBody } }, async ({ access, params, body }) => {
    await createQuote(db, access.user.id, params.id, body.region);
    return done;
  });
  app.get('/quotes', { schema: { response: { 200: c.myQuotes } } }, async ({ access }) => (await myQuotes(db, access.user.id)).map((q) => ({ ...q, createdAt: q.createdAt.toISOString() })));
  app.post('/quotes/:id/accept', { schema: { ...withId, body: c.acceptBody } }, async ({ access, params, body }) => {
    await acceptQuote(db, access.user.id, params.id, body.shopId);
    return done;
  });
  app.post('/quotes/:id/close', { schema: withId }, async ({ access, params }) => {
    await closeQuote(db, access.user.id, params.id);
    return done;
  });
}

/** /api/trade: do'kon reklamasi va hisoboti. Har manzil so'rov egasining do'koni bilan ishlaydi. */
export function registerShopGrowth(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, texts } = deps;
  const app = typed(plain);
  app.get('/quotes', { schema: { response: { 200: c.shopQuotes } } }, async ({ access }) => (await shopQuotes(db, access.user.id)).map((q) => ({ ...q, createdAt: q.createdAt.toISOString() })));
  app.post('/quotes/:id/answer', { schema: { ...withId, body: c.quoteAnswerBody } }, async ({ access, params, body }) => {
    await answerQuote(db, access.user.id, params.id, body.prices, body.note);
    return done;
  });

  app.get('/promos', { schema: { response: { 200: c.shopPromos } } }, async ({ access }) => {
    const { promotions, codes } = await shopPromos(db, access.user.id);
    return {
      freeFrom: num(promotions.find((p) => p.kind === 'FREE_DELIVERY')?.minTotal ?? null), codes: codes.map(codeJson),
      bundles: promotions.filter((p) => p.kind === 'BUNDLE').map((p) => ({ id: p.id, count: p.count!, price: Number(p.price), endsAt: iso(p.endsAt), titles: p.titles })),
    };
  });
  app.put('/promos/free-delivery', { schema: { body: c.freeDeliveryBody, ...ok } }, async ({ access, body }) => {
    await setFreeDelivery(db, access.user.id, body.minTotal);
    return done;
  });
  app.post('/promos/bundles', { schema: { body: c.bundleBody, ...ok } }, async ({ access, body: { endsOn, ...body } }) => {
    await createBundle(db, access.user.id, { ...body, endsAt: endOf(endsOn) });
    return done;
  });
  app.post('/promos/bundles/:id/remove', { schema: withId }, async ({ access, params }) => {
    await removeBundle(db, access.user.id, params.id);
    return done;
  });
  app.post('/promos/codes', { schema: { body: c.codeInput, ...ok } }, async ({ access, body }) => {
    await createShopCode(db, access.user.id, codeInput(body));
    return done;
  });
  app.post('/promos/codes/:id/switch', { schema: { ...withId, body: c.switchBody } }, async ({ access, params, body }) => {
    await switchShopCode(db, access.user.id, params.id, body.enabled);
    return done;
  });

  app.get('/channel', { schema: { response: { 200: c.channelPage } } }, async ({ access }) => {
    await texts.load();
    const { approved, channel: ch, posts } = await channelPage(db, texts, access.user.id);
    return {
      approved, connectUrl: channelLink(bot.botInfo.username!), posts: posts.map((p) => ({ ...p, dueAt: p.dueAt.toISOString(), sentAt: iso(p.sentAt) })),
      channel: ch && { title: ch.title, lost: ch.lostAt !== null, enabled: ch.enabled, lang: ch.lang, autoNew: ch.autoNew, autoSale: ch.autoSale, perDay: ch.perDay, fromHour: ch.fromHour, toHour: ch.toHour },
    };
  });
  app.put('/channel', { schema: { body: c.channelBody, ...ok } }, async ({ access, body }) => {
    await saveChannel(db, access.user.id, body);
    return done;
  });
  app.post('/channel/posts', { schema: { body: c.queueBody, ...ok } }, async ({ access, body }) => {
    await queuePost(db, access.user.id, body.offerId);
    return done;
  });
  app.put('/channel/posts/:id', { schema: { ...withId, body: c.postBody } }, async ({ access, params, body }) => {
    await editPost(db, access.user.id, params.id, body.text);
    return done;
  });
  app.post('/channel/posts/:id/now', { schema: withId }, async ({ access, params }) => {
    await postNow(db, access.user.id, params.id);
    return done;
  });
  app.post('/channel/posts/:id/skip', { schema: withId }, async ({ access, params }) => {
    await skipPost(db, access.user.id, params.id);
    return done;
  });

  app.get('/report', { schema: { querystring: c.periodQuery, response: { 200: c.shopReport } } }, ({ access, query }) => shopReport(db, access.user.id, query.period));
  app.post('/report/excel', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: c.periodQuery, ...ok } }, async (req) => {
    const lang = langOf(req);
    await bot.api.sendDocument(Number(req.access.user.telegramId), new InputFile(await shopReportExcel(db, req.access.user.id, texts, lang, req.body.period), `hisobot-${req.body.period}.xlsx`), {
      reply_markup: { inline_keyboard: [[{ text: texts.t(lang, 'btn.close'), callback_data: 'close' }]] },
    });
    return done;
  });
}

export async function registerMarketing(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, texts, storage, config } = deps;
  const key = config.ENCRYPTION_KEY;
  const username = bot.botInfo.username!;
  await uploads(plain);
  const app = typed(plain);

  app.get('/promos', { schema: { response: { 200: c.promoCodes } } }, async ({ access }) => (await adminCodes(db, access)).map(codeJson));
  app.post('/promos', { schema: { body: c.platformCodeBody, ...ok } }, async ({ access, body }) => {
    await createPlatformCode(db, access, key, codeInput(body.promo), body.code);
    return done;
  });
  app.post('/promos/:id/switch', { schema: { ...withId, body: c.switchBody } }, async ({ access, params, body }) => {
    await switchPlatformCode(db, access, key, params.id, body.enabled, body.code);
    return done;
  });

  app.get('/targets', { schema: { querystring: c.targetQuery, response: { 200: c.targets } } }, (req) => findTargets(db, req.access, req.query.q, langOf(req)));
  app.post('/marketing/images', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { response: { 200: c.imageReply } } }, async (req) => {
    requirePermission(req.access, 'marketing.edit');
    return { id: (await saveImage(db, storage, req.access.user.id, await uploaded(req))).id };
  });

  type Row = Omit<Awaited<ReturnType<typeof getBroadcast>>, 'audience'> & { audience?: number };
  const broadcastJson = (b: Row, names: Map<string, string>) => ({
    id: b.id, text: b.text as c.Broadcast['text'], imageId: b.imageId, target: b.target, targetName: names.get(b.target) ?? '', segment: b.segment as c.Segment, status: b.status, tested: b.testedAt !== null,
    total: b.audience ?? b.total, sent: b.sent, skipped: b.skipped, failed: b.failed, left: b.left, createdAt: b.createdAt.toISOString(), startedAt: iso(b.startedAt), finishedAt: iso(b.finishedAt),
  });
  app.get('/broadcasts', { schema: { querystring: c.pageParam, response: { 200: c.broadcastPage } } }, async (req) => {
    const { items, total } = await listBroadcasts(db, req.access, req.query.page, SIZE);
    const names = await targetNames(db, items.map((b) => b.target), langOf(req));
    return { total, items: items.map((b) => broadcastJson(b, names)) };
  });
  app.get('/broadcasts/:id', { schema: { params: c.idParams, response: { 200: c.broadcast } } }, async (req) => {
    const row = await getBroadcast(db, req.access, req.params.id);
    return broadcastJson(row, await targetNames(db, [row.target], langOf(req)));
  });
  app.post('/broadcasts', { schema: { body: c.broadcastBody, response: { 200: c.listReply } } }, async ({ access, body }) => ({ id: await saveBroadcast(db, access, null, body) }));
  app.put('/broadcasts/:id', { schema: { ...withId, body: c.broadcastBody } }, async ({ access, params, body }) => {
    await saveBroadcast(db, access, params.id, body);
    return done;
  });
  app.post('/broadcasts/:id/remove', { schema: withId }, async ({ access, params }) => {
    await removeBroadcast(db, access, params.id);
    return done;
  });
  app.post('/broadcasts/:id/test', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: withId }, async ({ access, params }) => {
    await texts.load();
    await testBroadcast(db, access, texts, storage, adSender(bot.api), params.id);
    return done;
  });
  app.post('/broadcasts/:id/start', { schema: { ...withId, body: c.codeBody } }, async ({ access, params, body }) => {
    await startBroadcast(db, access, key, params.id, body.code);
    return done;
  });
  app.post('/broadcasts/:id/stop', { schema: withId }, async ({ access, params }) => {
    await stopBroadcast(db, access, params.id);
    return done;
  });

  app.get('/banners', { schema: { response: { 200: c.bannerList } } }, async (req) => {
    const rows = await adminBanners(db, req.access);
    const names = await targetNames(db, rows.map((b) => b.target), langOf(req));
    return rows.map((b) => ({ ...b, title: b.title as c.Banner['title'], targetName: names.get(b.target) ?? '', endsAt: iso(b.endsAt) }));
  });
  const banner = ({ endsOn, ...body }: ReturnType<typeof c.bannerBody.parse>) => ({ ...body, endsAt: endOf(endsOn) });
  app.post('/banners', { schema: { body: c.bannerBody, ...ok } }, async ({ access, body }) => {
    await saveBanner(db, access, null, banner(body));
    return done;
  });
  app.put('/banners/:id', { schema: { ...withId, body: c.bannerBody } }, async ({ access, params, body }) => {
    await saveBanner(db, access, params.id, banner(body));
    return done;
  });
  app.post('/banners/:id/remove', { schema: withId }, async ({ access, params }) => {
    await removeBanner(db, access, params.id);
    return done;
  });

  app.get('/collections', { schema: { response: { 200: c.collectionList } } }, async ({ access }) =>
    (await adminCollections(db, access)).map((x) => ({ id: x.id, title: x.title as c.Collection['title'], enabled: x.enabled, sort: x.sort, books: x.books.map((b) => b.book) })));
  app.post('/collections', { schema: { body: c.collectionBody, ...ok } }, async ({ access, body }) => {
    await saveCollection(db, access, null, body);
    return done;
  });
  app.put('/collections/:id', { schema: { ...withId, body: c.collectionBody } }, async ({ access, params, body }) => {
    await saveCollection(db, access, params.id, body);
    return done;
  });
  app.post('/collections/:id/remove', { schema: withId }, async ({ access, params }) => {
    await removeCollection(db, access, params.id);
    return done;
  });

  app.get('/sources', { schema: { response: { 200: c.sourceList } } }, async (req) => {
    const rows = await listSources(db, req.access);
    const names = await targetNames(db, rows.map((s) => s.target), langOf(req));
    return rows.map((s) => ({
      id: s.id, code: s.code, name: s.name, target: s.target, targetName: names.get(s.target) ?? '', url: `https://t.me/${username}?start=src_${s.code}`, clicks: s.clicks, users: s.users, buyers: s.buyers, orders: s.orders,
      turnover: Number(s.turnover),
    }));
  });
  app.post('/sources', { schema: { body: c.sourceBody, ...ok } }, async ({ access, body }) => {
    await createSource(db, access, body);
    return done;
  });

  app.get('/analytics', { schema: { querystring: c.statsQuery, response: { 200: c.platformStats } } }, ({ access, query }) =>
    platformStats(db, access, query.period ? statRange(query.period, query.from, query.to) : lastDays(query.days)));
}
