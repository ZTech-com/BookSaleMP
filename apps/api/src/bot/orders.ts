import { InputFile } from 'grammy';
import {
  adminOrder, answerQuestion, answerRequest, AppError, askShop, attachReceipt, canDispute, canMove, cancelOrder, closeRequest, confirmReceived, contactsOpen, createRequest, documentForChat, formatDate, getInvoice, invoicePdf, markRefunded, payLinks, shopMoney, dropForm, formatDateTime, formatSom, type FullOrder,
  getForm, getOrder, getQuestion, isOpen, listOrders, listShopOffers, moveOrder, myRequests, notFound, ORDER_FILTERS, type OrderFilter, orderLabel, quickSale, regionKey, REGIONS, REJECT_REASONS,
  type RejectReason, rejectOrder, requireTrade, saveDocument, searchTokens, sendOrderMessage, setCartItem, setForm, shopRequest, shopRequests, type ShopOffer, unitPrice,
} from '@kb/core';
import { escapeHtml, type TextKey } from '@kb/i18n';
import { type Ctx, html, t } from './context.ts';
import { incomingFile, receive, receiveBarcode } from './files.ts';
import { growthCallback } from './growth.ts';
import { appButton, btn, cut, grid, link, mapUrl, pager, render, type Row } from './ui.ts';

const PAGE = 6;
export const ORDER_FORM = 'order_text';
export const REQUEST_FORM = 'request';
export const SALE_FORM = 'quick_sale';
export const QUESTION_FORM = 'question';
export const TRADE_FORMS = new Set([ORDER_FORM, REQUEST_FORM, SALE_FORM, QUESTION_FORM]);
type Step = 'message' | 'track' | 'code' | 'receipt' | 'reject';
interface OrderForm {
  id: string;
  side: 'buyer' | 'shop';
}
const userId = (ctx: Ctx) => ctx.access.user.id;
const toast = (ctx: Ctx, key: TextKey, params = {}, alert = false) => {
  ctx.toast = { text: t(ctx, key, params), alert };
};

export const statusText = (ctx: Ctx, o: Pick<FullOrder, 'status'>) => t(ctx, `ostatus.${o.status}`);

/** Holatlar chizig'i: o'tilgan qadamlar vaqti bilan. */
const timeline = (ctx: Ctx, o: FullOrder) => o.history.map((h) => `${formatDateTime(h.createdAt)} · ${t(ctx, `ostatus.${h.status}`)}`).slice(-6).join('\n');

/** To'lov holati bir qatorda: usul, to'langan vaqt, kutish muddati yoki qaytarish. */
function payLine(o: FullOrder, side: 'buyer' | 'shop' | 'staff'): [TextKey, Record<string, string>] {
  if (o.payment === 'CASH') return ['order.cash', {}];
  const refund = o.refunds[0];
  if (refund) return [refund.status === 'DONE' ? 'order.refunded' : side === 'shop' ? 'order.refundDue' : 'order.refundWait', { amount: formatSom(refund.amount) }];
  if (o.paidAt) return ['order.paid', { date: formatDateTime(o.paidAt) }];
  if (o.status === 'AWAITING_PAYMENT') return ['order.payBy', { date: formatDateTime(o.payBy!) }];
  return [o.status === 'NEW' ? 'order.payLater' : 'order.unpaid', {}];
}

