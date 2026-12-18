// Boshqaruvga kirish loginini o'rnatadi yoki almashtiradi. .env ga faqat xesh yoziladi, login o'zi saqlanmaydi.
// Ishlatish: node scripts/set-admin-login.ts   (login so'raladi)
// O'chirish: .env dagi ADMIN_LOGIN_HASH qatorini bo'shating. Keyin botni qayta ishga tushiring.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { hashAdminLogin } from '../packages/core/src/admin-login.ts';

const file = path.join(import.meta.dirname, '..', '.env');
if (!fs.existsSync(file)) {
  console.error('.env topilmadi: avval npm run init');
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
process.stdout.write('Yangi login (kamida 8 belgi): ');
const login = ((await rl[Symbol.asyncIterator]().next()).value ?? '').trim();
rl.close();
if (login.length < 8 || login.length > 200) {
  console.error("\nLogin 8 dan 200 belgigacha bo'lsin. Hech narsa o'zgarmadi.");
  process.exit(1);
}
const line = `ADMIN_LOGIN_HASH=${hashAdminLogin(login)}`;
const text = fs.readFileSync(file, 'utf8');
const next = /^ADMIN_LOGIN_HASH=.*$/m.test(text) ? text.replace(/^ADMIN_LOGIN_HASH=.*$/m, line) : `${text.replace(/\n?$/, '\n')}\n# Boshqaruv logini xeshi: node scripts/set-admin-login.ts\n${line}\n`;
fs.writeFileSync(file, next);
console.log('\nSaqlandi. Botni qayta ishga tushiring.');
