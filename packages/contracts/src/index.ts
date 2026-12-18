import { z } from 'zod';

export const lang = z.enum(['uz', 'cy', 'ru']);
export const permission = z.enum(['shops.view', 'shops.review', 'shops.suspend', 'books.review', 'books.edit', 'orders.view', 'disputes.decide', 'delivery.edit', 'finance.edit', 'settings.edit', 'texts.edit', 'audit.view', 'marketing.edit', 'analytics.view', 'users.manage']);
export const inviteRole = z.enum(['MODERATOR', 'SUPPORT', 'FINANCE', 'MARKETING']);
export const staffRole = z.enum(['SUPERADMIN', ...inviteRole.options]);
export const shopStatus = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']);
export const rejectCode = z.enum(['docs_unreadable', 'tax_mismatch', 'address_incomplete', 'other']);
export * from './limits.ts';
export * from './catalog.ts';
export * from './trade.ts';
export * from './finance.ts';
export * from './growth.ts';
export * from './expand.ts';
import { memberRole } from './expand.ts';

const id = z.uuid();
const page = z.coerce.number().int().min(0).max(10_000).default(0);
const code = z.string().regex(/^\d{6}$/);
const paged = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), total: z.number() });

export const idParams = z.object({ id });
export const ok = z.object({ ok: z.literal(true) });
export const errorBody = z.object({ error: z.string(), message: z.string() });

export const authBody = z.object({ initData: z.string().min(1).max(8192) });
export const authReply = z.object({ token: z.string() });

export const settings = z.object({
  brandName: z.string(), brandColor: z.string(), brandLogo: z.string(), docsWarnDays: z.number(), maintenance: z.boolean(),
  tradeOpen: z.boolean(), legalName: z.string(), legalTaxId: z.string(), commissionBps: z.number(), commissionFreeDays: z.number(),
  legalBank: z.string(), invoiceDueDays: z.number(), payClick: z.boolean(), payPayme: z.boolean(), payHours: z.number(),
  bonusOpen: z.boolean(), bonusBps: z.number(), bonusMaxBps: z.number(), referralReward: z.number(),
  aiEnabled: z.boolean(), aiDailyLimit: z.number(), aiMonthlyUsd: z.number(), apiEnabled: z.boolean(), sellerApply: z.boolean(),
});
export const settingsPatch = z.object({
  brandName: z.string().trim().min(2).max(40),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  brandLogo: z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(500)]),
  docsWarnDays: z.number().int().min(1).max(180),
  maintenance: z.boolean(),
  tradeOpen: z.boolean(),
  legalName: z.string().trim().max(120),
  legalTaxId: z.union([z.literal(''), z.string().regex(/^\d{9}$/)]),
  commissionBps: z.number().int().min(0).max(3000),
  commissionFreeDays: z.number().int().min(0).max(730),
  legalBank: z.string().trim().max(300),
  invoiceDueDays: z.number().int().min(1).max(60),
  payClick: z.boolean(),
  payPayme: z.boolean(),
  payHours: z.number().int().min(1).max(72),
  bonusOpen: z.boolean(),
  bonusBps: z.number().int().min(0).max(2000),
  bonusMaxBps: z.number().int().min(0).max(9000),
  referralReward: z.number().int().min(0).max(100_000_000),
  aiEnabled: z.boolean(),
  aiDailyLimit: z.number().int().min(1).max(100),
  aiMonthlyUsd: z.number().int().min(1).max(10_000),
  apiEnabled: z.boolean(),
  sellerApply: z.boolean(),
  /** Komissiya, egasi va savdoni ochish uchun ikki bosqichli kod. */
  code: z.union([z.literal(''), code]),
}).partial().strict();

export const publicShop = z.object({
  id, name: z.string(), region: z.string(), address: z.string(), latitude: z.number(), longitude: z.number(),
  opensAt: z.number(), closesAt: z.number(), workDays: z.array(z.number()),
});
const reasonFields = { status: shopStatus, statusCode: z.string().nullable(), statusNote: z.string().nullable() };
export const ownShop = publicShop.extend({ ...reasonFields, phone: z.string(), taxId: z.string(), submittedAt: z.iso.datetime(), plan: z.enum(['BASIC', 'PRO']) });

