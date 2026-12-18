import { randomInt } from 'node:crypto';
import type { DeliveryMethod, OrderStatus, PayMethod, Prisma, PrismaClient, Shop, StockReason, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { parsePhone, REGIONS } from './application.ts';
import { bonusBalance, settleBonus } from './bonus.ts';
import { cartByShop, type CartShop, requireTrade, singleShopTip, unitPrice } from './cart.ts';
import { AppError, type ErrorKey, notFound } from './errors.ts';
import { tashkentNow } from './format.ts';
import { commissionRate } from './finance.ts';
import { payPending, settleMoney } from './money.ts';
import { formatSom } from './offers.ts';
import { enqueue, type Notification } from './outbox.ts';
import { bonusTerms, findPromo, splitDiscounts } from './promos.ts';
import { getSettings } from './settings.ts';
import { applyStock } from './stock.ts';

export type Side = 'buyer' | 'shop' | 'staff' | 'system';
export const REJECT_REASONS = ['OUT_OF_STOCK', 'CLOSED', 'PRICE', 'OTHER'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
const DAY = 86_400_000;
const REMIND = [30, 60];
const ANSWER_LIMIT = 120;
const MAX_NEW = 10;
export const MAX_NOT_TAKEN = 3;

export const orderInclude = {
  items: { include: { book: { select: { coverImageId: true } } }, orderBy: { id: 'asc' } }, shop: true, group: true, dispute: true,
  history: { orderBy: { id: 'asc' } }, reviews: true, messages: { orderBy: { createdAt: 'asc' } },
  refunds: { orderBy: { createdAt: 'desc' } }, payments: { where: { state: { in: ['PAID', 'REFUNDED'] } }, orderBy: { paidAt: 'desc' } },
} satisfies Prisma.OrderInclude;
export type FullOrder = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** Kim qaysi holatdan qayerga o'tkaza oladi. Bu yerda yo'q o'tish serverda rad etiladi. */
const MOVES: Record<Exclude<Side, 'staff'>, Partial<Record<OrderStatus, readonly OrderStatus[]>>> = {
  shop: { NEW: ['ASSEMBLING', 'AWAITING_PAYMENT', 'REJECTED'], ASSEMBLING: ['READY', 'SHIPPED'], READY: ['DELIVERED', 'NOT_TAKEN'], SHIPPED: ['DELIVERED', 'NOT_TAKEN'] },
  buyer: { NEW: ['CANCELLED'], AWAITING_PAYMENT: ['CANCELLED'], ASSEMBLING: ['CANCELLED'], READY: ['CANCELLED'], SHIPPED: ['DELIVERED'] },
  system: { NEW: ['CANCELLED'], AWAITING_PAYMENT: ['ASSEMBLING', 'CANCELLED'], DELIVERED: ['COMPLETED'] },
};
export const canMove = (side: Exclude<Side, 'staff'>, order: { status: OrderStatus; method: DeliveryMethod }, to: OrderStatus) =>
  Boolean(MOVES[side][order.status]?.includes(to)) && !(to === 'READY' && order.method !== 'PICKUP') && !(to === 'SHIPPED' && order.method === 'PICKUP');

/** Kitob do'konga qaytadigan holatlar. */
const RESTOCK = new Set<OrderStatus>(['REJECTED', 'CANCELLED', 'NOT_TAKEN']);
export const ACTIVE_STATUSES = ['NEW', 'AWAITING_PAYMENT', 'ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'DISPUTED'] as const satisfies readonly OrderStatus[];

/** Taklif qatorini qulflab, qoldiqni o'zgartiradi. Yetmasa, hech narsa o'zgarmaydi. */
export async function changeStock(tx: Tx, offerId: string, shopId: string, delta: number, reason: StockReason, actorId: string | null, unit?: number): Promise<void> {
  const [row] = await tx.$queryRaw<{ quantity: number }[]>`SELECT quantity FROM offers WHERE id = ${offerId}::uuid FOR UPDATE`;
  if (!row || row.quantity + delta < 0) throw new AppError('err.offerGone', {}, 409);
  await applyStock(tx, offerId, shopId, delta, reason, actorId, null, unit);
}

export const shopStaff = async (db: Tx, shopId: string) => (await db.shopMember.findMany({ where: { shopId }, select: { userId: true } })).map((m) => m.userId);

export interface CheckoutInput {
  requestId: string;
  shops: { shopId: string; method: DeliveryMethod; payment?: PayMethod | undefined }[];
  name: string;
  phone: string;
  region?: string | null | undefined;
  district?: string | null | undefined;
  line?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  note?: string | null | undefined;
  gift?: boolean | undefined;
  giftText?: string | null | undefined;
  promo?: string | undefined;
  /** Ball bilan to'lash. */
  bonus?: boolean | undefined;
  /** Odam ekranda ko'rgan yakuniy summa. Narx o'zgargan bo'lsa, buyurtma ochilmaydi. */
  expectedTotal: number;
}

const clean = (text: string | null | undefined, max: number) => text?.trim().slice(0, max) || null;

/** 3 marta olinmagan buyurtmadan keyin faqat onlayn to'lov qoladi. */
export const cashBlocked = async (db: Tx, userId: string) => (await db.order.count({ where: { userId, status: 'NOT_TAKEN' } })) >= MAX_NOT_TAKEN;

export async function checkout(db: PrismaClient, userId: string, input: CheckoutInput): Promise<{ number: number; orderIds: string[] }> {
  const reply = (g: { number: number; orders: { id: string }[] }) => ({ number: g.number, orderIds: g.orders.map((o) => o.id) });
  return db.$transaction(async (tx) => {
    // Bir odamning ikki so'rovi navbatda turadi, shuning uchun takroriy bosish ikkinchi buyurtma ochmaydi.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    const earlier = await tx.orderGroup.findFirst({ where: { requestId: input.requestId, userId }, include: { orders: { select: { id: true } } } });
    if (earlier) return reply(earlier);
    await requireTrade(tx);
    if (input.shops.some((s) => s.payment !== 'ONLINE') && (await cashBlocked(tx, userId))) throw new AppError('err.cashBlocked');
    if ((await tx.order.count({ where: { userId, status: 'NEW' } })) + input.shops.length > MAX_NEW) throw new AppError('err.tooManyOrders', { count: MAX_NEW });

    const name = clean(input.name, 80);
    const phone = parsePhone(input.phone);
    if (!name || name.length < 2) throw new AppError('err.recipient');
    const region = (REGIONS as readonly string[]).includes(input.region ?? '') ? input.region! : null;

    // Takliflar bir xil tartibda qulflanadi: oxirgi nusxani faqat bitta xaridor oladi va o'zaro kutib qolish bo'lmaydi.
    await tx.$queryRaw`SELECT id FROM offers WHERE id IN (SELECT offer_id FROM cart_items WHERE user_id = ${userId}::uuid) ORDER BY id FOR UPDATE`;
    const chosen = new Map(input.shops.map((s) => [s.shopId, s]));
    const groups = (await cartByShop(tx, userId, region)).filter((g) => chosen.has(g.shop.id));
    if (groups.some((g) => g.shop.plan !== 'PRO')) throw new AppError('err.shopBasic');
    if (!groups.length || groups.length !== chosen.size) throw new AppError('err.cartEmpty');
    const gone = groups.flatMap((g) => g.lines).find((l) => !l.available);
    if (gone) throw new AppError('err.notEnough', { title: gone.offer.book.title, count: gone.offer.quantity }, 409);
    const picked = groups.map((g) => {
      const option = g.options.find((o) => o.method === chosen.get(g.shop.id)!.method);
      if (!option) throw new AppError('err.delivery', { shop: g.shop.name });
      const payment = chosen.get(g.shop.id)!.payment ?? 'CASH';
      if (payment === 'ONLINE' && !g.online) throw new AppError('err.noOnline', { shop: g.shop.name });
      return { ...g, option, payment };
    });
    const address = picked.some((g) => g.option.method !== 'PICKUP');
    const district = clean(input.district, 80);
    const line = clean(input.line, 200);
    if (address && (!region || !district || !line || line.length < 5)) throw new AppError('err.address2');
    const promo = input.promo?.trim() ? await findPromo(tx, userId, input.promo, true) : null;
    const discounts = splitDiscounts(
      picked.map((g) => ({ shopId: g.shop.id, itemsTotal: g.itemsTotal, bulkTotal: g.bulkTotal, bundle: g.bundle })), promo, await bonusTerms(tx, input.bonus ? await bonusBalance(tx, userId) : 0, input.bonus ?? false),
    );
    const payable = (g: (typeof picked)[number]) => {
      const d = discounts.get(g.shop.id)!;
      return g.itemsTotal + g.option.fee - d.shopDiscount - d.promoDiscount - d.bonusUsed;
    };
    const total = picked.reduce((sum, g) => sum + payable(g), 0);
    if (total !== input.expectedTotal) throw new AppError('err.priceChanged', { total: formatSom(total) }, 409);

    const settings = await getSettings(tx);
    const group = await tx.orderGroup.create({ data: { userId, requestId: input.requestId } });
    if (promo) {
      const bundles = picked.reduce((sum, g) => sum + Math.min(g.bundle, discounts.get(g.shop.id)!.shopDiscount), 0);
      const given = [...discounts.values()].reduce((sum, d) => sum + (promo.shopId ? d.shopDiscount : d.promoDiscount), 0) - (promo.shopId ? bundles : 0);
      await tx.promoUse.create({ data: { promoId: promo.id, groupId: group.id, userId, amount: BigInt(given) } });
    }
    const orderIds: string[] = [];
    for (const [i, g] of picked.entries()) {
      const delivered = g.option.method !== 'PICKUP';
      const d = discounts.get(g.shop.id)!;
      const order = await tx.order.create({
        data: {
          code: picked.length > 1 ? `${group.number}-${i + 1}` : String(group.number), groupId: group.id, shopId: g.shop.id, userId, method: g.option.method,
          itemsTotal: BigInt(g.itemsTotal), deliveryFee: BigInt(g.option.fee), shopDiscount: BigInt(d.shopDiscount), promoDiscount: BigInt(d.promoDiscount), bonusUsed: BigInt(d.bonusUsed), total: BigInt(payable(g)), commissionBps: commissionRate(g.shop, settings).bps, payment: g.payment,
          daysMin: g.option.daysMin, daysMax: g.option.daysMax, name, phone, note: clean(input.note, 300), gift: input.gift ?? false,
          giftText: input.gift ? clean(input.giftText, 300) : null, pickupCode: String(randomInt(10_000)).padStart(4, '0'),
          ...(delivered ? { region, district, address: line, latitude: input.latitude ?? null, longitude: input.longitude ?? null } : {}),
          items: { create: g.lines.map((l) => ({ offerId: l.offer.id, bookId: l.offer.bookId, title: l.offer.book.title, price: BigInt(l.price), quantity: l.quantity })) },
          history: { create: { status: 'NEW', side: 'buyer', actorId: userId } },
        },
      });
      for (const l of g.lines) await changeStock(tx, l.offer.id, g.shop.id, -l.quantity, 'ORDER', userId);
      await tx.cartItem.deleteMany({ where: { userId, offerId: { in: g.lines.map((l) => l.offer.id) } } });
      if (d.bonusUsed) await tx.bonusEntry.create({ data: { userId, orderId: order.id, kind: 'SPEND', amount: -BigInt(d.bonusUsed) } });
      await tx.postVisit.updateMany({ where: { userId, orderId: null, createdAt: { gt: new Date(Date.now() - 7 * DAY) }, post: { offerId: { in: g.lines.map((l) => l.offer.id) } } }, data: { orderId: order.id } });
      await enqueue(tx, await shopStaff(tx, g.shop.id), newOrderNote(order, g));
      orderIds.push(order.id);
    }
    if (address) {
      const same = { userId, name, phone, region: region!, district: district!, line: line! };
      const place = { latitude: input.latitude ?? null, longitude: input.longitude ?? null, usedAt: new Date() };
      const { count } = await tx.address.updateMany({ where: same, data: place });
      if (!count) await tx.address.create({ data: { ...same, ...place } });
    }
    return { number: group.number, orderIds };
  }, { timeout: 20_000 });
}

const newOrderNote = (order: { id: string; code: string; total: bigint; method: DeliveryMethod; payment: PayMethod; region: string | null }, g: CartShop): Notification => ({
  key: 'notify.orderNew',
  params: {
    code: order.code, total: formatSom(order.total), method: { t: `delivery.${order.method}` }, payment: { t: `pay.${order.payment}` }, region: { t: `region.${order.region ?? g.shop.region}` as TextKey },
    items: g.lines.map((l) => `• ${l.offer.book.title} × ${l.quantity}`).join('\n').slice(0, 1500),
  },
  buttons: [{ key: 'order.accept', data: `o:acc:${order.id}` }, { key: 'order.reject', data: `o:rej:${order.id}` }, { key: 'order.ask', data: `o:sm:${order.id}` }],
});

/** Savat hisobi. Kod ishlamasa, sababi qaytadi va summa kodsiz hisoblanadi. */
export async function quote(db: Tx, userId: string, region: string | null, code = '', wantBonus = false) {
  const groups = await cartByShop(db, userId, region);
  const [balance, { bonusOpen }] = await Promise.all([bonusBalance(db, userId), getSettings(db)]);
  const priced = groups.filter((g) => g.itemsTotal > 0).map((g) => ({ shopId: g.shop.id, itemsTotal: g.itemsTotal, bulkTotal: g.bulkTotal, bundle: g.bundle }));
  const terms = await bonusTerms(db, balance, wantBonus);
  let promoError: { key: ErrorKey; params: Record<string, string | number> } | null = null;
  let discounts = splitDiscounts(priced, null, terms);
  if (code.trim()) {
    try {
      discounts = splitDiscounts(priced, await findPromo(db, userId, code), terms);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      promoError = { key: error.key, params: error.params };
    }
  }
  return { groups, discounts, promoError, bonus: { open: bonusOpen, balance: Math.max(0, balance) }, tip: await singleShopTip(db, groups, region) };
}

async function locked(tx: Tx, orderId: string, where: Prisma.OrderWhereInput): Promise<FullOrder> {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
  const order = await tx.order.findFirst({ where: { ...where, id: orderId }, include: orderInclude });
  if (!order) throw notFound();
  return order;
}

/** Do'kon faqat o'z buyurtmasini ko'radi: begona ID yo'q sahifadek javob beradi. */
export const asShop = (userId: string): Prisma.OrderWhereInput => ({ shop: { members: { some: { userId } } } });
export const asBuyer = (userId: string): Prisma.OrderWhereInput => ({ userId });
export const sideWhere = (side: 'buyer' | 'shop', userId: string) => (side === 'shop' ? asShop(userId) : asBuyer(userId));
export { locked as lockOrder };

/** Holatni yozadi, tarixga qo'shadi, kerak bo'lsa kitobni qaytaradi. Tekshiruv chaqiruvchida. */
export async function writeStatus(
  tx: Tx, order: FullOrder, status: OrderStatus, by: { side: Side; userId: string | null; reason?: string | null | undefined }, data: Prisma.OrderUncheckedUpdateInput = {},
): Promise<void> {
  // To'lov tizimi pulni yechayotgan paytda buyurtma yopilmaydi: aks holda pul ketib, kitob qolmaydi.
  if ((status === 'CANCELLED' || status === 'REJECTED') && by.side !== 'system' && order.payment === 'ONLINE' && (await payPending(tx, order.id))) throw new AppError('err.payInProgress', {}, 409);
  await tx.order.update({ where: { id: order.id }, data: { ...data, status } });
  const row = { orderId: order.id, side: by.side, actorId: by.userId, reason: by.reason ?? null };
  if (order.status === 'NEW' && (status === 'ASSEMBLING' || status === 'AWAITING_PAYMENT')) await tx.orderHistory.create({ data: { ...row, status: 'ACCEPTED' } });
  await tx.orderHistory.create({ data: { ...row, status } });
  if (RESTOCK.has(status)) {
    for (const item of [...order.items].sort((a, b) => a.offerId.localeCompare(b.offerId))) await changeStock(tx, item.offerId, order.shopId, item.quantity, 'ORDER_RETURN', by.userId);
  }
  await settleMoney(tx, order, status);
  await settleBonus(tx, order, status);
}

const buyerButton = (id: string) => [{ key: 'notify.openOrder' as const, data: `o:b:${id}` }];
const shopButton = (id: string) => [{ key: 'notify.openOrder' as const, data: `o:s:${id}` }];
const requireMove = (side: 'buyer' | 'shop', order: FullOrder, to: OrderStatus) => {
  if (!canMove(side, order, to)) throw new AppError('err.orderState', {}, 409);
};

export interface MoveInput {
  track?: string | undefined;
  code?: string | undefined;
  receiptUrl?: string | undefined;
}

/** Do'konning oddiy qadamlari: qabul, tayyor, jo'natildi, topshirildi, qaytib keldi. */
export async function moveOrder(db: PrismaClient, userId: string, orderId: string, wanted: 'ASSEMBLING' | 'READY' | 'SHIPPED' | 'DELIVERED' | 'NOT_TAKEN', input: MoveInput = {}): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, asShop(userId));
    // Onlayn buyurtma qabul qilingach to'lovni kutadi. Puli oldindan to'langan bo'lsa, darhol yig'iladi.
    const to = wanted === 'ASSEMBLING' && order.status === 'NEW' && order.payment === 'ONLINE' && !order.paidAt ? 'AWAITING_PAYMENT' : wanted;
    if (order.status === to || (wanted === 'ASSEMBLING' && order.status === 'AWAITING_PAYMENT')) return;
    requireMove('shop', order, to);
    if (to === 'DELIVERED' && order.status === 'READY' && input.code?.trim() !== order.pickupCode) throw new AppError('err.pickupCode');
    const track = clean(input.track, 60);
    if (to === 'SHIPPED' && order.method !== 'COURIER' && !track) throw new AppError('err.track');
    const { payHours } = await getSettings(tx);
    await writeStatus(tx, order, to, { side: 'shop', userId }, { ...(to === 'AWAITING_PAYMENT' ? { payBy: new Date(Date.now() + payHours * 3_600_000), reminded: 0 } : {}), ...(to === 'SHIPPED' ? { trackNumber: track } : {}), ...(to === 'DELIVERED' ? { deliveredAt: new Date() } : {}) });
    await enqueue(tx, [order.userId], {
      key: `notify.order${to}`, params: { code: order.code, shop: order.shop.name, pickup: order.pickupCode, track: track ?? '—', address: order.shop.address, amount: formatSom(order.total), hours: payHours }, buttons: buyerButton(order.id),
    });
    if (to === 'DELIVERED' && !order.receiptUrl && !order.receiptFileId)
      await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.receiptNeeded', params: { code: order.code }, buttons: shopButton(order.id) });
  });
}

