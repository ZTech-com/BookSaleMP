import { InputFile } from 'grammy';
import { daysKey, formatDate, formatHours, getSettings, listPublicShops, myShop, notFound, publicShop, regionKey, setSection } from '@kb/core';
import { escapeHtml, langOrder } from '@kb/i18n';
import type { Shop } from '@kb/db';
import { adminHome } from './admin.ts';
import { askLogin, loginRequired } from './login.ts';
import { type Ctx, html, t } from './context.ts';
import { customerHome } from './public.ts';
import { sellerHome } from './seller.ts';
import { askUsername, storeHome } from './store.ts';
import { superHome } from './super.ts';
import { syncMenuButton } from './commands.ts';
import { backHome, btn, link, mapUrl, pager, render } from './ui.ts';

const PAGE = 6;

export async function chooseLanguage(ctx: Ctx) {
  const order = langOrder(ctx.from?.language_code);
  await render(ctx, t(ctx, 'lang.choose'), order.map((l) => [btn(ctx.deps.texts.t(l, 'lang.name'), `lang:${l}`)]));
}

/** Bo'lim tanlash ekrani yo'q: hamma xaridor menyusidan boshlaydi, do'kon egasi "Do'kon kirish" orqali kiradi. */
export const chooseSection = (ctx: Ctx) => customerHome(ctx);

/** Oxirgi tanlangan bo'limning bosh menyusi. */
export async function home(ctx: Ctx) {
  const { lastSection } = ctx.access.user;
  if (lastSection === 'seller' || lastSection === 'buyer' || (lastSection === 'admin' && ctx.access.isStaff)) await syncMenuButton(ctx, lastSection);
  // Superadmin yangi boshqaruvni, boshqa xodimlar (moderator, yordam) o'z huquqlari bo'yicha avvalgi boshqaruvni ko'radi.
  if (lastSection === 'admin' && ctx.access.isStaff) return ctx.access.isSuperadmin ? superHome(ctx) : adminHome(ctx);
  if (lastSection === 'seller' && (await myShop(ctx.deps.db, ctx.access.user.id))) return storeHome(ctx);
  // Ochiq ariza yoqilgan bo'lsa, do'koni yo'q sotuvchi ariza bo'limini ko'radi.
  if (lastSection === 'seller' && (await getSettings(ctx.deps.db)).sellerApply) return sellerHome(ctx);
  return customerHome(ctx);
}

export async function openSection(ctx: Ctx, section: string) {
  if (section === 'admin' && !ctx.access.isStaff && loginRequired(ctx)) return askLogin(ctx);
  if (section !== 'buyer' && section !== 'seller' && !(section === 'admin' && ctx.access.isStaff)) throw notFound();
  // Do'koni yo'q odam sotuvchi bo'limiga emas, login ekraniga tushadi (ochiq ro'yxatdan o'tish yo'q).
  if (section === 'seller' && !(await myShop(ctx.deps.db, ctx.access.user.id)) && !(await getSettings(ctx.deps.db)).sellerApply) return askUsername(ctx);
  await setSection(ctx.deps.db, ctx.access.user.id, section);
  ctx.access.user.lastSection = section;
  await home(ctx);
}


export async function buyerShops(ctx: Ctx, page: number) {
  const { items, total } = await listPublicShops(ctx.deps.db, page, PAGE);
  await render(ctx, total ? html(ctx, 'buyer.shopsTitle', { count: total }) : html(ctx, 'buyer.shopsEmpty'), [
    ...items.map((s) => [btn(s.region ? `${s.name} · ${t(ctx, regionKey(s.region))}` : s.name, `b:shop:${s.id}`)]),
    pager('b:shops', page, PAGE, total),
    [btn(t(ctx, 'btn.home'), 'home')],
  ]);
}

/** Superadmin ochgan do'konda viloyat va xarita bo'lmasligi mumkin: bor ma'lumotgina ko'rsatiladi. */
export const publicShopText = (ctx: Ctx, shop: Shop) =>
  !shop.region ? html(ctx, 'shop.publicSimple', { name: shop.name }, { address: shop.address ? `\n\n📍 ${escapeHtml(shop.address)}` : '' }) : html(ctx, 'shop.public', {
    name: shop.name, region: t(ctx, regionKey(shop.region)), address: shop.address,
    hours: formatHours(shop.opensAt, shop.closesAt), days: t(ctx, daysKey(shop.workDays)),
  });

export async function buyerShop(ctx: Ctx, id: string) {
  const shop = await publicShop(ctx.deps.db, id);
  const branches = await ctx.deps.db.branch.findMany({ where: { shopId: id, isDefault: false, archivedAt: null }, orderBy: { name: 'asc' }, take: 10 });
  const list = branches.map((x) => `📍 ${x.name}: ${t(ctx, regionKey(x.region))}, ${x.address}`).join('\n');
  await render(ctx, publicShopText(ctx, shop) + (list ? `\n\n${html(ctx, 'shop.branches', {}, { list: list.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!) })}` : ''), [[btn(t(ctx, 'shop.books'), `b:sb:${id}`), shop.latitude || shop.longitude ? link(t(ctx, 'shop.map'), mapUrl(shop)) : false], backHome(ctx, 'b:shops:0', 'home')]);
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
