-- CreateEnum
CREATE TYPE "PromoKind" AS ENUM ('BUNDLE', 'FREE_DELIVERY');

-- CreateEnum
CREATE TYPE "BonusKind" AS ENUM ('EARN', 'SPEND', 'RETURN', 'REVOKE', 'REFERRAL', 'REFERRAL_REVOKE');

-- CreateEnum
CREATE TYPE "PostKind" AS ENUM ('NEW', 'SALE');

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'SKIPPED', 'FAILED');

-- CreateEnum
CREATE TYPE "BroadcastStatus" AS ENUM ('DRAFT', 'RUNNING', 'STOPPED', 'DONE');

-- CreateEnum
CREATE TYPE "RecipientStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EntryKind" ADD VALUE 'COMPENSATION';
ALTER TYPE "EntryKind" ADD VALUE 'RECLAIM';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "ads" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "price_alerts" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "favorites" ADD COLUMN     "last_price" BIGINT,
ADD COLUMN     "notified_at" TIMESTAMPTZ,
ADD COLUMN     "seen_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "cart_items" ADD COLUMN     "bulk_min" INTEGER,
ADD COLUMN     "bulk_price" BIGINT,
ADD COLUMN     "bulk_until" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "bonus_used" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "promo_discount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "shop_discount" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "promotions" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "kind" "PromoKind" NOT NULL,
    "count" INTEGER,
    "price" BIGINT,
    "offer_ids" UUID[],
    "min_total" BIGINT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ends_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_codes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "shop_id" UUID,
    "percent" INTEGER,
    "amount" BIGINT,
    "max_discount" BIGINT,
    "min_total" BIGINT NOT NULL DEFAULT 0,
    "usage_limit" INTEGER,
    "per_user" INTEGER NOT NULL DEFAULT 1,
    "ends_at" TIMESTAMPTZ,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_uses" (
    "promo_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "released_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_uses_pkey" PRIMARY KEY ("promo_id","group_id")
);

-- CreateTable
CREATE TABLE "bonus_entries" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" "BonusKind" NOT NULL,
    "amount" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bonus_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrals" (
    "user_id" UUID NOT NULL,
    "inviter_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rewarded_at" TIMESTAMPTZ,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "shop_channels" (
    "shop_id" UUID NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "title" TEXT NOT NULL,
    "username" TEXT,
    "lang" "Lang" NOT NULL DEFAULT 'uz',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "auto_new" BOOLEAN NOT NULL DEFAULT true,
    "auto_sale" BOOLEAN NOT NULL DEFAULT true,
    "per_day" INTEGER NOT NULL DEFAULT 3,
    "from_hour" INTEGER NOT NULL DEFAULT 10,
    "to_hour" INTEGER NOT NULL DEFAULT 20,
    "since" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lost_at" TIMESTAMPTZ,

    CONSTRAINT "shop_channels_pkey" PRIMARY KEY ("shop_id")
);

-- CreateTable
CREATE TABLE "channel_posts" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "kind" "PostKind" NOT NULL,
    "status" "PostStatus" NOT NULL DEFAULT 'QUEUED',
    "text" TEXT,
    "price" BIGINT NOT NULL,
    "due_at" TIMESTAMPTZ NOT NULL,
    "sent_at" TIMESTAMPTZ,
    "chat_id" BIGINT,
    "message_id" INTEGER,
    "sold_out" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_visits" (
    "post_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cart_at" TIMESTAMPTZ,
    "order_id" UUID,

    CONSTRAINT "post_visits_pkey" PRIMARY KEY ("post_id","user_id")
);

-- CreateTable
CREATE TABLE "school_lists" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "school_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bulk_quotes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "region" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "closed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bulk_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bulk_answers" (
    "quote_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "lines" JSONB NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bulk_answers_pkey" PRIMARY KEY ("quote_id","shop_id")
);