/** "Qolmagan" tanlansa, kitob qoldig'i 0 bo'ladi va xaridorga boshqa do'kondagisi taklif qilinadi. */
export async function rejectOrder(db: PrismaClient, userId: string, orderId: string, reason: RejectReason, note?: string, missing?: string[]): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, asShop(userId));
    requireMove('shop', order, 'REJECTED');
    const text = clean(note, 300);
    if (reason === 'OTHER' && (text ?? '').length < 5) throw new AppError('err.reason');
    await writeStatus(tx, order, 'REJECTED', { side: 'shop', userId, reason: text ?? reason });
    const gone = reason === 'OUT_OF_STOCK' ? order.items.filter((i) => !missing?.length || missing.includes(i.offerId)) : [];
    for (const item of gone) {
      const { quantity } = await tx.offer.findUniqueOrThrow({ where: { id: item.offerId } });
      await changeStock(tx, item.offerId, order.shopId, -quantity, 'MANUAL', userId);
    }
    const other = gone[0] && (await tx.offer.findFirst({
      where: { bookId: gone[0].bookId, shopId: { not: order.shopId }, status: 'ACTIVE', archivedAt: null, quantity: { gt: 0 }, shop: { status: 'APPROVED' }, book: { status: 'ACTIVE' } },
    }));
    await enqueue(tx, [order.userId], {
      key: other ? 'notify.orderRejectedOther' : 'notify.orderREJECTED',
      params: { code: order.code, shop: order.shop.name, reason: text ?? { t: `reject.${reason}` as TextKey }, title: gone[0]?.title ?? '' },
      buttons: [...(other ? [{ key: 'notify.otherShops' as const, data: `b:bk:${other.bookId}` }] : []), ...buyerButton(order.id)],
    });
  });
}

