// Do'kon egasi botda: login → (birinchi marta parolni almashtirish, oferta) → oddiy menyu.
// Menyu doim bir xil: Kitoblarim, Yangi kitob, Ombor, Do'konim, Hisob, Chiqish.
// Parol yozilgan xabarlar chatdan darhol o'chiriladi.
import {
  acceptStoreOffer, activeForm, addStoreBook, AppError, archiveOffer, authorNames, changeStorePassword, dropForm, formatDate, formatSom,
  getForm, getSettings, isOfferFilter, listShopOffers, myShop, myStore, notFound, type OfferFilter, parsePrice, parseQuantity, patchOffer, renameStoreBook,
  searchTokens, setForm, setSection, shopOffer, stepStock, storeInventory, storeLogin, storeLogout, storeNeedsConsent, STORE_LOGIN_FORM,
} from '@kb/core';
import { type Ctx, html, t } from './context.ts';
import { receiveImage } from './files.ts';
import { customerHome } from './public.ts';
import { sellerHome } from './seller.ts';
import { btn, cut, pager, render, renderPhoto, type Row } from './ui.ts';

export const STORE_PW_FORM = 'store_pw';
export const STORE_ADD_FORM = 'store_add';
export const STORE_EDIT_FORM = 'store_edit';
export const STORE_FIND_FORM = 'store_find';
export const STORE_FORMS = new Set([STORE_LOGIN_FORM, STORE_PW_FORM, STORE_ADD_FORM, STORE_EDIT_FORM, STORE_FIND_FORM]);

const PAGE = 8;
const me = (ctx: Ctx) => ctx.access.user.id;
const warn = (ctx: Ctx, error: unknown) => {
  if (!(error instanceof AppError)) throw error;
  return `⚠️ ${html(ctx, error.key, error.params)}\n\n`;
};
const menuRow = (ctx: Ctx): Row => [btn(t(ctx, 'm.menu'), 'm:home')];

// ---------- Kirish ----------

export async function askUsername(ctx: Ctx, problem = '') {
  await setForm(ctx.deps.db, me(ctx), STORE_LOGIN_FORM, 'username', {});
  const apply = (await getSettings(ctx.deps.db)).sellerApply;
  await render(ctx, `${problem}${html(ctx, 'm.loginUser')}`, [apply ? [btn(t(ctx, 'm.apply'), 'm:apply')] : [], [btn(t(ctx, 'btn.cancel'), 'home')]]);
}

async function askPassword(ctx: Ctx, username: string, problem = '') {
  await setForm(ctx.deps.db, me(ctx), STORE_LOGIN_FORM, 'password', { username });
  await render(ctx, `${problem}${html(ctx, 'm.loginPass', { username })}`, [[btn(t(ctx, 'm.otherUser'), 'm:login'), btn(t(ctx, 'btn.cancel'), 'home')]]);
}

async function loginStep(ctx: Ctx, step: string, data: { username?: string }, text: string) {
  const { db } = ctx.deps;
  if (step === 'username') return askPassword(ctx, text.trim().replace(/^@/, '').toLowerCase().slice(0, 40));
  const outcome = await storeLogin(db, me(ctx), data.username ?? '', text);
  if (outcome.result === 'wrong') return askPassword(ctx, data.username ?? '', `⚠️ ${html(ctx, 'm.loginWrong', { left: outcome.left })}\n\n`);
  await dropForm(db, me(ctx), STORE_LOGIN_FORM);
  if (outcome.result !== 'ok') {
    const key = outcome.result === 'locked' ? 'err.loginLocked' : outcome.result === 'suspended' ? 'm.loginSuspended' : outcome.result === 'bound' ? 'm.loginBound' : 'm.loginBusy';
    await render(ctx, `⛔ ${html(ctx, key, outcome.result === 'locked' ? { minutes: outcome.minutes } : {})}`, [[btn(t(ctx, 'btn.home'), 'home')]]);
    return;
  }
  ctx.access.user.lastSection = 'seller';
  ctx.toast = { text: t(ctx, 'm.welcomeToast', { name: outcome.name }), alert: false };
  await storeHome(ctx);
}

