# Qisqa qo'llanma: faqat muhim joylar

Bot: @BOOKSALE_MP_BOT. Hamma narsa botning o'zida, tugmalar bilan ishlaydi. Ilova ("📚 Ilova" tugmasi) qo'shimcha imkoniyat.

Uchta rol bor:

| Kim | Qanday kiradi | Nima qiladi |
|---|---|---|
| Superadmin (siz) | `/start` → "🔐 Superadmin" → login | Do'kon ochadi, login va parol beradi, hammasini boshqaradi |
| Do'kon egasi | `/start` → "🔐 Do'kon kirish" → login + parol | Faqat o'z kitoblari: qo'shadi, narx va sonini o'zgartiradi |
| Xaridor | Kirishsiz, `/start` | Kitoblarni, narxi va sonini, do'konlarni ko'radi, qidiradi |

## 1. Superadmin bo'lib kirish

1. Botga `/start` → tilni tanlang.
2. Pastdagi kichik **"🔐 Superadmin"** tugmasini bosing. Tugma faqat sizga ko'rinadi.
3. Loginni yozing. Xabar chatdan o'zi o'chadi. Login faqat sizning Telegram hisobingizdan ishlaydi.

Login matni hech qayerda ochiq saqlanmaydi (faqat xeshi `.env` faylida). O'zgartirish: `node scripts/set-admin-login.ts`.

## 2. Yangi do'kon ochish

Boshqaruv → **"➕ Yangi do'kon"**:

1. Do'kon nomi.
2. Egasining ism-familiyasi.
3. Login, masalan `kitob_uyi`: lotin harflari, raqam va `_`, 4–32 belgi. Ikki do'konga bir xil login berilmaydi.
4. Parol: o'zingiz yozing (kamida 8 belgi) yoki **"🎲 Avtomatik yaratish"** ni bosing.
5. Telefon va manzil. Ikkalasi ixtiyoriy, "O'tkazib yuborish" mumkin.
6. Tekshirish ekrani → **"✅ Tasdiqlash va yaratish"**.

Ekranda login va parol chiqadi. **Ularni do'kon egasiga bering.** Parol boshqa ko'rsatilmaydi. Bazada faqat xeshi saqlanadi.

## 3. Do'kon egasining birinchi kirishi

1. `/start` → **"🔐 Do'kon kirish"**.
2. Login, keyin parol. Parol xabari chatdan darhol o'chadi.
3. Bot **yangi parol o'rnatishni** so'raydi. Bu qadamni o'tkazib bo'lmaydi.
4. Ofertaga rozilik, keyin do'kon menyusi ochiladi.

Hisob birinchi kirgan Telegram akkauntiga bog'lanadi. Boshqa telefondan kirish uchun superadmin parolni tiklaydi.

## 4. Do'kon egasining menyusi

- **📚 Kitoblarim:** ro'yxat, qidiruv, "Tugagan" va "Yashirin" filtrlari. Kitobni bossangiz: narx, son, ±1, nomi, muallif, rasm, yashirish, o'chirish (tasdiq so'raladi).
- **➕ Yangi kitob:** nomi → narxi (so'mda) → soni. Muallif va rasm ixtiyoriy. Oxirida tekshirish ekrani va "Saqlash".
- **📦 Ombor:** kitob turlari, sotuvda, tugagan, yashirilgan, jami nusxa.
- **🏪 Do'konim**, **👤 Hisob sozlamalari** (parolni almashtirish), **🚪 Chiqish**.

Soni 0 bo'lgan kitob xaridorga ko'rinmaydi, lekin ro'yxatda qoladi. Do'kondagi sotuvni kiritish "📦 Ombor" → "⚡ Do'konda sotdim" orqali.

## 5. Xaridor

`/start` → **📚 Kitoblar** (hamma do'konlardagi mavjud kitoblar, narx va son), **🏪 Do'konlar**, **🔍 Qidirish** (lotin yoki kirill, katta-kichik harf farqi yo'q), **❓ Yordam**. Bir kitob bir necha do'konda bo'lsa, har do'kon narxi alohida ko'rinadi.

## 6. Do'konni boshqarish (superadmin)

Boshqaruv → **"🏪 Barcha do'konlar"** (qidiruv, holat bo'yicha filtr, saralash) → do'kon:

- **✏️ Tahrirlash:** nomi, egasi, telefon, manzil.
- **📚 Kitoblari**, **🕘 Tarix** (kim, qachon, nima qildi).
- **🔑 Parolni tiklash:** yangi vaqtinchalik parol beriladi, hozirgi odam chiqariladi.
- **⛔ To'xtatish** (tasdiq so'raladi) / **▶️ Faollashtirish.** To'xtatilgan do'kon kitoblari xaridorga ko'rinmaydi, ma'lumot o'chmaydi.

**📚 Umumiy katalog:** hamma do'konlar kitoblari. Noto'g'ri kitobni xaridordan yashirish mumkin, egasiga xabar boradi.
**🔔 Xabarlar:** do'kon ochilishi, parol tiklanishi, bloklangan kirishlar va boshqa muhim voqealar.

## 7. Eski imkoniyatlar (o'chirilmagan)

- Tariflar: **Oddiy** va **PRO**. PRO do'konda onlayn buyurtma, to'lov, yetkazish va aksiyalar bor (do'kon menyusida "⭐ PRO bo'limi"). Yangi do'konlar Oddiy tarifda ochiladi.
- Botda **ochiq ariza** (har kim do'kon ochishni so'rashi) standart holatda **o'chiq**. Yoqish: ilova → Boshqaruv → Sozlamalar → "Do'konlar".
- Ilovadagi superadmin markazi va hisobotlar ishlashda davom etadi.
- Avval ariza yoki kalit orqali ochilgan do‘konlar avvalgi to‘liq sotuvchi menyusida qoladi (ISBN skaner, ishlatilgan kitob, PRO). Ularni yangi login tizimiga o‘tkazish: do‘kon sahifasi → "🔑 Login berish".
- Moderator va yordamchi xodimlar o‘z huquqlari bo‘yicha avvalgi boshqaruvni ko‘radi.

## 8. Muhim

- Hozir bot kompyuterda ishlaydi: kompyuter o'chsa, bot ham to'xtaydi. Doimiy ishlashi uchun server kerak: `DEPLOYMENT.md` va `docs/SERVERGA-KOCHISH.md`.
- "Namuna kitob do'koni" sinov uchun. Haqiqiy mijozlar kelishidan oldin uni to'xtating.
- Yuridik va soliq masalalarini buxgalter yoki yurist bilan tekshiring.
