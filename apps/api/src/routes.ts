import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import * as c from '@kb/contracts';
import {
  type Access, currentOffer, adminLogin, adminLogout, changeShopKeyPassword, checkShopKey, createShopKey, listShopKeys, setMuted, setShopPlan, editShop, listShopNotes, addShopNote, createTransferKey, inspectShop, redeemShopKey, revokeShopKey, approveShop, gateStaff, beginTotp, changeSettings, changeStaff, confirmTotp, createInvite, createSession, dashboard, documentForChat, getSettings, hasTotp, listAudit,
  listOffers, listPublicShops, listShops, listStaff, loadAccess, myShop, notFound, publicShop, publishOffer, readStored, rejectShop,
  requirePermission, resumeShop, saveText, searchTexts, sessionUser, setLanguage, shopCertificate, shopDetails,
  suspendShop, tradeIsOpen, upsertUser, verifyInitData, AppError,
} from '@kb/core';
import type { Shop } from '@kb/db';
import { isStaffKey } from '@kb/i18n';
import { type Bot, InputFile } from 'grammy';
import type { Ctx, Deps } from './bot/context.ts';
import { registerBuyer, registerCatalogAdmin, registerImages, registerSeller } from './catalog-routes.ts';
import { aiVisible, blockedError, registerExpand, registerPeopleAdmin, registerPublicApi } from './expand-routes.ts';
import { registerGrowth, registerMarketing, registerShopGrowth } from './growth-routes.ts';
import { registerMoney, registerPayments } from './pay-routes.ts';
import { registerBuyerTrade, registerShopTrade, registerTradeAdmin } from './trade-routes.ts';

declare module 'fastify' {
  interface FastifyRequest {
    access: Access;
  }
}

const SIZE = c.PAGE_SIZE;
const toOwnShop = (s: Shop) => ({ ...s, submittedAt: s.submittedAt.toISOString() });
type AuditItem = Awaited<ReturnType<typeof listAudit>>['items'][number];
const toAudit = (r: AuditItem) => ({
  ...r, id: String(r.id), createdAt: r.createdAt.toISOString(),
  actor: r.actor ? [r.actor.firstName, r.actor.lastName].filter(Boolean).join(' ') : null,
});

