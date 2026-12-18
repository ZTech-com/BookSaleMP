import type { Prisma, Tx } from '@kb/db';

/** Bot chatidagi yarim qolgan formalar. Bir vaqtda faqat bittasi yozilgan matnni qabul qiladi. */
export interface Form<T> {
  step: string;
  data: T;
  active: boolean;
}

export async function getForm<T>(db: Tx, userId: string, form: string): Promise<Form<T> | null> {
  const row = await db.formDraft.findUnique({ where: { userId_form: { userId, form } } });
  return row && { step: row.step, data: row.data as T, active: row.active };
}

export async function setForm<T extends object>(db: Tx, userId: string, form: string, step: string, data: T, active = true): Promise<Form<T>> {
  const value = { step, data: data as Prisma.InputJsonValue, active };
  await db.formDraft.upsert({ where: { userId_form: { userId, form } }, create: { userId, form, ...value }, update: value });
  return { step, data, active };
}

export const dropForm = (db: Tx, userId: string, form: string) => db.formDraft.deleteMany({ where: { userId, form } });

/** Foydalanuvchi boshqa joyga o'tganda yozgan matni oldingi formaga tushib qolmasin. */
export const pauseForms = (db: Tx, userId: string) => db.formDraft.updateMany({ where: { userId, active: true }, data: { active: false } });

export const activeForm = (db: Tx, userId: string) => db.formDraft.findFirst({ where: { userId, active: true }, orderBy: { updatedAt: 'desc' } });
