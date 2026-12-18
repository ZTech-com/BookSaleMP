// .env faylini yaratadi. Mavjud qiymatlarga tegmaydi, faqat bo'sh sirlarni to'ldiradi.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const target = path.join(root, '.env');
let text = fs.readFileSync(fs.existsSync(target) ? target : path.join(root, '.env.example'), 'utf8');
const fill = (name: string, value: string) => {
  text = text.replace(new RegExp(`^${name}=[ \\t]*$`, 'm'), `${name}=${value}`);
};
fill('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
fill('WEBHOOK_SECRET', randomBytes(32).toString('base64url'));
fill('POSTGRES_PASSWORD', randomBytes(24).toString('base64url'));
fs.writeFileSync(target, text, { mode: 0o600 });
console.log(".env tayyor. BOT_TOKEN va SUPERADMIN_TELEGRAM_ID ni o'zingiz yozing.");