export async function cancelOrder(db: PrismaClient, userId: string, orderId: string, reason?: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, asBuyer(userId));
    if (order.status === 'CANCELLED') return;
    requireMove('buyer', order, 'CANCELLED');
    await writeStatus(tx, order, 'CANCELLED', { side: 'buyer', userId, reason: clean(reason, 300) });
    await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.orderCancelledByBuyer', params: { code: order.code }, buttons: shopButton(order.id) });
  });
}

/** Xaridor jo'natmani olganini o'zi ham belgilay oladi. */
export async function confirmReceived(db: PrismaClient, userId: string, orderId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, asBuyer(userId));
    if (order.status === 'DELIVERED') return;
    requireMove('buyer', order, 'DELIVERED');
    await writeStatus(tx, order, 'DELIVERED', { side: 'buyer', userId }, { deliveredAt: new Date() });
    await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.orderReceived', params: { code: order.code }, buttons: shopButton(order.id) });
  });
}

const RECEIPT_FROM = new Set<OrderStatus>(['ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED']);
/** Fiskal chek: havola yoki rasm. Birinchi marta biriktirilganda xaridorga xabar boradi. */
export async function attachReceipt(db: PrismaClient, userId: string, orderId: string, receipt: { url: string } | { fileId: string }): Promise<void> {
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, asShop(userId));
    if (!RECEIPT_FROM.has(order.status)) throw new AppError('err.orderState', {}, 409);
    if (order.status === 'COMPLETED') throw new AppError('err.receiptFixed');
    if ('url' in receipt) {
      const url = URL.parse(receipt.url.trim());
      // Soliq qo'mitasining chek sahifasi: boshqa manzildagi havola chek bo'la olmaydi.
      if (!url || url.protocol !== 'https:' || !/(^|\.)soliq\.uz$/.test(url.hostname)) throw new AppError('err.receiptUrl');
      await tx.order.update({ where: { id: order.id }, data: { receiptUrl: url.href, receiptFileId: null } });
    } else {
      if (!(await tx.storedFile.count({ where: { id: receipt.fileId, ownerId: userId } }))) throw notFound();
      await tx.order.update({ where: { id: order.id }, data: { receiptFileId: receipt.fileId, receiptUrl: null } });
    }
    if (!order.receiptUrl && !order.receiptFileId) await enqueue(tx, [order.userId], { key: 'notify.receipt', params: { code: order.code, shop: order.shop.name }, buttons: buyerButton(order.id) });
  });
}

