import type { Prisma, PrismaClient, Tx } from '@kb/db';
import type { LangCode, Params, TextKey } from '@kb/i18n';
import { formatDate } from './format.ts';
import type { Texts } from './texts.ts';

/** Tarjima qilinadigan qiymat oluvchining tilida, yuborish paytida ochiladi. */
export type NotifyParam = string | number | { t: TextKey } | { date: string };
export interface Notification {
  key: TextKey;
  params?: Record<string, NotifyParam>;
  /** key: tarjima qilinadi. text: kitob nomi kabi tayyor yozuv. */
  buttons?: ({ key: TextKey; data: string } | { text: string; data: string })[];
}
export interface RenderedMessage {
  text: string;
  buttons: { text: string; data: string }[];
}
export type SendMessage = (telegramId: bigint, message: RenderedMessage) => Promise<void>;

/** Bo'sh qiymatlar tashlab yuboriladi: egasi hali kirmagan do'konga xabar yozilmaydi. */
export async function enqueue(tx: Tx, ids: readonly (string | null | undefined)[], payload: Notification): Promise<void> {
  const userIds = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!userIds.length) return;
  await tx.outboxMessage.createMany({
    data: userIds.map((userId) => ({ userId, payload: payload as unknown as Prisma.InputJsonValue })),
  });
}

export function renderNotification(texts: Texts, lang: LangCode, n: Notification): RenderedMessage {
  const params: Params = {};
  for (const [name, value] of Object.entries(n.params ?? {})) {
    if (typeof value !== 'object') params[name] = value;
    else if ('t' in value) params[name] = texts.t(lang, value.t);
    else params[name] = formatDate(new Date(value.date));
  }
  return {
    text: texts.html(lang, n.key, params),
    buttons: (n.buttons ?? []).map((b) => ({ text: 'key' in b ? texts.t(lang, b.key) : b.text, data: b.data })),
  };
}

interface TelegramFailure {
  error_code?: number;
  parameters?: { retry_after?: number };
}

const MAX_ATTEMPTS = 8;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Telegram so'ragan kutish vaqti, soniyada. Boshqa xato bo'lsa, null. */
export const retryAfter = (error: unknown): number | null =>
  (error as TelegramFailure).error_code === 429 ? ((error as TelegramFailure).parameters?.retry_after ?? 5) : null;

/**
 * Telegram limiti sekundiga 30 xabar. Worker yuboradigan hamma xabar shu hisoblagichdan o'tadi va 25 tadan oshmaydi:
 * qolgani botning tugmalarga javobi uchun. 429 kelsa, Telegram aytgan vaqtgacha hech narsa yuborilmaydi.
 */
export class Pace {
  #recent: number[] = [];
  #until = 0;
  #limit: number;
  #now: () => number;
  #sleep: (ms: number) => Promise<void>;

  constructor(limit = 25, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = pause) {
    this.#limit = limit;
    this.#now = now;
    this.#sleep = sleep;
  }

  get held(): boolean {
    return this.#now() < this.#until;
  }
  hold(seconds: number): void {
    this.#until = Math.max(this.#until, this.#now() + (seconds + 1) * 1000);
  }
  async turn(): Promise<void> {
    for (;;) {
      const now = this.#now();
      while (this.#recent.length && this.#recent[0]! <= now - 1000) this.#recent.shift();
      if (this.#recent.length < this.#limit) {
        this.#recent.push(now);
        return;
      }
      await this.#sleep(this.#recent[0]! + 1001 - now);
    }
  }
  /** Yuborishni navbatga qo'yadi va 429 ni eslab qoladi. */
  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.turn();
    try {
      return await work();
    } catch (error) {
      const seconds = retryAfter(error);
      if (seconds !== null) this.hold(seconds);
      throw error;
    }
  }
}

/**
 * Navbatdagi xabarlarni yuboradi. Qator olinganda 1 daqiqaga "band" qilinadi, shuning uchun
 * ikki worker bir xabarni birga olmaydi, worker o'chib qolsa xabar yana navbatga qaytadi.
 */
export async function processOutbox(db: PrismaClient, texts: Texts, send: SendMessage, gapMs = 40): Promise<number> {
  const claimed = await db.$queryRaw<{ id: bigint }[]>`
    UPDATE outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '1 minute'
    WHERE id IN (
      SELECT id FROM outbox
      WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
      ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
    ) RETURNING id`;
  if (!claimed.length) return 0;
  await texts.load();
  const rows = await db.outboxMessage.findMany({
    where: { id: { in: claimed.map((c) => c.id) } }, include: { user: true }, orderBy: { id: 'asc' },
  });
  for (const row of rows) {
    const where = { id: row.id };
    try {
      await send(row.user.telegramId, renderNotification(texts, row.user.language ?? 'uz', row.payload as unknown as Notification));
      await db.outboxMessage.update({ where, data: { sentAt: new Date(), lastError: null } });
    } catch (error) {
      const failure = error as TelegramFailure;
      const lastError = String((error as Error).message ?? error).slice(0, 300);
      if (failure.error_code === 429) {
        const seconds = failure.parameters?.retry_after ?? 5;
        const ids = rows.filter((r) => r.id >= row.id).map((r) => r.id);
        await db.outboxMessage.updateMany({
          where: { id: { in: ids } },
          data: { attempts: { decrement: 1 }, nextAttemptAt: new Date(Date.now() + (seconds + 1) * 1000), lastError },
        });
        return claimed.length;
      }
      const blocked = failure.error_code === 403;
      const dead = blocked || failure.error_code === 400 || row.attempts >= MAX_ATTEMPTS;
      await db.outboxMessage.update({
        where,
        data: dead
          ? { failedAt: new Date(), lastError }
          : { nextAttemptAt: new Date(Date.now() + 5000 * 2 ** row.attempts), lastError },
      });
      if (blocked) await db.user.update({ where: { id: row.userId }, data: { botBlockedAt: new Date() } });
    }
    if (gapMs) await pause(gapMs);
  }
  return claimed.length;
}
