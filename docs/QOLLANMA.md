# Qisqa qo'llanma: faqat muhim joylar

Bot: @BOOKSALE_MP_BOT. Ilova botdagi "📚 Ilova" tugmasidan ochiladi.

## 1. Superadmin bo'lib kirish

1. Botga `/start` → tilni tanlang.
2. Ilovada pastki burchakdagi kichik **"🔐 Superadmin"** tugmasini bosing.
3. Loginni kiriting. Login faqat sizning Telegram hisobingizdan ishlaydi: boshqa odam bilsa ham kira olmaydi.

Login matni hech qayerda ochiq saqlanmaydi (faqat xeshi `.env` da). O'zgartirish: `node scripts/set-admin-login.ts`.

## 2. Yangi do'kon ochish (har bir mijoz uchun)

1. Superadmin → **"Yangi do'konlar"** bo'limi.
2. Do'kon nomi, telefon, viloyat, manzil, xaritadagi joy, ish vaqti, STIR va **tarif** (Oddiy / PRO) ni kiriting.
3. "🎲 Parol yaratish" → parolni do'kon egasiga bering (yuzma-yuz yoki telefonda).
4. Do'kon egasi botda: `/start` → "🏪 Kitob sotaman" → "🔑 Parol bilan kirish" → parolni yozadi → oferta bilan rozi bo'ladi. Do'kon tayyor.

Parol bir marta ishlaydi. Yo'qolsa, eski kalitni bekor qilib yangisini bering.

## 3. Sotuvchi ishi (Oddiy tarif)

- **Kitob qo'shish:** "➕ Kitob qo'shish" → nomini yoki shtrix-kodini yozing → narx va son. Bozordagi o'rtacha narx ko'rsatiladi.
- **Do'konda sotdim:** "⚡ Tez sotuv" → kitob → nechta. Qoldiq kamayadi, summa hisobotga tushadi.
- **Hisob-kitob:** "📊 Hisobot" → bugun / hafta / oy: do'kondagi sotuv summasi, jami tushum, omborda nechta kitob va qiymati. Excel ham bor.

## 4. Xaridor

- Kitob nomini yozadi → qaysi do'konda, narxi va **"N dona bor"** ko'rinadi → xarita va telefon → do'konga borib oladi.
- PRO do'konda: savatga qo'shib, onlayn buyurtma beradi.

## 5. Tarifni almashtirish

Superadmin → Do'konlar → do'konni oching → **"⭐ PRO ni yoqish"** yoki "Oddiy tarifga qaytarish". Do'kon egasiga xabar boradi.

PRO dagi onlayn savdo uchun avval Superadmin → Sozlamalarda platforma savdosini oching (yuridik nom va STIR kerak).
Yuridik va soliq masalalarini buxgalter yoki yurist bilan tekshiring.

## 6. Muhim

- Hozir bot kompyuterda ishlaydi: kompyuter o'chsa, bot ham to'xtaydi. Doimiy ishlashi uchun server kerak (`docs/SERVERGA-KOCHISH.md`).
- "Namuna kitob do'koni" sinov uchun. Haqiqiy mijozlar kelishidan oldin uni to'xtating (Do'konlar → do'kon → to'xtatish).
