import { InputFile } from 'grammy';
import {
  acceptQuote, AppError, bonusPage, myShop, BULK_FROM, channelPage, createList, createQuote, dropForm, formatDateTime, formatSom, getList, listToCart, myQuotes, parseList, type Period, PERIODS, readList,
  getSettings, regionKey, REGIONS, requireTrade, shopTrades, setAds, setForm, shopQuotes, shopReport, shopReportExcel, storefront,
} from '@kb/core';
import { escapeHtml } from '@kb/i18n';
import { type Ctx, html, t } from './context.ts';
import { incomingFile, receive } from './files.ts';
import { appButton, btn, cut, grid, link, render, type Row } from './ui.ts';

export const LIST_FORM = 'school_list';
const me = (ctx: Ctx) => ctx.access.user.id;
const homeRow = (ctx: Ctx, back?: string): Row => [back && btn(t(ctx, 'btn.back'), back), btn(t(ctx, 'btn.home'), 'home')].filter(Boolean) as Row;
const toast = (ctx: Ctx, text: string, alert = false) => {
  ctx.toast = { text, alert };
};
const app = (ctx: Ctx, section: string, text: string) => {
  const button = appButton(ctx, section);
  return button && { ...button, text };
};

// ---------- Maktab ro'yxati ----------

async function askList(ctx: Ctx, problem?: AppError) {
  await requireTrade(ctx.deps.db);
  await setForm(ctx.deps.db, me(ctx), LIST_FORM, 'ask', {});
  await render(ctx, `${problem ? `⚠️ ${html(ctx, problem.key, problem.params)}\n\n` : ''}${html(ctx, 'list.ask')}`, [[btn(t(ctx, 'bulk.open'), 'o:mybq')], homeRow(ctx, 'o:ask')]);
}

async function showList(ctx: Ctx, id: string) {
  const { items } = await getList(ctx.deps.db, me(ctx), id);
  const lines = items.map((i, n) => {
    const book = i.options.find((b) => b.id === i.bookId);
    const price = book && book.price !== null ? ` · ${t(ctx, 'price.from', { price: formatSom(book.price) })}` : '';
    return book ? `${n + 1}. ✅ ${escapeHtml(cut(book.title, 60))} × ${i.quantity}${escapeHtml(price)}` : `${n + 1}. ❓ ${escapeHtml(cut(i.text, 60))} × ${i.quantity}`;
  });
  const found = items.filter((i) => i.bookId).length;
  // Telegram xabari 4096 belgidan oshmaydi: qolgani ilovada.
  const shown = lines.slice(0, 35);
  if (lines.length > shown.length) shown.push('…');
  await render(ctx, `${html(ctx, 'list.result', { found, total: items.length })}\n\n${shown.join('\n')}`, [
    found > 0 && [btn(t(ctx, 'list.toCart'), `o:slc:${id}`)], items.some((i) => i.bookId && i.quantity >= BULK_FROM) && [btn(t(ctx, 'bulk.ask'), `o:slq:${id}`)], [app(ctx, `buyer/list/${id}`, t(ctx, 'list.edit'))],
    [btn(t(ctx, 'list.new'), 'o:sl'), btn(t(ctx, 'btn.home'), 'home')],
  ].filter(Boolean) as Row[]);
}

/** Rasm bir necha soniya o'qiladi. Bot shu vaqtda boshqa odamlarga javob berib turishi uchun ish fonda bajariladi. */
export async function listInput(ctx: Ctx): Promise<void> {
  const { db, log } = ctx.deps;
  const work = async () => {
    try {
      const rows = incomingFile(ctx) ? await readList((await receive(ctx))!) : parseList(ctx.message?.text ?? '');
      const id = await createList(db, me(ctx), rows);
      await dropForm(db, me(ctx), LIST_FORM);
      await showList(ctx, id);
    } catch (error) {
      if (!(error instanceof AppError)) log.error({ err: error }, "Ro'yxat o'qilmadi");
      await askList(ctx, error instanceof AppError ? error : new AppError('err.server'));
    }
  };
  if (!incomingFile(ctx)) return work();
  await ctx.reply(html(ctx, 'list.reading'), { parse_mode: 'HTML', disable_notification: true });
  void work().catch((error) => log.error({ err: error }, "Ro'yxat javobi yuborilmadi"));
}

