import { z } from 'zod';
import { PROVIDER_LIST, CARRIER_LIST, DISPUTE_LIST, METHOD_LIST, ORDER_FILTER_LIST, REGION_CODES, REJECT_LIST, STATUS_LIST } from './limits.ts';

const id = z.uuid();
const page = z.coerce.number().int().min(0).max(500).default(0);
const money = z.number().int().min(0).max(10_000_000_000);
const region = z.enum(REGION_CODES);
export const method = z.enum(METHOD_LIST);
export const payMethod = z.enum(['CASH', 'ONLINE']);
export const provider = z.enum(PROVIDER_LIST);
export const orderStatus = z.enum(STATUS_LIST);
export const orderFilter = z.enum(ORDER_FILTER_LIST);

export const cartBody = z.object({ offerId: id, quantity: z.number().int().min(0).max(1000) });
export const cartCount = z.object({ count: z.number() });
export const cartQuery = z.object({ region: region.optional(), promo: z.string().max(20).default(''), bonus: z.enum(['true', 'false']).default('false').transform((v) => v === 'true') });
const option = z.object({ method, fee: z.number(), daysMin: z.number(), daysMax: z.number() });
export const cart = z.object({
  open: z.boolean(),
  shops: z.array(z.object({
    id, name: z.string(), region: z.string(), address: z.string(), itemsTotal: z.number(), options: z.array(option), online: z.boolean(),
    /** Do'kon aksiyasi va promokod birga. */
    discount: z.number(), bonusUsed: z.number(), bundles: z.array(z.object({ count: z.number(), price: z.number() })), freeFrom: z.number().nullable(),
    lines: z.array(z.object({
      offerId: id, bookId: id, title: z.string(), coverImageId: z.string().nullable(), price: z.number(), bulk: z.boolean(), quantity: z.number(), stock: z.number(), available: z.boolean(), grade: z.string().nullable(),
    })),
  })),
  tip: z.object({ shopId: id, shop: z.string(), saving: z.number() }).nullable(),
  addresses: z.array(z.object({ id, name: z.string(), phone: z.string(), region: z.string(), district: z.string(), line: z.string(), latitude: z.number().nullable(), longitude: z.number().nullable() })),
  bonus: z.object({ open: z.boolean(), balance: z.number() }), promoError: z.string().nullable(),
  /** Olinmagan buyurtmalar sabab naqd to'lov yopilgan. */
  cashBlocked: z.boolean(),
  /** Platforma egasi: rasmiylashtirish sahifasida ko'rsatiladi. */
  legal: z.string(),
});
export const moveCartBody = z.object({ shopId: id });
export const checkoutBody = z.object({
  requestId: id, shops: z.array(z.object({ shopId: id, method, payment: payMethod.default('CASH') })).min(1).max(20), name: z.string().max(80), phone: z.string().max(30),
  region: region.nullable().default(null), district: z.string().max(80).default(''), line: z.string().max(200).default(''),
  latitude: z.number().min(-90).max(90).nullable().default(null), longitude: z.number().min(-180).max(180).nullable().default(null),
  note: z.string().max(300).default(''), gift: z.boolean().default(false), giftText: z.string().max(300).default(''), promo: z.string().max(20).default(''), bonus: z.boolean().default(false), expectedTotal: money,
  /** Shaxsiy ma'lumotni do'konga berishga rozilik. Vaqti buyurtma vaqti bilan saqlanadi. */
  consent: z.literal(true),
});
export const checkoutReply = z.object({ number: z.number(), orderIds: z.array(id) });

