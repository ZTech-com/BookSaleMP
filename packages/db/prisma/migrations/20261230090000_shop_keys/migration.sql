-- Superadmin tayyorlagan do'kon: sotuvchi parol bilan kirganda ochiladi. Faqat yangi jadval, mavjudlariga tegilmaydi.
CREATE TABLE "shop_keys" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "opens_at" INTEGER NOT NULL,
  "closes_at" INTEGER NOT NULL,
  "work_days" INTEGER[],
  "tax_id" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "created_by_id" UUID NOT NULL REFERENCES "users"("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "used_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "shop_id" UUID REFERENCES "shops"("id"),
  CONSTRAINT "shop_keys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shop_keys_used_check" CHECK (("used_at" IS NULL) = ("shop_id" IS NULL))
);
CREATE UNIQUE INDEX "shop_keys_shop_id_key" ON "shop_keys"("shop_id");
CREATE INDEX "shop_keys_open_idx" ON "shop_keys"("created_at") WHERE "used_at" IS NULL AND "revoked_at" IS NULL;
