import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { type Bot, InputFile } from 'grammy';
import * as c from '@kb/contracts';
import {
  adminExport, aiDraft, aiPick, aiReady, aiStats, type ApiCaller, apiCaller, apiOffers, apiOrders, apiPatchOffer, AppError, blockUser, createApiToken, createShopInvite,
  formatDate, getSettings, isBlocked, isForever, listApiTokens, listBranches, listSignals, listTeam, markSignal, moveStock, notFound, offerStock, quickSale, removeBranch, removeMember,
  requireShop, revokeApiToken, saveBranch, searchUsers, setBranchStock, setMemberRole, setRequestMode, setStaffRights, shopCustomers, shopMetrics, shopToday, unblockUser, userDetails,
} from '@kb/core';
import type { User } from '@kb/db';
import type { LangCode } from '@kb/i18n';
import type { Ctx, Deps } from './bot/context.ts';

const SIZE = c.PAGE_SIZE;
const done = { ok: true as const };
const ok = { response: { 200: c.ok } };
const typed = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();
const langOf = (req: Pick<FastifyRequest, 'access'>): LangCode => req.access.user.language ?? 'uz';
const iso = (d: Date | null) => d?.toISOString() ?? null;

const userRow = (u: User) => ({
  id: u.id, firstName: u.firstName, lastName: u.lastName, username: u.username, telegramId: String(u.telegramId), createdAt: u.createdAt.toISOString(),
  blockedUntil: isBlocked(u) ? u.blockedUntil!.toISOString() : null,
});

