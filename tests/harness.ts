import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Message, Update } from 'grammy/types';
import sharp from 'sharp';
import { inject } from 'vitest';
import { type AiRequest, type IsbnFound, createStorage, loadConfig, processOutbox, Texts } from '@kb/core';
import { createDb, type PrismaClient } from '@kb/db';
import { createBot } from '../apps/api/src/bot/bot.ts';
import type { Deps } from '../apps/api/src/bot/context.ts';
import { buildServer } from '../apps/api/src/server.ts';
import { barcodePhoto } from './harness-files.ts';

export const SUPERADMIN = 1000;
export const BOT_TOKEN = `42:${'A'.repeat(35)}`;

export interface Sent {
  method: string;
  payload: Record<string, any>;
}

export interface World {
  db: PrismaClient;
  app: FastifyInstance;
  deps: Deps;
  sent: Sent[];
  /** Telegramga yuborilgan fayllar: file_id bo'yicha. */
  files: Map<string, Buffer>;
  person(id: number, lang?: string): Person;
  deliver(): Promise<void>;
  request(token: string | null, method: string, url: string, body?: unknown): Promise<{ status: number; body: any }>;
  login(id: number): Promise<string>;
  /** Faylni ilovadagidek yuklaydi. */
  upload(token: string | null, url: string, file: Buffer): Promise<{ status: number; body: any }>;
  /** Tasdiqlangan do'kon va uning egasi. */
  shop(id: number, name?: string): Promise<{ id: string; owner: Person; token: string }>;
  category: string;
  /** Soxta AI modelining navbatdagi javoblari. Bo'sh bo'lsa, model rad etgandek null qaytaradi. */
  ai: { replies: unknown[]; calls: AiRequest[] };
  /** Soxta ISBN manbasi: books da bori topiladi, down bo'lsa xato beradi. */
  isbn: { books: Map<string, IsbnFound>; calls: string[]; down: boolean };
  close(): Promise<void>;
}

const TABLES = `broadcast_recipients, broadcasts, banners, collection_books, collections, traffic_sources, book_stats, promo_uses, promo_codes, promotions, bonus_entries, referrals, post_visits, channel_posts, shop_channels, school_lists, bulk_answers, bulk_quotes,
  reconciliations, commission_entries, invoices, refunds, payment_events, payments, shop_payment_accounts, questions, cart_items, addresses, delivery_tariffs, order_groups, orders, order_items, order_status_history, order_messages, disputes, reviews, book_requests, request_offers, images, authors, publishers, books, book_aliases, book_authors, offers, offer_images, stock, stock_movements, favorites, complaints,
  book_imports, search_logs, shop_invites, ai_usage, api_tokens, fraud_signals, users, user_roles, staff_permissions, staff_invites, sessions, totp_secrets, shops, shop_members, branches, shop_documents,
  stored_files, form_drafts, policy_versions, consents, settings, translations, outbox, processed_updates, heartbeats, isbn_metadata, shop_keys, shop_notes, audit_logs`;

