// Kompyuterda ishga tushirish: baza, API, bot (polling) va worker. Docker kerak emas.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../packages/core/src/config.ts';
import { seedDevOffer } from '../packages/db/src/seed.ts';
import { localDataDir, migrate, startLocalDb } from './local-db.ts';

const root = path.join(import.meta.dirname, '..');
process.chdir(root);
if (!fs.existsSync('.env')) {
  console.error("Avval shuni bajaring: npm run init, keyin .env ga BOT_TOKEN va SUPERADMIN_TELEGRAM_ID ni yozing.");
  process.exit(1);
}
process.loadEnvFile('.env');
const env = {
  ...process.env, NODE_ENV: 'development', DATABASE_URL: 'pending',
  UPLOAD_DIR: path.join(localDataDir, 'uploads'), HOST: '127.0.0.1',
};
try {
  loadConfig(env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
console.log('Baza ishga tushmoqda...');
const { stop: stopDb, url } = await startLocalDb(path.join(localDataDir, 'postgres'), 55433, true);
migrate(url);
await seedDevOffer(url);
env.DATABASE_URL = url;

const children: ChildProcess[] = ['api', 'worker'].map((name) =>
  spawn(process.execPath, ['--watch', '--watch-preserve-output', `apps/${name}/src/main.ts`], { cwd: root, env, stdio: 'inherit' }));
console.log("Tayyor. To'xtatish: Ctrl+C");

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  await stopDb();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
