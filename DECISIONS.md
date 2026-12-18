# Qaror jurnali

## Tasdiqlangan rejadan

- Savdo MChJ belgilanguncha yoqilmaydi. Pul do'konga tushadi. Komissiya 0%, keyin 5%. Diniy adabiyot yopiq.
- "Topib bering", "Tez sotuv" va oddiy nizo ekrani 3-bosqichga olinadi. Qaytarish "Yakunlandi"dan keyin ham 10 kun ochiq.

## 1-bosqich

| Qaror | Sabab |
|---|---|
| Redis va BullMQ hali yo'q. Xabar navbati PostgreSQL dagi `outbox` jadvalida | Hozir faqat xabar yuborish bor. Amal va uning xabari bitta tranzaksiyada saqlanadi, yo'qolmaydi. Redis 5-bosqichdagi ommaviy tarqatish bilan qo'shiladi |
| Kompyuterda va testda PostgreSQL npm paketidan (`embedded-postgres`) ishlaydi | Docker o'rnatilmagan, SQLite esa boshqacha ishlaydi va xatoni yashiradi |
| Prisma 7, 8 emas | 8-versiya hali barqaror emas (rc) |
| Hujjatlar server diskida. S3 2-bosqichda kitob rasmlari bilan keladi | S3 ni hozir sinab bo'lmaydi, sinalmagan kod qo'shilmadi |
| Guvohnoma rasmi qayta kodlanadi | Lokatsiya kabi yashirin ma'lumot va zararli tarkib saqlanmaydi |
| STIR o'rniga 14 xonali JSHSHIR ham qabul qilinadi | Yakka tartibdagi tadbirkorlar uchun |
| Bir egaga bitta do'kon | Filiallar 6-bosqichda. `branches` jadvali boshidan bor |
| Bir xil STIR taqiqlanmaydi, superadminga ogohlantirish chiqadi | Taqiq bo'lsa, birov boshqaning STIR raqamini band qilib qo'yishi mumkin |
| Huquqi yo'q odamga boshqaruv manzillari 404 beradi | U bu bo'lim borligini bilmasin |
| TOTP hozir xodim amallarida so'raladi | Komissiya va ommaviy xabar keyingi bosqichlarda, ular ham shu tekshiruvdan o'tadi |
| Birinchi oferta darhol, do'konlar paydo bo'lgach kamida 30 kundan keyin kuchga kiradi | 10-bo'lim talabi |
| `npm run dev` belgilangan sinov ofertasini qo'yadi, server qo'ymaydi | Arizani sinash uchun. Serverda oferta bo'lmasa, ariza yuborilmaydi |
| Kirill matni lotindan avtomatik hosil qilinadi | Ikki matn bir-biridan uzoqlashib ketmaydi. Superadmin istalganini o'zgartiradi |

## 2-bosqich

| Qaror | Sabab |
|---|---|
| Sotuvchi ochgan yangi karta avval moderatorga boradi. Bazada tasdiqlangan kitob darhol sotuvga chiqadi | Umumiy baza toza qoladi, shtrix-kod bilan qo'shish esa kutmaydi. Moderator bir sahifani birdan tasdiqlaydi |
| Superadmin importi faqat yangi kitob qo'shadi, bor kartani o'zgartirmaydi | Bitta fayl tekshirilgan kartalarni buzib qo'ymasin |
| ISBN bo'lmagan EAN-13 ham qabul qilinadi | Ko'p mahalliy kitoblarda oddiy shtrix-kod turadi |
| "Savatga", "Hozir olish", "Do'konga savol" tugmalari 3-bosqichgacha yo'q | Ishlamaydigan tugma bo'lmasin |
| Narx bo'yicha saralash kitob narxiga qaraydi | Yetkazish narxi 3-bosqichda paydo bo'ladi, shunda jami bo'yicha saralanadi |
| 30 kun tasdiqlanmagan qoldiq ro'yxatda pastroq. Eslatma xabari 3-bosqichda | Buyurtma bo'lmaguncha eslatma ortiqcha xabar bo'ladi |
| Diniy adabiyot bo'limi qulflangan | Ekspertiza xulosasini tekshirish jarayoni kelishilmagan. Dastur ham uni ochmaydi |
| Qidiruv jurnalida kim qidirgani yozilmaydi, 180 kunda o'chadi | Nima yetishmayotganini bilishga so'zning o'zi yetadi |
| Yangi kitoblar haqida moderatorga soatiga ko'pi bilan bitta xabar, 9:00–21:00 | Har karta uchun xabar kelsa, ularni o'qimay qo'yadi |
| Rasmlar odatda diskda, S3 ixtiyoriy. Guvohnomalar doim server diskida | Boshlash uchun tashqi xizmat shart emas, shaxsiy hujjat tashqariga chiqmaydi |
| Filtr va saralash faqat Mini App da | Chatda 8 ta filtr tugmalari chalkash. Chatda qidiruv va bo'limlar bor |
| Birlashtirilgan karta o'chmaydi: eski havola, shtrix-kod va nom yangi kartaga olib boradi | Ulashilgan havolalar ishlayveradi |
| o'/u va q/k almashsa, yarim xato hisoblanadi | Telefonda eng ko'p uchraydigan yozilish: "utgan kunlar" |
| Aniq shtrix-kod yuborilsa, ro'yxatsiz karta ochiladi | Bir bosish kam |
| Excel namunasi loyihada tayyor fayl | Uni yasaydigan kutubxonada zaiflik bor, shuning uchun u serverga o'rnatilmaydi |

