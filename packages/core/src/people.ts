import type { Prisma, PrismaClient, Tx, User } from '@kb/db';
import { type Access, requirePermission, staffWith } from './access.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { enqueue } from './outbox.ts';
import { exportPersonal } from './personal.ts';

/** Muddatsiz blok shu sanagacha yoziladi. */
export const FOREVER = new Date('9999-12-31T00:00:00Z');
export const BLOCK_DAYS = [1, 7, 30, 0] as const;

export const isBlocked = (user: Pick<User, 'blockedUntil'>, now = new Date()) => Boolean(user.blockedUntil && user.blockedUntil > now);
export const isForever = (until: Date) => until.getUTCFullYear() >= 9999;

/** Ism, username, Telegram ID yoki buyurtmadagi telefon bo'yicha qidiruv. */
export async function searchUsers(db: Tx, access: Access, q: string, page: number, size: number) {
  requirePermission(access, 'users.manage');
  const text = q.trim().slice(0, 64);
  const digits = text.replace(/\D/g, '');
  const or: Prisma.UserWhereInput[] = [];
  if (text) {
    or.push({ firstName: { contains: text, mode: 'insensitive' } }, { lastName: { contains: text, mode: 'insensitive' } }, { username: { contains: text.replace(/^@/, ''), mode: 'insensitive' } });
    if (/^\d{5,15}$/.test(text)) or.push({ telegramId: BigInt(text) });
    if (digits.length >= 7) or.push({ orders: { some: { phone: { contains: digits.slice(-9) } } } }, { addresses: { some: { phone: { contains: digits.slice(-9) } } } });
  }
  const where: Prisma.UserWhereInput = or.length ? { OR: or } : {};
  const [items, total] = await Promise.all([
    db.user.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }),
    db.user.count({ where }),
  ]);
  return { items, total };
}

export async function userDetails(db: Tx, access: Access, id: string) {
  requirePermission(access, 'users.manage');
  const user = await db.user.findUnique({ where: { id }, include: { roles: true, memberships: { include: { shop: { select: { id: true, name: true } } } } } });
  if (!user) throw notFound();
  const [orders, cancelled, signals] = await Promise.all([
    db.order.count({ where: { userId: id } }),
    db.order.count({ where: { userId: id, status: 'CANCELLED' } }),
    db.fraudSignal.count({ where: { userId: id } }),
  ]);
  return { user, orders, cancelled, signals };
}

/** Xodim va platforma egasi bloklanmaydi: ular huquqi orqali boshqariladi. */
export async function blockUser(db: PrismaClient, access: Access, id: string, days: number, reason: string): Promise<void> {
  requirePermission(access, 'users.manage');
  const text = reason.replace(/\s+/g, ' ').trim();
  if (text.length < 5 || text.length > 300) throw new AppError('err.reason');
  if (!(BLOCK_DAYS as readonly number[]).includes(days)) throw new AppError('err.blockDays');
  await db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id }, include: { roles: true } });
    if (!user) throw notFound();
    if (user.roles.length || id === access.user.id) throw new AppError('err.blockStaff');
    const until = days ? new Date(Date.now() + days * 86_400_000) : FOREVER;
    await tx.user.update({ where: { id }, data: { blockedUntil: until, blockReason: text } });
    // Ilovadagi ochiq sessiyalar darhol yopiladi.
    await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, { actorId: access.user.id, action: 'user.block', entity: 'user', entityId: id, before: { blockedUntil: user.blockedUntil?.toISOString() ?? null }, after: { until: until.toISOString(), reason: text } });
  });
}

export async function unblockUser(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'users.manage');
  await db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id } });
    if (!user) throw notFound();
    if (!user.blockedUntil) return;
    await tx.user.update({ where: { id }, data: { blockedUntil: null, blockReason: null } });
    await audit(tx, { actorId: access.user.id, action: 'user.unblock', entity: 'user', entityId: id, before: { until: user.blockedUntil.toISOString(), reason: user.blockReason } });
    await enqueue(tx, [id], { key: 'notify.unblocked', params: {} });
  });
}