-- CreateTable
CREATE TABLE "broadcasts" (
    "id" UUID NOT NULL,
    "text" JSONB NOT NULL,
    "image_id" UUID,
    "target" TEXT NOT NULL DEFAULT '',
    "segment" JSONB NOT NULL,
    "status" "BroadcastStatus" NOT NULL DEFAULT 'DRAFT',
    "tested_at" TIMESTAMPTZ,
    "total" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broadcast_recipients" (
    "broadcast_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "RecipientStatus" NOT NULL DEFAULT 'PENDING',
    "at" TIMESTAMPTZ,

    CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("broadcast_id","user_id")
);

-- CreateTable
CREATE TABLE "banners" (
    "id" UUID NOT NULL,
    "title" JSONB NOT NULL,
    "image_id" UUID NOT NULL,
    "target" TEXT NOT NULL DEFAULT '',
    "ad" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "ends_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "banners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "title" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_books" (
    "collection_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "collection_books_pkey" PRIMARY KEY ("collection_id","book_id")
);

-- CreateTable
CREATE TABLE "traffic_sources" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target" TEXT NOT NULL DEFAULT '',
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "traffic_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_stats" (
    "book_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "carts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "book_stats_pkey" PRIMARY KEY ("book_id","day")
);

-- CreateIndex
CREATE INDEX "promotions_shop_id_enabled_idx" ON "promotions"("shop_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");

