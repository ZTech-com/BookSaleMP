// Telefon yo'qolganda superadminning ikki bosqichli kodini o'chiradi. Faqat serverga kira oladigan odam ishlatadi.
import fs from 'node:fs';
import { audit } from '@kb/core';
import { createDb } from '@kb/db';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const id = process.argv[2];
if (!id || !/^\d+$/.test(id) || !process.env.DATABASE_URL) {
  console.error('Ishlatish: node scripts/reset-totp.ts TELEGRAM_ID');
  process.exit(1);
}
const db = createDb(process.env.DATABASE_URL);
const user = await db.user.findUnique({ where: { telegramId: BigInt(id) } });
if (!user) console.error('Bunday foydalanuvchi topilmadi');
else {
  await db.$transaction(async (tx) => {
    await tx.totpSecret.deleteMany({ where: { userId: user.id } });
    await audit(tx, { actorId: null, action: 'totp.reset', entity: 'user', entityId: user.id });
  });
  console.log("Kod o'chirildi. Uni Mini App dagi «Xavfsizlik» bo'limida qayta sozlang.");
}
await db.$disconnect();
