import { z } from 'zod';
import type { PolicyVersion, PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';
import { enqueue } from './outbox.ts';

export const policyBodySchema = z.object({
  uz: z.string().trim().min(50).max(100_000),
  cy: z.string().trim().min(50).max(100_000),
  ru: z.string().trim().min(50).max(100_000),
});
export type PolicyBody = z.infer<typeof policyBodySchema>;

const kind = 'SELLER_OFFER' as const;
export const NOTICE_DAYS = 30;
const DAY = 86_400_000;

export const currentOffer = (db: Tx): Promise<PolicyVersion | null> =>
  db.policyVersion.findFirst({ where: { kind, effectiveAt: { lte: new Date() } }, orderBy: { version: 'desc' } });

export const listOffers = (db: Tx) => db.policyVersion.findMany({ where: { kind }, orderBy: { version: 'desc' } });

/** Biror do'kon eski versiyani qabul qilgan bo'lsa, yangisi kamida 30 kundan keyin kuchga kiradi. */
export async function publishOffer(db: PrismaClient, access: Access, body: PolicyBody, effectiveAt: Date) {
  requirePermission(access, 'settings.edit');
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(1173)`;
    const last = await tx.policyVersion.findFirst({ where: { kind }, orderBy: { version: 'desc' } });
    const shops = await tx.shop.findMany({ select: { ownerId: true } });
    if (last && effectiveAt <= last.effectiveAt) throw new AppError('err.offerOrder');
    if (last && shops.length && effectiveAt.getTime() < Date.now() + NOTICE_DAYS * DAY) throw new AppError('err.offerDate');
    const created = await tx.policyVersion.create({ data: { kind, version: (last?.version ?? 0) + 1, body, effectiveAt } });
    await audit(tx, {
      actorId: access.user.id, action: 'offer.publish', entity: 'policy', entityId: created.id,
      after: { version: created.version, effectiveAt: effectiveAt.toISOString() },
    });
    await enqueue(tx, shops.map((s) => s.ownerId), {
      key: 'notify.offerChanged',
      params: { version: created.version, date: { date: effectiveAt.toISOString() } },
      buttons: [{ key: 'notify.offerRead', data: `offer:${created.version}` }],
    });
    return created;
  });
}
