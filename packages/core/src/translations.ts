import type { PrismaClient } from '@kb/db';
import { defaults, isTextKey, isValidHtml, type LangCode, placeholders, textKeys } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';

export async function searchTexts(db: PrismaClient, access: Access, lang: LangCode, query: string, page: number, size: number) {
  requirePermission(access, 'texts.edit');
  const rows = await db.translation.findMany({ where: { lang } });
  const overrides = new Map(rows.map((r) => [r.key, r.value]));
  const needle = query.trim().toLowerCase();
  const all = textKeys
    .map((key) => ({ key, value: overrides.get(key) ?? defaults[lang][key], standard: defaults[lang][key], changed: overrides.has(key) }))
    .filter((r) => !needle || r.key.toLowerCase().includes(needle) || r.value.toLowerCase().includes(needle));
  return { items: all.slice(page * size, (page + 1) * size), total: all.length };
}

/** value = null bo'lsa, standart matn tiklanadi. */
export async function saveText(db: PrismaClient, access: Access, lang: LangCode, key: string, value: string | null) {
  requirePermission(access, 'texts.edit');
  if (!isTextKey(key)) throw notFound();
  const standard = defaults[lang][key];
  if (value !== null) {
    const expected = placeholders(standard);
    if (placeholders(value).join() !== expected.join()) throw new AppError('err.placeholders', { list: expected.join(' ') || '—' });
    if (!isValidHtml(value)) throw new AppError('err.html');
  }
  await db.$transaction(async (tx) => {
    const id = { key_lang: { key, lang } };
    const before = (await tx.translation.findUnique({ where: id }))?.value ?? standard;
    const after = value ?? standard;
    if (before === after) return;
    if (after === standard) await tx.translation.deleteMany({ where: { key, lang } });
    else await tx.translation.upsert({ where: id, create: { key, lang, value: after }, update: { value: after } });
    await audit(tx, { actorId: access.user.id, action: 'text.update', entity: 'text', entityId: `${lang}:${key}`, before, after });
  });
}
