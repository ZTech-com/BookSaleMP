import fs from 'node:fs';
import path from 'node:path';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { type Bot, webhookCallback } from 'grammy';
import { AppError, isAlive, sessionUser } from '@kb/core';
import type { LangCode, TextKey } from '@kb/i18n';
import type { Ctx, Deps } from './bot/context.ts';
import { healthReply, registerRoutes } from './routes.ts';

const miniAppDir = path.join(import.meta.dirname, '../../miniapp/dist');
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' https://telegram.org", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data: https:", "media-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", 'frame-ancestors https://web.telegram.org https://*.telegram.org',
].join('; ');

/** So'rov jurnalida manzilning faqat yo'li qoladi: qidiruvda telefon raqam bo'lishi mumkin. */
export const loggerOptions = (level: string): FastifyServerOptions['logger'] => ({
  level,
  serializers: { req: (req) => ({ method: req.method, path: req.url?.split('?')[0] }) },
});

export async function buildServer(deps: Deps, bot: Bot<Ctx>, logger: FastifyServerOptions['logger'] = false): Promise<FastifyInstance> {
  const { config, db, texts } = deps;
  const app = Fastify({ logger, trustProxy: ['loopback', 'uniquelocal'], bodyLimit: 1_000_000 });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const langOf = async (authorization?: string): Promise<LangCode> => {
    try {
      const userId = await sessionUser(db, (authorization ?? '').replace('Bearer ', ''));
      return (await db.user.findUnique({ where: { id: userId } }))?.language ?? 'uz';
    } catch {
      return 'uz';
    }
  };
  app.setErrorHandler(async (error, req, reply) => {
    let key: TextKey = 'err.server';
    let params = {};
    let status = 500;
    const { statusCode = 500 } = error as { statusCode?: number };
    if (error instanceof AppError) ({ key, params, status } = error);
    else if (hasZodFastifySchemaValidationErrors(error)) {
      [key, status] = ['err.validation', 400];
      params = { field: error.validation.map((v) => v.instancePath.slice(1).replaceAll('/', '.')).filter(Boolean).join(', ') || '—' };
    } else if (statusCode === 413) [key, status, params] = ['err.fileSize', 413, {}];
    else if (statusCode === 429) [key, status] = ['err.tooMany', 429];
    else if (statusCode >= 400 && statusCode < 500) [key, status, params] = ['err.validation', statusCode, { field: '—' }];
    else req.log.error({ err: error }, "So'rov bajarilmadi");
    return reply.status(status).send({ error: key, message: texts.t(await langOf(req.headers.authorization), key, params) });
  });
  app.setNotFoundHandler(async (req, reply) =>
    reply.status(404).send({ error: 'err.notFound', message: texts.t(await langOf(req.headers.authorization), 'err.notFound') }));

  await app.register(fastifyRateLimit, {
    max: 240, timeWindow: '1 minute',
    allowList: (req) => req.url === '/telegram/webhook' || req.url.startsWith('/images/') || req.url.startsWith('/app/'),
  });
  await app.register(fastifySwagger, {
    openapi: { info: { title: 'Kitob marketplace API', version: '1' }, components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Do‘kon egasi ilovada yaratgan kb_… kalit' } } } },
    transform: jsonSchemaTransform,
  });
  // Ichki API tavsifi faqat ishlab chiqishda. Do'konlar uchun /v1 tavsifi doim ochiq: unda faqat /v1 manzillari bor.
  if (config.NODE_ENV !== 'production') app.get('/api/openapi.json', { schema: { hide: true } }, () => app.swagger());
  app.get('/v1/openapi.json', { schema: { hide: true } }, () => {
    const doc = app.swagger() as { paths?: Record<string, unknown> };
    return { ...doc, paths: Object.fromEntries(Object.entries(doc.paths ?? {}).filter(([p]) => p.startsWith('/v1/'))) };
  });

  app.get('/health', { schema: { response: { 200: healthReply, 503: healthReply } } }, async (_req, reply) => {
    const worker = await isAlive(db, 'worker').catch(() => null);
    const database = worker !== null;
    return reply.status(database ? 200 : 503).send({ status: database ? 'ok' : 'down', database, worker: worker ?? false });
  });

  registerRoutes(app, deps, bot);

  if (config.BOT_MODE === 'webhook') {
    app.post('/telegram/webhook', { schema: { hide: true } }, webhookCallback(bot, 'fastify', {
      secretToken: config.WEBHOOK_SECRET, onTimeout: 'return', timeoutMilliseconds: 25_000,
    }));
  }
  if (fs.existsSync(miniAppDir)) {
    await app.register(fastifyStatic, {
      root: miniAppDir, prefix: '/app/', cacheControl: false,
      setHeaders: (res, file) => {
        res.header('Content-Security-Policy', CSP);
        res.header('X-Content-Type-Options', 'nosniff');
        res.header('Referrer-Policy', 'no-referrer');
        res.header('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  return app;
}