/** /api: do'kon jamoasi, filiallar, tashqi API kalitlari va AI. Har amal o'zi huquqni tekshiradi. */
export function registerExpand(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db } = deps;
  const app = typed(plain);
  const botUsername = bot.botInfo.username ?? '';

  // ---------- Bosh sahifa ----------
  app.get('/workspace', { schema: { response: { 200: c.shopToday } } }, ({ access }) => shopToday(db, access.user.id));
  app.get('/customers', { schema: { querystring: c.pageQuery, response: { 200: c.customerPage } } }, ({ access, query }) => shopCustomers(db, access.user.id, query.page, SIZE));

  // ---------- Jamoa ----------
  app.put('/team-rights', { schema: { body: c.staffRightsBody, ...ok } }, async ({ access, body }) => {
    await setStaffRights(db, access.user.id, body.rights);
    return done;
  });
  app.get('/team', { schema: { response: { 200: c.team } } }, ({ access }) => listTeam(db, access.user.id));
  app.post('/team/invites', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: c.teamInviteBody, response: { 200: c.teamInviteReply } } }, async ({ access, body }) =>
    ({ link: `https://t.me/${botUsername}?start=team_${await createShopInvite(db, access.user.id, body.role)}` }));
  app.put('/team/:id', { schema: { params: c.idParams, body: c.teamRoleBody, ...ok } }, async ({ access, params, body }) => {
    await setMemberRole(db, access.user.id, params.id, body.role);
    return done;
  });
  app.post('/team/:id/remove', { schema: { params: c.idParams, ...ok } }, async ({ access, params }) => {
    await removeMember(db, access.user.id, params.id);
    return done;
  });

  // ---------- Filiallar ----------
  const branchJson = (b: Awaited<ReturnType<typeof listBranches>>[number]) => ({ id: b.id, name: b.name, region: b.region as c.Branch['region'], address: b.address, latitude: b.latitude, longitude: b.longitude, isDefault: b.isDefault, quantity: b.quantity });
  app.get('/branches', { schema: { response: { 200: c.branchList } } }, async ({ access }) => (await listBranches(db, access.user.id)).map(branchJson));
  app.post('/branches', { schema: { body: c.branchBody, ...ok } }, async ({ access, body }) => {
    await saveBranch(db, access.user.id, null, body);
    return done;
  });
  app.put('/branches/:id', { schema: { params: c.idParams, body: c.branchBody, ...ok } }, async ({ access, params, body }) => {
    await saveBranch(db, access.user.id, params.id, body);
    return done;
  });
  app.post('/branches/:id/remove', { schema: { params: c.idParams, ...ok } }, async ({ access, params }) => {
    await removeBranch(db, access.user.id, params.id);
    return done;
  });
  app.get('/offers/:id/branches', { schema: { params: c.idParams, response: { 200: c.branchStock } } }, ({ access, params }) => offerStock(db, access.user.id, params.id));
  app.put('/offers/:id/branches', { schema: { params: c.idParams, body: c.branchStockBody, ...ok } }, async ({ access, params, body }) => {
    await setBranchStock(db, access.user.id, params.id, body.branchId, body.quantity);
    return done;
  });
  app.post('/offers/:id/move', { schema: { params: c.idParams, body: c.moveStockBody, ...ok } }, async ({ access, params, body }) => {
    await moveStock(db, access.user.id, params.id, body.from, body.to, body.quantity);
    return done;
  });
  app.post('/sale/branch', { schema: { body: c.saleBranchBody, response: { 200: c.saleReply } } }, ({ access, body }) =>
    quickSale(db, access.user.id, body.offerId, body.quantity, body.branchId));

  // ---------- Do'kon sozlamasi ----------
  app.get('/shop-prefs', { schema: { response: { 200: c.shopPrefs } } }, async ({ access }) => {
    const shop = await requireShop(db, access.user.id);
    return { requestMode: shop.requestMode as c.RequestModeName };
  });
  app.put('/shop-prefs', { schema: { body: c.shopPrefs, ...ok } }, async ({ access, body }) => {
    await setRequestMode(db, access.user.id, body.requestMode);
    return done;
  });

  // ---------- Tashqi API kalitlari ----------
  app.get('/api-tokens', { schema: { response: { 200: c.apiTokenList } } }, async ({ access }) =>
    (await listApiTokens(db, access.user.id)).map((t) => ({ id: t.id, name: t.name, prefix: t.prefix, lastUsedAt: iso(t.lastUsedAt), createdAt: t.createdAt.toISOString() })));
  app.post('/api-tokens', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { body: c.apiTokenBody, response: { 200: c.apiTokenReply } } }, ({ access, body }) =>
    createApiToken(db, access.user.id, body.name));
  app.post('/api-tokens/:id/revoke', { schema: { params: c.idParams, ...ok } }, async ({ access, params }) => {
    await revokeApiToken(db, access.user.id, params.id);
    return done;
  });

  // ---------- AI ----------
  const slow = { rateLimit: { max: 6, timeWindow: '1 minute' } };
  app.post('/ai/pick', { config: slow, schema: { body: c.aiPickBody, response: { 200: c.aiPicks } } }, (req) => aiPick(db, deps.ai, req.access.user.id, langOf(req), req.body.q));
  app.post('/ai/draft', { config: slow, schema: { body: c.aiDraftBody, response: { 200: c.aiDraftReply } } }, async (req) => {
    const { body } = req;
    if (body.kind === 'description') return { text: await aiDraft(db, deps.ai, req.access.user.id, langOf(req), 'description', body) };
    const shop = await requireShop(db, req.access.user.id);
    const post = await db.channelPost.findFirst({ where: { id: body.postId, channel: { shopId: shop.id } }, include: { offer: { include: { book: { include: { authors: { include: { author: true }, orderBy: { position: 'asc' } } } } } } } });
    if (!post) throw notFound();
    const book = post.offer.book;
    return {
      text: await aiDraft(db, deps.ai, req.access.user.id, langOf(req), 'post', {
        title: book.title, authors: book.authors.map((a) => a.author.name), categoryId: book.categoryId, year: book.year, pages: book.pages, description: book.description,
      }),
    };
  });
}

