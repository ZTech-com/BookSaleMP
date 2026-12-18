import fs from 'node:fs/promises';
import path from 'node:path';
import { InputFile } from 'grammy';
import {
  priceHint,
  addNewBook, addOffer, AppError, archiveOffer, blockReason, BOOK_LANGS, BOOK_SCRIPTS, bookByBarcode, bookById, categoryName, draftShopImport,
  findForSeller, formatSom, isbnSuggestion, type Form, getForm, GRADES, type ImportError, isOfferFilter, needsConfirm, listCategories, listShopOffers, MAX_IMAGES,
  MAX_IMPORT_SIZE, normalizeBarcode, notFound, type OfferFilter, parseAuthors, parsePrice, parseQuantity, parseTitle, patchOffer, requireShop,
  setForm, shopOffer, startImport, stepStock, authorNames,
} from '@kb/core';
import type { BookImport, BookLang, BookScript, OfferGrade } from '@kb/db';
import { escapeHtml, type TextKey } from '@kb/i18n';
import { bookRows, conditionText } from './catalog.ts';
import { type Ctx, html, t } from './context.ts';
import { incomingFile, receive, receiveBarcode, receiveImage } from './files.ts';
import { btn, cut, grid, pager, render, renderPhoto, type Row } from './ui.ts';

export const ADD_FORM = 'add_book';
export const OFFER_FORM = 'offer_edit';
const PAGE = 6;

interface AddData {
  bookId?: string;
  barcode?: string | null;
  title?: string;
  authors?: string[];
  lang?: BookLang;
  script?: BookScript;
  categoryId?: string;
  /** Tashqi manbadan olingan va sotuvchi tasdiqlagan qo'shimcha maydonlar. */
  publisher?: string | null;
  year?: number | null;
  pages?: number | null;
  /** null: yangi kitob */
  grade?: OfferGrade | null;
  images?: string[];
  price?: number;
}
type Step = 'find' | 'title' | 'authors' | 'lang' | 'script' | 'category' | 'grade' | 'images' | 'price' | 'quantity';
type AddForm = Form<AddData> & { step: Step };

/** Keyingi javob kutilayotgan maydon. Bazadagi kitobda narxdan boshlanadi, yangisida karta ham to'ldiriladi. */
function nextStep(d: AddData): Step {
  if (!d.bookId) {
    if (!d.title) return 'title';
    if (!d.authors) return 'authors';
    if (!d.lang) return 'lang';
    if (!d.script) return 'script';
    if (!d.categoryId) return 'category';
    if (d.grade === undefined) return 'grade';
    if (!d.images) return 'images';
  } else if (d.grade && !d.images) return 'images';
  return d.price === undefined ? 'price' : 'quantity';
}

const userOf = (ctx: Ctx) => ctx.access.user.id;
const homeRow = (ctx: Ctx): Row => [btn(t(ctx, 'btn.home'), 'home')];
const save = async (ctx: Ctx, data: AddData, step: Step = nextStep(data)) => setForm(ctx.deps.db, userOf(ctx), ADD_FORM, step, data) as Promise<AddForm>;

/** Bitta oyna: shtrix-kod rasmi, ISBN, nom yoki Excel fayl. Kitob qo'shilgach yana shu yerga qaytadi, shuning uchun ketma-ket kiritish mumkin. */
export async function startAdd(ctx: Ctx, notice = '') {
  await requireShop(ctx.deps.db, userOf(ctx));
  await save(ctx, {}, 'find');
  await render(ctx, `${notice}${html(ctx, 'add.find')}`, [
    [btn(t(ctx, 'add.new'), 's:new'), btn(t(ctx, 'add.template'), 's:tpl')], [btn(t(ctx, 'seller.books'), 's:bks:all:0')], homeRow(ctx),
  ]);
}

