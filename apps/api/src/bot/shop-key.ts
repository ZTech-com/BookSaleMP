// Sotuvchi botda: "Kitob sotaman" → "Parol bilan kirish" → parol → oferta → do'kon ochiladi.
import { activeForm, checkShopKey, currentOffer, dropForm, getForm, redeemShopKey, setForm, SHOP_KEY_FORM } from '@kb/core';
import { type Ctx, html, t } from './context.ts';
import { sellerHome } from './seller.ts';
import { btn, render } from './ui.ts';

export async function askShopKey(ctx: Ctx, problem = '') {
  await setForm(ctx.deps.db, ctx.access.user.id, SHOP_KEY_FORM, 'password', {});
  await render(ctx, `${problem}${html(ctx, 'key.ask')}`, [[btn(t(ctx, 'btn.cancel'), 'home')]]);
}

/** Parol kutilayotgan bo'lsa, xabarni o'zi qayta ishlaydi. Parol yozilgan xabar chatdan darhol o'chiriladi. */
export async function shopKeyInput(ctx: Ctx): Promise<boolean> {
  const { db } = ctx.deps;
  const userId = ctx.access.user.id;
  const form = await activeForm(db, userId);
  if (form?.form !== SHOP_KEY_FORM || form.step !== 'password') return false;
  await ctx.deleteMessage().catch(() => {});
  const text = ctx.message?.text;
  if (!text) {
    await askShopKey(ctx);
    return true;
  }
  const check = await checkShopKey(db, userId, text);
  if (check.result === 'wrong') {
    await askShopKey(ctx, `⚠️ ${html(ctx, 'err.shopKeyWrong', { left: check.left })}\n\n`);
    return true;
  }
  if (check.result !== 'ok') {
    await dropForm(db, userId, SHOP_KEY_FORM);
    const message = check.result === 'locked' ? html(ctx, 'err.loginLocked', { minutes: check.minutes }) : html(ctx, 'err.shopExists');
    await render(ctx, `⛔ ${message}`, [[btn(t(ctx, 'btn.home'), 'home')]]);
    return true;
  }
  const offer = await currentOffer(db);
  if (!offer) {
    await dropForm(db, userId, SHOP_KEY_FORM);
    await render(ctx, `⛔ ${html(ctx, 'err.noOffer')}`, [[btn(t(ctx, 'btn.home'), 'home')]]);
    return true;
  }
  await setForm(db, userId, SHOP_KEY_FORM, 'offer', { keyId: check.key.id });
  await render(ctx, html(ctx, 'key.offer', { name: check.key.name, address: check.key.address }), [
    [btn(t(ctx, 'apply.offer'), `offer:${offer.version}`)],
    [btn(t(ctx, 'key.accept'), `s:keyok:${offer.version}`)],
    [btn(t(ctx, 'btn.cancel'), 'home')],
  ]);
  return true;
}

export async function acceptShopKey(ctx: Ctx, version: number) {
  const { db } = ctx.deps;
  const userId = ctx.access.user.id;
  const form = await getForm<{ keyId?: string }>(db, userId, SHOP_KEY_FORM);
  if (form?.step !== 'offer' || !form.data.keyId) return askShopKey(ctx);
  await redeemShopKey(db, userId, form.data.keyId, version);
  await dropForm(db, userId, SHOP_KEY_FORM);
  await ctx.answerCallbackQuery({ text: t(ctx, 'key.opened'), show_alert: true }).catch(() => {});
  await sellerHome(ctx);
}
