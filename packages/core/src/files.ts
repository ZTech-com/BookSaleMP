import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { StoredFile, Tx } from '@kb/db';
import { sha256 } from './crypto.ts';
import { AppError } from './errors.ts';

export const MAX_FILE_SIZE = 10 * 1024 * 1024;
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** Rasm qayta kodlanadi: EXIF (jumladan lokatsiya) va yashirin tarkib saqlanmaydi. */
export async function saveDocument(db: Tx, dir: string, ownerId: string, input: Buffer): Promise<StoredFile> {
  if (input.length > MAX_FILE_SIZE) throw new AppError('err.fileSize');
  const isPdf = input.subarray(0, 5).toString('latin1') === '%PDF-';
  const body = isPdf ? input : await toWebp(input);
  const id = randomUUID();
  const name = `documents/${id}.${isPdf ? 'pdf' : 'webp'}`;
  const full = path.join(dir, name);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body, { flag: 'wx' });
  return db.storedFile.create({
    data: { id, ownerId, path: name, mime: isPdf ? 'application/pdf' : 'image/webp', size: body.length, sha256: sha256(body) },
  });
}

async function toWebp(input: Buffer): Promise<Buffer> {
  try {
    const image = sharp(input, { limitInputPixels: 60_000_000 });
    const { format } = await image.metadata();
    if (!format || !IMAGE_FORMATS.has(format)) throw new AppError('err.fileType');
    return await image.rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw new AppError('err.fileType');
  }
}

export const readStored = (dir: string, file: StoredFile) => fs.readFile(path.join(dir, file.path));

/** Telegram rasm uchun JPEG talab qiladi, PDF o'zicha yuboriladi. */
export async function documentForChat(dir: string, file: StoredFile): Promise<{ body: Buffer; isPhoto: boolean }> {
  const body = await readStored(dir, file);
  const isPhoto = file.mime === 'image/webp';
  return { body: isPhoto ? await sharp(body).jpeg({ quality: 88 }).toBuffer() : body, isPhoto };
}
