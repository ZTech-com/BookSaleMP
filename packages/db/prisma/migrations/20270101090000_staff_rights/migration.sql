-- Do'kon egasi xodimlarga qo'shimcha huquq beradi; har kim keraksiz bildirishnomani o'chiradi. Faqat qo'shimcha ustunlar.
ALTER TABLE "shops" ADD COLUMN "staff_rights" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "users" ADD COLUMN "muted" TEXT[] NOT NULL DEFAULT '{}';
