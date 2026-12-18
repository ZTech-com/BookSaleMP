import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AppError, BLOCK_CODES, BOOK_LANGS, COMPLAINT_REASONS, formatSom, GRADES, MAX_RESULTS, normalizeBarcode, OFFER_FILTERS, opensToday, parsePrice, searchKey, SORTS, typoScore,
  base32Decode, base32Encode, decrypt, encrypt, loadConfig, matchTotp, parseHours, parseLocation, parsePhone, parseTaxId, PERMISSIONS,
  REGIONS, REJECT_CODES, ROLE_PRESETS, startOfToday, totpAt, verifyInitData,
  statRange,
} from '@kb/core';
import * as contracts from '@kb/contracts';
import { permission } from '@kb/contracts';
import { defaults, isStaffKey, isValidHtml, LANGS, latinToCyrillic, placeholders, textKeys } from '@kb/i18n';
import { BOT_TOKEN, signInitData } from './harness.ts';

describe('matnlar', () => {
  it("ilovadagi har matn kaliti bor, xodim matnlari oddiy odam sahifalarida ishlatilmaydi", () => {
    const dir = path.join(import.meta.dirname, '../apps/miniapp/src');
    const staffOnly = ['admin.tsx', 'admin-trade.tsx', 'admin-finance.tsx', 'admin-growth.tsx', 'moderation.tsx', 'admin-people.tsx'];
    for (const file of fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f))) {
      const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/export const CodeInput[\s\S]*$/, '');
      const keys = [...code.matchAll(/'((?:[a-z]+\.)+\w+)'/g)].map((m) => m[1]!).filter((k) => new Set(textKeys.map((x) => x.split('.')[0])).has(k.split('.')[0]!) && !/\.(tsx?|css)$/.test(k) && !(permission.options as string[]).includes(k));
      for (const key of keys) {
        expect(textKeys, `${file}: ${key}`).toContain(key);
        if (!staffOnly.includes(file)) expect(isStaffKey(key), `${file}: ${key}`).toBe(false);
      }
    }
  });
  it("uch tilda bir xil kalit, belgi va to'g'ri teglar bor", () => {
    for (const lang of LANGS) {
      expect(Object.keys(defaults[lang]).sort()).toEqual([...textKeys].sort());
      for (const key of textKeys) {
        expect(placeholders(defaults[lang][key]), `${lang} ${key}`).toEqual(placeholders(defaults.uz[key]));
        expect(isValidHtml(defaults[lang][key]), `${lang} ${key}`).toBe(true);
      }
    }
  });
  it('tugma ustidagi xabar Telegram chegarasidan (200 belgi) oshmaydi', () => {
    const toasts = textKeys.filter((k) => /^(err|done)\./.test(k) || ['maintenance', 'apply.submitted', 'apply.saved'].includes(k));
    for (const lang of LANGS) for (const key of toasts) expect(defaults[lang][key].length, `${lang} ${key}`).toBeLessThanOrEqual(200);
  });
  it("lotindan kirillga o'giradi", () => {
    expect(latinToCyrillic('O‘tkan kunlar, yo‘l, e’lon, Yer, shoir')).toBe('Ўткан кунлар, йўл, эълон, Ер, шоир');
    expect(latinToCyrillic('<b>{name}</b> tugadi')).toBe('<b>{name}</b> тугади');
  });
});

it("API va core ro'yxatlari bir xil", () => {
  expect(contracts.sort.options).toEqual([...SORTS]);
  expect(contracts.offerFilter.options).toEqual([...OFFER_FILTERS]);
  expect(contracts.blockCode.options).toEqual([...BLOCK_CODES]);
  expect(contracts.complaintReason.options).toEqual([...COMPLAINT_REASONS]);
  expect(contracts.bookLang.options).toEqual([...BOOK_LANGS]);
  expect(contracts.grade.options).toEqual([...GRADES]);
  expect(contracts.permission.options).toEqual([...PERMISSIONS]);
  expect(contracts.rejectCode.options).toEqual([...REJECT_CODES]);
  expect(contracts.inviteRole.options).toEqual(Object.keys(ROLE_PRESETS));
  expect(contracts.REGION_CODES).toEqual(REGIONS);
  expect(contracts.MAX_RESULTS).toBe(MAX_RESULTS);
});

