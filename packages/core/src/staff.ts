import type { PrismaClient, StaffRole, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { type Access, type Permission, requirePermission, requireSuperadmin } from './access.ts';
import { audit } from './audit.ts';
import { getSettings, type Settings, updateSettings } from './settings.ts';
import { base32Decode, base32Encode, decrypt, encrypt, matchTotp, randomToken, sha256 } from './crypto.ts';
import { AppError, notFound } from './errors.ts';
import { enqueue } from './outbox.ts';
import { randomBytes } from 'node:crypto';

const INVITE_TTL = 48 * 3_600_000;
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;
export type InviteRole = Exclude<StaffRole, 'SUPERADMIN'>;
export const roleKey = (role: StaffRole) => `role.${role}` as TextKey;

export async function beginTotp(db: PrismaClient, access: Access, key: Buffer) {
  if (!access.isStaff) throw notFound();
  const existing = await db.totpSecret.findUnique({ where: { userId: access.user.id } });
  if (existing?.confirmedAt) throw new AppError('err.totpExists');
  const secret = base32Encode(randomBytes(20));
  const data = { secretEnc: encrypt(secret, key), lastUsedStep: 0n };
  await db.totpSecret.upsert({ where: { userId: access.user.id }, create: { userId: access.user.id, ...data }, update: data });
  return secret;
}

export async function confirmTotp(db: PrismaClient, access: Access, key: Buffer, code: string) {
  const row = await db.totpSecret.findUnique({ where: { userId: access.user.id } });
  if (!row) throw new AppError('err.totpRequired');
  if (row.confirmedAt) throw new AppError('err.totpExists');
  await consumeTotp(db, access.user.id, key, code, false);
  await db.$transaction(async (tx) => {
    await tx.totpSecret.update({ where: { userId: access.user.id }, data: { confirmedAt: new Date() } });
    await audit(tx, { actorId: access.user.id, action: 'totp.enable', entity: 'user', entityId: access.user.id });
  });
}

export const hasTotp = async (db: Tx, userId: string) =>
  Boolean((await db.totpSecret.findUnique({ where: { userId } }))?.confirmedAt);

/** Har kod bir marta ishlaydi. 5 xatodan keyin 15 daqiqa yopiladi. */
export async function consumeTotp(db: PrismaClient, userId: string, key: Buffer, code: string, mustBeConfirmed = true) {
  const outcome = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT user_id FROM totp_secrets WHERE user_id = ${userId}::uuid FOR UPDATE`;
    const row = await tx.totpSecret.findUnique({ where: { userId } });
    if (!row || (mustBeConfirmed && !row.confirmedAt)) return 'err.totpRequired' as const;
    if (row.lockedUntil && row.lockedUntil > new Date()) return 'err.totpLocked' as const;
    const step = matchTotp(base32Decode(decrypt(row.secretEnc, key)), code, row.lastUsedStep);
    if (step !== null) {
      await tx.totpSecret.update({ where: { userId }, data: { lastUsedStep: step, failedCount: 0, lockedUntil: null } });
      return null;
    }
    const failed = row.failedCount + 1;
    const locked = failed >= LOCK_AFTER;
    await tx.totpSecret.update({
      where: { userId },
      data: { failedCount: locked ? 0 : failed, lockedUntil: locked ? new Date(Date.now() + LOCK_MS) : null },
    });
    return locked ? ('err.totpLocked' as const) : ('err.totpInvalid' as const);
  });
  if (outcome) throw new AppError(outcome);
}

export async function listStaff(db: Tx, access: Access) {
  requireSuperadmin(access);
  const users = await db.user.findMany({
    where: { roles: { some: {} } }, include: { roles: true, permissions: true }, orderBy: { createdAt: 'asc' },
  });
  return users.map((u) => ({
    id: u.id,
    name: [u.firstName, u.lastName].filter(Boolean).join(' '),
    username: u.username,
    role: u.roles.some((r) => r.role === 'SUPERADMIN') ? ('SUPERADMIN' as const) : u.roles[0]!.role,
    permissions: u.permissions.map((p) => p.permission as Permission),
  }));
}

export async function createInvite(db: PrismaClient, access: Access, key: Buffer, role: InviteRole, permissions: Permission[], code: string) {
  requireSuperadmin(access);
  await consumeTotp(db, access.user.id, key, code);
  const token = randomToken();
  await db.$transaction(async (tx) => {
    const invite = await tx.staffInvite.create({
      data: { tokenHash: sha256(token), role, permissions, createdById: access.user.id, expiresAt: new Date(Date.now() + INVITE_TTL) },
    });
    await audit(tx, { actorId: access.user.id, action: 'staff.invite', entity: 'invite', entityId: invite.id, after: { role, permissions } });
  });
  return token;
}

export async function acceptInvite(db: PrismaClient, access: Access, token: string): Promise<StaffRole> {
  if (access.isSuperadmin) throw new AppError('err.staffSuperadmin');
  const { user } = access;
  return db.$transaction(async (tx) => {
    const tokenHash = sha256(token);
    const { count } = await tx.staffInvite.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date(), usedById: user.id },
    });
    if (!count) throw new AppError('err.inviteInvalid');
    const invite = await tx.staffInvite.findUniqueOrThrow({ where: { tokenHash } });
    await replaceRole(tx, user.id, invite.role, invite.permissions);
    await audit(tx, {
      actorId: user.id, action: 'staff.join', entity: 'user', entityId: user.id, after: { role: invite.role, permissions: invite.permissions },
    });
    await enqueue(tx, [invite.createdById], { key: 'notify.staffJoined', params: { name: user.firstName, role: { t: roleKey(invite.role) } } });
    return invite.role;
  });
}

async function replaceRole(tx: Tx, userId: string, role: StaffRole, permissions: string[]) {
  await tx.userRole.deleteMany({ where: { userId } });
  await tx.staffPermission.deleteMany({ where: { userId } });
  await tx.userRole.create({ data: { userId, role } });
  await tx.staffPermission.createMany({ data: permissions.map((permission) => ({ userId, permission })) });
}

/** change = null bo'lsa, xodimlikdan chiqariladi va barcha seanslari yopiladi. */
export async function changeStaff(
  db: PrismaClient, access: Access, key: Buffer, userId: string, change: { role: InviteRole; permissions: Permission[] } | null, code: string,
) {
  requireSuperadmin(access);
  if (userId === access.user.id) throw new AppError('err.staffSelf');
  const target = await db.user.findUnique({ where: { id: userId }, include: { roles: true, permissions: true } });
  if (!target?.roles.length) throw notFound();
  if (target.roles.some((r) => r.role === 'SUPERADMIN')) throw new AppError('err.staffSuperadmin');
  await consumeTotp(db, access.user.id, key, code);
  await db.$transaction(async (tx) => {
    if (change) await replaceRole(tx, userId, change.role, change.permissions);
    else {
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.staffPermission.deleteMany({ where: { userId } });
      await tx.totpSecret.deleteMany({ where: { userId } });
      await tx.session.deleteMany({ where: { userId } });
    }
    await audit(tx, {
      actorId: access.user.id, action: change ? 'staff.update' : 'staff.remove', entity: 'user', entityId: userId,
      before: { role: target.roles[0]!.role, permissions: target.permissions.map((p) => p.permission) },
      ...(change ? { after: change } : {}),
    });
  });
}

const GUARDED = ['commissionBps', 'commissionFreeDays', 'legalName', 'legalTaxId', 'legalBank', 'payClick', 'payPayme', 'tradeOpen', 'bonusOpen', 'bonusBps', 'bonusMaxBps', 'referralReward', 'aiEnabled', 'aiMonthlyUsd'] as const satisfies readonly (keyof Settings)[];
const SWITCHES: readonly string[] = ['tradeOpen', 'payClick', 'payPayme', 'bonusOpen', 'aiEnabled'];
/** Komissiya, rekvizit, savdo va onlayn to'lovni ochish ikki bosqichli kod so'raydi. Yopish kodsiz: favqulodda holatda kechikmasin. */
export async function changeSettings(db: PrismaClient, access: Access, key: Buffer, patch: Partial<Settings>, code: string): Promise<Settings> {
  requirePermission(access, 'settings.edit');
  const current = await getSettings(db);
  if (GUARDED.some((k) => patch[k] !== undefined && patch[k] !== current[k] && !(SWITCHES.includes(k) && !patch[k]))) await consumeTotp(db, access.user.id, key, code);
  return updateSettings(db, access, patch);
}