## 3-bosqich

| Qaror | Sabab |
|---|---|
| Savdo MChJ nomi va STIR siz ochilmaydi, yopiq paytda uning tugmalari ko'rinmaydi | Tasdiqlangan reja |
| Naqd buyurtma qabul qilinganda darhol "Yig'ilmoqda" ga o'tadi, tarixda ikkala qadam yoziladi | Kutiladigan to'lov yo'q, ortiqcha bosish kerak emas. "To'lov kutilmoqda" 4-bosqichda |
| Kitob buyurtma berilganda band bo'ladi, bekor, rad yoki qaytishda qoldiqqa qaytadi | Oxirgi nusxa ikki kishiga sotilmaydi |
| Summa serverda qayta hisoblanadi. Odam ko'rgan summadan farq qilsa, buyurtma ochilmaydi | Keyin qo'shimcha to'lov chiqmasligi kerak |
| Xaridor jo'natilgunga qadar bekor qila oladi | Jo'natilgan kitob uchun do'kon pul to'lagan bo'ladi |
| Telefon va manzil do'konga qabul qilingandan keyin ochiladi | Rad etilgan buyurtmadan raqam yig'ilmasin |
| Cheksiz buyurtma "Yakunlandi" ga o'tmaydi. Do'konga har kuni eslatiladi | Fiskal chek majburiy |
| Chek havolasi faqat soliq.uz dan, yoki rasm | Boshqa manzildagi havola chek emas |
| Pulni qaytarishni do'kon o'zi bajaradi, dastur faqat qarorni yozadi | Pul platformadan o'tmaydi |
| Qaytarilgan kitob qoldiqqa o'zi qo'shilmaydi | U nuqsonli bo'lishi mumkin, do'kon o'zi qo'shadi |
| Xodim o'z do'koni yoki o'z buyurtmasi nizosini hal qila olmaydi | Manfaatlar to'qnashuvi |
| 3 marta olinmagan buyurtmadan keyin naqd to'lov yopiladi | Naqd buyurtmada do'konning yagona himoyasi |
| Vaqtida javobsiz qolgan buyurtma do'kon bahosiga 1 ball bo'lib 180 kun ta'sir qiladi | Spetsifikatsiya ta'sirni talab qiladi, o'lchamini aytmaydi |
| Komissiya foizi buyurtma ichida saqlanadi. Dastlabki 90 kun do'kon tasdiqlangandan hisoblanadi | Keyin foiz o'zgarsa, eski buyurtma o'zgarmaydi |
| Vazn bet soni va muqovadan taxmin qilinadi, do'kon uni tasdiqlamaydi | Tasdiqlash qadami hali yo'q, quyidagi ochiq ro'yxatda |
| "Topib bering" ga javob do'konning haqiqiy taklifi bo'ladi | Narx va qoldiq rost bo'ladi, xaridor oddiy savatga o'tadi |
| Savat va rasmiylashtirish faqat ilovada | Manzil va usul tanlash chatda juda ko'p qadam |
| Akkaunt o'chsa, buyurtma yozuvi ism, telefon va manzilsiz qoladi | Do'kon hisobi uchun summa va kitoblar kerak |
| Kam qolgan kitoblar xabari kuniga bitta, tasdiqlash so'rovi dushanba kuni | Ko'p xabar o'qilmay qoladi |

