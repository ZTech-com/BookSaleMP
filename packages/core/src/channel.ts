import type { Lang, PrismaClient, Tx } from '@kb/db';
import { escapeHtml, type LangCode } from '@kb/i18n';
import { AppError, notFound } from './errors.ts';
import { startOfToday } from './format.ts';
import { imageForChat } from './images.ts';
import { formatSom, shopOffer } from './offers.ts';
import { enqueue, retryAfter } from './outbox.ts';
import type { Storage } from './storage.ts';
import type { Texts } from './texts.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Navbatga qo'yilgan post kamida shuncha vaqt kutadi: do'kon uni ko'rib, tuzatib ulguradi. */
const REVIEW = 30 * 60_000;
export const MAX_POST_TEXT = 500;

/** Kanal sozlamasi egasi va menejerga ochiq. */
async function channelShop(db: Tx, userId: string) {
  const member = await db.shopMember.findFirst({ where: { userId, role: { in: ['OWNER', 'MANAGER'] } }, include: { shop: { include: { channel: true } } } });
  if (!member) throw notFound();
  return member.shop;
}
async function ownChannel(db: Tx, userId: string) {
  const { channel, ...shop } = await channelShop(db, userId);
  if (!channel) throw new AppError('err.noChannel');
  return { channel, shop };
}

/** Botni kanalga admin qilgan odam do'kon egasi yoki menejeri bo'lsa, kanal ulanadi. Begona kanalga hech narsa yozilmaydi. */
export async function connectChannel(db: PrismaClient, userId: string, chat: { id: number; title: string; username?: string | undefined }): Promise<'connected' | 'taken' | 'stranger'> {
  const member = await db.shopMember.findFirst({ where: { userId, role: { in: ['OWNER', 'MANAGER'] }, shop: { status: 'APPROVED' } }, include: { user: true } });
  if (!member) return 'stranger';
  const { shopId } = member;
  return db.$transaction(async (tx) => {
    const taken = await tx.shopChannel.findUnique({ where: { chatId: BigInt(chat.id) } });
    if (taken && taken.shopId !== shopId) {
      await enqueue(tx, [userId], { key: 'notify.channelTaken', params: { title: chat.title } });
      return 'taken';
    }
    const data = { chatId: BigInt(chat.id), title: chat.title.slice(0, 200), username: chat.username ?? null, enabled: true, lostAt: null, since: new Date() };
    await tx.shopChannel.upsert({ where: { shopId }, create: { shopId, ...data, lang: member.user.language ?? 'uz' }, update: data });
    await enqueue(tx, [userId], { key: 'notify.channelOn', params: { title: chat.title }, buttons: [{ key: 'channel.manage', data: 's:ch' }] });
    return 'connected';
  });
}

/** Bot kanaldan chiqarilgan yoki yozish huquqi olingan. */
export async function loseChannel(db: PrismaClient, chatId: number | bigint): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.shopChannel.updateMany({ where: { chatId: BigInt(chatId), lostAt: null }, data: { enabled: false, lostAt: new Date() } });
    if (!count) return;
    const channel = await tx.shopChannel.findUniqueOrThrow({ where: { chatId: BigInt(chatId) }, include: { shop: { include: { members: { where: { role: { in: ['OWNER', 'MANAGER'] } } } } } } });
    await enqueue(tx, channel.shop.members.map((m) => m.userId), { key: 'notify.channelLost', params: { title: channel.title } });
  });
}

export interface ChannelPatch {
  enabled: boolean;
  lang: Lang;
  autoNew: boolean;
  autoSale: boolean;
  perDay: number;
  fromHour: number;
  toHour: number;
}
export async function saveChannel(db: Tx, userId: string, patch: ChannelPatch): Promise<void> {
  const { channel } = await ownChannel(db, userId);
  if (patch.fromHour >= patch.toHour) throw new AppError('err.channelHours');
  if (patch.enabled && channel.lostAt) throw new AppError('err.channelLost');
  // Qayta yoqilganda orada qo'shilgan hamma kitob birdan navbatga tushmasin.
  await db.shopChannel.update({ where: { shopId: channel.shopId }, data: { ...patch, ...(patch.enabled && !channel.enabled ? { since: new Date() } : {}) } });
}

const postInclude = { offer: { include: { shop: true, book: { include: { category: true, authors: { include: { author: true }, orderBy: { position: 'asc' as const } } } } } } };
type Post = NonNullable<Awaited<ReturnType<typeof onePost>>>;
const onePost = (db: Tx, id: string) => db.channelPost.findUnique({ where: { id }, include: { ...postInclude, channel: true } });
const forSale = (o: Post['offer']) => o.status === 'ACTIVE' && !o.archivedAt && o.quantity > 0 && o.shop.status === 'APPROVED' && o.book.status === 'ACTIVE' && o.book.category.enabled;

