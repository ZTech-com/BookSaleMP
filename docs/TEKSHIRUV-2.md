# 2-bosqich: telefonda tekshirish

Uchta akkaunt qulay: superadmin, tasdiqlangan do'kon egasi va xaridor. 📱 belgisi bor bandlar HTTPS manzil talab qiladi.
Bir nechta haqiqiy kitob tayyorlab qo'ying, kamida bittasida shtrix-kod bo'lsin.

## Sotuvchi
1. "Kitob sotaman" → "Kitob qo'shish". Kitobning shtrix-kodini suratga olib yuboring: kod o'qiladi, kitob bazada yo'qligi aytiladi.
2. "Yangi karta ochish": nom, muallif va boshqa savollarga javob bering, muqova rasmini yuboring, narxga `45000 3` yozing.
3. "Moderatorga yuborildi" chiqadi. Xaridor akkauntida bu kitob hali ko'rinmasin.
4. Superadmin tasdiqlagach, o'sha shtrix-kodni yana yuboring va narx yozing. Vaqtni o'lchang: 30 soniyadan oshmasin.
5. Narx o'rniga "salom" yozing: xato nima ekani aytiladi.
6. "Yangi karta ochish" da "Bu ishlatilgan kitob" ni tanlang: holati va kamida 2 ta rasm so'raladi.
7. "Excel namuna" ni oching, 2–3 qator to'ldirib chatga yuboring. Bitta qatorda narxni ataylab xato yozing: qator raqami va sababi chiqadi.
8. "Kitoblarim" → kitob: qoldiqni 0 qiling. Xaridor akkauntida kitob qidiruvdan yo'qoladi. Qoldiqni qaytaring.
9. "Chegirma" qo'ying: xaridorda yangi narx ko'rinadi. Keyin chegirmani oling.
10. "Yashirish", so'ng "Ko'rsatish": xaridorda yo'qoladi va qaytadi.
11. 📱 Ilovada "Kitob qo'shish" → "Skanerlash": kamera ruxsatini bering, ketma-ket 3 ta kitobni skanerlang.
12. 📱 Ilovadagi ro'yxatda narxni o'zgartiring va +/− ni bosing.
13. 📱 "Ommaviy amal": ikki kitobni tanlab, narxini birdan o'zgartiring.

## Xaridor
1. Chatga kitob nomini lotinda yozing, keyin kirillda: natija bir xil.
2. Nomni bitta harf xato bilan yozing: kitob baribir chiqadi.
3. Shtrix-kod rasmini yuboring: kitob kartasi darhol ochiladi.
4. Kartada narx, do'kon nomi, manzil va holati to'g'ri.
5. "Sevimli" ni bosing, so'ng "Sevimlilar" ni oching.
6. "Katalog" dan bo'limga kiring, sahifalarni varaqlang.
7. "Ulashish" orqali kitobni do'stingizga yuboring. Havola o'sha kitobni ochsin.
8. Boshqa chatda `@bot_nomi kitob nomi` yozing (avval BotFather da `/setinline`): ro'yxat chiqadi, tanlangani yuboriladi.
9. Bazada yo'q kitobni yozing: bo'sh ekran emas, tushuntirish chiqadi.
10. 📱 Ilovada qidiring, kartani oching, orqaga qayting: qidiruv so'zi va joyingiz saqlangan.
11. 📱 Filtr: viloyat va narx oralig'i. "Bugun olib ketish mumkin" faqat hozir ishlayotgan do'konlarni qoldiradi.
12. 📱 "Xaritada ko'rish" do'kon joyini ochadi.
13. 📱 Kitobga shikoyat yuboring. Telefonni tungi mavzuga o'tkazing: hamma yozuv o'qiladi.

## Superadmin
1. Yangi karta haqida xabar keladi (9:00–21:00, soatiga ko'pi bilan bitta). "Boshqaruv" → "Yangi kitoblar".
2. Kartani oching, tasdiqlang. Sotuvchiga xabar boradi, kitob xaridorga ko'rinadi.
3. Boshqa kitobni "Yashirish" → sabab tanlang. Sotuvchi sababni ko'radi, xaridorda kitob yo'qoladi.
4. "Qayta ochish" bilan qaytaring.
5. "Shikoyatlar": xaridor yuborgani turadi. "Shikoyat asossiz" bilan yoping.
6. 📱 "Kitoblar": bir nechtasini belgilab, birdan tasdiqlang.
7. 📱 Bitta kitobning ikki kartasini birlashtiring: ikkala do'kon bitta kartada chiqadi, eski havola ham ishlaydi.
8. 📱 Karta nomini tuzating: qidiruv yangi nom bilan topadi.
9. 📱 "Bo'limlar": bitta bo'limni yashiring, xaridorda yo'qolsin. Qaytaring.
10. 📱 "Bazaga Excel import": namunani yuklang, to'g'ri qatorlarni kiriting.
11. "Jurnal": tasdiqlash, yashirish va birlashtirish kim va qachon qilgani bilan turadi.
12. 📱 Moderator huquqli xodim: kitoblarni ko'radi, sozlamalar va xodimlarni ko'rmaydi.

## Hali tekshirilmagan

- Haqiqiy Telegram: bot, inline rejim, rasm yuborish. Testlar soxta Telegram javoblari bilan o'tgan.
- Haqiqiy telefon kamerasi. Chrome da kamera o'rniga shtrix-kod videosi berilgan.
- Haqiqiy S3 ombori. Kod mahalliy soxta server bilan sinalgan.
- Docker, nginx, zaxira nusxa va tiklash. Bu kompyuterda Docker yo'q.
- Tezlik shu kompyuterda o'lchangan, serverda boshqacha bo'lishi mumkin.