export async function createWorld(env: Record<string, string> = {}): Promise<World> {
  const db = createDb(inject('databaseUrl'));
  // Jurnal himoyasi faqat testlar orasidagi tozalash uchun o'chiriladi.
  await db.$executeRawUnsafe('ALTER TABLE audit_logs DISABLE TRIGGER ALL');
  await db.$executeRawUnsafe(`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
  await db.$executeRawUnsafe('ALTER TABLE audit_logs ENABLE TRIGGER ALL');
  // Eski sinovlar botdagi ochiq arizadan foydalanadi. Haqiqiy standart (o'chiq) store.test.ts da alohida tekshiriladi.
  await db.setting.create({ data: { key: 'sellerApply', value: true } });

  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kitobbor-files-'));
  const config = loadConfig({
    NODE_ENV: 'test', DATABASE_URL: inject('databaseUrl'), BOT_TOKEN, SUPERADMIN_TELEGRAM_ID: String(SUPERADMIN),
    ENCRYPTION_KEY: randomBytes(32).toString('base64'), UPLOAD_DIR: uploadDir, ...env,
  });
  const photo = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
  const files = new Map<string, Buffer>();
  const aiState: World['ai'] = { replies: [], calls: [] };
  const isbnState: World['isbn'] = { books: new Map(), calls: [], down: false };
  const deps: Deps = {
    db, config, texts: new Texts(db), storage: createStorage(config),
    log: { info() {}, warn() {}, error: (...args: unknown[]) => console.error(...args) },
    ai: { run: async (request: AiRequest) => { aiState.calls.push(request); return { json: aiState.replies.shift() ?? null, inputTokens: 2000, outputTokens: 400 }; } },
    isbn: async (code) => {
      isbnState.calls.push(code);
      if (isbnState.down) throw new Error('manba ishlamayapti');
      return isbnState.books.get(code) ?? null;
    },
    download: async (file) => (file === 'bad' ? Buffer.from('#!/bin/sh') : file.startsWith('code') ? barcodePhoto(file.slice(4)) : files.get(file) ?? photo),
  };
  const sent: Sent[] = [];
  let messageId = 100;
  const bot = createBot(deps, {
    id: 42, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: false, can_read_all_group_messages: false,
    supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false,
  } as never);
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Sent['payload'] });
    const p = payload as Sent['payload'];
    let result: unknown = true;
    if (method.startsWith('send')) result = { message_id: ++messageId, chat: { id: p['chat_id'], type: 'private' }, date: 0, text: p['text'] };
    if (method === 'sendPhoto') (result as { photo?: object[] }).photo = [{ file_id: `sent-${messageId}`, file_unique_id: 'x', width: 1, height: 1 }];
    if (method === 'getFile') result = { file_id: p['file_id'], file_path: p['file_id'] };
    return { ok: true, result } as never;
  });
  const app = await buildServer(deps, bot);
  let updateId = 1;

  const person = (id: number, lang = 'uz') => new Person(id, lang, async (update) => {
    const start = sent.length;
    await bot.handleUpdate({ update_id: updateId++, ...update } as Update);
    return sent.slice(start);
  });

  const request: World['request'] = async (token, method, url, body) => {
    const res = await app.inject({
      method: method as 'GET', url, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}), ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.rawPayload };
  };
  const login = async (id: number): Promise<string> => (await request(null, 'POST', '/api/auth', { initData: signInitData(id) })).body.token;
  return {
    db, app, deps, sent, person, request, files, ai: aiState, isbn: isbnState,
    deliver: async () => {
      while (await processOutbox(db, deps.texts, async (chat, m) => {
        sent.push({ method: 'sendMessage', payload: { chat_id: Number(chat), text: m.text, buttons: m.buttons } });
      }, 0));
    },
    login,
    category: 'fiction',
    upload: async (token, url, file) => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(file)]), 'fayl');
      const encoded = new Response(form);
      const res = await app.inject({
        method: 'POST', url, payload: Buffer.from(await encoded.arrayBuffer()),
        headers: { 'content-type': encoded.headers.get('content-type')!, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
      return { status: res.statusCode, body: res.json() };
    },
    shop: async (id, name = `Do'kon ${id}`) => {
      const owner = person(id);
      await owner.write('/start');
      const user = await db.user.findUniqueOrThrow({ where: { telegramId: BigInt(id) } });
      await db.user.update({ where: { id: user.id }, data: { language: 'uz' } });
      const place = { region: 'TAS', address: 'Navoiy ko‘chasi 5', latitude: 41.3, longitude: 69.2 };
      const shop = await db.shop.create({
        data: {
          ...place, ownerId: user.id, name, phone: `+9989012${String(id).padStart(5, '0')}`, opensAt: 0, closesAt: 1440, workDays: [1, 2, 3, 4, 5, 6, 7], taxId: '301234567',
          // Sinovlarda savdo ochiq bo'lishi uchun PRO. Oddiy tarif alohida sinaladi.
          status: 'APPROVED', plan: 'PRO', members: { create: { userId: user.id, role: 'OWNER' } }, branches: { create: { ...place, name, isDefault: true } },
        },
      });
      await owner.write('/start seller');
      return { id: shop.id, owner, token: await login(id) };
    },
    close: async () => {
      await app.close();
      await db.$disconnect();
      fs.rmSync(uploadDir, { recursive: true, force: true });
    },
  };
}