/** Xaridor va do'kon bir-biriga bot orqali yozadi. */
export async function sendOrderMessage(db: PrismaClient, userId: string, orderId: string, side: 'buyer' | 'shop', input: string): Promise<void> {
  const text = clean(input, 1000);
  if (!text) throw new AppError('err.message');
  await db.$transaction(async (tx) => {
    const order = await locked(tx, orderId, sideWhere(side, userId));
    const ended = ['REJECTED', 'CANCELLED', 'NOT_TAKEN', 'COMPLETED', 'REFUNDED'].includes(order.status);
    if (ended && Date.now() - order.updatedAt.getTime() > 30 * DAY) throw new AppError('err.orderState', {}, 409);
    if ((await tx.orderMessage.count({ where: { orderId, side, createdAt: { gt: new Date(Date.now() - 3_600_000) } } })) >= 30) throw new AppError('err.tooMany', {}, 429);
    await tx.orderMessage.create({ data: { orderId, side, senderId: userId, text } });
    await enqueue(tx, side === 'buyer' ? await shopStaff(tx, order.shopId) : [order.userId], {
      key: 'notify.orderMessage', params: { code: order.code, from: side === 'shop' ? order.shop.name : order.name, text },
      buttons: [{ key: 'order.answer', data: `o:${side === 'buyer' ? 'sm' : 'bm'}:${order.id}` }, ...(side === 'buyer' ? shopButton(order.id) : buyerButton(order.id))],
    });
  });
}