Ochiq: tuman ro'yxatdan tanlanmaydi, qo'lda yoziladi. Taxminiy vaznni do'kon tasdiqlamaydi. Chek summasi buyurtma bilan solishtirilmaydi.

## 4-bosqich

Manbalar: Payme uchun developer.help.paycom.uz. Click hujjat sayti avtomatik o'qishga yopiq, shuning uchun SHOP API github.com/click-llc dagi uchta rasmiy moduldan olindi, ular bir-biriga mos.

| Qaror | Sabab |
|---|---|
| Har do'konning o'z to'lov manzili bor (`/pay/payme/HISOB`) | Har so'rov o'sha do'konning kaliti bilan tekshiriladi |
| Kalit kiritilgach, imzosi to'g'ri bitta so'rov kelmaguncha xaridorga ochilmaydi. Kalit almashsa, yana yopiladi | Noto'g'ri kalit bilan odam pul to'lab, buyurtma to'lanmagan bo'lib qolmasin |
| Sinov `TEST-raqam` buyurtmasi bilan, 1 000 so'm. Payme sinov kaliti faqat shuni ochadi | Sinov kaliti bilan haqiqiy buyurtmani "to'langan" qilib bo'lmaydi |
| To'lov boshlangan paytda (Payme 12 soat, Click 15 daqiqa) buyurtma bekor qilinmaydi | Pul yechilib, kitob qolmasligi mumkin |
| Bekor bo'lgan buyurtmaga kech kelgan Click to'lovi qabul qilinadi va darhol qaytarishga qo'yiladi | Click pulni yechib bo'lgan bo'ladi, rad etish uni yo'qotadi |
| Qabul qilingan onlayn buyurtma 24 soat to'lov kutadi, sozlamada o'zgaradi | Spetsifikatsiyada muddat aytilmagan |
| Payme qaytarishini faqat Payme so'rovi tasdiqlaydi, Click nikini do'kon belgilaydi | Click qaytarish haqida xabar yubormaydi |
| Kitob jo'natilgandan keyin Payme orqali bekor qilish rad etiladi (-31007) | Avval qaytarish arizasi hal bo'ladi |
| Olinmagan (NOT_TAKEN) to'langan buyurtmaning to'liq summasi qaytariladi | Yetkazish haqini ushlab qolish ofertada yozilmagan, yurist hal qiladi |
| Alohida komissiya belgilansa, bepul muddat qo'llanmaydi | Superadmin aniq foiz yozgan bo'ladi |
| Komissiya faqat kitob narxidan, yetkazishdan olinmaydi | Yetkazish haqi tashuvchiga ketadi |
| Qaytarishlar komissiyadan ko'p bo'lsa, hisob tuzilmaydi, qoldiq keyingi oyga o'tadi | Manfiy hisob bo'lmasin |
| Qarzi bor do'kon avtomatik to'xtatilmaydi | Bu pul va huquq masalasi, qarorni odam qabul qiladi |
| Moliya Excel fayli o'zimizning kichik yozuvchi bilan chiqadi (`xlsx.ts`) | Tayyor kutubxonada zaiflik bor, u serverga o'rnatilmaydi |
| Click bilan kunlik solishtirish yo'q, ilovada shunday yozilgan | Holat so'rovi hujjatini tasdiqlab bo'lmadi, taxmin yozilmadi |
| Payme javob bermasa kun "Solishtirib bo'lmadi" bo'ladi va har soatda qayta uriniladi | Tekshirilmagan kun "joyida" bo'lib ko'rinmasin |

Ochiq: Payme chekiga kitob nomi va IKPU kodi yuborilmaydi. Do'konlar kitoblarga IKPU kiritmaydi, buxgalter bilan aniqlash kerak.

## 5-bosqich

