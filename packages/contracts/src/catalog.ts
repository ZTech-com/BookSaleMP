import { z } from 'zod';
import {
  BLOCK_LIST, COMPLAINT_LIST, COVER_LIST, GRADE_LIST, LANG_LIST, OFFER_FILTER_LIST, REGION_CODES, SCRIPT_LIST, SORT_LIST,
} from './limits.ts';

const id = z.uuid();
const page = z.coerce.number().int().min(0).max(500).default(0);
const flag = z.enum(['true', 'false']).transform((v) => v === 'true').optional();
const paged = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), total: z.number() });

export const bookLang = z.enum(LANG_LIST);
export const bookScript = z.enum(SCRIPT_LIST);
export const bookCover = z.enum(COVER_LIST);
export const bookStatus = z.enum(['PENDING', 'ACTIVE', 'BLOCKED', 'MERGED']);
export const condition = z.enum(['NEW', 'USED']);
export const grade = z.enum(GRADE_LIST);
export const offerStatus = z.enum(['ACTIVE', 'HIDDEN']);
export const sort = z.enum(SORT_LIST);
export const offerFilter = z.enum(OFFER_FILTER_LIST);
export const complaintReason = z.enum(COMPLAINT_LIST);
export const blockCode = z.enum(BLOCK_LIST);

const names = z.object({ uz: z.string(), cy: z.string(), ru: z.string() });
export const category = z.object({ id: z.string(), name: z.string() });
export const categoryList = z.array(category);

/** Barcha summalar tiyinda. */
const money = z.number().int().min(0).max(10_000_000_000);
export const bookQuery = z.object({
  page, q: z.string().max(120).optional(), category: z.string().max(40).optional(), lang: bookLang.optional(), script: bookScript.optional(),
  condition: condition.optional(), region: z.enum(REGION_CODES).optional(), min: z.coerce.number().pipe(money).optional(), max: z.coerce.number().pipe(money).optional(),
  today: flag, shopId: id.optional(), collection: id.optional(), sort: sort.optional(),
  /** Odam qidiruv tugmasini bosdi. Yozib turgandagi oraliq so'rovlar jurnalga tushmaydi. */
  submitted: flag,
});
export const bookRow = z.object({
  id, title: z.string(), authors: z.array(z.string()), coverImageId: z.string().nullable(), price: z.number().nullable(), shops: z.number(),
});
export const bookPage = paged(bookRow).extend({ similar: z.array(bookRow) });
const bookFields = z.object({
  id, title: z.string(), authors: z.array(z.string()), lang: bookLang, script: bookScript, categoryId: z.string(), category: z.string(),
  barcode: z.string().nullable(), publisher: z.string().nullable(), year: z.number().nullable(), pages: z.number().nullable(), cover: bookCover.nullable(),
  description: z.string().nullable(), coverImageId: z.string().nullable(),
});
export const bookCard = bookFields.extend({
  favorite: z.boolean(), shareUrl: z.string(), rating: z.number().nullable(), reviewCount: z.number(),
  offers: z.array(z.object({
    id, shopId: id, shopName: z.string(), region: z.string(), address: z.string(), latitude: z.number(), longitude: z.number(), today: z.boolean(),
    price: z.number(), oldPrice: z.number().nullable(), condition, grade: grade.nullable(), note: z.string().nullable(), stale: z.boolean(), images: z.array(z.string()),
    stock: z.number(), deliveryFee: z.number().nullable(),
    /** PRO do'kon: savatga qo'shib onlayn buyurtma qilinadi. Aks holda xaridor do'konga borib oladi. */
    pro: z.boolean(), shopRating: z.object({ rating: z.number(), count: z.number() }).nullable(),
  })),
});
export const favoriteBody = z.object({ on: z.boolean() });
export const complaintBody = z.object({ reason: complaintReason, note: z.string().max(500).default('') });

export const bookBody = z.object({
  title: z.string().min(1).max(200), authors: z.array(z.string().min(1).max(100)).min(1).max(10), lang: bookLang, script: bookScript,
  categoryId: z.string().max(40), barcode: z.string().max(30).nullable().default(null), publisher: z.string().max(120).nullable().default(null),
  year: z.number().int().min(1800).max(2100).nullable().default(null), pages: z.number().int().min(1).max(10_000).nullable().default(null),
  cover: bookCover.nullable().default(null), description: z.string().max(2000).nullable().default(null), coverImageId: id.nullable().default(null),
});
const quantity = z.number().int().min(0).max(100_000);
const offerInput = z.object({
  price: money, quantity, grade: grade.nullable().default(null), note: z.string().max(300).nullable().default(null), imageIds: z.array(id).max(6).default([]),
});
export const newBookBody = z.object({ book: bookBody, offer: offerInput });
export const newOfferBody = offerInput.extend({ bookId: id });
export const offerPatch = z.object({
  price: money, salePrice: money.nullable(), quantity, status: offerStatus, note: z.string().max(300).nullable(), grade, imageIds: z.array(id).max(6),
  weightGrams: z.number().int().min(10).max(30_000).nullable(),
}).partial().strict();