function orderText(ctx: Ctx, o: FullOrder, side: 'buyer' | 'shop' | 'staff'): string {
  const som = (v: bigint) => html(ctx, 'price.som', { price: formatSom(v) });
  const open = side !== 'shop' || contactsOpen(o);
  const minus = (key: TextKey, v: bigint) => (v ? `${t(ctx, key)}: −${som(v)}\n` : '');
  // Do'kon o'z chegirmasini va platforma qoplaydigan qismni alohida ko'radi, xaridorga chegirma va ball yetarli.
  const saved = side === 'buyer' ? minus('cart.discount', o.shopDiscount + o.promoDiscount) + minus('cart.bonus', o.bonusUsed) : minus('cart.discount', o.shopDiscount) + minus('order.covered', o.promoDiscount + o.bonusUsed);
  const place = o.method === 'PICKUP' ? (side === 'buyer' ? `${t(ctx, regionKey(o.shop.region))}, ${o.shop.address}` : '')
    : [t(ctx, regionKey(o.region!)), o.district, open && o.address].filter(Boolean).join(', ');
  const people = side === 'buyer' ? [`🏪 ${o.shop.name}${contactsOpen(o) ? `, ${o.shop.phone}` : ''}`] : [...(side === 'staff' ? [`🏪 ${o.shop.name}`] : []), `👤 ${o.name}${open ? `, ${o.phone}` : ''}`];
  return [
    `<b>📦 № ${o.code}</b> · ${escapeHtml(statusText(ctx, o))}`,
    o.items.map((i) => `• ${escapeHtml(cut(i.title, 60))} × ${i.quantity}: ${som(i.price * BigInt(i.quantity))}`).slice(0, 15).join('\n'),
    `${saved}${t(ctx, `delivery.${o.method}`)}: ${o.deliveryFee ? som(o.deliveryFee) : t(ctx, 'delivery.free')}\n<b>${t(ctx, 'order.total')}: ${som(o.total)}</b>\n${html(ctx, ...payLine(o, side))}`,
    [...people, place && `📍 ${place}`, o.trackNumber && `🚚 ${t(ctx, 'order.track')}: ${o.trackNumber}`, o.note && `💬 ${o.note}`, o.gift && `🎁 ${t(ctx, 'order.giftMark')}${o.giftText ? `: ${o.giftText}` : ''}`]
      .filter(Boolean).map((line) => escapeHtml(cut(String(line), 320))).join('\n'),
    side === 'buyer' && o.method === 'PICKUP' && ['ASSEMBLING', 'READY'].includes(o.status) && html(ctx, 'order.pickupCode', { code: o.pickupCode }),
    side === 'shop' && !open && o.status === 'NEW' && html(ctx, 'order.phoneLater'),
    o.dispute && `⚠️ ${escapeHtml(t(ctx, `dispute.${o.dispute.reason}`))}: ${escapeHtml(cut(o.dispute.note, 300))}${o.dispute.shopReply ? `\n🏪 ${escapeHtml(cut(o.dispute.shopReply, 300))}` : ''}${o.dispute.decision ? `\n⚖️ ${escapeHtml(cut(o.dispute.decision, 300))}` : ''}`,
    `<i>${escapeHtml(timeline(ctx, o))}</i>`,
  ].filter(Boolean).join('\n\n');
}

const webApp = (ctx: Ctx, section: string, key: TextKey = 'order.openApp') => {
  const button = appButton(ctx, section);
  return button && { ...button, text: t(ctx, key) };
};

