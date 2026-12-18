-- Do'kon hisoblari: superadmin do'kon ochib, login va boshlang'ich parol beradi; egasi botda shu bilan kiradi.
-- Faqat qo'shimcha o'zgarishlar. RLS, grant va triggerlarga tegilmaydi.

-- Do'kon egasi kirmaguncha (yoki chiqib ketganda) do'kon egasiz turadi. Ma'lumot va tarix saqlanadi.
ALTER TABLE "shops" ALTER COLUMN "owner_id" DROP NOT NULL;

CREATE TABLE "store_accounts" (
  "shop_id"             UUID PRIMARY KEY REFERENCES "shops"("id") ON DELETE CASCADE,
  "username"            TEXT NOT NULL UNIQUE CHECK ("username" ~ '^[a-z0-9_]{4,32}$'),
  "password_hash"       TEXT NOT NULL,
  "must_change"         BOOLEAN NOT NULL DEFAULT TRUE,
  "owner_name"          TEXT NOT NULL CHECK (char_length("owner_name") BETWEEN 2 AND 100),
  -- Hisob birinchi kirgan Telegram akkauntiga bog'lanadi. Boshqasidan kirish uchun superadmin parolni tiklaydi.
  "bound_user_id"       UUID REFERENCES "users"("id"),
  "failures"            INTEGER NOT NULL DEFAULT 0,
  "locked_until"        TIMESTAMPTZ,
  "last_login_at"       TIMESTAMPTZ,
  "password_changed_at" TIMESTAMPTZ,
  "created_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "store_accounts_bound_user_id_idx" ON "store_accounts"("bound_user_id");

-- Bir Telegram akkaunti bir vaqtda faqat bitta do'kon hisobiga kirib turadi (login urinishlari foydalanuvchi bo'yicha ham sanaladi).
ALTER TABLE "users" ADD COLUMN "store_failures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "store_locked_until" TIMESTAMPTZ;

-- Muallifi yoki turi noma'lum kitoblar uchun.
INSERT INTO "categories" ("id", "sort", "enabled", "name") VALUES
  ('other', 99, true, '{"uz":"Boshqa","cy":"Бошқа","ru":"Другое"}')
ON CONFLICT ("id") DO NOTHING;
