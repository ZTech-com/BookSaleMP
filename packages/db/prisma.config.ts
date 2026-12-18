import path from 'node:path';
import { defineConfig } from 'prisma/config';

// `generate` bazasiz ham ishlashi kerak, shuning uchun manzil bo'sh bo'lishi mumkin.
export default defineConfig({
  schema: path.join(import.meta.dirname, 'prisma', 'schema.prisma'),
  migrations: { path: path.join(import.meta.dirname, 'prisma', 'migrations') },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