async function buyerOrder(ctx: Ctx, id: string) {
  const o = await getOrder(ctx.deps.db, 'buyer', userId(ctx), id);
  const links = o.payment === 'ONLINE' && !o.paidAt ? await payLinks(ctx.deps.db, userId(ctx), id, ctx.me.username!) : [];
  await render(ctx, orderText(ctx, o, 'buyer'), [
    ...links.map((l): Row => [link(t(ctx, 'order.payWith', { provider: t(ctx, `pay.${l.provider}`) }), l.url)]),
    [o.status === 'SHIPPED' && btn(t(ctx, 'order.gotIt'), `o:got:${id}`)],
    [btn(t(ctx, 'order.writeShop'), `o:bm:${id}`), o.method === 'PICKUP' && link(t(ctx, 'shop.map'), mapUrl(o.shop))],
    [Boolean(o.receiptUrl) && link(t(ctx, 'order.receipt'), o.receiptUrl!), Boolean(o.receiptFileId) && btn(t(ctx, 'order.receipt'), `o:rf:${id}`)],
    [canMove('buyer', o, 'CANCELLED') && btn(t(ctx, 'order.cancel'), `o:can:${id}`)],
    [(canDispute(o) || o.status === 'DELIVERED' || o.status === 'COMPLETED') && webApp(ctx, `buyer/order/${id}`, 'order.returnReview')],
    [btn(t(ctx, 'btn.back'), 'o:lb:0'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function shopOrder(ctx: Ctx, id: string) {
  const o = await getOrder(ctx.deps.db, 'shop', userId(ctx), id);
  const can = (to: FullOrder['status']) => canMove('shop', o, to);
  const move = (to: FullOrder['status'], key: TextKey) => can(to) && btn(t(ctx, key), `o:mv:${id}:${to}`);
  await render(ctx, orderText(ctx, o, 'shop'), [
    [can('ASSEMBLING') && btn(t(ctx, 'order.accept'), `o:acc:${id}`), can('REJECTED') && btn(t(ctx, 'order.reject'), `o:rej:${id}`)],
    [move('READY', 'order.toREADY'), move('SHIPPED', 'order.toSHIPPED'), move('DELIVERED', 'order.toDELIVERED')],
    [move('NOT_TAKEN', 'order.toNOT_TAKEN')],
    [o.refunds[0]?.status === 'REQUIRED' && o.payments[0]?.provider === 'CLICK' && btn(t(ctx, 'order.refundMark'), `o:rfa:${id}`)],
    [btn(t(ctx, 'order.ask'), `o:sm:${id}`), contactsOpen(o) && btn(t(ctx, 'order.label'), `o:pdf:${id}`)],
    [['ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'DISPUTED'].includes(o.status) && btn(t(ctx, o.receiptUrl || o.receiptFileId ? 'order.receiptChange' : 'order.receiptAdd'), `o:rc:${id}`)],
    [o.dispute?.status === 'OPEN' && webApp(ctx, `seller/order/${id}`, 'order.answerDispute')],
    [btn(t(ctx, 'btn.back'), 'o:ls:active:0'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function staffOrder(ctx: Ctx, id: string) {
  const o = await adminOrder(ctx.deps.db, ctx.access, id);
  await render(ctx, orderText(ctx, o, 'staff'), [[webApp(ctx, `admin/order/${id}`)], [btn(t(ctx, 'btn.home'), 'home')]]);
}

const orderLine = (ctx: Ctx, o: FullOrder) => `№ ${o.code} · ${formatSom(o.total)} · ${statusText(ctx, o)}`;

async function buyerOrders(ctx: Ctx, page: number) {
  const { items, total } = await listOrders(ctx.deps.db, 'buyer', userId(ctx), 'all', page, PAGE);
  await render(ctx, html(ctx, total ? 'orders.mine' : 'orders.mineEmpty', { count: total }), [
    ...items.map((o) => [btn(orderLine(ctx, o), `o:b:${o.id}`)]), pager('o:lb', page, PAGE, total), [btn(t(ctx, 'bonus.open'), 'o:bon')], [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function shopOrders(ctx: Ctx, filter: OrderFilter, page: number) {
  const { items, total } = await listOrders(ctx.deps.db, 'shop', userId(ctx), filter, page, PAGE);
  await render(ctx, html(ctx, total ? 'orders.shop' : 'orders.shopEmpty', { filter: t(ctx, `orders.${filter}`), count: total }), [
    ...items.map((o) => [btn(orderLine(ctx, o), `o:s:${o.id}`)]), pager(`o:ls:${filter}`, page, PAGE, total),
    ...grid(ORDER_FILTERS.filter((f) => f !== filter).map((f) => btn(t(ctx, `orders.${f}`), `o:ls:${f}:0`)), 3), [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

/** Matn kutiladigan qadam: xabar, trek raqami, kod, chek yoki rad sababi. */
async function ask(ctx: Ctx, step: Step, data: OrderForm, error?: AppError) {
  await setForm(ctx.deps.db, userId(ctx), ORDER_FORM, step, data);
  await render(ctx, `${error ? `⚠️ ${html(ctx, error.key, error.params)}\n\n` : ''}${html(ctx, `order.ask.${step}`)}`, [[btn(t(ctx, 'btn.cancel'), `o:${data.side === 'shop' ? 's' : 'b'}:${data.id}`)]]);
}

async function chooseReject(ctx: Ctx, id: string) {
  const o = await getOrder(ctx.deps.db, 'shop', userId(ctx), id);
  if (!canMove('shop', o, 'REJECTED')) throw new AppError('err.orderState', {}, 409);
  await render(ctx, html(ctx, 'order.rejectAsk', { code: o.code }), [...REJECT_REASONS.map((r) => [btn(t(ctx, `reject.${r}`), `o:rr:${id}:${r}`)]), [btn(t(ctx, 'btn.back'), `o:s:${id}`)]]);
}

async function rejectWith(ctx: Ctx, id: string, reason: RejectReason, index: string) {
  const { db } = ctx.deps;
  if (reason === 'OTHER') return ask(ctx, 'reject', { id, side: 'shop' });
  const o = await getOrder(db, 'shop', userId(ctx), id);
  if (reason === 'OUT_OF_STOCK' && o.items.length > 1 && !index) {
    return render(ctx, html(ctx, 'order.whichMissing'), [
      ...o.items.map((item, i) => [btn(cut(item.title, 50), `o:rm:${id}:${i}`)]), [btn(t(ctx, 'order.allMissing'), `o:rm:${id}:all`)], [btn(t(ctx, 'btn.back'), `o:rej:${id}`)],
    ]);
  }
  const item = /^\d+$/.test(index) ? o.items[Number(index)] : undefined;
  await rejectOrder(db, userId(ctx), id, reason, '', item ? [item.offerId] : []);
  toast(ctx, 'ostatus.REJECTED');
  await shopOrder(ctx, id);
}

export async function tradeCallback(ctx: Ctx, action: string, id: string, extra: string): Promise<void> {
  const { db, texts } = ctx.deps;
  const me = userId(ctx);
  switch (action) {
    case 'b': return buyerOrder(ctx, id);
    case 's': return shopOrder(ctx, id);
    case 'a': return staffOrder(ctx, id);
    case 'lb': return buyerOrders(ctx, Number(id) || 0);
    case 'ls': return shopOrders(ctx, ORDER_FILTERS.find((f) => f === id) ?? 'active', Number(extra) || 0);
    case 'acc':
      await moveOrder(db, me, id, 'ASSEMBLING');
      toast(ctx, 'ostatus.ACCEPTED');
      return shopOrder(ctx, id);
    case 'mon': return money(ctx);
    case 'inv': {
      const invoice = await getInvoice(db, ctx.access, id);
      await ctx.replyWithDocument(new InputFile(await invoicePdf(db, texts, ctx.lang, invoice), `hisob-${invoice.number}.pdf`), { reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } });
      return;
    }
    case 'rfa':
      await getOrder(db, 'shop', me, id);
      return render(ctx, html(ctx, 'order.refundAsk'), [[btn(t(ctx, 'order.refundYes'), `o:rfd:${id}`)], [btn(t(ctx, 'btn.back'), `o:s:${id}`)]]);
    case 'rfd':
      await markRefunded(db, me, id);
      toast(ctx, 'order.done');
      return shopOrder(ctx, id);
    case 'rej': return chooseReject(ctx, id);
    case 'rr': {
      const reason = REJECT_REASONS.find((r) => r === extra);
      if (!reason) throw notFound();
      return rejectWith(ctx, id, reason, '');
    }
    case 'rm': return rejectWith(ctx, id, 'OUT_OF_STOCK', extra);
    case 'sm': case 'bm': {
      const side = action === 'sm' ? 'shop' : 'buyer';
      await getOrder(db, side, me, id);
      return ask(ctx, 'message', { id, side });
    }
    case 'mv': {
      const o = await getOrder(db, 'shop', me, id);
      if (extra === 'SHIPPED' && o.method !== 'COURIER') return ask(ctx, 'track', { id, side: 'shop' });
      if (extra === 'DELIVERED' && o.status === 'READY') return ask(ctx, 'code', { id, side: 'shop' });
      if (extra !== 'READY' && extra !== 'SHIPPED' && extra !== 'DELIVERED' && extra !== 'NOT_TAKEN') throw notFound();
      await moveOrder(db, me, id, extra);
      toast(ctx, `ostatus.${extra}`);
      return shopOrder(ctx, id);
    }
    case 'rc':
      await getOrder(db, 'shop', me, id);
      return ask(ctx, 'receipt', { id, side: 'shop' });
    case 'pdf': {
      const o = await getOrder(db, 'shop', me, id);
      if (!contactsOpen(o)) throw new AppError('err.orderState', {}, 409);
      await ctx.replyWithDocument(new InputFile(await orderLabel(texts, ctx.lang, o, ctx.me.username!), `${o.code}.pdf`), { protect_content: true, reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } });
      return;
    }
    case 'rf': {
      const o = await getOrder(db, 'buyer', me, id);
      const file = o.receiptFileId && (await db.storedFile.findUnique({ where: { id: o.receiptFileId } }));
      if (!file) throw notFound();
      const { body, isPhoto } = await documentForChat(ctx.deps.config.UPLOAD_DIR, file);
      const options = { protect_content: true, reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } };
      if (isPhoto) await ctx.replyWithPhoto(new InputFile(body), options);
      else await ctx.replyWithDocument(new InputFile(body, 'chek.pdf'), options);
      return;
    }
    case 'can':
      return render(ctx, html(ctx, 'order.cancelAsk'), [[btn(t(ctx, 'order.cancelYes'), `o:cano:${id}`)], [btn(t(ctx, 'btn.back'), `o:b:${id}`)]]);
    case 'cano':
      await cancelOrder(db, me, id);
      toast(ctx, 'ostatus.CANCELLED');
      return buyerOrder(ctx, id);
    case 'got':
      await confirmReceived(db, me, id);
      toast(ctx, 'ostatus.DELIVERED');
      return buyerOrder(ctx, id);
    case 'cart': {
      const inCart = await db.cartItem.findUnique({ where: { userId_offerId: { userId: me, offerId: id } } });
      await setCartItem(db, me, id, (inCart?.quantity ?? 0) + 1);
      return toast(ctx, 'cart.added');
    }
    case 'qu':
      await setForm(db, me, QUESTION_FORM, 'ask', { id });
      return render(ctx, html(ctx, 'question.ask'), [[btn(t(ctx, 'btn.cancel'), `b:of:${id}`)]]);
    case 'ans': {
      const question = await getQuestion(db, me, id);
      await setForm(db, me, QUESTION_FORM, 'answer', { id });
      return render(ctx, html(ctx, 'question.answer', { title: question.offer.book.title, text: question.text }), [[btn(t(ctx, 'btn.cancel'), 'home')]]);
    }
    case 'qs': return askSale(ctx);
    case 'qso': {
      const { title, left } = await quickSale(db, me, id, 1);
      toast(ctx, 'sale.done', { title: cut(title, 60), left }, true);
      return askSale(ctx);
    }
    case 'ask':
      await requireTrade(db);
      await setForm(db, me, REQUEST_FORM, 'title', {});
      return render(ctx, html(ctx, 'request.ask'), [[btn(t(ctx, 'list.open'), 'o:sl')], [btn(t(ctx, 'request.mine'), 'o:myrq')], [btn(t(ctx, 'btn.home'), 'home')]]);
    case 'rg': {
      const title = (await getForm<{ title?: string }>(db, me, REQUEST_FORM))?.data.title;
      if (!title) throw new AppError('err.expiredButton');
      await createRequest(db, me, { title, region: id });
      await dropForm(db, me, REQUEST_FORM);
      toast(ctx, 'request.sent', {}, true);
      return requests(ctx);
    }
    case 'myrq': return requests(ctx);
    case 'rqx':
      await closeRequest(db, me, id);
      return requests(ctx);
    case 'rqs': return shopRequestList(ctx, Number(id) || 0);
    case 'rq': return requestAnswer(ctx, id);
    case 'rqo': {
      const requestId = (await getForm<{ requestId?: string }>(db, me, REQUEST_FORM))?.data.requestId;
      if (!requestId) throw new AppError('err.expiredButton');
      await answerRequest(db, me, requestId, id);
      await dropForm(db, me, REQUEST_FORM);
      toast(ctx, 'request.answered', {}, true);
      return shopRequestList(ctx, 0);
    }
  }
  if (await growthCallback(ctx, action, id, extra)) return;
  throw new AppError('err.expiredButton');
}

/** Do'kon egasining puli: komissiya qarzi, hisoblar va qaytarilishi kerak bo'lgan to'lovlar. */
async function money(ctx: Ctx) {
  const m = await shopMoney(ctx.deps.db, userId(ctx));
  const rate = m.rate.freeUntil ? html(ctx, 'money.free', { date: formatDate(m.rate.freeUntil), percent: m.rate.next / 100 }) : html(ctx, 'money.rate', { percent: m.rate.bps / 100 });
  const late = m.invoices.filter((i) => i.status === 'ISSUED');
  await render(ctx, [html(ctx, 'money.home', { debt: formatSom(m.debt), current: formatSom(m.current) }), rate, m.refunds.length && html(ctx, 'money.refunds', { count: m.refunds.length })].filter(Boolean).join('\n\n'), [
    ...m.refunds.slice(0, 5).map((r): Row => [btn(`↩️ № ${r.order.code} · ${formatSom(r.amount)}`, `o:s:${r.orderId}`)]),
    ...(late.length ? late : m.invoices).slice(0, 6).map((i): Row => [btn(`🧾 № ${i.number} · ${formatSom(i.amount)} · ${t(ctx, i.status === 'PAID' ? 'money.paid' : 'money.unpaid')}`, `o:inv:${i.id}`)]),
    [webApp(ctx, 'seller/money', 'money.accounts')], [btn(t(ctx, 'btn.back'), 's:more'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function askSale(ctx: Ctx, note = '') {
  await setForm(ctx.deps.db, userId(ctx), SALE_FORM, 'find', {});
  await render(ctx, `${note}${html(ctx, 'sale.ask')}`, [[btn(t(ctx, 'btn.home'), 'home')]]);
}
const offerRows = (items: ShopOffer[], prefix: string): Row[] => items.map((o) => [btn(`${cut(o.book.title, 40)} · ${formatSom(unitPrice(o))} · ${o.quantity}`, `${prefix}:${o.id}`)]);

async function requests(ctx: Ctx) {
  const rows = (await myRequests(ctx.deps.db, userId(ctx))).filter(isOpen).slice(0, 5);
  const lines = rows.map((r, i) => `${i + 1}. <b>${escapeHtml(cut(r.title, 80))}</b>\n${r.answers.length ? r.answers.map((a) => `• ${escapeHtml(a.shop.name)}: ${html(ctx, 'price.som', { price: formatSom(unitPrice(a.offer)) })}`).slice(0, 5).join('\n') : t(ctx, 'request.waiting')}`);
  await render(ctx, rows.length ? `${html(ctx, 'request.mineTitle')}\n\n${lines.join('\n\n')}` : html(ctx, 'request.mineEmpty'), [
    ...rows.flatMap((r, i) => r.answers.slice(0, 5).map((a): Row => [btn(`${i + 1}. ${cut(a.shop.name, 24)} · ${formatSom(unitPrice(a.offer))}`, `b:of:${a.offerId}`)])),
    ...rows.map((r, i): Row => [btn(t(ctx, 'request.close', { n: i + 1 }), `o:rqx:${r.id}`)]),
    [btn(t(ctx, 'request.new'), 'o:ask'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

async function shopRequestList(ctx: Ctx, page: number) {
  const { items, total } = await shopRequests(ctx.deps.db, userId(ctx), page, PAGE);
  await render(ctx, html(ctx, total ? 'request.shopTitle' : 'request.shopEmpty', { count: total }), [
    ...items.map((r) => [btn(`${cut(r.title, 40)} · ${t(ctx, regionKey(r.region))}`, `o:rq:${r.id}`)]), pager('o:rqs', page, PAGE, total), [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

/** Do'kon o'z ro'yxatidan mos kitobni tanlaydi. Ro'yxatda bo'lmasa, avval uni qo'shadi. */
async function requestAnswer(ctx: Ctx, requestId: string, q?: string) {
  const { db } = ctx.deps;
  const { request } = await shopRequest(db, userId(ctx), requestId);
  const tokens = searchTokens(q ?? request.title);
  let found = tokens.length ? (await listShopOffers(db, userId(ctx), 'all', tokens, 0, PAGE)).items : [];
  // Odam "kitob kerak: O'tkan kunlar" deb yozishi mumkin: hamma so'z topilmasa, eng uzuni bo'yicha qidiriladi.
  if (!found.length && tokens.length > 1) found = (await listShopOffers(db, userId(ctx), 'all', [[...tokens].sort((a, b) => b.length - a.length)[0]!], 0, PAGE)).items;
  await setForm(db, userId(ctx), REQUEST_FORM, 'answer', { requestId });
  const details = [t(ctx, regionKey(request.region)), request.condition && t(ctx, `cond.${request.condition}`), request.maxPrice && t(ctx, 'request.upTo', { price: formatSom(request.maxPrice) })].filter(Boolean).join(' · ');
  await render(ctx, `<b>🙋 ${escapeHtml(request.title)}</b>\n${escapeHtml(details)}\n\n${html(ctx, found.length ? 'request.pick' : 'request.pickNone')}`, [
    ...offerRows(found.filter((o) => o.quantity > 0 && o.status === 'ACTIVE'), 'o:rqo'), [btn(t(ctx, 'seller.add'), 's:add')], [btn(t(ctx, 'btn.back'), 'o:rqs:0'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

/** Yozilgan matn yoki rasm ochiq formaga tegishli. */
export async function tradeInput(ctx: Ctx, form: { form: string; step: string; data: unknown }): Promise<void> {
  const { db, config } = ctx.deps;
  const me = userId(ctx);
  const text = ctx.message?.text?.trim() ?? '';
  if (form.form === SALE_FORM) {
    const q = incomingFile(ctx) ? ((await receiveBarcode(ctx)) ?? '') : text;
    const tokens = searchTokens(q);
    const found = tokens.length ? (await listShopOffers(db, me, 'all', tokens, 0, PAGE)).items.filter((o) => o.quantity > 0) : [];
    if (!found.length) return askSale(ctx, `⚠️ ${html(ctx, 'sale.none')}\n\n`);
    return render(ctx, html(ctx, 'sale.pick'), [...offerRows(found, 'o:qso'), [btn(t(ctx, 'btn.back'), 'o:qs'), btn(t(ctx, 'btn.home'), 'home')]]);
  }
  if (form.form === REQUEST_FORM) {
    const { requestId } = form.data as { requestId?: string };
    if (form.step === 'answer' && requestId) return requestAnswer(ctx, requestId, text);
    const title = text.slice(0, 200);
    if (title.length < 2) throw new AppError('err.requestTitle');
    await setForm(db, me, REQUEST_FORM, 'region', { title });
    return render(ctx, html(ctx, 'request.region', { title }), [...grid(REGIONS.map((r) => btn(t(ctx, regionKey(r)), `o:rg:${r}`)), 2), [btn(t(ctx, 'btn.cancel'), 'home')]]);
  }
  if (form.form === QUESTION_FORM) {
    const { id } = form.data as { id: string };
    await (form.step === 'ask' ? askShop : answerQuestion)(db, me, id, text);
    await dropForm(db, me, QUESTION_FORM);
    return render(ctx, html(ctx, 'order.messageSent'), [[...(form.step === 'ask' ? [btn(t(ctx, 'btn.back'), `b:of:${id}`)] : []), btn(t(ctx, 'btn.home'), 'home')]]);
  }
  const data = form.data as OrderForm;
  const step = form.step as Step;
  try {
    if (step === 'message') await sendOrderMessage(db, me, data.id, data.side, text);
    else if (step === 'track') await moveOrder(db, me, data.id, 'SHIPPED', { track: text });
    else if (step === 'code') await moveOrder(db, me, data.id, 'DELIVERED', { code: text });
    else if (step === 'reject') await rejectOrder(db, me, data.id, 'OTHER', text);
    else if (incomingFile(ctx)) await attachReceipt(db, me, data.id, { fileId: (await saveDocument(db, config.UPLOAD_DIR, me, (await receive(ctx))!)).id });
    else await attachReceipt(db, me, data.id, { url: text });
  } catch (error) {
    if (!(error instanceof AppError) || error.status !== 400) throw error;
    return ask(ctx, step, data, error);
  }
  await dropForm(db, me, ORDER_FORM);
  await ctx.reply(html(ctx, step === 'message' ? 'order.messageSent' : 'order.done'), { parse_mode: 'HTML', disable_notification: true });
  await (data.side === 'shop' ? shopOrder : buyerOrder)(ctx, data.id);
}

/** order_ havolasi: yorliqdagi QR kodni do'kon ham, xaridor ham ochadi. */
export async function openOrderLink(ctx: Ctx, id: string): Promise<'buyer' | 'seller'> {
  const mine = await ctx.deps.db.order.count({ where: { id, userId: userId(ctx) } });
  await (mine ? buyerOrder : shopOrder)(ctx, id);
  return mine ? 'buyer' : 'seller';
}