/** Narx va nom doim bazadan olinadi. Do'kon faqat tavsifni o'zgartiradi, shuning uchun postdagi narx eskirmaydi. */
export function postText(texts: Texts, lang: LangCode, post: Pick<Post, 'text' | 'offer'>): string {
  const { offer } = post;
  const { book, shop } = offer;
  const about = post.text ?? (book.description && book.description.length > 220 ? `${book.description.slice(0, 219).trimEnd()}…` : book.description);
  const price = texts.html(lang, 'price.som', { price: formatSom(offer.salePrice ?? offer.price) });
  return [
    `📖 <b>${escapeHtml(book.title)}</b>\n${escapeHtml(book.authors.map((a) => a.author.name).join(', ').slice(0, 150))}`, about && escapeHtml(about),
    offer.salePrice === null ? `💰 <b>${price}</b>` : `🔥 <b>${price}</b> <s>${formatSom(offer.price)}</s>`, `🏪 ${escapeHtml(shop.name)}, ${texts.t(lang, `region.${shop.region}` as 'region.TAS')}`,
  ].filter(Boolean).join('\n\n');
}

/** Kunlik jadval: ish soatlari teng bo'linadi. Band vaqtga ikkinchi post qo'yilmaydi. */
export function nextSlots(channel: Pick<ChannelPatch, 'perDay' | 'fromHour' | 'toHour'>, taken: Date[], count: number, now = new Date()): Date[] {
  const busy = new Set(taken.map((d) => d.getTime()));
  const out: Date[] = [];
  const step = ((channel.toHour - channel.fromHour) * HOUR) / channel.perDay;
  for (let day = startOfToday(now).getTime(); out.length < count && day < now.getTime() + 60 * DAY; day += DAY) {
    for (let i = 0; i < channel.perDay && out.length < count; i += 1) {
      const at = Math.round((day + channel.fromHour * HOUR + step * (i + 0.5)) / 60_000) * 60_000;
      if (at > now.getTime() + REVIEW && !busy.has(at)) out.push(new Date(at));
    }
  }
  return out;
}

const queued = (shopId: string) => ({ shopId, status: 'QUEUED' as const });
export async function channelPage(db: Tx, texts: Texts, userId: string) {
  const { channel, ...shop } = await channelShop(db, userId);
  if (!channel) return { approved: shop.status === 'APPROVED', channel: null, posts: [] };
  const posts = await db.channelPost.findMany({
    where: { shopId: shop.id, status: { not: 'SKIPPED' } }, include: { ...postInclude, channel: true, visits: { include: { order: { select: { status: true } } } } }, orderBy: [{ dueAt: 'desc' }], take: 60,
  });
  const dead = new Set(['REJECTED', 'CANCELLED', 'NOT_TAKEN', 'REFUNDED']);
  return {
    approved: shop.status === 'APPROVED', channel,
    posts: posts.map((p) => ({
      id: p.id, kind: p.kind, status: p.status === 'SENDING' ? ('QUEUED' as const) : p.status, title: p.offer.book.title, coverImageId: p.offer.book.coverImageId, description: p.text ?? p.offer.book.description ?? '', preview: postText(texts, channel.lang, p),
      dueAt: p.dueAt, sentAt: p.sentAt, soldOut: p.soldOut, url: p.messageId && channel.username ? `https://t.me/${channel.username}/${p.messageId}` : null,
      opened: p.visits.length, carts: p.visits.filter((v) => v.cartAt || v.orderId).length, orders: p.visits.filter((v) => v.order && !dead.has(v.order.status)).length,
    })),
  };
}

export async function editPost(db: Tx, userId: string, id: string, text: string): Promise<void> {
  const { channel } = await ownChannel(db, userId);
  const { count } = await db.channelPost.updateMany({ where: { id, ...queued(channel.shopId) }, data: { text: text.trim().slice(0, MAX_POST_TEXT) || null } });
  if (!count) throw notFound();
}
export async function skipPost(db: Tx, userId: string, id: string): Promise<void> {
  const { channel } = await ownChannel(db, userId);
  const { count } = await db.channelPost.updateMany({ where: { id, ...queued(channel.shopId) }, data: { status: 'SKIPPED' } });
  if (!count) throw notFound();
}
/** Keyingi daqiqada chiqadi. */
export async function postNow(db: Tx, userId: string, id: string): Promise<void> {
  const { channel } = await ownChannel(db, userId);
  if (!channel.enabled) throw new AppError('err.channelOff');
  const { count } = await db.channelPost.updateMany({ where: { id, ...queued(channel.shopId) }, data: { dueAt: new Date() } });
  if (!count) throw notFound();
}