export const shopOffer = z.object({
  id, price: z.number(), salePrice: z.number().nullable(), quantity: z.number(), status: offerStatus, condition, grade: grade.nullable(), note: z.string().nullable(),
  stale: z.boolean(), images: z.array(z.string()), weightGrams: z.number().nullable(), book: bookFields.extend({ status: bookStatus, reason: z.string().nullable(), canFix: z.boolean() }),
});
export const shopOfferPage = paged(shopOffer);
export const offerQuery = z.object({ page, filter: offerFilter.default('all'), q: z.string().max(120).default('') });
export const stepBody = z.object({ delta: z.union([z.literal(1), z.literal(-1)]) });
export const offerSaved = z.object({ offerId: id, bookId: id, bookStatus });
export const lookupQuery = z.object({ q: z.string().min(1).max(120) });
/** Umumiy bazada yo'q ISBN uchun tashqi manbadagi ma'lumot: faqat formani to'ldiradi, sotuvchi tekshiradi. */
export const isbnFound = z.object({
  title: z.string(), authors: z.array(z.string()), publisher: z.string().nullable(), year: z.number().nullable(), pages: z.number().nullable(),
  lang: bookLang.nullable(), source: z.enum(['openlibrary', 'google']),
});
export const lookupReply = z.object({
  barcode: z.string().nullable(), blocked: z.boolean(), items: z.array(bookRow), found: isbnFound.nullable(),
  /** Shu do'konda allaqachon sotilayotgan yangi nusxa. */
  mine: z.object({ price: z.number(), quantity: z.number() }).nullable(),
});
const bulkAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('price'), percent: z.number().int().min(-90).max(200) }),
  z.object({ type: z.literal('discount'), percent: z.number().int().min(0).max(90) }),
  z.object({ type: z.enum(['hide', 'show', 'confirm']) }),
]);
export const bulkBody = z.object({ ids: z.array(id).min(1).max(500).nullable(), filter: offerFilter.default('all'), q: z.string().max(120).default(''), action: bulkAction });
export const bulkReply = z.object({ changed: z.number(), skipped: z.number() });
export const imageReply = z.object({ id });
export const importReply = z.object({
  id, status: z.enum(['DRAFT', 'QUEUED', 'RUNNING', 'DONE']), total: z.number(), processed: z.number(), added: z.number(), updated: z.number(),
  errors: z.array(z.object({ row: z.number(), message: z.string() })),
});

export const adminBookQuery = z.object({ page, status: bookStatus.optional(), q: z.string().max(120).default('') });
export const adminBookRow = z.object({
  id, title: z.string(), authors: z.array(z.string()), status: bookStatus, category: z.string(), coverImageId: z.string().nullable(), complaints: z.number(),
});
export const adminBookPage = paged(adminBookRow);
export const adminBook = bookFields.extend({
  status: bookStatus, reason: z.string().nullable(), addedBy: z.string().nullable(),
  offers: z.array(z.object({ id, shop: z.string(), shopId: id, price: z.number(), quantity: z.number(), grade: grade.nullable(), images: z.array(z.string()) })),
  complaints: z.array(z.object({ id, reason: complaintReason, note: z.string().nullable(), createdAt: z.iso.datetime() })),
  twins: z.array(z.object({ id, title: z.string(), authors: z.array(z.string()), status: bookStatus })),
});
export const idsBody = z.object({ ids: z.array(id).min(1).max(100) });
export const countReply = z.object({ count: z.number() });
export const blockBody = z.object({ code: blockCode, note: z.string().max(500).default('') });
export const mergeBody = z.object({ intoId: id });
export const complainedPage = paged(z.object({ id, title: z.string(), count: z.number(), since: z.iso.datetime() }));
export const adminCategory = z.object({ id: z.string(), name: names, enabled: z.boolean(), sort: z.number() });
export const adminCategoryList = z.array(adminCategory);
const label = z.string().trim().min(2).max(60);
export const categoryBody = z.object({ name: z.object({ uz: label, cy: label, ru: label }), enabled: z.boolean(), sort: z.number().int().min(0).max(1000) });
export const categoryParams = z.object({ id: z.string().max(40) });
export const nameKind = z.enum(['authors', 'publishers']);
export const nameParams = z.object({ kind: nameKind });
export const nameIdParams = z.object({ kind: nameKind, id });
export const nameQuery = z.object({ page, q: z.string().max(80).default('') });
export const namePage = paged(z.object({ id, name: z.string(), books: z.number() }));
export const nameBody = z.object({ name: z.string().min(1).max(100) });

export type BookRow = z.infer<typeof bookRow>;
export type BookPage = z.infer<typeof bookPage>;
export type BookCard = z.infer<typeof bookCard>;
export type CardOffer = BookCard['offers'][number];
export type Category = z.infer<typeof category>;
export type BookBody = z.infer<typeof bookBody>;
export type ShopOffer = z.infer<typeof shopOffer>;
export type Lookup = z.infer<typeof lookupReply>;
export type OfferSaved = z.infer<typeof offerSaved>;
export type BulkAction = z.infer<typeof bulkAction>;
export type ImportState = z.infer<typeof importReply>;
export type AdminBook = z.infer<typeof adminBook>;
export type AdminBookRow = z.infer<typeof adminBookRow>;
export type AdminCategory = z.infer<typeof adminCategory>;
export type Grade = z.infer<typeof grade>;
export type OfferFilter = z.infer<typeof offerFilter>;
export type BlockCode = z.infer<typeof blockCode>;
export type ComplaintReason = z.infer<typeof complaintReason>;
