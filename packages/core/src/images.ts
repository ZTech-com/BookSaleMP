import sharp from 'sharp';
import type { Image, Prisma, PrismaClient, Tx } from '@kb/db';
import { AppError } from './errors.ts';
import { MAX_FILE_SIZE } from './files.ts';
import type { Storage } from './storage.ts';

export const IMAGE_SIZES = { s: 200, m: 480, l: 1200 } as const;
export type ImageSize = keyof typeof IMAGE_SIZES;
export const imageKey = (id: string, size: ImageSize) => `images/${id}/${size}.webp`;

/** Rasm uch o'lchamda WebP qilib saqlanadi. Qayta kodlashda lokatsiya kabi yashirin ma'lumot tushib qoladi. */
export async function saveImage(db: Tx, storage: Storage, ownerId: string, input: Buffer): Promise<Image> {
  if (input.length > MAX_FILE_SIZE) throw new AppError('err.fileSize');
  const sizes = Object.keys(IMAGE_SIZES) as ImageSize[];
  let bodies: Buffer[];
  try {
    const source = sharp(input, { limitInputPixels: 60_000_000 });
    const { format } = await source.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format ?? '')) throw new Error('format');
    const upright = await source.rotate().toBuffer();
    bodies = await Promise.all(sizes.map((size) =>
      sharp(upright).resize({ width: IMAGE_SIZES[size], height: IMAGE_SIZES[size] * 2, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()));
  } catch {
    throw new AppError('err.imageType');
  }
  const image = await db.image.create({ data: { ownerId } });
  await Promise.all(sizes.map((size, i) => storage.put(imageKey(image.id, size), bodies[i]!)));
  return image;
}

/** Yuklangan, lekin bir hafta ichida hech qaysi kitob yoki taklifga biriktirilmagan rasmlar. */
export async function removeUnusedImages(db: PrismaClient, storage: Storage): Promise<number> {
  const unused = { createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) }, books: { none: {} }, offers: { none: {} }, banners: { none: {} }, broadcasts: { none: {} } };
  const found = await db.image.findMany({ where: unused, select: { id: true }, take: 200, orderBy: { createdAt: 'desc' } });
  // Nizo arizasidagi rasm dalil: u kitobga ham, taklifga ham bog'lanmagan bo'ladi.
  const proof = new Set((await db.dispute.findMany({ where: { imageIds: { hasSome: found.map((i) => i.id) } }, select: { imageIds: true } })).flatMap((d) => d.imageIds));
  let removed = 0;
  for (const { id } of found) {
    if (proof.has(id)) continue;
    if (!(await db.image.deleteMany({ where: { id, ...unused } })).count) continue;
    for (const size of Object.keys(IMAGE_SIZES) as ImageSize[]) await storage.remove(imageKey(id, size));
    removed += 1;
  }
  return removed;
}

/** Telegram rasm uchun JPEG talab qiladi. */
export async function imageForChat(storage: Storage, id: string): Promise<Buffer> {
  const body = await storage.get(imageKey(id, 'l'));
  if (!body) throw new AppError('err.imageMissing');
  return sharp(body).jpeg({ quality: 85 }).toBuffer();
}

/** Har kim faqat o'zi yuklagan rasmni biriktira oladi. */
export async function requireOwnImages(db: Tx, ownerId: string, ids: string[]) {
  const where: Prisma.ImageWhereInput = { id: { in: ids }, ownerId };
  if ((await db.image.count({ where })) !== new Set(ids).size) throw new AppError('err.imageMissing');
}
