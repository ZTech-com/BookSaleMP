import type { BookStatus, Category, Prisma, PrismaClient, Tx } from '@kb/db';
import type { LangCode, TextKey } from '@kb/i18n';
import { type Access, requirePermission, staffWith } from './access.ts';
import { audit } from './audit.ts';
import { bookById, bookInclude, type BookInput, refreshSearch, updateBook } from './books.ts';
import { searchTokens } from './catalog.ts';
import { AppError, notFound } from './errors.ts';
import { requireOwnImages } from './images.ts';
import { setQuantity } from './offers.ts';
import { enqueue } from './outbox.ts';
import { searchKey } from './search-key.ts';
import { checkNote } from './shops.ts';

export const BLOCK_CODES = ['wrong_info', 'pirated', 'banned', 'religious', 'other'] as const;
export type BlockCode = (typeof BLOCK_CODES)[number];
export const isBlockCode = (v: string): v is BlockCode => (BLOCK_CODES as readonly string[]).includes(v);
export const blockKey = (code: string) => `block.${code}` as TextKey;
export const blockReason = (book: { statusCode: string | null; statusNote: string | null }): string | { t: TextKey } =>
  book.statusNote ?? { t: blockKey(book.statusCode ?? 'other') };

export async function listBooks(db: Tx, access: Access, filter: { status?: BookStatus | undefined; q?: string | undefined }, page: number, size: number) {
  requirePermission(access, 'books.review');
  const where: Prisma.BookWhereInput = {
    ...(filter.status ? { status: filter.status } : {}), AND: searchTokens(filter.q ?? '').map((token) => ({ searchText: { contains: token } })),
  };
  const [items, total] = await Promise.all([
    db.book.findMany({
      where, include: { ...bookInclude, _count: { select: { complaints: { where: { closedAt: null } } } } },
      orderBy: [{ createdAt: filter.status === 'PENDING' ? 'asc' : 'desc' }, { id: 'asc' }], skip: page * size, take: size,
    }),
    db.book.count({ where }),
  ]);
  return { items, total };
}

export async function bookDetails(db: Tx, access: Access, id: string) {
  requirePermission(access, 'books.review');
  const book = await bookById(db, id);
  const [offers, complaints, shop, twins] = await Promise.all([
    db.offer.findMany({
      where: { bookId: book.id, archivedAt: null }, include: { shop: true, images: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'asc' }, take: 100,
    }),
    db.complaint.findMany({ where: { bookId: book.id, closedAt: null }, orderBy: { createdAt: 'asc' }, take: 50 }),
    book.createdByShop ? db.shop.findUnique({ where: { id: book.createdByShop } }) : null,
    db.book.findMany({ where: { titleKey: book.titleKey, id: { not: book.id }, status: { in: ['ACTIVE', 'PENDING'] } }, include: bookInclude, take: 10 }),
  ]);
  return { book, offers, complaints, shop, twins };
}

/** Kitobga aloqador do'konlar: kartani ochgani va hozir sotayotganlari. */
async function ownersOf(tx: Tx, bookId: string, createdByShop: string | null): Promise<(string | null)[]> {
  const shops = await tx.shop.findMany({
    where: { OR: [{ offers: { some: { bookId, archivedAt: null } } }, ...(createdByShop ? [{ id: createdByShop }] : [])] }, select: { ownerId: true },
  });
  return [...new Set(shops.map((s) => s.ownerId))];
}

/** Bir nechta kartani birdan tasdiqlaydi. Boshqa xodim ulgurganlari o'tkazib yuboriladi. */
export async function approveBooks(db: PrismaClient, access: Access, ids: string[]): Promise<number> {
  requirePermission(access, 'books.review');
  return db.$transaction(async (tx) => {
    const perShop = new Map<string, number>();
    let approved = 0;
    for (const id of [...new Set(ids)].sort()) {
      const { count } = await tx.book.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'ACTIVE', statusCode: null, statusNote: null } });
      if (!count) continue;
      approved += 1;
      const { createdByShop } = await tx.book.findUniqueOrThrow({ where: { id } });
      if (createdByShop) perShop.set(createdByShop, (perShop.get(createdByShop) ?? 0) + 1);
      await audit(tx, { actorId: access.user.id, action: 'book.approve', entity: 'book', entityId: id, before: { status: 'PENDING' }, after: { status: 'ACTIVE' } });
    }
    for (const [shopId, count] of perShop) {
      const shop = await tx.shop.findUniqueOrThrow({ where: { id: shopId } });
      await enqueue(tx, [shop.ownerId], { key: 'notify.booksApproved', params: { count } });
    }
    return approved;
  }, { timeout: 30_000 });
}