// ---------- Bosh menyu ----------

/** Login bilan kirgan egasi uchun yangi oddiy menyu. Jamoa a'zolari va eski do'konlar avvalgi menyuni ko'radi. */
export async function storeHome(ctx: Ctx) {
  const { db } = ctx.deps;
  const mine = await myShop(db, me(ctx));
  if (!mine) return askUsername(ctx);
  if (mine.role !== 'OWNER' || mine.shop.status === 'PENDING' || mine.shop.status === 'REJECTED') return sellerHome(ctx);
  const store = await myStore(db, me(ctx));
  // Ariza yoki kalit orqali ochilgan do'konlar (login hisobisiz) avvalgi to'liq menyuda qoladi: ISBN, ishlatilgan kitob, PRO.
  if (!store?.account) return sellerHome(ctx);
  if (store.account.mustChange) return askNewPassword(ctx, true);
  const offer = await storeNeedsConsent(db, me(ctx), mine.shop.id);
  if (offer) {
    await render(ctx, html(ctx, 'm.offer', { name: mine.shop.name }), [
      [btn(t(ctx, 'apply.offer'), `offer:${offer.version}`)], [btn(t(ctx, 'key.accept'), `m:ok:${offer.version}`)], [btn(t(ctx, 'm.logout'), 'm:out')],
    ]);
    return;
  }
  const inv = await storeInventory(db, me(ctx));
  const head = html(ctx, 'm.home', { name: mine.shop.name, books: inv.listings, copies: inv.copies });
  const status = mine.shop.status === 'SUSPENDED' ? `\n\n${html(ctx, 'm.suspended')}` : inv.empty ? `\n\n${html(ctx, 'm.homeEmpty', { count: inv.empty })}` : '';
  await render(ctx, head + status, [
    [btn(t(ctx, 'm.books'), 'm:bk:all:0'), btn(t(ctx, 'm.add'), 'm:add')],
    [btn(t(ctx, 'm.inventory'), 'm:inv'), btn(t(ctx, 'm.store'), 'm:shop')],
    [btn(t(ctx, 'm.account'), 'm:acc')],
    mine.shop.plan === 'PRO' ? [btn(t(ctx, 'm.pro'), 'm:pro')] : [],
    [btn(t(ctx, 'm.toCatalog'), 'sec:buyer'), store?.account ? btn(t(ctx, 'm.logout'), 'm:out') : null],
  ]);
}

// ---------- Kitoblarim ----------

const FILTERS: OfferFilter[] = ['all', 'empty', 'hidden'];
const stateMark = (o: { quantity: number; status: string }) => (o.status === 'HIDDEN' ? '🚫' : o.quantity ? '✅' : '⚠️');

async function myBooks(ctx: Ctx, filter: OfferFilter, page: number, query = '') {
  const tokens = searchTokens(query);
  const { items, total } = await listShopOffers(ctx.deps.db, me(ctx), filter, tokens, page, PAGE);
  const title = query ? html(ctx, 'm.found', { query: cut(query, 40), count: total }) : html(ctx, `m.list.${filter}` as 'm.list.all', { count: total });
  const lines = items.map((o, i) => html(ctx, 'm.bookLine', {
    n: page * PAGE + i + 1, mark: stateMark(o), title: cut(o.book.title, 70), price: formatSom(o.salePrice ?? o.price), count: o.quantity,
  }));
  const empty = query ? html(ctx, 'm.notFound') : filter === 'all' ? html(ctx, 'm.noBooks') : html(ctx, 'm.noneHere');
  const prefix = query ? `m:fp:${encodeURIComponent(query).slice(0, 40)}` : `m:bk:${filter}`;
  await render(ctx, `${title}\n\n${lines.length ? lines.join('\n\n') : empty}`, [
    ...items.map((o, i) => [btn(`${page * PAGE + i + 1}. ${cut(o.book.title, 34)}`, `m:b:${o.id}`)]),
    pager(prefix, page, PAGE, total),
    query ? [] : FILTERS.map((f) => btn(`${f === filter ? '• ' : ''}${t(ctx, `m.filter.${f}` as 'm.filter.all')}`, `m:bk:${f}:0`)),
    [btn(t(ctx, 'm.find'), 'm:find'), btn(t(ctx, 'm.add'), 'm:add')],
    menuRow(ctx),
  ]);
}

