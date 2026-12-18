import { randomInt } from 'node:crypto';
import type { PrismaClient, Tx } from '@kb/db';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';
import { ACTIVE_STATUSES } from './orders.ts';

/** Odam o'zi haqidagi hamma yozuvni bitta JSON faylda oladi. */
export async function exportPersonal(db: Tx, userId: string): Promise<Buffer> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      addresses: true, favorites: { include: { book: { select: { title: true } } } }, reviews: true, requests: true, questions: true, complaints: true, consents: true, bonus: true, schoolLists: true, bulkQuotes: true, invitedBy: { select: { createdAt: true } }, postVisits: { select: { createdAt: true, cartAt: true } },
      orders: { include: { items: true, history: { select: { status: true, createdAt: true, reason: true } }, messages: { where: { side: 'buyer' } }, dispute: true, payments: { select: { provider: true, amount: true, state: true, paidAt: true } } } },
    },
  });
  return Buffer.from(JSON.stringify(user, (_key, value: unknown) => (typeof value === 'bigint' ? Number(value) : value), 2));
}

/** Buxgalteriya uchun kerakli buyurtma yozuvi egasizlantirilib qoladi, qolgani o'chadi. */
export async function deletePersonal(db: PrismaClient, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    if (await tx.order.count({ where: { userId, status: { in: [...ACTIVE_STATUSES] } } })) throw new AppError('err.deleteOrders');
    if (await tx.refund.count({ where: { order: { userId }, status: 'REQUIRED' } })) throw new AppError('err.deleteRefund');
    if ((await tx.shopMember.count({ where: { userId } })) || (await tx.shop.count({ where: { ownerId: userId } }))) throw new AppError('err.deleteShop');
    if (await tx.userRole.count({ where: { userId } })) throw new AppError('err.deleteStaff');
    await tx.order.updateMany({
      where: { userId }, data: { name: '—', phone: '—', region: null, district: null, address: null, latitude: null, longitude: null, note: null, giftText: null },
    });
    await tx.orderMessage.updateMany({ where: { order: { userId }, side: 'buyer' }, data: { text: '—', senderId: null } });
    const mine = { where: { userId } };
    await tx.cartItem.deleteMany(mine);
    await tx.address.deleteMany(mine);
    await tx.favorite.deleteMany(mine);
    await tx.session.deleteMany(mine);
    await tx.formDraft.deleteMany(mine);
    await tx.bookRequest.deleteMany(mine);
    await tx.question.deleteMany(mine);
    await tx.outboxMessage.deleteMany(mine);
    await tx.complaint.deleteMany(mine);
    await tx.schoolList.deleteMany(mine);
    await tx.bulkQuote.deleteMany(mine);
    await tx.postVisit.deleteMany(mine);
    await tx.broadcastRecipient.deleteMany(mine);
    await tx.referral.deleteMany({ where: { OR: [{ userId }, { inviterId: userId }] } });
    await tx.user.update({
      where: { id: userId },
      data: { telegramId: -BigInt(randomInt(1, 2 ** 47)), firstName: '—', lastName: null, username: null, language: null, lastSection: null, menuMessageId: null, trafficSource: null },
    });
    await audit(tx, { actorId: null, action: 'user.delete', entity: 'user', entityId: userId });
  });
}
