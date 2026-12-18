import { InputFile } from 'grammy';
import { aiReady, daysKey, formatDate, formatHours, getSettings, listPublicShops, notFound, publicShop, regionKey, setSection, tradeIsOpen } from '@kb/core';
import type { Shop } from '@kb/db';
import { langOrder } from '@kb/i18n';
import { adminHome } from './admin.ts';
import { askLogin, loginRequired } from './login.ts';
import { type Ctx, html, t } from './context.ts';
import { sellerHome } from './seller.ts';
import { syncMenuButton } from './commands.ts';
import { appButton, backHome, btn, link, mapUrl, pager, render } from './ui.ts';

const PAGE = 6;

export async function chooseLanguage(ctx: Ctx) {
  const order = langOrder(ctx.from?.language_code);
  await render(ctx, t(ctx, 'lang.choose'), order.map((l) => [btn(ctx.deps.texts.t(l, 'lang.name'), `lang:${l}`)]));
}

export async function chooseSection(ctx: Ctx) {
  await render(ctx, html(ctx, 'section.choose', { brand: ctx.brand }), [
    [btn(t(ctx, 'section.buyer'), 'sec:buyer')],
    [btn(t(ctx, 'section.seller'), 'sec:seller')],
    // Boshqaruv kichik tugma bo'lib burchakda. Login yoqiq bo'lsa hammaga ko'rinadi, lekin kirish faqat xodimga ochiladi.
    [btn(t(ctx, 'btn.lang'), 'lang'), (ctx.access.isStaff || loginRequired(ctx)) && btn(t(ctx, 'login.button'), 'sec:admin')],
  ]);
}

/** Oxirgi tanlangan bo'limning bosh menyusi. */
export async function home(ctx: Ctx) {
  const { lastSection } = ctx.access.user;
  if (lastSection === 'seller' || lastSection === 'buyer' || (lastSection === 'admin' && ctx.access.isStaff)) await syncMenuButton(ctx, lastSection);
  if (lastSection === 'admin' && ctx.access.isStaff) return adminHome(ctx);
  if (lastSection === 'seller') return sellerHome(ctx);
  if (lastSection === 'buyer') return buyerHome(ctx);
  return chooseSection(ctx);
}

export async function openSection(ctx: Ctx, section: string) {
  if (section === 'admin' && !ctx.access.isStaff && loginRequired(ctx)) return askLogin(ctx);
  if (section !== 'buyer' && section !== 'seller' && !(section === 'admin' && ctx.access.isStaff)) throw notFound();
  await setSection(ctx.deps.db, ctx.access.user.id, section);
  ctx.access.user.lastSection = section;
  await home(ctx);
}

async function buyerHome(ctx: Ctx) {
  const settings = await getSettings(ctx.deps.db);
  const trade = tradeIsOpen(settings);
  const ai = aiReady(settings, ctx.deps.ai) && appButton(ctx, 'buyer/ai');
  await render(ctx, html(ctx, 'buyer.home'), [
    [btn(t(ctx, 'buyer.search'), 'b:find'), btn(t(ctx, 'buyer.catalog'), 'b:cats')],
    [btn(t(ctx, 'buyer.favorites'), 'b:favs'), btn(t(ctx, 'buyer.shops'), 'b:shops:0')],
    trade ? [btn(t(ctx, 'buyer.request'), 'o:ask'), btn(t(ctx, 'buyer.orders'), 'o:lb:0')] : [],
    [appButton(ctx, 'buyer')],
    [ai && { ...ai, text: t(ctx, 'ai.open') }],
    [btn(t(ctx, 'switch.toSeller'), 'sec:seller'), btn(t(ctx, 'btn.switch'), 'sw')],
  ]);
}

export async function buyerShops(ctx: Ctx, page: number) {
  const { items, total } = await listPublicShops(ctx.deps.db, page, PAGE);
  await render(ctx, total ? html(ctx, 'buyer.shopsTitle', { count: total }) : html(ctx, 'buyer.shopsEmpty'), [
    ...items.map((s) => [btn(`${s.name} · ${t(ctx, regionKey(s.region))}`, `b:shop:${s.id}`)]),
    pager('b:shops', page, PAGE, total),
    [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

export const publicShopText = (ctx: Ctx, shop: Shop) =>
  html(ctx, 'shop.public', {
    name: shop.name, region: t(ctx, regionKey(shop.region)), address: shop.address,
    hours: formatHours(shop.opensAt, shop.closesAt), days: t(ctx, daysKey(shop.workDays)),
  });

export async function buyerShop(ctx: Ctx, id: string) {
  const shop = await publicShop(ctx.deps.db, id);
  const branches = await ctx.deps.db.branch.findMany({ where: { shopId: id, isDefault: false, archivedAt: null }, orderBy: { name: 'asc' }, take: 10 });
  const list = branches.map((x) => `📍 ${x.name}: ${t(ctx, regionKey(x.region))}, ${x.address}`).join('\n');
  await render(ctx, publicShopText(ctx, shop) + (list ? `\n\n${html(ctx, 'shop.branches', {}, { list: list.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!) })}` : ''), [[btn(t(ctx, 'shop.books'), `b:sb:${id}`), link(t(ctx, 'shop.map'), mapUrl(shop))], backHome(ctx, 'b:shops:0', 'home')]);
}

/** Oferta alohida xabar bo'lib chiqadi, menyu joyida qoladi. Uzun matn fayl qilib yuboriladi. */
export async function showOffer(ctx: Ctx, version: number) {
  const offer = await ctx.deps.db.policyVersion.findUnique({ where: { kind_version: { kind: 'SELLER_OFFER', version } } });
  if (!offer) throw notFound();
  const body = (offer.body as Record<string, string>)[ctx.lang] ?? '';
  const title = html(ctx, 'offer.title', { version, date: formatDate(offer.effectiveAt) });
  const options = { parse_mode: 'HTML' as const, reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } };
  if (body.length <= 3500) await ctx.reply(`${title}\n\n${body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`, options);
  else await ctx.replyWithDocument(new InputFile(Buffer.from(`﻿${body}`), `oferta-${version}.txt`), { ...options, caption: title });
}