| Qaror | Sabab |
|---|---|
| Do'kon promokodi, to'plam va bepul yetkazish do'kon hisobidan. Komissiya chegirmadan keyingi narxdan olinadi | Do'kon olmagan puldan komissiya to'lamasin |
| Platforma promokodi va bonusni platforma qoplaydi: summa do'kon komissiyasidan chegiriladi. Kitob qaytsa, ikkalasi ham bekor bo'ladi | Xaridor pulni do'konga to'laydi, platforma do'konga pul o'tkazmaydi |
| Qoplama komissiyadan ko'p bo'lsa, qoldiq keyingi oyga o'tadi | Manfiy hisob tuzilmaydi |
| Bonus odatda o'chiq, foiz va mukofot sozlamada. O'zgartirish kod so'raydi | Bu platforma puli |
| Bitta xaridga bitta promokod. Xaridning hamma buyurtmasi bekor bo'lsa, kod odamga qaytadi | Chegirmalar ustma-ust tushib, narx nolga yaqinlashmasin |
| Har buyurtmada kitob uchun kamida 1 000 so'm to'lanadi | To'lov tizimi nol summani qabul qilmaydi |
| Ulgurji narxli kitobga promokod va to'plam qo'llanmaydi | Do'kon ikki marta chegirma bermasin |
| Taklif mukofoti faqat botga yangi kirgan odam uchun, birinchi yetarli xaridi yakunlangach. Xarid mukofotdan kamida 2 barobar katta, 30 kunda ko'pi bilan 20 ta | Soxta akkauntlardan himoya |
| Reklama 9:00 dan 21:00 gacha, 7 kunda ko'pi bilan 2 ta. Ortiqchasi o'tkazib yuboriladi | 7-bo'lim talabi |
| Har xabardan oldin tarqatish holati qayta o'qiladi | "To'xtatish" keyingi xabardayoq ishlaydi |
| Odam yuborishdan oldin belgilanadi. Worker o'sha paytda o'chib qolsa, xabar qayta yuborilmaydi | Bir odamga ikki marta kelgandan ko'ra kelmagani yaxshi |
| Sekundiga 25 xabar (Telegram chegarasi 30) | Qolgani botning tugmalarga javobi uchun |
| Kanalni faqat do'kon egasi yoki menejeri ulaydi: bot kanalga admin qilingani uning o'zidan bilinadi | Birov boshqaning kanaliga post chiqarolmasin |
| Postda narx, nom va do'kon doim bazadan. Do'kon faqat tavsifni o'zgartiradi | Post chiqqanda narx eskirgan bo'lmasin |
| Yangi post kamida 30 daqiqa navbatda turadi | Do'kon ko'rib, tuzatib ulguradi |
| Post ko'rilishi deb tugma bosilgani sanaladi, ilovada shunday yozilgan | Telegram botlarga ko'rishlar sonini bermaydi |
| Rasmdagi matn serverning o'zida o'qiladi (Tesseract), rasm saqlanmaydi | Tashqi xizmat va kalit kerak emas, ro'yxat tashqariga chiqmaydi |
| Birliksiz raqam ("Matematika 5") son emas, sinf deb olinadi | Darslikda bu ko'p uchraydi |
| Narx xabari 3% dan katta tushishda, kitob boshiga 3 kunda bitta | Mayda tebranish uchun bezovta qilmaslik |
| Ko'rishlar faqat kun va kitob bo'yicha sanaladi, kim ko'rgani yozilmaydi | Hisobotga son yetadi |
| Hech narsa bo'lmagan kuni do'konga 21:00 xabari kelmaydi | Har kungi nol o'qilmay qoladi |
| Hisobotlar jadval ko'rinishida, grafiksiz | Telefonda raqam aniqroq o'qiladi |
| Marketing xodimi ikki bosqichli kodni o'zi yoqadi | Xabar tarqatish kodsiz boshlanmaydi |

Yurist va buxgalter bilan aniqlanadi:
- Reklama xabari odatda yoqiq va istalgan payt o'chiriladi. Oldindan alohida rozilik kerakmi? Kerak bo'lsa, `users.ads` ustunining odatiy qiymati almashtiriladi.
- Platforma chegirmasini komissiyadan chegirish hujjatda qanday rasmiylashtiriladi va soliqda qanday aks etadi.
- Fiskal chekda chegirma va ball qanday ko'rsatiladi.

Ochiq: worker bitta nusxada ishlashi kerak. Ikkinchisi yoqilsa, kanal postlari bir-biriga xalaqit beradi.

## 6-bosqich

