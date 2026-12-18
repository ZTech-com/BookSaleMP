import type { PrismaClient, Shop, ShopMemberRole, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { audit } from './audit.ts';
import { randomToken, sha256 } from './crypto.ts';
import { AppError, notFound } from './errors.ts';
import { enqueue } from './outbox.ts';

/** Egasi hammasini, menejer pul va jamoadan boshqasini, sotuvchi faqat buyurtma va do'kondagi sotuvni ko'radi. */
export type TeamRole = Exclude<ShopMemberRole, 'OWNER'>;
export const TEAM_ROLES = ['MANAGER', 'CLERK'] as const satisfies readonly TeamRole[];
const INVITE_TTL = 24 * 3_600_000;
const MAX_INVITES = 10;
export const MAX_TEAM = 20;
export const memberRoleKey = (role: ShopMemberRole) => `team.${role}` as TextKey;

export interface MyShop {
  shop: Shop;
  role: ShopMemberRole;
}

/** Odam ishlaydigan do'kon va undagi o'rni. Bir odam bitta do'konda ishlaydi. */
export async function myShop(db: Tx, userId: string): Promise<MyShop | null> {
  const owned = await db.shop.findUnique({ where: { ownerId: userId } });
  if (owned) return { shop: owned, role: 'OWNER' };
  const member = await db.shopMember.findFirst({ where: { userId }, include: { shop: true }, orderBy: { role: 'asc' } });
  return member && { shop: member.shop, role: member.role };
}

/** Egasi xodimga beradigan qo'shimcha huquqlar. Har biri faqat o'z roliga ta'sir qiladi. */
export const STAFF_RIGHTS = ['managerReports', 'managerPromos', 'clerkCatalog'] as const;
export type StaffRight = (typeof STAFF_RIGHTS)[number];
const RIGHT_ROLE: Record<StaffRight, ShopMemberRole> = { managerReports: 'MANAGER', managerPromos: 'MANAGER', clerkCatalog: 'CLERK' };
export const hasRight = (mine: MyShop, right: StaffRight) => mine.role === 'OWNER' || (mine.role === RIGHT_ROLE[right] && mine.shop.staffRights.includes(right));

/** Egasi yoki shu huquq berilgan xodim. Aks holda bo'lim yo'qdek 404. */
export async function shopWithRight(db: Tx, userId: string, right: StaffRight): Promise<Shop> {
  const mine = await myShop(db, userId);
  if (!mine || !hasRight(mine, right)) throw notFound();
  return mine.shop;
}

/** Onlayn savdo, to'lov va aksiya faqat PRO tarifda. Oddiy do'kon ularni yoqa olmaydi (o'chirish va ko'rish ochiq). */
export function requirePro(shop: { plan: string }): void {
  if (shop.plan !== 'PRO') throw new AppError('err.planPro');
}

export async function setStaffRights(db: PrismaClient, userId: string, rights: readonly string[]): Promise<void> {
  const next = STAFF_RIGHTS.filter((r) => rights.includes(r));
  await db.$transaction(async (tx) => {
    const shop = await ownerShop(tx, userId);
    await tx.shop.update({ where: { id: shop.id }, data: { staffRights: next } });
    await audit(tx, { actorId: userId, action: 'team.rights', entity: 'shop', entityId: shop.id, before: { rights: shop.staffRights }, after: { rights: next } });
  });
}

async function ownerShop(db: Tx, userId: string): Promise<Shop> {
  const shop = await db.shop.findUnique({ where: { ownerId: userId } });
  if (!shop || shop.status !== 'APPROVED') throw notFound();
  return shop;
}

export async function createShopInvite(db: PrismaClient, userId: string, role: TeamRole): Promise<string> {
  if (!(TEAM_ROLES as readonly string[]).includes(role)) throw notFound();
  const token = randomToken();
  await db.$transaction(async (tx) => {
    const shop = await ownerShop(tx, userId);
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    if ((await tx.shopInvite.count({ where: { shopId: shop.id, usedAt: null, expiresAt: { gt: new Date() } } })) >= MAX_INVITES) throw new AppError('err.teamInvites', { count: MAX_INVITES });
    const invite = await tx.shopInvite.create({ data: { shopId: shop.id, tokenHash: sha256(token), role, createdById: userId, expiresAt: new Date(Date.now() + INVITE_TTL) } });
    await audit(tx, { actorId: userId, action: 'team.invite', entity: 'shop', entityId: shop.id, after: { role, invite: invite.id } });
  });
  return token;
}

/** Havola bir marta ishlaydi. Boshqa do'konda ishlayotgan yoki o'z do'koni bor odam qo'shilmaydi. */
export async function acceptShopInvite(db: PrismaClient, user: { id: string; firstName: string }, token: string): Promise<{ shop: string; role: ShopMemberRole }> {
  return db.$transaction(async (tx) => {
    const tokenHash = sha256(token);
    const invite = await tx.shopInvite.findUnique({ where: { tokenHash }, include: { shop: true } });
    if (!invite || invite.usedAt || invite.expiresAt <= new Date() || invite.shop.status !== 'APPROVED') throw new AppError('err.teamInvite');
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
    if ((await tx.shop.count({ where: { ownerId: user.id } })) || (await tx.shopMember.count({ where: { userId: user.id } }))) throw new AppError('err.teamOther');
    if ((await tx.shopMember.count({ where: { shopId: invite.shopId } })) >= MAX_TEAM) throw new AppError('err.teamFull', { count: MAX_TEAM });
    const { count } = await tx.shopInvite.updateMany({ where: { id: invite.id, usedAt: null }, data: { usedAt: new Date(), usedById: user.id } });
    if (!count) throw new AppError('err.teamInvite');
    await tx.shopMember.create({ data: { shopId: invite.shopId, userId: user.id, role: invite.role } });
    await audit(tx, { actorId: user.id, action: 'team.join', entity: 'shop', entityId: invite.shopId, after: { role: invite.role } });
    await enqueue(tx, [invite.shop.ownerId], { key: 'notify.teamJoined', params: { name: user.firstName, role: { t: memberRoleKey(invite.role) } } });
    return { shop: invite.shop.name, role: invite.role };
  });
}

export async function listTeam(db: Tx, userId: string) {
  const shop = await ownerShop(db, userId);
  const [members, invites] = await Promise.all([
    db.shopMember.findMany({ where: { shopId: shop.id }, include: { user: { select: { id: true, firstName: true, lastName: true, username: true } } }, orderBy: { role: 'asc' } }),
    db.shopInvite.count({ where: { shopId: shop.id, usedAt: null, expiresAt: { gt: new Date() } } }),
  ]);
  return { members: members.map((m) => ({ ...m.user, role: m.role, me: m.userId === userId })), invites, rights: shop.staffRights };
}

export async function setMemberRole(db: PrismaClient, userId: string, memberId: string, role: TeamRole): Promise<void> {
  if (!(TEAM_ROLES as readonly string[]).includes(role)) throw notFound();
  await db.$transaction(async (tx) => {
    const shop = await ownerShop(tx, userId);
    const member = await tx.shopMember.findUnique({ where: { shopId_userId: { shopId: shop.id, userId: memberId } } });
    if (!member || member.role === 'OWNER') throw notFound();
    if (member.role === role) return;
    await tx.shopMember.update({ where: { shopId_userId: { shopId: shop.id, userId: memberId } }, data: { role } });
    await audit(tx, { actorId: userId, action: 'team.role', entity: 'user', entityId: memberId, before: { role: member.role }, after: { role } });
    await enqueue(tx, [memberId], { key: 'notify.teamRole', params: { shop: shop.name, role: { t: memberRoleKey(role) } } });
  });
}

/** Egasi xodimni chiqaradi yoki xodim o'zi chiqib ketadi. Egasi do'kondan chiqmaydi. */
export async function removeMember(db: PrismaClient, userId: string, memberId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const member = await tx.shopMember.findFirst({ where: { userId: memberId, role: { not: 'OWNER' }, shop: memberId === userId ? {} : { ownerId: userId } }, include: { shop: true } });
    if (!member) throw notFound();
    await tx.shopMember.delete({ where: { shopId_userId: { shopId: member.shopId, userId: memberId } } });
    await audit(tx, { actorId: userId, action: memberId === userId ? 'team.leave' : 'team.remove', entity: 'user', entityId: memberId, before: { shop: member.shopId, role: member.role } });
    await enqueue(tx, [memberId === userId ? member.shop.ownerId : memberId], memberId === userId
      ? { key: 'notify.teamLeft', params: { name: (await tx.user.findUniqueOrThrow({ where: { id: memberId } })).firstName } }
      : { key: 'notify.teamRemoved', params: { shop: member.shop.name } });
  });
}
