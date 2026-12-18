import type { PrismaClient } from '@kb/db';
import { AppError, notFound } from './errors.ts';
import { audible } from './workspace.ts';
import { shopStaff } from './orders.ts';
import { enqueue } from './outbox.ts';

const MAX_A_DAY = 10;
const DAY = 86_400_000;

/** Buyurtmadan oldingi savol. Do'kon xaridorning raqamini ham, akkauntini ham ko'rmaydi. */
export async function askShop(db: PrismaClient, userId: string, offerId: string, input: string): Promise<void> {
  const text = input.trim().slice(0, 500);
  if (text.length < 2) throw new AppError('err.message');
  await db.$transaction(async (tx) => {
    const offer = await tx.offer.findFirst({ where: { id: offerId, status: 'ACTIVE', archivedAt: null, shop: { status: 'APPROVED' }, book: { status: 'ACTIVE' } }, include: { book: true, shop: true } });
    if (!offer) throw new AppError('err.offerGone');
    if (offer.shop.ownerId === userId) throw new AppError('err.ownShop');
    if ((await tx.question.count({ where: { userId, createdAt: { gt: new Date(Date.now() - DAY) } } })) >= MAX_A_DAY) throw new AppError('err.questionLimit', { count: MAX_A_DAY });
    const question = await tx.question.create({ data: { userId, offerId, text } });
    await enqueue(tx, await shopStaff(tx, offer.shopId), { key: 'notify.question', params: { title: offer.book.title, text }, buttons: [{ key: 'order.answer', data: `o:ans:${question.id}` }] });
  });
}

export async function getQuestion(db: PrismaClient, userId: string, id: string) {
  const question = await db.question.findFirst({ where: { id, offer: { shop: { members: { some: { userId } } } } }, include: { offer: { include: { book: true, shop: true } } } });
  if (!question) throw notFound();
  if (question.answer) throw new AppError('err.questionAnswered', {}, 409);
  return question;
}

export async function answerQuestion(db: PrismaClient, userId: string, id: string, input: string): Promise<void> {
  const answer = input.trim().slice(0, 1000);
  if (!answer) throw new AppError('err.message');
  const { offer } = await getQuestion(db, userId, id);
  await db.$transaction(async (tx) => {
    const { count } = await tx.question.updateMany({ where: { id, answer: null }, data: { answer, answeredAt: new Date() } });
    if (!count) throw new AppError('err.questionAnswered', {}, 409);
    const question = await tx.question.findUniqueOrThrow({ where: { id } });
    await enqueue(tx, [question.userId], {
      key: 'notify.questionAnswer', params: { shop: offer.shop.name, title: offer.book.title, question: question.text, text: answer }, buttons: [{ key: 'notify.openOffer', data: `b:of:${offer.id}` }],
    });
  });
}

/** Ertalab bitta umumiy xabar: kam qolgan kitoblar (har kuni) va 14 kun yangilanmagan qoldiq (haftada bir). */
export async function stockDigest(db: PrismaClient, now = new Date()): Promise<void> {
  const hour = (now.getUTCHours() + 5) % 24;
  if (hour < 9 || hour >= 12) return;
  for (const shop of await db.shop.findMany({ where: { status: 'APPROVED' }, select: { id: true } })) {
    const name = `stock-digest:${shop.id}`;
    const last = (await db.heartbeat.findUnique({ where: { name } }))?.at ?? new Date(0);
    if (now.getTime() - last.getTime() < 20 * 3_600_000) continue;
    const live = { shopId: shop.id, archivedAt: null, status: 'ACTIVE' as const };
    const [low, stale] = await Promise.all([
      // Faqat oxirgi xabardan keyin kamayganlari: har kuni bir xil ro'yxat bezor qilmaydi.
      db.offer.findMany({ where: { ...live, quantity: { lte: 1 }, movements: { some: { delta: { lt: 0 }, createdAt: { gt: new Date(Math.max(last.getTime(), now.getTime() - DAY)) } } } }, include: { book: { select: { title: true } } }, orderBy: { quantity: 'asc' }, take: 100 }),
      db.offer.count({ where: { ...live, quantity: { gt: 0 }, confirmedAt: { lt: new Date(now.getTime() - 14 * DAY) } } }),
    ]);
    const weekly = stale > 0 && Math.floor((now.getTime() + 5 * 3_600_000) / DAY) % 7 === 4;
    if (!low.length && !weekly) continue;
    await db.$transaction(async (tx) => {
      await tx.heartbeat.upsert({ where: { name }, create: { name, at: now }, update: { at: now } });
      const staff = await audible(tx, await shopStaff(tx, shop.id), 'stock');
      if (low.length) {
        await enqueue(tx, staff, {
          key: 'notify.lowStock', params: { count: low.length, list: low.slice(0, 20).map((o) => `• ${o.book.title}: ${o.quantity}`).join('\n') }, buttons: [{ key: 'notify.openStock', data: 's:bks:all:0' }],
        });
      }
      if (weekly) await enqueue(tx, staff, { key: 'notify.confirmStock', params: { count: stale }, buttons: [{ key: 'notify.openStock', data: 's:bks:stale:0' }] });
    });
  }
}