/** Rasmiy so'rov bo'yicha odam ma'lumotining nusxasi. Har chaqiruv auditga yoziladi. */
export async function adminExport(db: PrismaClient, access: Access, id: string, note: string): Promise<Buffer> {
  requirePermission(access, 'users.manage');
  const text = note.replace(/\s+/g, ' ').trim();
  if (text.length < 5 || text.length > 300) throw new AppError('err.reason');
  if (!(await db.user.count({ where: { id } }))) throw notFound();
  const file = await exportPersonal(db, id);
  await audit(db, { actorId: access.user.id, action: 'user.export', entity: 'user', entityId: id, after: { note: text } });
  return file;
}

// ---------- Firibgarlik signallari ----------

export type SignalKind = 'selfOrder' | 'selfReview' | 'manyCancels' | 'sharedPhone' | 'manyRejects';
const DAY = 86_400_000;

async function signal(tx: Tx, key: string, kind: SignalKind, data: { userId?: string | null; shopId?: string | null; details: Prisma.InputJsonValue }): Promise<boolean> {
  const { count } = await tx.fraudSignal.createMany({ data: [{ key, kind, userId: data.userId ?? null, shopId: data.shopId ?? null, details: data.details }], skipDuplicates: true });
  return count > 0;
}

/**
 * Shubhali holatlarni topadi va xodimga xabar beradi. Hech kim avtomatik bloklanmaydi.
 * Worker soatiga bir marta chaqiradi. Bir holat bir marta yoziladi.
 */
export async function scanFraud(db: PrismaClient, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 7 * DAY);
  const week = Math.floor(now.getTime() / (7 * DAY));
  let found = 0;
  // Do'kon xodimi o'z do'konidan buyurtma qiladi: reyting va savdo soni sun'iy oshadi.
  const selfOrders = await db.$queryRaw<{ order_id: string; user_id: string; shop_id: string; code: string }[]>`
    SELECT o.id AS order_id, o.user_id, o.shop_id, o.code FROM orders o
    JOIN shop_members m ON m.shop_id = o.shop_id AND m.user_id = o.user_id
    WHERE o.created_at > ${since}`;
  for (const r of selfOrders) if (await signal(db, `selfOrder:${r.order_id}`, 'selfOrder', { userId: r.user_id, shopId: r.shop_id, details: { code: r.code } })) found += 1;
  const selfReviews = await db.$queryRaw<{ review_id: string; user_id: string; shop_id: string }[]>`
    SELECT r.id AS review_id, r.user_id, r.shop_id FROM reviews r
    JOIN shop_members m ON m.shop_id = r.shop_id AND m.user_id = r.user_id
    WHERE r.created_at > ${since}`;
  for (const r of selfReviews) if (await signal(db, `selfReview:${r.review_id}`, 'selfReview', { userId: r.user_id, shopId: r.shop_id, details: {} })) found += 1;
  // Bir haftada ko'p bekor qilgan xaridor.
  const cancels = await db.$queryRaw<{ user_id: string; n: number }[]>`
    SELECT h.actor_id AS user_id, COUNT(*)::int AS n FROM order_status_history h
    WHERE h.status = 'CANCELLED' AND h.side = 'buyer' AND h.created_at > ${since} AND h.actor_id IS NOT NULL
    GROUP BY h.actor_id HAVING COUNT(*) >= 4`;
  for (const r of cancels) if (await signal(db, `manyCancels:${r.user_id}:${week}`, 'manyCancels', { userId: r.user_id, details: { count: r.n } })) found += 1;
  // Bitta telefon bilan bir necha hisob: bonus va promokodni qayta-qayta olish belgisi.
  const phones = await db.$queryRaw<{ phone: string; users: string[] }[]>`
    SELECT right(regexp_replace(phone, '\\D', '', 'g'), 9) AS phone, array_agg(DISTINCT user_id::text) AS users FROM orders
    WHERE created_at > ${since} AND phone <> '—'
    GROUP BY 1 HAVING COUNT(DISTINCT user_id) >= 3`;
  for (const r of phones) if (await signal(db, `sharedPhone:${r.phone}:${week}`, 'sharedPhone', { userId: r.users[0] ?? null, details: { phone: `…${r.phone.slice(-4)}`, users: r.users.length } })) found += 1;
  // Do'kon qabul qilingan buyurtmalarning ko'pini rad etadi.
  const rejects = await db.$queryRaw<{ shop_id: string; n: number; total: number }[]>`
    SELECT shop_id, COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS n, COUNT(*)::int AS total FROM orders
    WHERE created_at > ${since} GROUP BY shop_id HAVING COUNT(*) >= 10 AND COUNT(*) FILTER (WHERE status = 'REJECTED') * 2 >= COUNT(*)`;
  for (const r of rejects) if (await signal(db, `manyRejects:${r.shop_id}:${week}`, 'manyRejects', { shopId: r.shop_id, details: { count: r.n, total: r.total } })) found += 1;
  if (found) await enqueue(db, await staffWith(db, 'users.manage'), { key: 'notify.fraud', params: { count: found } });
  return found;
}

