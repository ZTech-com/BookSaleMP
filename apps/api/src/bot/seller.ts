import {
  type AppError, currentOffer, daysKey, type Draft, type Field, formatDateTime, formatHours, getDraft, getSettings, isField, isRegion, newOrderCount, openField,
  memberRoleKey, myShop, parseAddress, parseDays, parseHours, parseLocation, parseName, parsePhone, parseTaxId, pauseForms, reasonOf, REGIONS,
  regionKey, removeMember, saveDocument, saveField, startApplication, stepNumber, submitApplication, shopTrades, AppError as Failure,
} from '@kb/core';
import type { Shop, ShopMemberRole } from '@kb/db';
import { escapeHtml, type TextKey } from '@kb/i18n';
import { booksCallback } from './books.ts';
import { type Ctx, html, t } from './context.ts';
import { receive } from './files.ts';
import { shopGrowthCallback } from './growth.ts';
import { publicShopText } from './menus.ts';
import { appButton, btn, dropMenu, remember, removeReplyKeyboard, render, type Row } from './ui.ts';
import { acceptShopKey, askShopKey } from './shop-key.ts';

/** Bosh ekran oxiri: xaridorga to'g'ridan-to'g'ri o'tish va Menyu (unda til va Superadmin). */
const switchRow = (ctx: Ctx): Row => [btn(t(ctx, 'switch.toBuyer'), 'sec:buyer'), btn(t(ctx, 'btn.switch'), 'sw')];

export async function sellerHome(ctx: Ctx) {
  const { db } = ctx.deps;
  const { id } = ctx.access.user;
  await pauseForms(db, id);
  const [mine, draft] = await Promise.all([myShop(db, id), getDraft(db, id)]);
  const shop = mine?.shop ?? null;
  if (mine && mine.role !== 'OWNER') return teamHome(ctx, mine.shop, mine.role);
  if (!shop || (shop.status === 'REJECTED' && draft)) {
    const text = draft ? html(ctx, 'seller.homeDraft', { step: stepNumber(draft.step) }) : html(ctx, 'seller.homeNew');
    // Administrator do'konni tayyorlab parol bergan bo'lsa, ariza to'ldirish shart emas.
    await render(ctx, text, [[btn(t(ctx, draft ? 'seller.continue' : 'seller.apply'), 's:apply')], ...(shop ? [] : [[btn(t(ctx, 'key.enter'), 's:key')]]), switchRow(ctx)]);
    return;
  }
  const reason = reasonOf(shop);
  const params = { name: shop.name, date: formatDateTime(shop.submittedAt), reason: typeof reason === 'string' ? reason : t(ctx, reason.t) };
  const app = [appButton(ctx, 'seller')];
  const trade = shop.status === 'APPROVED' && shopTrades(await getSettings(db), shop);
  // Oddiy tarif: do'kondagi sotuv va hisob-kitob. Onlayn buyurtma, to'lov va aksiya PRO da.
  const sales: Row[] = trade ? [[btn(t(ctx, 'seller.orders', { count: await newOrderCount(db, id) }), 'o:ls:new:0')], [btn(t(ctx, 'seller.sale'), 'o:qs'), btn(t(ctx, 'seller.requests'), 'o:rqs:0')], [btn(t(ctx, 'seller.more'), 's:more')]]
    : shop.status === 'APPROVED' ? [[btn(t(ctx, 'seller.sale'), 'o:qs'), btn(t(ctx, 'report.open'), 's:rep:today')], [btn(t(ctx, 'seller.more'), 's:more')]] : [];
  const books = [btn(t(ctx, 'seller.add'), 's:add'), btn(t(ctx, 'seller.books'), 's:bks:all:0')];
  if (shop.status === 'PENDING') await render(ctx, html(ctx, 'seller.homePending', params), [books, app, switchRow(ctx)]);
  else if (shop.status === 'REJECTED') await render(ctx, html(ctx, 'seller.homeRejected', params), [[btn(t(ctx, 'seller.fix'), 's:apply')], switchRow(ctx)]);
  else if (shop.status === 'SUSPENDED') await render(ctx, html(ctx, 'seller.homeSuspended', params), [app, switchRow(ctx)]);
  else await render(ctx, `${publicShopText(ctx, shop)}\n\n${html(ctx, 'seller.homeApproved', params).split('\n').slice(2).join('\n')}`, [...sales, books, app, switchRow(ctx)]);
}

