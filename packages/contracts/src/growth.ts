import { z } from 'zod';
import { bookRow } from './catalog.ts';
import { REGION_CODES } from './limits.ts';

const id = z.uuid();
const when = z.iso.datetime();
const page = z.coerce.number().int().min(0).max(500).default(0);
const money = z.number().int().min(0).max(10_000_000_000);
const lang = z.enum(['uz', 'cy', 'ru']);
const totp = z.union([z.literal(''), z.string().regex(/^\d{6}$/)]).default('');
const region = z.enum(REGION_CODES);
const target = z.string().max(60).regex(/^(|(book|shop|collection):[0-9a-f-]{36})$/);
const localized = z.object({ uz: z.string(), cy: z.string(), ru: z.string() });
/** Kun Toshkent vaqti bilan tugaydi. */
const day = z.iso.date().nullable().default(null);

// ---------- Xaridor ----------
export const storefront = z.object({
  banners: z.array(z.object({ id, title: z.string(), imageId: z.string(), target: z.string(), ad: z.boolean() })), collections: z.array(z.object({ id, title: z.string() })),
});
export const collectionHead = z.object({ id, title: z.string() });

export const bonus = z.object({
  open: z.boolean(), bps: z.number(), maxBps: z.number(), reward: z.number(), minOrder: z.number(), balance: z.number(), invited: z.number(), rewarded: z.number(),
  inviteUrl: z.string(), ads: z.boolean(), priceAlerts: z.boolean(),
  entries: z.array(z.object({ id: z.string(), kind: z.enum(['EARN', 'SPEND', 'RETURN', 'REVOKE', 'REFERRAL', 'REFERRAL_REVOKE']), amount: z.number(), at: when, code: z.string().nullable() })),
});
export const notifyBody = z.object({ ads: z.boolean(), priceAlerts: z.boolean() }).partial().strict();

export const listBody = z.object({ text: z.string().min(1).max(20_000) });
export const listReply = z.object({ id });
export const schoolList = z.object({ id, items: z.array(z.object({ text: z.string(), quantity: z.number(), bookId: id.nullable(), options: z.array(bookRow) })) });
export const saveListBody = z.object({ items: z.array(z.object({ quantity: z.number().int().min(1).max(1000), bookId: id.nullable() })).min(1).max(100) });
export const listCart = z.object({ added: z.number(), missing: z.array(z.string()) });
export const regionBody = z.object({ region });

const quoteItem = z.object({ bookId: id, title: z.string(), quantity: z.number() });
export const myQuotes = z.array(z.object({
  id, region: z.string(), createdAt: when, open: z.boolean(), items: z.array(quoteItem),
  answers: z.array(z.object({ shopId: id, shop: z.string(), region: z.string(), note: z.string().nullable(), total: z.number(), lines: z.array(quoteItem.extend({ price: z.number() })) })),
}));
export const acceptBody = z.object({ shopId: id });

// ---------- Do'kon ----------
export const shopQuotes = z.array(z.object({
  id, region: z.string(), createdAt: when, answered: z.boolean(),
  items: z.array(quoteItem.extend({ offerId: id.nullable(), price: z.number().nullable(), stock: z.number(), answered: z.number().nullable() })),
}));
export const quoteAnswerBody = z.object({ prices: z.array(z.object({ offerId: id, price: money })).min(1).max(60), note: z.string().max(300).default('') });

export const promoCode = z.object({
  id, code: z.string(), percent: z.number().nullable(), amount: z.number().nullable(), maxDiscount: z.number().nullable(), minTotal: z.number(), usageLimit: z.number().nullable(), perUser: z.number(),
  endsAt: when.nullable(), enabled: z.boolean(), used: z.number(), given: z.number(),
});
export const promoCodes = z.array(promoCode);
export const shopPromos = z.object({
  freeFrom: z.number().nullable(), bundles: z.array(z.object({ id, count: z.number(), price: z.number(), endsAt: when.nullable(), titles: z.array(z.string()) })), codes: promoCodes,
});
export const codeInput = z.object({
  code: z.string().trim().min(3).max(20), percent: z.number().int().min(1).max(90).nullable().default(null), amount: money.nullable().default(null), maxDiscount: money.nullable().default(null),
  minTotal: money.default(0), usageLimit: z.number().int().min(1).max(1_000_000).nullable().default(null), perUser: z.number().int().min(1).max(100).default(1), endsOn: day,
});
export const switchBody = z.object({ enabled: z.boolean(), code: totp });
export const freeDeliveryBody = z.object({ minTotal: money.nullable() });
export const bundleBody = z.object({ count: z.number().int().min(2).max(20), price: money, offerIds: z.array(id).min(1).max(100), endsOn: day });

const hour = z.number().int().min(0).max(24);
const channelFields = { enabled: z.boolean(), lang, autoNew: z.boolean(), autoSale: z.boolean(), perDay: z.number().int().min(1).max(20), fromHour: hour, toHour: hour };
export const channelBody = z.object(channelFields);
export const channelPost = z.object({
  id, kind: z.enum(['NEW', 'SALE']), status: z.enum(['QUEUED', 'SENT', 'SKIPPED', 'FAILED']), title: z.string(), coverImageId: z.string().nullable(), description: z.string(), preview: z.string(),
  dueAt: when, sentAt: when.nullable(), soldOut: z.boolean(), url: z.string().nullable(), opened: z.number(), carts: z.number(), orders: z.number(),
});
export const channelPage = z.object({ approved: z.boolean(), connectUrl: z.string(), channel: z.object({ ...channelFields, title: z.string(), lost: z.boolean() }).nullable(), posts: z.array(channelPost) });
export const postBody = z.object({ text: z.string().max(500) });
export const queueBody = z.object({ offerId: id });

