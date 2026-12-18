import type { PrismaClient, Tx } from '@kb/db';
import { formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';

const DAY = 86_400_000;
/** Mayda tebranish uchun xabar ketmaydi: farq yig'ilib 3% ga yetganda yuboriladi. */
const MIN_DROP = 0.03;
/** Bitta kitob haqida 3 kunda ko'pi bilan bitta xabar. */
const QUIET = 3 * DAY;

/** Kitobning hozirgi eng arzon narxi. Sotuvda bo'lmasa, null. */
export async function lowestPrice(db: Tx, bookId: string): Promise<bigint | null> {
  const [row] = await db.$queryRaw<{ price: bigint | null }[]>`
    SELECT min(coalesce(o.sale_price, o.price)) AS price FROM offers o JOIN shops s ON s.id = o.shop_id
    WHERE o.book_id = ${bookId}::uuid AND o.status = 'ACTIVE' AND o.archived_at IS NULL AND o.quantity > 0 AND s.status = 'APPROVED'`;
  return row?.price ?? null;
}

interface Row {
  userId: string;
  bookId: string;
  title: string;
  was: bigint | null;
  price: bigint | null;
  seen: boolean;
  alerts: boolean;
  quiet: boolean;
}

/** Sevimli kitob arzonlashsa yoki qayta sotuvga chiqsa, odamga bitta umumiy xabar. Kechasi yuborilmaydi. */
export async function watchPrices(db: PrismaClient, now = new Date()): Promise<number> {
  const hour = (now.getUTCHours() + 5) % 24;
  if (hour < 9 || hour >= 21) return 0;
  const rows = await db.$queryRaw<Row[]>`
    WITH cur AS (
      SELECT o.book_id, min(coalesce(o.sale_price, o.price)) AS price FROM offers o JOIN shops s ON s.id = o.shop_id
      WHERE o.status = 'ACTIVE' AND o.archived_at IS NULL AND o.quantity > 0 AND s.status = 'APPROVED' AND o.book_id IN (SELECT book_id FROM favorites) GROUP BY o.book_id)
    SELECT f.user_id AS "userId", f.book_id AS "bookId", b.title, f.last_price AS was, cur.price, f.seen_at IS NOT NULL AS seen,
      (u.price_alerts AND u.bot_blocked_at IS NULL) AS alerts, coalesce(f.notified_at > ${new Date(now.getTime() - QUIET)}, false) AS quiet
    FROM favorites f JOIN users u ON u.id = f.user_id JOIN books b ON b.id = f.book_id JOIN categories c ON c.id = b.category_id LEFT JOIN cur ON cur.book_id = f.book_id
    WHERE b.status = 'ACTIVE' AND c.enabled AND (f.seen_at IS NULL OR cur.price IS DISTINCT FROM f.last_price)
    ORDER BY f.user_id, f.created_at LIMIT 20000`;
  let sent = 0;
  for (const [userId, mine] of Map.groupBy(rows, (r) => r.userId)) {
    const drops: Row[] = [];
    const back: Row[] = [];
    const silent: Row[] = [];
    for (const r of mine) {
      const better = r.seen && r.price !== null && (r.was === null || r.price < r.was);
      if (!better || !r.alerts) silent.push(r);
      else if (r.quiet) continue;
      else if (r.was === null) back.push(r);
      else if (Number(r.was - r.price!) / Number(r.was) >= MIN_DROP) drops.push(r);
    }
    await db.$transaction(async (tx) => {
      for (const r of [...silent, ...drops, ...back]) {
        await tx.favorite.updateMany({ where: { userId, bookId: r.bookId }, data: { lastPrice: r.price, seenAt: now, ...(silent.includes(r) ? {} : { notifiedAt: now }) } });
      }
      for (const [key, list] of [['notify.priceDrop', drops], ['notify.backInStock', back]] as const) {
        if (!list.length) continue;
        await enqueue(tx, [userId], {
          key, params: { list: list.slice(0, 10).map((r) => `• ${r.title}: ${r.was === null ? '' : `${formatSom(r.was)} → `}${formatSom(r.price!)}`).join('\n') },
          buttons: list.slice(0, 5).map((r) => ({ text: `📖 ${r.title}`.slice(0, 60), data: `b:bk:${r.bookId}` })),
        });
        sent += 1;
      }
    });
  }
  return sent;
}