describe('ariza maydonlari', () => {
  it('telefon', () => {
    expect(parsePhone('+998 90 123-45-67')).toBe('+998901234567');
    expect(parsePhone('901234567')).toBe('+998901234567');
    for (const bad of ['12345', '+7 900 123 45 67', 'tel 901234567', '']) expect(() => parsePhone(bad)).toThrow(AppError);
  });
  it('ish vaqti', () => {
    expect(parseHours('9-18')).toEqual({ opensAt: 540, closesAt: 1080 });
    expect(parseHours('09:30 – 24:00')).toEqual({ opensAt: 570, closesAt: 1440 });
    for (const bad of ['18:00-09:00', '9:75-18:00', '10:00-25:00', 'ertalab']) expect(() => parseHours(bad)).toThrow(AppError);
  });
  it('STIR va lokatsiya', () => {
    expect(parseTaxId('301 234 567')).toBe('301234567');
    expect(() => parseTaxId('12345678')).toThrow(AppError);
    expect(parseLocation(41.31, 69.28)).toEqual({ latitude: 41.31, longitude: 69.28 });
    expect(() => parseLocation(55.75, 37.6)).toThrow(AppError);
  });
});

describe('xavfsizlik', () => {
  it('TOTP RFC 6238 namunalariga mos', () => {
    const secret = Buffer.from('12345678901234567890');
    expect(totpAt(secret, 1n)).toBe('287082');
    expect(totpAt(secret, 37037036n)).toBe('081804');
    expect(totpAt(secret, 41152263n)).toBe('005924');
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true);
    expect(matchTotp(secret, '287082', 0n, 59_000)).toBe(1n);
    expect(matchTotp(secret, '287082', 1n, 59_000)).toBeNull();
  });
  it("shifrlangan matn o'zgartirilsa ochilmaydi", () => {
    const key = Buffer.alloc(32, 7);
    const sealed = encrypt('maxfiy', key);
    expect(decrypt(sealed, key)).toBe('maxfiy');
    expect(() => decrypt(sealed, Buffer.alloc(32, 8))).toThrow();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('boshqa').toString('base64url');
    expect(() => decrypt(parts.join('.'), key)).toThrow();
  });
  it('initData: soxta imzo, boshqa bot va eski sana rad etiladi', () => {
    expect(verifyInitData(signInitData(5), BOT_TOKEN).id).toBe(5);
    expect(() => verifyInitData(signInitData(5, 7200), BOT_TOKEN)).toThrow(AppError);
    expect(() => verifyInitData(signInitData(5, 0, `43:${'B'.repeat(35)}`), BOT_TOKEN)).toThrow(AppError);
    expect(() => verifyInitData(signInitData(5).replace('User5', 'User6'), BOT_TOKEN)).toThrow(AppError);
    expect(() => verifyInitData('', BOT_TOKEN)).toThrow(AppError);
  });
  it('sozlama xatosi aniq aytiladi, webhook sirsiz yoqilmaydi', () => {
    const env = {
      DATABASE_URL: 'x', BOT_TOKEN, SUPERADMIN_TELEGRAM_ID: '1000', ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), UPLOAD_DIR: 'u',
    };
    expect(loadConfig(env).BOT_MODE).toBe('polling');
    expect(() => loadConfig({ ...env, BOT_TOKEN: 'x' })).toThrow(/BOT_TOKEN/);
    expect(() => loadConfig({ ...env, BOT_MODE: 'webhook', PUBLIC_URL: 'https://a.uz' })).toThrow(/WEBHOOK_SECRET/);
  });
});

it('kun Toshkent vaqti bilan boshlanadi', () => {
  expect(startOfToday(new Date('2026-12-17T20:00:00Z')).toISOString()).toBe('2026-12-17T19:00:00.000Z');
  expect(startOfToday(new Date('2026-12-17T18:00:00Z')).toISOString()).toBe('2026-12-16T19:00:00.000Z');
});

