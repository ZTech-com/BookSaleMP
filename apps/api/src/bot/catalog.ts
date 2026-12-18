import { InlineKeyboard } from 'grammy';
import type { InlineQueryResult } from 'grammy/types';
import {
  authorNames, type BookCardRow, bookCard, type BookFilter, categoryName, complain, COMPLAINT_REASONS, countView, dropForm, opensToday, formatSom, getForm, getSettings,
  imageKey, isIsbn, listCategories, listFavorites, logSearch, normalizeBarcode, notFound, publicCollection, publicShop, regionKey, searchBooks, setFavorite, setForm, storefront, shopTrades, tradeIsOpen, AppError,
} from '@kb/core';
import type { ComplaintReason } from '@kb/db';
import { escapeHtml, type LangCode, type TextKey } from '@kb/i18n';
import { type Ctx, type Deps, html, t } from './context.ts';
import { incomingFile, receiveBarcode } from './files.ts';
import { collections } from './growth.ts';
import { appButton, btn, cut, grid, link, mapUrl, pager, render, renderPhoto, type Row } from './ui.ts';

const PAGE = 6;
const OFFERS = 5;
/** Oxirgi ochilgan ro'yxat: kartadan "Orqaga" shu joyga qaytaradi. */
const LIST = 'buyer_list';
const COMPLAINT = 'complaint';
interface ListState {
  kind: 'search' | 'category' | 'favorites' | 'shop' | 'collection';
  value: string;
  page: number;
}

export const bookLine = (ctx: Ctx, b: BookCardRow) =>
  cut([b.title, b.authors[0]].filter(Boolean).join(' · '), 44) + (b.price === null ? '' : ` · ${t(ctx, 'price.from', { price: formatSom(b.price) })}`);

export const askSearch = (ctx: Ctx) => render(ctx, html(ctx, 'find.ask'), [[btn(t(ctx, 'buyer.catalog'), 'b:cats')], [btn(t(ctx, 'btn.home'), 'home')]]);