// ---------- Ulgurji narx ----------

async function quotes(ctx: Ctx) {
  const rows = (await myQuotes(ctx.deps.db, me(ctx))).filter((q) => q.open).slice(0, 3);
  const text = rows.map((q, i) => [
    `<b>${i + 1}.</b> ${escapeHtml(q.items.map((x) => `${cut(x.title, 40)} × ${x.quantity}`).slice(0, 5).join(', '))}`,
    ...(q.answers.length ? q.answers.slice(0, 5).map((a) => `🏪 <b>${escapeHtml(a.shop)}</b>: ${html(ctx, 'price.som', { price: formatSom(a.total) })}\n${a.lines.slice(0, 5).map((l) => `• ${escapeHtml(cut(l.title, 40))} × ${l.quantity}: ${formatSom(l.price)}`).join('\n')}${a.note ? `\n💬 ${escapeHtml(cut(a.note, 150))}` : ''}`)
      : [escapeHtml(t(ctx, 'request.waiting'))]),
  ].join('\n'));
  await render(ctx, rows.length ? `${html(ctx, 'bulk.mine')}\n\n${text.join('\n\n')}` : html(ctx, 'bulk.none'), [
    ...rows.flatMap((q, i) => q.answers.slice(0, 5).map((a, n): Row => [btn(`🛒 ${i + 1}. ${cut(a.shop, 24)} · ${formatSom(a.total)}`, `o:bqa:${q.id}:${n}`)])), homeRow(ctx, 'o:sl'),
  ]);
}

async function shopQuote(ctx: Ctx, id: string) {
  const quote = (await shopQuotes(ctx.deps.db, me(ctx))).find((q) => q.id === id);
  if (!quote) throw new AppError('err.requestClosed', {}, 409);
  const lines = quote.items.map((i) => `• ${escapeHtml(cut(i.title, 60))} × ${i.quantity}${i.price === null ? '' : ` · ${formatSom(i.price)} (${i.stock})`}`);
  await render(ctx, `${html(ctx, 'bulk.shopTitle', { region: t(ctx, regionKey(quote.region)) })}\n\n${lines.slice(0, 30).join('\n')}`, [[app(ctx, 'seller/quotes', t(ctx, 'bulk.answer'))], homeRow(ctx)]);
}

// ---------- Bonus ----------

