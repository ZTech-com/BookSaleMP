import { GrammyError } from 'grammy';
import type { InlineKeyboardButton } from 'grammy/types';
import { type Ctx, t } from './context.ts';
import { chatPhoto } from './files.ts';

export type Row = (InlineKeyboardButton | false | null | undefined)[];

export const btn = (text: string, data: string): InlineKeyboardButton => ({ text, callback_data: data });
export const link = (text: string, url: string): InlineKeyboardButton => ({ text, url });
export const mapUrl = (p: { latitude: number; longitude: number }) => `https://maps.google.com/?q=${p.latitude},${p.longitude}`;

/** Mini App faqat HTTPS manzil bo'lganda ko'rinadi. */
export const appButton = (ctx: Ctx, section: string) =>
  ctx.deps.config.PUBLIC_URL ? { text: t(ctx, 'btn.openApp'), web_app: { url: `${ctx.deps.config.PUBLIC_URL}/app/?s=${section}` } } : null;

export const backHome = (ctx: Ctx, back: string, home: string): Row => [btn(t(ctx, 'btn.back'), back), btn(t(ctx, 'btn.home'), home)];

export function pager(prefix: string, page: number, size: number, total: number): Row {
  const pages = Math.ceil(total / size);
  if (pages <= 1) return [];
  return [
    page > 0 && btn('◀️', `${prefix}:${page - 1}`),
    btn(`${page + 1} / ${pages}`, `${prefix}:${page}`),
    page < pages - 1 && btn('▶️', `${prefix}:${page + 1}`),
  ];
}

const keyboard = (rows: Row[]) => ({
  inline_keyboard: rows.map((r) => r.filter((b): b is InlineKeyboardButton => Boolean(b))).filter((r) => r.length),
});

/** Menyu chatda bitta bo'ladi: tugma bosilsa tahrirlanadi, matn yozilsa eskisi o'chib yangisi chiqadi. */
export async function render(ctx: Ctx, text: string, rows: Row[]): Promise<void> {
  const options = { parse_mode: 'HTML' as const, reply_markup: keyboard(rows), link_preview_options: { is_disabled: true } };
  const { user } = ctx.access;
  const pressed = ctx.callbackQuery?.message;
  if (pressed && 'text' in pressed && pressed.text !== undefined) {
    try {
      await ctx.editMessageText(text, options);
      if (user.menuMessageId !== pressed.message_id) {
        await dropMenu(ctx);
        await remember(ctx, pressed.message_id);
      }
      return;
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
      if (error.description.includes('message is not modified')) return;
      // Xabar juda eski yoki o'chirilgan: yangisini yuboramiz.
    }
  }
  const sent = await ctx.reply(text, options);
  await dropMenu(ctx);
  await remember(ctx, sent.message_id);
}

export async function remember(ctx: Ctx, messageId: number | null) {
  ctx.access.user.menuMessageId = messageId;
  await ctx.deps.db.user.update({ where: { id: ctx.access.user.id }, data: { menuMessageId: messageId } });
}

export async function dropMenu(ctx: Ctx) {
  const { menuMessageId } = ctx.access.user;
  if (menuMessageId) await ctx.api.deleteMessage(ctx.chat!.id, menuMessageId).catch(() => {});
}

/** Pastki klaviaturani olib tashlash uchun xabar kerak, u darhol o'chiriladi. */
export async function removeReplyKeyboard(ctx: Ctx) {
  const sent = await ctx.reply('⌨️', { reply_markup: { remove_keyboard: true }, disable_notification: true });
  await ctx.api.deleteMessage(ctx.chat!.id, sent.message_id).catch(() => {});
}

/** Rasmli karta ham yagona menyu bo'lib turadi. same: shu kartaning o'zi yangilanyapti, rasm qayta yuborilmaydi. */
export async function renderPhoto(ctx: Ctx, imageId: string | null, caption: string, rows: Row[], same = false): Promise<void> {
  const options = { parse_mode: 'HTML' as const, reply_markup: keyboard(rows) };
  const pressed = ctx.callbackQuery?.message;
  if (same && pressed && 'photo' in pressed && pressed.photo) {
    try {
      await ctx.editMessageCaption({ caption, ...options });
      return;
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
      if (error.description.includes('message is not modified')) return;
    }
  }
  const photo = imageId && (await chatPhoto(ctx, imageId));
  if (!photo) return render(ctx, caption, rows);
  const sent = await ctx.replyWithPhoto(photo.media, { caption, ...options });
  await photo.remember(sent.photo?.at(-1)?.file_id);
  await dropMenu(ctx);
  await remember(ctx, sent.message_id);
}

/** Ro'yxatdagi har kitob, do'kon yoki taklif uchun alohida qator. */
export const grid = (buttons: InlineKeyboardButton[], perRow: number): Row[] =>
  Array.from({ length: Math.ceil(buttons.length / perRow) }, (_, i) => buttons.slice(i * perRow, (i + 1) * perRow));

export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
