import { Prisma, type PrismaClient, type Tx } from '@kb/db';
import type { LangCode } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { cards } from './catalog.ts';
import { AppError } from './errors.ts';
import { shopWithRight } from './team.ts';
import { audible } from './workspace.ts';
import { startOfToday } from './format.ts';
import { formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';
import { getSettings, tradeIsOpen } from './settings.ts';
import type { Texts } from './texts.ts';
import { type Cell, xlsx } from './xlsx.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const { sql } = Prisma;
/** Bekor va rad etilgan buyurtma aylanmaga kirmaydi. */
const counted = sql`o.status NOT IN ('REJECTED', 'CANCELLED', 'NOT_TAKEN', 'REFUNDED')`;
/** Toshkent vaqti bo'yicha kun boshini sanaga aylantiradi. */
const dayOf = (from: Date) => new Date(from.getTime() + 5 * HOUR).toISOString().slice(0, 10);

/** Boshqaruv hisobotining davrlari. Kun chegarasi Toshkent vaqti bilan. */
export const STAT_PERIODS = ['today', 'yesterday', '7d', '30d', 'month', 'prevMonth', 'custom'] as const;
export type StatPeriod = (typeof STAT_PERIODS)[number];
export interface StatRange { from: Date; to: Date }

const TZ = 5 * HOUR;
/** "2026-12-01" Toshkent kunining boshi. */
const dayStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - TZ);
const monthStart = (now: Date, back = 0) => {
  const local = new Date(now.getTime() + TZ);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back, 1) - TZ);
};

export function statRange(period: StatPeriod, from?: string, to?: string, now = new Date()): StatRange {
  const today = startOfToday(now);
  const tomorrow = new Date(today.getTime() + DAY);
  switch (period) {
    case 'today': return { from: today, to: tomorrow };
    case 'yesterday': return { from: new Date(today.getTime() - DAY), to: today };
    case '7d': return { from: new Date(today.getTime() - 6 * DAY), to: tomorrow };
    case '30d': return { from: new Date(today.getTime() - 29 * DAY), to: tomorrow };
    case 'month': return { from: monthStart(now), to: tomorrow };
    case 'prevMonth': return { from: monthStart(now, 1), to: monthStart(now) };
    case 'custom': {
      if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new AppError('err.period');
      const range = { from: dayStart(from), to: new Date(dayStart(to).getTime() + DAY) };
      if (Number.isNaN(range.from.getTime()) || Number.isNaN(range.to.getTime()) || range.from >= range.to || range.to.getTime() - range.from.getTime() > 400 * DAY) throw new AppError('err.period');
      return range;
    }
  }
}

/** Oxirgi N kun: eski so'rovlar uchun. */
export const lastDays = (days: number, now = new Date()): StatRange => ({ from: new Date(startOfToday(now).getTime() - (days - 1) * DAY), to: new Date(startOfToday(now).getTime() + DAY) });

