import fs from 'node:fs';
import { Api } from 'grammy';
import {
  adSender, beat, channelSender, cleanup, dailyReports, createStorage, detectDown, disputeTimers, enqueue, getSettings, loadConfig, issueInvoices, moderationDigest, notifier, orderTimers, Pace, paymentTimers, processBroadcast, processImports, processOutbox, reconcile, removeUnusedImages, requestTimers, scanFraud, runChannels, staffWith, stockDigest, Texts, warnExpiringDocuments, watchPrices,
} from '@kb/core';
import { createDb } from '@kb/db';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
const storage = createStorage(config);
const db = createDb(config.DATABASE_URL);
const texts = new Texts(db);
const api = new Api(config.BOT_TOKEN);
const log = (level: 'info' | 'error', message: string, error?: unknown) =>
  console[level](JSON.stringify({ level, time: new Date().toISOString(), service: 'worker', message, ...(error ? { error: String(error) } : {}) }));

// Xabarnoma, kanal posti va reklama bitta hisoblagichdan o'tadi: birgalikda ham Telegram limitidan oshmaydi.
const pace = new Pace();
const notify = notifier(api);
const send: typeof notify = (telegramId, message) => pace.run(() => notify(telegramId, message));
const channel = channelSender(api);
const channels: typeof channel = { send: (...args) => pace.run(() => channel.send(...args)), setButton: (...args) => pace.run(() => channel.setButton(...args)) };
let username = '';

async function minute() {
  await beat(db, 'worker');
  const minutes = await detectDown(db, 'api');
  if (minutes !== null) {
    await enqueue(db, await staffWith(db, 'settings.edit'), { key: 'notify.serviceDown', params: { service: 'api', minutes } });
  }
}
async function trade() {
  await orderTimers(db);
  await paymentTimers(db);
  await disputeTimers(db);
  await requestTimers(db);
}
async function growth() {
  await dailyReports(db);
  if (pace.held) return;
  username ||= (await api.getMe()).username ?? '';
  await runChannels(db, texts, storage, channels, username);
}
async function prices() {
  await watchPrices(db);
}
async function hour() {
  await warnExpiringDocuments(db, (await getSettings(db)).docsWarnDays);
  await moderationDigest(db);
  await stockDigest(db);
  await cleanup(db);
  await removeUnusedImages(db, storage);
  await issueInvoices(db);
  await reconcile(db, config.ENCRYPTION_KEY);
  await scanFraud(db);
}

const jobs = [
  { run: minute, every: 30_000, next: 0 },
  { run: trade, every: 30_000, next: 0 },
  { run: growth, every: 60_000, next: 0 },
  { run: prices, every: 600_000, next: 0 },
  { run: hour, every: 3_600_000, next: 0 },
];
let running = true;
const stop = () => {
  running = false;
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
log('info', 'worker ishga tushdi');

while (running) {
  let busy = false;
  try {
    for (const job of jobs) {
      if (Date.now() < job.next) continue;
      job.next = Date.now() + job.every;
      await job.run();
    }
    // Buyurtma xabari reklamadan oldin ketadi. Telegram kutishni so'rasa, ikkalasi ham kutadi.
    const sent = pace.held ? 0 : await processOutbox(db, texts, send);
    busy = (await processImports(db)) || sent > 0;
    busy = (await processBroadcast(db, texts, storage, adSender(api), pace)) || busy;
  } catch (error) {
    log('error', 'Navbat xatosi', error);
    await new Promise((r) => setTimeout(r, 5000));
  }
  if (!busy) await new Promise((r) => setTimeout(r, 1000));
}
await db.$disconnect();