async function bookPage(ctx: Ctx, offerId: string, problem = '') {
  const offer = await shopOffer(ctx.deps.db, me(ctx), offerId);
  const author = authorNames(offer.book);
  const state = offer.status === 'HIDDEN' ? 'm.state.hidden' : offer.quantity ? 'm.state.on' : 'm.state.empty';
  const text = problem + html(ctx, 'm.book', {
    title: offer.book.title, author: author || '—', price: formatSom(offer.salePrice ?? offer.price), count: offer.quantity, state: t(ctx, state),
  });
  const rows: Row[] = [
    [btn(t(ctx, 'm.edit.price'), `m:e:price:${offer.id}`), btn(t(ctx, 'm.edit.qty'), `m:e:qty:${offer.id}`)],
    [btn('➖ 1', `m:st:${offer.id}:-`), btn('➕ 1', `m:st:${offer.id}:+`)],
    [btn(t(ctx, 'm.edit.title'), `m:e:title:${offer.id}`), btn(t(ctx, 'm.edit.author'), `m:e:author:${offer.id}`)],
    [btn(t(ctx, 'm.edit.cover'), `m:e:cover:${offer.id}`)],
    [offer.status === 'HIDDEN' ? btn(t(ctx, 'm.show'), `m:vis:${offer.id}:1`) : btn(t(ctx, 'm.hide'), `m:vis:${offer.id}:0`), btn(t(ctx, 'm.delete'), `m:del:${offer.id}`)],
    [btn(t(ctx, 'm.books'), 'm:bk:all:0'), btn(t(ctx, 'm.menu'), 'm:home')],
  ];
  const image = offer.images[0]?.imageId ?? offer.book.coverImageId;
  if (image) await renderPhoto(ctx, image, text, rows, Boolean(ctx.callbackQuery?.message && 'photo' in ctx.callbackQuery.message));
  else await render(ctx, text, rows);
}

// ---------- Yangi kitob ----------

interface Draft {
  title?: string;
  price?: number;
  quantity?: number;
  author?: string | null;
  imageId?: string | null;
  /** Tasdiqlash ekranidan tahrirlashga kelganda, qiymatdan keyin shu ekranga qaytiladi. */
  back?: boolean;
}
const ADD_STEPS = { title: 'm.ask.title', price: 'm.ask.price', quantity: 'm.ask.qty', author: 'm.ask.author', image: 'm.ask.cover' } as const;
type AddStep = keyof typeof ADD_STEPS;

async function askAdd(ctx: Ctx, step: AddStep, data: Draft, problem = '') {
  await setForm(ctx.deps.db, me(ctx), STORE_ADD_FORM, step, data);
  const number = { title: 1, price: 2, quantity: 3, author: 4, image: 4 }[step];
  const skip = step === 'author' || step === 'image' ? [btn(t(ctx, 'm.skip'), `m:skip:${step}`)] : [];
  await render(ctx, `${problem}${html(ctx, 'm.addStep', { n: number })}\n${html(ctx, ADD_STEPS[step])}`, [skip, [btn(t(ctx, 'btn.cancel'), 'm:home')]]);
}

async function addExtras(ctx: Ctx, data: Draft) {
  await setForm(ctx.deps.db, me(ctx), STORE_ADD_FORM, 'extra', data);
  await render(ctx, html(ctx, 'm.extra', { title: data.title ?? '', author: data.author || '—', cover: t(ctx, data.imageId ? 'm.yes' : 'm.no') }), [
    [btn(t(ctx, 'm.addAuthor'), 'm:ax:author'), btn(t(ctx, 'm.addCover'), 'm:ax:image')],
    [btn(t(ctx, 'm.next'), 'm:ax:done')],
    [btn(t(ctx, 'btn.cancel'), 'm:home')],
  ]);
}

