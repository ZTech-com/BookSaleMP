-- CreateEnum
CREATE TYPE "BookLang" AS ENUM ('uz', 'ru', 'en', 'qr', 'other');

-- CreateEnum
CREATE TYPE "BookScript" AS ENUM ('LATIN', 'CYRILLIC', 'OTHER');

-- CreateEnum
CREATE TYPE "BookCover" AS ENUM ('HARD', 'SOFT');

-- CreateEnum
CREATE TYPE "BookStatus" AS ENUM ('PENDING', 'ACTIVE', 'BLOCKED', 'MERGED');

-- CreateEnum
CREATE TYPE "OfferCondition" AS ENUM ('NEW', 'USED');

-- CreateEnum
CREATE TYPE "OfferGrade" AS ENUM ('EXCELLENT', 'GOOD', 'FAIR');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('ACTIVE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "StockReason" AS ENUM ('INITIAL', 'MANUAL', 'IMPORT', 'MERGE', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "ComplaintReason" AS ENUM ('PIRATED', 'BANNED', 'WRONG_INFO', 'OTHER');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('DRAFT', 'QUEUED', 'RUNNING', 'DONE');

-- CreateTable
CREATE TABLE "images" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "telegram_file_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "sort" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authors" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,

    CONSTRAINT "authors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,

    CONSTRAINT "publishers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "books" (
    "id" UUID NOT NULL,
    "barcode" TEXT,
    "title" TEXT NOT NULL,
    "title_key" TEXT NOT NULL,
    "search_text" TEXT NOT NULL,
    "lang" "BookLang" NOT NULL,
    "script" "BookScript" NOT NULL,
    "category_id" TEXT NOT NULL,
    "publisher_id" UUID,
    "year" INTEGER,
    "pages" INTEGER,
    "cover" "BookCover",
    "description" TEXT,
    "cover_image_id" UUID,
    "status" "BookStatus" NOT NULL DEFAULT 'PENDING',
    "status_code" TEXT,
    "status_note" TEXT,
    "merged_into_id" UUID,
    "created_by_shop" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_aliases" (
    "book_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "book_aliases_pkey" PRIMARY KEY ("book_id","key")
);

-- CreateTable
CREATE TABLE "book_authors" (
    "book_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "book_authors_pkey" PRIMARY KEY ("book_id","author_id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "condition" "OfferCondition" NOT NULL,
    "grade" "OfferGrade",
    "price" BIGINT NOT NULL,
    "sale_price" BIGINT,
    "note" TEXT,
    "status" "OfferStatus" NOT NULL DEFAULT 'ACTIVE',
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_images" (
    "offer_id" UUID NOT NULL,
    "image_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "offer_images_pkey" PRIMARY KEY ("offer_id","image_id")
);

-- CreateTable
CREATE TABLE "stock" (
    "offer_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "stock_pkey" PRIMARY KEY ("offer_id","branch_id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" BIGSERIAL NOT NULL,
    "offer_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "StockReason" NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "user_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id","book_id")
);

