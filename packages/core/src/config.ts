import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().min(1),
    BOT_TOKEN: z.string().regex(/^\d+:[\w-]{30,}$/, "BotFather bergan token ko'rinishida bo'lsin"),
    SUPERADMIN_TELEGRAM_ID: z.string().regex(/^\d{4,15}$/, "faqat raqam bo'lsin").transform(BigInt),
    /** Bo'sh bo'lsa, bot polling rejimida ishlaydi va Mini App tugmalari ko'rinmaydi. */
    PUBLIC_URL: z
      .string()
      .default('')
      .refine((v) => v === '' || /^https:\/\/[^/]+$/.test(v), "https://domen ko'rinishida, oxirida / belgisisiz bo'lsin"),
    BOT_MODE: z.enum(['polling', 'webhook']).default('polling'),
    WEBHOOK_SECRET: z.string().default(''),
    ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, "32 baytli kalit base64 ko'rinishida bo'lsin")
      .transform((v) => Buffer.from(v, 'base64')),
    UPLOAD_DIR: z.string().min(1),
    /** Bo'sh bo'lsa, rasmlar UPLOAD_DIR da turadi. To'ldirilsa, beshtasi birga kerak. */
    S3_ENDPOINT: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
    S3_REGION: z.string().default(''),
    S3_BUCKET: z.string().default(''),
    S3_ACCESS_KEY: z.string().default(''),
    S3_SECRET_KEY: z.string().default(''),
    /** Bo'sh bo'lsa, AI yordamchi butunlay yashirin, qolgan hamma narsa odatdagidek ishlaydi. */
    ANTHROPIC_API_KEY: z.union([z.literal(''), z.string().regex(/^sk-ant-[\w-]{20,}$/, "Anthropic Console bergan kalit ko'rinishida bo'lsin")]).default(''),
    /** off: noma'lum ISBN uchun Open Library va Google Books so'ralmaydi, karta qo'lda to'ldiriladi. */
    ISBN_LOOKUP: z.enum(['on', 'off']).default('on'),
    /** Ixtiyoriy. Kalitsiz Google Books ning kunlik umumiy limiti tez tugaydi, unda faqat Open Library ishlaydi. */
    GOOGLE_BOOKS_API_KEY: z.string().regex(/^[\w-]*$/, "Google Cloud bergan kalit ko'rinishida bo'lsin").default(''),
    /** Boshqaruvga kirish logini (scrypt xeshi). Bo'sh bo'lsa, login so'ralmaydi. O'rnatish: node scripts/set-admin-login.ts */
    ADMIN_LOGIN_HASH: z.union([z.literal(''), z.string().regex(/^scrypt\$\d+\$[\w+/=]+\$[\w+/=]+$/, 'node scripts/set-admin-login.ts bilan yarating')]).default(''),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().default(3100),
    LOG_LEVEL: z.string().default('info'),
  })
  .superRefine((c, ctx) => {
    for (const key of ['S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'] as const)
      if (c.S3_ENDPOINT && !c[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'S3_ENDPOINT yozilgan bo\'lsa, bu ham shart' });
    if (c.BOT_MODE !== 'webhook') return;
    if (!c.PUBLIC_URL) ctx.addIssue({ code: 'custom', path: ['PUBLIC_URL'], message: 'webhook rejimida shart' });
    if (!/^[\w-]{24,256}$/.test(c.WEBHOOK_SECRET))
      ctx.addIssue({ code: 'custom', path: ['WEBHOOK_SECRET'], message: 'kamida 24 ta harf yoki raqam' });
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`.env faylida xato bor:\n${lines.join('\n')}`);
}