describe('kitob maydonlari', () => {
  it('narx', () => {
    for (const [text, som] of [['45000', 45_000], ['45 000', 45_000], ['45.000 so‘m', 45_000], ["45 ming so'm", 45_000], ['1 250 000', 1_250_000]] as const)
      expect(parsePrice(text), text).toBe(som * 100);
    for (const bad of ['', '0', '999', '45.5', '-45000', 'arzon', '4500000000']) expect(() => parsePrice(bad), bad).toThrow(AppError);
    expect(formatSom(125_000_000)).toBe('1 250 000');
  });
  it('shtrix-kod tekshiruv raqami bilan', () => {
    expect(normalizeBarcode('ISBN 978-0-306-40615-7')).toBe('9780306406157');
    expect(normalizeBarcode('0-306-40615-2')).toBe('9780306406157');
    expect(normalizeBarcode('080442957X')).toBe('9780804429573');
    for (const bad of ['9780306406158', '0306406153', '12345', 'kitob']) expect(normalizeBarcode(bad), bad).toBeNull();
  });
  it('qidiruv kaliti yozuvga bog‘liq emas', () => {
    for (const [a, b] of [['O‘tkan kunlar', 'Ўткан кунлар'], ['Cho‘lpon', 'Чўлпон'], ['Shum bola', 'Шум бола'], ['Yer', 'Ер'], ['e’lon', 'эълон'], ['Xamsa', 'Ҳамса']])
      expect(searchKey(a!), a).toBe(searchKey(b!));
    expect(typoScore(searchKey('yuldzli tunlar'), searchKey('Yulduzli tunlar Pirimqul Qodirov'))).not.toBeNull();
    expect(typoScore(searchKey('fizika'), searchKey('Kimyo 7-sinf'))).toBeNull();
  });
  it('do‘kon bugun ochiqmi: Toshkent vaqti', () => {
    const shop = { workDays: [5], closesAt: 1080 };
    expect(opensToday(shop, new Date('2026-12-18T12:59:00Z'))).toBe(true);
    expect(opensToday(shop, new Date('2026-12-18T13:00:00Z'))).toBe(false);
    expect(opensToday(shop, new Date('2026-12-17T20:00:00Z'))).toBe(true);
    expect(opensToday(shop, new Date('2026-12-17T10:00:00Z'))).toBe(false);
  });
});

describe('boshqaruv hisoboti davrlari (Toshkent vaqti)', () => {
  // 2026-12-18 01:30 Toshkent = 2026-12-17 20:30 UTC
  const now = new Date('2026-12-17T20:30:00Z');
  const iso = (r: { from: Date; to: Date }) => [r.from.toISOString(), r.to.toISOString()];
  it('bugun, kecha, 7 kun, shu oy, o‘tgan oy, ixtiyoriy oraliq', () => {
    expect(iso(statRange('today', undefined, undefined, now))).toEqual(['2026-12-17T19:00:00.000Z', '2026-12-18T19:00:00.000Z']);
    expect(iso(statRange('yesterday', undefined, undefined, now))).toEqual(['2026-12-16T19:00:00.000Z', '2026-12-17T19:00:00.000Z']);
    expect(iso(statRange('7d', undefined, undefined, now))[0]).toBe('2026-12-11T19:00:00.000Z');
    expect(iso(statRange('month', undefined, undefined, now))[0]).toBe('2026-11-30T19:00:00.000Z');
    expect(iso(statRange('prevMonth', undefined, undefined, now))).toEqual(['2026-10-31T19:00:00.000Z', '2026-11-30T19:00:00.000Z']);
    expect(iso(statRange('custom', '2026-12-01', '2026-12-01', now))).toEqual(['2026-11-30T19:00:00.000Z', '2026-12-01T19:00:00.000Z']);
  });
  it('noto‘g‘ri oraliq rad etiladi', () => {
    expect(() => statRange('custom', '2026-12-05', '2026-12-01', now)).toThrow();
    expect(() => statRange('custom', undefined, '2026-12-01', now)).toThrow();
    expect(() => statRange('custom', '2024-01-01', '2026-12-01', now)).toThrow();
    expect(() => statRange('custom', '2026-13-45', '2026-12-01', now)).toThrow();
  });
});