async function bonus(ctx: Ctx) {
  const b = await bonusPage(ctx.deps.db, me(ctx));
  const url = `https://t.me/${ctx.me.username}?start=ref_${me(ctx)}`;
  const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(t(ctx, 'bonus.shareText', { brand: ctx.brand }))}`;
  await render(ctx, [
    html(ctx, 'bonus.balance', { amount: formatSom(b.balance) }), b.open ? html(ctx, 'bonus.rule', { percent: b.bps / 100, max: b.maxBps / 100 }) : html(ctx, 'bonus.off'),
    b.open && b.reward > 0 && html(ctx, 'bonus.invite', { reward: formatSom(b.reward), min: formatSom(b.minOrder), count: b.rewarded }),
  ].filter(Boolean).join('\n\n'), [
    b.open && b.reward > 0 ? [link(t(ctx, 'bonus.inviteButton'), share)] : [], [btn(t(ctx, ctx.access.user.ads ? 'ads.off' : 'ads.on'), ctx.access.user.ads ? 'ads:off:b' : 'ads:on:b')], homeRow(ctx),
  ]);
}

/** Reklama xabari ostidagi tugma: xabarning o'zi joyida qoladi, faqat tugmalari almashadi. */
export async function adsCallback(ctx: Ctx, action: string, from: string) {
  const on = action === 'on';
  await setAds(ctx.deps.db, me(ctx), on);
  ctx.access.user.ads = on;
  toast(ctx, t(ctx, on ? 'ads.onDone' : 'ads.offDone'), true);
  if (from === 'b') return bonus(ctx);
  await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [[btn(t(ctx, on ? 'ads.off' : 'ads.on'), `ads:${on ? 'off' : 'on'}`)]] } }).catch(() => {});
}

// ---------- To'plamlar ----------

export async function collections(ctx: Ctx) {
  const { collections: rows } = await storefront(ctx.deps.db, ctx.lang);
  await render(ctx, html(ctx, rows.length ? 'collections.title' : 'app.empty'), [...rows.map((c) => [btn(cut(c.title, 50), `b:col:${c.id}`)]), homeRow(ctx, 'b:cats')]);
}

/** o: bo'limidagi yangi tugmalar. Tanilmasa, false. */
export async function growthCallback(ctx: Ctx, action: string, id: string, extra: string): Promise<boolean> {
  const { db } = ctx.deps;
  switch (action) {
    case 'sl': await askList(ctx); return true;
    case 'slv': await showList(ctx, id); return true;
    case 'slc': {
      const { added, missing } = await listToCart(db, me(ctx), id);
      await render(ctx, [html(ctx, 'list.added', { count: added }), missing.length && `${html(ctx, 'list.missing')}\n${missing.slice(0, 30).map((m) => `• ${escapeHtml(cut(m, 60))}`).join('\n')}`].filter(Boolean).join('\n\n'), [
        [app(ctx, 'buyer/cart', t(ctx, 'buyer.cart'))], homeRow(ctx, `o:slv:${id}`),
      ]);
      return true;
    }
    case 'slq':
      await getList(db, me(ctx), id);
      await render(ctx, html(ctx, 'bulk.region'), [...grid(REGIONS.map((r) => btn(t(ctx, regionKey(r)), `o:slr:${id}:${r}`)), 2), homeRow(ctx, `o:slv:${id}`)]);
      return true;
    case 'slr':
      await createQuote(db, me(ctx), id, extra);
      toast(ctx, t(ctx, 'bulk.sent'), true);
      await quotes(ctx);
      return true;
    case 'mybq': await quotes(ctx); return true;
    case 'bq': await shopQuote(ctx, id); return true;
    case 'bqa': {
      const answer = (await myQuotes(db, me(ctx))).find((q) => q.id === id)?.answers[Number(extra)];
      if (!answer) throw new AppError('err.requestClosed', {}, 409);
      await acceptQuote(db, me(ctx), id, answer.shopId);
      await render(ctx, html(ctx, 'bulk.accepted', { shop: answer.shop }), [[app(ctx, 'buyer/cart', t(ctx, 'buyer.cart'))], homeRow(ctx)]);
      return true;
    }
    case 'bon': await bonus(ctx); return true;
  }
  return false;
}

// ---------- Do'kon ----------

const isPeriod = (value: string): value is Period => (PERIODS as readonly string[]).includes(value);
async function report(ctx: Ctx, period: Period) {
  const r = await shopReport(ctx.deps.db, me(ctx), period);
  const list = (title: 'report.top' | 'report.idle' | 'report.wanted', rows: string[]) => rows.length > 0 && `${html(ctx, title)}\n${rows.slice(0, 5).map((x) => `• ${escapeHtml(x)}`).join('\n')}`;
  await render(ctx, [
    html(ctx, 'report.text', { period: t(ctx, `report.${period}`), revenue: formatSom(r.revenue), orders: r.orders, average: formatSom(r.average), quick: r.quickSales }),
    html(ctx, 'report.money', { quickRevenue: formatSom(r.quickRevenue), total: formatSom(r.total), stockCount: r.stockCount, stockValue: formatSom(r.stockValue) }),
    list('report.top', r.top.map((b) => `${cut(b.title, 50)}: ${b.count}`)), list('report.idle', r.idle.map((b) => `${cut(b.title, 50)}: ${b.count}`)), list('report.wanted', r.wanted.map((b) => `${cut(b.query, 50)}: ${b.count}`)),
  ].filter(Boolean).join('\n\n'), [
    PERIODS.filter((p) => p !== period).map((p) => btn(t(ctx, `report.${p}`), `s:rep:${p}`)), [btn(t(ctx, 'report.excel'), `s:repx:${period}`), app(ctx, 'seller/report', t(ctx, 'report.full'))], homeRow(ctx, 's:more'),
  ]);
}

async function channel(ctx: Ctx) {
  const { channel: ch, posts } = await channelPage(ctx.deps.db, ctx.deps.texts, me(ctx));
  const connect = link(t(ctx, ch ? 'channel.reconnect' : 'channel.connect'), `https://t.me/${ctx.me.username}?startchannel&admin=post_messages+edit_messages`);
  const next = posts.filter((p) => p.status === 'QUEUED').sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const text = !ch ? html(ctx, 'channel.intro') : [
    html(ctx, ch.lostAt ? 'channel.lost' : ch.enabled ? 'channel.on' : 'channel.paused', { title: ch.title }),
    next.length > 0 && `${html(ctx, 'channel.next')}\n${next.slice(0, 5).map((p) => `• ${formatDateTime(p.dueAt)} · ${escapeHtml(cut(p.title, 50))}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');
  await render(ctx, text, [(!ch || ch.lostAt) && [connect], ch && [app(ctx, 'seller/channel', t(ctx, 'channel.settings'))], homeRow(ctx, 's:more')].filter(Boolean) as Row[]);
}

