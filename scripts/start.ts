// Bir bosishda ishga tushirish: kerak bo'lsa tokenni so'raydi, tekshiradi, qolganini o'zi bajaradi. Token ekranga chiqmaydi.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const node = (...args: string[]) => execFileSync(process.execPath, args, { stdio: 'inherit' });

node('scripts/init-env.ts');
const read = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1]?.trim() ?? '';
const save = (name: string, value: string) =>
  fs.writeFileSync('.env', fs.readFileSync('.env', 'utf8').replace(new RegExp(`^${name}=.*$`, 'm'), () => `${name}=${value}`), { mode: 0o600 });

function ask(question: string, hidden: boolean): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error("Bu buyruqni terminal oynasida ishga tushiring.");
  stdout.write(question);
  stdin.setRawMode(true).setEncoding('utf8').resume();
  return new Promise((resolve) => {
    let text = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') process.exit(130);
        if (char === '\r' || char === '\n') {
          stdin.off('data', onData).setRawMode(false).pause();
          stdout.write('\n');
          return resolve(text.trim());
        }
        if (char === '\b' || char === '\u007f') {
          if (text) stdout.write('\b \b');
          text = text.slice(0, -1);
        } else if (char >= ' ') {
          text += char;
          stdout.write(hidden ? '*' : char);
        }
      }
    };
    stdin.on('data', onData);
  });
}

/** Telegram tokenni tanisa, bot nomi qaytadi. Internet bo'lmasa, xato tokendan farqlanadi. */
async function botName(token: string): Promise<string | null> {
  if (!/^\d+:[\w-]{30,}$/.test(token)) return null;
  const res = await fetch(`https://api.telegram.org/bot${token}/getMe`).catch(() => {
    throw new Error("Telegramga ulanib bo'lmadi. Internetni tekshirib, qayta ishga tushiring.");
  });
  const body = (await res.json()) as { ok: boolean; result?: { username: string } };
  return body.ok ? body.result!.username : null;
}

try {
  let name = await botName(read('BOT_TOKEN'));
  while (!name) {
    const token = await ask("@BotFather bergan tokenni qo'ying va Enter bosing: ", true);
    name = await botName(token);
    if (name) save('BOT_TOKEN', token);
    else console.log("Telegram bu tokenni tanimadi. Qaytadan nusxalab ko'ring.");
  }
  while (!/^\d{5,15}$/.test(read('SUPERADMIN_TELEGRAM_ID'))) save('SUPERADMIN_TELEGRAM_ID', (await ask('Telegram ID raqamingiz (@userinfobot aytadi): ', false)).replace(/\D/g, ''));
  node('node_modules/vite/bin/vite.js', 'build', 'apps/miniapp', '--logLevel', 'warn');
  node('scripts/setup-bot.ts');
  console.log(`\nBot tayyor: https://t.me/${name}\nShu oyna ochiq tursa, bot ishlaydi. To'xtatish: Ctrl+C\n`);
  const dev = spawn(process.execPath, ['scripts/dev.ts'], { stdio: 'inherit' });
  process.on('SIGINT', () => {});
  dev.on('exit', (code) => process.exit(code ?? 0));
} catch (error) {
  // Xato matnida token bo'lishi mumkin bo'lgan manzil chiqmasin.
  console.error((error as Error).message.replace(/\d+:[\w-]{30,}/g, '***'));
  process.exit(1);
}