export async function catalogMenu(ctx: Ctx) {
  const [categories, shown] = await Promise.all([listCategories(ctx.deps.db), storefront(ctx.deps.db, ctx.lang)]);
  await render(ctx, html(ctx, 'catalog.title'), [
    shown.collections.length ? [btn(t(ctx, 'collections.open'), 'b:cols')] : [],
    ...grid(categories.map((c) => btn(categoryName(c, ctx.lang), `b:cat:${c.id}`)), 2), [btn(t(ctx, 'catalog.used'), 'b:cat:used')],
    [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function showList(ctx: Ctx, state: ListState) {
  const { db } = ctx.deps;
  const { kind, value, page } = state;
  await setForm(db, ctx.access.user.id, LIST, kind, state, false);
  const filter: BookFilter = kind === 'search' ? { q: value } : kind === 'shop' ? { shopId: value } : kind === 'collection' ? { collection: value } : value === 'used' ? { condition: 'USED' } : { category: value };
  const result = kind === 'favorites' ? { ...(await listFavorites(db, ctx.access.user.id, page, PAGE)), similar: [] } : await searchBooks(db, filter, page, PAGE);
  const { items, total, similar } = result;
  if (kind === 'search' && page === 0) await logSearch(db, value, total);
  // Shtrix-kod bitta kitobni aniq ko'rsatadi: ro'yxatsiz, darhol kartasi ochiladi.
  if (kind === 'search' && total === 1 && normalizeBarcode(value)) return showBook(ctx, items[0]!.id);
  let title: string;
  if (kind === 'search') title = html(ctx, total ? 'find.title' : similar.length ? 'find.similar' : 'find.empty', { q: cut(value, 80), count: total });
  else if (kind === 'favorites') title = html(ctx, total ? 'fav.title' : 'fav.empty', { count: total });
  else {
    const category = kind === 'category' && value !== 'used' ? (await listCategories(db)).find((c) => c.id === value) : null;
    const name = kind === 'shop' ? (await publicShop(db, value)).name : kind === 'collection' ? (await publicCollection(db, value, ctx.lang)).title : category ? categoryName(category, ctx.lang) : t(ctx, 'catalog.used');
    title = html(ctx, total ? 'catalog.list' : 'catalog.empty', { name, count: total });
  }
  const ask = kind === 'search' && !total && tradeIsOpen(await getSettings(db));
  await render(ctx, title, [
    ...[...items, ...similar].map((b) => [btn(bookLine(ctx, b), `b:bk:${b.id}`)]),
    pager('b:l', page, PAGE, total),
    ask ? [btn(t(ctx, 'buyer.request'), 'o:ask')] : [],
    kind === 'shop' ? [btn(t(ctx, 'btn.back'), `b:shop:${value}`), btn(t(ctx, 'btn.home'), 'home')] : [btn(t(ctx, 'buyer.catalog'), 'b:cats'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

export const search = (ctx: Ctx, q: string) => showList(ctx, { kind: 'search', value: q.slice(0, 120), page: 0 });

/** Formadan tashqarida yozilgan matn yoki shtrix-kod rasmi: qidiruv. */
export async function buyerInput(ctx: Ctx): Promise<boolean> {
  const text = ctx.message?.text?.trim();
  if (text && !text.startsWith('/')) await search(ctx, text);
  else if (incomingFile(ctx)) await search(ctx, await receiveBarcode(ctx));
  else return false;
  return true;
}

export const bookFacts = (ctx: Ctx, book: Awaited<ReturnType<typeof bookCard>>['book']) => [
  [book.publisher?.name, book.year].filter(Boolean).join(', '),
  [t(ctx, `blang.${book.lang}`), t(ctx, `bscript.${book.script}`), book.cover && t(ctx, `bcover.${book.cover}`), book.pages && t(ctx, 'book.pages', { count: book.pages })]
    .filter(Boolean).join(' · '),
  book.barcode && `${isIsbn(book.barcode) ? 'ISBN' : t(ctx, 'book.barcode')}: ${book.barcode}`,
].filter(Boolean).map((line) => escapeHtml(String(line))).join('\n');

export const conditionText = (ctx: Ctx, offer: { grade: string | null }) => t(ctx, offer.grade ? (`grade.${offer.grade}` as TextKey) : 'cond.NEW');

export async function showBook(ctx: Ctx, id: string, page = 0, same = false) {
  const { book, offers, favorite } = await bookCard(ctx.deps.db, id, ctx.access.user.id);
  if (!same) await countView(ctx.deps.db, id);
  const shown = offers.slice(page * OFFERS, (page + 1) * OFFERS);
  const price = (o: (typeof offers)[number]) => formatSom(o.salePrice ?? o.price);
  const lines = shown.map((o, i) =>
    `${page * OFFERS + i + 1}. <b>${html(ctx, 'price.som', { price: price(o) })}</b>${o.salePrice === null ? '' : ` <s>${formatSom(o.price)}</s>`}`
    + ` · ${escapeHtml(cut(o.shop.name, 30))}, ${t(ctx, regionKey(o.shop.region))} · ${conditionText(ctx, o)}${o.stale ? ` · ${t(ctx, 'offer.stale')}` : ''}`);
  const caption = [
    `<b>${escapeHtml(cut(book.title, 120))}</b>\n${escapeHtml(cut(authorNames(book), 120))}`, bookFacts(ctx, book),
    book.description && escapeHtml(cut(book.description, 160)), offers.length ? html(ctx, 'book.offers', { count: offers.length }, { list: lines.join('\n') }) : html(ctx, 'book.noOffers'),
  ].filter(Boolean).join('\n\n');
  const share = `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${ctx.me.username}?start=book_${book.id}`)}&text=${encodeURIComponent(book.title)}`;
  const state = await getForm<ListState>(ctx.deps.db, ctx.access.user.id, LIST);
  await renderPhoto(ctx, book.coverImageId, caption, [
    ...grid(shown.map((o, i) => btn(`${page * OFFERS + i + 1}. ${price(o)} · ${cut(o.shop.name, 18)}`, `b:of:${o.id}`)), 2),
    pager(`b:bk:${book.id}`, page, OFFERS, offers.length),
    [btn(t(ctx, favorite ? 'fav.remove' : 'fav.add'), `b:fav:${book.id}:${favorite ? 0 : 1}`), link(t(ctx, 'book.share'), share)],
    [btn(t(ctx, 'complaint.button'), `b:cmp:${book.id}`)],
    [state ? btn(t(ctx, 'btn.back'), `b:l:${state.data.page}`) : btn(t(ctx, 'buyer.catalog'), 'b:cats'), btn(t(ctx, 'btn.home'), 'home')],
  ], same);
}

export const showCollection = (ctx: Ctx, id: string) => showList(ctx, { kind: 'collection', value: id, page: 0 });

async function showOffer(ctx: Ctx, id: string, photo: number) {
  const offer = await ctx.deps.db.offer.findUnique({
    where: { id, status: 'ACTIVE', archivedAt: null, quantity: { gt: 0 } }, include: { book: { include: { category: true } }, shop: true, images: { orderBy: { position: 'asc' } } },
  });
  if (!offer || offer.shop.status !== 'APPROVED' || offer.book.status !== 'ACTIVE' || !offer.book.category.enabled) throw new AppError('err.offerGone');
  const { shop, images } = offer;
  const caption = [
    `<b>${escapeHtml(cut(offer.book.title, 150))}</b>`,
    `<b>${html(ctx, 'price.som', { price: formatSom(offer.salePrice ?? offer.price) })}</b>${offer.salePrice === null ? '' : ` <s>${formatSom(offer.price)}</s>`}\n${conditionText(ctx, offer)}`,
    offer.note && escapeHtml(cut(offer.note, 300)),
    `🏪 ${escapeHtml(shop.name)}\n📍 ${t(ctx, regionKey(shop.region))}, ${escapeHtml(cut(shop.address, 150))}\n${opensToday(shop) ? t(ctx, 'shop.openToday') : t(ctx, 'shop.closedToday')}`,
    shop.plan === 'PRO' ? '' : html(ctx, 'offer.visit', { count: offer.quantity, phone: shop.phone }),
  ].filter(Boolean).join('\n\n');
  const index = Math.min(photo, Math.max(0, images.length - 1));
  // Savat va rasmiylashtirish ilovada: ilova bo'lmasa, tugma ham ko'rinmaydi.
  const pro = shopTrades(await getSettings(ctx.deps.db), shop);
  const trade = Boolean(ctx.deps.config.PUBLIC_URL) && shop.ownerId !== ctx.access.user.id && pro;
  const cart = appButton(ctx, 'buyer/cart');
  await renderPhoto(ctx, images[index]?.imageId ?? offer.book.coverImageId, caption, [
    pager(`b:of:${id}`, index, 1, images.length),
    trade ? [btn(t(ctx, 'cart.add'), `o:cart:${id}`), cart && { ...cart, text: t(ctx, 'buyer.cart') }] : [],
    shop.ownerId === ctx.access.user.id ? [] : [btn(t(ctx, 'question.button'), `o:qu:${id}`)],
    [link(t(ctx, 'shop.map'), mapUrl(shop)), btn(t(ctx, 'shop.books'), `b:sb:${shop.id}`)],
    [btn(t(ctx, 'btn.back'), `b:bk:${offer.bookId}`), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

const sendComplaint = async (ctx: Ctx, bookId: string, reason: ComplaintReason, note?: string) => {
  await complain(ctx.deps.db, ctx.access.user.id, bookId, reason, note);
  ctx.toast = { text: t(ctx, 'done.complaint'), alert: true };
  await showBook(ctx, bookId);
};

export async function buyerCallback(ctx: Ctx, action: string, id: string, extra: string): Promise<void> {
  const { db } = ctx.deps;
  const userId = ctx.access.user.id;
  const { data: last } = (await getForm<ListState>(db, userId, LIST)) ?? {};
  switch (action) {
    case 'find': return askSearch(ctx);
    case 'cats': return catalogMenu(ctx);
    case 'cat': return showList(ctx, { kind: 'category', value: id, page: 0 });
    case 'sb': return showList(ctx, { kind: 'shop', value: id, page: 0 });
    case 'cols': return collections(ctx);
    case 'col': return showList(ctx, { kind: 'collection', value: id, page: 0 });
    case 'favs': return showList(ctx, { kind: 'favorites', value: '', page: 0 });
    case 'l': return last ? showList(ctx, { ...last, page: Number(id) || 0 }) : catalogMenu(ctx);
    case 'bk': return showBook(ctx, id, Number(extra) || 0, extra !== '');
    case 'of': return showOffer(ctx, id, Number(extra) || 0);
    case 'fav': {
      await setFavorite(db, userId, id, extra === '1');
      ctx.toast = { text: t(ctx, extra === '1' ? 'done.favOn' : 'done.favOff'), alert: false };
      return showBook(ctx, id, 0, true);
    }
    case 'cmp': {
      const { book } = await bookCard(db, id, userId);
      return render(ctx, html(ctx, 'complaint.ask', { title: book.title }), [
        ...COMPLAINT_REASONS.map((r) => [btn(t(ctx, `complaint.${r}`), `b:cmr:${id}:${r}`)]), [btn(t(ctx, 'btn.cancel'), `b:bk:${id}`)],
      ]);
    }
    case 'cmr': {
      const reason = COMPLAINT_REASONS.find((r) => r === extra);
      if (!reason) throw notFound();
      if (reason !== 'OTHER') return sendComplaint(ctx, id, reason);
      await setForm(db, userId, COMPLAINT, 'note', { bookId: id });
      return render(ctx, html(ctx, 'complaint.write'), [[btn(t(ctx, 'btn.cancel'), `b:bk:${id}`)]]);
    }
  }
  throw new AppError('err.expiredButton');
}

export const complaintForm = COMPLAINT;
export async function complaintInput(ctx: Ctx, bookId: string) {
  try {
    await sendComplaint(ctx, bookId, 'OTHER', ctx.message?.text ?? '');
  } catch (error) {
    if (!(error instanceof AppError) || error.key !== 'err.reason') throw error;
    return render(ctx, `⚠️ ${html(ctx, 'err.reason')}\n\n${html(ctx, 'complaint.write')}`, [[btn(t(ctx, 'btn.cancel'), `b:bk:${bookId}`)]]);
  }
  await dropForm(ctx.deps.db, ctx.access.user.id, COMPLAINT);
}

/** Istalgan chatda @bot kitob nomi. Natija bosilganda kitob havolasi bor xabar ketadi. */
export async function inlineResults(deps: Deps, lang: LangCode, username: string, q: string, offset: number): Promise<{ results: InlineQueryResult[]; next: string }> {
  const { texts, config, db } = deps;
  const size = 20;
  const { items, total, similar } = await searchBooks(db, { q, sort: q ? 'match' : 'new' }, offset, size);
  const results = [...items, ...similar].map((b): InlineQueryResult => {
    const authors = b.authors.join(', ');
    const price = b.price === null ? '' : texts.t(lang, 'price.from', { price: formatSom(b.price) });
    return {
      type: 'article', id: b.id, title: b.title, description: [authors, price].filter(Boolean).join('\n'),
      ...(config.PUBLIC_URL && b.coverImageId ? { thumbnail_url: `${config.PUBLIC_URL}/${imageKey(b.coverImageId, 's')}` } : {}),
      input_message_content: {
        message_text: [`📖 <b>${escapeHtml(b.title)}</b>`, escapeHtml(authors), price && escapeHtml(texts.t(lang, 'inline.price', { price, shops: b.shops }))].filter(Boolean).join('\n'),
        parse_mode: 'HTML',
      },
      reply_markup: new InlineKeyboard().url(texts.t(lang, 'inline.open'), `https://t.me/${username}?start=book_${b.id}`),
    };
  });
  return { results, next: (offset + 1) * size < total ? String(offset + 1) : '' };
}

export const bookRows = (ctx: Ctx, books: BookCardRow[], prefix: string): Row[] => books.map((b) => [btn(cut([b.title, b.authors[0]].filter(Boolean).join(' · '), 60), `${prefix}:${b.id}`)]);