-- CreateTable
CREATE TABLE "complaints" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "reason" "ComplaintReason" NOT NULL,
    "note" TEXT,
    "closed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_imports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "shop_id" UUID,
    "status" "ImportStatus" NOT NULL DEFAULT 'DRAFT',
    "rows" JSONB NOT NULL,
    "errors" JSONB NOT NULL,
    "total" INTEGER NOT NULL,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "added" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "locked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_logs" (
    "id" BIGSERIAL NOT NULL,
    "query" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "found" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "images_created_at_idx" ON "images"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "authors_key_key" ON "authors"("key");

-- CreateIndex
CREATE UNIQUE INDEX "publishers_key_key" ON "publishers"("key");

-- CreateIndex
CREATE UNIQUE INDEX "books_barcode_key" ON "books"("barcode");

-- CreateIndex
CREATE INDEX "books_status_created_at_idx" ON "books"("status", "created_at");

-- CreateIndex
CREATE INDEX "books_category_id_idx" ON "books"("category_id");

-- CreateIndex
CREATE INDEX "books_title_key_idx" ON "books"("title_key");

-- CreateIndex
CREATE INDEX "books_publisher_id_idx" ON "books"("publisher_id");

-- CreateIndex
CREATE INDEX "book_authors_author_id_idx" ON "book_authors"("author_id");

-- CreateIndex
CREATE INDEX "offers_book_id_idx" ON "offers"("book_id");

-- CreateIndex
CREATE INDEX "offers_shop_id_created_at_idx" ON "offers"("shop_id", "created_at");

-- CreateIndex
CREATE INDEX "offer_images_image_id_idx" ON "offer_images"("image_id");

-- CreateIndex
CREATE INDEX "stock_movements_offer_id_idx" ON "stock_movements"("offer_id");

-- CreateIndex
CREATE INDEX "favorites_book_id_idx" ON "favorites"("book_id");

-- CreateIndex
CREATE INDEX "complaints_closed_at_created_at_idx" ON "complaints"("closed_at", "created_at");

-- CreateIndex
CREATE INDEX "complaints_book_id_idx" ON "complaints"("book_id");

-- CreateIndex
CREATE INDEX "book_imports_status_created_at_idx" ON "book_imports"("status", "created_at");

-- CreateIndex
CREATE INDEX "search_logs_created_at_idx" ON "search_logs"("created_at");

-- AddForeignKey
ALTER TABLE "images" ADD CONSTRAINT "images_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "books" ADD CONSTRAINT "books_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "books" ADD CONSTRAINT "books_publisher_id_fkey" FOREIGN KEY ("publisher_id") REFERENCES "publishers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "books" ADD CONSTRAINT "books_cover_image_id_fkey" FOREIGN KEY ("cover_image_id") REFERENCES "images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "books" ADD CONSTRAINT "books_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "books"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_aliases" ADD CONSTRAINT "book_aliases_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_images" ADD CONSTRAINT "offer_images_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_images" ADD CONSTRAINT "offer_images_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "images"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock" ADD CONSTRAINT "stock_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock" ADD CONSTRAINT "stock_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_imports" ADD CONSTRAINT "book_imports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_imports" ADD CONSTRAINT "book_imports_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Qo'lda yozilgan qism. Prisma buni modelda ko'rmaydi: keyingi migratsiyalarda o'chib ketmasligini tekshiring.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "books_search_trgm" ON "books" USING gin ("search_text" gin_trgm_ops);
-- Xaridorga ko'rinadigan takliflar. Katalog so'rovlari faqat shu indeksga qaraydi.
CREATE INDEX "offers_on_sale" ON "offers" ("book_id", "shop_id", (coalesce("sale_price", "price")), "condition")
  WHERE "status" = 'ACTIVE' AND "archived_at" IS NULL AND "quantity" > 0;
-- Bitta do'konda bitta yangi kitob uchun bitta taklif. Ishlatilganining har nusxasi alohida bo'lishi mumkin.
CREATE UNIQUE INDEX "offers_one_new" ON "offers" ("shop_id", "book_id") WHERE "condition" = 'NEW' AND "archived_at" IS NULL;

ALTER TABLE "books" ADD CONSTRAINT "books_barcode_check" CHECK ("barcode" ~ '^[0-9]{13}$');
ALTER TABLE "books" ADD CONSTRAINT "books_merged_check" CHECK (("status" = 'MERGED') = ("merged_into_id" IS NOT NULL));
ALTER TABLE "offers" ADD CONSTRAINT "offers_price_check" CHECK ("price" > 0 AND ("sale_price" IS NULL OR ("sale_price" > 0 AND "sale_price" < "price")));
ALTER TABLE "offers" ADD CONSTRAINT "offers_grade_check" CHECK (("condition" = 'USED') = ("grade" IS NOT NULL));
ALTER TABLE "offers" ADD CONSTRAINT "offers_quantity_check" CHECK ("quantity" >= 0);
ALTER TABLE "stock" ADD CONSTRAINT "stock_quantity_check" CHECK ("quantity" >= 0);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_delta_check" CHECK ("delta" <> 0);

-- Qoldiq faqat harakat qo'shish bilan o'zgaradi: avval taklif qatori qulflanadi, shuning uchun parallel harakatlar navbatda turadi.
CREATE FUNCTION stock_apply_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE offers SET quantity = quantity + NEW.delta WHERE id = NEW.offer_id;
  INSERT INTO stock (offer_id, branch_id, quantity) VALUES (NEW.offer_id, NEW.branch_id, 0) ON CONFLICT DO NOTHING;
  UPDATE stock SET quantity = quantity + NEW.delta WHERE offer_id = NEW.offer_id AND branch_id = NEW.branch_id;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_movements_apply AFTER INSERT ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION stock_apply_movement();

CREATE FUNCTION stock_movements_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only';
END $$;
CREATE TRIGGER stock_movements_no_change BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION stock_movements_immutable();

CREATE FUNCTION stock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() < 2 AND (TG_OP = 'INSERT' OR NEW.quantity IS DISTINCT FROM OLD.quantity) THEN
    RAISE EXCEPTION 'quantity changes only through stock_movements';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_guard BEFORE INSERT OR UPDATE ON "stock" FOR EACH ROW EXECUTE FUNCTION stock_guard();
CREATE TRIGGER offers_quantity_guard BEFORE UPDATE OF "quantity" ON "offers" FOR EACH ROW EXECUTE FUNCTION stock_guard();
CREATE TRIGGER offers_quantity_insert_guard BEFORE INSERT ON "offers" FOR EACH ROW WHEN (NEW.quantity <> 0) EXECUTE FUNCTION stock_guard();

-- Diniy adabiyot qonun talabi bilan yopiq turadi: ekspertiza xulosasi tekshiruvi tayyor bo'lmaguncha ochilmaydi.
INSERT INTO "categories" ("id", "sort", "enabled", "name") VALUES
  ('fiction', 1, true, '{"uz":"Badiiy","cy":"Бадиий","ru":"Художественные"}'),
  ('children', 2, true, '{"uz":"Bolalar","cy":"Болалар","ru":"Детские"}'),
  ('textbooks', 3, true, '{"uz":"Darslik va qo‘llanma","cy":"Дарслик ва қўлланма","ru":"Учебники и пособия"}'),
  ('languages', 4, true, '{"uz":"Til o‘rganish va imtihon","cy":"Тил ўрганиш ва имтиҳон","ru":"Языки и экзамены"}'),
  ('business', 5, true, '{"uz":"Biznes va shaxsiy rivojlanish","cy":"Бизнес ва шахсий ривожланиш","ru":"Бизнес и саморазвитие"}'),
  ('science', 6, true, '{"uz":"Ilmiy","cy":"Илмий","ru":"Научные"}'),
  ('gifts', 7, true, '{"uz":"Sovg‘a to‘plamlari","cy":"Совға тўпламлари","ru":"Подарочные наборы"}'),
  ('religious', 8, false, '{"uz":"Diniy","cy":"Диний","ru":"Религиозные"}');
