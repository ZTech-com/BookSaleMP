-- CreateEnum
CREATE TYPE "PayMethod" AS ENUM ('CASH', 'ONLINE');

-- CreateEnum
CREATE TYPE "PayProvider" AS ENUM ('CLICK', 'PAYME');

-- CreateEnum
CREATE TYPE "PaymentState" AS ENUM ('CREATED', 'PAID', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUIRED', 'DONE');

-- CreateEnum
CREATE TYPE "EntryKind" AS ENUM ('CHARGE', 'REVERSAL');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'PAID');

-- CreateEnum
CREATE TYPE "ReconcileStatus" AS ENUM ('OK', 'DIFF', 'FAILED');

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'AWAITING_PAYMENT' AFTER 'ACCEPTED';

-- AlterTable
ALTER TABLE "shops" ADD COLUMN     "commission_bps" INTEGER;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "paid_at" TIMESTAMPTZ,
ADD COLUMN     "pay_by" TIMESTAMPTZ,
ADD COLUMN     "payment" "PayMethod" NOT NULL DEFAULT 'CASH';

-- CreateTable
CREATE TABLE "shop_payment_accounts" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "shop_id" UUID NOT NULL,
    "provider" "PayProvider" NOT NULL,
    "merchant_id" TEXT NOT NULL,
    "service_id" TEXT,
    "secret_enc" TEXT NOT NULL,
    "test_enc" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "checked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shop_payment_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "account_id" UUID NOT NULL,
    "order_id" UUID,
    "provider" "PayProvider" NOT NULL,
    "external_id" TEXT NOT NULL,
    "external_time" TIMESTAMPTZ(3) NOT NULL,
    "doc_id" TEXT,
    "amount" BIGINT NOT NULL,
    "state" "PaymentState" NOT NULL DEFAULT 'CREATED',
    "reason" INTEGER,
    "sandbox" BOOLEAN NOT NULL DEFAULT false,
    "fiscal" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "id" BIGSERIAL NOT NULL,
    "account_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "external_id" TEXT,
    "result" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUIRED',
    "reminded_at" TIMESTAMPTZ,
    "done_at" TIMESTAMPTZ,
    "done_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_entries" (
    "id" BIGSERIAL NOT NULL,
    "order_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "kind" "EntryKind" NOT NULL,
    "amount" BIGINT NOT NULL,
    "bps" INTEGER NOT NULL,
    "invoice_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "shop_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "due_at" TIMESTAMPTZ NOT NULL,
    "reminded_at" TIMESTAMPTZ,
    "paid_at" TIMESTAMPTZ,
    "paid_by_id" UUID,
    "pay_note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "status" "ReconcileStatus" NOT NULL,
    "ours" BIGINT NOT NULL,
    "theirs" BIGINT,
    "details" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_payment_accounts_number_key" ON "shop_payment_accounts"("number");

-- CreateIndex
CREATE UNIQUE INDEX "shop_payment_accounts_shop_id_provider_key" ON "shop_payment_accounts"("shop_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "payments_number_key" ON "payments"("number");

-- CreateIndex
CREATE INDEX "payments_order_id_state_idx" ON "payments"("order_id", "state");

-- CreateIndex
CREATE INDEX "payments_account_id_external_time_idx" ON "payments"("account_id", "external_time");

-- CreateIndex
CREATE INDEX "payments_state_created_at_idx" ON "payments"("state", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_account_id_external_id_key" ON "payments"("account_id", "external_id");

-- CreateIndex
CREATE INDEX "payment_events_account_id_created_at_idx" ON "payment_events"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_events_external_id_idx" ON "payment_events"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_payment_id_key" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "refunds_status_created_at_idx" ON "refunds"("status", "created_at");

-- CreateIndex
CREATE INDEX "refunds_order_id_idx" ON "refunds"("order_id");

-- CreateIndex
CREATE INDEX "commission_entries_shop_id_invoice_id_created_at_idx" ON "commission_entries"("shop_id", "invoice_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "commission_entries_order_id_kind_key" ON "commission_entries"("order_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_status_due_at_idx" ON "invoices"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_shop_id_month_key" ON "invoices"("shop_id", "month");

-- CreateIndex
CREATE INDEX "reconciliations_status_day_idx" ON "reconciliations"("status", "day");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliations_account_id_day_key" ON "reconciliations"("account_id", "day");

-- AddForeignKey
ALTER TABLE "shop_payment_accounts" ADD CONSTRAINT "shop_payment_accounts_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "shop_payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "shop_payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Bitta buyurtma uchun ikkita to'langan to'lov bo'lmaydi: takroriy so'rov ikkinchi marta hisoblanmasin.
CREATE UNIQUE INDEX "payments_one_paid" ON "payments"("order_id") WHERE state = 'PAID';
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount" CHECK (amount > 0 AND (state <> 'PAID' OR paid_at IS NOT NULL) AND (order_id IS NOT NULL OR sandbox));
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount" CHECK (amount > 0 AND (status = 'REQUIRED' OR done_at IS NOT NULL));
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_sign" CHECK ((kind = 'CHARGE' AND amount > 0) OR (kind = 'REVERSAL' AND amount < 0));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount" CHECK (amount > 0 AND (status <> 'PAID' OR paid_at IS NOT NULL));
ALTER TABLE "shops" ADD CONSTRAINT "shops_commission" CHECK (commission_bps BETWEEN 0 AND 3000);
ALTER SEQUENCE "shop_payment_accounts_number_seq" START WITH 101 RESTART;

CREATE FUNCTION payment_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment_events is append-only';
END $$;
CREATE TRIGGER payment_events_no_change BEFORE UPDATE OR DELETE ON "payment_events" FOR EACH ROW EXECUTE FUNCTION payment_events_immutable();

-- Komissiya yozuvining summasi o'zgarmaydi, faqat hisobga biriktiriladi.
CREATE FUNCTION commission_entries_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.amount <> OLD.amount OR NEW.order_id <> OLD.order_id OR NEW.kind <> OLD.kind OR NEW.shop_id <> OLD.shop_id THEN
    RAISE EXCEPTION 'commission_entries amount is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_entries_no_rewrite BEFORE UPDATE OR DELETE ON "commission_entries" FOR EACH ROW EXECUTE FUNCTION commission_entries_fixed();

-- Oldingi versiyada yakunlangan buyurtmalarning komissiyasi ham hisobga tushadi.
INSERT INTO "commission_entries" (order_id, shop_id, kind, amount, bps, created_at)
SELECT id, shop_id, 'CHARGE', items_total * commission_bps / 10000, commission_bps, completed_at
FROM "orders" WHERE status = 'COMPLETED' AND items_total * commission_bps / 10000 > 0;