/** Do'kon istalgan kitobini navbatga qo'yadi, kanal ulanishidan oldingi kitob ham bo'lishi mumkin. */
export async function queuePost(db: PrismaClient, userId: string, offerId: string): Promise<void> {
  const { channel } = await ownChannel(db, userId);
  const offer = await shopOffer(db, userId, offerId);
  if (offer.status !== 'ACTIVE' || !offer.quantity || offer.book.status !== 'ACTIVE') throw new AppError('err.requestOffer');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT shop_id FROM shop_channels WHERE shop_id = ${channel.shopId}::uuid FOR UPDATE`;
    const waiting = await tx.channelPost.findMany({ where: { shopId: channel.shopId, status: { in: ['QUEUED', 'SENDING'] } } });
    if (waiting.some((p) => p.offerId === offerId)) throw new AppError('err.postQueued');
    if (waiting.length >= 30) throw new AppError('err.postMany');
    await tx.channelPost.create({ data: { shopId: channel.shopId, offerId, kind: offer.salePrice === null ? 'NEW' : 'SALE', price: offer.salePrice ?? offer.price, dueAt: nextSlots(channel, waiting.map((p) => p.dueAt), 1)[0]! } });
  });
}

/** Postdagi tugma: kim ochgani sanaladi va kitob sahifasi qaytadi. Do'konning o'z xodimi hisobga kirmaydi. */
export async function openPost(db: Tx, userId: string, id: string): Promise<{ bookId: string; offerId: string } | null> {
  const post = await db.channelPost.findUnique({ where: { id }, include: { offer: { select: { id: true, bookId: true } } } });
  if (!post) return null;
  if (!(await db.shopMember.count({ where: { shopId: post.shopId, userId } }))) await db.postVisit.createMany({ data: { postId: id, userId }, skipDuplicates: true });
  return { bookId: post.offer.bookId, offerId: post.offer.id };
}

// ---------- Worker ----------

export interface ChannelSender {
  send(chatId: bigint, message: { text: string; photo: { fileId: string } | { body: Buffer } | null; button: { text: string; url: string } }): Promise<{ messageId: number; fileId?: string | undefined }>;
  setButton(chatId: bigint, messageId: number, button: { text: string; url: string }): Promise<void>;
}

/** Yangi kitob va chegirmalarni navbatga qo'yadi. Navbat bir kunlik postdan oshmaydi. */
export async function planPosts(db: PrismaClient, now = new Date()): Promise<void> {
  for (const channel of await db.shopChannel.findMany({ where: { enabled: true, shop: { status: 'APPROVED' }, OR: [{ autoNew: true }, { autoSale: true }] } })) {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT shop_id FROM shop_channels WHERE shop_id = ${channel.shopId}::uuid FOR UPDATE`;
      const waiting = await tx.channelPost.findMany({ where: { shopId: channel.shopId, status: { in: ['QUEUED', 'SENDING'] } } });
      const room = channel.perDay - waiting.length;
      if (room <= 0) return;
      const fresh = await tx.$queryRaw<{ id: string; kind: 'NEW' | 'SALE'; price: bigint }[]>`
        SELECT o.id, x.kind, coalesce(o.sale_price, o.price) AS price
        FROM offers o JOIN books b ON b.id = o.book_id JOIN categories c ON c.id = b.category_id
        CROSS JOIN LATERAL (SELECT CASE WHEN o.sale_price IS NOT NULL AND ${channel.autoSale}::boolean AND o.updated_at >= ${channel.since}
            AND NOT EXISTS (SELECT 1 FROM channel_posts p WHERE p.offer_id = o.id AND p.kind = 'SALE' AND p.price <= o.sale_price AND p.created_at > ${new Date(now.getTime() - 30 * DAY)}) THEN 'SALE'
          WHEN ${channel.autoNew}::boolean AND o.created_at >= ${channel.since} AND NOT EXISTS (SELECT 1 FROM channel_posts p WHERE p.offer_id = o.id) THEN 'NEW' END AS kind) x
        WHERE o.shop_id = ${channel.shopId}::uuid AND x.kind IS NOT NULL AND o.status = 'ACTIVE' AND o.archived_at IS NULL AND o.quantity > 0 AND b.status = 'ACTIVE' AND c.enabled
          AND NOT EXISTS (SELECT 1 FROM channel_posts p WHERE p.offer_id = o.id AND p.status IN ('QUEUED', 'SENDING'))
        ORDER BY x.kind DESC, o.created_at, o.id LIMIT ${room}`;
      const slots = nextSlots(channel, waiting.map((p) => p.dueAt), fresh.length, now);
      await tx.channelPost.createMany({ data: fresh.map((f, i) => ({ shopId: channel.shopId, offerId: f.id, kind: f.kind, price: f.price, dueAt: slots[i]! })) });
    });
  }
}

