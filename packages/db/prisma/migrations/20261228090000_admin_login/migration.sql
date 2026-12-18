-- Faqat qo'shadi: boshqaruv logini holati. Mavjud ustun, trigger va shartlarga tegmaydi.
ALTER TABLE "users" ADD COLUMN "admin_until" TIMESTAMPTZ;
ALTER TABLE "users" ADD COLUMN "admin_failures" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "admin_locked_until" TIMESTAMPTZ;
ALTER TABLE "users" ADD CONSTRAINT "users_admin_failures_check" CHECK ("admin_failures" >= 0);