/** s: bo'limidagi yangi tugmalar. Tanilmasa, false. */
export async function shopGrowthCallback(ctx: Ctx, action: string, arg: string): Promise<boolean> {
  switch (action) {
    case 'more': {
      const mine = await myShop(ctx.deps.db, me(ctx));
      const owner = mine?.role === 'OWNER';
      // Oddiy tarifda pul, aksiya va ulgurji so'rov yo'q: ular PRO da.
      if (mine && owner && !shopTrades(await getSettings(ctx.deps.db), mine.shop)) {
        await render(ctx, `${html(ctx, 'seller.moreTitle')}\n\n${html(ctx, 'plan.basicBot')}`, [
          [btn(t(ctx, 'report.open'), 's:rep:today'), btn(t(ctx, 'channel.manage'), 's:ch')],
          [app(ctx, 'seller/team', t(ctx, 'team.manage')), app(ctx, 'seller/branches', t(ctx, 'branch.manage'))], homeRow(ctx),
        ]);
        return true;
      }
      await render(ctx, html(ctx, 'seller.moreTitle'), owner ? [
        [btn(t(ctx, 'seller.money'), 'o:mon'), btn(t(ctx, 'report.open'), 's:rep:today')], [btn(t(ctx, 'channel.manage'), 's:ch'), app(ctx, 'seller/promos', t(ctx, 'promo.manage'))], [app(ctx, 'seller/quotes', t(ctx, 'bulk.shopOpen'))],
        [app(ctx, 'seller/team', t(ctx, 'team.manage')), app(ctx, 'seller/branches', t(ctx, 'branch.manage'))], [app(ctx, 'seller/api', t(ctx, 'api.manage'))],
        homeRow(ctx),
      ] : [[btn(t(ctx, 'channel.manage'), 's:ch'), app(ctx, 'seller/quotes', t(ctx, 'bulk.shopOpen'))], [app(ctx, 'seller/branches', t(ctx, 'branch.manage'))], homeRow(ctx)]);
      return true;
    }
    case 'ch': await channel(ctx); return true;
    case 'rep': await report(ctx, isPeriod(arg) ? arg : 'today'); return true;
    case 'repx': {
      const period = isPeriod(arg) ? arg : 'today';
      await ctx.replyWithDocument(new InputFile(await shopReportExcel(ctx.deps.db, me(ctx), ctx.deps.texts, ctx.lang, period), `hisobot-${period}.xlsx`), { reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } });
      return true;
    }
  }
  return false;
}
