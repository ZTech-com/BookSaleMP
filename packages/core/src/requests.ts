import type { OfferCondition, Prisma, PrismaClient, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { REGIONS } from './application.ts';
import { requireTrade, unitPrice } from './cart.ts';
import { AppError, notFound } from './errors.ts';
import { checkPrice, formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';

export const MAX_REQUESTS = 5;
const DAY = 86_400_000;
const WIDE_AFTER = 2 * 3_600_000;
const open = () => ({ closedAt: null, expiresAt: { gt: new Date() } });

async function notifyShops(tx: Tx, request: { id: string; userId: string; title: string; maxPrice: bigint | null; region: string }, where: Prisma.ShopWhereInput) {
  const members = await tx.shopMember.findMany({ where: { userId: { not: request.userId }, shop: { status: 'APPROVED', answers: { none: { requestId: request.id } }, ...where } }, select: { userId: true } });
  await enqueue(tx, [...new Set(members.map((m) => m.userId))], {
    key: request.maxPrice ? 'notify.requestPrice' : 'notify.request',
    params: { title: request.title, region: { t: `region.${request.region}` as TextKey }, price: request.maxPrice ? formatSom(request.maxPrice) : '' },
    buttons: [{ key: 'request.have', data: `o:rq:${request.id}` }],
  });
}

export async function createRequest(
  db: PrismaClient, userId: string, input: { title: string; region: string; condition?: OfferCondition | null | undefined; maxPrice?: number | null | undefined },
): Promise<string> {
  const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (title.length < 2) throw new AppError('err.requestTitle');
  if (!(REGIONS as readonly string[]).includes(input.region)) throw new AppError('err.address2');
  if (input.maxPrice) checkPrice(input.maxPrice);
  return db.$transaction(async (tx) => {
    await requireTrade(tx);
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    if ((await tx.bookRequest.count({ where: { userId, ...open() } })) >= MAX_REQUESTS) throw new AppError('err.requestLimit', { count: MAX_REQUESTS });
    const request = await tx.bookRequest.create({
      data: { userId, title, region: input.region, condition: input.condition ?? null, maxPrice: input.maxPrice ? BigInt(input.maxPrice) : null, expiresAt: new Date(Date.now() + 3 * DAY) },
    });
    await notifyShops(tx, request, { region: request.region, requestMode: { in: ['all', 'region'] } });
    return request.id;
  });
}

const answers = {
  answers: {
    where: { offer: { archivedAt: null, status: 'ACTIVE', quantity: { gt: 0 }, shop: { status: 'APPROVED' } } },
    include: { offer: { include: { book: true, images: { orderBy: { position: 'asc' } } } }, shop: true }, orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.BookRequestInclude;

export const myRequests = (db: Tx, userId: string) => db.bookRequest.findMany({ where: { userId, createdAt: { gt: new Date(Date.now() - 30 * DAY) } }, include: answers, orderBy: { createdAt: 'desc' }, take: 50 });
export type MyRequest = Awaited<ReturnType<typeof myRequests>>[number];
export const isOpen = (r: { closedAt: Date | null; expiresAt: Date }) => !r.closedAt && r.expiresAt > new Date();

export async function closeRequest(db: Tx, userId: string, id: string): Promise<void> {
  const { count } = await db.bookRequest.updateMany({ where: { id, userId, closedAt: null }, data: { closedAt: new Date() } });
  if (!count) throw notFound();
}

export const REQUEST_MODES = ['all', 'region', 'off'] as const;
export type RequestMode = (typeof REQUEST_MODES)[number];

/** "Topib bering" xabarlarini do'kon o'zi sozlaydi. Ro'yxat ilovada baribir ko'rinadi. */
export async function setRequestMode(db: PrismaClient, userId: string, mode: RequestMode): Promise<void> {
  if (!(REQUEST_MODES as readonly string[]).includes(mode)) throw notFound();
  const shop = await memberShop(db, userId);
  await db.shop.update({ where: { id: shop.id }, data: { requestMode: mode } });
}

const memberShop = async (db: Tx, userId: string) => {
  const member = await db.shopMember.findFirst({ where: { userId, role: { in: ['OWNER', 'MANAGER'] }, shop: { status: 'APPROVED' } }, include: { shop: true } });
  if (!member) throw notFound();
  return member.shop;
};
const visibleTo = (shop: { id: string; region: string; ownerId: string | null }): Prisma.BookRequestWhereInput =>
  ({ ...open(), ...(shop.ownerId ? { userId: { not: shop.ownerId } } : {}), OR: [{ region: shop.region }, { wideAt: { not: null } }], answers: { none: { shopId: shop.id } } });

export async function shopRequests(db: Tx, userId: string, page: number, size: number) {
  const where = visibleTo(await memberShop(db, userId));
  const [items, total] = await Promise.all([db.bookRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page * size, take: size }), db.bookRequest.count({ where })]);
  return { items, total };
}
export async function shopRequest(db: Tx, userId: string, id: string) {
  const shop = await memberShop(db, userId);
  const request = await db.bookRequest.findFirst({ where: { ...visibleTo(shop), id } });
  if (!request) throw new AppError('err.requestClosed', {}, 409);
  return { request, shop };
}

/** Do'kon o'z ro'yxatidagi kitobni taklif qiladi: narx va qoldiq haqiqiy bo'ladi, xaridor odatdagi savatga o'tadi. */
export async function answerRequest(db: PrismaClient, userId: string, requestId: string, offerId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM book_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
    const { request, shop } = await shopRequest(tx, userId, requestId);
    if (shop.plan !== 'PRO') throw new AppError('err.shopBasic');
    const offer = await tx.offer.findFirst({ where: { id: offerId, shopId: shop.id, archivedAt: null }, include: { book: true } });
    if (!offer) throw notFound();
    if (offer.status !== 'ACTIVE' || !offer.quantity || offer.book.status !== 'ACTIVE') throw new AppError('err.requestOffer');
    if (request.condition && offer.condition !== request.condition) throw new AppError('err.requestCondition');
    if (request.maxPrice && unitPrice(offer) > Number(request.maxPrice)) throw new AppError('err.requestPrice', { price: formatSom(request.maxPrice) });
    await tx.requestAnswer.create({ data: { requestId, shopId: shop.id, offerId } });
    await enqueue(tx, [request.userId], {
      key: 'notify.requestAnswer', params: { title: request.title, shop: shop.name, price: formatSom(unitPrice(offer)) }, buttons: [{ key: 'notify.openOffer', data: `b:of:${offerId}` }],
    });
  });
}

/** 2 soatda javob bo'lmagan so'rov butun respublikaga boradi. */
export async function requestTimers(db: PrismaClient, now = new Date()): Promise<void> {
  for (const { id } of await db.bookRequest.findMany({ where: { ...open(), wideAt: null, createdAt: { lt: new Date(now.getTime() - WIDE_AFTER) }, answers: { none: {} } }, take: 100 })) {
    await db.$transaction(async (tx) => {
      const { count } = await tx.bookRequest.updateMany({ where: { id, wideAt: null }, data: { wideAt: now } });
      if (!count) return;
      const request = await tx.bookRequest.findUniqueOrThrow({ where: { id } });
      await notifyShops(tx, request, { region: { not: request.region }, requestMode: 'all' });
    });
  }
}
