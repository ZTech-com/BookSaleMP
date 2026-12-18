-- Superadmin: do'konga ichki izohlar va egani parol bilan almashtirish. Faqat qo'shimcha: yangi jadval va ustun.
CREATE TABLE "shop_notes" (
  "id" UUID NOT NULL,
  "shop_id" UUID NOT NULL REFERENCES "shops"("id"),
  "author_id" UUID NOT NULL REFERENCES "users"("id"),
  "text" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "shop_notes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shop_notes_text_check" CHECK (length("text") BETWEEN 2 AND 1000)
);
CREATE INDEX "shop_notes_shop_id_created_at_idx" ON "shop_notes"("shop_id", "created_at");

-- Egani almashtirish paroli shu do'konni ko'rsatadi. Bir do'konga bir necha parol (ochish va keyingi almashtirishlar) bo'lishi
-- mumkin, shuning uchun shop_id endi yagona emas, oddiy indeks.
ALTER TABLE "shop_keys" ADD COLUMN "transfer_shop_id" UUID REFERENCES "shops"("id");
DROP INDEX "shop_keys_shop_id_key";
CREATE INDEX "shop_keys_shop_id_idx" ON "shop_keys"("shop_id");
