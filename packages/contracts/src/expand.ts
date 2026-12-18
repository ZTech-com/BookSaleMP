import { z } from 'zod';
import { REGION_CODES } from './limits.ts';

const id = z.uuid();
const when = z.iso.datetime();
const page = z.coerce.number().int().min(0).max(10_000).default(0);
const paged = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), total: z.number() });
const quantity = z.number().int().min(0).max(100_000);
const price = z.number().int().min(100_000).max(10_000_000_000);

export const MEMBER_ROLES = ['OWNER', 'MANAGER', 'CLERK'] as const;
export const memberRole = z.enum(MEMBER_ROLES);
export const teamRole = z.enum(['MANAGER', 'CLERK']);
export const REQUEST_MODE_LIST = ['all', 'region', 'off'] as const;
export const BLOCK_DAY_LIST = [1, 7, 30, 0] as const;
export const SIGNAL_LIST = ['selfOrder', 'selfReview', 'manyCancels', 'sharedPhone', 'manyRejects'] as const;

// ---------- Do'kon jamoasi ----------
export const team = z.object({
  members: z.array(z.object({ id, firstName: z.string(), lastName: z.string().nullable(), username: z.string().nullable(), role: memberRole, me: z.boolean() })),
  invites: z.number(),
  rights: z.array(z.string()),
});
export const teamInviteBody = z.object({ role: teamRole });
export const teamInviteReply = z.object({ link: z.string() });
export const teamRoleBody = z.object({ role: teamRole });

// ---------- Filiallar ----------
export const branchBody = z.object({
  name: z.string().trim().min(2).max(80), region: z.enum(REGION_CODES), address: z.string().trim().min(5).max(200),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
});
export const branch = branchBody.extend({ id, isDefault: z.boolean(), quantity: z.number() });
export const branchList = z.array(branch);
export const publicBranches = z.array(z.object({ name: z.string(), region: z.string(), address: z.string(), latitude: z.number(), longitude: z.number() }));
export const branchStock = z.array(z.object({ id, name: z.string(), isDefault: z.boolean(), quantity: z.number() }));
export const branchStockBody = z.object({ branchId: id, quantity });
export const moveStockBody = z.object({ from: id, to: id, quantity: quantity.min(1) });
export const saleBranchBody = z.object({ offerId: id, quantity: z.number().int().min(1).max(1000), branchId: id.nullable().default(null) });

// ---------- Do'kon sozlamasi ----------
export const shopPrefs = z.object({ requestMode: z.enum(REQUEST_MODE_LIST) });
export const weightBody = z.object({ weightGrams: z.number().int().min(10).max(30_000).nullable() });

// ---------- Tashqi API kalitlari ----------
export const apiTokenBody = z.object({ name: z.string().trim().min(2).max(60) });
export const apiTokenList = z.array(z.object({ id, name: z.string(), prefix: z.string(), lastUsedAt: when.nullable(), createdAt: when }));
export const apiTokenReply = z.object({ id, token: z.string() });

// ---------- AI ----------
export const aiPickBody = z.object({ q: z.string().trim().min(3).max(300) });
export const aiPicks = z.array(z.object({
  bookId: id, title: z.string(), authors: z.array(z.string()), coverImageId: z.string().nullable(), price: z.number(), shops: z.number(), reason: z.string(),
}));
export const aiDraftBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('description'), title: z.string().trim().min(1).max(300), authors: z.array(z.string().max(120)).max(10), categoryId: z.string().max(40),
    year: z.number().int().nullable(), pages: z.number().int().nullable(), description: z.string().max(2000).nullable(),
  }),
  z.object({ kind: z.literal('post'), postId: id }),
]);
export const aiDraftReply = z.object({ text: z.string() });
export const aiState = z.object({ configured: z.boolean(), spentCents: z.number(), requests: z.number() });

