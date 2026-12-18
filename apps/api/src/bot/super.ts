// Superadmin boshqaruvi botda: umumiy ko'rinish, do'kon ochish, do'konlar, katalog, voqealar, sozlamalar.
// Do'kon ochishda yozilgan parol forma ichida faqat shifrlangan holda turadi va ko'rsatilgandan keyin o'chiriladi.
import {
  AppError, createStore, dashboard as workQueue, decrypt, dropForm, editStore, encrypt, formatDate, formatSom, generatePassword, getForm, giveStoreLogin, globalCatalog,
  listStores, moderateOffer, notFound, platformDashboard, resetStorePassword, resumeShop, setForm, STORE_SORTS, STORE_STATUSES, storeActivity,
  storeDetail, type StoreSort, type StoreStatusFilter, suspendShop, systemEvents, activeForm, parseUsername, checkPassword,
} from '@kb/core';
import type { TextKey } from '@kb/i18n';
import { adminHome } from './admin.ts';
import { type Ctx, html, t } from './context.ts';
import { btn, cut, pager, render, type Row } from './ui.ts';

export const SUPER_NEW_FORM = 'super_new';
export const SUPER_EDIT_FORM = 'super_edit';
export const SUPER_FIND_FORM = 'super_find';
export const SUPER_LOGIN_FORM = 'super_login';
const SUPER_FORMS = new Set([SUPER_NEW_FORM, SUPER_EDIT_FORM, SUPER_FIND_FORM, SUPER_LOGIN_FORM]);

const PAGE = 6;
const me = (ctx: Ctx) => ctx.access.user.id;
const home = (ctx: Ctx): Row => [btn(t(ctx, 'z.menu'), 'z:home')];
const warn = (ctx: Ctx, error: unknown) => {
  if (!(error instanceof AppError)) throw error;
  return `⚠️ ${html(ctx, error.key, error.params)}\n\n`;
};
const statusText = (ctx: Ctx, status: string) => t(ctx, status === 'APPROVED' ? 'z.st.active' : status === 'SUSPENDED' ? 'z.st.suspended' : 'z.st.other');

export async function superHome(ctx: Ctx) {
  const d = await platformDashboard(ctx.deps.db, ctx.access);
  // Eski oqimlardan kelgan ishlar (ochiq ariza, tekshiriladigan kitob, shikoyat, texnik rejim) yo'qolmasin.
  const old = await workQueue(ctx.deps.db, ctx.access);
  const alerts = old.alerts.map((a) => html(ctx, a.key, a.params));
  if (old.pending) alerts.unshift(html(ctx, 'z.pendingLine', { count: old.pending }));
  const queue: Row = [
    Number(old.pending) > 0 && btn(t(ctx, 'admin.pending', { count: old.pending }), 'a:pending:0'),
    Number(old.pendingBooks) > 0 && btn(t(ctx, 'mod.books', { count: old.pendingBooks }), 'a:bks:0'),
    Number(old.complaints) > 0 && btn(t(ctx, 'mod.complaints', { count: old.complaints }), 'a:cpl:0'),
  ];
  const text = html(ctx, 'z.home', { shops: d.shops, active: d.active, suspended: d.suspended, books: d.listings, copies: d.stock });
  await render(ctx, alerts.length ? `${text}\n\n${alerts.join('\n')}` : text, [
    queue,
    [btn(t(ctx, 'z.dash'), 'z:dash'), btn(t(ctx, 'z.new'), 'z:new')],
    [btn(t(ctx, 'z.stores'), 'z:ls:all:new:0'), btn(t(ctx, 'z.manage'), 'z:find')],
    [btn(t(ctx, 'z.catalog'), 'z:cat:0'), btn(t(ctx, 'z.events'), 'z:ev')],
    [btn(t(ctx, 'z.settings'), 'z:set')],
    [btn(t(ctx, 'm.toCatalog'), 'sec:buyer'), btn(t(ctx, 'login.logout'), 'a:logout')],
  ]);
}

