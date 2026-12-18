import fs from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Config } from './config.ts';

/** Ochiq rasmlar ombori. Guvohnomalar bu yerga tushmaydi, ular faqat server diskida turadi. */
export interface Storage {
  put(key: string, body: Buffer): Promise<void>;
  /** Fayl bo'lmasa, null. */
  get(key: string): Promise<Buffer | null>;
  /** Fayl bo'lmasa ham xato bermaydi. */
  remove(key: string): Promise<void>;
}

export const diskStorage = (dir: string): Storage => ({
  async put(key, body) {
    const file = path.join(dir, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
  },
  get: (key) => fs.readFile(path.join(dir, key)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  }),
  remove: (key) => fs.rm(path.join(dir, key), { force: true }),
});

export function createStorage(config: Config): Storage {
  if (!config.S3_ENDPOINT) return diskStorage(config.UPLOAD_DIR);
  const Bucket = config.S3_BUCKET;
  const client = new S3Client({
    endpoint: config.S3_ENDPOINT, region: config.S3_REGION, forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: config.S3_ACCESS_KEY, secretAccessKey: config.S3_SECRET_KEY },
  });
  return {
    async put(key, body) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: 'image/webp' }));
    },
    async get(key) {
      try {
        const { Body } = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        return Buffer.from(await Body!.transformToByteArray());
      } catch (error) {
        if (error instanceof NoSuchKey) return null;
        throw error;
      }
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}