// ---------- Boshqaruv: foydalanuvchilar ----------
export const userQuery = z.object({ q: z.string().max(64).default(''), page });
export const userRow = z.object({
  id, firstName: z.string(), lastName: z.string().nullable(), username: z.string().nullable(), telegramId: z.string(), createdAt: when, blockedUntil: when.nullable(),
});
export const userPage = paged(userRow);
export const userCard = userRow.extend({
  blockReason: z.string().nullable(), forever: z.boolean(), staff: z.boolean(), language: z.string().nullable(), botBlocked: z.boolean(),
  shops: z.array(z.object({ id, name: z.string(), role: memberRole })), orders: z.number(), cancelled: z.number(), signals: z.number(),
});
export const userBlockBody = z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(0)]), reason: z.string().trim().min(5).max(300) });
export const exportBody = z.object({ note: z.string().trim().min(5).max(300) });
export const signalQuery = z.object({ all: z.enum(['0', '1']).default('0'), page });
export const signalPage = paged(z.object({
  id, kind: z.enum(SIGNAL_LIST), details: z.record(z.string(), z.unknown()), createdAt: when, seenAt: when.nullable(),
  user: z.object({ id, firstName: z.string(), username: z.string().nullable() }).nullable(), shop: z.object({ id, name: z.string() }).nullable(),
}));
export const shopMetrics = z.object({
  orders: z.number(), completed: z.number(), rejected: z.number(), late: z.number(), turnover: z.number(), answerMinutes: z.number().nullable(),
  rating: z.number().nullable(), reviews: z.number(), offers: z.number(), inStock: z.number(), team: z.number(), branches: z.number(), signals: z.number(),
});

// ---------- Tashqi API (/v1) ----------
export const v1OfferQuery = z.object({ page, barcode: z.string().regex(/^\d{8,14}$/).optional() });
export const v1Offer = z.object({
  id, bookId: id, title: z.string(), barcode: z.string().nullable(), condition: z.enum(['NEW', 'USED']), status: z.enum(['ACTIVE', 'HIDDEN']),
  price: z.number().describe('tiyin'), salePrice: z.number().nullable().describe('tiyin'), quantity: z.number(), weightGrams: z.number().nullable(),
  branches: z.array(z.object({ branchId: id, name: z.string(), quantity: z.number() })), updatedAt: when,
});
export const v1OfferPage = paged(v1Offer);
export const v1OfferPatch = z.object({ price: price.optional(), salePrice: price.nullable().optional(), quantity: quantity.optional() }).strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'price, salePrice yoki quantity kerak' });
export const v1OrderQuery = z.object({
  page, status: z.enum(['NEW', 'ACCEPTED', 'AWAITING_PAYMENT', 'ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'NOT_TAKEN', 'DISPUTED', 'REFUNDED']).optional(),
  since: when.optional(),
});
export const v1Order = z.object({
  id, code: z.string(), status: z.string(), method: z.string(), payment: z.string(), paid: z.boolean(), itemsTotal: z.number(), deliveryFee: z.number(), total: z.number(),
  region: z.string().nullable(), items: z.array(z.object({ offerId: id, title: z.string(), barcode: z.string().nullable(), quantity: z.number(), price: z.number() })),
  createdAt: when, updatedAt: when,
});
export const v1OrderPage = paged(v1Order);
export const v1Error = z.object({ error: z.string(), message: z.string() });

export type Team = z.infer<typeof team>;
export type Branch = z.infer<typeof branch>;
export type BranchStock = z.infer<typeof branchStock>;
export type ApiTokenList = z.infer<typeof apiTokenList>;
export type AiPicks = z.infer<typeof aiPicks>;
export type UserRow = z.infer<typeof userRow>;
export type UserCard = z.infer<typeof userCard>;
export type SignalPage = z.infer<typeof signalPage>;
export type ShopMetrics = z.infer<typeof shopMetrics>;
export type MemberRole = z.infer<typeof memberRole>;
export type RequestModeName = (typeof REQUEST_MODE_LIST)[number];