export async function listSignals(db: Tx, access: Access, all: boolean, page: number, size: number) {
  requirePermission(access, 'users.manage');
  const where: Prisma.FraudSignalWhereInput = all ? {} : { seenAt: null };
  const [items, total] = await Promise.all([
    db.fraudSignal.findMany({ where, include: { user: { select: { id: true, firstName: true, username: true } }, shop: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }),
    db.fraudSignal.count({ where }),
  ]);
  return { items, total };
}

export async function markSignal(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'users.manage');
  const { count } = await db.fraudSignal.updateMany({ where: { id, seenAt: null }, data: { seenAt: new Date() } });
  if (count) await audit(db, { actorId: access.user.id, action: 'signal.seen', entity: 'signal', entityId: id });
}

/** Superadmin uchun do'kon ko'rsatkichlari, oxirgi 30 kun. */
export async function shopMetrics(db: Tx, access: Access, shopId: string, now = new Date()) {
  requirePermission(access, 'shops.view');
  const since = new Date(now.getTime() - 30 * DAY);
  const [[orders], [speed], rating, offers, inStock, team, branches, signals] = await Promise.all([
    db.$queryRaw<{ total: number; completed: number; rejected: number; late: number; turnover: bigint }[]>`
      SELECT count(*)::int AS total, (count(*) FILTER (WHERE status = 'COMPLETED'))::int AS completed, (count(*) FILTER (WHERE status = 'REJECTED'))::int AS rejected,
        (count(*) FILTER (WHERE late))::int AS late, coalesce(sum(total) FILTER (WHERE status = 'COMPLETED'), 0)::bigint AS turnover
      FROM orders WHERE shop_id = ${shopId}::uuid AND created_at >= ${since}`,
    db.$queryRaw<{ minutes: number | null }[]>`
      SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.at - o.created_at) / 60))::float AS minutes
      FROM orders o JOIN LATERAL (SELECT min(h.created_at) AS at FROM order_status_history h WHERE h.order_id = o.id AND h.side = 'shop') a ON a.at IS NOT NULL
      WHERE o.shop_id = ${shopId}::uuid AND o.created_at >= ${since}`,
    db.review.aggregate({ where: { shopId, hidden: null }, _avg: { rating: true }, _count: true }),
    db.offer.count({ where: { shopId, archivedAt: null } }),
    db.offer.count({ where: { shopId, archivedAt: null, quantity: { gt: 0 } } }),
    db.shopMember.count({ where: { shopId } }),
    db.branch.count({ where: { shopId, archivedAt: null } }),
    db.fraudSignal.count({ where: { shopId } }),
  ]);
  return {
    orders: orders!.total, completed: orders!.completed, rejected: orders!.rejected, late: orders!.late, turnover: Number(orders!.turnover),
    answerMinutes: speed!.minutes === null ? null : Math.round(speed!.minutes), rating: rating._avg.rating === null ? null : Math.round(rating._avg.rating * 10) / 10,
    reviews: rating._count, offers, inStock, team, branches, signals,
  };
}