/** Menejer va sotuvchi: ariza va pul bo'limi yo'q. Sotuvchi faqat buyurtma va do'kondagi sotuvni ko'radi. */
async function teamHome(ctx: Ctx, shop: Shop, role: ShopMemberRole) {
  const { db } = ctx.deps;
  const head = html(ctx, 'team.home', { shop: shop.name, role: t(ctx, memberRoleKey(role)) });
  if (shop.status !== 'APPROVED') {
    await render(ctx, `${head}\n\n${html(ctx, 'team.closed')}`, [switchRow(ctx)]);
    return;
  }
  const trade = shopTrades(await getSettings(db), shop);
  const orders = trade ? [btn(t(ctx, 'seller.orders', { count: await newOrderCount(db, ctx.access.user.id) }), 'o:ls:new:0')] : [];
  const app = [appButton(ctx, 'seller')];
  const leave = [btn(t(ctx, 'team.leave'), 's:leave')];
  if (role === 'CLERK') {
    await render(ctx, head, [orders, [btn(t(ctx, 'seller.sale'), 'o:qs')], app, leave, switchRow(ctx)]);
    return;
  }
  await render(ctx, head, [
    orders, [btn(t(ctx, 'seller.sale'), 'o:qs'), trade && btn(t(ctx, 'seller.requests'), 'o:rqs:0')], [btn(t(ctx, 'seller.add'), 's:add'), btn(t(ctx, 'seller.books'), 's:bks:all:0')],
    [btn(t(ctx, 'seller.more'), 's:more')], app, leave, switchRow(ctx),
  ]);
}

/** Joriy qadam savolini chiqaradi. error bo'lsa, savol ustida nima xatoligi turadi. */
export async function prompt(ctx: Ctx, draft: Draft, error?: AppError) {
  const { step } = draft;
  if (step === 'review') return review(ctx, draft);
  const problem = error ? `⚠️ ${html(ctx, error.key, error.params)}\n\n` : '';
  const text = `${problem}${html(ctx, 'apply.progress', { step: stepNumber(step) })}\n\n${html(ctx, `apply.${step}`)}`;
  const exit = btn(t(ctx, 'apply.saveExit'), 's:exit');
  if (step === 'phone' || step === 'location') {
    const ask = step === 'phone'
      ? { text: t(ctx, 'apply.phoneButton'), request_contact: true as const }
      : { text: t(ctx, 'apply.locationButton'), request_location: true as const };
    const sent = await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: { keyboard: [[ask], [{ text: t(ctx, 'apply.saveExit') }]], resize_keyboard: true, one_time_keyboard: true },
    });
    await dropMenu(ctx);
    await remember(ctx, sent.message_id);
    return;
  }
  const rows: Row[] = [];
  if (step === 'region')
    for (let i = 0; i < REGIONS.length; i += 2) rows.push(REGIONS.slice(i, i + 2).map((r) => btn(t(ctx, regionKey(r)), `s:reg:${r}`)));
  if (step === 'hours') rows.push(['09:00-18:00', '09:00-20:00', '10:00-22:00'].map((h) => btn(h, `s:hrs:${h}`)));
  if (step === 'days') rows.push(...(['all', 'monSat', 'monFri'] as const).map((d) => [btn(t(ctx, `days.${d}`), `s:days:${d}`)]));
  await render(ctx, text, [...rows, [exit]]);
}

async function review(ctx: Ctx, { data }: Draft) {
  const offer = await currentOffer(ctx.deps.db);
  const value: Record<Field, string> = {
    name: data.name!, phone: data.phone!, region: t(ctx, regionKey(data.region!)), address: data.address!,
    location: t(ctx, 'field.attached'), hours: formatHours(data.hours!.opensAt, data.hours!.closesAt),
    days: t(ctx, daysKey(data.days!)), taxId: data.taxId!, certificate: t(ctx, 'field.attached'),
  };
  const fields = Object.keys(value) as Field[];
  const label = (f: Field) => t(ctx, `field.${f}` as TextKey);
  const summary = fields.map((f) => `${escapeHtml(label(f))}: <b>${escapeHtml(value[f])}</b>`).join('\n');
  const edits: Row[] = [];
  for (let i = 0; i < fields.length; i += 3) edits.push(fields.slice(i, i + 3).map((f) => btn(`✏️ ${label(f)}`, `s:edit:${f}`)));
  await render(ctx, html(ctx, offer ? 'apply.review' : 'apply.reviewNoOffer', offer ? { version: offer.version } : {}, { summary }), [
    ...edits,
    [offer && btn(t(ctx, 'apply.offer'), `offer:${offer.version}`)],
    [offer && btn(t(ctx, 'apply.submit'), `s:submit:${offer.version}`)],
    [btn(t(ctx, 'apply.saveExit'), 's:exit')],
  ]);
}