/** Kitob barcha do'konlarda birdaniga yashiriladi. Takliflar o'chmaydi: qayta ochilsa, joyida turadi. */
export async function blockBook(db: PrismaClient, access: Access, id: string, code: BlockCode, note = ''): Promise<void> {
  requirePermission(access, 'books.review');
  const statusNote = code === 'other' || note.trim() ? checkNote(note) : null;
  await db.$transaction(async (tx) => {
    const { count } = await tx.book.updateMany({ where: { id, status: { in: ['PENDING', 'ACTIVE'] } }, data: { status: 'BLOCKED', statusCode: code, statusNote } });
    const book = await tx.book.findUnique({ where: { id } });
    if (!book) throw notFound();
    if (!count) throw new AppError('err.bookChanged', {}, 409);
    await tx.complaint.updateMany({ where: { bookId: id, closedAt: null }, data: { closedAt: new Date() } });
    await audit(tx, {
      actorId: access.user.id, action: 'book.block', entity: 'book', entityId: id, after: { status: 'BLOCKED' }, reason: [code, statusNote].filter(Boolean).join(': '),
    });
    await enqueue(tx, await ownersOf(tx, id, book.createdByShop), {
      key: 'notify.bookBlocked', params: { title: book.title, reason: blockReason({ statusCode: code, statusNote }) },
    });
  });
}

export async function unblockBook(db: PrismaClient, access: Access, id: string): Promise<void> {
  requirePermission(access, 'books.review');
  await db.$transaction(async (tx) => {
    const { count } = await tx.book.updateMany({ where: { id, status: 'BLOCKED' }, data: { status: 'ACTIVE', statusCode: null, statusNote: null } });
    if (!count) throw new AppError('err.bookChanged', {}, 409);
    await audit(tx, { actorId: access.user.id, action: 'book.unblock', entity: 'book', entityId: id, before: { status: 'BLOCKED' }, after: { status: 'ACTIVE' } });
  });
}

export async function editBook(db: PrismaClient, access: Access, id: string, input: BookInput): Promise<void> {
  requirePermission(access, 'books.edit');
  await db.$transaction(async (tx) => {
    const before = await tx.book.findUnique({ where: { id }, include: bookInclude });
    if (!before || before.status === 'MERGED') throw notFound();
    if (input.coverImageId && input.coverImageId !== before.coverImageId) {
      const fromOffer = await tx.offerImage.count({ where: { imageId: input.coverImageId, offer: { bookId: id } } });
      if (!fromOffer) await requireOwnImages(tx, access.user.id, [input.coverImageId]);
    }
    await updateBook(tx, id, input);
    const brief = (b: { title: string; authors: string[]; barcode?: string | null | undefined; categoryId: string }) =>
      ({ title: b.title, authors: b.authors, barcode: b.barcode ?? null, categoryId: b.categoryId });
    await audit(tx, {
      actorId: access.user.id, action: 'book.edit', entity: 'book', entityId: id,
      before: brief({ ...before, authors: before.authors.map((a) => a.author.name) }), after: brief(input),
    });
  });
}

