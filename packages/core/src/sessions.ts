import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient } from '@kb/db';
import { randomToken, safeEqual, sha256 } from './crypto.ts';
import { AppError } from './errors.ts';
import type { TelegramProfile } from './users.ts';

const INIT_DATA_MAX_AGE = 3600;
const SESSION_MS = 12 * 3_600_000;
const profile = z.object({
  id: z.number().int().positive(), first_name: z.string(), last_name: z.string().optional(), username: z.string().optional(),
});

/** https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function verifyInitData(initData: string, botToken: string, now = Date.now()): TelegramProfile {
  const fail = () => new AppError('err.session', {}, 401);
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  params.delete('hash');
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  if (!safeEqual(createHmac('sha256', secret).update(check).digest('hex'), hash)) throw fail();
  const age = now / 1000 - Number(params.get('auth_date'));
  if (!(age > -60 && age < INIT_DATA_MAX_AGE)) throw fail();
  try {
    return profile.parse(JSON.parse(params.get('user') ?? ''));
  } catch {
    throw fail();
  }
}

export async function createSession(db: PrismaClient, userId: string): Promise<string> {
  const token = randomToken(32);
  await db.session.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_MS) } });
  return token;
}

export async function sessionUser(db: PrismaClient, token: string): Promise<string> {
  const session = await db.session.findUnique({ where: { tokenHash: sha256(token) } });
  if (!session || session.expiresAt < new Date()) throw new AppError('err.session', {}, 401);
  return session.userId;
}