export async function platformStats(db: Tx, access: Access, range: StatRange) {
  requirePermission(access, 'analytics.view');
  const { from, to } = range;
  const inRange = sql`o.created_at >= ${from} AND o.created_at < ${to}`;
  const [[sum], [repeat], [funnel], [speed], regions, notFound, users, [money]] = await Promise.all([
    db.$queryRaw<{ orders: number; turnover: bigint; buyers: number; shops: number; completed: number; cancelled: number }[]>`
      SELECT (count(*) FILTER (WHERE ${counted}))::int AS orders, coalesce(sum(o.total) FILTER (WHERE ${counted}), 0)::bigint AS turnover,
        (count(DISTINCT o.user_id) FILTER (WHERE ${counted}))::int AS buyers, (count(DISTINCT o.shop_id) FILTER (WHERE ${counted}))::int AS shops,
        (count(*) FILTER (WHERE o.status = 'COMPLETED'))::int AS completed, (count(*) FILTER (WHERE NOT (${counted})))::int AS cancelled
      FROM orders o WHERE ${inRange}`,
    db.$queryRaw<{ again: number }[]>`
      SELECT count(*)::int AS again FROM (SELECT o.user_id FROM orders o WHERE ${counted} AND o.created_at < ${to} GROUP BY o.user_id HAVING count(DISTINCT o.group_id) > 1 AND max(o.created_at) >= ${from}) x`,
    db.$queryRaw<{ searches: number; views: number; carts: number; groups: number }[]>`
      SELECT (SELECT count(*)::int FROM search_logs WHERE created_at >= ${from} AND created_at < ${to}) AS searches, coalesce(sum(views), 0)::int AS views, coalesce(sum(carts), 0)::int AS carts,
        (SELECT count(*)::int FROM order_groups WHERE created_at >= ${from} AND created_at < ${to}) AS groups FROM book_stats WHERE day >= ${dayOf(from)}::date AND day < ${dayOf(to)}::date`,
    db.$queryRaw<{ minutes: number | null }[]>`
      SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.at - o.created_at) / 60))::float AS minutes
      FROM orders o JOIN LATERAL (SELECT min(h.created_at) AS at FROM order_status_history h WHERE h.order_id = o.id AND h.side = 'shop' AND h.status IN ('ACCEPTED', 'REJECTED')) a ON a.at IS NOT NULL WHERE ${inRange}`,
    db.$queryRaw<{ region: string; orders: number; turnover: bigint }[]>`
      SELECT coalesce(o.region, s.region) AS region, count(*)::int AS orders, sum(o.total)::bigint AS turnover FROM orders o JOIN shops s ON s.id = o.shop_id WHERE ${inRange} AND ${counted} GROUP BY 1 ORDER BY 3 DESC`,
    db.$queryRaw<{ query: string; count: number }[]>`
      SELECT (array_agg(query ORDER BY id DESC))[1] AS query, count(*)::int AS count FROM search_logs WHERE created_at >= ${from} AND created_at < ${to} AND found = 0 GROUP BY key ORDER BY 2 DESC, 1 LIMIT 30`,
    db.user.count({ where: { createdAt: { gte: from, lt: to } } }),
    // Komissiya: davrda yozilgan yozuvlar yig'indisi (qaytarish va qoplash manfiy). Qarz: muddati qaysi davrda bo'lishidan qat'i nazar, to'lanmagan hisoblar.
    db.$queryRaw<{ commission: bigint; unpaid: bigint; unpaidCount: number }[]>`
      SELECT (SELECT coalesce(sum(amount), 0) FROM commission_entries WHERE created_at >= ${from} AND created_at < ${to})::bigint AS commission,
        (SELECT coalesce(sum(amount), 0) FROM invoices WHERE status = 'ISSUED')::bigint AS unpaid, (SELECT count(*) FROM invoices WHERE status = 'ISSUED')::int AS "unpaidCount"`,
  ]);
  return {
    from: dayOf(from), to: dayOf(new Date(to.getTime() - DAY)),
    orders: sum!.orders, turnover: Number(sum!.turnover), average: sum!.orders ? Math.round(Number(sum!.turnover) / sum!.orders) : 0, buyers: sum!.buyers, shops: sum!.shops, users,
    completed: sum!.completed, cancelled: sum!.cancelled, commission: Number(money!.commission), unpaid: Number(money!.unpaid), unpaidCount: money!.unpaidCount,
    repeat: sum!.buyers ? Math.round((repeat!.again / sum!.buyers) * 100) : 0, answerMinutes: speed!.minutes === null ? null : Math.round(speed!.minutes),
    funnel: { searches: funnel!.searches, views: funnel!.views, carts: funnel!.carts, orders: funnel!.groups, completed: sum!.completed },
    regions: regions.map((r) => ({ ...r, turnover: Number(r.turnover) })), notFound,
  };
}

export const PERIODS = ['today', 'week', 'month'] as const;
export type Period = (typeof PERIODS)[number];
const LENGTH: Record<Period, number> = { today: 1, week: 7, month: 30 };