/** Vaqti kelgan postlarni chiqaradi, tugagan kitob tugmasini "Tugadi" ga almashtiradi va qaytganda tiklaydi. */
export async function runChannels(db: PrismaClient, texts: Texts, storage: Storage, sender: ChannelSender, botUsername: string, now = new Date()): Promise<number> {
  await planPosts(db, now);
  await texts.load();
  const url = (id: string) => `https://t.me/${botUsername}?start=post_${id}`;
  // Worker yuborish paytida o'chib qolgan bo'lsa, post ikki marta chiqmasligi uchun qayta yuborilmaydi.
  // Boshqa worker yo'q: bu yerga kelganda SENDING holatidagi post faqat uzilib qolgani bo'lishi mumkin.
  await db.channelPost.updateMany({ where: { status: 'SENDING' }, data: { status: 'FAILED', error: 'uzilib qoldi' } });
  let sent = 0;
  for (const { id } of await db.channelPost.findMany({ where: { status: 'QUEUED', dueAt: { lte: now }, channel: { enabled: true } }, orderBy: { dueAt: 'asc' }, take: 20, select: { id: true } })) {
    const { count } = await db.channelPost.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'SENDING' } });
    if (!count) continue;
    const post = (await onePost(db, id))!;
    if (!forSale(post.offer)) {
      await db.channelPost.update({ where: { id }, data: { status: 'SKIPPED' } });
      continue;
    }
    const { channel } = post;
    const image = post.offer.book.coverImageId ? await db.image.findUnique({ where: { id: post.offer.book.coverImageId } }) : null;
    try {
      const body = image && !image.telegramFileId ? await imageForChat(storage, image.id).catch(() => null) : null;
      const done = await sender.send(channel.chatId, {
        text: postText(texts, channel.lang, post), photo: image?.telegramFileId ? { fileId: image.telegramFileId } : body ? { body } : null, button: { text: texts.t(channel.lang, 'channel.buy'), url: url(id) },
      });
      if (image && !image.telegramFileId && done.fileId) await db.image.update({ where: { id: image.id }, data: { telegramFileId: done.fileId } });
      await db.channelPost.update({ where: { id }, data: { status: 'SENT', sentAt: now, chatId: channel.chatId, messageId: done.messageId, price: post.offer.salePrice ?? post.offer.price } });
      sent += 1;
    } catch (error) {
      const { error_code: code } = error as { error_code?: number };
      if (retryAfter(error) !== null) {
        await db.channelPost.update({ where: { id }, data: { status: 'QUEUED' } });
        return sent;
      }
      // Huquq yo'q: post navbatda qoladi, kanal qayta ulangach chiqadi. Boshqa xatoda bitta postgina to'xtaydi.
      const lost = code === 403 || (code === 400 && /chat not found|not enough rights|need administrator/i.test(String((error as Error).message)));
      await db.channelPost.update({ where: { id }, data: lost ? { status: 'QUEUED' } : { status: 'FAILED', error: String((error as Error).message ?? error).slice(0, 300) } });
      if (lost) await loseChannel(db, channel.chatId);
    }
  }
  const shown = await db.channelPost.findMany({ where: { status: 'SENT', messageId: { not: null }, sentAt: { gt: new Date(now.getTime() - 60 * DAY) }, channel: { lostAt: null } }, include: { ...postInclude, channel: true }, orderBy: { sentAt: 'desc' }, take: 2000 });
  for (const post of shown.filter((p) => forSale(p.offer) === p.soldOut).slice(0, 20)) {
    const soldOut = !post.soldOut;
    try {
      await sender.setButton(post.chatId!, post.messageId!, { text: texts.t(post.channel.lang, soldOut ? 'channel.soldOut' : 'channel.buy'), url: url(post.id) });
    } catch (error) {
      // 400: post kanaldan o'chirilgan, qayta urinilmaydi. Boshqa xatoda keyingi safar yana sinaladi.
      if ((error as { error_code?: number }).error_code !== 400) return sent;
    }
    await db.channelPost.update({ where: { id: post.id }, data: { soldOut } });
  }
  return sent;
}