export async function getOrder(db: Tx, side: 'buyer' | 'shop', userId: string, orderId: string): Promise<FullOrder> {
  const order = await db.order.findFirst({ where: { ...sideWhere(side, userId), id: orderId }, include: orderInclude });
  if (!order) throw notFound();
  return order;
}
/** Telefon va to'liq manzil do'konga faqat buyurtma qabul qilingandan keyin ko'rinadi. */
export const contactsOpen = (order: { status: OrderStatus }) => !['NEW', 'REJECTED', 'CANCELLED'].includes(order.status);

export const ORDER_FILTERS = ['new', 'active', 'done', 'all'] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];
const FILTER: Record<OrderFilter, Prisma.OrderWhereInput> = {
  new: { status: 'NEW' }, active: { status: { in: [...ACTIVE_STATUSES] } }, done: { status: { notIn: [...ACTIVE_STATUSES] } }, all: {},
};
async function page(db: Tx, where: Prisma.OrderWhereInput, at: number, size: number, oldFirst = false, byStatus = false) {
  const [items, total] = await Promise.all([
    db.order.findMany({ where, include: orderInclude, orderBy: oldFirst ? [{ createdAt: 'asc' }] : byStatus ? [{ status: 'asc' }, { createdAt: 'asc' }] : [{ createdAt: 'desc' }], skip: at * size, take: size }), db.order.count({ where }),
  ]);
  return { items, total };
}
export const listOrders = (db: Tx, side: 'buyer' | 'shop', userId: string, filter: OrderFilter, at: number, size: number) =>
  page(db, { AND: [sideWhere(side, userId), FILTER[filter]] }, at, size, filter === 'new', side === 'shop' && filter === 'active');
