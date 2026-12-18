import type { Prisma, PrismaClient, Tx } from '@kb/db';
import { escapeHtml, type LangCode } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError, notFound } from './errors.ts';
import { imageForChat, requireOwnImages } from './images.ts';
import { enqueue, type Pace, retryAfter } from './outbox.ts';
import { checkTarget, inLang, localized, targetData } from './showcase.ts';
import { consumeTotp } from './staff.ts';
import type { Storage } from './storage.ts';
import type { Texts } from './texts.ts';

const DAY = 86_400_000;
/** Bir odamga 7 kunda ko'pi bilan shuncha reklama xabari. */
export const ADS_PER_WEEK = 2;
const BATCH = 20;
export const BOUGHT = ['recent', 'idle', 'never'] as const;

export interface Segment {
  region: string;
  lang: '' | LangCode;
  role: '' | 'buyer' | 'seller';
  category: string;
  /** recent: oxirgi 30 kunda olgan. idle: 60 kundan beri olmagan. never: hali olmagan. */
  bought: '' | (typeof BOUGHT)[number];
}
const live = { status: { notIn: ['REJECTED' as const, 'CANCELLED' as const] } };

/** Botni bloklagan, reklamani o'chirgan va botni hali ochmagan odamlar hech qachon kirmaydi. */
export function segmentWhere(s: Segment, now = Date.now()): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [{ ads: true, botBlockedAt: null, telegramId: { gt: 0n } }, s.lang ? { language: s.lang } : { language: { not: null } }];
  if (s.region) and.push({ addresses: { some: { region: s.region } } });
  if (s.role) and.push({ memberships: s.role === 'seller' ? { some: {} } : { none: {} } });
  if (s.category) and.push({ OR: [{ favorites: { some: { book: { categoryId: s.category } } } }, { orders: { some: { ...live, items: { some: { book: { categoryId: s.category } } } } } }] });
  if (s.bought === 'recent') and.push({ orders: { some: { ...live, createdAt: { gt: new Date(now - 30 * DAY) } } } });
  if (s.bought === 'idle') and.push({ orders: { some: live } }, { orders: { none: { ...live, createdAt: { gt: new Date(now - 60 * DAY) } } } });
  if (s.bought === 'never') and.push({ orders: { none: live } });
  return { AND: and };
}

export interface BroadcastInput {
  text: string;
  textRu: string;
  imageId: string | null;
  target: string;
  segment: Segment;
}

export async function saveBroadcast(db: PrismaClient, access: Access, id: string | null, input: BroadcastInput): Promise<string> {
  requirePermission(access, 'marketing.edit');
  if (input.text.trim().length < 5) throw new AppError('err.broadcastText');
  return db.$transaction(async (tx) => {
    const old = id ? await tx.broadcast.findUnique({ where: { id } }) : null;
    if (id && !old) throw notFound();
    if (old && old.status !== 'DRAFT') throw new AppError('err.broadcastState', {}, 409);
    if (input.imageId && input.imageId !== old?.imageId) await requireOwnImages(tx, access.user.id, [input.imageId]);
    // Matn o'zgarsa, sinov xabari yana yuborilishi kerak.
    const data = { text: { ...localized(input.text, input.textRu) }, imageId: input.imageId, target: await checkTarget(tx, input.target), segment: { ...input.segment }, testedAt: null };
    return (id ? await tx.broadcast.update({ where: { id }, data }) : await tx.broadcast.create({ data: { ...data, createdById: access.user.id } })).id;
  });
}

const counts = async (db: Tx, ids: string[]) => {
  const rows = await db.broadcastRecipient.groupBy({ by: ['broadcastId', 'status'], where: { broadcastId: { in: ids } }, _count: true });
  return (id: string) => {
    const of = (...s: string[]) => rows.filter((r) => r.broadcastId === id && s.includes(r.status)).reduce((sum, r) => sum + r._count, 0);
    return { sent: of('SENT'), skipped: of('SKIPPED'), failed: of('FAILED'), left: of('PENDING', 'SENDING') };
  };
};
export async function listBroadcasts(db: Tx, access: Access, page: number, size: number) {
  requirePermission(access, 'marketing.edit');
  const [rows, total] = await Promise.all([db.broadcast.findMany({ orderBy: { createdAt: 'desc' }, skip: page * size, take: size }), db.broadcast.count()]);
  const of = await counts(db, rows.map((r) => r.id));
  return { items: rows.map((r) => ({ ...r, ...of(r.id) })), total };
}
export async function getBroadcast(db: Tx, access: Access, id: string) {
  requirePermission(access, 'marketing.edit');
  const row = await db.broadcast.findUnique({ where: { id } });
  if (!row) throw notFound();
  const audience = row.status === 'DRAFT' ? await db.user.count({ where: segmentWhere(row.segment as unknown as Segment) }) : row.total;
  return { ...row, ...(await counts(db, [id]))(id), audience };
}
export async function removeBroadcast(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  const { count } = await db.broadcast.deleteMany({ where: { id, status: 'DRAFT' } });
  if (!count) throw new AppError('err.broadcastState', {}, 409);
}

