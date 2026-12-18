# KitobBor: kitob do'konlari marketplace boti

1-bosqich (Poydevor), 2-bosqich (Katalog), 3-bosqich (Savdo), 4-bosqich (Pul) va 5-bosqich (O'sish) tayyor. O'zgarishlar: `CHANGELOG.md`, qarorlar: `DECISIONS.md`, telefonda tekshirish: `docs/TEKSHIRUV-1.md`, `-2`, `-3`, `-4`, `-5`.

## Kompyuterda ishga tushirish

Node.js 24.11 yoki yangisi kerak. Docker va alohida PostgreSQL kerak emas.

Windows da `BOSHLASH.cmd` ni ikki marta bosing: kutubxonalarni o'rnatadi, bot tokenini bir marta so'raydi va hammasini ishga tushiradi. Qo'lda qilish yo'li:

```
npm install
npm run init        # .env ni yaratadi va sirlarni to'ldiradi
```

`.env` da ikkita qatorni o'zingiz yozing:

| Qator | Qayerdan olinadi |
|---|---|
| `BOT_TOKEN` | @BotFather → /newbot |
| `SUPERADMIN_TELEGRAM_ID` | @userinfobot ga /start yozing, raqamni ko'chiring |

```
npm run build       # Mini App
npm run dev         # baza, API, bot va worker
node scripts/setup-bot.ts   # bir marta: bot buyruqlari
```

Boshqa chatlarda `@bot kitob nomi` deb qidirish uchun @BotFather da `/setinline` yuboring, botni tanlang va "Kitob nomi" deb yozing.

Eski versiyadan o'tish: yangi fayllarni ustiga yozing (`.env` qoladi), so'ng `npm install`, `npm run build`, `npm run dev`. Baza o'zi yangilanadi, ma'lumot o'chmaydi.

Baza va yuklangan fayllar `%LOCALAPPDATA%\kitobbor` da turadi (OneDrive sinxronlamasligi uchun).

Mini App Telegram ichida faqat HTTPS manzilda ochiladi. Manzil bo'lmasa, bot chatda to'liq ishlaydi, ilova tugmalari ko'rinmaydi. Vaqtinchalik tunnel olsangiz, `PUBLIC_URL` ga yozing, `npm run dev` va `setup-bot` ni qayta ishga tushiring. `npm run preview` ilovani namunaviy ma'lumot bilan brauzerda ko'rsatadi.

## Savdoni ochish

Savdo odatda yopiq, savat tugmalari ko'rinmaydi. Ochish tartibi (ilovadagi "Boshqaruv"):

1. "Xavfsizlik": ikki bosqichli kodni yoqing.
2. "Yetkazish tariflari": narxlarni kiriting. Tarif bo'lmasa, faqat do'kondan olib ketish ishlaydi.
3. "Sozlamalar": MChJ nomi va STIR, so'ng "Savdo ochiq".

Savat va rasmiylashtirish ilovada, shuning uchun `PUBLIC_URL` shart. Pul platformaga kelmaydi: xaridor do'konning o'ziga naqd, terminal yoki do'konning Click va Payme hisobi orqali to'laydi.

## Onlayn to'lov

Odatda o'chiq. `.env` ga hech narsa yozilmaydi: kalitlarni har do'kon egasi ilovada o'zi kiritadi, ular bazada shifrlanadi (`ENCRYPTION_KEY`).

1. Superadmin: "Sozlamalar" da Click yoki Payme ni yoqadi (ikki bosqichli kod bilan).
2. Do'kon egasi: "Kitob sotaman" → "Hisob-kitob" → "Payme ni ulash" yoki "Click ni ulash".
3. Ilova bergan manzilni kabinetga qo'yadi, sinov to'lovini o'tkazadi, keyin "Xaridorlarga ochish" ni bosadi.

| Kalit | Qayerdan olinadi |
|---|---|
| Payme: kassa ID si, kalit, TEST_KEY | Payme Business kabineti, kassa sozlamalari. Hisob maydoni: `order_id` |
| Click: Merchant ID, Service ID, maxfiy kalit | Click kabineti, xizmat sozlamalari |

Kabinetga yoziladigan manzillar: `https://DOMEN/pay/payme/HISOB`, `https://DOMEN/pay/click/HISOB/prepare` va `/complete`. HISOB ni ilova ko'rsatadi.

## Komissiya

Har oyning boshida o'tgan oy uchun hisob o'zi tuziladi. Buning uchun "Sozlamalar" da MChJ nomi, STIR va bank rekviziti yozilgan bo'lsin. To'lov bankka tushgach, "Moliya" → "Komissiya hisoblari" da belgilanadi. Hisob PDF i to'lov uchun, u soliq tizimidagi elektron hisob-faktura o'rnini bosmaydi.

## Reklama va o'sish

Yangi kalit kerak emas. Hammasi "Boshqaruv" da yoqiladi:

- **Xabar tarqatish** va **platforma promokodlari**: ikki bosqichli kod kerak.
- **Bonus**: "Sozlamalar" → "Bonus dasturi". Odatda o'chiq.
- **Do'kon kanali**: do'kon egasi "Kanal" sahifasida ulaydi, bot kanalda post yozish va tahrirlash huquqini oladi.
- **Rasmdan ro'yxat o'qish** serverning o'zida ishlaydi. Rasm o'qilayotganda API qo'shimcha xotira oladi.

Worker bitta nusxada ishlasin.

## Boshqaruvga kirish logini

Chatda va ilovada "🔐 Superadmin" tugmasi login so'raydi. Login faqat xodim akkauntini (superadmin yoki taklif qilingan xodim) ochadi.

- O'rnatish yoki almashtirish: `node scripts/set-admin-login.ts`, login so'raladi, `.env` ga faqat xeshi yoziladi. Keyin botni qayta ishga tushiring.
- O'chirish: `.env` dagi `ADMIN_LOGIN_HASH=` ni bo'shating.
- Login unutilsa, yangisini shu buyruq bilan o'rnating: eski xesh almashadi.

## ISBN bo'yicha kitob ma'lumoti

Odatda yoqiq, kalit kerak emas. Bazada yo'q ISBN uchun nom va muallif Open Library dan, topilmasa Google Books dan olinadi, sotuvchi tekshirib saqlaydi. Server bu ikki manzilga chiqa olsin: `openlibrary.org`, `www.googleapis.com`.

- O'chirish: `.env` da `ISBN_LOOKUP=off`.
- Google ishonchli ishlashi uchun (ixtiyoriy): Google Cloud Console → Books API ni yoqing → API key, uni `GOOGLE_BOOKS_API_KEY` ga yozing. Kalitsiz Google ning umumiy limiti tez-tez tugaydi, shunda faqat Open Library ishlaydi.

## AI yordamchi

Ixtiyoriy. Kalit Anthropic Console da olinadi: https://platform.claude.com → Settings → API keys (hisobga oldindan kredit qo‘shiladi). Uni serverdagi `.env` ga `ANTHROPIC_API_KEY=sk-ant-...` qilib yozing va `docker compose up -d` qiling. Keyin "Boshqaruv" → "Sozlamalar" → "AI yordamchi" ni yoqing (ikki bosqichli kod so'raladi).

- Kalit yo'q yoki o'chiq bo'lsa, AI tugmalari hech kimga ko'rinmaydi, qolgan hammasi ishlaydi.
- Odamga sutkalik so'rov va oylik dollar chegarasi shu sahifada. Chegaraga yetsa, AI shu oy to'xtaydi.
- Anthropic ga faqat so'rov matni va kitob ma'lumoti boradi. Yoqishdan oldin `DECISIONS.md` dagi yurist savoliga javob oling.

## Jamoa, filiallar, tashqi API

- **Jamoa:** do'kon egasi "Kitob sotaman" → "Jamoa" da havola yaratib xodimga yuboradi.
- **Filiallar:** "Filiallar" da qo'shiladi. Har kitob kartasida filiallar bo'yicha son va ko'chirish.
- **Tashqi API:** kalit "Tashqi API" sahifasida. Qo'llanma: `docs/API.md`. Platforma uni "Sozlamalar" → "Tashqi API" da o'chira oladi.

## Buyruqlar

| Buyruq | Vazifasi |
|---|---|
| `npm run check` | tiplar, testlar va yig'ish |
| `npm run e2e` | Mini App ni Chrome da 360 px ekranda bosib tekshirish (avval `npm run build`) |
| `npm run bench` | 100 000 kitobda qidiruv tezligi |
| `npm run preview` | Mini App ni brauzerda ko'rish |
| `npm run zip` | loyiha ZIP fayli, `release/` ichida |
| `node scripts/gen-cyrillic.ts` | `uz.json` o'zgarganda kirill matnini yangilash |
| `node scripts/make-template.ts` | Excel namunasini qayta yasash |
| `node scripts/reset-totp.ts TELEGRAM_ID` | telefon yo'qolganda ikki bosqichli kodni o'chirish |

## Serverga o'rnatish

Ubuntu, Docker va Compose o'rnatilgan bo'lsin. Baza O'zbekistondagi serverda tursin.

```
unzip kitobbor-0.6.0.zip -d /opt/kitobbor && cd /opt/kitobbor
docker run --rm -v "$PWD":/app -w /app node:24-bookworm-slim node scripts/init-env.ts
nano .env           # BOT_TOKEN, SUPERADMIN_TELEGRAM_ID, PUBLIC_URL=https://..., BOT_MODE=webhook, PORT
docker compose up -d --build
docker compose exec api node scripts/setup-bot.ts
curl http://127.0.0.1:3100/health
```

`PORT` band bo'lmasin: `ss -ltn`. nginx uchun `infra/nginx.example.conf` ni yangi fayl qilib qo'shing, mavjud fayllarga tegmang.

- **Yangilash:** avval zaxira: `docker compose exec backup bash /backup.sh`. Keyin yangi fayllarni ustiga yozing (`.env` qoladi), `docker compose up -d --build`. Migratsiya o'zi bajariladi. nginx faylingizda `client_max_body_size 11m` bo'lsin, aks holda katta rasm va Excel o'tmaydi.
- **Rasmlar:** odatda server diskida, zaxira nusxaga kiradi. `S3_*` qatorlari to'ldirilsa, yangi rasmlar o'sha omborga tushadi va zaxira nusxaga kirmaydi. Diskdagi rasmlar o'zi ko'chmaydi, shuning uchun omborni kitob qo'shishdan oldin tanlang. Guvohnomalar har doim server diskida.
- **Zaxira nusxa:** har kuni `backups/` ga olinadi, 14 kun saqlanadi. Boshqa joyga ham nusxalang. Papka huquqini cheklang: ichida shaxsiy hujjatlar bor.
- **Tiklash:** `bash infra/restore.sh 20261217-030000`
- **Jurnal:** `docker compose logs -f api worker`