async function dashboard(ctx: Ctx) {
  const d = await platformDashboard(ctx.deps.db, ctx.access);
  const shops = d.recentShops.map((s) => `• ${cut(s.name, 40)} · ${formatDate(s.createdAt)}`).join('\n') || '—';
  const books = d.recentOffers.map((o) => `• ${cut(o.book.title, 40)} · ${cut(o.shop.name, 24)} · ${formatSom(o.price)} · ${o.quantity}`).join('\n') || '—';
  await render(ctx, html(ctx, 'z.dashText', { shops: d.shops, active: d.active, suspended: d.suspended, books: d.listings, copies: d.stock, unavailable: d.unavailable }, { recentShops: escape(shops), recentBooks: escape(books) }), [
    [btn(t(ctx, 'z.stores'), 'z:ls:all:new:0'), btn(t(ctx, 'z.catalog'), 'z:cat:0')], home(ctx),
  ]);
}
const escape = (text: string) => text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!);

// ---------- Yangi do'kon ----------

interface NewDraft { name?: string; ownerName?: string; username?: string; sealed?: string; phone?: string; address?: string; back?: boolean }
const NEW_STEPS = ['name', 'ownerName', 'username', 'password', 'phone', 'address'] as const;
type NewStep = (typeof NEW_STEPS)[number];

async function askNew(ctx: Ctx, step: NewStep, data: NewDraft, problem = '') {
  await setForm(ctx.deps.db, me(ctx), SUPER_NEW_FORM, step, data);
  const n = { name: 1, ownerName: 1, username: 2, password: 2, phone: 3, address: 3 }[step];
  const extra: Row = step === 'password' ? [btn(t(ctx, 'z.genPw'), 'z:gen')] : step === 'phone' || step === 'address' ? [btn(t(ctx, 'm.skip'), `z:nskip:${step}`)] : [];
  await render(ctx, `${problem}${html(ctx, 'z.newStep', { n })}\n${html(ctx, `z.ask.${step}` as TextKey)}`, [extra, [btn(t(ctx, 'btn.cancel'), 'z:home')]]);
}

const nextNew = (step: NewStep): NewStep | null => NEW_STEPS[NEW_STEPS.indexOf(step) + 1] ?? null;
const afterNew = (ctx: Ctx, step: NewStep, data: NewDraft) => {
  const next = nextNew(step);
  return data.back || !next ? newConfirm(ctx, data) : askNew(ctx, next, data);
};

async function newConfirm(ctx: Ctx, data: NewDraft, problem = '') {
  await setForm(ctx.deps.db, me(ctx), SUPER_NEW_FORM, 'confirm', { ...data, back: true });
  await render(ctx, problem + html(ctx, 'z.newConfirm', {
    name: data.name ?? '', owner: data.ownerName ?? '', username: data.username ?? '', phone: data.phone || '—', address: data.address || '—',
  }), [
    [btn(t(ctx, 'z.create'), 'z:create')],
    [btn(t(ctx, 'z.fix.name'), 'z:nf:name'), btn(t(ctx, 'z.fix.owner'), 'z:nf:ownerName')],
    [btn(t(ctx, 'z.fix.username'), 'z:nf:username'), btn(t(ctx, 'z.fix.password'), 'z:nf:password')],
    [btn(t(ctx, 'z.fix.phone'), 'z:nf:phone'), btn(t(ctx, 'z.fix.address'), 'z:nf:address')],
    [btn(t(ctx, 'btn.cancel'), 'z:home')],
  ]);
}

async function newInput(ctx: Ctx, step: string, data: NewDraft) {
  const { config } = ctx.deps;
  const text = (ctx.message?.text ?? '').trim();
  if (!(NEW_STEPS as readonly string[]).includes(step)) return newConfirm(ctx, data);
  const current = step as NewStep;
  try {
    if (current === 'password') {
      // Yozilgan parol chatda qolmaydi; formada faqat shifrlangan holda saqlanadi.
      await ctx.deleteMessage().catch(() => {});
      return afterNew(ctx, current, { ...data, sealed: encrypt(checkPassword(text), config.ENCRYPTION_KEY) });
    }
    if (current === 'username') return afterNew(ctx, current, { ...data, username: parseUsername(text) });
    if (text.length < 2 && (current === 'name' || current === 'ownerName')) throw new AppError(current === 'name' ? 'err.storeName' : 'err.ownerName');
    return afterNew(ctx, current, { ...data, [current]: text.replace(/\s+/g, ' ').slice(0, 200) });
  } catch (error) {
    return askNew(ctx, current, data, warn(ctx, error));
  }
}

