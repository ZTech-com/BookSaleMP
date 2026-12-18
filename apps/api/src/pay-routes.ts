import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { type Bot, InputFile } from 'grammy';
import * as c from '@kb/contracts';
import {
  type Access, AppError, clickRequest, financeExcel, financeOverview, getInvoice, invoicePdf, listInvoices, markRefunded, monthName, notFound, paymeRequest, payLinks, saveAccount, setInvoicePaid, setShopCommission, shopMoney,
  switchAccount, testCode, testLink,
} from '@kb/core';
import type { Invoice, Shop } from '@kb/db';
import type { Ctx, Deps } from './bot/context.ts';

const done = { ok: true as const };
const typed = (app: FastifyInstance) => app.withTypeProvider<ZodTypeProvider>();

/** Click va Payme yuboradigan so'rovlar. Sessiya yo'q: har so'rov do'kon kalitining imzosi bilan tekshiriladi. */
export function registerPayments(root: FastifyInstance, { db, config }: Deps) {
  root.register(async (app) => {
    // Payme text/json, Click esa forma yuboradi. Xom matn kerak: buzilgan JSON ga ham hujjatdagi xato kodi qaytadi.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 64_000 }, (_req, body, next) => next(null, body));
    const options = { config: { rateLimit: { max: 1200, timeWindow: '1 minute' } }, schema: { hide: true } };
    const textOf = (body: unknown) => (typeof body === 'string' ? body : '');
    app.route<{ Params: { id: string } }>({
      ...options, method: ['GET', 'POST', 'PUT'], url: '/pay/payme/:id',
      handler: (req, reply) => {
        void reply.header('Cache-Control', 'no-store');
        return paymeRequest(db, config.ENCRYPTION_KEY, accountId(req.params.id), req.headers.authorization, req.method === 'POST' ? textOf(req.body) : null, (err) => req.log.error({ err }, 'Payme so‘rovi bajarilmadi'));
      },
    });
    for (const step of ['prepare', 'complete'] as const) {
      app.post<{ Params: { id: string } }>(`/pay/click/:id/${step}`, options, (req, reply) => {
        void reply.header('Cache-Control', 'no-store');
        return clickRequest(db, config.ENCRYPTION_KEY, accountId(req.params.id), step, Object.fromEntries(new URLSearchParams(textOf(req.body))), (err) => req.log.error({ err }, 'Click so‘rovi bajarilmadi'));
      });
    }
  });
}
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** Noto'g'ri manzil ham oddiy "ruxsat yo'q" javobini oladi. */
const accountId = (id: string) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : NOBODY);

const invoiceJson = (i: Invoice & { shop: Shop }) => ({
  id: i.id, number: i.number, month: monthName(i.month), amount: Number(i.amount), paid: i.status === 'PAID', late: i.status === 'ISSUED' && i.dueAt < new Date(), dueAt: i.dueAt.toISOString(),
  paidAt: i.paidAt?.toISOString() ?? null, payNote: i.payNote, shop: i.shop.name,
});

