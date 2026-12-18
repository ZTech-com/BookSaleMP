# Serverga ko'chish (foydalanuvchilar sezmaydi)

Hozir bot kompyuterda ishlaydi (polling, vaqtinchalik tunnel). Serverga ko'chganda hamma narsa saqlanadi:
foydalanuvchilar, do'konlar, kitoblar, buyurtmalar, tariflar, parollar. Bot nomi va tokeni o'sha-o'sha qoladi.

## Nima o'zgarmaydi

- Bot: o'sha @BOOKSALE_MP_BOT, o'sha token.
- Ma'lumot: baza to'liq ko'chiriladi (pg_dump → pg_restore).
- Superadmin login: `.env` dagi `ADMIN_LOGIN_HASH` yangi serverga ko'chiriladi.

## Nima o'zi yangilanadi

- **Menyu tugmasi «📚 Ilova».** Yangi `PUBLIC_URL` bilan ishga tushganda bot avvalgi manzilni bazadan (`settings.publicUrl`) taqqoslaydi.
  Manzil boshqacha bo'lsa, har bir foydalanuvchi chatidagi tugmani fonda yangi manzilga almashtiradi.
- **Bot menyusi.** Foydalanuvchi keyingi marta bosganda yangi manzilli tugmalar bilan qayta chiziladi.

## Qadamlar

1. Server: Ubuntu, 2 GB RAM, Node 24, PostgreSQL 18 (kompyuterdagi bilan bir xil versiya: nusxa muammosiz tiklanadi).
2. Domen: masalan `kitobbor.uz`, HTTPS bilan (Caddy yoki Nginx + Let's Encrypt).
3. Kompyuterda bazaning nusxasini oling:
   `pg_dump -Fc "postgresql://kitobbor:kitobbor@127.0.0.1:55433/kitobbor" > kitobbor.dump`
4. Serverda bazani yarating va tiklang: `pg_restore -d <DATABASE_URL> kitobbor.dump`
5. `.env` ni serverga ko'chiring va quyidagilarni o'zgartiring:
   - `DATABASE_URL`: server bazasi;
   - `PUBLIC_URL=https://kitobbor.uz`;
   - `BOT_MODE=webhook`;
   - `WEBHOOK_SECRET`: yangi tasodifiy qator.
6. `npm ci && npm run db:migrate && npm run build`
7. Ishga tushiring: `npm run start:api` va `npm run start:worker` (systemd yoki pm2 bilan, qayta yonganda o'zi tursin).
8. **Kompyuterdagi botni o'chiring.** Bitta token bilan ikki joyda ishlamasin.
9. Tekshiring: `https://kitobbor.uz/health` → `{"status":"ok","database":true,"worker":true}`.

## Ko'chish paytida

Kompyuterdagi bot to'xtaganidan serverdagisi yonguncha (bir necha daqiqa) yozilgan xabarlarni Telegram saqlab turadi.
Bot yonganda ularga javob beradi.
