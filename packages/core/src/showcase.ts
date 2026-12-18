import type { Prisma, PrismaClient, Tx } from '@kb/db';
import { type LangCode, latinToCyrillic } from '@kb/i18n';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { searchBooks } from './catalog.ts';
import { AppError, notFound } from './errors.ts';
import { requireOwnImages } from './images.ts';

/** Superadmin yozgan matn uch tilda: kirill o'zi chiqadi, havola va @nom o'zgarmaydi. Ruscha yozilmasa, o'zbekchasi turadi. */
export type Localized = Record<LangCode, string>;
export function localized(uz: string, ru = ''): Localized {
  const text = uz.trim();
  const cy = text.split(/(https?:\/\/\S+|[@#]\w+|\S+\.(?:uz|com|me)\S*)/).map((part, i) => (i % 2 ? part : latinToCyrillic(part))).join('');
  return { uz: text, cy, ru: ru.trim() || text };
}
export const inLang = (value: Prisma.JsonValue, lang: LangCode) => (value as unknown as Localized)[lang];

const KINDS = ['book', 'shop', 'collection'] as const;
export type TargetKind = (typeof KINDS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function readTarget(target: string): { kind: TargetKind; id: string } | null {
  const [kind, id = ''] = target.split(':');
  return (KINDS as readonly string[]).includes(kind!) && UUID.test(id) ? { kind: kind as TargetKind, id } : null;
}
const BOT: Record<TargetKind, string> = { book: 'b:bk', shop: 'b:shop', collection: 'b:col' };
/** Chatdagi tugma qaysi sahifani ochadi. */
export const targetData = (target: string) => {
  const at = readTarget(target);
  return at && `${BOT[at.kind]}:${at.id}`;
};

/** Havola faqat bor sahifaga qo'yiladi. */
export async function checkTarget(db: Tx, target: string): Promise<string> {
  if (!target) return '';
  const at = readTarget(target);
  const found = at && (at.kind === 'book' ? await db.book.count({ where: { id: at.id, status: 'ACTIVE' } }) : at.kind === 'shop' ? await db.shop.count({ where: { id: at.id, status: 'APPROVED' } }) : await db.collection.count({ where: { id: at.id } }));
  if (!found) throw new AppError('err.target');
  return target;
}

/** Sahifa nomi: boshqaruvda ID o'rniga ko'rsatiladi. */
export async function targetNames(db: Tx, targets: string[], lang: LangCode): Promise<Map<string, string>> {
  const at = targets.flatMap((x) => readTarget(x) ?? []);
  const ids = (kind: TargetKind) => ({ id: { in: at.filter((x) => x.kind === kind).map((x) => x.id) } });
  const [books, shops, collections] = await Promise.all([
    db.book.findMany({ where: ids('book'), select: { id: true, title: true } }), db.shop.findMany({ where: ids('shop'), select: { id: true, name: true } }), db.collection.findMany({ where: ids('collection') }),
  ]);
  return new Map([...books.map((b) => [`book:${b.id}`, b.title] as const), ...shops.map((s) => [`shop:${s.id}`, s.name] as const), ...collections.map((c) => [`collection:${c.id}`, inLang(c.title, lang)] as const)]);
}

/** Havola tanlash uchun: kitob, do'kon va to'plam nomi bo'yicha. */
export async function findTargets(db: PrismaClient, access: Access, q: string, lang: LangCode): Promise<{ target: string; name: string }[]> {
  requirePermission(access, 'marketing.edit');
  const text = q.trim();
  if (text.length < 2) return [];
  const [books, shops, collections] = await Promise.all([
    searchBooks(db, { q: text }, 0, 8), db.shop.findMany({ where: { status: 'APPROVED', name: { contains: text, mode: 'insensitive' } }, take: 5 }), db.collection.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
  ]);
  return [
    ...collections.map((c) => ({ target: `collection:${c.id}`, name: inLang(c.title, lang) })).filter((c) => c.name.toLowerCase().includes(text.toLowerCase())).slice(0, 5),
    ...shops.map((s) => ({ target: `shop:${s.id}`, name: s.name })), ...books.items.map((x) => ({ target: `book:${x.id}`, name: x.title })),
  ];
}

const order = [{ sort: 'asc' as const }, { id: 'desc' as const }];
/** Bosh sahifa: bannerlar va ichida sotuvdagi kitobi bor to'plamlar. */
export async function storefront(db: Tx, lang: LangCode) {
  const [banners, collections] = await Promise.all([
    db.banner.findMany({ where: { enabled: true, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }, orderBy: order, take: 10 }),
    db.collection.findMany({
      where: { enabled: true, books: { some: { book: { status: 'ACTIVE', category: { enabled: true }, offers: { some: { status: 'ACTIVE', archivedAt: null, quantity: { gt: 0 }, shop: { status: 'APPROVED' } } } } } } }, orderBy: order, take: 12,
    }),
  ]);
  return {
    banners: banners.map((b) => ({ id: b.id, title: inLang(b.title, lang), imageId: b.imageId, target: b.target, ad: b.ad })), collections: collections.map((c) => ({ id: c.id, title: inLang(c.title, lang) })),
  };
}

export async function publicCollection(db: Tx, id: string, lang: LangCode) {
  const collection = await db.collection.findFirst({ where: { id, enabled: true } });
  if (!collection) throw notFound();
  return { id, title: inLang(collection.title, lang) };
}

// ---------- Boshqaruv ----------

const checkTitle = (title: string) => {
  if (title.trim().length < 2) throw new AppError('err.titleShort');
};

export async function adminBanners(db: Tx, access: Access) {
  requirePermission(access, 'marketing.edit');
  return db.banner.findMany({ orderBy: order, take: 100 });
}
export interface BannerInput {
  title: string;
  titleRu: string;
  imageId: string;
  target: string;
  ad: boolean;
  enabled: boolean;
  sort: number;
  endsAt: Date | null;
}
export async function saveBanner(db: PrismaClient, access: Access, id: string | null, input: BannerInput): Promise<void> {
  requirePermission(access, 'marketing.edit');
  checkTitle(input.title);
  const { title, titleRu, ...rest } = input;
  await db.$transaction(async (tx) => {
    const old = id ? await tx.banner.findUnique({ where: { id } }) : null;
    if (id && !old) throw notFound();
    if (old?.imageId !== input.imageId) await requireOwnImages(tx, access.user.id, [input.imageId]);
    const data = { ...rest, target: await checkTarget(tx, input.target), title: localized(title, titleRu) };
    const row = id ? await tx.banner.update({ where: { id }, data }) : await tx.banner.create({ data });
    await audit(tx, { actorId: access.user.id, action: 'banner.save', entity: 'banner', entityId: row.id, after: { title, enabled: input.enabled, ad: input.ad, target: input.target } });
  });
}
export async function removeBanner(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  const { count } = await db.banner.deleteMany({ where: { id } });
  if (!count) throw notFound();
  await audit(db, { actorId: access.user.id, action: 'banner.remove', entity: 'banner', entityId: id });
}

export async function adminCollections(db: Tx, access: Access) {
  requirePermission(access, 'marketing.edit');
  return db.collection.findMany({ include: { books: { include: { book: { select: { id: true, title: true } } }, orderBy: { position: 'asc' } } }, orderBy: order, take: 100 });
}
export interface CollectionInput {
  title: string;
  titleRu: string;
  enabled: boolean;
  sort: number;
  bookIds: string[];
}
export async function saveCollection(db: PrismaClient, access: Access, id: string | null, input: CollectionInput): Promise<void> {
  requirePermission(access, 'marketing.edit');
  checkTitle(input.title);
  const bookIds = [...new Set(input.bookIds)];
  await db.$transaction(async (tx) => {
    if (id && !(await tx.collection.count({ where: { id } }))) throw notFound();
    if ((await tx.book.count({ where: { id: { in: bookIds }, status: 'ACTIVE' } })) !== bookIds.length) throw new AppError('err.target');
    const data = { title: localized(input.title, input.titleRu), enabled: input.enabled, sort: input.sort };
    const row = id ? await tx.collection.update({ where: { id }, data }) : await tx.collection.create({ data });
    await tx.collectionBook.deleteMany({ where: { collectionId: row.id } });
    await tx.collectionBook.createMany({ data: bookIds.map((bookId, position) => ({ collectionId: row.id, bookId, position })) });
    await audit(tx, { actorId: access.user.id, action: 'collection.save', entity: 'collection', entityId: row.id, after: { title: input.title, enabled: input.enabled, books: bookIds.length } });
  });
}
export async function removeCollection(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'marketing.edit');
  const { count } = await db.collection.deleteMany({ where: { id } });
  if (!count) throw notFound();
  await audit(db, { actorId: access.user.id, action: 'collection.remove', entity: 'collection', entityId: id });
}

// ---------- Reklama havolalari ----------

/** Havola ochilgani sanaladi va kerakli sahifa qaytadi. Ro'yxatda yo'q kod ham odamning manbasi bo'lib yoziladi. */
export async function openSource(db: Tx, code: string): Promise<string> {
  const [row] = await db.trafficSource.updateManyAndReturn({ where: { code }, data: { clicks: { increment: 1 } } });
  return row?.target ?? '';
}
export async function createSource(db: PrismaClient, access: Access, input: { code: string; name: string; target: string }): Promise<void> {
  requirePermission(access, 'marketing.edit');
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(code)) throw new AppError('err.sourceCode');
  checkTitle(input.name);
  if (await db.trafficSource.count({ where: { code } })) throw new AppError('err.promoTaken');
  const row = await db.trafficSource.create({ data: { code, name: input.name.trim(), target: await checkTarget(db, input.target) } });
  await audit(db, { actorId: access.user.id, action: 'source.create', entity: 'source', entityId: row.id, after: { code, name: row.name } });
}
export async function listSources(db: Tx, access: Access) {
  requirePermission(access, 'marketing.edit');
  const [sources, stats] = await Promise.all([
    db.trafficSource.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    db.$queryRaw<{ code: string; users: number; buyers: number; orders: number; turnover: bigint }[]>`
      SELECT u.traffic_source AS code, count(DISTINCT u.id)::int AS users, count(DISTINCT o.user_id)::int AS buyers, count(o.id)::int AS orders, coalesce(sum(o.total), 0)::bigint AS turnover
      FROM users u LEFT JOIN orders o ON o.user_id = u.id AND o.status NOT IN ('REJECTED', 'CANCELLED', 'NOT_TAKEN', 'REFUNDED')
      WHERE u.traffic_source IS NOT NULL GROUP BY 1`,
  ]);
  return sources.map((s) => ({ ...s, ...(stats.find((x) => x.code === s.code) ?? { users: 0, buyers: 0, orders: 0, turnover: 0n }) }));
}
