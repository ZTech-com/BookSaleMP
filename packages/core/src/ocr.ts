import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';
import { AppError } from './errors.ts';

const require = createRequire(import.meta.url);
const LANGS = ['uzb', 'uzb_cyrl', 'rus'];
const IDLE = 5 * 60_000;
/** Bitta rasm shundan uzoq o'qilsa, jarayon to'xtatiladi: navbatdagi odam kutib qolmasin. */
const LIMIT = 60_000;

let worker: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let idle: NodeJS.Timeout | undefined;

/** Til fayllari npm paketida keladi: matn tanish tashqi xizmatsiz, shu serverning o'zida ishlaydi. */
async function start(): Promise<Worker> {
  // Kutubxona hamma til faylini bitta papkadan o'qiydi, paketlar esa alohida: ular vaqtincha bir joyga yig'iladi.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kitobbor-ocr-'));
  try {
    await Promise.all(LANGS.map((code) => fs.copyFile(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`), path.join(dir, `${code}.traineddata.gz`))));
    // errorHandler berilmasa, kutubxona xatoni butun dasturni yiqitadigan qilib otadi.
    return await new Promise<Worker>((resolve, reject) => {
      createWorker(LANGS, 1, { langPath: dir, cacheMethod: 'none', gzip: true, errorHandler: (error) => reject(new Error(String(error))) }).then(resolve, reject);
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const within = <T>(work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new AppError('err.listEmpty')), LIMIT); })]).finally(() => clearTimeout(timer));
};

/** Ro'yxat rasmidagi matn. Rasmlar navbat bilan o'qiladi, ishlatilmay qolgan jarayon 5 daqiqadan keyin xotirani bo'shatadi. */
export async function readText(image: Buffer): Promise<string> {
  const ready = await sharp(image, { limitInputPixels: 60_000_000 }).rotate().resize({ width: 2200, height: 3000, fit: 'inside', withoutEnlargement: true }).grayscale().normalise().png().toBuffer().catch(() => {
    throw new AppError('err.imageType');
  });
  const work = queue.then(async () => {
    clearTimeout(idle);
    worker ??= start();
    try {
      const { data } = await within(worker.then((w) => w.recognize(ready)));
      return data.text;
    } catch (error) {
      await stopOcr();
      throw error;
    } finally {
      idle = setTimeout(() => void stopOcr(), IDLE);
      idle.unref();
    }
  });
  queue = work.catch(() => {});
  return work;
}

export async function stopOcr(): Promise<void> {
  const current = worker;
  worker = null;
  clearTimeout(idle);
  await (await current?.catch(() => undefined))?.terminate();
}