export function registerMoney(plain: FastifyInstance, deps: Deps, bot: Bot<Ctx>) {
  const { db, config, texts } = deps;
  const app = typed(plain);
  const botUsername = bot.botInfo.username!;
  const id = { params: c.idParams, response: { 200: c.ok } };
  const toChat = async (access: Access, file: Buffer, name: string) => {
    const close = { text: texts.t(access.user.language ?? 'uz', 'btn.close'), callback_data: 'close' };
    await bot.api.sendDocument(Number(access.user.telegramId), new InputFile(file, name), { reply_markup: { inline_keyboard: [[close]] } });
    return done;
  };

  app.get('/api/orders/:id/pay', { schema: { params: c.idParams, response: { 200: c.payLinks } } }, ({ access, params }) => payLinks(db, access.user.id, params.id, botUsername));

  app.get('/api/trade/money', { schema: { response: { 200: c.shopMoney } } }, async ({ access }) => {
    const m = await shopMoney(db, access.user.id);
    return {
      debt: Number(m.debt), current: Number(m.current), bps: m.rate.bps, nextBps: m.rate.next, freeUntil: m.rate.freeUntil?.toISOString() ?? null,
      // To'lov tizimi serverga internet orqali yetib kelishi kerak: HTTPS manzilsiz ulash taklif qilinmaydi.
      providers: config.PUBLIC_URL ? m.providers : [],
      accounts: m.accounts.map((a) => ({
        provider: a.provider, merchantId: a.merchantId, serviceId: a.serviceId, enabled: a.enabled, checkedAt: a.checkedAt?.toISOString() ?? null, testCode: testCode(a), testLink: testLink(a, botUsername),
        urls: a.provider === 'PAYME' ? [`${config.PUBLIC_URL}/pay/payme/${a.id}`] : ['prepare', 'complete'].map((step) => `${config.PUBLIC_URL}/pay/click/${a.id}/${step}`),
      })),
      invoices: m.invoices.map((i) => invoiceJson({ ...i, shop: m.shop })),
      refunds: m.refunds.map((r) => ({ orderId: r.orderId, code: r.order.code, amount: Number(r.amount), provider: r.payment.provider, docId: r.payment.docId, at: r.createdAt.toISOString() })),
    };
  });
  const guarded = { rateLimit: { max: 10, timeWindow: '1 minute' } };
  app.put('/api/trade/money/account', { config: guarded, schema: { body: c.accountBody, response: { 200: c.ok } } }, async ({ access, body }) => {
    if (!config.PUBLIC_URL) throw notFound();
    await saveAccount(db, access.user.id, config.ENCRYPTION_KEY, body);
    return done;
  });
  app.post('/api/trade/money/switch', { schema: { body: c.accountSwitch, response: { 200: c.ok } } }, async ({ access, body }) => {
    await switchAccount(db, access.user.id, body.provider, body.enabled);
    return done;
  });
  app.post('/api/trade/orders/:id/refunded', { schema: id }, async ({ access, params }) => {
    await markRefunded(db, access.user.id, params.id);
    return done;
  });
  app.post('/api/invoices/:id/pdf', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: id }, async ({ access, params }) => {
    const invoice = await getInvoice(db, access, params.id);
    return toChat(access, await invoicePdf(db, texts, access.user.language ?? 'uz', invoice), `hisob-${invoice.number}.pdf`);
  });

  app.get('/api/admin/finance', { schema: { response: { 200: c.financeOverview } } }, async ({ access }) => {
    const o = await financeOverview(db, access);
    return {
      ...o, debt: Number(o.debt), late: Number(o.late), current: Number(o.current), turnover: Number(o.turnover), online: Number(o.online),
      refunds: o.refunds.map((r) => ({ orderId: r.orderId, code: r.order.code, shop: r.order.shop.name, amount: Number(r.amount), provider: r.payment.provider, at: r.createdAt.toISOString() })),
      reconciliations: o.reconciliations.map((r) => ({
        id: r.id, day: r.day.toISOString().slice(0, 10), shop: r.account.shop.name, status: r.status, ours: Number(r.ours), theirs: r.theirs === null ? null : Number(r.theirs),
        diffs: r.status === 'DIFF' ? (r.details as { code: string; ours: string | null; theirs: string | null }[]).map((d) => ({ code: d.code, ours: d.ours === null ? null : Number(d.ours), theirs: d.theirs === null ? null : Number(d.theirs) })) : [],
      })),
    };
  });
  app.get('/api/admin/invoices', { schema: { querystring: c.invoiceQuery, response: { 200: c.invoicePage } } }, async ({ access, query }) => {
    const { items, total } = await listInvoices(db, access, query.filter, query.q, query.page, c.PAGE_SIZE);
    return { items: items.map(invoiceJson), total };
  });
  app.post('/api/admin/invoices/:id/paid', { schema: { ...id, body: c.invoicePaidBody } }, async ({ access, params, body }) => {
    await setInvoicePaid(db, access, params.id, body.paid, body.note);
    return done;
  });
  app.post('/api/admin/finance/excel', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { response: { 200: c.ok } } }, async ({ access }) =>
    toChat(access, await financeExcel(db, access, texts, access.user.language ?? 'uz'), 'moliya.xlsx'));
  app.post('/api/admin/shops/:id/commission', { schema: { ...id, body: c.commissionBody } }, async ({ access, params, body }) => {
    if (!access.isStaff) throw new AppError('err.notFound', {}, 404);
    await setShopCommission(db, access, config.ENCRYPTION_KEY, params.id, body.bps, body.code);
    return done;
  });
}