/** Yaratish bir marta ishlaydi. Login va parol bitta xabarda ko'rsatiladi: nusxa olib egasiga berish uchun. */
async function create(ctx: Ctx) {
  const { db, config } = ctx.deps;
  const claimed = await db.formDraft.updateMany({ where: { userId: me(ctx), form: SUPER_NEW_FORM, step: 'confirm' }, data: { step: 'saving' } });
  if (!claimed.count) return superHome(ctx);
  const data = (await getForm<NewDraft>(db, me(ctx), SUPER_NEW_FORM))!.data;
  try {
    if (!data.sealed) throw new AppError('err.passwordLength', { min: 8 });
    const password = decrypt(data.sealed, config.ENCRYPTION_KEY);
    const made = await createStore(db, ctx.access, { name: data.name ?? '', ownerName: data.ownerName ?? '', username: data.username ?? '', password, phone: data.phone, address: data.address });
    await dropForm(db, me(ctx), SUPER_NEW_FORM);
    await render(ctx, html(ctx, 'z.created', { name: data.name ?? '', number: made.number, username: made.username, password, bot: ctx.me.username ?? '' }), [
      [btn(t(ctx, 'z.openStore'), `z:st:${made.shopId}`)], [btn(t(ctx, 'z.new'), 'z:new')], home(ctx),
    ]);
  } catch (error) {
    await newConfirm(ctx, data, warn(ctx, error));
  }
}

// ---------- Do'konlar ----------

async function stores(ctx: Ctx, status: StoreStatusFilter, sort: StoreSort, page: number, q = '') {
  const { items, total } = await listStores(ctx.deps.db, ctx.access, { status, sort, q }, page, PAGE);
  const lines = items.map((s, i) => html(ctx, 'z.storeLine', {
    n: page * PAGE + i + 1, name: cut(s.name, 50), number: s.number, status: statusText(ctx, s.status), owner: s.account?.ownerName ?? '—',
    books: s.books, copies: s.copies, date: formatDate(s.createdAt),
  }));
  const head = q ? html(ctx, 'z.storesFound', { q: cut(q, 40), count: total }) : html(ctx, 'z.storesTitle', { count: total });
  await render(ctx, `${head}\n\n${lines.join('\n\n') || html(ctx, 'z.noStores')}`, [
    ...items.map((s, i) => [btn(`${page * PAGE + i + 1}. ${cut(s.name, 34)}`, `z:st:${s.id}`)]),
    q ? [] : pager(`z:ls:${status}:${sort}`, page, PAGE, total),
    q ? [] : STORE_STATUSES.map((x) => btn(`${x === status ? '• ' : ''}${t(ctx, `z.f.${x}` as TextKey)}`, `z:ls:${x}:${sort}:0`)),
    q ? [] : STORE_SORTS.map((x) => btn(`${x === sort ? '• ' : ''}${t(ctx, `z.s.${x}` as TextKey)}`, `z:ls:${status}:${x}:0`)),
    [btn(t(ctx, 'z.search'), 'z:find'), btn(t(ctx, 'z.new'), 'z:new')],
    home(ctx),
  ]);
}

async function store(ctx: Ctx, id: string, problem = '') {
  const { shop, books, copies, empty } = await storeDetail(ctx.deps.db, ctx.access, id);
  const account = shop.account;
  const text = problem + html(ctx, 'z.store', {
    name: shop.name, number: shop.number, status: statusText(ctx, shop.status), plan: t(ctx, `plan.${shop.plan}`),
    owner: account?.ownerName ?? (shop.owner ? [shop.owner.firstName, shop.owner.lastName].filter(Boolean).join(' ') : '—'),
    username: account?.username ?? t(ctx, 'z.noLogin'), linked: t(ctx, shop.ownerId ? 'm.yes' : 'm.no'),
    books, copies, empty, phone: shop.phone || '—', address: shop.address || '—', date: formatDate(shop.createdAt),
  });
  await render(ctx, text, [
    [btn(t(ctx, 'z.edit'), `z:ed:${id}`), btn(t(ctx, 'z.books'), `z:sb:${id}:0`)],
    [account ? btn(t(ctx, 'z.reset'), `z:rp:${id}`) : btn(t(ctx, 'z.giveLogin'), `z:gl:${id}`)],
    [shop.status === 'SUSPENDED' ? btn(t(ctx, 'z.resume'), `z:on:${id}`) : shop.status === 'APPROVED' ? btn(t(ctx, 'z.suspend'), `z:off:${id}`) : null, btn(t(ctx, 'z.history'), `z:hi:${id}`)],
    [btn(t(ctx, 'z.stores'), 'z:ls:all:new:0'), btn(t(ctx, 'z.menu'), 'z:home')],
  ]);
}

