// Xaridor: kirishsiz ochiq katalog. Bosh menyu to'rtta ish: kitoblar, do'konlar, qidiruv, yordam.
import { aiReady, formatSom, getSettings, myShop, publicOffers, tradeIsOpen } from '@kb/core';
import { type Ctx, html, t } from './context.ts';
import { appButton, btn, cut, pager, render, type Row } from './ui.ts';

const PAGE = 8;

/** Superadmin burchakdagi kichik tugma orqali kiradi; boshqalarga u ko'rinmaydi. */
const isBoss = (ctx: Ctx) => ctx.access.isStaff || ctx.access.user.telegramId === ctx.deps.config.SUPERADMIN_TELEGRAM_ID;

export async function customerHome(ctx: Ctx) {
  const { db } = ctx.deps;
  const [mine, settings, favorites] = await Promise.all([
    myShop(db, ctx.access.user.id), getSettings(db), db.favorite.count({ where: { userId: ctx.access.user.id } }),
  ]);
  // Asosiy to'rt tugmadan tashqari faqat yoqilgan yoki foydalanuvchida bor narsalar chiqadi.
  const ai = aiReady(settings, ctx.deps.ai) && appButton(ctx, 'buyer/ai');
  const trade = tradeIsOpen(settings);
  await render(ctx, html(ctx, 'p.home', { brand: ctx.brand }), [
    [btn(t(ctx, 'p.books'), 'p:books:0'), btn(t(ctx, 'p.shops'), 'b:shops:0')],
    [btn(t(ctx, 'p.search'), 'b:find'), favorites > 0 && btn(t(ctx, 'buyer.favorites'), 'b:favs')],
    trade ? [btn(t(ctx, 'buyer.request'), 'o:ask'), btn(t(ctx, 'buyer.orders'), 'o:lb:0')] : [],
    [ai && { ...ai, text: t(ctx, 'ai.open') }],
    [appButton(ctx, 'buyer')],
    [btn(t(ctx, 'p.help'), 'p:help')],
    [mine ? btn(t(ctx, 'p.myStore'), 'sec:seller') : btn(t(ctx, 'p.storeLogin'), 'm:login')],
    [btn(t(ctx, 'btn.lang'), 'lang'), isBoss(ctx) && btn(t(ctx, 'login.button'), 'sec:admin')],
  ]);
}

/** Barcha faol do'konlardagi bor kitoblar: har do'konning narxi va soni alohida. */
export async function allBooks(ctx: Ctx, page: number) {
  const { items, total } = await publicOffers(ctx.deps.db, page, PAGE);
  if (!total) {
    await render(ctx, html(ctx, 'p.booksEmpty'), [[btn(t(ctx, 'btn.home'), 'home')]]);
    return;
  }
  const lines = items.map((o, i) => html(ctx, 'p.bookLine', {
    n: page * PAGE + i + 1, title: cut(o.book.title, 80), shop: o.shop.name, price: formatSom(o.salePrice ?? o.price), count: o.quantity,
  }));
  const rows: Row[] = items.map((o, i) => [btn(`${page * PAGE + i + 1}. ${cut(o.book.title, 34)}`, `b:of:${o.id}`)]);
  await render(ctx, `${html(ctx, 'p.booksTitle', { count: total })}\n\n${lines.join('\n\n')}`, [
    ...rows, pager('p:books', page, PAGE, total), [btn(t(ctx, 'p.search'), 'b:find'), btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

export async function help(ctx: Ctx) {
  await render(ctx, html(ctx, 'p.helpText'), [[btn(t(ctx, 'btn.home'), 'home')]]);
}

export async function publicCallback(ctx: Ctx, action: string, arg: string) {
  if (action === 'books') return allBooks(ctx, Math.max(0, Number(arg) || 0));
  if (action === 'help') return help(ctx);
  return customerHome(ctx);
}

