-- Tariflar: BASIC (kitoblar va soni ko'rinadi, do'kondagi sotuv va hisob-kitob) va PRO (onlayn buyurtma, to'lov, yetkazish, komissiya, aksiyalar).
-- Faqat qo'shimcha: yangi tur va ustunlar. Hozir ishlab turgan do'konlarning imkoniyati olib qo'yilmaydi: ular PRO bo'lib qoladi.
CREATE TYPE "ShopPlan" AS ENUM ('BASIC', 'PRO');
ALTER TABLE "shops" ADD COLUMN "plan" "ShopPlan" NOT NULL DEFAULT 'BASIC';
UPDATE "shops" SET "plan" = 'PRO';
ALTER TABLE "shop_keys" ADD COLUMN "plan" "ShopPlan" NOT NULL DEFAULT 'BASIC';
-- Do'kondagi sotuv summasi (tiyin): hisob-kitob uchun.
ALTER TABLE "stock_movements" ADD COLUMN "amount" BIGINT;
