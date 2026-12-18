// Ilovaning asosiy qismi shu ro'yxatlarni zod siz oladi, shuning uchun birinchi yuklanish yengil bo'ladi.
export const PAGE_SIZE = 20;
/** Bundan ko'p natija sanalmaydi. */
export const MAX_RESULTS = 1000;
export const REGION_CODES = ['TAS', 'TO', 'AN', 'BU', 'FA', 'JI', 'QA', 'NW', 'NG', 'SA', 'SI', 'SU', 'XO', 'QR'] as const;
export const LANG_LIST = ['uz', 'ru', 'en', 'qr', 'other'] as const;
export const SCRIPT_LIST = ['LATIN', 'CYRILLIC', 'OTHER'] as const;
export const COVER_LIST = ['HARD', 'SOFT'] as const;
export const GRADE_LIST = ['EXCELLENT', 'GOOD', 'FAIR'] as const;
export const SORT_LIST = ['match', 'new', 'cheap', 'expensive'] as const;
export const OFFER_FILTER_LIST = ['all', 'empty', 'hidden', 'stale', 'pending'] as const;
export const COMPLAINT_LIST = ['PIRATED', 'BANNED', 'WRONG_INFO', 'OTHER'] as const;
export const CARRIER_LIST = ['COURIER', 'YANDEX', 'BTS', 'EMU', 'UZPOST'] as const;
export const METHOD_LIST = ['PICKUP', ...CARRIER_LIST] as const;
export const STATUS_LIST = ['NEW', 'ACCEPTED', 'AWAITING_PAYMENT', 'ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'NOT_TAKEN', 'DISPUTED', 'REFUNDED'] as const;
export const ORDER_FILTER_LIST = ['new', 'active', 'done', 'all'] as const;
export const REJECT_LIST = ['OUT_OF_STOCK', 'CLOSED', 'PRICE', 'OTHER'] as const;
export const DISPUTE_LIST = ['DEFECT', 'WRONG', 'MISSING'] as const;
export const PROVIDER_LIST = ['CLICK', 'PAYME'] as const;
export const INVOICE_FILTER_LIST = ['open', 'late', 'paid', 'all'] as const;
export const BLOCK_LIST = ['wrong_info', 'pirated', 'banned', 'religious', 'other'] as const;