export const newOrderCount = (db: Tx, userId: string) => db.order.count({ where: { ...asShop(userId), status: 'NEW' } });

export async function adminOrders(db: Tx, access: Access, filter: OrderFilter | 'late', q: string, at: number, size: number) {
  requirePermission(access, 'orders.view');
  const text = q.trim();
  return page(db, {
    AND: [filter === 'late' ? { late: true } : FILTER[filter], text ? { OR: [{ code: { startsWith: text } }, { shop: { name: { contains: text, mode: 'insensitive' } } }] } : {}],
  }, at, size);
}
export async function adminOrder(db: Tx, access: Access, orderId: string): Promise<FullOrder> {
  requirePermission(access, 'orders.view');
  const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order) throw notFound();
  return order;
}

/** Savatga qaytadan qo'yadi. Tugagan kitoblar tushib qoladi, soni qaytariladi. */
export async function repeatOrder(db: PrismaClient, userId: string, orderId: string): Promise<{ added: number; missing: number }> {
  const order = await getOrder(db, 'buyer', userId, orderId);
  await requireTrade(db);
  let added = 0;
  for (const item of order.items) {
    const offer = await db.offer.findFirst({ where: { id: item.offerId, status: 'ACTIVE', archivedAt: null, quantity: { gt: 0 }, shop: { status: 'APPROVED' }, book: { status: 'ACTIVE' } } });
    if (!offer) continue;
    const quantity = Math.min(item.quantity, offer.quantity);
    await db.cartItem.upsert({ where: { userId_offerId: { userId, offerId: offer.id } }, create: { userId, offerId: offer.id, quantity }, update: { quantity } });
    added += 1;
  }
  return { added, missing: order.items.length - added };
}