async function askAdd(ctx: Ctx, form: AddForm, error?: AppError): Promise<void> {
  const { db } = ctx.deps;
  const { step, data } = form;
  const problem = error ? `⚠️ ${html(ctx, error.key, error.params)}\n\n` : '';
  if (step === 'find') return startAdd(ctx, problem);
  let head = data.title ? `<b>${escapeHtml(cut(data.title, 150))}</b>\n${data.authors ? `${escapeHtml(data.authors.join(', '))}\n` : ''}\n` : '';
  const rows: Row[] = [];
  if (data.bookId) {
    const book = await bookById(db, data.bookId);
    const mine = data.grade ? null : await db.offer.findFirst({ where: { shop: { members: { some: { userId: userOf(ctx) } } }, bookId: book.id, condition: 'NEW', archivedAt: null } });
    head = `<b>${escapeHtml(cut(book.title, 150))}</b>\n${escapeHtml(authorNames(book))}\n`
      + `${book.status === 'PENDING' ? `${html(ctx, 'offer.pending')}\n` : ''}`
      + `${mine ? `${html(ctx, 'add.have', { price: formatSom(mine.price), count: mine.quantity })}\n` : ''}\n`;
    // Narx so'ralganda bozordagi narx ham ko'rinadi: sotuvchi raqobatbardosh narx qo'yadi.
    if (step === 'price' && !data.grade) {
      const hint = await priceHint(db, userOf(ctx), book.id);
      if (hint.shops) head += `${html(ctx, 'hint.bot', { shops: hint.shops, min: formatSom(BigInt(hint.min!)), max: formatSom(BigInt(hint.max!)), median: formatSom(BigInt(hint.median!)) })}\n\n`;
    }
  }
  const images = data.images?.length ?? 0;
  if (step === 'lang') rows.push(...grid(BOOK_LANGS.map((l) => btn(t(ctx, `blang.${l}`), `s:al:${l}`)), 2));
  if (step === 'script') rows.push(...grid(BOOK_SCRIPTS.map((s) => btn(t(ctx, `bscript.${s}`), `s:as:${s}`)), 2));
  if (step === 'category') rows.push(...grid((await listCategories(db)).map((c) => btn(categoryName(c, ctx.lang), `s:ac:${c.id}`)), 2));
  if (step === 'grade') rows.push([btn(t(ctx, 'cond.NEW'), 's:ag:NEW')], ...GRADES.map((g) => [btn(`${t(ctx, 'cond.USED')}: ${t(ctx, `grade.${g}`)}`, `s:ag:${g}`)]));
  if (step === 'images' && images >= (data.grade ? 2 : 1)) rows.push([btn(t(ctx, 'add.imagesDone', { count: images }), 's:img')]);
  if (step === 'price' && data.bookId && !data.grade) rows.push([btn(t(ctx, 'add.used'), 's:used')]);
  if (step === 'quantity') rows.push([1, 2, 3, 5, 10].map((n) => btn(String(n), `s:qty:${n}`)));
  const key: TextKey = step === 'images' ? (data.grade ? 'add.imagesUsed' : 'add.images') : `add.${step}`;
  const text = `${problem}${head}${html(ctx, key, step === 'images' ? { count: images } : {})}`;
  await render(ctx, text, [...rows, [btn(t(ctx, 'btn.cancel'), 's:add')]]);
}

async function pickBook(ctx: Ctx, bookId: string) {
  const book = await bookById(ctx.deps.db, bookId);
  if (book.status === 'BLOCKED') throw new AppError('err.bookBlocked');
  await askAdd(ctx, await save(ctx, { bookId: book.id }));
}

const suggestion = (ctx: Ctx, barcode: string) =>
  isbnSuggestion(ctx.deps.db, ctx.deps.isbn, barcode, (err) => ctx.deps.log.warn({ err }, 'ISBN manbasi javob bermadi'));

async function byBarcode(ctx: Ctx, barcode: string) {
  const book = await bookByBarcode(ctx.deps.db, barcode);
  if (book) return pickBook(ctx, book.id);
  const found = await suggestion(ctx, barcode);
  if (found) {
    const lines = [
      `<b>${escapeHtml(found.title)}</b>`, escapeHtml(found.authors.join(', ')),
      ...[found.publisher, found.year, found.pages && t(ctx, 'add.foundPages', { count: found.pages })].filter(Boolean).map((v) => escapeHtml(String(v))),
    ];
    await render(ctx, html(ctx, 'add.found', { barcode, source: t(ctx, `isbn.${found.source}`) }, { book: lines.join('\n') }), [
      [btn(t(ctx, 'add.useFound'), `s:new:${barcode}:f`)], [btn(t(ctx, 'add.manual'), `s:new:${barcode}`)], [btn(t(ctx, 'btn.back'), 's:add'), btn(t(ctx, 'btn.home'), 'home')],
    ]);
    await save(ctx, {}, 'find');
    return;
  }
  await render(ctx, html(ctx, 'add.unknown', { barcode }), [[btn(t(ctx, 'add.create'), `s:new:${barcode}`)], [btn(t(ctx, 'btn.back'), 's:add'), btn(t(ctx, 'btn.home'), 'home')]]);
  await save(ctx, {}, 'find');
}

