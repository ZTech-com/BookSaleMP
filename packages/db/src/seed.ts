// Faqat ishlab chiqish uchun: ariza yo'lini sinash mumkin bo'lishi uchun belgilangan sinov ofertasini qo'yadi.
import { createDb } from './index.ts';

export async function seedDevOffer(url: string) {
  const db = createDb(url);
  const uz = 'SINOV VERSIYASI. Bu huquqiy hujjat emas va hech kimga majburiyat yuklamaydi. Haqiqiy oferta matnini yurist tasdiqlagach, superadmin Mini App orqali e’lon qiladi.';
  const cy = 'СИНОВ ВЕРСИЯСИ. Бу ҳуқуқий ҳужжат эмас ва ҳеч кимга мажбурият юкламайди. Ҳақиқий оферта матнини юрист тасдиқлагач, суперадмин Mini App орқали эълон қилади.';
  const ru = 'ТЕСТОВАЯ ВЕРСИЯ. Это не юридический документ, он никого ни к чему не обязывает. Настоящий текст оферты суперадмин опубликует через Mini App после проверки юристом.';
  if (!(await db.policyVersion.count()))
    await db.policyVersion.create({ data: { kind: 'SELLER_OFFER', version: 1, body: { uz, cy, ru }, effectiveAt: new Date() } });
  await db.$disconnect();
}
