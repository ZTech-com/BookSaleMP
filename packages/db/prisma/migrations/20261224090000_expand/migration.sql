
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockReason" ADD VALUE 'TRANSFER';
ALTER TYPE "StockReason" ADD VALUE 'API';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "block_reason" TEXT,
ADD COLUMN     "blocked_until" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "shops" ADD COLUMN     "request_mode" TEXT NOT NULL DEFAULT 'all';

-- AlterTable
ALTER TABLE "offers" ADD COLUMN     "weight_grams" INTEGER;

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "archived_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "shop_invites" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "role" "ShopMemberRole" NOT NULL,
    "created_by_id" UUID NOT NULL,
    "used_by_id" UUID,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_micros" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_tokens" (
    "id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "last_used_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fraud_signals" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "user_id" UUID,
    "shop_id" UUID,
    "details" JSONB NOT NULL,
    "seen_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fraud_signals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_invites_token_hash_key" ON "shop_invites"("token_hash");

-- CreateIndex
CREATE INDEX "shop_invites_shop_id_idx" ON "shop_invites"("shop_id");

-- CreateIndex
CREATE INDEX "ai_usage_user_id_created_at_idx" ON "ai_usage"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_usage_created_at_idx" ON "ai_usage"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_tokens_token_hash_key" ON "api_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "api_tokens_shop_id_idx" ON "api_tokens"("shop_id");

-- CreateIndex
CREATE UNIQUE INDEX "fraud_signals_key_key" ON "fraud_signals"("key");

-- CreateIndex
CREATE INDEX "fraud_signals_seen_at_created_at_idx" ON "fraud_signals"("seen_at", "created_at");

-- AddForeignKey
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_used_by_id_fkey" FOREIGN KEY ("used_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fraud_signals" ADD CONSTRAINT "fraud_signals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fraud_signals" ADD CONSTRAINT "fraud_signals_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Qo'lda yozilgan cheklovlar: Prisma ularni modelda ko'rsatmaydi.
ALTER TABLE "shops" ADD CONSTRAINT "shops_request_mode_check" CHECK ("request_mode" IN ('all', 'region', 'off'));
ALTER TABLE "offers" ADD CONSTRAINT "offers_weight_check" CHECK ("weight_grams" IS NULL OR "weight_grams" BETWEEN 10 AND 30000);
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_role_check" CHECK ("role" <> 'OWNER');
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_numbers_check" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "cost_micros" >= 0);
