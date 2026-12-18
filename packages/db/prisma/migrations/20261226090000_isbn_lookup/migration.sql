-- Faqat qo'shadi: tashqi ISBN manbalari javobi keshi. Mavjud jadval, trigger va shartlarga tegmaydi.
CREATE TABLE "isbn_metadata" (
    "barcode" TEXT NOT NULL,
    "data" JSONB,
    "source" TEXT,
    "fetched_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "isbn_metadata_pkey" PRIMARY KEY ("barcode")
);
