// Do'kon egasi va menejerining bosh sahifasi: bugungi holat, keyingi qadamlar, xaridorlar.
// Do'kon foydalanuvchining a'zoligidan topiladi: ilovadan kelgan ID ga ishonilmaydi.
import { Prisma, type Tx } from '@kb/db';
import { notFound } from './errors.ts';
import { startOfToday } from './format.ts';
import { getSettings, tradeIsOpen } from './settings.ts';
import { myShop } from './team.ts';

const DAY = 86_400_000;
const { sql } = Prisma;
const counted = sql`status NOT IN ('REJECTED', 'CANCELLED', 'NOT_TAKEN', 'REFUNDED')`;

export const STEP_KEYS = ['book', 'tenBooks', 'channel', 'payment'] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** Egasi yoki menejer. Sotuvchi (CLERK) uchun bu sahifa yo'q. */
async function managedShop(db: Tx, userId: string) {
  const mine = await myShop(db, userId);
  if (!mine || mine.role === 'CLERK' || mine.shop.status !== 'APPROVED') throw notFound();
  return mine;
}

export async function shopToday(db: Tx, userId: string, now = new Date()) {
  const { shop, role } = await managedShop(db, userId);
  const from = startOfToday(now);
  const trade = tradeIsOpen(await getSettings(db));
  const live = { shopId: shop.id, archivedAt: null };
  const [[sum], waiting, soldOut, lastOne, stale, offers, channel, payment] = await Promise.all([
    db.$queryRaw<{ orders: number; revenue: bigint }[]>`
      SELECT count(*)::int AS orders, coalesce(sum(total), 0)::bigint AS revenue FROM orders WHERE shop_id = ${shop.id}::uuid AND created_at >= ${from} AND ${counted}`,
    db.order.count({ where: { shopId: shop.id, status: 'NEW' } }),
    db.offer.count({ where: { ...live, quantity: 0 } }),
    db.offer.count({ where: { ...live, quantity: 1 } }),
    db.offer.count({ where: { ...live, quantity: { gt: 0 }, confirmedAt: { lt: new Date(now.getTime() - 14 * DAY) } } }),
    db.offer.count({ where: live }),
    db.shopChannel.count({ where: { shopId: shop.id } }),
    db.payAccount.count({ where: { shopId: shop.id, enabled: true } }),
  ]);
  const steps: { key: StepKey; done: boolean }[] = [
    { key: 'book', done: offers > 0 },
    { key: 'tenBooks', done: offers >= 10 },
    { key: 'channel', done: channel > 0 },
    ...(trade && role === 'OWNER' ? [{ key: 'payment' as const, done: payment > 0 }] : []),
  ];
  return {
    role, orders: sum!.orders, revenue: role === 'OWNER' ? Number(sum!.revenue) : null, waiting, soldOut, lastOne, stale, offers, steps,
  };
}

/** Do'kondan xarid qilganlar: eng ko'p xarid qilgan birinchi. Faqat egasi ko'radi. */
export async function shopCustomers(db: Tx, userId: string, page: number, size: number) {
  const { shop, role } = await managedShop(db, userId);
  if (role !== 'OWNER') throw notFound();
  const [rows, [count]] = await Promise.all([
    db.$queryRaw<{ userId: string; name: string; phone: string; orders: number; spent: bigint; last: Date }[]>`
      SELECT user_id AS "userId", (array_agg(name ORDER BY created_at DESC))[1] AS name, (array_agg(phone ORDER BY created_at DESC))[1] AS phone,
        count(*)::int AS orders, sum(total)::bigint AS spent, max(created_at) AS last
      FROM orders WHERE shop_id = ${shop.id}::uuid AND ${counted}
      GROUP BY user_id ORDER BY 5 DESC, 6 DESC LIMIT ${size} OFFSET ${page * size}`,
    db.$queryRaw<{ total: number }[]>`SELECT count(DISTINCT user_id)::int AS total FROM orders WHERE shop_id = ${shop.id}::uuid AND ${counted}`,
  ]);
  return { total: count!.total, items: rows.map((r) => ({ id: r.userId, name: r.name, phone: r.phone, orders: r.orders, spent: Number(r.spent), last: r.last.toISOString() })) };
}