async function addConfirm(ctx: Ctx, data: Draft, problem = '') {
  await setForm(ctx.deps.db, me(ctx), STORE_ADD_FORM, 'confirm', { ...data, back: true });
  await render(ctx, problem + html(ctx, 'm.confirm', {
    title: data.title ?? '', price: formatSom(data.price ?? 0), count: data.quantity ?? 0, author: data.author || '—', cover: t(ctx, data.imageId ? 'm.yes' : 'm.no'),
  }), [
    [btn(t(ctx, 'm.save'), 'm:save')],
    [btn(t(ctx, 'm.fix.title'), 'm:af:title'), btn(t(ctx, 'm.fix.price'), 'm:af:price'), btn(t(ctx, 'm.fix.qty'), 'm:af:quantity')],
    [btn(t(ctx, 'm.fix.author'), 'm:af:author'), btn(t(ctx, 'm.fix.cover'), 'm:af:image')],
    [btn(t(ctx, 'btn.cancel'), 'm:home')],
  ]);
}

/** Bir qiymat olingandan keyin: tasdiqdan kelgan bo'lsa tasdiqqa, aks holda keyingi qadamga. */
const afterAdd = (ctx: Ctx, step: AddStep, data: Draft) =>
  data.back ? addConfirm(ctx, data) : step === 'title' ? askAdd(ctx, 'price', data) : step === 'price' ? askAdd(ctx, 'quantity', data) : step === 'quantity' ? addExtras(ctx, data) : addExtras(ctx, data);

async function addInputStep(ctx: Ctx, step: string, data: Draft) {
  const text = ctx.message?.text?.trim() ?? '';
  if (step === 'image') {
    try {
      return afterAdd(ctx, 'image', { ...data, imageId: await receiveImage(ctx) });
    } catch (error) {
      return askAdd(ctx, 'image', data, warn(ctx, error));
    }
  }
  if (!(step in ADD_STEPS) || step === 'extra' || step === 'confirm') return step === 'confirm' ? addConfirm(ctx, data) : addExtras(ctx, data);
  const current = step as AddStep;
  try {
    if (!text) throw new AppError(current === 'price' ? 'err.price' : current === 'quantity' ? 'err.quantity' : 'err.bookTitle');
    if (current === 'title') return afterAdd(ctx, current, { ...data, title: text.replace(/\s+/g, ' ').slice(0, 200) });
    if (current === 'price') return afterAdd(ctx, current, { ...data, price: parsePrice(text) });
    if (current === 'quantity') return afterAdd(ctx, current, { ...data, quantity: parseQuantity(text) });
    return afterAdd(ctx, current, { ...data, author: text.slice(0, 300) });
  } catch (error) {
    return askAdd(ctx, current, data, warn(ctx, error));
  }
}

/** Saqlash bir marta ishlaydi: ikki marta bosilsa yoki Telegram qayta yuborsa, ikkinchi kitob ochilmaydi. */
async function saveBook(ctx: Ctx) {
  const { db } = ctx.deps;
  const claimed = await db.formDraft.updateMany({ where: { userId: me(ctx), form: STORE_ADD_FORM, step: 'confirm' }, data: { step: 'saving' } });
  if (!claimed.count) return storeHome(ctx);
  const data = (await getForm<Draft>(db, me(ctx), STORE_ADD_FORM))!.data;
  try {
    const { offerId } = await addStoreBook(db, me(ctx), { title: data.title ?? '', price: data.price ?? 0, quantity: data.quantity ?? 0, author: data.author ?? null, imageId: data.imageId ?? null });
    await dropForm(db, me(ctx), STORE_ADD_FORM);
    await bookPage(ctx, offerId, `${html(ctx, 'm.saved')}\n\n`);
  } catch (error) {
    await addConfirm(ctx, data, warn(ctx, error));
  }
}

// ---------- Bitta qiymatni o'zgartirish ----------

const EDIT_ASK = { price: 'm.ask.newPrice', qty: 'm.ask.newQty', title: 'm.ask.newTitle', author: 'm.ask.newAuthor', cover: 'm.ask.newCover' } as const;
type EditField = keyof typeof EDIT_ASK;