export const adminLoginBody = z.object({ login: z.string().min(1).max(200) });
/** Superadmin tayyorlagan do'kon va uning paroli. Tekshiruv serverda, bu yerda faqat hajm chegarasi. */
export const shopKeyBody = z.object({
  name: z.string().max(200), phone: z.string().max(40), region: z.string().max(4), address: z.string().max(400), location: z.string().max(500),
  hours: z.string().max(20), days: z.string().max(10), taxId: z.string().max(30), password: z.string().max(100),
  plan: z.enum(['BASIC', 'PRO']).default('BASIC'),
});
export const shopToday = z.object({
  role: z.enum(['OWNER', 'MANAGER', 'CLERK']), orders: z.number(), revenue: z.number().nullable(), waiting: z.number(), soldOut: z.number(), lastOne: z.number(), stale: z.number(), offers: z.number(),
  steps: z.array(z.object({ key: z.enum(['book', 'tenBooks', 'channel', 'payment']), done: z.boolean() })),
});
export const customerPage = z.object({ total: z.number(), items: z.array(z.object({ id: z.string(), name: z.string(), phone: z.string(), orders: z.number(), spent: z.number(), last: z.iso.datetime() })) });
export type ShopToday = z.infer<typeof shopToday>;
export type CustomerPage = z.infer<typeof customerPage>;
export const staffRightsBody = z.object({ rights: z.array(z.enum(['managerReports', 'managerPromos', 'clerkCatalog'])).max(3) });
export const mutedBody = z.object({ muted: z.array(z.enum(['daily', 'stock'])).max(2) });
export const priceHint = z.object({ shops: z.number(), min: z.number().nullable(), median: z.number().nullable(), max: z.number().nullable() });
export type PriceHint = z.infer<typeof priceHint>;
export const shopEditBody = shopKeyBody.omit({ password: true, plan: true });
export const shopPlanBody = z.object({ plan: z.enum(['BASIC', 'PRO']) });
export const shopNoteBody = z.object({ text: z.string().max(1000) });
export const shopNoteList = z.array(z.object({ id: z.string(), text: z.string(), author: z.string(), createdAt: z.iso.datetime() }));
export const inspectQuery = z.object({ view: z.enum(['offers', 'orders', 'team']), page: z.coerce.number().int().min(0).max(10_000).default(0) });
export const inspectPage = z.object({ total: z.number(), items: z.array(z.object({ id: z.string(), title: z.string(), line: z.string(), qty: z.number(), at: z.string() })) });
export const shopKeyPasswordBody = z.object({ password: z.string().max(100) });
export const shopKeyItem = z.object({
  id: z.string(), name: z.string(), phone: z.string(), region: z.string(), address: z.string(), taxId: z.string(),
  createdAt: z.iso.datetime(), usedAt: z.iso.datetime().nullable(), revokedAt: z.iso.datetime().nullable(), shopId: z.string().nullable(),
});
export const shopKeyList = z.array(shopKeyItem);
export const shopKeyRedeemBody = z.object({ password: z.string().min(1).max(100), offerVersion: z.number().int().positive() });
export const me = z.object({
  name: z.string(), lang, isStaff: z.boolean(),
  /** Boshqaruvga kirishda login so'raladi. */
  adminGate: z.boolean(), isSuperadmin: z.boolean(), permissions: z.array(permission),
  brand: settings.pick({ brandName: true, brandColor: true, brandLogo: true }), botUsername: z.string(), shop: ownShop.nullable(), trade: z.boolean(),
  /** Do'kondagi o'rni: egasi, menejer yoki sotuvchi. */
  role: memberRole.nullable(),
  /** Egasi xodimlarga bergan qo'shimcha huquqlar va o'chirilgan bildirishnomalar. */
  rights: z.array(z.string()), muted: z.array(z.string()),
  /** AI yordamchi ishlaydimi: kalit bor va sozlamada yoqilgan. */
  ai: z.boolean(),
  texts: z.record(z.string(), z.string()),
});
export const langBody = z.object({ lang });
export const pageQuery = z.object({ page });
export const shopPage = paged(publicShop);