export function signInitData(id: number, ageSeconds = 0, botToken = BOT_TOKEN): string {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - ageSeconds), query_id: 'q', user: JSON.stringify({ id, first_name: `User${id}` }),
  });
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

/** Telegramdagi odamni taqlid qiladi: yozadi, ekrandagi tugmani bosadi. */
export class Person {
  screen = '';
  buttons: { text: string; data?: string; url?: string }[] = [];
  toast = '';
  photo = false;
  #send: (update: Partial<Update>) => Promise<Sent[]>;
  #from: { id: number; is_bot: false; first_name: string; language_code: string };
  #messageId = 1;

  constructor(id: number, lang: string, send: (update: Partial<Update>) => Promise<Sent[]>) {
    this.#send = send;
    this.#from = { id, is_bot: false, first_name: `User${id}`, language_code: lang };
  }

  get id() {
    return this.#from.id;
  }

  #read(calls: Sent[]): Sent[] {
    this.toast = '';
    for (const { method, payload } of calls) {
      if (method === 'answerCallbackQuery') this.toast = payload['text'] ?? '';
      if (['sendMessage', 'editMessageText', 'sendPhoto', 'editMessageCaption'].includes(method) && !payload['reply_markup']?.remove_keyboard && !payload['protect_content']) {
        this.screen = payload['text'] ?? payload['caption'] ?? '';
        this.photo = method === 'sendPhoto' || method === 'editMessageCaption';
        this.buttons = (payload['reply_markup']?.inline_keyboard ?? []).flat()
          .map((b: any) => ({ text: b.text, data: b.callback_data, url: b.url }));
      }
    }
    return calls;
  }

  /** Tayyor update: masalan, bot kanalga qo'shilgani. */
  raw(update: Partial<Update>) {
    return this.#send(update);
  }

  async message(content: Partial<Message>) {
    const chat = { id: this.id, type: 'private' as const, first_name: this.#from.first_name };
    return this.#read(await this.#send({ message: { message_id: ++this.#messageId, date: 0, chat, from: this.#from, ...content } as Message } as Partial<Update>));
  }

  write(text: string) {
    const command = /^\/\w+/.exec(text)?.[0];
    return this.message({ text, ...(command ? { entities: [{ type: 'bot_command', offset: 0, length: command.length }] } : {}) } as Partial<Message>);
  }

  inline(query: string) {
    return this.#send({ inline_query: { id: '1', from: this.#from, query, offset: '' } } as unknown as Partial<Update>);
  }

  async press(data: string) {
    const chat = { id: this.id, type: 'private' as const, first_name: this.#from.first_name };
    const content = this.photo ? { photo: [{ file_id: 'x', file_unique_id: 'x', width: 1, height: 1 }], caption: this.screen } : { text: this.screen || 'x' };
    const message = { message_id: 50, date: 1, chat, ...content };
    return this.#read(await this.#send({ callback_query: { id: '1', from: this.#from, chat_instance: '1', data, message } } as unknown as Partial<Update>));
  }

  /** Faqat ekranda haqiqatan bor tugmani bosadi. */
  tap(label: string) {
    const button = this.buttons.find((b) => b.data && b.text.includes(label));
    if (!button) throw new Error(`"${label}" tugmasi ekranda yo'q: ${this.buttons.map((b) => b.text).join(' | ')}\n${this.screen}`);
    return this.press(button.data!);
  }
}