-- CreateIndex
CREATE INDEX "promo_codes_shop_id_created_at_idx" ON "promo_codes"("shop_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "promo_uses_group_id_key" ON "promo_uses"("group_id");

-- CreateIndex
CREATE INDEX "promo_uses_user_id_idx" ON "promo_uses"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "bonus_entries_user_id_order_id_kind_key" ON "bonus_entries"("user_id", "order_id", "kind");

-- CreateIndex
CREATE INDEX "referrals_inviter_id_rewarded_at_idx" ON "referrals"("inviter_id", "rewarded_at");

-- CreateIndex
CREATE UNIQUE INDEX "shop_channels_chat_id_key" ON "shop_channels"("chat_id");

-- CreateIndex
CREATE INDEX "channel_posts_shop_id_status_due_at_idx" ON "channel_posts"("shop_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "channel_posts_status_due_at_idx" ON "channel_posts"("status", "due_at");

-- CreateIndex
CREATE INDEX "channel_posts_offer_id_idx" ON "channel_posts"("offer_id");

-- CreateIndex
CREATE INDEX "post_visits_user_id_idx" ON "post_visits"("user_id");

-- CreateIndex
CREATE INDEX "school_lists_user_id_created_at_idx" ON "school_lists"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "bulk_quotes_user_id_idx" ON "bulk_quotes"("user_id");

-- CreateIndex
CREATE INDEX "bulk_quotes_expires_at_idx" ON "bulk_quotes"("expires_at");

-- CreateIndex
CREATE INDEX "broadcasts_status_idx" ON "broadcasts"("status");

-- CreateIndex
CREATE INDEX "broadcast_recipients_broadcast_id_status_idx" ON "broadcast_recipients"("broadcast_id", "status");

-- CreateIndex
CREATE INDEX "broadcast_recipients_user_id_at_idx" ON "broadcast_recipients"("user_id", "at");

-- CreateIndex
CREATE INDEX "collection_books_book_id_idx" ON "collection_books"("book_id");

-- CreateIndex
CREATE UNIQUE INDEX "traffic_sources_code_key" ON "traffic_sources"("code");

-- CreateIndex
CREATE INDEX "book_stats_day_idx" ON "book_stats"("day");

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_uses" ADD CONSTRAINT "promo_uses_promo_id_fkey" FOREIGN KEY ("promo_id") REFERENCES "promo_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_uses" ADD CONSTRAINT "promo_uses_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "order_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_entries" ADD CONSTRAINT "bonus_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_entries" ADD CONSTRAINT "bonus_entries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_channels" ADD CONSTRAINT "shop_channels_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_posts" ADD CONSTRAINT "channel_posts_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shop_channels"("shop_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_posts" ADD CONSTRAINT "channel_posts_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_visits" ADD CONSTRAINT "post_visits_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "channel_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_visits" ADD CONSTRAINT "post_visits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_visits" ADD CONSTRAINT "post_visits_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_lists" ADD CONSTRAINT "school_lists_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_quotes" ADD CONSTRAINT "bulk_quotes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_answers" ADD CONSTRAINT "bulk_answers_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "bulk_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_answers" ADD CONSTRAINT "bulk_answers_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_broadcast_id_fkey" FOREIGN KEY ("broadcast_id") REFERENCES "broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "banners" ADD CONSTRAINT "banners_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "images"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_books" ADD CONSTRAINT "collection_books_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_books" ADD CONSTRAINT "collection_books_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_stats" ADD CONSTRAINT "book_stats_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Quyidagilar qo'lda yozilgan, Prisma ularni ko'rmaydi.

-- Yakuniy summa endi chegirma bilan. Eski shart o'rniga kengroq shart: eski qatorlarda chegirma 0, ular to'g'ri qoladi.
ALTER TABLE "orders" DROP CONSTRAINT "orders_total";
ALTER TABLE "orders" ADD CONSTRAINT "orders_total" CHECK (
  items_total > 0 AND delivery_fee >= 0 AND shop_discount >= 0 AND promo_discount >= 0 AND bonus_used >= 0
  AND shop_discount + promo_discount + bonus_used < items_total
  AND total = items_total + delivery_fee - shop_discount - promo_discount - bonus_used);

ALTER TABLE "commission_entries" DROP CONSTRAINT "commission_entries_sign";
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_sign" CHECK (
  (kind::text IN ('CHARGE', 'RECLAIM') AND amount > 0) OR (kind::text IN ('REVERSAL', 'COMPENSATION') AND amount < 0));

ALTER TABLE "bonus_entries" ADD CONSTRAINT "bonus_entries_sign" CHECK (
  (kind IN ('EARN', 'RETURN', 'REFERRAL') AND amount > 0) OR (kind IN ('SPEND', 'REVOKE', 'REFERRAL_REVOKE') AND amount < 0));
CREATE FUNCTION bonus_entries_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'bonus_entries yozuvini o''zgartirib bo''lmaydi';
END $$;
CREATE TRIGGER bonus_entries_no_change BEFORE UPDATE OR DELETE ON "bonus_entries" FOR EACH ROW EXECUTE FUNCTION bonus_entries_immutable();

ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_value" CHECK (
  ((percent IS NULL) <> (amount IS NULL)) AND (percent IS NULL OR percent BETWEEN 1 AND 90) AND (amount IS NULL OR amount > 0)
  AND min_total >= 0 AND per_user > 0 AND (usage_limit IS NULL OR usage_limit > 0) AND (max_discount IS NULL OR max_discount > 0));
ALTER TABLE "promo_uses" ADD CONSTRAINT "promo_uses_amount" CHECK (amount > 0);
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_value" CHECK (
  (kind = 'BUNDLE' AND count BETWEEN 2 AND 20 AND price > 0) OR (kind = 'FREE_DELIVERY' AND min_total > 0));
-- Bitta do'konda bepul yetkazish sharti bitta bo'ladi.
CREATE UNIQUE INDEX "promotions_one_free_delivery" ON "promotions"("shop_id") WHERE kind = 'FREE_DELIVERY';
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_not_self" CHECK (user_id <> inviter_id);
ALTER TABLE "shop_channels" ADD CONSTRAINT "shop_channels_hours" CHECK (per_day BETWEEN 1 AND 10 AND from_hour >= 0 AND to_hour <= 24 AND from_hour < to_hour);
-- Navbatda bitta taklif bo'yicha bitta post turadi.
CREATE UNIQUE INDEX "channel_posts_one_queued" ON "channel_posts"("offer_id") WHERE status IN ('QUEUED', 'SENDING');