async function askEdit(ctx: Ctx, field: EditField, offerId: string, problem = '') {
  const offer = await shopOffer(ctx.deps.db, me(ctx), offerId);
  await setForm(ctx.deps.db, me(ctx), STORE_EDIT_FORM, field, { offerId });
  const current = { price: formatSom(offer.salePrice ?? offer.price), qty: String(offer.quantity), title: offer.book.title, author: authorNames(offer.book) || '—', cover: '' }[field];
  await render(ctx, `${problem}${html(ctx, EDIT_ASK[field], { title: cut(offer.book.title, 80), current })}`, [
    field === 'author' ? [btn(t(ctx, 'm.noAuthor'), `m:na:${offerId}`)] : [],
    [btn(t(ctx, 'btn.cancel'), `m:b:${offerId}`)],
  ]);
}

async function editInput(ctx: Ctx, field: string, offerId: string) {
  const { db } = ctx.deps;
  const text = ctx.message?.text?.trim() ?? '';
  if (!(field in EDIT_ASK)) return storeHome(ctx);
  try {
    if (field === 'price') await patchOffer(db, me(ctx), offerId, { price: parsePrice(text), salePrice: null });
    else if (field === 'qty') await patchOffer(db, me(ctx), offerId, { quantity: parseQuantity(text) });
    else if (field === 'title') await renameStoreBook(db, me(ctx), offerId, { title: text });
    else if (field === 'author') await renameStoreBook(db, me(ctx), offerId, { author: text });
    else await patchOffer(db, me(ctx), offerId, { imageIds: [await receiveImage(ctx)] });
  } catch (error) {
    return askEdit(ctx, field as EditField, offerId, warn(ctx, error));
  }
  await dropForm(db, me(ctx), STORE_EDIT_FORM);
  await bookPage(ctx, offerId, `${html(ctx, 'm.updated')}\n\n`);
}

// ---------- Ombor, do'kon, hisob ----------

async function inventory(ctx: Ctx) {
  const inv = await storeInventory(ctx.deps.db, me(ctx));
  await render(ctx, html(ctx, 'm.inv', { listings: inv.listings, available: inv.available, empty: inv.empty, hidden: inv.hidden, copies: inv.copies }), [
    [btn(t(ctx, 'm.filter.empty'), 'm:bk:empty:0'), btn(t(ctx, 'm.filter.hidden'), 'm:bk:hidden:0')],
    [btn(t(ctx, 'm.sale'), 'o:qs'), btn(t(ctx, 'm.report'), 's:rep:today')],
    menuRow(ctx),
  ]);
}

async function storeInfo(ctx: Ctx) {
  const store = await myStore(ctx.deps.db, me(ctx));
  if (!store) throw notFound();
  await render(ctx, html(ctx, 'm.storeInfo', {
    name: store.name, number: store.number, owner: store.account?.ownerName ?? '—', username: store.account?.username ?? '—',
    status: t(ctx, store.status === 'APPROVED' ? 'm.active' : 'm.stopped'), plan: t(ctx, `plan.${store.plan}`),
    phone: store.phone || '—', address: store.address || '—', date: formatDate(store.createdAt),
  }), [[btn(t(ctx, 'm.asCustomer'), `b:sb:${store.id}`)], menuRow(ctx)]);
}

async function account(ctx: Ctx) {
  const store = await myStore(ctx.deps.db, me(ctx));
  if (!store) throw notFound();
  await render(ctx, html(ctx, 'm.accountInfo', {
    username: store.account?.username ?? '—', last: store.account?.lastLoginAt ? formatDate(store.account.lastLoginAt) : '—',
    changed: store.account?.passwordChangedAt ? formatDate(store.account.passwordChangedAt) : '—',
  }), [store.account ? [btn(t(ctx, 'm.changePw'), 'm:pw')] : [], store.account ? [btn(t(ctx, 'm.logout'), 'm:out')] : [], menuRow(ctx)]);
}

/** Birinchi kirishda (forced) eski parol so'ralmaydi: hozirgina kiritilgan. Keyin: eski → yangi → takror. */
async function askNewPassword(ctx: Ctx, forced: boolean, problem = '') {
  await setForm(ctx.deps.db, me(ctx), STORE_PW_FORM, forced ? 'new' : 'current', { forced });
  await render(ctx, `${problem}${html(ctx, forced ? 'm.pwForced' : 'm.pwCurrent')}`, forced ? [[btn(t(ctx, 'm.logout'), 'm:out')]] : [[btn(t(ctx, 'btn.cancel'), 'm:acc')]]);
}