/** /api/admin: foydalanuvchilar, bloklash, signallar, do'kon ko'rsatkichlari, AI xarajati. */
export function registerPeopleAdmin(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, texts } = deps;
  const app = typed(plain);
  app.get('/users', { schema: { querystring: c.userQuery, response: { 200: c.userPage } } }, async ({ access, query }) => {
    const { items, total } = await searchUsers(db, access, query.q, query.page, SIZE);
    return { items: items.map(userRow), total };
  });
  app.get('/users/:id', { schema: { params: c.idParams, response: { 200: c.userCard } } }, async ({ access, params }) => {
    const { user, orders, cancelled, signals } = await userDetails(db, access, params.id);
    return {
      ...userRow(user), blockReason: isBlocked(user) ? user.blockReason : null, forever: Boolean(user.blockedUntil && isForever(user.blockedUntil)), staff: user.roles.length > 0,
      language: user.language, botBlocked: Boolean(user.botBlockedAt), shops: user.memberships.map((m) => ({ id: m.shop.id, name: m.shop.name, role: m.role })), orders, cancelled, signals,
    };
  });
  app.post('/users/:id/block', { schema: { params: c.idParams, body: c.userBlockBody, ...ok } }, async ({ access, params, body }) => {
    await blockUser(db, access, params.id, body.days, body.reason);
    return done;
  });
  app.post('/users/:id/unblock', { schema: { params: c.idParams, ...ok } }, async ({ access, params }) => {
    await unblockUser(db, access, params.id);
    return done;
  });
  // Fayl xodimning o'z chatiga boradi: Telegram ichidagi brauzer yuklab olishni qo'llamaydi.
  app.post('/users/:id/export', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { params: c.idParams, body: c.exportBody, ...ok } }, async ({ access, params, body }) => {
    const file = await adminExport(db, access, params.id, body.note);
    const close = { text: texts.t(access.user.language ?? 'uz', 'btn.close'), callback_data: 'close' };
    await bot.api.sendDocument(Number(access.user.telegramId), new InputFile(file, `user-${params.id.slice(0, 8)}.json`), { protect_content: true, reply_markup: { inline_keyboard: [[close]] } });
    return done;
  });
  app.get('/signals', { schema: { querystring: c.signalQuery, response: { 200: c.signalPage } } }, async ({ access, query }) => {
    const { items, total } = await listSignals(db, access, query.all === '1', query.page, SIZE);
    return {
      total,
      items: items.map((s) => ({ id: s.id, kind: s.kind as c.SignalPage['items'][number]['kind'], details: s.details as Record<string, unknown>, createdAt: s.createdAt.toISOString(), seenAt: iso(s.seenAt), user: s.user, shop: s.shop })),
    };
  });
  app.post('/signals/:id/seen', { schema: { params: c.idParams, ...ok } }, async ({ access, params }) => {
    await markSignal(db, access, params.id);
    return done;
  });
  app.get('/shops/:id/metrics', { schema: { params: c.idParams, response: { 200: c.shopMetrics } } }, ({ access, params }) => shopMetrics(db, access, params.id));
  app.get('/ai', { schema: { response: { 200: c.aiState } } }, async ({ access }) => {
    if (!access.permissions.has('settings.edit')) throw notFound();
    return { configured: deps.ai !== null, ...(await aiStats(db)) };
  });
}

/**
 * /v1: do'konning o'z dasturi (1C, kassa, sayt) uchun. Kalit "Authorization: Bearer kb_…" sarlavhasida keladi.
 * Ilova sessiyasi bu yerda ishlamaydi, kalit esa ilova manzillarida ishlamaydi.
 */
export function registerPublicApi(plain: FastifyInstance, deps: Deps) {
  const { db } = deps;
  plain.decorateRequest('caller', null);
  plain.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const caller = await apiCaller(db, req.headers.authorization);
    if (!caller) return reply.code(401).send({ error: 'unauthorized', message: 'Kalit noto‘g‘ri, bekor qilingan yoki API o‘chirilgan.' });
    req.caller = caller;
  });
  const app = typed(plain);
  const limit = { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => req.caller?.tokenId ?? req.ip } };
  const tags = ['v1'];
  const security = [{ bearer: [] }];
  app.get('/offers', { config: limit, schema: { tags, security, querystring: c.v1OfferQuery, response: { 200: c.v1OfferPage, 401: c.v1Error } } }, ({ caller, query }) =>
    apiOffers(db, caller!, query.page, SIZE * 5, query.barcode ?? null));
  app.patch('/offers/:id', { config: limit, schema: { tags, security, params: c.idParams, body: c.v1OfferPatch, response: { 200: c.ok, 401: c.v1Error } } }, async ({ caller, params, body }) => {
    await apiPatchOffer(db, caller!, params.id, body);
    return done;
  });
  app.get('/orders', { config: limit, schema: { tags, security, querystring: c.v1OrderQuery, response: { 200: c.v1OrderPage, 401: c.v1Error } } }, ({ caller, query }) =>
    apiOrders(db, caller!, query.page, SIZE * 5, query.status ?? null, query.since ? new Date(query.since) : null));
}

declare module 'fastify' {
  interface FastifyRequest {
    caller: ApiCaller | null;
  }
}

/** /api/me uchun: AI xaridor va sotuvchiga ko'rinadimi. */
export const aiVisible = async (deps: Deps) => aiReady(await getSettings(deps.db), deps.ai);

/** Bloklangan odam ilovaga kira olmaydi. Xodim bloklanmaydi. */
export function blockedError(user: User): AppError | null {
  if (!isBlocked(user)) return null;
  const reason = user.blockReason ?? '—';
  return isForever(user.blockedUntil!)
    ? new AppError('err.blockedForever', { reason }, 403)
    : new AppError('err.blocked', { reason, date: formatDate(user.blockedUntil!) }, 403);
}
