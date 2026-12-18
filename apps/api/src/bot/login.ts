import { activeForm, adminLogin, adminLogout, dropForm, gateStaff, loadAccess, setForm } from '@kb/core';
import { type Ctx, html, t } from './context.ts';
import { chooseSection, openSection } from './menus.ts';
import { btn, render } from './ui.ts';

export const LOGIN_FORM = 'admin_login';

/** .env da ADMIN_LOGIN_HASH bo'lsa, boshqaruvga kirishda login so'raladi. */
export const loginRequired = (ctx: Ctx) => Boolean(ctx.deps.config.ADMIN_LOGIN_HASH);

/** Bazadan yangi huquqlar, login holatini hisobga olib. */
export const freshAccess = async (ctx: Ctx) => gateStaff(await loadAccess(ctx.deps.db, ctx.access.user.id), loginRequired(ctx));

export async function askLogin(ctx: Ctx, problem = '') {
  await setForm(ctx.deps.db, ctx.access.user.id, LOGIN_FORM, 'login', {});
  await render(ctx, `${problem}${html(ctx, 'login.ask')}`, [[btn(t(ctx, 'btn.cancel'), 'sw')]]);
}

/** Login kutilayotgan bo'lsa, xabarni o'zi qayta ishlaydi. Login yozilgan xabar chatdan darhol o'chiriladi. */
export async function loginInput(ctx: Ctx): Promise<boolean> {
  const { db, config } = ctx.deps;
  const userId = ctx.access.user.id;
  if ((await activeForm(db, userId))?.form !== LOGIN_FORM) return false;
  await ctx.deleteMessage().catch(() => {});
  const text = ctx.message?.text;
  if (!text) {
    await askLogin(ctx);
    return true;
  }
  const outcome = await adminLogin(db, userId, text, config.ADMIN_LOGIN_HASH);
  if (outcome.result === 'wrong') {
    await askLogin(ctx, `⚠️ ${html(ctx, 'err.loginWrong', { left: outcome.left })}\n\n`);
    return true;
  }
  await dropForm(db, userId, LOGIN_FORM);
  if (outcome.result === 'locked') {
    await render(ctx, `⛔ ${html(ctx, 'err.loginLocked', { minutes: outcome.minutes })}`, [[btn(t(ctx, 'btn.home'), 'sw')]]);
    return true;
  }
  ctx.access = await freshAccess(ctx);
  await openSection(ctx, 'admin');
  return true;
}

export async function logout(ctx: Ctx) {
  await adminLogout(ctx.deps.db, ctx.access.user.id);
  ctx.access = await freshAccess(ctx);
  ctx.toast = { text: t(ctx, 'login.bye'), alert: false };
  await chooseSection(ctx);
}
