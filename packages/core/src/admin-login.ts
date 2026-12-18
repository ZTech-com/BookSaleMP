import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@kb/db';
import { type Access, loadAccess, staffWith } from './access.ts';
import { audit } from './audit.ts';
import { enqueue } from './outbox.ts';

/** Kiritilgan login shuncha vaqt amal qiladi: Mini App sessiyasi bilan bir xil. */
export const ADMIN_LOGIN_MS = 12 * 3_600_000;
export const ADMIN_MAX_FAILS = 5;
export const ADMIN_LOCK_MS = 15 * 60_000;
const N = 16_384;

/** .env dagi ADMIN_LOGIN_HASH uchun: login o'zi hech qayerda saqlanmaydi. */
export function hashAdminLogin(login: string): string {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${scryptSync(login, salt, 32, { N }).toString('base64')}`;
}

export function checkAdminLogin(login: string, stored: string): boolean {
  const [kind, n, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !n || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(login, Buffer.from(salt, 'base64'), expected.length, { N: Number(n) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const adminUnlocked = (access: Access, now = new Date()) => Boolean(access.user.adminUntil && access.user.adminUntil > now);

/**
 * Login yoqilgan bo'lsa, uni kiritmagan xodim oddiy foydalanuvchi bo'lib ko'rinadi: bot ham, API ham boshqaruvni bermaydi.
 * staffLocked: rol bor, lekin login kiritilmagan.
 */
export function gateStaff(access: Access, gateOn: boolean, now = new Date()): Access {
  if (!gateOn || !access.isStaff || adminUnlocked(access, now)) return access;
  return { ...access, isStaff: false, isSuperadmin: false, role: null, permissions: new Set(), staffLocked: true };
}

export type AdminLoginResult = { result: 'ok' } | { result: 'wrong'; left: number } | { result: 'locked'; minutes: number };

/**
 * Login to'g'ri bo'lsa ham, faqat xodim rolidagi akkaunt kiradi. Begona odam xodim bilan bir xil "noto'g'ri" javobini oladi.
 * 5 marta xato: 15 daqiqa qulf va superadminga xabar. Har urinish jurnalga yoziladi.
 */
export async function adminLogin(db: PrismaClient, userId: string, login: string, stored: string, now = new Date()): Promise<AdminLoginResult> {
  const access = await loadAccess(db, userId);
  const { user } = access;
  const minutes = (until: Date) => Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  if (user.adminLockedUntil && user.adminLockedUntil > now) return { result: 'locked', minutes: minutes(user.adminLockedUntil) };
  const ok = login.length <= 200 && checkAdminLogin(login.trim(), stored) && access.isStaff;
  return db.$transaction(async (tx) => {
    const entry = { actorId: userId, entity: 'user', entityId: userId };
    if (ok) {
      await tx.user.update({ where: { id: userId }, data: { adminUntil: new Date(now.getTime() + ADMIN_LOGIN_MS), adminFailures: 0, adminLockedUntil: null } });
      await audit(tx, { ...entry, action: 'admin.login' });
      return { result: 'ok' } as const;
    }
    const failures = user.adminFailures + 1;
    if (failures < ADMIN_MAX_FAILS) {
      await tx.user.update({ where: { id: userId }, data: { adminFailures: failures } });
      await audit(tx, { ...entry, action: 'admin.loginFailed' });
      return { result: 'wrong', left: ADMIN_MAX_FAILS - failures } as const;
    }
    const until = new Date(now.getTime() + ADMIN_LOCK_MS);
    await tx.user.update({ where: { id: userId }, data: { adminFailures: 0, adminLockedUntil: until } });
    await audit(tx, { ...entry, action: 'admin.loginLocked' });
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') + (user.username ? ` (@${user.username})` : '');
    await enqueue(tx, await staffWith(tx, 'settings.edit'), { key: 'notify.adminLocked', params: { name, id: String(user.telegramId) } });
    return { result: 'locked', minutes: minutes(until) } as const;
  });
}

export async function adminLogout(db: PrismaClient, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { adminUntil: null } });
    await audit(tx, { actorId: userId, action: 'admin.logout', entity: 'user', entityId: userId });
  });
}
