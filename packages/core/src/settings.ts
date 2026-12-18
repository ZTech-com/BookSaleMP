import { z } from 'zod';
import type { Prisma, PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';

export const settingsSchema = z.object({
  brandName: z.string().trim().min(2).max(40),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  brandLogo: z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(500)]),
  docsWarnDays: z.number().int().min(1).max(180),
  maintenance: z.boolean(),
  /** Savdo faqat platforma egasi (MChJ) va uning STIR raqami yozilgandan keyin ochiladi. */
  tradeOpen: z.boolean(),
  legalName: z.string().trim().max(120),
  legalTaxId: z.union([z.literal(''), z.string().regex(/^\d{9}$/)]),
  /** Yuzdan bir foizda: 500 = 5%. */
  commissionBps: z.number().int().min(0).max(3000),
  commissionFreeDays: z.number().int().min(0).max(730),
  /** Komissiya to'lanadigan bank rekviziti: hisob raqami, bank, MFO. */
  legalBank: z.string().trim().max(300),
  invoiceDueDays: z.number().int().min(1).max(60),
  payClick: z.boolean(),
  payPayme: z.boolean(),
  /** Do'kon qabul qilgach, onlayn to'lovni shuncha soat kutadi. */
  payHours: z.number().int().min(1).max(72),
  /** Bonusni platforma o'z hisobidan beradi: do'konga komissiya hisobidan qoplanadi. */
  bonusOpen: z.boolean(),
  /** Xariddan qaytadigan ball, yuzdan bir foizda. */
  bonusBps: z.number().int().min(0).max(2000),
  /** Bitta buyurtmaning ko'pi bilan shuncha qismi ball bilan to'lanadi. */
  bonusMaxBps: z.number().int().min(0).max(9000),
  /** Do'st taklifi uchun mukofot, tiyin. */
  referralReward: z.number().int().min(0).max(100_000_000),
  /** AI yordamchi. ANTHROPIC_API_KEY bo'lmasa, yoqilgan bo'lsa ham ko'rinmaydi. */
  aiEnabled: z.boolean(),
  /** Bir odamga sutkada nechta AI so'rovi. */
  aiDailyLimit: z.number().int().min(1).max(100),
  /** Oylik xarajat chegarasi, AQSh dollari. Yetganda AI oy oxirigacha to'xtaydi. */
  aiMonthlyUsd: z.number().int().min(1).max(10_000),
  /** Do'konlarning o'z dasturlari uchun tashqi API. */
  apiEnabled: z.boolean(),
  /** Botda ochiq sotuvchi arizasi. O'chiq: do'konlarni faqat superadmin ochadi va login beradi. */
  sellerApply: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;

const DEFAULTS: Settings = {
  brandName: 'KitobBor', brandColor: '#1F6F5C', brandLogo: '', docsWarnDays: 30, maintenance: false,
  tradeOpen: false, legalName: '', legalTaxId: '', commissionBps: 500, commissionFreeDays: 90, legalBank: '', invoiceDueDays: 10, payClick: false, payPayme: false, payHours: 24,
  bonusOpen: false, bonusBps: 100, bonusMaxBps: 2000, referralReward: 500_000,
  aiEnabled: false, aiDailyLimit: 10, aiMonthlyUsd: 20, apiEnabled: true, sellerApply: false,
};

export const tradeIsOpen = (s: Settings) => s.tradeOpen && s.legalName.length >= 3 && s.legalTaxId !== '';
/** Shu do'konda onlayn savdo bormi: platformada savdo ochiq va do'kon PRO tarifda. */
export const shopTrades = (s: Settings, shop: { plan: string }) => tradeIsOpen(s) && shop.plan === 'PRO';

export async function getSettings(db: Tx): Promise<Settings> {
  const rows = await db.setting.findMany();
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}

export async function updateSettings(db: PrismaClient, access: Access, patch: Partial<Settings>): Promise<Settings> {
  requirePermission(access, 'settings.edit');
  return db.$transaction(async (tx) => {
    const current = await getSettings(tx);
    const changed = Object.entries(patch).filter(([k, v]) => v !== undefined && current[k as keyof Settings] !== v);
    const next = { ...current, ...Object.fromEntries(changed) } as Settings;
    if (next.tradeOpen && !tradeIsOpen(next)) throw new AppError('err.tradeLegal');
    for (const [key, value] of changed) {
      await tx.setting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue }, update: { value: value as Prisma.InputJsonValue } });
      await audit(tx, {
        actorId: access.user.id, action: 'settings.update', entity: 'setting', entityId: key,
        before: current[key as keyof Settings], after: value as Prisma.InputJsonValue,
      });
    }
    return next;
  });
}