export const periodQuery = z.object({ period: z.enum(['today', 'week', 'month']).default('today') });
const countRow = z.object({ title: z.string(), count: z.number() });
export const shopReport = z.object({
  orders: z.number(), revenue: z.number(), average: z.number(), quickSales: z.number(),
  /** Do'kondagi sotuv summasi, ombordagi kitoblar soni va qiymati, jami tushum (onlayn + do'kon). */
  quickRevenue: z.number(), stockCount: z.number(), stockValue: z.number(), total: z.number(), top: z.array(countRow.extend({ sum: z.number() })), idle: z.array(countRow), wanted: z.array(z.object({ query: z.string(), count: z.number() })),
});

// ---------- Boshqaruv ----------
export const platformCodeBody = z.object({ promo: codeInput, code: totp });
export const targetQuery = z.object({ q: z.string().max(80).default('') });
export const targets = z.array(z.object({ target: z.string(), name: z.string() }));

export const segment = z.object({
  region: z.union([z.literal(''), region]).default(''), lang: z.union([z.literal(''), lang]).default(''), role: z.enum(['', 'buyer', 'seller']).default(''), category: z.string().max(40).default(''),
  bought: z.enum(['', 'recent', 'idle', 'never']).default(''),
});
export const broadcastBody = z.object({ text: z.string().trim().min(5).max(1000), textRu: z.string().max(1000).default(''), imageId: id.nullable().default(null), target: target.default(''), segment });
export const broadcast = z.object({
  id, text: localized, imageId: z.string().nullable(), target: z.string(), targetName: z.string(), segment, status: z.enum(['DRAFT', 'RUNNING', 'STOPPED', 'DONE']), tested: z.boolean(),
  total: z.number(), sent: z.number(), skipped: z.number(), failed: z.number(), left: z.number(), createdAt: when, startedAt: when.nullable(), finishedAt: when.nullable(),
});
export const broadcastPage = z.object({ items: z.array(broadcast), total: z.number() });
export const pageParam = z.object({ page });

export const banner = z.object({ id, title: localized, imageId: z.string(), target: z.string(), targetName: z.string(), ad: z.boolean(), enabled: z.boolean(), sort: z.number(), endsAt: when.nullable() });
export const bannerList = z.array(banner);
const sort = z.number().int().min(0).max(1000).default(0);
export const bannerBody = z.object({ title: z.string().max(100), titleRu: z.string().max(100).default(''), imageId: id, target: target.default(''), ad: z.boolean(), enabled: z.boolean(), sort, endsOn: day });
export const collection = z.object({ id, title: localized, enabled: z.boolean(), sort: z.number(), books: z.array(z.object({ id, title: z.string() })) });
export const collectionList = z.array(collection);
export const collectionBody = z.object({ title: z.string().max(100), titleRu: z.string().max(100).default(''), enabled: z.boolean(), sort, bookIds: z.array(id).max(200) });
export const sourceBody = z.object({ code: z.string().max(40), name: z.string().max(100), target: target.default('') });
export const sourceList = z.array(z.object({
  id, code: z.string(), name: z.string(), target: z.string(), targetName: z.string(), url: z.string(), clicks: z.number(), users: z.number(), buyers: z.number(), orders: z.number(), turnover: z.number(),
}));

export const statsQuery = z.object({
  days: z.coerce.number().pipe(z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)])).default(30),
  period: z.enum(['today', 'yesterday', '7d', '30d', 'month', 'prevMonth', 'custom']).optional(),
  from: z.string().max(10).optional(), to: z.string().max(10).optional(),
});
export const platformStats = z.object({
  from: z.string(), to: z.string(), completed: z.number(), cancelled: z.number(), commission: z.number(), unpaid: z.number(), unpaidCount: z.number(),
  orders: z.number(), turnover: z.number(), average: z.number(), buyers: z.number(), shops: z.number(), users: z.number(), repeat: z.number(), answerMinutes: z.number().nullable(),
  funnel: z.object({ searches: z.number(), views: z.number(), carts: z.number(), orders: z.number(), completed: z.number() }),
  regions: z.array(z.object({ region: z.string(), orders: z.number(), turnover: z.number() })), notFound: z.array(z.object({ query: z.string(), count: z.number() })),
});

export type Storefront = z.infer<typeof storefront>;
export type BonusPage = z.infer<typeof bonus>;
export type SchoolList = z.infer<typeof schoolList>;
export type MyQuote = z.infer<typeof myQuotes>[number];
export type ShopQuote = z.infer<typeof shopQuotes>[number];
export type PromoCode = z.infer<typeof promoCode>;
export type ShopPromos = z.infer<typeof shopPromos>;
export type ChannelPage = z.infer<typeof channelPage>;
export type ChannelPost = z.infer<typeof channelPost>;
export type ShopReport = z.infer<typeof shopReport>;
export type Target = z.infer<typeof targets>[number];
export type Segment = z.infer<typeof segment>;
export type Broadcast = z.infer<typeof broadcast>;
export type Banner = z.infer<typeof banner>;
export type Collection = z.infer<typeof collection>;
export type Source = z.infer<typeof sourceList>[number];
export type PlatformStats = z.infer<typeof platformStats>;
