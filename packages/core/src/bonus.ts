import type { Tx } from '@kb/db';
import { formatSom, TIYIN } from './offers.ts';
import { enqueue } from './outbox.ts';
import { releasePromo } from './promos.ts';
import { getSettings } from './settings.ts';

const DAY = 86_400_000;
/** Bitta odam 30 kunda shuncha do'st uchun mukofot oladi: soxta akkauntlardan himoya. */
export const MAX_REFERRALS = 20;
/** Do'stning birinchi xaridi mukofotdan kamida shuncha barobar katta bo'lishi kerak. */
export const REFERRAL_FACTOR = 2;

export const bonusBalance = async (db: Tx, userId: string): Promise<number> => Number((await db.bonusEntry.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount ?? 0n);

interface BonusOrder {
  id: string;
  code: string;
  userId: string;
  groupId: string;
  itemsTotal: bigint;
  shopDiscount: bigint;
  promoDiscount: bigint;
  bonusUsed: bigint;
}

/** Buyurtma holati o'zgarganda ball, taklif mukofoti va promokod shu tranzaksiyaning o'zida hisoblanadi. */
export async function settleBonus(tx: Tx, order: BonusOrder, status: string): Promise<void> {
  const entry = (userId: string, kind: 'EARN' | 'RETURN' | 'REVOKE' | 'REFERRAL' | 'REFERRAL_REVOKE', amount: bigint) =>
    tx.bonusEntry.createMany({ data: { userId, orderId: order.id, kind, amount }, skipDuplicates: true });
  if (status === 'COMPLETED') {
    const settings = await getSettings(tx);
    if (!settings.bonusOpen) return;
    const paid = order.itemsTotal - order.shopDiscount - order.promoDiscount - order.bonusUsed;
    const earned = (paid * BigInt(settings.bonusBps)) / 10_000n / BigInt(TIYIN) * BigInt(TIYIN);
    if (earned > 0n) await entry(order.userId, 'EARN', earned);
    const reward = BigInt(settings.referralReward);
    if (!reward || paid < reward * BigInt(REFERRAL_FACTOR)) return;
    const referral = await tx.referral.findUnique({ where: { userId: order.userId } });
    if (!referral || referral.rewardedAt) return;
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${referral.inviterId}::uuid FOR UPDATE`;
    if ((await tx.referral.count({ where: { inviterId: referral.inviterId, rewardedAt: { gt: new Date(Date.now() - 30 * DAY) } } })) >= MAX_REFERRALS) return;
    const { count } = await tx.referral.updateMany({ where: { userId: order.userId, rewardedAt: null }, data: { rewardedAt: new Date() } });
    if (!count) return;
    await entry(referral.inviterId, 'REFERRAL', reward);
    await enqueue(tx, [referral.inviterId], { key: 'notify.referral', params: { amount: formatSom(reward) } });
    return;
  }
  if (!['CANCELLED', 'REJECTED', 'NOT_TAKEN', 'REFUNDED'].includes(status)) return;
  if (order.bonusUsed > 0n) await entry(order.userId, 'RETURN', order.bonusUsed);
  for (const e of await tx.bonusEntry.findMany({ where: { orderId: order.id, kind: { in: ['EARN', 'REFERRAL'] } } })) await entry(e.userId, e.kind === 'EARN' ? 'REVOKE' : 'REFERRAL_REVOKE', -e.amount);
  await releasePromo(tx, order.groupId);
}

/** Taklif havolasi faqat botga birinchi marta kirgan odam uchun ishlaydi. */
export async function acceptReferral(db: Tx, user: { id: string; language: string | null }, inviterId: string): Promise<void> {
  if (user.language || user.id === inviterId) return;
  if (!(await db.user.count({ where: { id: inviterId, language: { not: null } } })) || (await db.order.count({ where: { userId: user.id } }))) return;
  await db.referral.createMany({ data: { userId: user.id, inviterId }, skipDuplicates: true });
}

export async function bonusPage(db: Tx, userId: string) {
  const [settings, balance, entries, invited, rewarded] = await Promise.all([
    getSettings(db), bonusBalance(db, userId), db.bonusEntry.findMany({ where: { userId }, include: { order: { select: { code: true } } }, orderBy: { id: 'desc' }, take: 50 }),
    db.referral.count({ where: { inviterId: userId } }), db.referral.count({ where: { inviterId: userId, rewardedAt: { not: null } } }),
  ]);
  return {
    open: settings.bonusOpen, bps: settings.bonusBps, maxBps: settings.bonusMaxBps, reward: settings.referralReward, minOrder: settings.referralReward * REFERRAL_FACTOR, balance, invited, rewarded,
    // Do'stning buyurtma raqami ko'rsatilmaydi: kim nima olgani begonaga ochilmasin.
    entries: entries.map((e) => ({ id: String(e.id), kind: e.kind, amount: Number(e.amount), at: e.createdAt, code: e.kind.startsWith('REFERRAL') ? null : e.order.code })),
  };
}