export async function sellerCallback(ctx: Ctx, action: string, arg: string) {
  const { db } = ctx.deps;
  const { id } = ctx.access.user;
  switch (action) {
    case 'key':
      return askShopKey(ctx);
    case 'keyok':
      return acceptShopKey(ctx, Number(arg));
    case 'apply':
      return prompt(ctx, await startApplication(db, id));
    case 'edit':
      if (!isField(arg)) break;
      return prompt(ctx, await openField(db, id, arg));
    case 'reg':
      if (!isRegion(arg)) break;
      return prompt(ctx, await saveField(db, id, 'region', arg));
    case 'hrs':
      return prompt(ctx, await saveField(db, id, 'hours', parseHours(arg)));
    case 'days':
      return prompt(ctx, await saveField(db, id, 'days', parseDays(arg)));
    case 'submit':
      await submitApplication(db, id, Number(arg));
      ctx.toast = { text: t(ctx, 'apply.submitted'), alert: true };
      return sellerHome(ctx);
    case 'exit':
      ctx.toast = { text: t(ctx, 'apply.saved'), alert: false };
      return sellerHome(ctx);
    case 'leave':
      return render(ctx, html(ctx, 'team.leaveAsk'), [[btn(t(ctx, 'team.leaveYes'), 's:leaveok'), btn(t(ctx, 'btn.back'), 'home')]]);
    case 'leaveok':
      await removeMember(db, id, id);
      ctx.toast = { text: t(ctx, 'team.left'), alert: false };
      return sellerHome(ctx);
  }
  if (await shopGrowthCallback(ctx, action, arg)) return;
  if (!(await booksCallback(ctx, action, arg))) throw new Failure('err.expiredButton');
}

/** Ariza to'ldirilayotganda kelgan matn, kontakt, lokatsiya yoki fayl. */
export async function sellerInput(ctx: Ctx, draft: Draft) {
  const { db } = ctx.deps;
  const { id } = ctx.access.user;
  const { step } = draft;
  const usedReplyKeyboard = step === 'phone' || step === 'location';
  if (usedReplyKeyboard && ctx.message?.text === t(ctx, 'apply.saveExit')) {
    await removeReplyKeyboard(ctx);
    return sellerHome(ctx);
  }
  let next: Draft;
  try {
    next = await readStep(ctx, draft);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    return prompt(ctx, (await getDraft(db, id)) ?? draft, error);
  }
  if (usedReplyKeyboard) await removeReplyKeyboard(ctx);
  await prompt(ctx, next);
}

async function readStep(ctx: Ctx, { step }: Draft): Promise<Draft> {
  const { db } = ctx.deps;
  const { id } = ctx.access.user;
  const message = ctx.message!;
  const text = message.text ?? '';
  switch (step) {
    case 'name':
      return saveField(db, id, 'name', parseName(text));
    case 'phone':
      if (message.contact && message.contact.user_id !== ctx.from!.id) throw new Failure('err.phoneForeign');
      return saveField(db, id, 'phone', parsePhone(message.contact?.phone_number ?? text));
    case 'address':
      return saveField(db, id, 'address', parseAddress(text));
    case 'location':
      if (!message.location) throw new Failure('err.locationNeeded');
      return saveField(db, id, 'location', parseLocation(message.location.latitude, message.location.longitude));
    case 'hours':
      return saveField(db, id, 'hours', parseHours(text));
    case 'taxId':
      return saveField(db, id, 'taxId', parseTaxId(text));
    case 'certificate':
      return saveField(db, id, 'certificate', await receiveFile(ctx));
    default:
      throw new Failure('err.useButtons');
  }
}

async function receiveFile(ctx: Ctx): Promise<string> {
  const { db, config } = ctx.deps;
  const body = await receive(ctx);
  if (!body) throw new Failure('err.certificateNeeded');
  return (await saveDocument(db, config.UPLOAD_DIR, ctx.access.user.id, body)).id;
}