const EDIT_FIELDS = ['name', 'ownerName', 'phone', 'address'] as const;
type EditField = (typeof EDIT_FIELDS)[number];

async function askStoreEdit(ctx: Ctx, id: string, field: EditField, problem = '') {
  await setForm(ctx.deps.db, me(ctx), SUPER_EDIT_FORM, field, { shopId: id });
  await render(ctx, `${problem}${html(ctx, `z.ask.${field}` as TextKey)}`, [
    field === 'phone' || field === 'address' ? [btn(t(ctx, 'z.clear'), `z:clr:${id}:${field}`)] : [],
    [btn(t(ctx, 'btn.cancel'), `z:st:${id}`)],
  ]);
}

async function storeBooks(ctx: Ctx, id: string, page: number) {
  const { items, total } = await globalCatalog(ctx.deps.db, ctx.access, '', page, PAGE, id);
  const lines = items.map((o) => `${o.status === 'HIDDEN' ? '🚫' : o.quantity ? '✅' : '⚠️'} <b>${escape(cut(o.book.title, 60))}</b>\n${formatSom(o.price)} so‘m · ${o.quantity}`);
  await render(ctx, `${html(ctx, 'z.storeBooks', { count: total })}\n\n${lines.join('\n\n') || '—'}`, [
    ...items.map((o, i) => [btn(`${page * PAGE + i + 1}. ${cut(o.book.title, 34)}`, `z:of:${o.id}`)]),
    pager(`z:sb:${id}`, page, PAGE, total),
    [btn(t(ctx, 'btn.back'), `z:st:${id}`), btn(t(ctx, 'z.menu'), 'z:home')],
  ]);
}

async function catalog(ctx: Ctx, page: number, q = '') {
  const { items, total } = await globalCatalog(ctx.deps.db, ctx.access, q, page, PAGE);
  const lines = items.map((o, i) => html(ctx, 'z.catLine', {
    n: page * PAGE + i + 1, mark: o.status === 'HIDDEN' ? '🚫' : o.quantity ? '✅' : '⚠️', title: cut(o.book.title, 60), shop: cut(o.shop.name, 30),
    price: formatSom(o.price), count: o.quantity, date: formatDate(o.updatedAt),
  }));
  const head = q ? html(ctx, 'z.catFound', { q: cut(q, 40), count: total }) : html(ctx, 'z.catTitle', { count: total });
  await render(ctx, `${head}\n\n${lines.join('\n\n') || '—'}`, [
    ...items.map((o, i) => [btn(`${page * PAGE + i + 1}. ${cut(o.book.title, 34)}`, `z:of:${o.id}`)]),
    q ? [] : pager('z:cat', page, PAGE, total),
    [btn(t(ctx, 'z.search'), 'z:cfind')],
    home(ctx),
  ]);
}

async function adminOffer(ctx: Ctx, id: string) {
  const offer = await ctx.deps.db.offer.findUnique({ where: { id }, include: { book: true, shop: true } });
  if (!offer || offer.archivedAt) throw notFound();
  await render(ctx, html(ctx, 'z.offer', {
    title: offer.book.title, shop: offer.shop.name, price: formatSom(offer.price), count: offer.quantity,
    state: t(ctx, offer.status === 'HIDDEN' ? 'm.state.hidden' : offer.quantity ? 'm.state.on' : 'm.state.empty'), date: formatDate(offer.updatedAt),
  }), [
    [offer.status === 'HIDDEN' ? btn(t(ctx, 'z.unhide'), `z:mod:${id}:0`) : btn(t(ctx, 'z.hideOffer'), `z:mod:${id}:1`)],
    [btn(t(ctx, 'z.openStore'), `z:st:${offer.shopId}`), btn(t(ctx, 'z.menu'), 'z:home')],
  ]);
}

const actionText = (ctx: Ctx, action: string) => {
  const key = `act.${action}` as TextKey;
  const text = t(ctx, key);
  return text === key ? action : text;
};