/** Tushum: do'kon kitob uchun olgan pul, yetkazish haqisiz va o'zi bergan chegirmasiz. */
export async function shopReport(db: Tx, userId: string, period: Period, now = new Date()) {
  const shop = await shopWithRight(db, userId, 'managerReports');
  const from = new Date(startOfToday(now).getTime() - (LENGTH[period] - 1) * DAY);
  const mine = sql`o.shop_id = ${shop.id}::uuid AND o.created_at >= ${from} AND ${counted}`;
  const [[sum], [quick], top, idle, wanted] = await Promise.all([
    db.$queryRaw<{ orders: number; revenue: bigint }[]>`SELECT count(*)::int AS orders, coalesce(sum(o.items_total - o.shop_discount), 0)::bigint AS revenue FROM orders o WHERE ${mine}`,
    db.$queryRaw<{ count: number; amount: bigint; stockCount: number; stockValue: bigint }[]>`
      SELECT coalesce(-sum(m.delta), 0)::int AS count, coalesce(sum(m.amount), 0)::bigint AS amount,
        (SELECT coalesce(sum(f.quantity), 0)::int FROM offers f WHERE f.shop_id = ${shop.id}::uuid AND f.archived_at IS NULL) AS "stockCount",
        (SELECT coalesce(sum(f.quantity * coalesce(f.sale_price, f.price)), 0)::bigint FROM offers f WHERE f.shop_id = ${shop.id}::uuid AND f.archived_at IS NULL) AS "stockValue"
      FROM stock_movements m JOIN offers o ON o.id = m.offer_id WHERE o.shop_id = ${shop.id}::uuid AND m.reason = 'QUICK_SALE' AND m.created_at >= ${from}`,
    db.$queryRaw<{ title: string; count: number; sum: bigint }[]>`
      SELECT max(i.title) AS title, sum(i.quantity)::int AS count, sum(i.price * i.quantity)::bigint AS sum FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${mine} GROUP BY i.book_id ORDER BY 2 DESC, 3 DESC LIMIT 20`,
    db.$queryRaw<{ id: string; views: number }[]>`
      SELECT s.book_id AS id, sum(s.views)::int AS views FROM book_stats s WHERE s.day >= ${dayOf(from)}::date
        AND EXISTS (SELECT 1 FROM offers f WHERE f.shop_id = ${shop.id}::uuid AND f.book_id = s.book_id AND f.status = 'ACTIVE' AND f.archived_at IS NULL AND f.quantity > 0)
        AND NOT EXISTS (SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.book_id = s.book_id AND ${mine})
      GROUP BY 1 HAVING sum(s.views) >= 3 ORDER BY 2 DESC LIMIT 20`,
    db.$queryRaw<{ query: string; count: number }[]>`
      SELECT x.query, x.count FROM (SELECT key, (array_agg(query ORDER BY id DESC))[1] AS query, count(*)::int AS count FROM search_logs WHERE created_at >= ${from} AND length(key) >= 3 GROUP BY key ORDER BY 3 DESC LIMIT 200) x
      WHERE NOT EXISTS (SELECT 1 FROM offers f JOIN books b ON b.id = f.book_id WHERE f.shop_id = ${shop.id}::uuid AND f.archived_at IS NULL AND strpos(b.search_text, x.key) > 0) ORDER BY 2 DESC, 1 LIMIT 20`,
  ]);
  const titles = new Map((await cards(db, idle.map((i) => i.id))).map((b) => [b.id, b.title]));
  const revenue = Number(sum!.revenue);
  return {
    name: shop.name, from, orders: sum!.orders, revenue, average: sum!.orders ? Math.round(revenue / sum!.orders) : 0, quickSales: quick!.count, quickRevenue: Number(quick!.amount), stockCount: quick!.stockCount, stockValue: Number(quick!.stockValue), total: revenue + Number(quick!.amount),
    top: top.map((r) => ({ ...r, sum: Number(r.sum) })), idle: idle.map((i) => ({ title: titles.get(i.id) ?? '—', count: i.views })), wanted,
  };
}

export async function shopReportExcel(db: Tx, userId: string, texts: Texts, lang: LangCode, period: Period): Promise<Buffer> {
  const r = await shopReport(db, userId, period);
  const shop = await shopWithRight(db, userId, 'managerReports');
  const t = (key: Parameters<Texts['t']>[1]) => texts.t(lang, key);
  const orders = await db.order.findMany({ where: { shopId: shop.id, createdAt: { gte: r.from } }, orderBy: { createdAt: 'asc' }, take: 20_000 });
  const date = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', dateStyle: 'short', timeStyle: 'short' });
  return xlsx([
    {
      name: t('report.orders'), widths: [12, 18, 22, 16, 16, 16, 16],
      rows: [
        [t('money.order'), t('money.date'), t('field.status'), t('cart.itemsTotal'), t('cart.discount'), t('cart.fee'), t('order.total')],
        ...orders.map((o): Cell[] => [o.code, date.format(o.createdAt).replace(',', ''), t(`ostatus.${o.status}`), { som: o.itemsTotal }, { som: o.shopDiscount }, { som: o.deliveryFee }, { som: o.total }]),
      ],
    },
    { name: t('report.books'), widths: [50, 12, 18], rows: [[t('app.title'), t('app.count'), t('report.revenue')], ...r.top.map((b): Cell[] => [b.title, { number: b.count }, { som: BigInt(b.sum) }])] },
    { name: t('report.wantedShort'), widths: [50, 12], rows: [[t('app.title'), t('report.times')], ...r.wanted.map((b): Cell[] => [b.query, { number: b.count }])] },
  ]);
}

