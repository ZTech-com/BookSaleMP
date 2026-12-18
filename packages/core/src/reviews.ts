import type { PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { asBuyer, lockOrder, shopStaff } from './orders.ts';
import { enqueue } from './outbox.ts';

const BOUGHT = new Set(['DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUNDED']);

/** Faqat kitobni olgan xaridor, har kitobga bir marta. */
export async function addReview(db: PrismaClient, userId: string, orderId: string, bookId: string, rating: number, input: string): Promise<void> {
  const text = input.trim().slice(0, 1000) || null;
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId, asBuyer(userId));
    const item = order.items.find((i) => i.bookId === bookId);
    if (!item || !BOUGHT.has(order.status)) throw new AppError('err.reviewNotBought');
    if (order.reviews.some((r) => r.bookId === bookId)) throw new AppError('err.reviewExists', {}, 409);
    await tx.review.create({ data: { orderId, bookId, shopId: order.shopId, userId, rating, text } });
    await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.review', params: { title: item.title, rating, text: text ?? '' }, buttons: [{ key: 'notify.openOrder', data: `o:s:${orderId}` }] });
  });
}

export async function replyReview(db: PrismaClient, userId: string, reviewId: string, input: string): Promise<void> {
  const reply = input.trim().slice(0, 1000);
  if (reply.length < 2) throw new AppError('err.message');
  const where = { id: reviewId, shop: { members: { some: { userId } } } };
  if (!(await db.review.count({ where }))) throw notFound();
  const { count } = await db.review.updateMany({ where: { ...where, reply: null }, data: { reply, repliedAt: new Date() } });
  if (!count) throw new AppError('err.reviewReplied', {}, 409);
}

/** Matn o'zgarmaydi, faqat sababi bilan yashiriladi. */
export async function hideReview(db: PrismaClient, access: Access, reviewId: string, reason: string): Promise<void> {
  requirePermission(access, 'books.review');
  const hidden = reason.trim().slice(0, 300);
  if (hidden.length < 5) throw new AppError('err.reason');
  await db.$transaction(async (tx) => {
    const { count } = await tx.review.updateMany({ where: { id: reviewId, hidden: null }, data: { hidden } });
    if (!count) throw notFound();
    await audit(tx, { actorId: access.user.id, action: 'review.hide', entity: 'review', entityId: reviewId, reason: hidden });
  });
}

export async function bookReviews(db: Tx, bookId: string, page: number, size: number) {
  const where = { bookId, hidden: null };
  const [items, stats] = await Promise.all([
    db.review.findMany({ where, include: { user: { select: { firstName: true } }, shop: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }),
    db.review.aggregate({ where, _avg: { rating: true }, _count: true }),
  ]);
  return { items, total: stats._count, rating: stats._avg.rating };
}

/** Do'kon bahosi: sharhlar o'rtachasi, vaqtida javob bermagan har buyurtma 1 ball sharhdek hisoblanadi. */
export async function shopRatings(db: Tx, shopIds: string[]): Promise<Map<string, { rating: number; count: number }>> {
  if (!shopIds.length) return new Map();
  const rows = await db.$queryRaw<{ id: string; rating: number; count: number }[]>`
    SELECT shop_id::text AS id, avg(rating)::float8 AS rating, sum(real)::int AS count FROM (
      SELECT shop_id, rating, 1 AS real FROM reviews WHERE shop_id = ANY(${shopIds}::uuid[]) AND hidden IS NULL
      UNION ALL SELECT shop_id, 1, 0 FROM orders WHERE shop_id = ANY(${shopIds}::uuid[]) AND late AND created_at > now() - interval '180 days'
    ) x GROUP BY shop_id HAVING sum(real) > 0`;
  return new Map(rows.map((r) => [r.id, { rating: r.rating, count: r.count }]));
}