/** Do'konning o'zida sotilgan kitob. Kassa o'rnini bosmaydi, faqat qoldiqni kamaytiradi. */
/** Do'kondagi sotuv. Filial aytilsa, kitob shu filialdan ayiriladi. */
export async function quickSale(db: PrismaClient, userId: string, offerId: string, quantity: number, branchId: string | null = null): Promise<{ title: string; left: number }> {
  return db.$transaction(async (tx) => {
    const offer = await tx.offer.findFirst({ where: { id: offerId, archivedAt: null, shop: { members: { some: { userId } } } }, include: { book: true } });
    if (!offer) throw notFound();
    if (branchId) {
      const [row] = await tx.$queryRaw<{ quantity: number }[]>`SELECT quantity FROM offers WHERE id = ${offerId}::uuid FOR UPDATE`;
      if (!row || row.quantity < quantity) throw new AppError('err.offerGone', {}, 409);
      await applyStock(tx, offerId, offer.shopId, -quantity, 'QUICK_SALE', userId, branchId, unitPrice(offer));
    } else await changeStock(tx, offerId, offer.shopId, -quantity, 'QUICK_SALE', userId, unitPrice(offer));
    return { title: offer.book.title, left: (await tx.offer.findUniqueOrThrow({ where: { id: offerId } })).quantity };
  });
}

