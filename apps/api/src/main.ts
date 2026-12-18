import fs from 'node:fs';
import { beat, claudeModel, createStorage, detectDown, loadConfig, remoteIsbnSource, staffWith, stopOcr, Texts } from '@kb/core';
import { setupCommands } from './bot/commands.ts';
import { createDb } from '@kb/db';
import { createBot } from './bot/bot.ts';
import type { Deps } from './bot/context.ts';
import { buildServer, loggerOptions } from './server.ts';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const texts = new Texts(db);
await texts.load();

const deps: Deps = {
  db, config, texts, storage: createStorage(config), log: console, ai: config.ANTHROPIC_API_KEY ? claudeModel(config.ANTHROPIC_API_KEY) : null,
  isbn: config.ISBN_LOOKUP === 'on' ? remoteIsbnSource({ googleKey: config.GOOGLE_BOOKS_API_KEY }) : null,
  download: async (filePath) => {
    const res = await fetch(`https://api.telegram.org/file/bot${config.BOT_TOKEN}/${filePath}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Telegram fayl javobi: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
};
const bot = createBot(deps);
await bot.init().catch((error: { error_code?: number }) => {
  const invalid = error.error_code === 401 || error.error_code === 404;
  console.error(invalid ? "BOT_TOKEN noto'g'ri yoki bekor qilingan. @BotFather dan yangisini olib, .env ga yozing." : `Telegramga ulanib bo'lmadi: ${String(error)}`);
  process.exit(1);
});
const app = await buildServer(deps, bot, loggerOptions(config.LOG_LEVEL));
deps.log = app.log;
await app.listen({ host: config.HOST, port: config.PORT });

/** my_chat_member: bot do'kon kanaliga qo'shilgani yoki chiqarilgani. */
const UPDATES = ['message', 'callback_query', 'inline_query', 'my_chat_member'] as const;
if (config.BOT_MODE === 'webhook') {
  await bot.api.setWebhook(`${config.PUBLIC_URL}/telegram/webhook`, {
    secret_token: config.WEBHOOK_SECRET, allowed_updates: UPDATES,
  });
} else {
  void bot.start({ allowed_updates: UPDATES }).catch((error) => {
    app.log.error({ err: error }, "Bot to'xtadi");
    process.exit(1);
  });
}
await setupCommands(bot, deps).catch((err) => app.log.warn({ err }, 'Bot menyusini o‘rnatib bo‘lmadi'));
app.log.info(`@${bot.botInfo.username} ishga tushdi (${config.BOT_MODE})`);

/** Worker to'xtasa, navbat ham ishlamaydi. Shuning uchun xabar superadminga bevosita yuboriladi. */
async function watch() {
  await beat(db, 'api');
  const minutes = await detectDown(db, 'worker');
  if (minutes === null) return;
  const ids = await staffWith(db, 'settings.edit');
  for (const user of await db.user.findMany({ where: { id: { in: ids } } })) {
    const text = texts.html(user.language ?? 'uz', 'notify.serviceDown', { service: 'worker', minutes });
    await bot.api.sendMessage(Number(user.telegramId), text, { parse_mode: 'HTML' }).catch(() => {});
  }
}
const timer = setInterval(() => void watch().catch((err) => app.log.error({ err }, 'Kuzatuv ishlamadi')), 30_000);
await watch();

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  if (bot.isRunning()) await bot.stop();
  await app.close();
  await stopOcr();
  await db.$disconnect();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
