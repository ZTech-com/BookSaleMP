import { AppError, imageForChat, MAX_FILE_SIZE, readBarcodeImage, saveImage } from '@kb/core';
import { InputFile } from 'grammy';
import type { Ctx } from './context.ts';

export const incomingFile = (ctx: Ctx) => ctx.message?.photo?.at(-1) ?? ctx.message?.document;

/** Xabardagi rasm yoki faylni yuklaydi. Fayl bo'lmasa, null. */
export async function receive(ctx: Ctx, limit = MAX_FILE_SIZE): Promise<Buffer | null> {
  const source = incomingFile(ctx);
  if (!source) return null;
  if ((source.file_size ?? 0) > limit) throw new AppError('err.fileSize');
  try {
    const file = await ctx.api.getFile(source.file_id);
    return await ctx.deps.download(file.file_path!);
  } catch (error) {
    ctx.deps.log.warn({ reason: (error as Error).name }, "Telegram faylini yuklab bo'lmadi");
    throw new AppError('err.fileDownload');
  }
}

/** Yuborilgan rasmdagi shtrix-kod. Rasm buzuq bo'lsa ham, kod ko'rinmasa ham bir xil maslahat chiqadi. */
export async function receiveBarcode(ctx: Ctx): Promise<string> {
  const body = await receive(ctx);
  const barcode = body && (await readBarcodeImage(body).catch(() => null));
  if (!barcode) throw new AppError('err.barcodeUnread');
  return barcode;
}

export async function receiveImage(ctx: Ctx): Promise<string> {
  const body = await receive(ctx);
  if (!body) throw new AppError('err.imageNeeded');
  return (await saveImage(ctx.deps.db, ctx.deps.storage, ctx.access.user.id, body)).id;
}

/** Avval yuborilgan rasm Telegram ID si bilan ketadi, qayta yuklanmaydi. */
export async function chatPhoto(ctx: Ctx, imageId: string): Promise<{ media: string | InputFile; remember(fileId?: string): Promise<void> } | null> {
  const { db, storage, log } = ctx.deps;
  const image = await db.image.findUnique({ where: { id: imageId } });
  if (image?.telegramFileId) return { media: image.telegramFileId, remember: async () => {} };
  try {
    return {
      media: new InputFile(await imageForChat(storage, imageId), 'kitob.jpg'),
      remember: async (fileId) => {
        if (fileId) await db.image.update({ where: { id: imageId }, data: { telegramFileId: fileId } });
      },
    };
  } catch (error) {
    log.warn({ err: error, imageId }, "Rasmni ombordan o'qib bo'lmadi");
    return null;
  }
}