async function passwordInput(ctx: Ctx, step: string, data: { forced?: boolean; current?: string; next?: string }) {
  const { db } = ctx.deps;
  const text = ctx.message?.text?.trim() ?? '';
  const cancel: Row = data.forced ? [btn(t(ctx, 'm.logout'), 'm:out')] : [btn(t(ctx, 'btn.cancel'), 'm:acc')];
  if (step === 'current') {
    await setForm(db, me(ctx), STORE_PW_FORM, 'new', { ...data, current: text });
    return render(ctx, html(ctx, 'm.pwNew'), [cancel]);
  }
  if (step === 'new') {
    if (text.length < 8 || text.length > 100) return render(ctx, `⚠️ ${html(ctx, 'err.passwordLength', { min: 8 })}\n\n${html(ctx, 'm.pwNew')}`, [cancel]);
    await setForm(db, me(ctx), STORE_PW_FORM, 'repeat', { ...data, next: text });
    return render(ctx, html(ctx, 'm.pwRepeat'), [cancel]);
  }
  if (text !== data.next) {
    await setForm(db, me(ctx), STORE_PW_FORM, 'new', { ...data, next: undefined });
    return render(ctx, `⚠️ ${html(ctx, 'm.pwMismatch')}\n\n${html(ctx, 'm.pwNew')}`, [cancel]);
  }
  try {
    await changeStorePassword(db, me(ctx), text, data.forced ? undefined : data.current);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (data.forced) return askNewPassword(ctx, true, warn(ctx, error));
    return askNewPassword(ctx, false, warn(ctx, error));
  }
  await dropForm(db, me(ctx), STORE_PW_FORM);
  await render(ctx, html(ctx, 'm.pwDone'), [[btn(t(ctx, 'm.menu'), 'm:home')]]);
}

/** Do'kon egasi menyuda turib kitob nomini yozsa: o'z kitoblaridan qidiriladi. */
export const searchMyBooks = (ctx: Ctx, text: string) => myBooks(ctx, 'all', 0, text.slice(0, 100));

// ---------- Tugmalar va matn ----------

/** Vaqtinchalik parol almashtirilmaguncha faqat shu tugmalar ishlaydi. */
const BEFORE_PASSWORD = new Set(['login', 'apply', 'home', 'ok', 'out', 'outok']);

