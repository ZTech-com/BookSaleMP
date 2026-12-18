# 4-bosqich: telefonda tekshirish

Uchta akkaunt kerak: superadmin, tasdiqlangan do'kon egasi va xaridor. Click va Payme serveringizga internet orqali so'rov yuboradi, shuning uchun haqiqiy HTTPS manzil (`PUBLIC_URL`) shart.
Do'konning Click yoki Payme bilan shartnomasi va kabineti bo'lsin. Kalitlarni hech kimga, jumladan chatga ham yubormang: ular faqat ilovaga kiritiladi.

## Superadmin
1. "Sozlamalar": bank rekvizitini yozing, "Payme orqali to'lov yoqilgan" ni belgilang. Kod so'raladi.
2. Xuddi shu yerda Payme ni o'chiring: kod so'ralmaydi, xaridorlarda onlayn to'lov yo'qoladi. Qayta yoqing.
3. "Do'konlar" → do'kon → "Alohida komissiya belgilash": 3% yozing. Do'kon egasiga xabar boradi.
4. "Moliya": shu oydagi savdo, onlayn to'lov, do'konlar qarzi ko'rinadi.
5. Moliya xodimini taklif qiling: u moliyani ko'radi, sozlamalarni ko'rmaydi.
6. "Excel ni chatga yuborish": ikki varaqli fayl keladi, uni telefonda oching.
7. "Komissiya hisoblari" → hisob → "Hisobni ochish": PDF chatga keladi.
8. "To'lov tushdi": hujjat raqamini yozmasdan bosib bo'lmaydi. Yozib belgilang, do'konga xabar boradi.
9. Xato belgilangan hisobni sababi bilan "To'lanmagan holatga qaytarish".
10. Ertasi kuni ertalab "Payme bilan solishtirish": "Mos keldi", "Farq bor" yoki "Solishtirib bo'lmadi" turadi.
11. "Nizolar": ochiq nizo necha kundan beri turgani ko'rinadi. Onlayn to'langan buyurtmada "Pul qaytarilsin" ni tanlang, do'konga qaytarish haqida xabar boradi.
12. "Jurnal": sozlama, komissiya va hisob kim tomonidan o'zgartirilgani turadi. Kalitlarning o'zi ko'rinmaydi.

## Sotuvchi (do'kon egasi)
1. Ilova → "Kitob sotaman" → "Hisob-kitob" → "Payme ni ulash": kassa ID si, kalit va sinov kalitini kiriting.
2. Chiqqan manzilni Payme Business kabinetidagi kassa sozlamasiga qo'ying. Hisob maydoni `order_id` deb nomlansin.
3. "Sinov to'lovini ochish": Payme sinov sahifasida 1 000 so'mni to'lang. "Holatni yangilash" → "To'lov tizimi bilan aloqa bor".
4. "Xaridorlarga ochish" ni bosing. Sinovdan oldin bu tugma chiqmaydi.
5. Click uchun ham shunday: Merchant ID, Service ID, maxfiy kalit, so'ng Prepare va Complete manzillari. Click sinovi haqiqiy 1 000 so'm bilan o'tadi.
6. Onlayn buyurtmani "Qabul" qiling: "To'lov kutilmoqda" bo'ladi. To'lov tushganda xabar keladi va yig'ish boshlanadi.
7. Pul o'z Payme yoki Click hisobingizga tushganini kabinetda ko'ring.
8. To'langan buyurtmani xaridor bekor qilsin: "pulni qaytaring" xabari keladi.
9. Payme da qaytaring: buyurtmada "qaytarildi" belgisi o'zi paydo bo'ladi. Click da qaytargach, "Pulni qaytardim" ni bosing.
10. Chatda "Hisob-kitob": qarz, shu oy komissiyasi, hisoblar va qaytarishlar.
11. Kalitni almashtiring: onlayn to'lov yopiladi va yangi sinov so'raladi.

## Xaridor
1. Savatda "To'lov usuli" faqat hisobi ulangan do'konda chiqadi. "Onlayn" ni tanlang.
2. Do'kon qabul qilgach, chatga to'lov xabari keladi. Buyurtmani oching, Payme yoki Click tugmasini bosing.
3. Summa va buyurtma raqami to'g'ri turganini ko'ring, to'lang. Buyurtma bir daqiqa ichida "Yig'ilmoqda" ga o'tadi.
4. O'sha havolani qayta oching: ikkinchi marta to'lab bo'lmaydi.
5. To'lov oynasini ochib, to'lamay yoping. Payme da 12 soatgacha, Click da 15 daqiqagacha buyurtmani bekor qilib bo'lmasligi mumkin.
6. Boshqa buyurtmani to'lamay qoldiring: eslatma keladi, 24 soatdan keyin o'zi bekor bo'ladi.
7. To'langan buyurtmani bekor qiling: "do'kon pulni qaytaradi", keyin "qaytarildi" xabari keladi.
8. Payme orqali to'langan buyurtmada soliq cheki o'zi paydo bo'ladimi, tekshiring. Bu Payme kassasining sozlamasiga bog'liq.

## Hali tekshirilmagan

- Haqiqiy Click va Payme. Javoblar rasmiy hujjat va modullar bo'yicha yozilgan, lekin ularning serveri bilan hali bog'lanilmagan.
- Payme bilan kunlik solishtirish: hujjatda kassa kaliti bu so'rovga yarashi aniq yozilmagan. Yaramasa, "Solishtirib bo'lmadi" chiqadi, jim o'tib ketmaydi.
- Haqiqiy Telegram va telefon, Docker, nginx, zaxira nusxa.