/** Kunlik hisobot bir marta ketadi. Worker shu vaqtda o'chiq bo'lsa, 3 soat ichida yetkaziladi. */
async function claimDaily(db: Tx, name: string, hour: number, now: Date): Promise<boolean> {
  const slot = new Date(startOfToday(now).getTime() + hour * HOUR);
  if (now < slot || now.getTime() > slot.getTime() + 3 * HOUR) return false;
  await db.heartbeat.createMany({ data: { name, at: new Date(0) }, skipDuplicates: true });
  return (await db.heartbeat.updateMany({ where: { name, at: { lt: slot } }, data: { at: now } })).count > 0;
}

/** 09:00 superadminga kechagi kun, 21:00 do'kon egasiga bugungi yakun. */
export async function dailyReports(db: PrismaClient, now = new Date()): Promise<void> {
  const today = startOfToday(now);
  const yesterday = new Date(today.getTime() - DAY);
  await db.$transaction(async (tx) => {
    if (!(await claimDaily(tx, 'daily-admin', 9, now))) return;
    const between = { gte: yesterday, lt: today };
    const [orders, users, pending, disputes, waiting] = await Promise.all([
      tx.order.aggregate({ where: { createdAt: between, status: { notIn: ['REJECTED', 'CANCELLED', 'NOT_TAKEN', 'REFUNDED'] } }, _count: true, _sum: { total: true } }), tx.user.count({ where: { createdAt: between } }),
      tx.shop.count({ where: { status: 'PENDING' } }), tx.dispute.count({ where: { status: { not: 'RESOLVED' } } }), tx.order.count({ where: { status: 'NEW' } }),
    ]);
    const bosses = await tx.userRole.findMany({ where: { role: 'SUPERADMIN' }, select: { userId: true } });
    await enqueue(tx, bosses.map((b) => b.userId), {
      key: 'notify.dailyAdmin', params: { date: { date: yesterday.toISOString() }, orders: orders._count, turnover: formatSom(orders._sum.total ?? 0n), users, pending, disputes, waiting },
    });
  });
  if (!tradeIsOpen(await getSettings(db))) return;
  await db.$transaction(async (tx) => {
    if (!(await claimDaily(tx, 'daily-shops', 21, now))) return;
    const rows = await tx.$queryRaw<{ id: string; orders: number; revenue: bigint; reviews: number; ship: number }[]>`
      SELECT s.id, (count(o.id) FILTER (WHERE o.created_at >= ${today} AND ${counted}))::int AS orders, coalesce(sum(o.items_total - o.shop_discount) FILTER (WHERE o.created_at >= ${today} AND ${counted}), 0)::bigint AS revenue,
        (SELECT count(*)::int FROM reviews r WHERE r.shop_id = s.id AND r.created_at >= ${today} AND r.hidden IS NULL) AS reviews, (count(o.id) FILTER (WHERE o.status = 'ASSEMBLING'))::int AS ship
      FROM shops s LEFT JOIN orders o ON o.shop_id = s.id WHERE s.status = 'APPROVED' GROUP BY s.id`;
    const owners = await tx.shopMember.findMany({ where: { role: 'OWNER', shopId: { in: rows.map((r) => r.id) } } });
    for (const r of rows) {
      // Hech narsa bo'lmagan kunda xabar yo'q: har kuni kelgan nolni odam o'qimay qo'yadi.
      if (!r.orders && !r.reviews && !r.ship) continue;
      await enqueue(tx, await audible(tx, owners.filter((o) => o.shopId === r.id).map((o) => o.userId), 'daily'), { key: 'notify.dailyShop', params: { orders: r.orders, revenue: formatSom(r.revenue), reviews: r.reviews, ship: r.ship }, buttons: [{ key: 'report.open', data: 's:rep:today' }] });
    }
  }, { timeout: 30_000 });
}
