# 6-bosqich: telefonda tekshirish

To'rtta akkaunt kerak: superadmin, tasdiqlangan do'kon egasi, xodim bo'ladigan ikkinchi odam va xaridor. Savdo ochiq bo'lsin (README, "Savdoni ochish"). AI ni tekshirish uchun `.env` da `ANTHROPIC_API_KEY` bo'lsin. Kalitsiz AI qismi o'tkazib yuboriladi, faqat 4-band tekshiriladi.

## Superadmin
1. "Boshqaruv" → "Foydalanuvchilar": xaridorni ismi, @username yoki telefon raqami bilan toping. Kartada buyurtmalar soni ko'rinadi.
2. "Bloklash": 1 kun, sabab "Sinov". Xaridor botga yozsa, sabab va muddatni ko'radi. Mini App ochilmaydi.
3. "Blokdan chiqarish": xaridorga "cheklov olib tashlandi" xabari keladi, ilova yana ochiladi.
4. "Sozlamalar" → "AI yordamchi": kalit bo'lmasa, "ANTHROPIC_API_KEY yo'q" yozuvi turadi. Kalit bo'lsa, yoqing (kod so'raladi). Shu oy sarfi va so'rovlar soni ko'rinadi.
5. "Sozlamalar" → "Tashqi API" ni o'chiring. Do'konning API kaliti darhol 401 beradi. Qayta yoqing.
6. "Signallar": soatiga bir marta yangilanadi. Signal "Ko'rildi" bilan yopiladi, hech kim o'zi bloklanmaydi.
7. "Do'konlar" → do'kon: 30 kunlik buyurtma, rad, kechikish, javob vaqti, jamoa va filiallar soni.
8. Foydalanuvchi kartasida "Ma'lumot nusxasi": so'rov asosini yozing, JSON fayl chatingizga keladi. "Audit" da yozuv paydo bo'ladi.
9. Xodimni (moderator) bloklashga urining: "Xodim bloklanmaydi" degan xato chiqadi.

## Sotuvchi (do'kon egasi)
1. "Kitob sotaman" → "Jamoa" → "Sotuvchi taklif qilish": havolani nusxalab ikkinchi odamga yuboring.
2. U havolani ochadi va "jamoasiga qo'shildingiz" xabarini oladi. Sizga "jamoaga qo'shildi" xabari keladi.
3. "Filiallar" → "Filial qo'shish": nom, hudud, manzil, "Hozir turgan joyim" yoki koordinata. Saqlang.
4. Kitobni oching, "Filiallarda": ikkinchi filialga 3 dona yozing. Jami son 3 ga oshadi.
5. "Boshqa filialga o'tkazish": 1 dona ko'chiring. Jami o'zgarmaydi.
6. "Tez sotuv": filialni tanlab, kitobni soting. Shu filialdan kamayadi.
7. Kitobga og'irlikni grammda yozing (masalan 1200). Xaridor savatida BTS narxi o'zgaradi.
8. "Ulgurji so'rovlar" → "«Topib bering» xabarlari" → "Faqat o'z viloyatim". Boshqa viloyatdagi so'rov xabari kelmaydi, ro'yxat ochiq qoladi.
9. "Tashqi API" → "1C" nomi bilan kalit yarating. `docs/API.md` dagi curl bilan kitoblar ro'yxatini oling, qoldiqni o'zgartiring. Kitob kartasida yangi son ko'rinadi.
10. Kalitni "Bekor qilish": o'sha curl endi 401 beradi.
11. (AI yoqiq) Yangi kitobda "Qo'shimcha ma'lumot" → "AI bilan yozish": tavsif qoralamasi maydonga tushadi, "Saqlash" ni bosmaguncha saqlanmaydi.
12. (AI yoqiq) "Kanal" navbatidagi postda "Tavsifni o'zgartirish" → "AI bilan yozish".
13. "Jamoa": xodimning vazifasini "Menejer" ga o'zgartiring, keyin "Jamoadan chiqarish". Xodimga xabar keladi.

## Xodim (sotuvchi va menejer)
1. Sotuvchi sifatida "Kitob sotaman": faqat "Buyurtmalar" va "Tez sotuv" ko'rinadi.
2. Buyurtmani qabul qiling: do'kon egasi chatida ham holat o'zgaradi.
3. Menejer sifatida: kitoblar, filiallar, kanal ochiq. Pul, hisobot, promokod va jamoa tugmalari yo'q.
4. O'z do'koningizdagi kitobni savatga qo'shishga urining: "Bu o'zingizning do'koningiz" xatosi chiqadi.
5. Botda "Jamoadan chiqish" → "Ha, chiqaman": do'kon bo'limi yopiladi, egasiga xabar boradi.

## Xaridor
1. Kitob sahifasida (2 va undan ko'p do'kon) "Eng yaqinini ko'rsat": joylashuvga ruxsat bering, do'konlar masofa bo'yicha tartiblanadi, km ko'rinadi.
2. Joylashuvga ruxsat bermang: "Joylashuvni olib bo'lmadi" yozuvi chiqadi, ro'yxat avvalgidek qoladi.
3. Do'kon sahifasida "Filiallar" ro'yxati va xaritadagi joyi.
4. Savatda yetkazishni tanlang, "Tuman" maydonini bosing: viloyat tumanlari taklif qilinadi, o'zingiz ham yozishingiz mumkin.
5. (AI yoqiq) Qidiruvda "AI maslahatchi": "10 yoshli bolaga qiziqarli kitob, 60 ming so'mgacha". Faqat sotuvdagi kitoblar sababi bilan chiqadi, narx kartadagi bilan bir xil.
6. (AI yoqiq) Sutkalik limitdan ko'p so'rang: "Bugungi AI so'rovlari tugadi" chiqadi. Oddiy qidiruv ishlayveradi.
7. (AI o'chiq yoki kalitsiz) Botda ham, ilovada ham AI tugmasi yo'q.
