# O'zgarishlar

## Keyingi versiya (chiqarilmagan)

### Botning yangi tuzilishi: superadmin, do‘kon egasi, xaridor
- **Superadmin do‘kon ochadi:** nom → egasi → login → parol (yoki avtomatik) → telefon/manzil (ixtiyoriy) → tekshirish → yaratish. Login takrorlanmaydi, parol faqat scrypt xeshi. Ekranda login va parol bir marta ko‘rsatiladi.
- **Do‘kon egasi login va parol bilan kiradi** («🔐 Do‘kon kirish»). Birinchi kirishda parolni almashtirmaguncha boshqa tugma ishlamaydi. 5 ta xato urinishdan keyin 15 daqiqa blok va superadminga xabar. Hisob birinchi kirgan Telegram akkauntiga bog‘lanadi. Chiqish bor. Superadmin parolni tiklaydi (hozirgi odam chiqariladi).
- **Do‘kon menyusi:** Kitoblarim (filtr, qidiruv, sahifalar), Yangi kitob (faqat nom, narx, son; muallif va rasm ixtiyoriy; tekshirish ekrani; ikki bosish bitta kitob), Ombor, Do‘konim, Hisob sozlamalari, Chiqish. Kitob sahifasida: narx, son, ±1, nomi, muallif, rasm, yashirish, o‘chirish (tasdiq bilan).
- **Xaridor kirishsiz:** Kitoblar (hamma do‘konlar, narx va son, tugaganlar ko‘rinmaydi), Do‘konlar, Qidirish (lotin/kirill), Yordam. Do‘konlar takliflari birlashtirilmaydi.
- **Superadmin menyusi:** Umumiy ko‘rinish (haqiqiy raqamlar), Yangi do‘kon, Barcha do‘konlar (qidiruv, holat filtri, saralash, sahifalar), do‘kon sahifasi (tahrir, kitoblari, parol tiklash / login berish, to‘xtatish / faollashtirish, tarix), Umumiy katalog (qidiruv, xaridordan yashirish), Xabarlar, Sozlamalar (avvalgi boshqaruv). Ochiq arizalar, tekshiriladigan kitoblar va shikoyatlar bo‘lsa, bosh sahifada tugma chiqadi.
- Botdagi ochiq sotuvchi arizasi standart holatda o‘chiq (`sellerApply` sozlamasi, ilovadagi Sozlamalardan yoqiladi). Eski imkoniyatlar (PRO, buyurtmalar, ilova) o‘chirilmadi.
- Migratsiya `20270103090000_store_accounts` (faqat qo‘shadi): `store_accounts` jadvali, `shops.owner_id` endi bo‘sh bo‘lishi mumkin, `users` ga ikki ustun, `other` kategoriyasi.
- Yangi hujjatlar: `ARCHITECTURE.md`, `DATABASE.md`, `DEPLOYMENT.md`. `docs/QOLLANMA.md` yangilandi.
- Test: `tests/store.test.ts` (superadmin, do‘kon egasi, xaridor, ajratish yo‘llari).

### Avvalgi o‘zgarishlar

