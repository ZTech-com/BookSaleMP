// uz.json dagi apostroflarni me'yorlaydi va undan cy.json ni hosil qiladi.
import fs from 'node:fs';
import path from 'node:path';
import { latinToCyrillic } from '../packages/i18n/src/translit.ts';

const dir = path.join(import.meta.dirname, '../packages/i18n/locales');
const uz = JSON.parse(fs.readFileSync(path.join(dir, 'uz.json'), 'utf8')) as Record<string, string>;
const overrides: Record<string, string> = { 'lang.choose': uz['lang.choose']!, 'lang.name': 'Ўзбекча', 'isbn.openlibrary': 'Open Library', 'isbn.google': 'Google Books', 'login.field': 'Логин' };
const fixed: Record<string, string> = {};
const cy: Record<string, string> = {};
for (const [key, value] of Object.entries(uz)) {
  const text = value.replace(/([oOgG])'/g, '$1‘').replace(/'/g, '’');
  fixed[key] = text;
  cy[key] = overrides[key] ?? latinToCyrillic(text);
}
fs.writeFileSync(path.join(dir, 'uz.json'), JSON.stringify(fixed, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'cy.json'), JSON.stringify(cy, null, 2) + '\n');