| Qaror | Sabab |
|---|---|
| Bir odam faqat bitta do'kon jamoasida (yoki o'z do'konida) | Buyurtma va pul kim nomidan ekani aniq bo'lsin |
| Taklif havolasi 24 soat, bir marta, bir vaqtda ko'pi bilan 10 ta. Jamoada ko'pi bilan 20 kishi | Havola tarqalib ketsa ham zarar kichik |
| Menejer pul, hisobot, promokod, jamoa, API kalitini ko'rmaydi. Sotuvchi faqat buyurtma va tez sotuvni ko'radi. Server har so'rovda tekshiradi | Xodimga keragidan ortiq huquq berilmaydi |
| Asosiy filial yopilmaydi. Kitobi bor filial yopilmaydi, avval ko'chiriladi. Yopilgan filial o'chmaydi, tarixi qoladi | Qoldiq tarixi buzilmasin |
| Buyurtmada kitob avval asosiy filialdan, keyin eng ko'p qolgan filialdan ayiriladi | Do'kon filial tanlamasa ham qoldiq to'g'ri bo'lsin |
| Masofa telefonda hisoblanadi, joylashuv serverga yuborilmaydi | Shaxsiy ma'lumot kamroq to'planadi |
| Do'kon yozgan og'irlik 10 g dan 30 kg gacha. Yozilmasa, sahifa va muqovadan taxmin | Taxmin noto'g'ri bo'lsa, do'kon tuzata oladi |
| Tumanlar ro'yxati faqat yordam. Ro'yxatda yo'q tuman ham yoziladi | Ro'yxat to'liq bo'lmasligi mumkin |
| "Topib bering" uchun "jim soatlar" o'rniga xabar turi tanlanadi | Do'konga qaysi so'rov kerakligi muhimroq |
| AI odatda o'chiq. Yoqish va oylik chegarani o'zgartirish ikki bosqichli kod so'raydi | Bu pulli xizmat |
| AI xarajati ehtiyot uchun qimmatroq hisoblanadi: 1 mln kiruvchi token 5 $, chiquvchi 25 $ | Chegara hech qachon kam ko'rsatmasin |
| AI ga faqat so'rov matni va kitob ma'lumoti boradi. Ism, telefon, Telegram ID yuborilmaydi | Shaxsiy ma'lumot chet elga chiqmasin |
| AI faqat bazadan olingan, hozir sotuvdagi kitoblar ichidan tanlaydi. Raqami ro'yxatda yo'q javob tashlab yuboriladi. Narx doim bazadan | AI kitob yoki narx o'ylab topa olmasin |
| AI buyurtma bermaydi, savatga qo'shmaydi, matnni o'zi saqlamaydi: sotuvchi ko'rib, o'zi saqlaydi | Javobgarlik odamda qoladi |
| Tashqi API kaliti faqat do'kon egasida, 5 tagacha, bazada xeshi saqlanadi. Ega almashsa, eski kalitlar ishlamaydi | Kalit sizib chiqsa ham zarari cheklangan |
| Tashqi API xaridor ismi, telefoni va manzilini bermaydi | Do'kon dasturi uchun kitob va son yetarli |
| API dan qilingan o'zgarish egasi nomidan, "API" sababi bilan jurnalga yoziladi | Kim nima qilgani ko'rinsin |
| API bir kalitga daqiqasiga 120 so'rov | Bot va ilova sekinlashmasin |
| Xodimni bloklab bo'lmaydi: avval huquqi olinadi | Boshqaruvdan tasodifan chiqib qolmaslik |
| Shubhali holat faqat signal: hech kim o'zi bloklanmaydi, qarorni odam qiladi | Avtomatik xato halol odamni jazolamasin |
| Ma'lumot nusxasi faqat superadmin chatiga, sababi bilan jurnalga yoziladi | Rasmiy so'rovlar izi qolsin |
| Yetkazish xizmatlari (BTS, Fargo, Yandex) API si ulanmadi | Ochiq rasmiy hujjat va shartnoma yo'q. Tariflar qo'lda yoqiladi |

Yurist bilan aniqlanadi:
- AI so'rov matni Anthropic (AQSh) serverida qayta ishlanadi. Ism va telefon yuborilmasa ham, bu shaxsiy ma'lumotni chet elga chiqarish hisoblanadimi? Rozilik matnida yozish kerakmi? Javobgacha AI o'chiq tursin.
- Bloklash sababini ko'rsatish va ma'lumot nusxasini berish tartibi.