/** Dublikat karta asosiysiga qo'shiladi: takliflar, sevimlilar va shikoyatlar ko'chadi, eski nomi va havolasi ishlashda davom etadi. */
export async function mergeBooks(db: PrismaClient, access: Access, fromId: string, intoId: string): Promise<void> {
  requirePermission(access, 'books.edit');
  if (fromId === intoId) throw new AppError('err.mergeSame');
  const actorId = access.user.id;
  await db.$transaction(async (tx) => {
    for (const id of [fromId, intoId].sort()) await tx.$queryRaw`SELECT id FROM books WHERE id = ${id}::uuid FOR UPDATE`;
    const from = await tx.book.findUnique({ where: { id: fromId }, include: { aliases: true } });
    const into = await tx.book.findUnique({ where: { id: intoId } });
    if (!from || !into) throw notFound();
    if (into.status !== 'ACTIVE' || !['ACTIVE', 'PENDING'].includes(from.status)) throw new AppError('err.mergeStatus');

    const offers = await tx.offer.findMany({ where: { bookId: fromId }, orderBy: { id: 'asc' } });
    for (const offer of offers) {
      const same = offer.condition === 'NEW' && !offer.archivedAt
        ? await tx.offer.findFirst({ where: { shopId: offer.shopId, bookId: intoId, condition: 'NEW', archivedAt: null } }) : null;
      if (same) {
        // Do'kon ikkala kartada ham sotgan: qoldiq bitta taklifga yig'iladi, narx asosiy kartadagisi qoladi.
        await setQuantity(tx, offer.id, offer.shopId, 0, 'MERGE', actorId);
        await setQuantity(tx, same.id, offer.shopId, same.quantity + offer.quantity, 'MERGE', actorId);
      }
      await tx.offer.update({ where: { id: offer.id }, data: { bookId: intoId, ...(same ? { archivedAt: new Date() } : {}) } });
    }
    await tx.$executeRaw`INSERT INTO favorites (user_id, book_id, created_at)
      SELECT user_id, ${intoId}::uuid, created_at FROM favorites WHERE book_id = ${fromId}::uuid ON CONFLICT DO NOTHING`;
    await tx.favorite.deleteMany({ where: { bookId: fromId } });
    await tx.complaint.updateMany({ where: { bookId: fromId }, data: { bookId: intoId } });
    await tx.book.updateMany({ where: { mergedIntoId: fromId }, data: { mergedIntoId: intoId } });
    const aliases = [{ key: from.titleKey, name: from.title }, ...from.aliases].filter((a) => a.key !== into.titleKey);
    await tx.bookAlias.createMany({ data: aliases.map(({ key, name }) => ({ bookId: intoId, key, name })), skipDuplicates: true });
    await tx.book.update({ where: { id: fromId }, data: { status: 'MERGED', mergedIntoId: intoId, ...(into.barcode ? {} : { barcode: null }) } });
    await tx.book.update({
      where: { id: intoId },
      data: { ...(into.barcode ? {} : { barcode: from.barcode }), coverImageId: into.coverImageId ?? from.coverImageId, description: into.description ?? from.description },
    });
    await refreshSearch(tx, intoId);
    await audit(tx, { actorId, action: 'book.merge', entity: 'book', entityId: intoId, after: { from: fromId, title: from.title, offers: offers.length } });
  }, { timeout: 30_000 });
}

export async function closeComplaints(db: PrismaClient, access: Access, bookId: string): Promise<void> {
  requirePermission(access, 'books.review');
  await db.$transaction(async (tx) => {
    const { count } = await tx.complaint.updateMany({ where: { bookId, closedAt: null }, data: { closedAt: new Date() } });
    if (count) await audit(tx, { actorId: access.user.id, action: 'complaint.close', entity: 'book', entityId: bookId, after: { count } });
  });
}

/** Ochiq shikoyati bor kitoblar, eng eski shikoyatdan boshlab. */
export async function complainedBooks(db: Tx, access: Access, page: number, size: number) {
  requirePermission(access, 'books.review');
  const [groups, all] = await Promise.all([
    db.complaint.groupBy({
      by: ['bookId'], where: { closedAt: null }, _count: true, _min: { createdAt: true }, orderBy: { _min: { createdAt: 'asc' } }, skip: page * size, take: size,
    }),
    db.complaint.groupBy({ by: ['bookId'], where: { closedAt: null } }),
  ]);
  const titles = new Map((await db.book.findMany({ where: { id: { in: groups.map((g) => g.bookId) } }, select: { id: true, title: true } })).map((b) => [b.id, b.title]));
  return { items: groups.map((g) => ({ id: g.bookId, title: titles.get(g.bookId) ?? '', count: g._count, since: g._min.createdAt! })), total: all.length };
}

export async function allCategories(db: Tx, access: Access): Promise<Category[]> {
  requirePermission(access, 'books.review');
  return db.category.findMany({ orderBy: { sort: 'asc' } });
}

