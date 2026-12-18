// Mini App ni haqiqiy Chrome da, 360 px ekranda bosib chiqadi: xaridor, sotuvchi (skaner bilan), boshqaruv. Ishlatish: npm run build && npm run e2e
// Kamera o'rnida shtrix-kod surati bor video beriladi. SHOTS papkasi berilsa, ekran suratlari saqlanadi.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { base32Decode, hashAdminLogin, totpAt, totpStep } from '@kb/core';
import { barcodePhoto } from './harness-files.ts';

const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((file) => file && fs.existsSync(file));
if (!CHROME) throw new Error('Chrome topilmadi: CHROME=/yol/chrome bilan ishga tushiring');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kitobbor-e2e-'));
const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(what: string, check: () => T | undefined | false | Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Kutilgan narsa chiqmadi: ${what}`);
}

const ADMIN_LOGIN = 'Sinov-Login-2026';
const server = spawn(process.execPath, [path.join(import.meta.dirname, 'preview.ts')], {
  stdio: ['ignore', 'pipe', 'inherit', 'ipc'], env: { ...process.env, ADMIN_LOGIN_HASH: hashAdminLogin(ADMIN_LOGIN) },
});
let output = '';
server.stdout!.on('data', (d) => (output += d));
const base = await until('preview', () => /http:\/\/127\S+/.exec(output)?.[0], 60_000);

// Kamera o'rnidagi video: bir xil kadrdan iborat MJPEG.
const frame = await barcodePhoto('9789943000001');
fs.writeFileSync(path.join(work, 'camera.mjpeg'), Buffer.concat(Array.from({ length: 30 }, () => frame)));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(work, 'profile')}`, '--no-first-run', '--hide-scrollbars',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${path.join(work, 'camera.mjpeg')}`, 'about:blank',
], { stdio: 'ignore' });
const portFile = path.join(work, 'profile', 'DevToolsActivePort');
const port = await until('Chrome', () => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0]);
const target = await until('sahifa', async () => ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((x) => x.type === 'page'));
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve));
let seq = 0;
const waiting = new Map<number, (m: { result?: any; error?: { message: string } }) => void>();
const problems: string[] = [];
socket.addEventListener('message', ({ data }) => {
  const m = JSON.parse(String(data));
  if (m.id) waiting.get(m.id)?.(m);
  if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
});
const cdp = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
  socket.send(JSON.stringify({ id, method, params }));
});
const run = async (expression: string) => {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};
const q = JSON.stringify;
const sees = (text: string) => until(`"${text}"`, () => run(`Boolean(document.body?.innerText.includes(${q(text)}))`)).catch(async (e) => {
  throw new Error(`${(e as Error).message}\nEkranda:\n${await run("document.body?.innerText ?? '(sahifa bo‘sh)'")}`);
});
const click = async (text: string, at = 0) => {
  const find = `[...document.querySelectorAll('button,summary,label.check')].filter((b) => !b.disabled && (b.innerText.includes(${q(text)}) || (b.getAttribute('aria-label') ?? '').includes(${q(text)})))[${at}]`;
  await until(`tugma "${text}"`, () => run(`Boolean(${find})`)).catch(async (e) => { throw new Error(`${(e as Error).message}\nEkranda:\n${await run('document.body.innerText')}`); });
  await run(`${find}.click()`);
};
/** Sahifa endigina qayta chizilayotgan bo'lsa, yozilgan matn eski maydonga tushib yo'qoladi: maydonda paydo bo'lguncha qayta yoziladi. */
const type = async (selector: string, text: string) => {
  await until(selector, () => run(`Boolean(document.querySelector(${q(selector)}))`));
  for (let i = 0; i < 5; i++) {
    await run(`(() => { const i = document.querySelector(${q(selector)}); i.focus(); i.select(); })()`);
    await cdp('Input.insertText', { text });
    await new Promise((r) => setTimeout(r, 150));
    if (String(await run(`document.querySelector(${q(selector)}).value`)).toLowerCase() === text.toLowerCase()) return;
  }
  throw new Error(`${selector}: matn yozilmadi`);
};
const field = (label: string) => `(() => { const l = [...document.querySelectorAll('label.field')].find((x) => x.innerText.includes(${q(label)})); const i = l.querySelector('input,textarea'); i.focus(); i.select(); })()`;
const fill = async (label: string, text: string) => {
  await until(`maydon "${label}"`, () => run(`[...document.querySelectorAll('label.field')].some((x) => x.innerText.includes(${q(label)}))`));
  await run(field(label));
  await cdp('Input.insertText', { text });
};
const attach = async (selector: string, file: string) => {
  const { root } = await cdp('DOM.getDocument');
  const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
  await cdp('DOM.setFileInputFiles', { nodeId, files: [file] });
};
/** 360 px da yon tomonga siljimasin, matn 16 px dan, tugma 44 px dan kichik bo'lmasin. Sarlavha va pastki panel (ikonka ostidagi qisqa yozuv) bundan mustasno. */
const look = async (name: string) => {
  await until('rasmlar', () => run('[...document.images].filter((i) => i.loading !== "lazy").every((i) => i.complete)'));
  await sleep(200);
  const bad = await run(`(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push('yon tomonga siljiydi: ' + document.documentElement.scrollWidth);
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.closest('header, .tabbar')) continue;
      if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 16) out.push('kichik matn: ' + e.textContent.slice(0, 40));
      if (['BUTTON', 'SELECT', 'SUMMARY'].includes(e.tagName) && r.height < 44) out.push('past tugma ' + Math.round(r.height) + ': ' + e.innerText.slice(0, 40));
    }
    return out;
  })()`);
  if (bad.length) problems.push(...bad.map((b: string) => `${name}: ${b}`));
  if (!shots) return;
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
};
/** Server atayin rad etadigan amal: xabar ko'rinadi, 400 yozuvi muammo hisoblanmaydi. */
const refused = async (text: string) => {
  await sees(text);
  const at = problems.findLastIndex((p) => p.includes('status of 400'));
  if (at >= 0) problems.splice(at, 1);
};
const DARK = { bg_color: '#17212b', secondary_bg_color: '#0e1621', text_color: '#f5f5f5', hint_color: '#8a9ba9', subtitle_text_color: '#8a9ba9', destructive_text_color: '#ec6a6a', button_color: '#5288c1' };
/** Server bir daqiqada cheklangan sonda kirishga ruxsat beradi: sinov ham shu chegarada yuradi. */
const entries: number[] = [];
const open = async (section: string, dark = false) => {
  while (entries.filter((at) => at > Date.now() - 61_000).length >= 18) await sleep(1000);
  entries.push(Date.now());
  await cdp('Page.navigate', { url: 'about:blank' });
  await cdp('Page.navigate', { url: base.replace('s=buyer', `s=${section}`) + (dark ? `&tgWebAppThemeParams=${encodeURIComponent(JSON.stringify(DARK))}` : '') });
};
let passed = 0;
const step = async (name: string, work: () => Promise<void>) => {
  await work();
  passed += 1;
  console.log(`✓ ${name}`);
};

try {
  for (const domain of ['Page', 'Runtime', 'Log', 'DOM']) await cdp(`${domain}.enable`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });

  await step('xaridor: kirillda qidiradi, kartani ochadi, sevimliga saqlaydi, qaytganda qidiruv joyida', async () => {
    await open('buyer');
    await sees('Yulduzli tunlar');
    await look('1-katalog');
    await type('input[type=search]', 'Ўткан кунлар');
    await sees('Topildi: 1');
    await click('O‘tkan kunlar');
    await sees('Sotayotgan do‘konlar');
    await click('Sevimli');
    await sees('Saqlangan');
    await look('2-kitob');
    await run('history.length');
    await run("window.Telegram.WebView.receiveEvent('back_button_pressed')");
    await sees('Topildi: 1');
    if ((await run("document.querySelector('input[type=search]').value")) !== 'Ўткан кунлар') throw new Error("Qidiruv so'zi yo'qoldi");
  });
  await step('xaridor: topilmasa o‘xshashlar, filtr, sevimlilar, shikoyat', async () => {
    await type('input[type=search]', 'zzzz qqqq');
    await sees('hozir sotuvda yo‘q');
    await type('input[type=search]', 'kunlar');
    await sees('Topildi: 1');
    await click('Filtr');
    await look('3-filtr');
    await open('buyer');
    await click('Sevimli', 0);
    await click('O‘tkan kunlar');
    await click('Shikoyat qilish');
    await look('4-shikoyat');
    await click('Shikoyat qilish');
    await sees('Rahmat');
  });
  await step('sotuvchi: ro‘yxatda son va narx bir bosishda o‘zgaradi', async () => {
    await open('seller');
    await sees('Kitob qo‘shish');
    await sees('Bugun');
    await look('5-kitoblarim');
    const count = Number(await run("document.querySelector('output').value"));
    await click('Qoldiq +1');
    await until('yangi son', async () => Number(await run("document.querySelector('output').value")) === count + 1);
    await click('Narxi, so‘m');
    await fill('Narxi, so‘m', '61000');
    await click('Saqlash');
    await sees('61 000');
  });
  await step('sotuvchi: kamera shtrix-kodni o‘qiydi, narx bilan saqlanadi, skaner keyingisini kutadi', async () => {
    await click('Kitob qo‘shish');
    const start = Date.now();
    await click('Skanerlash');
    await sees('Sizda bor');
    await look('6-narx-va-son');
    await fill('Narxi, so‘m', '52000');
    await click('Saqlash');
    await sees('Kitob sotuvga chiqdi');
    console.log(`  skanerdan sotuvgacha ${((Date.now() - start) / 1000).toFixed(1)} s`);
    await sees('Sizda bor');
  });
  await step('sotuvchi: yangi kitob rasm bilan moderatorga ketadi', async () => {
    await open('seller');
    await click('Kitob qo‘shish');
    await look('7-qoshish');
    await click('Yangi karta');
    fs.writeFileSync(path.join(work, 'cover.jpg'), frame);
    await until('rasm maydoni', () => run("Boolean(document.querySelector('input[type=file]'))"));
    await attach('input[type=file]', path.join(work, 'cover.jpg'));
    await until('yuklangan rasm', () => run("Boolean(document.querySelector('.photos img'))"));
    await fill('Kitob nomi', 'Sinov kitobi');
    await fill('Muallif', 'Sinov Muallifi');
    await run("(() => { const s = document.querySelectorAll('select')[0]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fiction'); s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await fill('Narxi, so‘m', '30000');
    await look('8-yangi-kitob');
    await click('Saqlash');
    await sees('moderatorga yuborildi');
  });
  await step('sotuvchi: bazada yo‘q ISBN tashqi manbadan to‘ladi, sotuvchi tekshirib saqlaydi', async () => {
    await open('seller');
    await click('Kitob qo‘shish');
    await type('input[type=search]', '978-0-14-044913-6');
    await click('Qidirish');
    await sees('Crime and Punishment');
    await sees('Open Library dan olindi');
    await look('8b-isbn-topildi');
    await click('Shu ma’lumot bilan karta ochish');
    await until('to‘ldirilgan nom', () => run("[...document.querySelectorAll('input')].some((i) => i.value === 'Crime and Punishment')"));
    await until('to‘ldirilgan muallif', () => run("document.body.innerHTML.includes('Fyodor Dostoyevsky')"));
    await attach('input[type=file]', path.join(work, 'cover.jpg'));
    await until('yuklangan rasm', () => run("Boolean(document.querySelector('.photos img'))"));
    await run("(() => { const s = document.querySelectorAll('select')[0]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fiction'); s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await fill('Narxi, so‘m', '90000');
    await click('Saqlash');
    await sees('moderatorga yuborildi');
  });
  await step('sotuvchi: Excel namunasi tekshiriladi', async () => {
    await open('seller');
    await click('Ko‘proq imkoniyatlar');
    await look('16b-koproq');
    await click('Excel yoki CSV');
    await until('fayl maydoni', () => run("Boolean(document.querySelector('input[type=file]'))"));
    await attach('input[type=file]', path.join(import.meta.dirname, '../apps/api/assets/namuna.xlsx'));
    await sees('To‘g‘ri qatorlarni kiritish (2)');
    await look('9-import');
  });
  await step('boshqaruv: burchakdagi Superadmin login so‘raydi, noto‘g‘risi rad etiladi, to‘g‘risi bilan kiradi', async () => {
    await open('buyer');
    await sees('Kitob olaman');
    if (await run("[...document.querySelectorAll('nav.sections button')].some((b) => b.innerText.includes('Boshqaruv'))")) throw new Error('Boshqaruv bo‘lim qatorida turibdi');
    await click('Superadmin');
    await sees('Boshqaruvga kirish');
    await look('9b-login');
    await type('input[type=password]', 'notogri');
    await click('Kirish');
    await refused('Login noto‘g‘ri');
    await open('admin');
    await sees('Boshqaruvga kirish');
    await type('input[type=password]', ADMIN_LOGIN);
    await click('Kirish');
    await sees('Katalogdagi kitoblar');
  });
  await step('boshqaruv: superadmin yangi do‘kon tayyorlaydi va parol beradi', async () => {
    await open('admin');
    await click('Yangi do‘kon ochish');
    await sees('Do‘kon ma’lumotlarini yozing');
    await fill('Nomi', 'Navoiy kitoblari');
    await fill('Telefon', '+998 90 123 45 67');
    await fill('Manzil', 'Registon ko‘chasi 12, bozor yonida');
    await fill('Xaritadagi joy', '39.6542, 66.9597');
    await fill('STIR', '301234567');
    await click('Parol yaratish');
    await look('9c-yangi-dokon');
    await click('Do‘konni tayyorlash');
    await sees('Parolni sotuvchiga bering');
    await sees('Sotuvchi kutilmoqda');
    await look('9d-dokon-tayyor');
  });
  await step('boshqaruv: do‘kon ichini faqat ko‘radi, ichki izoh yozadi, tahrir va egani almashtirish bor', async () => {
    await open('admin/shops');
    await click('Asaxiy burchagi');
    await click('Do‘kon ichini ko‘rish');
    await click('Xodimlar');
    await sees('Faqat ko‘rish rejimi');
    await sees('Egasi');
    await click('Ichki izohlar');
    await fill('Izoh', 'Hujjatini yangilashni so‘rash kerak');
    await click('Izoh qo‘shish');
    await sees('Hujjatini yangilashni so‘rash kerak');
    await sees('Ma’lumotni tahrirlash');
    await sees('Egani almashtirish');
    await open('seller/customers');
    await sees('Xaridorlar');
    await look('9e-dokon-boshqaruvi');
  });
  await step('boshqaruv: yangi kitoblar birdan tasdiqlanadi, karta, birlashtirish, bo‘limlar', async () => {
    await open('admin');
    await sees('Katalogdagi kitoblar');
    await look('10-boshqaruv');
    await click('Tekshiruv kutayotgan');
    await sees('Sinov kitobi');
    await click('Sahifadagi hammasini');
    await look('11-yangi-kitoblar');
    await sees('Crime and Punishment');
    await click('Tanlanganlarni tasdiqlash (3)');
    await sees('Tasdiqlandi: 3');
    await open('admin');
    await click('Ochiq shikoyatlar');
    await click('Shum bola');
    await sees('Muallif ismi xato');
    await click('Boshqa kartaga');
    await look('12-kitob-kartasi');
    await open('admin');
    await click('Bo‘limlar');
    await click('Badiiy');
    await look('13-bolimlar');
  });
  const choose = (label: string, value: string) => run(`(() => { const s = [...document.querySelectorAll('label.field')].find((x) => x.innerText.includes(${q(label)})).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${q(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await step('xaridor: savat, yetkazish, buyurtma, bekor qilish', async () => {
    await open('buyer');
    await type('input[type=search]', 'mehrobdan');
    await sees('Topildi: 1');
    await click('Mehrobdan');
    await sees('Sotayotgan');
    await look('17-savdo-kitob');
    await click('Hozir olish');
    await sees('Yetkazish usuli');
    await choose('Viloyat', 'SA');
    await until('BTS varianti', () => run("[...document.querySelectorAll('option')].some((o) => o.value === 'BTS')"));
    await choose('Yetkazish usuli', 'BTS');
    await fill('Qabul qiluvchi ismi', 'Aziza Karimova');
    await fill('Telefon raqami', '+998 90 123 45 67');
    await fill('Tuman yoki shahar', 'Samarqand');
    await fill('Ko‘cha, uy', 'Registon 5, 12-xonadon');
    await choose('To‘lov usuli', 'ONLINE');
    await sees('to‘lov havolasi chatga keladi');
    await click('roziman');
    await look('18-savat');
    const before = await run("[...document.querySelectorAll('button.primary')].at(-1).innerText");
    if (!/Buyurtma berish: [\d\s]+ so‘m/.test(before)) throw new Error(`Yakuniy summa tugmada yo'q: ${before}`);
    await click('Buyurtma berish');
    await sees('yuborildi. Do‘kon javobi');
    await click('Buyurtmalarim');
    await sees('Yangi');
    await click('Mehrobdan');
    await sees('qabul qilgach to‘lanadi');
    await sees('Buyurtma yo‘li');
    await look('19-buyurtma');
    await click('Buyurtmani bekor qilish');
    await click('Ha, bekor qilish');
    await sees('Bekor qilindi');
    await open('buyer/orders');
    await click('№ 1004');
    await sees('Onlayn to‘lov kutilmoqda');
    await sees('Payme orqali to‘lash');
    await look('31-to‘lov');
    await open('buyer/requests');
    await fill('Kitob nomi va muallifi', 'Boburnoma');
    await choose('Viloyat', 'SA');
    await click('So‘rov yuborish');
    await sees('Javob kutilmoqda');
    await look('20-topib-bering');
    await open('buyer/profile');
    await sees('Akkauntni o‘chirish');
    await look('21-profil');
  });
  await step('sotuvchi: qabul, kod bilan topshirish, chek, arizaga javob, tez sotuv', async () => {
    await open('seller/orders');
    await sees('№ 1001');
    await look('22-do‘kon-buyurtmalari');
    await click('№ 1001');
    await sees('Telefon va manzil buyurtmani qabul');
    await look('23-yangi-buyurtma');
    await click('Qabul');
    await sees('+998937654320');
    await click('tayyor');
    await fill('Xaridor kodi', '12');
    await look('24-topshirish');
    await fill('Chek havolasi', 'https://example.com/1');
    await click('Saqlash');
    await refused('soliq.uz manzilidan');
    await fill('Chek havolasi', 'https://ofd.soliq.uz/check?t=1');
    await click('Saqlash');
    await sees('Saqlandi');
    await open('seller/orders');
    await click('№ 1003');
    await sees('Ikkinchi kitob qutida');
    await fill('Do‘kon javobi', 'Kitob qutida bor edi');
    await click('Rozi emasman');
    await sees('Qarorni platforma');
    await look('25-ariza');
    await open('seller/sale');
    await sees('Sotildi');
    await look('26-tez-sotuv');
    await click('Sotildi');
    await sees('sotildi. Qoldiq');
  });
  await step('sotuvchi: hisob-kitob, Click ni ulash', async () => {
    await open('seller/money');
    await sees('225 000 so‘m');
    await click('Click ni ulash');
    await fill('Merchant ID', 'abc');
    await fill('Service ID', '22222');
    await fill('Maxfiy kalit', 'namuna-kalit');
    await click('Saqlash');
    await refused('faqat raqamdan');
    await fill('Merchant ID', '11111');
    await look('32-kalitlar');
    await click('Saqlash');
    await sees('Prepare URL');
    await sees('Hali birorta so‘rov kelmagan');
    await look('33-hisob-kitob');
  });
  await step('boshqaruv: moliya, hisob to‘landi', async () => {
    await open('admin/finance');
    await sees('Farq bor');
    await look('34-moliya');
    await click('Komissiya hisoblari');
    await click('To‘lov tushdi');
    await fill('To‘lov hujjati', 'Topshiriqnoma 15, 17.12');
    await look('35-hisoblar');
    await click('To‘lov tushdi');
    await sees('Bu yerda hali hech narsa yo‘q.');
  });
  await step('boshqaruv: nizo qarori, buyurtmalar, tariflar, savdo sozlamasi', async () => {
    await open('admin');
    await sees('Bugungi buyurtmalar');
    await look('27-boshqaruv');
    await click('Ochiq nizolar');
    await click('№ 1003');
    await fill('Qaror sababi', 'Do‘kon isbot bermadi');
    await look('28-nizo');
    await click('Pul qaytarilsin');
    // Namunada admin shu do'konning egasi: o'z nizosini hal qila olmasligi kerak.
    await refused('o‘zingiz tomonsiz');
    await open('admin/tariffs');
    await fill('1 kg gacha', '30000');
    await look('29-tariflar');
    await click('Saqlash');
    await sees('Saqlandi');
    await open('admin/settings');
    await sees('Savdo ochiq');
    await look('30-sozlamalar');
    await open('admin/orders');
    await sees('№ 1002');
  });
  const pickTarget = async (text: string) => {
    await fill('Ochiladigan sahifa', text);
    await until('topilgan sahifa', () => run("Boolean(document.querySelector('ul.list button'))"));
    await run("document.querySelector('ul.list button').click()");
  };
  await step('xaridor: banner, to‘plam, promokod, maktab ro‘yxati, ulgurji so‘rov, xabarlar', async () => {
    await open('buyer');
    await until('banner', () => run("Boolean(document.querySelector('.banner img'))"));
    await look('36-bosh-sahifa');
    await run("document.querySelector('.banner').click()");
    await sees('O‘zbek klassikasi');
    await sees('O‘tkan kunlar');
    await open('buyer');
    await type('input[type=search]', 'mehrobdan');
    await sees('Topildi: 1');
    await click('Mehrobdan');
    await click('Hozir olish');
    await type('input[aria-label="Promokod"]', 'YOQKOD');
    await click('Qo‘llash');
    await sees('Bunday promokod yo‘q');
    await type('input[aria-label="Promokod"]', 'yangi');
    await click('Qo‘llash');
    await sees('YANGI promokodi qo‘llandi');
    await sees('Chegirma');
    await look('37-promokod');
    await open('buyer/school');
    await fill('Har kitob alohida qatorda', 'Mehrobdan chayon — 1 ta\nYulduzli tunlar — 20 ta\nQandaydir yo‘q kitob');
    await look('38-royxat');
    await click('Kitoblarni topish');
    await sees('Topildi: 2 / 3');
    await look('39-royxat-natija');
    await click('Hammasini savatga');
    await sees('Savatga qo‘shildi: 1');
    await choose('Viloyat', 'SA');
    await click('Do‘konlarga yuborish');
    await sees('Ulgurji narx so‘rovlari');
    await sees('Javob kutilmoqda');
    await look('40-ulgurji');
    await open('buyer/profile');
    await sees('Ballarim');
    await click('Reklama va yangiliklar');
    await until('saqlangan belgi', () => run("[...document.querySelectorAll('label.check')].some((l) => l.innerText.includes('Reklama') && !l.querySelector('input').checked)"));
    await look('41-bonus');
  });
  await step('sotuvchi: aksiyalar, kanal navbati, ulgurji javob, hisobot', async () => {
    await open('seller/promos');
    await sees('KITOB10');
    await click('Promokod qo‘shish');
    await fill('Promokod', 'bahor5');
    await fill('Chegirma, %', '5');
    await look('42-aksiyalar');
    await click('Saqlash');
    await sees('BAHOR5');
    await open('seller/channel');
    await sees('Navbatdagi postlar');
    await look('43-kanal');
    await click('Tavsifni o‘zgartirish');
    await fill('Tavsif', 'Sinov tavsifi');
    await click('Saqlash');
    await sees('Sinov tavsifi');
    await open('seller/quotes');
    await sees('× 30');
    await look('44-ulgurji-dokon');
    await open('seller/report');
    await sees('Tushum');
    await look('45-hisobot');
  });
  await step('boshqaruv: xabar tarqatish sinovdan boshlanadi, kod bilan ketadi, to‘xtaydi', async () => {
    await open('admin/security');
    await click('Sozlashni boshlash');
    const secret = await until('kalit', () => run("document.querySelector('code')?.innerText"));
    const code = (n: bigint) => totpAt(base32Decode(String(secret).replace(/\s/g, '')), totpStep() + n);
    await type('input[inputmode=numeric]', code(-1n));
    await click('Yoqish');
    await sees('Ikki bosqichli kod yoqilgan');
    await open('admin/broadcasts');
    await click('Yangi xabar');
    await fill('Matn o‘zbekcha', 'Yangi o‘quv yili uchun kitoblar keldi');
    await pickTarget('klassika');
    await choose('Rol', 'buyer');
    await look('46-xabar');
    await click('Saqlash');
    await sees('Qoralama');
    await sees('Tarqatishdan oldin');
    await click('O‘zimga sinab yuborish');
    await sees('Davom etasizmi?');
    await type('input[inputmode=numeric]', code(0n));
    await look('47-tasdiq');
    await click('Tarqatishni boshlash');
    await sees('Yuborilmoqda');
    await click('To‘xtatish');
    await sees('To‘xtatilgan');
    await look('48-toxtatildi');
  });
  await step('boshqaruv: banner, to‘plam, reklama havolasi, promokod, analitika', async () => {
    await open('admin/banners');
    await click('O‘zbek klassikasi');
    await look('49-banner');
    await open('admin/collections');
    await click('O‘zbek klassikasi');
    await sees('Kitoblar: 4');
    await look('50-toplam');
    await open('admin/sources');
    await click('Qo‘shish');
    await fill('Reklama nomi', 'Instagram');
    await fill('Havola kodi', 'insta');
    await pickTarget('klassika');
    await click('Saqlash');
    await sees('start=src_insta');
    await look('51-havolalar');
    await open('admin/promos');
    await click('Promokod qo‘shish');
    await look('52-platforma-kodi');
    await open('admin/analytics');
    await sees('Qidiruvdan xaridgacha');
    await sees('Platforma komissiyasi');
    await look('53-analitika');
    await open('admin/settings');
    await sees('Bonus dasturi');
  });
  await step('6-bosqich: jamoa, filial, filialdan sotish, API kaliti, AI yashirin, foydalanuvchilar, signallar', async () => {
    const pick = (label: string, value: string) => run(`(() => { const s = [...document.querySelectorAll('label.field')].find((x) => x.innerText.includes(${q(label)})).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${q(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await open('seller');
    await click('Ko‘proq imkoniyatlar');
    await click('Jamoa');
    await sees('Menejer taklif qilish');
    await click('Sotuvchi taklif qilish');
    await sees('start=team_');
    await sees('Ishlatilmagan havolalar: 1');
    await look('60-jamoa');
    await open('seller/branches');
    await click('Filial qo‘shish');
    await fill('Filial nomi', 'Chilonzor filiali');
    await pick('Hudud', 'TAS');
    await fill('Manzil', 'Bunyodkor ko‘chasi 1');
    await fill('Kenglik', '41.28');
    await fill('Uzunlik', '69.2');
    await click('Saqlash');
    await sees('Chilonzor filiali');
    await look('61-filiallar');
    await open('seller/sale');
    await sees('Qaysi filialda sotildi');
    await pick('Qaysi filialda sotildi', await run("document.querySelectorAll('select')[0].options[1].value"));
    await look('62-filialdan-sotish');
    await open('seller/api');
    await fill('Kalit nomi', '1C kassa');
    await click('Kalit yaratish');
    await sees('kb_');
    await sees('faqat hozir ko‘rinadi');
    await look('63-api-kaliti');
    await open('buyer');
    await sees('Yulduzli tunlar');
    if (await run("document.body.innerText.includes('AI maslahatchi')")) throw new Error('AI kalitsiz ko‘rinmasligi kerak');
    await open('admin/users');
    await sees('Foydalanuvchilar');
    await look('64-foydalanuvchilar');
    await open('admin/signals');
    await sees('hech kimni o‘zi bloklamaydi');
    await look('65-signallar');
  });
  await step('tungi mavzu', async () => {
    await open('buyer', true);
    await sees('Yulduzli tunlar');
    await look('14-tungi-katalog');
    await click('Yulduzli tunlar');
    await sees('Sotayotgan');
    await look('15-tungi-kitob');
    await open('seller', true);
    await sees('Kitob qo‘shish');
    await look('16-tungi-sotuvchi');
  });
  if (problems.length) throw new Error(`Muammolar:\n${[...new Set(problems)].join('\n')}`);
  console.log(`\n${passed} ta sinov o'tdi`);
} catch (error) {
  if (shots) fs.writeFileSync(path.join(shots, 'xato.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
  if (problems.length) console.error([...new Set(problems)].join('\n'));
  console.error(error);
  process.exitCode = 1;
} finally {
  await cdp('Browser.close').catch(() => {});
  await until('Chrome yopilishi', () => chrome.exitCode !== null).catch(() => chrome.kill());
  server.disconnect();
  await until('server yopilishi', () => server.exitCode !== null).catch(() => server.kill());
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.warn(`Vaqtinchalik papka qoldi: ${work}`);
  }
  process.exit();
}