async function history(ctx: Ctx, id: string) {
  const rows = await storeActivity(ctx.deps.db, ctx.access, id);
  const lines = rows.map((r) => `• ${formatDate(r.createdAt)} — ${escape(actionText(ctx, r.action))}`).join('\n');
  await render(ctx, `${html(ctx, 'z.historyTitle')}\n\n${lines || '—'}`, [[btn(t(ctx, 'btn.back'), `z:st:${id}`), btn(t(ctx, 'z.menu'), 'z:home')]]);
}

async function events(ctx: Ctx) {
  const rows = await systemEvents(ctx.deps.db, ctx.access);
  const lines = rows.map((r) => `• ${formatDate(r.createdAt)} — ${escape(actionText(ctx, r.action))}`).join('\n');
  await render(ctx, `${html(ctx, 'z.eventsTitle')}\n\n${lines || html(ctx, 'z.noEvents')}`, [home(ctx)]);
}

async function showCredentials(ctx: Ctx, id: string, creds: { username: string; password: string }) {
  const { shop } = await storeDetail(ctx.deps.db, ctx.access, id);
  await render(ctx, html(ctx, 'z.creds', { name: shop.name, username: creds.username, password: creds.password, bot: ctx.me.username ?? '' }), [
    [btn(t(ctx, 'z.openStore'), `z:st:${id}`)], home(ctx),
  ]);
}

// ---------- Tugmalar va matn ----------

export async function superCallback(ctx: Ctx, action: string, a: string, b: string, c: string) {
  const { db } = ctx.deps;
  switch (action) {
    case 'home': return superHome(ctx);
    case 'dash': return dashboard(ctx);
    case 'new': return askNew(ctx, 'name', {});
    case 'gen': {
      const form = await getForm<NewDraft>(db, me(ctx), SUPER_NEW_FORM);
      if (!form) return superHome(ctx);
      return afterNew(ctx, 'password', { ...form.data, sealed: encrypt(generatePassword(), ctx.deps.config.ENCRYPTION_KEY) });
    }
    case 'nskip': {
      const form = await getForm<NewDraft>(db, me(ctx), SUPER_NEW_FORM);
      if (!form) return superHome(ctx);
      return afterNew(ctx, a === 'address' ? 'address' : 'phone', { ...form.data, [a === 'address' ? 'address' : 'phone']: '' });
    }
    case 'nf': {
      const form = await getForm<NewDraft>(db, me(ctx), SUPER_NEW_FORM);
      if (!form || !(NEW_STEPS as readonly string[]).includes(a)) return superHome(ctx);
      return askNew(ctx, a as NewStep, { ...form.data, back: true });
    }
    case 'create': return create(ctx);
    case 'ls': return stores(ctx, (STORE_STATUSES as readonly string[]).includes(a) ? (a as StoreStatusFilter) : 'all', (STORE_SORTS as readonly string[]).includes(b) ? (b as StoreSort) : 'new', Math.max(0, Number(c) || 0));
    case 'find':
      await setForm(db, me(ctx), SUPER_FIND_FORM, 'stores', {});
      return render(ctx, html(ctx, 'z.ask.find'), [[btn(t(ctx, 'btn.cancel'), 'z:home')]]);
    case 'cfind':
      await setForm(db, me(ctx), SUPER_FIND_FORM, 'catalog', {});
      return render(ctx, html(ctx, 'z.ask.catFind'), [[btn(t(ctx, 'btn.cancel'), 'z:cat:0')]]);
    case 'st': return store(ctx, a);
    case 'ed':
      return render(ctx, html(ctx, 'z.editWhat'), [
        [btn(t(ctx, 'z.fix.name'), `z:ef:${a}:name`), btn(t(ctx, 'z.fix.owner'), `z:ef:${a}:ownerName`)],
        [btn(t(ctx, 'z.fix.phone'), `z:ef:${a}:phone`), btn(t(ctx, 'z.fix.address'), `z:ef:${a}:address`)],
        [btn(t(ctx, 'btn.back'), `z:st:${a}`)],
      ]);
    case 'ef': return askStoreEdit(ctx, a, (EDIT_FIELDS as readonly string[]).includes(b) ? (b as EditField) : 'name');
    case 'clr':
      await editStore(db, ctx.access, a, { [b === 'phone' ? 'phone' : 'address']: '' });
      await dropForm(db, me(ctx), SUPER_EDIT_FORM);
      return store(ctx, a, `${html(ctx, 'm.updated')}\n\n`);
    case 'sb': return storeBooks(ctx, a, Math.max(0, Number(b) || 0));
    case 'rp': {
      const { shop } = await storeDetail(db, ctx.access, a);
      return render(ctx, html(ctx, 'z.resetAsk', { name: shop.name }), [[btn(t(ctx, 'z.resetYes'), `z:rpok:${a}`)], [btn(t(ctx, 'btn.cancel'), `z:st:${a}`)]]);
    }
    case 'rpok': return showCredentials(ctx, a, await resetStorePassword(db, ctx.access, a));
    case 'gl':
      await setForm(db, me(ctx), SUPER_LOGIN_FORM, 'username', { shopId: a });
      return render(ctx, html(ctx, 'z.ask.username'), [[btn(t(ctx, 'btn.cancel'), `z:st:${a}`)]]);
    case 'off': {
      const { shop } = await storeDetail(db, ctx.access, a);
      return render(ctx, html(ctx, 'z.suspendAsk', { name: shop.name }), [[btn(t(ctx, 'z.suspendYes'), `z:offok:${a}`)], [btn(t(ctx, 'btn.cancel'), `z:st:${a}`)]]);
    }
    case 'offok':
      await suspendShop(db, ctx.access, a, t(ctx, 'z.suspendNote'));
      return store(ctx, a, `${html(ctx, 'z.suspended')}\n\n`);
    case 'on':
      await resumeShop(db, ctx.access, a);
      return store(ctx, a, `${html(ctx, 'z.resumed')}\n\n`);
    case 'hi': return history(ctx, a);
    case 'cat': return catalog(ctx, Math.max(0, Number(a) || 0));
    case 'of': return adminOffer(ctx, a);
    case 'mod':
      await moderateOffer(db, ctx.access, a, b === '1');
      return adminOffer(ctx, a);
    case 'ev': return events(ctx);
    case 'set': return adminHome(ctx);
    default: throw new AppError('err.expiredButton');
  }
}