export function registerRoutes(root: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const botUsername = bot.botInfo.username ?? '';
  const { db, config, texts } = deps;
  const done = { ok: true as const };

  async function authenticate(req: FastifyRequest) {
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new AppError('err.session', {}, 401);
    const raw = await loadAccess(db, await sessionUser(db, token));
    // Boshqaruv logini kiritilmagan xodim API da oddiy foydalanuvchi: /api/admin manzillari unga yo'qdek.
    req.access = gateStaff(raw, Boolean(config.ADMIN_LOGIN_HASH));
    if (!raw.isStaff && (await getSettings(db)).maintenance) throw new AppError('err.server', {}, 503);
    const blocked = raw.isStaff ? null : blockedError(req.access.user);
    if (blocked) throw blocked;
  }

  registerImages(root, deps);
  registerPayments(root, deps);
  root.register(async (plain) => {
    const app = plain.withTypeProvider<ZodTypeProvider>();
    app.post('/api/auth', {
      config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: (req) => req.ip } },
      schema: { body: c.authBody, response: { 200: c.authReply } },
    }, async (req) => {
      const user = await upsertUser(db, verifyInitData(req.body.initData, config.BOT_TOKEN), config.SUPERADMIN_TELEGRAM_ID);
      return { token: await createSession(db, user.id) };
    });
  });

  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    const app = plain.withTypeProvider<ZodTypeProvider>();
    registerMoney(plain, deps, bot);

    app.get('/api/me', { schema: { response: { 200: c.me } } }, async ({ access }) => {
      await texts.load();
      const { user } = access;
      const lang = user.language ?? 'uz';
      const [brand, mine, ai] = await Promise.all([getSettings(db), myShop(db, user.id), aiVisible(deps)]);
      const visible = Object.entries(texts.all(lang)).filter(([key]) => access.isStaff || !isStaffKey(key));
      return {
        name: user.firstName, lang, isStaff: access.isStaff, adminGate: Boolean(config.ADMIN_LOGIN_HASH), isSuperadmin: access.isSuperadmin, permissions: [...access.permissions],
        brand, botUsername, shop: mine && toOwnShop(mine.shop), role: mine?.role ?? null, rights: mine?.shop.staffRights ?? [], muted: user.muted, ai, trade: tradeIsOpen(brand), texts: Object.fromEntries(visible),
      };
    });
    app.put('/api/me/muted', { schema: { body: c.mutedBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      await setMuted(db, access.user.id, body.muted);
      return { ok: true as const };
    });
    app.post('/api/me/admin-login', {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: c.adminLoginBody, response: { 200: c.ok } },
    }, async ({ access, body }) => {
      if (!config.ADMIN_LOGIN_HASH) throw notFound();
      const outcome = await adminLogin(db, access.user.id, body.login, config.ADMIN_LOGIN_HASH);
      if (outcome.result === 'wrong') throw new AppError('err.loginWrong', { left: outcome.left }, 400);
      if (outcome.result === 'locked') throw new AppError('err.loginLocked', { minutes: outcome.minutes }, 429);
      return done;
    });
    // Amaldagi oferta: do'kon ochishdan oldin sotuvchi o'qiydi va rozilik bildiradi.
    app.get('/api/offer', { schema: { response: { 200: c.offer } } }, async () => {
      const offer = await currentOffer(db);
      if (!offer) throw notFound();
      return { version: offer.version, effectiveAt: offer.effectiveAt.toISOString(), body: offer.body as { uz: string; cy: string; ru: string } };
    });
    // Superadmin bergan parol bilan do'kon ochish (ilovadan). Botdagi yo'l ham xuddi shu tekshiruvdan o'tadi.
    app.post('/api/me/shop-key', {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: c.shopKeyRedeemBody, response: { 200: c.ok } },
    }, async ({ access, body }) => {
      const check = await checkShopKey(db, access.user.id, body.password);
      if (check.result === 'wrong') throw new AppError('err.shopKeyWrong', { left: check.left }, 400);
      if (check.result === 'locked') throw new AppError('err.loginLocked', { minutes: check.minutes }, 429);
      if (check.result === 'hasShop') throw new AppError('err.shopExists');
      await redeemShopKey(db, access.user.id, check.key.id, body.offerVersion);
      return done;
    });
    app.post('/api/me/admin-logout', { schema: { response: { 200: c.ok } } }, async ({ access }) => {
      await adminLogout(db, access.user.id);
      return done;
    });
    app.post('/api/me/language', { schema: { body: c.langBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      await setLanguage(db, access.user.id, body.lang);
      return done;
    });
    app.get('/api/shops', { schema: { querystring: c.pageQuery, response: { 200: c.shopPage } } }, ({ query }) => listPublicShops(db, query.page, SIZE));
    app.get('/api/shops/:id', { schema: { params: c.idParams, response: { 200: c.publicShop } } }, ({ params }) => publicShop(db, params.id));
    app.get('/api/shops/:id/branches', { schema: { params: c.idParams, response: { 200: c.publicBranches } } }, async ({ params }) => {
      await publicShop(db, params.id);
      return db.branch.findMany({ where: { shopId: params.id, isDefault: false, archivedAt: null }, select: { name: true, region: true, address: true, latitude: true, longitude: true }, orderBy: { name: 'asc' } });
    });
    registerBuyer(plain, deps, botUsername);
  });

  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    await registerSeller(plain, deps, bot);
  }, { prefix: '/api/shop' });
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    await registerShopTrade(plain, deps, bot);
    registerShopGrowth(plain, deps, bot);
  }, { prefix: '/api/trade' });
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    await registerBuyerTrade(plain, deps, bot);
  }, { prefix: '/api' });
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    registerExpand(plain, deps, bot);
  }, { prefix: '/api' });
  root.register(async (plain) => registerPublicApi(plain, deps), { prefix: '/v1' });
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    await registerGrowth(plain, deps, bot);
  }, { prefix: '/api' });

  const staffOnly = async ({ access }: FastifyRequest) => {
    if (!access.isStaff) throw notFound();
  };
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    plain.addHook('onRequest', staffOnly);
    await registerMarketing(plain, deps, bot);
  }, { prefix: '/api/admin' });
  root.register(async (plain) => {
    plain.addHook('onRequest', authenticate);
    // Begona odamga bu manzillar umuman yo'qdek javob beradi.
    plain.addHook('onRequest', staffOnly);
    await registerCatalogAdmin(plain, deps);
    registerTradeAdmin(plain, deps);
    registerPeopleAdmin(plain, deps, bot);
    const app = plain.withTypeProvider<ZodTypeProvider>();

    app.get('/dashboard', { schema: { response: { 200: c.dashboard } } }, ({ access }) => dashboard(db, access));

    app.get('/shops', { schema: { querystring: c.shopQuery, response: { 200: c.adminShopPage } } }, async ({ access, query }) => {
      const { items, total } = await listShops(db, access, { status: query.status, query: query.q }, query.page, SIZE);
      return { items: items.map(toOwnShop), total };
    });
    app.get('/shops/:id', { schema: { params: c.idParams, response: { 200: c.adminShop } } }, async ({ access, params }) => {
      const { shop, sameTaxId } = await shopDetails(db, access, params.id);
      const history = await listAudit(db, 0, 30, { entity: 'shop', entityId: shop.id });
      const doc = shop.documents[0];
      return {
        ...toOwnShop(shop), sameTaxId, history: history.items.map(toAudit),
        ownerName: shop.owner ? [shop.owner.firstName, shop.owner.lastName].filter(Boolean).join(' ') : '—', ownerUsername: shop.owner?.username ?? null,
        docExpiresOn: doc?.expiresOn?.toISOString().slice(0, 10) ?? null, docMime: doc?.file.mime ?? null, commissionBps: shop.commissionBps,
      };
    });
    app.get('/shops/:id/certificate', { schema: { params: c.idParams } }, async ({ access, params }, reply) => {
      const file = await shopCertificate(db, access, params.id);
      return reply.type(file.mime).header('Cache-Control', 'no-store').send(await readStored(config.UPLOAD_DIR, file));
    });
    // Telegram ichidagi brauzer PDF ni ocha olmaydi, shuning uchun u xodimning chatiga boradi.
    app.post('/shops/:id/certificate/send', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
      const { body } = await documentForChat(config.UPLOAD_DIR, await shopCertificate(db, access, params.id));
      const close = { text: texts.t(access.user.language ?? 'uz', 'btn.close'), callback_data: 'close' };
      await bot.api.sendDocument(Number(access.user.telegramId), new InputFile(body, 'guvohnoma.pdf'), {
        protect_content: true, reply_markup: { inline_keyboard: [[close]] },
      });
      return done;
    });
    app.post('/shops/:id/approve', { schema: { params: c.idParams, body: c.approveBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await approveShop(db, access, params.id, body.docExpiresOn ? new Date(body.docExpiresOn) : null);
      return done;
    });
    app.post('/shops/:id/reject', { schema: { params: c.idParams, body: c.rejectBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await rejectShop(db, access, params.id, body.code, body.note);
      return done;
    });
    app.post('/shops/:id/suspend', { schema: { params: c.idParams, body: c.noteBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await suspendShop(db, access, params.id, body.note);
      return done;
    });
    app.post('/shops/:id/resume', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
      await resumeShop(db, access, params.id);
      return done;
    });

    const toKey = (k: Awaited<ReturnType<typeof listShopKeys>>[number]) => ({
      id: k.id, name: k.name, phone: k.phone, region: k.region, address: k.address, taxId: k.taxId, shopId: k.shopId,
      createdAt: k.createdAt.toISOString(), usedAt: k.usedAt?.toISOString() ?? null, revokedAt: k.revokedAt?.toISOString() ?? null,
    });
    app.put('/shops/:id', { schema: { params: c.idParams, body: c.shopEditBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await editShop(db, access, params.id, body);
      return done;
    });
    app.put('/shops/:id/plan', { schema: { params: c.idParams, body: c.shopPlanBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await setShopPlan(db, access, params.id, body.plan);
      return done;
    });
    app.get('/shops/:id/notes', { schema: { params: c.idParams, response: { 200: c.shopNoteList } } }, ({ access, params }) => listShopNotes(db, access, params.id));
    app.post('/shops/:id/notes', { schema: { params: c.idParams, body: c.shopNoteBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await addShopNote(db, access, params.id, body.text);
      return done;
    });
    app.post('/shops/:id/transfer', { schema: { params: c.idParams, body: c.shopKeyPasswordBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await createTransferKey(db, access, params.id, body.password);
      return done;
    });
    app.get('/shops/:id/inspect', { schema: { params: c.idParams, querystring: c.inspectQuery, response: { 200: c.inspectPage } } }, ({ access, params, query }) =>
      inspectShop(db, access, params.id, query.view, query.page, 20));
    app.get('/shop-keys', { schema: { response: { 200: c.shopKeyList } } }, async ({ access }) => (await listShopKeys(db, access)).map(toKey));
    app.post('/shop-keys', { schema: { body: c.shopKeyBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      await createShopKey(db, access, body);
      return done;
    });
    app.post('/shop-keys/:id/password', { schema: { params: c.idParams, body: c.shopKeyPasswordBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await changeShopKeyPassword(db, access, params.id, body.password);
      return done;
    });
    app.post('/shop-keys/:id/revoke', { schema: { params: c.idParams, response: { 200: c.ok } } }, async ({ access, params }) => {
      await revokeShopKey(db, access, params.id);
      return done;
    });

    app.get('/audit', { schema: { querystring: c.pageQuery, response: { 200: c.auditPage } } }, async ({ access, query }) => {
      requirePermission(access, 'audit.view');
      const { items, total } = await listAudit(db, query.page, SIZE);
      return { items: items.map(toAudit), total };
    });

    app.get('/settings', { schema: { response: { 200: c.settings } } }, ({ access }) => {
      requirePermission(access, 'settings.edit');
      return getSettings(db);
    });
    app.patch('/settings', { schema: { body: c.settingsPatch, response: { 200: c.settings } } }, ({ access, body }) =>
{
      const { code = '', ...patch } = body;
      return changeSettings(db, access, config.ENCRYPTION_KEY, patch as Partial<c.Settings>, code);
    });

    app.get('/texts', { schema: { querystring: c.textQuery, response: { 200: c.textPage } } }, ({ access, query }) =>
      searchTexts(db, access, query.lang, query.q, query.page, SIZE));
    app.put('/texts', { schema: { body: c.textBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      await saveText(db, access, body.lang, body.key, body.value);
      await texts.load(true);
      return done;
    });

    app.get('/offers', { schema: { response: { 200: c.offerList } } }, async ({ access }) => {
      requirePermission(access, 'settings.edit');
      const offers = await listOffers(db);
      return offers.map((o) => ({ version: o.version, effectiveAt: o.effectiveAt.toISOString(), body: o.body as c.Offer['body'] }));
    });
    app.post('/offers', { bodyLimit: 2_000_000, schema: { body: c.offerBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      const { effectiveOn, ...text } = body;
      // Tanlangan kun Toshkent vaqti bilan yarim tunda boshlanadi.
      await publishOffer(db, access, text, effectiveOn ? new Date(`${effectiveOn}T00:00:00+05:00`) : new Date());
      return done;
    });

    app.get('/staff', { schema: { response: { 200: c.staffList } } }, ({ access }) => listStaff(db, access));
    app.post('/staff/invites', { schema: { body: c.inviteBody, response: { 200: c.inviteReply } } }, async ({ access, body }) => {
      const token = await createInvite(db, access, config.ENCRYPTION_KEY, body.role, body.permissions, body.code);
      return { url: `https://t.me/${botUsername}?start=inv_${token}` };
    });
    app.put('/staff/:id', { schema: { params: c.idParams, body: c.inviteBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      const { code, ...change } = body;
      await changeStaff(db, access, config.ENCRYPTION_KEY, params.id, change, code);
      return done;
    });
    app.post('/staff/:id/remove', { schema: { params: c.idParams, body: c.codeBody, response: { 200: c.ok } } }, async ({ access, params, body }) => {
      await changeStaff(db, access, config.ENCRYPTION_KEY, params.id, null, body.code);
      return done;
    });

    // Har xodim o'z kodini o'zi ulaydi: moliya va marketing xodimiga ham xavfli amalda kod kerak.
    app.get('/totp', { schema: { response: { 200: c.totpStatus } } }, async ({ access }) => ({ enabled: await hasTotp(db, access.user.id) }));
    app.post('/totp/begin', { schema: { response: { 200: c.totpSecret } } }, async ({ access }) => {
      const secret = await beginTotp(db, access, config.ENCRYPTION_KEY);
      const { brandName } = await getSettings(db);
      const issuer = encodeURIComponent(brandName);
      return { secret, uri: `otpauth://totp/${issuer}:${access.user.telegramId}?secret=${secret}&issuer=${issuer}` };
    });
    app.post('/totp/confirm', { schema: { body: c.codeBody, response: { 200: c.ok } } }, async ({ access, body }) => {
      await confirmTotp(db, access, config.ENCRYPTION_KEY, body.code);
      return done;
    });
  }, { prefix: '/api/admin' });
}

export const healthReply = z.object({ status: z.enum(['ok', 'down']), database: z.boolean(), worker: z.boolean() });