async function finish(ctx: Ctx, data: AddData, quantity: number) {
  const { db } = ctx.deps;
  const userId = userOf(ctx);
  const offer = { price: data.price!, quantity, grade: data.grade ?? null, imageIds: data.images };
  const bookId = data.bookId ?? (await addNewBook(db, userId, {
    title: data.title!, authors: data.authors!, lang: data.lang!, script: data.script!, categoryId: data.categoryId!, barcode: data.barcode ?? null,
    publisher: data.publisher ?? null, year: data.year ?? null, pages: data.pages ?? null, coverImageId: data.images?.[0] ?? null,
  }, { ...offer, imageIds: data.grade ? data.images : undefined })).bookId;
  if (data.bookId) await addOffer(db, userId, data.bookId, offer);
  const [book, shop] = [await bookById(db, bookId), await requireShop(db, userId)];
  const state: TextKey = book.status === 'PENDING' ? 'add.savedPending' : shop.status === 'APPROVED' ? 'add.savedLive' : 'add.savedShopPending';
  await startAdd(ctx, `✅ <b>${escapeHtml(cut(book.title, 150))}</b>: ${html(ctx, 'add.savedLine', { price: formatSom(data.price!), count: quantity })}\n${html(ctx, state)}\n\n`);
}

const errorLine = (ctx: Ctx, e: ImportError) => `${t(ctx, 'import.row', { row: e.row })}: ${t(ctx, e.key, e.params)}`;

async function receiveImport(ctx: Ctx) {
  const body = await receive(ctx, MAX_IMPORT_SIZE);
  const item = await draftShopImport(ctx.deps.db, userOf(ctx), body!);
  await showImport(ctx, item);
}

/** Xatolar ko'p bo'lsa, qolgani fayl bo'lib keladi. */
async function showImport(ctx: Ctx, item: BookImport) {
  const errors = item.errors as unknown as ImportError[];
  const shown = errors.slice(0, 12).map((e) => escapeHtml(cut(errorLine(ctx, e), 200))).join('\n');
  await render(ctx, html(ctx, 'import.check', { total: item.total, errors: errors.length }, { list: shown && `\n\n${shown}${errors.length > 12 ? '\n…' : ''}` }), [
    [item.total > 0 && btn(t(ctx, 'import.start', { count: item.total }), `s:imp:${item.id}`)], [btn(t(ctx, 'btn.cancel'), 's:add')],
  ]);
  if (errors.length > 12) {
    await ctx.replyWithDocument(new InputFile(Buffer.from(`﻿${errors.map((e) => errorLine(ctx, e)).join('\r\n')}`), 'xatolar.txt'), {
      reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] },
    });
  }
}

export const templateFile = () => fs.readFile(path.join(import.meta.dirname, '../../assets/namuna.xlsx'));

/** Kitob qo'shish rejimida kelgan matn, rasm yoki fayl. */
export async function addInput(ctx: Ctx, form: Form<unknown>): Promise<void> {
  const current = form as AddForm;
  try {
    await readAdd(ctx, current);
  } catch (error) {
    if (!(error instanceof AppError) || error.status === 404) throw error;
    await askAdd(ctx, ((await getForm<AddData>(ctx.deps.db, userOf(ctx), ADD_FORM)) as AddForm | null) ?? current, error);
  }
}