export async function saveCategory(
  db: PrismaClient, access: Access, id: string, data: { name: Record<LangCode, string>; enabled: boolean; sort: number },
): Promise<void> {
  requirePermission(access, 'books.edit');
  if (id === 'religious' && data.enabled) throw new AppError('err.religiousClosed');
  await db.$transaction(async (tx) => {
    const before = await tx.category.findUnique({ where: { id } });
    if (!before) throw notFound();
    await tx.category.update({ where: { id }, data });
    await audit(tx, {
      actorId: access.user.id, action: 'category.edit', entity: 'category', entityId: id,
      before: { name: before.name, enabled: before.enabled, sort: before.sort }, after: data,
    });
  });
}

export const NAME_KINDS = ['authors', 'publishers'] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export async function listNames(db: Tx, access: Access, kind: NameKind, q: string, page: number, size: number) {
  requirePermission(access, 'books.edit');
  const where = { key: { contains: searchKey(q) } };
  const args = { where, orderBy: { key: 'asc' as const }, skip: page * size, take: size, include: { _count: { select: { books: true } } } };
  const [items, total] = kind === 'authors'
    ? await Promise.all([db.author.findMany(args), db.author.count({ where })])
    : await Promise.all([db.publisher.findMany(args), db.publisher.count({ where })]);
  return { items: items.map((i) => ({ id: i.id, name: i.name, books: i._count.books })), total };
}

/** Nomni tuzatadi. Shunday nom allaqachon bo'lsa, ikkisi birlashadi. */
export async function renameName(db: PrismaClient, access: Access, kind: NameKind, id: string, value: string): Promise<void> {
  requirePermission(access, 'books.edit');
  const name = value.replace(/\s+/g, ' ').trim();
  const key = searchKey(name);
  if (!key || name.length > 100) throw new AppError('err.bookAuthor');
  const isAuthor = kind === 'authors';
  await db.$transaction(async (tx) => {
    const before = isAuthor ? await tx.author.findUnique({ where: { id } }) : await tx.publisher.findUnique({ where: { id } });
    if (!before) throw notFound();
    const same = isAuthor ? await tx.author.findUnique({ where: { key } }) : await tx.publisher.findUnique({ where: { key } });
    const merge = same !== null && same.id !== id;
    const books = isAuthor
      ? (await tx.bookAuthor.findMany({ where: { authorId: id } })).map((b) => b.bookId)
      : (await tx.book.findMany({ where: { publisherId: id }, select: { id: true } })).map((b) => b.id);
    if (isAuthor && merge) {
      await tx.$executeRaw`INSERT INTO book_authors (book_id, author_id, position)
        SELECT book_id, ${same.id}::uuid, position FROM book_authors WHERE author_id = ${id}::uuid ON CONFLICT DO NOTHING`;
      await tx.bookAuthor.deleteMany({ where: { authorId: id } });
      await tx.author.delete({ where: { id } });
    } else if (isAuthor) await tx.author.update({ where: { id }, data: { name, key } });
    else if (merge) {
      await tx.book.updateMany({ where: { publisherId: id }, data: { publisherId: same.id } });
      await tx.publisher.delete({ where: { id } });
    } else await tx.publisher.update({ where: { id }, data: { name, key } });
    for (const bookId of books) await refreshSearch(tx, bookId);
    await audit(tx, { actorId: access.user.id, action: merge ? 'name.merge' : 'name.edit', entity: kind, entityId: merge ? same.id : id, before: before.name, after: name });
  }, { timeout: 60_000 });
}

/** Yangi kitoblar haqida moderatorlarga kunduzi ko'pi bilan soatiga bitta xabar. Har kitob uchun alohida yuborilmaydi. */
export async function moderationDigest(db: PrismaClient, now = new Date()): Promise<void> {
  const hour = (now.getUTCHours() + 5) % 24;
  if (hour < 9 || hour >= 21) return;
  const name = 'moderation-digest';
  const since = (await db.heartbeat.findUnique({ where: { name } }))?.at ?? new Date(0);
  const [fresh, count] = await Promise.all([
    db.book.count({ where: { status: 'PENDING', updatedAt: { gt: since } } }), db.book.count({ where: { status: 'PENDING' } }),
  ]);
  if (!fresh) return;
  await db.$transaction(async (tx) => {
    await tx.heartbeat.upsert({ where: { name }, create: { name, at: now }, update: { at: now } });
    await enqueue(tx, await staffWith(tx, 'books.review'), { key: 'notify.pendingBooks', params: { count }, buttons: [{ key: 'notify.openBooks', data: 'a:bks:0' }] });
  });
}