Ochiq: AI xarajati Anthropic hisobida taxminan ko'rinadi. Aniq summa Anthropic Console dagi hisobda.

## ISBN tashqi manbasi

| Qaror | Sabab |
|---|---|
| Open Library birinchi, Google Books ikkinchi. Ikkalasi ham kalitsiz | Open Library kalit va limitsiz, Google ba'zan qo'shimcha nashrlarni topadi |
| Tashqi ma'lumot faqat formani to'ldiradi, sotuvchi tasdiqlaydi, karta moderatorga boradi | Spetsifikatsiya: ma'lumot o'ylab topilmasin, sotuvchi tekshirsin |
| Til faqat manba aytsa to'ldiriladi, bo'lim va yozuv har doim so'raladi | Taxmin qilingan maydon xato bo'lishi mumkin |
| Muqova rasmi tashqaridan olinmaydi | Rasm huquqi va sifati noma'lum. Sotuvchi o'z nusxasini suratga oladi |
| Manbaga faqat ISBN raqami boradi | Shaxsiy ma'lumot chiqmaydi |
| Biror manba javob bermasa, "topilmadi" keshlanmaydi | Google limiti tugagan kuni kitob 7 kunga "yo'q" bo'lib qolmasin |
| Mahalliy EAN-13 (978/979 emas) tashqariga so'ralmaydi | U ISBN emas, xalqaro bazalarda bo'lmaydi |

## Boshqaruv logini

| Qaror | Sabab |
|---|---|
| Login Telegram ID dagi xodim rolining ustiga qo'shimcha. Rol bo'lmasa, login hech narsa ochmaydi | Login sizib chiqsa ham begona odam kira olmaydi |
| Begonaga ham xodimga ham bir xil "noto'g'ri" javobi | Login to'g'ri ekani bilinmasin |
| Bitta login hamma xodim uchun | Egasi so'radi. Har xodimga alohida login kerak bo'lsa, keyin qo'shiladi |
| Kiritilmaguncha xodim huquqlari serverda o'chiq turadi (`gateStaff`) | Tugmani yashirish yetmaydi: to'g'ridan-to'g'ri manzilga ham kirib bo'lmasin |
| Login .env da scrypt xeshi bo'lib turadi, kodda va GitHub da yo'q | Repo ochiq |
| 12 soat, 5 xato, 15 daqiqa qulf | Mini App sessiyasi bilan bir xil. Taxmin qilib topishni sekinlashtiradi |
| Texnik ish rejimi va blok tekshiruvida rol hisobga olinadi, login emas | Superadmin texnik ish paytida ham login kirita olsin |

## Keyingi migratsiyalar uchun ogohlantirish

Migratsiya papkalari kelajak sanasi bilan nomlangan (oxirgisi `20261228090000`). Yangi migratsiya nomi shundan keyin kelsin, aks holda tartib buziladi.


6-bosqichda qo'lda yozilgan: `shops_request_mode_check`, `offers_weight_check`, `shop_invites_role_check`, `ai_usage_numbers_check`.

5-bosqichda qo'lda yozilgan: `bonus_entries` triggeri va `bonus_entries_sign`, `commission_entries_sign` va `orders_total` ning yangi ko'rinishi, `promo_codes_value`, `promo_uses_amount`, `promotions_value`, `promotions_one_free_delivery`, `channel_posts_one_queued`, `referrals_not_self`, `shop_channels_hours`.

`payments_one_paid` indeksi, `payments_amount`, `refunds_amount`, `commission_entries_sign`, `invoices_amount`, `shops_commission` shartlari, `payment_events` va `commission_entries` triggerlari, to'lov hisobi raqamining 101 dan boshlanishi qo'lda yozilgan.

`order_status_history` va `reviews` triggerlari, `orders_total` va shu kabi CHECK shartlari, buyurtma raqamining 1001 dan boshlanishi ham qo'lda yozilgan.

`audit_logs` triggerlari, `branches_one_default` va `shop_documents_one_current` indekslari, `stock_movements` triggerlari, pg_trgm qidiruv indekslari qo'lda yozilgan, Prisma ularni ko'rmaydi.
Har yangi migratsiya SQL ini o'qib, ular o'chmaganini tekshiring.