async function readAdd(ctx: Ctx, { step, data }: AddForm): Promise<void> {
  const { db } = ctx.deps;
  const text = ctx.message?.text?.trim() ?? '';
  const isImage = Boolean(ctx.message?.photo) || Boolean(ctx.message?.document?.mime_type?.startsWith('image/'));
  switch (step) {
    case 'find': {
      if (ctx.message?.document && !isImage) return receiveImport(ctx);
      if (incomingFile(ctx)) return byBarcode(ctx, await receiveBarcode(ctx));
      const barcode = normalizeBarcode(text);
      if (barcode) return byBarcode(ctx, barcode);
      if (/^[\d\s-]{10,17}$/.test(text)) throw new AppError('err.barcodeWrong');
      const shop = await requireShop(db, userOf(ctx));
      const books = text ? await findForSeller(db, shop.id, text, 8) : [];
      if (!text) throw new AppError('err.addInput');
      return render(ctx, html(ctx, books.length ? 'add.choose' : 'add.notFound', { q: cut(text, 80) }), [
        ...bookRows(ctx, books, 's:pk'), [btn(t(ctx, 'add.create'), 's:new')], [btn(t(ctx, 'btn.back'), 's:add'), btn(t(ctx, 'btn.home'), 'home')],
      ]);
    }
    case 'title': return askAdd(ctx, await save(ctx, { ...data, title: parseTitle(text) }));
    case 'authors': return askAdd(ctx, await save(ctx, { ...data, authors: parseAuthors(text) }));
    case 'images': {
      const image = await receiveImage(ctx);
      const images = await appendImage(ctx, image);
      // Yangi kitobga bitta muqova yetadi, ishlatilganiga egasi yetarli deb bosguncha rasm qo'shiladi.
      return askAdd(ctx, data.grade ? { step, data: { ...data, images }, active: true } : await save(ctx, { ...data, images }));
    }
    case 'price': {
      const both = /^(.+?)[ ,]+(\d{1,4})$/.exec(text);
      // "45000 3": narx va soni birga. "45 000" esa bitta narx.
      const grouped = both && /^\d{3}$/.test(both[2]!) && /^\d{1,3}([ ,]\d{3})*$/.test(both[1]!);
      if (both && !grouped) return finish(ctx, { ...data, price: parsePrice(both[1]!) }, parseQuantity(both[2]!));
      return askAdd(ctx, await save(ctx, { ...data, price: parsePrice(text) }));
    }
    case 'quantity': return finish(ctx, data, parseQuantity(text));
    default: throw new AppError('err.useButtons');
  }
}

/** Albom bo'lib kelgan rasmlar bir vaqtda qo'shilsa ham yo'qolmaydi: forma qatori qulflanadi. */
async function appendImage(ctx: Ctx, image: string): Promise<string[]> {
  return ctx.deps.db.$transaction(async (tx) => {
    const userId = userOf(ctx);
    await tx.$queryRaw`SELECT 1 FROM form_drafts WHERE user_id = ${userId}::uuid AND form = ${ADD_FORM} FOR UPDATE`;
    const form = await getForm<AddData>(tx, userId, ADD_FORM);
    if (form?.step !== 'images') throw new AppError('err.expiredButton');
    const images = [...(form.data.images ?? []), image];
    if (images.length > MAX_IMAGES) throw new AppError('err.usedImages');
    await setForm(tx, userId, ADD_FORM, 'images', { ...form.data, images });
    return images;
  });
}

const FILTER_KEYS: Record<OfferFilter, TextKey> = { all: 'offers.all', empty: 'offers.empty', hidden: 'offers.hidden', stale: 'offers.stale', pending: 'offers.pending' };

