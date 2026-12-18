# IMPLEMENTATION_PLAN — "PRO MAX" talablari

Sana: 2026-12-18. Holat: **egasi tasdiqladi** (server keyin). A bosqich tayyor.

Talablar mavjud kod bilan solishtirildi: 79 ta jadval, ~217 ta API manzil, bot, Mini App, worker.
Belgilar: ✅ bor · 🟡 qisman · ❌ yo'q.

## 1. Talablar va mavjud holat

### Arxitektura (bitta platforma, ko'p do'kon)

| Talab | Holat | Izoh |
|---|---|---|
| Bitta kod, cheksiz do'kon (multi-tenant) | ✅ | Do'kon = `shops` qatori, o'zgarmas `id` (UUID) va `number`. Alohida o'rnatma kerak emas |
| Har do'konning o'z kitoblari, narxi, qoldig'i, buyurtmasi, hisobi | ✅ | `offers`, `stock`, `orders`, `commission_entries`, `invoices` do'konga bog'langan |
| Tenant frontenddan olinmaydi | ✅ | Sotuvchi manzillari do'konni `myShop(userId)` orqali serverda aniqlaydi. `body.shopId` faqat xaridor tanlovida (savat, taklif), u yerda ruxsat tekshiriladi |
| Avtomatik izolyatsiya testlari (8 holat) | 🟡 | Rol chegaralari testlangan. "A do'kon B ning buyurtmasini ko'rmaydi" degan to'liq to'plam yo'q |
| Bazada RLS | ❌ | Prisma bitta rol bilan ulanadi. RLS uchun har so'rovda `set_config` kerak, bu katta va xavfli o'zgarish (2-bo'limga qarang) |
| Kitobdan boshqa tovarlarga tayyorlik | 🟡 | Katalog kitobga bog'langan. Talabning o'zi "V1 da boshqa sohani qilmang" deydi. Faqat hujjatlashtiriladi |

### Superadmin

| Talab | Holat | Izoh |
|---|---|---|
| Umumiy panel (haqiqiy raqamlar) | 🟡 | Bugungi buyurtma va aylanma, do'konlar, foydalanuvchilar bor. **Sana filtri yo'q** (bugun/kecha/7/30 kun/oy/oraliq). Komissiya daromadi va sotuvchi qarzi moliyada bor, panelda yo'q |
| Do'konni qo'lda ochish | ✅ | Bugun qo'shildi (parol bilan) |
| Tasdiqlash, to'xtatish, qayta yoqish, komissiya | ✅ | |
| **Do'kon ma'lumotini tahrirlash** | ✅ | Hozir faqat sotuvchining o'zi ariza orqali o'zgartiradi |
| **Egani almashtirish / kirishni tiklash** | ✅ | Parol bilan egani o'tkazish kerak |
| Ichki izohlar | ❌ | |
| Do'kon profili bo'limlarga bo'lingan (12 ta) | 🟡 | Ma'lumot, tarix, guvohnoma, ko'rsatkichlar bor. Kitoblar, buyurtmalar, mijozlar, to'lovlar bitta joyda emas |
| Kuzatuv rejimi (do'kon ichini jurnal bilan ko'rish) | ❌ | Yashirin "boshqa odam bo'lib kirish" qilinmaydi: faqat o'qish va har ochilish jurnalga yoziladi |
| Katalog, bo'limlar, moderatsiya, shikoyat, nizo, tarif, promo, banner, tarqatma, xodimlar, sozlamalar, jurnal | ✅ | 26 bo'lim mavjud |
| Kompyuterda ishlaydigan web panel | ❌ | Hozir faqat Telegram ichida. Web panelga kirish uchun Telegram Login va **doimiy domen** kerak |

### Do'kon egasi

| Talab | Holat | Izoh |
|---|---|---|
| Kitob qo'shish, Excel import, ommaviy amal, qoldiq, qoldiq kamayganda xabar | ✅ | |
| Buyurtma holatlari, tez sotuv, chek | ✅ | |
| Hisobot, hisob-kitob, filial, API kaliti, aksiya, kanal | ✅ | |
| **Bosh panel** (bugungi savdo, kutayotgan buyurtma, tugayotgan kitob, "keyin nima qilish kerak") | ✅ | Hozir kitoblar ro'yxati bilan ochiladi |
| **Boshlang'ich yo'riqnoma** (profil → 1-kitob → yetkazish → to'lov → xodim) va progress | ✅ | |
| Rollar | 🟡 | 3 ta: Ega, Menejer, Sotuvchi. Talabda 6 ta va sozlanadigan huquqlar |
| Mijozlar bo'limi | ❌ | Buyurtmalarda xaridor bor, alohida ro'yxat yo'q |
| Kunlik / haftalik xulosa, xabar sozlamalari | ❌ | |

### Xaridor va dizayn

| Talab | Holat | Izoh |
|---|---|---|
| Izlash, filtr, sevimli, savat, buyurtma, profil, sharh | ✅ | |
| Pastki navigatsiya (Bosh, Bo'limlar, Izlash, Sevimli, Savat, Buyurtma, Profil) | ❌ | |
| Dizayn tizimi (token, shrift, bo'shliq, holatlar) | 🟡 | iOS uslubidagi qatlam bor, lekin hujjatlanmagan. **Belgilar emoji**, talab yagona ikonka tizimini so'raydi |
| Yuklanish, bo'sh va xato holatlari | 🟡 | Asosiy ro'yxatlarda bor, hamma joyda emas |
| 16 px dan kichik matn yo'q, 44 px tugma, yonga siljimaslik | ✅ | Har e2e sinovda avtomatik tekshiriladi |

## 2. Sizning qaroringiz kerak bo'lgan joylar

1. **Doimiy server va domen.**
   - Hozir bot sizning kompyuteringizda ishlaydi, manzil vaqtinchalik.
   - Kompyuterda ishlaydigan web panel ham, haqiqiy ishga tushirish ham shusiz bo'lmaydi.
   - Kerak: VPS (masalan Ubuntu) va domen. Qaysi xizmatni tanlashni siz hal qilasiz, pul sarflanadi.
2. **Bazada RLS.**
   - Tavsiyam: hozir qilmaslik.
   - Buning o'rniga 8 holatli izolyatsiya testlari va barcha sotuvchi manzillarini tekshirish (A bosqich).
   - RLS ni server va doimiy baza tayyor bo'lgach, alohida sinab qo'shish mumkin. Uning o'rnatilishi har bir so'rov yo'lini o'zgartiradi.
3. **Rollar soni.**
   - Tavsiyam: 3 ta rolni saqlab, ularga "huquqlarni belgilash" qo'shish.
   - "Omborchi", "Hisobchi", "Mijozlar bilan ishlash" kabilar shu belgilashning tayyor to'plamlari bo'ladi.
   - Migratsiya faqat qo'shimcha bo'ladi.
4. **Emoji o'rniga ikonkalar.**
   - Ilovada SVG ikonkalar to'plami bo'ladi.
   - Chat menyusida emoji qoladi, chunki Telegram tugmasida rasm qo'yib bo'lmaydi.

## 3. Bosqichlar

Har bosqich alohida: kod, test, e2e, hujjat, commit. Avvalgi ishlayotgan imkoniyat o'chirilmaydi. Migratsiyalar faqat qo'shimcha.

| Bosqich | Ichida | Hajmi |
|---|---|---|
| **A. Izolyatsiya** ✅ `tests/isolation.test.ts`: 7 test, 8 holat, teshik topilmadi | 8 holatli test to'plami: buyurtma, kitob, mijoz, moliya, qoldiq, hujjat, begona xodim, superadmin. Barcha sotuvchi va do'kon manzillarini ko'rib chiqish, topilgan teshikni yopish | 1 kun |
| **C. Superadmin markazi** ✅ davrli analitika, komissiya, tahrir, izoh, egani almashtirish, faqat ko‘rish, bo‘limli profil | Panelga sana filtri, komissiya daromadi va sotuvchi qarzi. Do'kon profili bo'limlarga bo'linadi. Do'kon ma'lumotini tahrirlash, ichki izohlar, egani parol bilan almashtirish. Kuzatuv rejimi (faqat o'qish, jurnal, ekranda "Platforma administratori ko'ryapti" belgisi) | 3–4 kun |
| **D. Do'kon egasi** ✅ bugungi panel, ishga tushirish qadamlari, xaridorlar, sozlanadigan huquqlar, bildirishnoma sozlamalari | Bosh panel, boshlang'ich yo'riqnoma va progress, mijozlar ro'yxati, huquqlarni belgilash, kunlik xulosa va xabar sozlamalari | 3–4 kun |
| **B/E. Dizayn va xaridor** ✅ DESIGN.md, SVG ikonkalar, pastki panel, Loaded holatlari | `DESIGN.md` (tokenlar, shrift, bo'shliq, komponentlar), SVG ikonkalar, xaridorga pastki navigatsiya, hamma ekranda yuklanish, bo'sh va xato holatlari | 2–3 kun |
| **F. Bot** ✅ buyruqlar, rolga qarab menyu tugmasi, startapp havolalari | Rolga qarab doimiy menyu, ilovaning kerakli bo'limiga to'g'ridan-to'g'ri havola | 1 kun |
| **H. Ishga tushirish** | Server, domen, webhook rejimi, zaxira nusxa, monitoring, 100 ming kitobda tezlik sinovi, kompyuter uchun web panel | server tanlangach 2–3 kun |
| **I. Tariflar** ✅ | Oddiy (kitob va son ko'rinadi, do'kondagi sotuv, hisob-kitob) va PRO (onlayn buyurtma, to'lov, yetkazish, komissiya, aksiya). Serverga sezilmay ko'chish: `docs/SERVERGA-KOCHISH.md` | bajarildi |

Tavsiya etilgan tartib: **A → C → D → B/E → F → H**.
- A birinchi, chunki xavfsizlik tekshirilmasdan yangi boshqaruv qo'shilmaydi.
- C ikkinchi, chunki siz eng ko'p Superadmin boshqaruvini so'radingiz.

## 4. Qilinmaydigan narsalar

- Kitobdan boshqa soha (kiyim, oziq-ovqat va hokazo): talabning o'zi ham V1 da so'ramaydi.
- Superadminning sotuvchi bo'lib "yashirincha kirishi": faqat ochiq va jurnalga yoziladigan kuzatuv bo'ladi.
- Soxta raqam yoki "ishlayapti" deb ko'rsatiladigan bo'sh tugma bo'lmaydi.
