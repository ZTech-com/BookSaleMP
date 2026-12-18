# 3-bosqich: telefonda tekshirish

Uchta akkaunt kerak: superadmin, tasdiqlangan do'kon egasi va xaridor. Superadmin o'z do'koni nizosini hal qila olmaydi, shuning uchun do'kon boshqa akkauntda bo'lsin.
Savat va rasmiylashtirish ilovada ochiladi, ya'ni HTTPS manzil (`PUBLIC_URL`) shart.

## Superadmin
1. "Boshqaruv" → ilova → "Xavfsizlik": ikki bosqichli kodni yoqing.
2. "Sozlamalar": MChJ nomi va STIR ni yozmasdan "Savdo ochiq" ni belgilang. Saqlanmasin, sababi aytilsin.
3. MChJ nomi va STIR ni yozib, kod bilan saqlang. Xaridorda "Savat" va "Buyurtmalarim" paydo bo'ladi.
4. "Yetkazish tariflari": bitta tashuvchi uchun hamma viloyatga narx kiriting, keyin bitta viloyatnikini o'zgartiring.
5. "Buyurtmalar": raqam va do'kon nomi bilan qidiring, kartasini oching.
6. Do'kon rad etgan ariza bo'yicha xabar keladi. "Nizolar" dan ochib, sababini yozib qaror chiqaring. Ikkala tomonga xabar boradi.
7. Kitob sahifasidagi sharhni sababini yozib yashiring.
8. "Jurnal": tarif, sozlama, nizo qarori va yashirilgan sharh kim tomonidan qilingani bilan turadi.
9. "Savdo ochiq" ni olib tashlang (kod so'ralmaydi). Xaridorda savat tugmalari yo'qoladi. Qaytaring.
10. Yordam xodimini taklif qiling: u buyurtma va nizolarni ko'radi, sozlamalarni ko'rmaydi.

## Xaridor
1. Chatda kitobni toping, do'konni tanlang, "Savatga" ni bosing.
2. "Do'konga savol" yozing. Javob shu chatga keladi, do'kon raqamingizni ko'rmaydi.
3. Ilovada savatni oching: viloyat almashsa, yetkazish usuli va narxi o'zgaradi. Yakuniy summa tugmada turadi.
4. Roziligingizni belgilab, buyurtma bering. Raqami chiqadi.
5. Ikkita do'kondan kitob oling: har do'kon uchun alohida buyurtma ochiladi.
6. Do'kon qabul qilmasdan oldin buyurtmani bekor qiling.
7. Olib ketish buyurtmasi: 4 xonali kod chiqadi. Do'konda shuni ayting.
8. Jo'natilgan buyurtmada trek raqami keladi. "Kitobni oldim" ni bosing.
9. Chek biriktirilganda xabar keladi, buyurtma ichidan ochiladi.
10. Kitobga baho bering. U kitob sahifasida va do'kon bahosida ko'rinadi.
11. Qaytarish arizasini rasm bilan yuboring.
12. Bazada yo'q kitobni qidiring → "Topib bering". Do'kon javobidan to'g'ridan-to'g'ri savatga o'ting.
13. "Profil" → "Ma'lumotlarimni yuklab olish": fayl chatga keladi.
14. Sinov akkauntini o'chiring: ochiq buyurtma bo'lsa, rad etiladi.

## Sotuvchi
1. Yangi buyurtma xabari ovoz bilan keladi: kitoblar, summa, viloyat, usul. Telefon va manzil hali ko'rinmaydi.
2. "Qabul": telefon va manzil ochiladi.
3. "Xaridorga yozish": xabar xaridor chatiga boradi.
4. "Qadoq yorlig'i": PDF keladi. Chop etib, QR kodni skanerlang: buyurtma ochiladi. Sovg'ada narx yozilmagan.
5. Pochta usulida "Jo'natildi": trek raqami so'raladi.
6. Olib ketishda "Topshirildi": avval xato kod yozing, o'tmasin. Keyin to'g'risini.
7. Chekdagi QR kod ochadigan soliq.uz havolasini yoki chek rasmini biriktiring.
8. Boshqa buyurtmani "Rad" → "Kitob qolmagan": qoldiq 0 bo'ladi, xaridorga boshqa do'kondagisi taklif qilinadi.
9. Bitta buyurtmaga ataylab javob bermang: 30 va 60 daqiqada eslatma, 2 ish soatida o'zi bekor bo'ladi.
10. Qaytarish arizasiga ilovada javob bering.
11. "Tez sotuv": shtrix-kod rasmini yuboring, kitobni tanlang. Qoldiq bittaga kamayadi.
12. "So'rovlar": xaridor qidirayotgan kitobga o'z ro'yxatingizdan javob bering.
13. Ertasi kuni 9:00 dan keyin kam qolgan kitoblar haqida bitta xabar keladi.

## 5 ta do'kon bilan sinovdan oldin

- MChJ va STIR yozilgan, oferta matnini yurist tasdiqlagan.
- Tariflar tashuvchilarning hozirgi narxi bilan kiritilgan. Dastur narxlarni o'zi bilmaydi.
- Har do'kon bitta sinov buyurtmasini boshidan oxirigacha o'tkazgan.

## Hali tekshirilmagan

- Haqiqiy Telegram, haqiqiy telefon, joylashuv ruxsati va chop etilgan yorliq.
- soliq.uz havolasi faqat manzili bo'yicha tekshiriladi. Chekdagi summa buyurtmaga mosligi solishtirilmaydi.
- Docker, nginx, zaxira nusxa va tiklash. Bu kompyuterda Docker yo'q.
- 5 ta haqiqiy do'kon bilan sinov.