export interface AdMessage {
  text: string;
  photo: { fileId: string } | { body: Buffer } | null;
  buttons: { text: string; data: string }[];
}
/** Telegramga yuborilgan rasmning file_id si qaytadi: keyingi odamga rasm qayta yuklanmaydi. */
export type SendAd = (telegramId: bigint, message: AdMessage) => Promise<string | undefined>;

type Row = { id: string; text: Prisma.JsonValue; imageId: string | null; target: string };
async function adMaker(db: PrismaClient, texts: Texts, storage: Storage, row: Row) {
  let image = row.imageId ? await db.image.findUnique({ where: { id: row.imageId } }) : null;
  const body = image && !image.telegramFileId ? await imageForChat(storage, image.id).catch(() => null) : null;
  const data = targetData(row.target);
  return {
    make: (lang: LangCode): AdMessage => ({
      text: escapeHtml(inLang(row.text, lang)), photo: image?.telegramFileId ? { fileId: image.telegramFileId } : body ? { body } : null,
      buttons: [...(data ? [{ text: texts.t(lang, 'ads.open'), data }] : []), { text: texts.t(lang, 'ads.off'), data: 'ads:off' }],
    }),
    remember: async (fileId?: string) => {
      if (fileId && image && !image.telegramFileId) image = await db.image.update({ where: { id: image.id }, data: { telegramFileId: fileId } });
    },
  };
}

/** Avval o'ziga. Xabar odamlarga qanday borsa, aynan shunday keladi. */
export async function testBroadcast(db: PrismaClient, access: Access, texts: Texts, storage: Storage, send: SendAd, id: string): Promise<void> {
  const row = await getBroadcast(db, access, id);
  if (row.status !== 'DRAFT') throw new AppError('err.broadcastState', {}, 409);
  const ad = await adMaker(db, texts, storage, row);
  await ad.remember(await send(access.user.telegramId, ad.make(access.user.language ?? 'uz')));
  // Sinov paytida matn o'zgartirilgan bo'lsa, yangi matn sinovdan o'tgan hisoblanmaydi.
  await db.broadcast.updateMany({ where: { id, text: { equals: row.text as Prisma.InputJsonValue }, imageId: row.imageId, target: row.target }, data: { testedAt: new Date() } });
}

/** Ommaviy xabar: sinovdan o'tgan, odam soni ko'rilgan va ikki bosqichli kod bilan tasdiqlangan bo'lishi shart. To'xtatilgani davom ettiriladi. */
export async function startBroadcast(db: PrismaClient, access: Access, key: Buffer, id: string, code: string): Promise<void> {
  const row = await getBroadcast(db, access, id);
  if (row.status !== 'DRAFT' && row.status !== 'STOPPED') throw new AppError('err.broadcastState', {}, 409);
  if (!row.testedAt) throw new AppError('err.broadcastTest');
  if (row.status === 'DRAFT' && !row.audience) throw new AppError('err.broadcastNobody');
  await consumeTotp(db, access.user.id, key, code);
  await db.$transaction(async (tx) => {
    const { count } = await tx.broadcast.updateMany({ where: { id, status: row.status, testedAt: { not: null } }, data: { status: 'RUNNING', finishedAt: null, ...(row.status === 'DRAFT' ? { startedAt: new Date() } : {}) } });
    if (!count) throw new AppError('err.broadcastState', {}, 409);
    let { total } = row;
    if (row.status === 'DRAFT') {
      const users = await tx.user.findMany({ where: segmentWhere(row.segment as unknown as Segment), select: { id: true } });
      total = users.length;
      for (let at = 0; at < total; at += 5000) await tx.broadcastRecipient.createMany({ data: users.slice(at, at + 5000).map((u) => ({ broadcastId: id, userId: u.id })) });
      await tx.broadcast.update({ where: { id }, data: { total } });
    }
    await audit(tx, { actorId: access.user.id, action: row.status === 'DRAFT' ? 'broadcast.start' : 'broadcast.resume', entity: 'broadcast', entityId: id, after: { total, segment: row.segment, text: inLang(row.text, 'uz').slice(0, 500) } as Prisma.InputJsonValue });
  }, { timeout: 60_000 });
}