export async function storeCallback(ctx: Ctx, action: string, a: string, b: string) {
  const { db } = ctx.deps;
  if (!BEFORE_PASSWORD.has(action) && (await myStore(db, me(ctx)))?.account?.mustChange) return storeHome(ctx);
  switch (action) {
    case 'login': return askUsername(ctx);
    case 'apply':
      await dropForm(db, me(ctx), STORE_LOGIN_FORM);
      await setSection(db, me(ctx), 'seller');
      ctx.access.user.lastSection = 'seller';
      return sellerHome(ctx);
    case 'home': return storeHome(ctx);
    case 'ok': await acceptStoreOffer(db, me(ctx), Number(a)); return storeHome(ctx);
    case 'bk': return myBooks(ctx, isOfferFilter(a) && FILTERS.includes(a) ? a : 'all', Math.max(0, Number(b) || 0));
    case 'fp': return myBooks(ctx, 'all', Math.max(0, Number(b) || 0), decodeURIComponent(a));
    case 'find':
      await setForm(db, me(ctx), STORE_FIND_FORM, 'q', {});
      return render(ctx, html(ctx, 'm.ask.find'), [[btn(t(ctx, 'btn.cancel'), 'm:bk:all:0')]]);
    case 'b': return bookPage(ctx, a);
    case 'st':
      await stepStock(db, me(ctx), a, b === '+' ? 1 : -1);
      return bookPage(ctx, a);
    case 'e': return askEdit(ctx, a as EditField, b);
    case 'na':
      await renameStoreBook(db, me(ctx), a, { author: null });
      await dropForm(db, me(ctx), STORE_EDIT_FORM);
      return bookPage(ctx, a, `${html(ctx, 'm.updated')}\n\n`);
    case 'vis':
      await patchOffer(db, me(ctx), a, { status: b === '1' ? 'ACTIVE' : 'HIDDEN' });
      ctx.toast = { text: t(ctx, b === '1' ? 'm.shown' : 'm.hidden'), alert: false };
      return bookPage(ctx, a);
    case 'del': {
      const offer = await shopOffer(db, me(ctx), a);
      return render(ctx, html(ctx, 'm.delAsk', { title: offer.book.title }), [[btn(t(ctx, 'm.delYes'), `m:delok:${a}`)], [btn(t(ctx, 'btn.cancel'), `m:b:${a}`)]]);
    }
    case 'delok':
      await archiveOffer(db, me(ctx), a);
      ctx.toast = { text: t(ctx, 'm.deleted'), alert: false };
      return myBooks(ctx, 'all', 0);
    case 'add': return askAdd(ctx, 'title', {});
    case 'skip': {
      const form = await getForm<Draft>(db, me(ctx), STORE_ADD_FORM);
      return form ? afterAdd(ctx, 'author', form.data) : storeHome(ctx);
    }
    case 'ax': {
      const form = await getForm<Draft>(db, me(ctx), STORE_ADD_FORM);
      if (!form) return storeHome(ctx);
      if (a === 'author' || a === 'image') return askAdd(ctx, a, form.data);
      return addConfirm(ctx, form.data);
    }
    case 'af': {
      const form = await getForm<Draft>(db, me(ctx), STORE_ADD_FORM);
      if (!form || !(a in ADD_STEPS)) return storeHome(ctx);
      return askAdd(ctx, a as AddStep, { ...form.data, back: true });
    }
    case 'save': return saveBook(ctx);
    case 'inv': return inventory(ctx);
    case 'shop': return storeInfo(ctx);
    case 'acc': return account(ctx);
    case 'pw': return askNewPassword(ctx, false);
    case 'pro': return sellerHome(ctx);
    case 'out':
      return render(ctx, html(ctx, 'm.outAsk'), [[btn(t(ctx, 'm.outYes'), 'm:outok')], [btn(t(ctx, 'btn.cancel'), 'm:home')]]);
    case 'outok':
      await dropForm(db, me(ctx), STORE_PW_FORM);
      await storeLogout(db, me(ctx));
      ctx.access.user.lastSection = 'buyer';
      ctx.toast = { text: t(ctx, 'm.bye'), alert: false };
      return customerHome(ctx);
    default: throw new AppError('err.expiredButton');
  }
}

/** Do'kon formalaridagi matn yoki rasm. Forma bo'lmasa, false. */
export async function storeInput(ctx: Ctx): Promise<boolean> {
  const { db } = ctx.deps;
  const form = await activeForm(db, me(ctx));
  if (!form || !STORE_FORMS.has(form.form)) return false;
  const data = form.data as Record<string, unknown>;
  if (form.form === STORE_LOGIN_FORM || form.form === STORE_PW_FORM) {
    // Login va parol chatda qolmaydi.
    if (form.form === STORE_PW_FORM || form.step === 'password') await ctx.deleteMessage().catch(() => {});
    const text = ctx.message?.text ?? '';
    if (!text.trim()) {
      if (form.form === STORE_LOGIN_FORM) await askUsername(ctx);
      return true;
    }
    if (form.form === STORE_LOGIN_FORM) await loginStep(ctx, form.step, data as { username?: string }, text);
    else await passwordInput(ctx, form.step, data);
    return true;
  }
  if (form.form === STORE_ADD_FORM) await addInputStep(ctx, form.step, data as Draft);
  else if (form.form === STORE_EDIT_FORM) await editInput(ctx, form.step, String(data['offerId']));
  else {
    await dropForm(db, me(ctx), STORE_FIND_FORM);
    await myBooks(ctx, 'all', 0, (ctx.message?.text ?? '').slice(0, 100));
  }
  return true;
}
