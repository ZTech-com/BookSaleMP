import type { Tx } from '@kb/db';
import { defaults, escapeHtml, fill, isTextKey, type LangCode, type Params, type TextKey } from '@kb/i18n';

const TTL = 15_000;

/** Standart matnlar ustiga superadmin o'zgartirgan matnlarni qo'yadi. */
export class Texts {
  #db: Tx;
  #overrides = new Map<string, string>();
  #loadedAt = 0;

  constructor(db: Tx) {
    this.#db = db;
  }

  async load(force = false): Promise<void> {
    if (!force && Date.now() - this.#loadedAt < TTL) return;
    const rows = await this.#db.translation.findMany();
    this.#overrides = new Map(rows.map((r) => [`${r.lang}:${r.key}`, r.value]));
    this.#loadedAt = Date.now();
  }

  raw(lang: LangCode, key: TextKey): string {
    return this.#overrides.get(`${lang}:${key}`) ?? defaults[lang][key];
  }

  /** Tugma va oddiy matn uchun. */
  t(lang: LangCode, key: TextKey, params?: Params): string {
    return fill(this.raw(lang, key), params);
  }

  /** HTML xabar uchun: params xavfsiz holatga keltiriladi, rawParams tayyor HTML bo'ladi. */
  html(lang: LangCode, key: TextKey, params: Params = {}, rawParams: Params = {}): string {
    const safe = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, escapeHtml(String(v))]));
    return fill(this.raw(lang, key), { ...safe, ...rawParams });
  }

  all(lang: LangCode): Record<string, string> {
    const out: Record<string, string> = { ...defaults[lang] };
    for (const [id, value] of this.#overrides) {
      const key = id.slice(3);
      if (id.startsWith(`${lang}:`) && isTextKey(key)) out[key] = value;
    }
    return out;
  }
}