- Telefonda ilova to'liq ekranda ochiladi (Telegram 8.0+), pastga surilganda yopilib ketmaydi; sarlavha Telegram tugmalari va telefon "bo'yni" ostiga kirmaydi. Kompyuterda oddiy oyna. Qisqa qo'llanma: `docs/QOLLANMA.md`.
- Tariflar: **Oddiy** va **PRO**. Oddiy do‘kon aksiya, bepul yetkazish, to‘lov hisobi va ulgurji javobni server tomonida ham yoqa olmaydi (`err.planPro`), lekin eski aksiyasini o‘chira oladi. Oddiy: xaridor kitoblarni va ularning sonini ko'radi ("4 dona bor"), do'konga borib oladi; sotuvchi kitob va qoldiqni yuritadi, do'kondagi sotuvni kiritadi va hisobotda hisob-kitobni ko'radi. PRO: qo'shimcha onlayn buyurtma, to'lov, yetkazish, komissiya, aksiyalar, ulgurji so'rovlar. Server tekshiradi: Oddiy do'kon kitobi savatga tushmaydi (`err.shopBasic`), buyurtma va "Topib bering" javobi ham. Superadmin do'kon sahifasida tarifni bir bosishda almashtiradi (audit `shop.plan`, egasiga xabar), do'kon kaliti yaratishda tarifni tanlaydi. Oddiyga o'tganda bu do'kon kitoblari savatlardan olinadi; boshlangan buyurtmalar odatdagidek tugaydi. Hozirgi do'konlar PRO bo'lib qoldi (hech narsa yo'qolmadi), yangilari Oddiy. Migratsiya `20270102090000_shop_plans` (faqat qo'shadi).
- Hisob-kitob: do'kondagi sotuv summasi endi yoziladi (sotuv paytidagi narx × dona). Hisobotda: do'kondagi sotuv summasi, jami tushum (onlayn + do'kon), omborda nechta kitob va qanchalik qiymatda. Ilovada ham, botda ham.
- Serverga ko'chish sezilmaydi: bot manzil o'zgarganini o'zi bilib, har bir foydalanuvchi chatidagi "📚 Ilova" tugmasini yangi manzilga almashtiradi. Qo'llanma: `docs/SERVERGA-KOCHISH.md`.
- Bozordagi narx: sotuvchi kitob qo'shayotganda (ilovada ham, botda ham) shu kitobni boshqa do'konlar yangi holatda qanchaga sotayotganini ko'radi (eng arzon, eng qimmat, o'rtacha) va bir bosishda o'rtacha narxni qo'yadi. Do'kon nomi ko'rsatilmaydi, o'zi va tugagan kitoblar hisobga olinmaydi. `GET /api/shop/price-hint/:id`.
- Xodimlar huquqlari: egasi "Jamoa" sahifasida menejerga hisobot/xaridorlar va aksiyalarni, sotuvchiga kitob qo'shish va narx/sonni o'zgartirishni ochadi. Tayyor to'plamlar: Qat'iy, Ishonchli menejer, Kichik do'kon. Server har so'rovda tekshiradi; pul va jamoa faqat egasida. Migratsiya `20270101090000_staff_rights` (faqat ustun qo'shadi).
- Bildirishnomalar: do'kon xodimi profilda kechki yakun va tugayotgan kitob xabarini o'chira oladi. Buyurtma, to'lov va nizo xabarlari o'chmaydi.
- Xaridorga pastki panel (Bosh, Sevimli, Savat + son, Buyurtma, Profil) va SVG ikonkalar. Bosh sahifadagi takror tugmalar panelga o'tdi.
- Superadmin do'kon sahifasida biznes profili bo'limlarga ajratildi: Egasi va aloqa, Manzil va ish vaqti, Qonuniy ma'lumot.
- `DESIGN.md`: tokenlar, shrift, o'lcham, komponentlar, ikonkalar, holatlar.
- Tuzatildi: React'da bir xil `key` sabab eski sahifa nusxasi ekranda qolib, qidiruvga yozib bo'lmasligi mumkin edi.
- Do'kon egasining bosh sahifasi (D bosqich): "Bugun" kartasi (buyurtmalar, summa faqat egaga, javob kutayotganlar, tugagan va 1 dona qolgan kitoblar, sonini tasdiqlash kerak bo'lganlar), "Do'konni ishga tushirish" qadamlari (progress bilan), Xaridorlar ro'yxati (faqat egasi). `GET /api/workspace`, `GET /api/customers`.
- Bot menyusi (F bosqich): "/" buyruqlari (/start, /buy, /sell, /orders, /cart, /lang, /help) o'zbek va rus tilida; chatdagi "📚 Ilova" tugmasi foydalanuvchining bo'limini (xaridor, sotuvchi, boshqaruv) ochadi; Mini App `startapp` havolasi bilan kerakli bo'limda ochiladi (masalan `startapp=seller_orders`).
- Superadmin markazi (C bosqich, 1-qism):
  - Analitika davri: bugun, kecha, 7 kun, 30 kun, shu oy, o'tgan oy, ixtiyoriy sana (Toshkent vaqti). Yangi raqamlar: platforma komissiyasi, yakunlangan, bekor/rad etilgan, to'lanmagan hisoblar.
  - Do'kon sahifasida: ma'lumotni tahrirlash (asosiy filial ham yangilanadi, egaga xabar boradi), ichki izohlar (sotuvchiga ko'rinmaydi), egani parol bilan almashtirish (eski ega chiqadi, kitob/buyurtma/xodimlar joyida), do'kon ichini faqat ko'rish (har ochilish jurnalga yoziladi, ekranda ogohlantirish).
  - Migratsiya `20261231090000_shop_admin`: `shop_notes` jadvali, `shop_keys.transfer_shop_id`. Faqat qo'shimcha; RLS, grant va triggerlarga tegmaydi.
- Do'konlar izolyatsiyasi testi (`tests/isolation.test.ts`): A do'kon egasi va B do'kon xodimi bir-birining kitobi, buyurtmasi, xaridori, moliyasi, qoldig'i, hujjati, filiali, API kaliti va xodimlariga URL dagi ID orqali ham kira olmaydi. Superadmin ikkalasini ko'radi. Teshik topilmadi.

- Superadmin do'konni o'zi ochadi: Boshqaruv → "➕ Yangi do'kon ochish" (nom, telefon, hudud, manzil, xaritadagi joy, ish vaqti, STIR, parol). Sotuvchi botda "Kitob sotaman" → "🔑 Parol bilan kirish" yoki ilovada parolni yozadi, ofertaga rozi bo'ladi va do'kon darhol tasdiqlangan holda ochiladi (egasi, asosiy filial, rozilik yozuvi, jurnal, superadminga xabar).
- Parol faqat scrypt xeshi bo'lib saqlanadi, bir marta ishlaydi; ishlatilmaguncha almashtirish yoki bekor qilish mumkin. 5 marta xato: 15 daqiqa qulf (boshqaruv logini bilan bitta hisoblagich).
- Yangi `GET /api/offer`, `POST /api/me/shop-key`, `/api/admin/shop-keys` (faqat superadmin). Migratsiya `20261230090000_shop_keys`: faqat yangi jadval.
- Test: `tests/shop-keys.test.ts` (5), e2e ga 1 qadam.

- Ilova iOS uslubida: tizim shrifti (17 px), katta sarlavhalar, xira-shishali yuqori panel, segmentli almashtirgich, chegarasiz kartalar va soyalar, kulrang to'ldirilgan maydonlar, brend rangining och fonidagi ikkinchi darajali tugmalar, o'ngda › o'qli panellar. Telegram ning yorug' va qorong'i mavzusiga o'zi moslashadi. Faqat CSS o'zgardi.

- Chat: bosh ekranlar pastida endi "🏷 Men sotuvchiman" / "🛍 Men xaridorman" (to'g'ridan-to'g'ri o'tish) va "☰ Menyu" (til va Superadmin shu yerda). Har ekrandagi "🌐 Til" olib tashlandi: til Menyu va /lang orqali almashadi.
- Ilova: sotuvchi bosh sahifasida 13 ta tugma o'rniga 3 ta asosiy (Kitob qo'shish, Buyurtmalar, Tez sotuv) va "Ko'proq imkoniyatlar" paneli. Hech bir imkoniyat o'chirilmadi, faqat yig'ildi.
- Ilova: kitob kartasidagi savat tugmasi faqat savatda narsa bo'lsa chiqadi ("🛒 Savatda: N").

- Ilova bosh sahifasi qayta yasaldi: "Kitob olaman / Kitob sotaman" bitta rangli almashtirgich; 🔍 belgili qidiruv; Sevimlilar, Do'konlar, Savat, Buyurtmalar, Profil katta belgili bir qator tugma; Bo'lim va Saralash "Filtr" ichiga yig'ildi; Superadmin burchakda kichik yozuv. Katalog bo'sh bo'lsa, filtrlar o'rniga "Hozircha kitoblar yo'q" va "Kitob sotaman" tugmasi chiqadi.
- `tests/preview.ts`: `EMPTY=1` endigina ochilgan, kitobsiz bozorni ko'rsatadi.

- Boshqaruvga login bilan kirish. 1-oyna: til. 2-oyna: "Kitob olaman", "Kitob sotaman", pastda kichik "🔐 Superadmin" (chatda til tugmasi yonida, ilovada yuqori o'ng burchakda). Bosilsa login so'raladi.
- Login faqat xodim akkauntini ochadi. Begona odam to'g'ri loginni bilsa ham "noto'g'ri" javobini oladi. Login kiritilmaguncha bot va API xodimni oddiy foydalanuvchi deb ko'radi: `/api/admin` manzillari 404.
- Chatda login yozilgan xabar darhol o'chiriladi. 5 marta xato: 15 daqiqa qulf va superadminga xabar. Har urinish jurnalda. Login 12 soat amal qiladi, "Boshqaruvdan chiqish" tugmasi bor.
- `.env` da loginning o'zi emas, scrypt xeshi turadi (`ADMIN_LOGIN_HASH`). O'rnatish va almashtirish: `node scripts/set-admin-login.ts`. Bo'sh qolsa, login so'ralmaydi.
- Migratsiya `20261228090000_admin_login` `users` ga uchta ustun qo'shadi.
- Test: 6 ta yangi test (`tests/admin-login.test.ts`), e2e ga 1 qadam.

- ISBN tashqi bazadan: umumiy bazada yo'q ISBN skanerlansa yoki yozilsa, nom, muallif, nashriyot, yil va bet soni Open Library dan, topilmasa Google Books dan olinadi. Chatda ma'lumot ko'rsatiladi va "To'g'ri, davom etish" yoki "Qo'lda kiritish" tanlanadi. Ilovada forma oldindan to'ladi. Til, bo'lim, rasm va narxni sotuvchi o'zi tanlaydi, karta odatdagidek moderatorga boradi.
- Hech narsa o'ylab topilmaydi: manba bermagan maydon bo'sh qoladi. Google natijasi ISBN aynan mos kelsagina olinadi.
- Natija `isbn_metadata` jadvalida keshlanadi: topilgani 90 kun, topilmagani 7 kun. Manba javob bermasa, keshga yozilmaydi va karta qo'lda ochiladi.
- `.env`: `ISBN_LOOKUP=off` tashqi so'rovni o'chiradi. `GOOGLE_BOOKS_API_KEY` ixtiyoriy: kalitsiz Google ning umumiy kunlik limiti tez tugaydi (sinovda 429 qaytdi), unda faqat Open Library ishlaydi.
- Migratsiya `20261226090000_isbn_lookup` faqat bitta jadval qo'shadi.
- Test: 8 ta yangi test (`tests/isbn.test.ts`), e2e ga 1 qadam.

## 0.6.0: 6-bosqich, Kengayish

- Do'kon jamoasi: egasi havola bilan menejer va sotuvchi taklif qiladi. Sotuvchi faqat buyurtma va do'kondagi sotuvni, menejer pul, hisobot, promokod va jamoadan boshqasini ko'radi. Xodim botdan o'zi chiqib keta oladi.
- Filiallar: har filialda kitob soni alohida. Filialdan filialga ko'chirish, tez sotuvda filial tanlash. Buyurtma avval asosiy filialdan, keyin eng ko'p qolgan filialdan ayiriladi. Xaridor do'kon sahifasida filiallarni ko'radi.
- Kitob sahifasida "Eng yaqinini ko'rsat": masofa telefonning o'zida hisoblanadi, joylashuv serverga yuborilmaydi.
- Kitobning haqiqiy og'irligi: do'kon yozsa, yetkazish narxi shundan hisoblanadi.
- "Topib bering" xabarlari: do'kon butun respublika, faqat o'z viloyati yoki xabarsiz tanlaydi.
- Yetkazish manzilida tumanlar ro'yxati (yozish ham mumkin).
- AI yordamchi (Claude): xaridor oddiy so'z bilan so'raydi, faqat sotuvdagi kitoblar sababi bilan taklif qilinadi. Narx va mavjudlik bazadan. Sotuvchiga tavsif va kanal posti qoralamasi. Kunlik limit va oylik dollar chegarasi. Kalit bo'lmasa yoki o'chiq bo'lsa, umuman ko'rinmaydi. Odatda o'chiq.
- Tashqi API (`/v1`): do'kon o'z dasturidan (1C, kassa) narx va qoldiqni yangilaydi, buyurtmalarni o'qiydi. Kalit ilovada yaratiladi, bir marta ko'rinadi, bekor qilinadi. Tavsif: `/v1/openapi.json`, `docs/API.md`.
- Boshqaruv: foydalanuvchini topish, sabab va muddat bilan bloklash, blokdan chiqarish, rasmiy so'rov bo'yicha ma'lumot nusxasi. Bloklangan odam sababni ko'radi.
- Shubhali holatlar (har soat): xodim o'z do'konidan buyurtma yoki sharh, ko'p bekor qilish, bitta telefonda ko'p hisob, ko'p rad etish. Signal faqat ko'rsatiladi, hech kim o'zi bloklanmaydi.
- Do'kon kartasida 30 kunlik ko'rsatkichlar: buyurtma, rad, kechikish, javob vaqti, reyting.
- Yetkazish xizmatlari bilan ulanish yo'q (rasmiy hujjat va shartnoma kerak). Tariflarni usul va viloyat bo'yicha yoqib o'chirish oldingidek ishlaydi.
- Migratsiya `20261224090000_expand` faqat qo'shadi. 0.5.0 bazasida sinaldi: qatorlar, qoldiq, 12 trigger joyida, yangi CHECK shartlari ishlaydi.
- Test: ertalabki xabar sinovi soat 09:30 dan oldin yiqilardi (vaqtga bog'liq edi), tuzatildi.

## 0.5.0: 5-bosqich, O'sish

- Maktab ro'yxati: matn, Excel yoki rasmdan kitoblar topiladi va eng kam do'kondan savatga yig'iladi. 11 nusxadan boshlab do'konlardan ulgurji narx so'raladi.
- Sevimli kitob arzonlashsa yoki qayta sotuvga chiqsa, xabar keladi.
- Do'kon kanali: yangi kitob va chegirmalar jadval bo'yicha chiqadi, oldindan ko'rish va tahrirlash, tugaganda "Tugadi", har post bo'yicha ochilish, savat va buyurtma soni.
- Aksiyalar: do'kon va platforma promokodi, to'plam narxi, bepul yetkazish.
- Bonus ballari va do'st taklifi. Odatda o'chiq.
- Xabar tarqatish: guruh tanlash, o'ziga sinash, son va kod bilan tasdiqlash, to'xtatish va davom ettirish. Haftasiga ko'pi bilan 2 ta reklama, o'chirish tugmasi har xabarda.
- Bosh sahifada bannerlar ("Reklama" belgisi bilan) va to'plamlar.
- Reklama havolalari: har havola nechta odam, xaridor va aylanma keltirgani.
- Analitika, do'kon hisoboti va Excel, superadminga 9:00 da, do'konga 21:00 da kun yakuni.
- Worker yuboradigan hamma xabar bitta hisoblagichdan o'tadi: sekundiga 25 tadan oshmaydi.
- Migratsiya `20261222090000_growth` jadval va ustun qo'shadi, ikkita CHECK shartini kengaytiradi. 0.4.0 bazasida sinaldi: buyurtma, komissiya va sevimlilar joyida.

Hali yo'q: AI yordamchi, filiallar, yetkazish xizmatlari bilan ulanish (6-bosqich).

## 0.4.0: 4-bosqich, Pul

- Onlayn to'lov: Click (Prepare, Complete) va Payme (Merchant API ning hamma metodi). Pul to'g'ridan-to'g'ri do'kon hisobiga tushadi.
- Do'kon kalitlarni ilovada kiritadi, ular shifrlanadi va qaytib ko'rsatilmaydi. Sinov to'lovi o'tmaguncha xaridorlarga ochilmaydi.
- Imzo, summa va buyurtma har so'rovda tekshiriladi. Takroriy va parallel so'rov pulni ikki marta hisoblamaydi.
- "To'lov kutilmoqda" holati, eslatma, muddati o'tsa o'zi bekor bo'ladi. Ishonchli do'konga darhol to'lash mumkin.
- Bekor bo'lgan to'langan buyurtma uchun qaytarish majburiyati: do'konga xabar, 3 kunda bir eslatma, superadminga ogohlantirish.
- 3 ta buyurtmasini olmagan xaridor endi onlayn to'lab buyurtma bera oladi.
- Payme yuborgan soliq cheki buyurtmaga o'zi biriktiriladi.
- Komissiya yakunlangan buyurtmadan yoziladi, qaytarilsa qaytadi. Oylik hisob, PDF, muddat eslatmasi, do'konga alohida foiz.
- "Moliya" bo'limi: qarzlar, hisoblar, qaytarishlar, Excel, har kuni Payme bilan solishtirish.
- Nizolar ro'yxatida ariza necha kundan beri ochiqligi ko'rinadi.
- Migratsiya `20261220090000_payments` faqat qo'shadi. 0.3.0 bazasida sinaldi: buyurtma joyida, yakunlangan eski buyurtma komissiyasi hisobga tushdi.

Hali yo'q: Click bilan avtomatik solishtirish (rasmiy hujjat matni kerak), Uzum Bank, elektron hisob-faktura.

## 0.3.0: 3-bosqich, Savdo

- Savat do'konlar bo'yicha, har do'konga alohida buyurtma. Hammasi bitta do'konda arzonroq bo'lsa, shuni taklif qiladi.
- Bir sahifada rasmiylashtirish: yetkazish usuli, manzil, joylashuv, sovg'a, yakuniy summa tasdiqlashdan oldin.
- Yetkazish tariflari viloyat va vazn bo'yicha. Olib ketish 4 xonali kod bilan.
- Do'kon chatda: qabul, rad (sababi bilan), jo'natish, topshirish, yozishma, PDF yorliq, fiskal chek.
- Javobsiz buyurtma: 30 va 60 ish daqiqasida eslatma, 2 ish soatida bekor va do'kon bahosiga ta'sir.
- Qaytarish arizasi 10 kun ichida, rasm bilan. Do'kon rad etsa yoki 2 ish kuni jim tursa, qaror superadminda.
- Sharh faqat kitobni olgan odamdan. Matni o'zgarmaydi, do'kon bir marta javob yozadi.
- "Topib bering", "Tez sotuv", "Do'konga savol", kam qolgan kitoblar va qoldiqni tasdiqlash xabarlari.
- Profil: ma'lumotni yuklab olish va akkauntni o'chirish.
- Kartada do'konlar yetkazish bilan umumiy narx bo'yicha turadi.
- Superadmin: buyurtmalar, nizolar, tariflar, savdoni ochish. Komissiya va savdoni ochish ikki bosqichli kod so'raydi.
- Tuzatildi: qoldiq "eskirgan" ro'yxatiga 30 emas, 14 kundan keyin tushadi va shu yerda tasdiqlanadi.
- `BOSHLASH.cmd`: bitta bosish bilan ishga tushirish.
- Migratsiya `20261218090000_trade` faqat qo'shadi. 0.2.0 bazasida sinaldi: qoldiq va jurnal joyida.

Hali yo'q: onlayn to'lov va komissiya hisob-kitobi (4-bosqich).

## 0.2.0: 2-bosqich, Katalog

- Umumiy kitob bazasi: bitta kitob, bitta karta, ko'p do'kon. Bo'limlar, mualliflar, nashriyotlar.
- Kitob qo'shishning 5 yo'li: kamera skaneri (ketma-ket), shtrix-kod rasmi yoki raqami chatda, nomidan topish, yangi karta, Excel/CSV.
- Qidiruv: lotin va kirill bir xil, harf xatosiga chidamli, ISBN, muallif, nashriyot. Filtr, saralash, sevimlilar, do'kon sahifasi, ulashish, inline rejim.
- Sotuvchi: narx, qoldiq, chegirma, yashirish, ommaviy amallar, qoldiqni tasdiqlash. Har qoldiq o'zgarishi `stock_movements` da.
- Superadmin: yangi kitoblarni birdan tasdiqlash, tuzatish, dublikatlarni birlashtirish, shikoyatlar, bo'limlar, bazaga import.
- Rasmlar WebP ga o'giriladi, diskda yoki S3 da turadi. Ishlatilmagan rasm bir haftada o'chadi.
- Yangi sinovlar: Chrome da ilovani bosib chiqish (`npm run e2e`), 100 000 kitobda tezlik (`npm run bench`).
- Migratsiya `20261217120000_catalog` faqat qo'shadi, eski jadvallardagi ma'lumotga tegmaydi.

Hali yo'q: savat, buyurtma, do'konga savol, "Topib bering", "Tez sotuv" (3-bosqich).

## 0.1.0: 1-bosqich, Poydevor

- Uch til, bo'lim tanlash, oxirgi bo'limni eslab qolish, deep link: `seller`, `buyer`, `shop_ID`, `src_KOD`, `inv_TOKEN`.
- Do'kon arizasi: 5 qadam, saqlab davom ettirish, tuzatib qayta yuborish, ofertaga rozilik versiyasi va vaqti.
- Superadmin: arizani tasdiqlash, qaytarish, do'konni to'xtatish va ochish, jurnal. Chatda va Mini App da.
- Mini App: xodimlar va huquqlar, ikki bosqichli kod, sozlamalar, matnlar, oferta versiyalari.
- Xabar navbati, xizmat to'xtashini kuzatish, hujjat muddati haqida ogohlantirish, `/health`.

Bu versiyada yo'q edi: kitob katalogi, qidiruv va inline rejim (0.2.0 da qo'shildi), savat va buyurtma (3-bosqich),
shaxsiy ma'lumotni yuklab olish va akkauntni o'chirish (3-bosqich, sinovdan oldin).