export const dashboard = z.object({
  pending: z.number(), approved: z.number(), suspended: z.number(), users: z.number(), usersToday: z.number(), pendingBooks: z.number(), activeBooks: z.number(), complaints: z.number(),
  disputes: z.number(), waitingOrders: z.number(), ordersToday: z.number(), turnoverToday: z.number(),
  alerts: z.array(z.object({ key: z.string(), params: z.object({ count: z.number() }).optional() })),
});
export const shopQuery = z.object({ page, status: shopStatus.optional(), q: z.string().max(80).optional() });
export const adminShopRow = z.object({ id, name: z.string(), region: z.string(), submittedAt: z.iso.datetime(), ...reasonFields });
export const adminShopPage = paged(adminShopRow);
export const auditRow = z.object({
  id: z.string(), action: z.string(), entity: z.string(), entityId: z.string(), actor: z.string().nullable(),
  before: z.unknown(), after: z.unknown(), reason: z.string().nullable(), createdAt: z.iso.datetime(),
});
export const auditPage = paged(auditRow);
export const adminShop = ownShop.extend({
  number: z.number(), ownerName: z.string(), ownerUsername: z.string().nullable(), sameTaxId: z.number(),
  docExpiresOn: z.iso.date().nullable(), docMime: z.string().nullable(), commissionBps: z.number().nullable(), history: z.array(auditRow),
});
export const approveBody = z.object({ docExpiresOn: z.iso.date().nullable().default(null) });
export const rejectBody = z.object({ code: rejectCode, note: z.string().max(500).default('') });
export const noteBody = z.object({ note: z.string().max(500) });

export const staffMember = z.object({
  id, name: z.string(), username: z.string().nullable(), role: staffRole, permissions: z.array(permission),
});
export const staffList = z.array(staffMember);
export const inviteBody = z.object({ role: inviteRole, permissions: z.array(permission), code });
export const inviteReply = z.object({ url: z.string() });
export const codeBody = z.object({ code });
export const totpStatus = z.object({ enabled: z.boolean() });
export const totpSecret = z.object({ secret: z.string(), uri: z.string() });

export const textQuery = z.object({ page, lang, q: z.string().max(80).default('') });
export const textRow = z.object({ key: z.string(), value: z.string(), standard: z.string(), changed: z.boolean() });
export const textPage = paged(textRow);
export const textBody = z.object({ lang, key: z.string().max(80), value: z.string().min(1).max(3000).nullable() });

const offerText = z.string().trim().min(50).max(100_000);
export const offerBody = z.object({ uz: offerText, cy: offerText, ru: offerText, effectiveOn: z.iso.date().nullable() });
export const offer = z.object({ version: z.number(), effectiveAt: z.iso.datetime(), body: z.object({ uz: z.string(), cy: z.string(), ru: z.string() }) });
export const offerList = z.array(offer);

export type Lang = z.infer<typeof lang>;
export type Permission = z.infer<typeof permission>;
export type InviteRole = z.infer<typeof inviteRole>;
export type StaffRole = z.infer<typeof staffRole>;
export type ShopStatus = z.infer<typeof shopStatus>;
export type ShopKeyItem = z.infer<typeof shopKeyItem>;
export type RejectCode = z.infer<typeof rejectCode>;
export type Settings = z.infer<typeof settings>;
export type Me = z.infer<typeof me>;
export type PublicShop = z.infer<typeof publicShop>;
export type OwnShop = z.infer<typeof ownShop>;
export type Dashboard = z.infer<typeof dashboard>;
export type AdminShopRow = z.infer<typeof adminShopRow>;
export type AdminShop = z.infer<typeof adminShop>;
export type AuditRow = z.infer<typeof auditRow>;
export type StaffMember = z.infer<typeof staffMember>;
export type TextRow = z.infer<typeof textRow>;
export type Offer = z.infer<typeof offer>;
export type Paged<T> = { items: T[]; total: number };