/** Ikki vaqt orasidagi do'kon ish daqiqalari (Toshkent vaqti). */
export function workMinutes(shop: Pick<Shop, 'workDays' | 'opensAt' | 'closesAt'>, from: Date, to: Date): number {
  const dayStart = (d: Date) => Math.floor((d.getTime() + 5 * 3_600_000) / DAY) * DAY - 5 * 3_600_000;
  let sum = 0;
  for (let day = dayStart(from), i = 0; day <= to.getTime() && i < 60; day += DAY, i += 1) {
    if (!shop.workDays.includes(tashkentNow(new Date(day)).day)) continue;
    const start = Math.max(from.getTime(), day + shop.opensAt * 60_000);
    const end = Math.min(to.getTime(), day + shop.closesAt * 60_000);
    sum += Math.max(0, end - start);
  }
  return Math.floor(sum / 60_000);
}

/** Javobsiz buyurtmaga eslatma va bekor qilish, topshirilganini yakunlash, chekni so'rash. Worker har 30 soniyada chaqiradi. */
export async function orderTimers(db: PrismaClient, now = new Date()): Promise<void> {
  const waiting = await db.order.findMany({ where: { status: 'NEW' }, include: { shop: true }, orderBy: { createdAt: 'asc' }, take: 500 });
  for (const { id, shop, createdAt, reminded } of waiting) {
    const passed = workMinutes(shop, createdAt, now);
    const step = REMIND.findLast((m) => passed >= m && reminded < m);
    if (passed < ANSWER_LIMIT && !step) continue;
    await db.$transaction(async (tx) => {
      const order = await locked(tx, id, {});
      if (order.status !== 'NEW') return;
      if (passed >= ANSWER_LIMIT) {
        if (await payPending(tx, id, now)) return;
        await writeStatus(tx, order, 'CANCELLED', { side: 'system', userId: null, reason: 'late' }, { late: true });
        await enqueue(tx, [order.userId], { key: order.paidAt ? 'notify.orderLatePaid' : 'notify.orderLate', params: { code: order.code, shop: shop.name }, buttons: buyerButton(id) });
        await enqueue(tx, await shopStaff(tx, shop.id), { key: 'notify.orderLateShop', params: { code: order.code } });
      } else if (step && order.reminded < step) {
        await tx.order.update({ where: { id }, data: { reminded: step } });
        await enqueue(tx, await shopStaff(tx, shop.id), {
          key: 'notify.orderRemind', params: { code: order.code, minutes: ANSWER_LIMIT - passed },
          buttons: [{ key: 'order.accept', data: `o:acc:${id}` }, { key: 'order.reject', data: `o:rej:${id}` }],
        });
      }
    });
  }
  const delivered = await db.order.findMany({ where: { status: 'DELIVERED' }, orderBy: { deliveredAt: 'asc' }, take: 500 });
  for (const { id, deliveredAt, receiptUrl, receiptFileId, receiptAskedAt } of delivered) {
    const receipt = Boolean(receiptUrl || receiptFileId);
    const complete = receipt && now.getTime() - deliveredAt!.getTime() >= 3 * DAY;
    const ask = !receipt && now.getTime() - (receiptAskedAt ?? deliveredAt!).getTime() >= DAY;
    if (!complete && !ask) continue;
    await db.$transaction(async (tx) => {
      const order = await locked(tx, id, {});
      if (order.status !== 'DELIVERED') return;
      if (complete) {
        await writeStatus(tx, order, 'COMPLETED', { side: 'system', userId: null }, { completedAt: now });
        await enqueue(tx, [order.userId], { key: 'notify.orderCOMPLETED', params: { code: order.code }, buttons: buyerButton(id) });
      } else if (!order.receiptUrl && !order.receiptFileId) {
        await tx.order.update({ where: { id }, data: { receiptAskedAt: now } });
        await enqueue(tx, await shopStaff(tx, order.shopId), { key: 'notify.receiptNeeded', params: { code: order.code }, buttons: shopButton(id) });
      }
    });
  }
}