const when = z.iso.datetime();
export const order = z.object({
  id, code: z.string(), status: orderStatus, method, itemsTotal: z.number(), deliveryFee: z.number(), shopDiscount: z.number(), promoDiscount: z.number(), bonusUsed: z.number(), total: z.number(), createdAt: when, deliveredAt: when.nullable(),
  daysMin: z.number(), daysMax: z.number(), payment: payMethod, paidAt: when.nullable(), payBy: when.nullable(), provider: provider.nullable(),
  /** Qaytarilishi kerak bo'lgan yoki qaytarilgan pul. */
  refund: z.object({ amount: z.number(), done: z.boolean(), provider, at: when }).nullable(),
  shop: z.object({ id, name: z.string(), phone: z.string().nullable(), region: z.string(), address: z.string(), latitude: z.number(), longitude: z.number() }),
  /** Do'kon uchun telefon va manzil qabul qilingandan keyin ochiladi. */
  recipient: z.object({
    name: z.string(), phone: z.string().nullable(), region: z.string().nullable(), district: z.string().nullable(), address: z.string().nullable(),
    latitude: z.number().nullable(), longitude: z.number().nullable(),
  }),
  note: z.string().nullable(), gift: z.boolean(), giftText: z.string().nullable(), pickupCode: z.string().nullable(), trackNumber: z.string().nullable(),
  receiptUrl: z.string().nullable(), receiptFile: z.boolean(), late: z.boolean(),
  items: z.array(z.object({ offerId: id, bookId: id, title: z.string(), coverImageId: z.string().nullable(), price: z.number(), quantity: z.number(), rating: z.number().nullable() })),
  history: z.array(z.object({ status: orderStatus, side: z.string(), reason: z.string().nullable(), at: when })),
  messages: z.array(z.object({ id, side: z.string(), text: z.string(), at: when })),
  dispute: z.object({
    reason: z.enum(DISPUTE_LIST), note: z.string(), images: z.array(z.string()), status: z.enum(['OPEN', 'ESCALATED', 'RESOLVED']), shopReply: z.string().nullable(),
    refund: z.boolean().nullable(), decision: z.string().nullable(), at: when,
  }).nullable(),
  canCancel: z.boolean(), canDispute: z.boolean(), canReview: z.boolean(),
});
export const payLinks = z.array(z.object({ provider, url: z.string() }));
export const orderPage = z.object({ items: z.array(order), total: z.number() });
export const orderQuery = z.object({ page, filter: orderFilter.default('all') });
export const adminOrderQuery = z.object({ page, filter: z.enum([...ORDER_FILTER_LIST, 'late']).default('all'), q: z.string().max(60).default('') });
export const reasonBody = z.object({ reason: z.string().max(300).default('') });
export const messageBody = z.object({ text: z.string().max(1000) });
export const moveBody = z.object({ to: z.enum(['ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'NOT_TAKEN']), track: z.string().max(60).default(''), code: z.string().max(10).default('') });
export const orderRejectBody = z.object({ reason: z.enum(REJECT_LIST), note: z.string().max(300).default(''), missing: z.array(id).max(50).default([]) });
export const receiptBody = z.object({ url: z.string().max(500) });
export const disputeBody = z.object({ reason: z.enum(DISPUTE_LIST), note: z.string().max(1000), imageIds: z.array(id).max(6).default([]) });
export const disputeReplyBody = z.object({ agree: z.boolean(), text: z.string().max(1000) });
export const decideBody = z.object({ refund: z.boolean(), text: z.string().max(1000) });
export const reviewBody = z.object({ bookId: id, rating: z.number().int().min(1).max(5), text: z.string().max(1000).default('') });
export const review = z.object({ id, name: z.string(), shop: z.string(), rating: z.number(), text: z.string().nullable(), reply: z.string().nullable(), at: when, mine: z.boolean() });
export const reviewPage = z.object({ items: z.array(review), total: z.number(), rating: z.number().nullable() });
export const repeatReply = z.object({ added: z.number(), missing: z.number() });
export const pageOnly = z.object({ page });

export const saleBody = z.object({ offerId: id, quantity: z.number().int().min(1).max(1000) });
export const saleReply = z.object({ title: z.string(), left: z.number() });

const price = money.nullable().default(null);
export const requestBody = z.object({ title: z.string().max(200), region, condition: z.enum(['NEW', 'USED']).nullable().default(null), maxPrice: price });
const requestFields = { id, title: z.string(), region: z.string(), condition: z.enum(['NEW', 'USED']).nullable(), maxPrice: z.number().nullable(), createdAt: when };
export const myRequests = z.array(z.object({
  ...requestFields, open: z.boolean(),
  answers: z.array(z.object({ offerId: id, bookId: id, title: z.string(), shop: z.string(), shopRegion: z.string(), price: z.number(), grade: z.string().nullable(), images: z.array(z.string()) })),
}));
export const shopRequestPage = z.object({ items: z.array(z.object(requestFields)), total: z.number() });
export const answerBody = z.object({ offerId: id });

export const questionBody = z.object({ text: z.string().max(500) });
export const tariff = z.object({ method: z.enum(CARRIER_LIST), region: z.string(), basePrice: z.number(), perKg: z.number(), daysMin: z.number(), daysMax: z.number(), enabled: z.boolean() });
export const tariffList = z.array(tariff);
const days = z.number().int().min(0).max(60);
export const tariffBody = z.object({ method: z.enum(CARRIER_LIST), regions: z.array(region).min(1).max(14), basePrice: money, perKg: money, daysMin: days, daysMax: days, enabled: z.boolean() });

export type Cart = z.infer<typeof cart>;
export type CartShop = Cart['shops'][number];
export type Order = z.infer<typeof order>;
export type OrderPage = z.infer<typeof orderPage>;
export type ReviewPage = z.infer<typeof reviewPage>;
export type MyRequest = z.infer<typeof myRequests>[number];
export type ShopRequest = z.infer<typeof shopRequestPage>['items'][number];
export type PayLinks = z.infer<typeof payLinks>;
export type Tariff = z.infer<typeof tariff>;
export type Method = z.infer<typeof method>;
export type CheckoutReply = z.infer<typeof checkoutReply>;