async function offerList(ctx: Ctx, filter: OfferFilter, page: number) {
  const { items, total } = await listShopOffers(ctx.deps.db, userOf(ctx), filter, [], page, PAGE);
  const icon = (o: (typeof items)[number]) => (o.book.status === 'PENDING' ? '⏳' : o.book.status === 'BLOCKED' ? '🚫' : o.status === 'HIDDEN' ? '🙈' : o.quantity ? '✅' : '▫️');
  await render(ctx, html(ctx, total ? 'offers.title' : 'offers.none', { filter: t(ctx, FILTER_KEYS[filter]), count: total }), [
    ...items.map((o) => [btn(`${icon(o)} ${cut(o.book.title, 30)} · ${formatSom(o.salePrice ?? o.price)} · ${o.quantity}`, `s:of:${o.id}`)]),
    pager(`s:bks:${filter}`, page, PAGE, total),
    ...grid((Object.keys(FILTER_KEYS) as OfferFilter[]).filter((f) => f !== filter).map((f) => btn(t(ctx, FILTER_KEYS[f]), `s:bks:${f}:0`)), 2),
    [btn(t(ctx, 'seller.add'), 's:add'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function offerCard(ctx: Ctx, id: string, same = false) {
  const o = await shopOffer(ctx.deps.db, userOf(ctx), id);
  const reason = blockReason(o.book);
  const lines = [
    `<b>${escapeHtml(cut(o.book.title, 150))}</b>\n${escapeHtml(authorNames(o.book))}`,
    [
      `${html(ctx, 'offer.price')}: <b>${html(ctx, 'price.som', { price: formatSom(o.salePrice ?? o.price) })}</b>${o.salePrice === null ? '' : ` <s>${formatSom(o.price)}</s>`}`,
      `${html(ctx, 'offer.quantity')}: <b>${o.quantity}</b>`, `${html(ctx, 'offer.condition')}: ${conditionText(ctx, o)}`,
    ].join('\n'),
    o.book.status === 'PENDING' && html(ctx, 'offer.pending'),
    o.book.status === 'BLOCKED' && html(ctx, 'offer.blocked', { reason: typeof reason === 'string' ? reason : t(ctx, reason.t) }),
    o.status === 'HIDDEN' && html(ctx, 'offer.hidden'), o.quantity > 0 && needsConfirm(o) && html(ctx, 'offer.staleHint'),
  ].filter(Boolean).join('\n\n');
  await renderPhoto(ctx, o.images[0]?.imageId ?? o.book.coverImageId, lines, [
    [btn('➖', `s:dec:${id}`), btn(t(ctx, 'offer.setQuantity', { count: o.quantity }), `s:ask:${id}:quantity`), btn('➕', `s:inc:${id}`)],
    [btn(t(ctx, 'offer.setPrice'), `s:ask:${id}:price`), btn(t(ctx, o.salePrice === null ? 'offer.setSale' : 'offer.endSale'), o.salePrice === null ? `s:ask:${id}:sale` : `s:nosale:${id}`)],
    [btn(t(ctx, o.status === 'HIDDEN' ? 'offer.show' : 'offer.hide'), `s:vis:${id}:${o.status === 'HIDDEN' ? 'ACTIVE' : 'HIDDEN'}`), btn(t(ctx, 'offer.remove'), `s:del:${id}`)],
    [o.quantity > 0 && needsConfirm(o) && btn(t(ctx, 'offer.confirm'), `s:conf:${id}`)],
    [btn(t(ctx, 'btn.back'), 's:bks:all:0'), btn(t(ctx, 'btn.home'), 'home')],
  ], same);
}

type AskField = 'price' | 'sale' | 'quantity';
const isAsk = (v: string): v is AskField => ['price', 'sale', 'quantity'].includes(v);

async function askOffer(ctx: Ctx, id: string, field: AskField, error?: AppError) {
  const offer = await shopOffer(ctx.deps.db, userOf(ctx), id);
  await setForm(ctx.deps.db, userOf(ctx), OFFER_FORM, field, { id });
  const problem = error ? `⚠️ ${html(ctx, error.key, error.params)}\n\n` : '';
  await render(ctx, `${problem}${html(ctx, `offer.ask.${field}`, { title: cut(offer.book.title, 100), price: formatSom(offer.price), count: offer.quantity })}`, [[btn(t(ctx, 'btn.cancel'), `s:of:${id}`)]]);
}

/** Narx, chegirma yoki son so'ralganda yozilgan javob. */
export async function offerInput(ctx: Ctx, form: Form<unknown>) {
  const { id } = form.data as { id: string };
  const field = form.step as AskField;
  const { db } = ctx.deps;
  const text = ctx.message?.text ?? '';
  try {
    const patch = field === 'quantity' ? { quantity: parseQuantity(text) } : field === 'price' ? { price: parsePrice(text) } : { salePrice: parsePrice(text) };
    await patchOffer(db, userOf(ctx), id, patch);
  } catch (error) {
    if (!(error instanceof AppError) || error.status === 404) throw error;
    return askOffer(ctx, id, field, error);
  }
  await db.formDraft.deleteMany({ where: { userId: userOf(ctx), form: OFFER_FORM } });
  await offerCard(ctx, id);
}

/** Forma tugmalari. Qolgan tugmalar bosilganda yarim qolgan forma to'xtatiladi. */
const FORM_ACTIONS = new Set(['pk', 'new', 'al', 'as', 'ac', 'ag', 'used', 'img', 'qty']);
export const keepsForm = (action: string) => FORM_ACTIONS.has(action);

/** Kitob bo'limiga tegishli bo'lmagan tugmada false. */
export async function booksCallback(ctx: Ctx, action: string, arg: string): Promise<boolean> {
  const { db } = ctx.deps;
  const userId = userOf(ctx);
  const [id = '', extra = ''] = arg.split(':');
  /** Tugma aynan joriy savolga tegishli bo'lsagina javob qabul qilinadi. */
  const answer = async (step: Step, patch: (data: AddData) => AddData) => {
    const form = (await getForm<AddData>(db, userId, ADD_FORM)) as AddForm | null;
    if (form?.step !== step) throw new AppError('err.expiredButton');
    await askAdd(ctx, await save(ctx, patch(form.data)));
  };
  const done = (key: TextKey) => {
    ctx.toast = { text: t(ctx, key), alert: false };
  };
  switch (action) {
    case 'add': await startAdd(ctx); break;
    case 'pk': await requireShop(db, userId); await pickBook(ctx, id); break;
    case 'new': {
      await requireShop(db, userId);
      const barcode = normalizeBarcode(id);
      // Sotuvchi ko'rgan ma'lumot keshdan qayta olinadi: tugmaga ishonilmaydi.
      const found = extra === 'f' && barcode ? await suggestion(ctx, barcode) : null;
      const filled = found ? { title: found.title, authors: found.authors, publisher: found.publisher, year: found.year, pages: found.pages } : {};
      await askAdd(ctx, await save(ctx, { barcode, ...filled }));
      break;
    }
    case 'al': await answer('lang', (d) => ({ ...d, lang: BOOK_LANGS.find((l) => l === id) ?? 'other' })); break;
    case 'as': await answer('script', (d) => ({ ...d, script: BOOK_SCRIPTS.find((s) => s === id) ?? 'OTHER' })); break;
    case 'ac': await answer('category', (d) => ({ ...d, categoryId: id })); break;
    case 'ag': await answer('grade', (d) => ({ ...d, grade: GRADES.find((g) => g === id) ?? null })); break;
    case 'used': {
      const form = (await getForm<AddData>(db, userId, ADD_FORM)) as AddForm | null;
      if (form?.step !== 'price' || !form.data.bookId) throw new AppError('err.expiredButton');
      const { grade: _old, ...data } = form.data;
      await save(ctx, data, 'grade');
      await render(ctx, html(ctx, 'add.grade'), [...GRADES.map((g) => [btn(t(ctx, `grade.${g}`), `s:ag:${g}`)]), [btn(t(ctx, 'btn.cancel'), 's:add')]]);
      break;
    }
    case 'img': {
      const form = (await getForm<AddData>(db, userId, ADD_FORM)) as AddForm | null;
      if (form?.step !== 'images' || (form.data.images?.length ?? 0) < (form.data.grade ? 2 : 1)) throw new AppError('err.expiredButton');
      await askAdd(ctx, await save(ctx, form.data));
      break;
    }
    case 'qty': {
      const form = (await getForm<AddData>(db, userId, ADD_FORM)) as AddForm | null;
      if (form?.step !== 'quantity') throw new AppError('err.expiredButton');
      await finish(ctx, form.data, parseQuantity(id));
      break;
    }
    case 'tpl':
      await requireShop(db, userId);
      await ctx.replyWithDocument(new InputFile(await templateFile(), 'namuna.xlsx'), { caption: t(ctx, 'import.hint'), reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } });
      await startAdd(ctx);
      break;
    case 'imp':
      await startImport(db, userId, id);
      await startAdd(ctx, `${html(ctx, 'import.started')}\n\n`);
      break;
    case 'bks':
      if (!isOfferFilter(id)) throw notFound();
      await offerList(ctx, id, Number(extra) || 0);
      break;
    case 'of': await offerCard(ctx, id); break;
    case 'inc':
    case 'dec':
      await stepStock(db, userId, id, action === 'inc' ? 1 : -1);
      await offerCard(ctx, id, true);
      break;
    case 'ask':
      if (!isAsk(extra)) throw notFound();
      await askOffer(ctx, id, extra);
      break;
    case 'nosale': await patchOffer(db, userId, id, { salePrice: null }); done('app.saved'); await offerCard(ctx, id, true); break;
    case 'vis': await patchOffer(db, userId, id, { status: extra === 'HIDDEN' ? 'HIDDEN' : 'ACTIVE' }); done('app.saved'); await offerCard(ctx, id, true); break;
    case 'conf': {
      const { quantity } = await shopOffer(db, userId, id);
      await patchOffer(db, userId, id, { quantity });
      done('done.confirmed');
      await offerCard(ctx, id, true);
      break;
    }
    case 'del': {
      const { book } = await shopOffer(db, userId, id);
      await render(ctx, html(ctx, 'offer.removeAsk', { title: book.title }), [[btn(t(ctx, 'offer.removeYes'), `s:delc:${id}`)], [btn(t(ctx, 'btn.cancel'), `s:of:${id}`)]]);
      break;
    }
    case 'delc': await archiveOffer(db, userId, id); done('done.removed'); await offerList(ctx, 'all', 0); break;
    default: return false;
  }
  return true;
}