export async function superInput(ctx: Ctx): Promise<boolean> {
  const { db } = ctx.deps;
  const form = await activeForm(db, me(ctx));
  if (!form || !SUPER_FORMS.has(form.form)) return false;
  const data = form.data as Record<string, string>;
  const text = (ctx.message?.text ?? '').trim();
  if (form.form === SUPER_NEW_FORM) {
    await newInput(ctx, form.step, data as NewDraft);
    return true;
  }
  if (form.form === SUPER_FIND_FORM) {
    await dropForm(db, me(ctx), SUPER_FIND_FORM);
    if (form.step === 'catalog') await catalog(ctx, 0, text.slice(0, 100));
    else await stores(ctx, 'all', 'new', 0, text.slice(0, 100));
    return true;
  }
  const shopId = data['shopId'] ?? '';
  if (form.form === SUPER_LOGIN_FORM) {
    try {
      if (form.step === 'username') {
        await setForm(db, me(ctx), SUPER_LOGIN_FORM, 'ownerName', { shopId, username: parseUsername(text) });
        await render(ctx, html(ctx, 'z.ask.ownerName'), [[btn(t(ctx, 'btn.cancel'), `z:st:${shopId}`)]]);
        return true;
      }
      const creds = await giveStoreLogin(db, ctx.access, shopId, { username: data['username'] ?? '', ownerName: text });
      await dropForm(db, me(ctx), SUPER_LOGIN_FORM);
      await showCredentials(ctx, shopId, creds);
    } catch (error) {
      await render(ctx, `${warn(ctx, error)}${html(ctx, 'z.ask.username')}`, [[btn(t(ctx, 'btn.cancel'), `z:st:${shopId}`)]]);
      await setForm(db, me(ctx), SUPER_LOGIN_FORM, 'username', { shopId });
    }
    return true;
  }
  const field = form.step as EditField;
  try {
    await editStore(db, ctx.access, shopId, { [field]: text });
  } catch (error) {
    await askStoreEdit(ctx, shopId, field, warn(ctx, error));
    return true;
  }
  await dropForm(db, me(ctx), SUPER_EDIT_FORM);
  await store(ctx, shopId, `${html(ctx, 'm.updated')}\n\n`);
  return true;
}
