// Botning doimiy menyusi: "/" buyruqlari va chatdagi menyu tugmasi (Mini App ni foydalanuvchi bo'limida ochadi).
import type { Bot } from 'grammy';
import type { TextKey } from '@kb/i18n';
import { type Ctx, type Deps, html, t } from './context.ts';
import { appButton } from './ui.ts';

const COMMANDS = ['start', 'buy', 'sell', 'orders', 'cart', 'lang', 'help'] as const;

/** Telegram ilovasidagi "/" ro'yxati: o'zbekcha (asosiy) va ruscha. */
export async function setupCommands(bot: Bot<Ctx>, deps: Deps) {
  await deps.texts.load();
  const list = (lang: 'uz' | 'ru') => COMMANDS.map((c) => ({ command: c, description: deps.texts.t(lang, `cmd.${c}` as TextKey) }));
  await bot.api.setMyCommands(list('uz'));
  await bot.api.setMyCommands(list('ru'), { language_code: 'ru' });
  if (deps.config.PUBLIC_URL) {
    await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: deps.texts.t('uz', 'cmd.menuButton'), web_app: { url: `${deps.config.PUBLIC_URL}/app/?s=buyer` } } });
    void moveMenuButtons(bot, deps).catch((err) => deps.log?.warn({ err }, 'Menyu tugmalarini yangilab bo‘lmadi'));
  }
}

/**
 * Server yoki manzil almashsa (masalan vaqtinchalik tunneldan doimiy domenga), foydalanuvchilar buni sezmasin:
 * har bir chatdagi eski manzilli menyu tugmasi yangisiga almashtiriladi. Telegram chegarasi uchun sekin, fonda.
 */
async function moveMenuButtons(bot: Bot<Ctx>, deps: Deps) {
  const url = deps.config.PUBLIC_URL!;
  const saved = await deps.db.setting.findUnique({ where: { key: 'publicUrl' } });
  if (saved?.value === url) return;
  await deps.db.setting.upsert({ where: { key: 'publicUrl' }, create: { key: 'publicUrl', value: url }, update: { value: url } });
  if (!saved) return;
  const users = await deps.db.user.findMany({ where: { lastSection: { not: null }, botBlockedAt: null }, select: { telegramId: true, lastSection: true, language: true } });
  for (const u of users) {
    const section = u.lastSection === 'seller' || u.lastSection === 'admin' ? u.lastSection : 'buyer';
    await bot.api.setChatMenuButton({
      chat_id: Number(u.telegramId), menu_button: { type: 'web_app', text: deps.texts.t(u.language ?? 'uz', 'cmd.menuButton'), web_app: { url: `${url}/app/?s=${section}` } },
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Har bir foydalanuvchiga o'z bo'limi: sotuvchida menyu tugmasi do'konni, xaridorda katalogni ochadi. */
const shown = new Map<number, string>();
export async function syncMenuButton(ctx: Ctx, section: string) {
  const chatId = ctx.chat?.id;
  const url = ctx.deps.config.PUBLIC_URL;
  if (!chatId || ctx.chat?.type !== 'private' || !url) return;
  const key = `${section}:${ctx.lang}`;
  if (shown.get(chatId) === key) return;
  shown.set(chatId, key);
  if (shown.size > 50_000) shown.clear();
  await ctx.api.setChatMenuButton({
    chat_id: chatId, menu_button: { type: 'web_app', text: t(ctx, 'cmd.menuButton'), web_app: { url: `${url}/app/?s=${section}` } },
  }).catch(() => shown.delete(chatId));
}

/** Ilovaning bir bo'limini ochadigan tugma bilan qisqa javob. Ilova manzili bo'lmasa, oddiy matn. */
export async function replyWithApp(ctx: Ctx, key: TextKey, section: string) {
  const button = appButton(ctx, section);
  await ctx.reply(html(ctx, key), { parse_mode: 'HTML', ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}) });
}
