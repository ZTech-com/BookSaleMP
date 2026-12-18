import type { Context } from 'grammy';
import type { FastifyBaseLogger } from 'fastify';
import type { Access, AiModel, Config, IsbnSource, Storage, Texts } from '@kb/core';
import type { PrismaClient } from '@kb/db';
import type { LangCode, Params, TextKey } from '@kb/i18n';

export interface Deps {
  db: PrismaClient;
  config: Config;
  texts: Texts;
  storage: Storage;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  /** Telegram serveridan faylni yuklaydi. Testda almashtiriladi. */
  download: (filePath: string) => Promise<Buffer>;
  /** AI modeli. ANTHROPIC_API_KEY bo'lmasa, null: AI tugmalari ko'rinmaydi. Testda soxta model qo'yiladi. */
  ai: AiModel | null;
  /** Noma'lum ISBN uchun tashqi manba. null: o'chiq. Testda soxta manba qo'yiladi. */
  isbn: IsbnSource | null;
}

export type Ctx = Context & {
  deps: Deps;
  access: Access;
  lang: LangCode;
  brand: string;
  toast?: { text: string; alert: boolean };
};

export const t = (ctx: Ctx, key: TextKey, params?: Params) => ctx.deps.texts.t(ctx.lang, key, params);
export const html = (ctx: Ctx, key: TextKey, params?: Params, raw?: Params) => ctx.deps.texts.html(ctx.lang, key, params, raw);