export async function stopBroadcast(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  const { count } = await db.broadcast.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'STOPPED' } });
  if (!count) throw new AppError('err.broadcastState', {}, 409);
  await audit(db, { actorId: access.user.id, action: 'broadcast.stop', entity: 'broadcast', entityId: id });
}

/** Reklama kunduzi boradi. */
export const adHours = (now: Date) => {
  const hour = (now.getUTCHours() + 5) % 24;
  return hour >= 9 && hour < 21;
};

/**
 * Bitta bo'lak: ko'pi bilan 20 odam. Har xabardan oldin holat o'qiladi, shuning uchun to'xtatish darhol ishlaydi.
 * Qator yuborishdan oldin belgilanadi: worker o'chib qolsa, odam reklamani ikki marta olmaydi.
 */
export async function processBroadcast(db: PrismaClient, texts: Texts, storage: Storage, send: SendAd, pace: Pace, now = () => new Date()): Promise<boolean> {
  if (pace.held || !adHours(now())) return false;
  const row = await db.broadcast.findFirst({ where: { status: 'RUNNING' }, orderBy: { startedAt: 'asc' } });
  if (!row) return false;
  const where = { broadcastId: row.id };
  await db.broadcastRecipient.updateMany({ where: { ...where, status: 'SENDING', at: { lt: new Date(now().getTime() - 10 * 60_000) } }, data: { status: 'FAILED' } });
  const claimed = await db.$queryRaw<{ id: string }[]>`
    UPDATE broadcast_recipients SET status = 'SENDING', at = ${now()} WHERE broadcast_id = ${row.id}::uuid AND user_id IN (
      SELECT user_id FROM broadcast_recipients WHERE broadcast_id = ${row.id}::uuid AND status = 'PENDING' ORDER BY user_id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING user_id AS id`;
  if (!claimed.length) {
    if (await db.broadcastRecipient.count({ where: { ...where, status: 'SENDING' } })) return false;
    const { count } = await db.broadcast.updateMany({ where: { id: row.id, status: 'RUNNING' }, data: { status: 'DONE', finishedAt: now() } });
    const { sent, skipped, failed } = (await counts(db, [row.id]))(row.id);
    if (count) await enqueue(db, [row.createdById], { key: 'notify.broadcastDone', params: { sent, skipped, failed } });
    return true;
  }
  await texts.load();
  const ids = claimed.map((c) => c.id);
  const [users, recent, ad] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } } }),
    db.broadcastRecipient.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'SENT', at: { gt: new Date(now().getTime() - 7 * DAY) } }, _count: true }),
    adMaker(db, texts, storage, row),
  ]);
  const mark = async (userIds: string[], status: 'PENDING' | 'SENT' | 'SKIPPED' | 'FAILED') => {
    if (userIds.length) await db.broadcastRecipient.updateMany({ where: { ...where, userId: { in: userIds } }, data: { status, at: status === 'SENT' ? now() : null } });
  };
  const full = new Set(recent.filter((r) => r._count >= ADS_PER_WEEK).map((r) => r.userId));
  const skip = new Set(users.filter((u) => !u.ads || u.botBlockedAt || full.has(u.id)).map((u) => u.id));
  await mark([...skip], 'SKIPPED');
  const list = users.filter((u) => !skip.has(u.id));
  for (const [i, user] of list.entries()) {
    const rest = () => mark(list.slice(i).map((u) => u.id), 'PENDING');
    // Avval navbat kutiladi, keyin holat o'qiladi: kutish paytida bosilgan "To'xtatish" ham hisobga olinadi.
    await pace.turn();
    if (!(await db.broadcast.count({ where: { id: row.id, status: 'RUNNING' } }))) {
      await rest();
      return true;
    }
    try {
      await ad.remember(await send(user.telegramId, ad.make(user.language ?? 'uz')));
      await mark([user.id], 'SENT');
    } catch (error) {
      const seconds = retryAfter(error);
      if (seconds !== null) {
        pace.hold(seconds);
        await rest();
        return true;
      }
      await mark([user.id], 'FAILED');
      if ((error as { error_code?: number }).error_code === 403) await db.user.update({ where: { id: user.id }, data: { botBlockedAt: now() } });
    }
  }
  return true;
}

export const setAds = (db: Tx, userId: string, ads: boolean) => db.user.update({ where: { id: userId }, data: { ads } });
export const setPriceAlerts = (db: Tx, userId: string, priceAlerts: boolean) => db.user.update({ where: { id: userId }, data: { priceAlerts } });
