import type { Lang, PrismaClient, Section, User } from '@kb/db';
import { audit } from './audit.ts';

export interface TelegramProfile {
  id: number | bigint;
  first_name: string;
  last_name?: string | undefined;
  username?: string | undefined;
}

export async function upsertUser(db: PrismaClient, profile: TelegramProfile, superadminId: bigint): Promise<User> {
  const telegramId = BigInt(profile.id);
  const data = {
    firstName: profile.first_name.slice(0, 128),
    lastName: profile.last_name?.slice(0, 128) ?? null,
    username: profile.username ?? null,
    botBlockedAt: null,
  };
  const user = await db.user.upsert({ where: { telegramId }, create: { telegramId, ...data }, update: data });
  if (telegramId === superadminId) await ensureSuperadmin(db, user.id);
  return user;
}

async function ensureSuperadmin(db: PrismaClient, userId: string) {
  const where = { userId_role: { userId, role: 'SUPERADMIN' as const } };
  if (await db.userRole.findUnique({ where })) return;
  await db.$transaction(async (tx) => {
    const { count } = await tx.userRole.createMany({ data: { userId, role: 'SUPERADMIN' }, skipDuplicates: true });
    if (count) await audit(tx, { actorId: null, action: 'staff.bootstrap', entity: 'user', entityId: userId, after: { role: 'SUPERADMIN' } });
  });
}

export const setLanguage = (db: PrismaClient, id: string, language: Lang) =>
  db.user.update({ where: { id }, data: { language } });

export const setSection = (db: PrismaClient, id: string, lastSection: Section) =>
  db.user.update({ where: { id }, data: { lastSection } });

/** Faqat birinchi manba saqlanadi: odam botga qaysi havoladan kelgani. */
export const rememberSource = (db: PrismaClient, id: string, source: string) =>
  db.user.updateMany({ where: { id, trafficSource: null }, data: { trafficSource: source.slice(0, 60) } });
