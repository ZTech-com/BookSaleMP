import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';

const root = path.join(import.meta.dirname, '..');

/** Baza va yuklangan fayllar OneDrive sinxronlaydigan papkadan tashqarida turadi. */
export const localDataDir = path.join(
  process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share'),
  'kitobbor',
);

export function migrate(url: string): void {
  execFileSync(
    process.execPath,
    [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', 'packages/db/prisma.config.ts'],
    { cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' },
  );
}

/** Paketning o'zi bazani majburan o'ldiradi. pg_ctl esa ma'lumotni yozib, toza yopadi. */
async function stopLocalDb(pg: EmbeddedPostgres, dir: string, persistent: boolean) {
  const packages = path.join(root, 'node_modules/@embedded-postgres');
  const pgCtl = fs.readdirSync(packages).map((name) => path.join(packages, name, 'native/bin', process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl')).find((file) => fs.existsSync(file));
  try {
    // Ctrl+C bazaga ham yetib borgan bo'lsa, u allaqachon yopilgan.
    if (fs.existsSync(path.join(dir, 'postmaster.pid'))) await promisify(execFile)(pgCtl!, ['stop', '-D', dir, '-m', 'fast', '-w', '-t', '30']);
    // Paket chiqishda yopilgan bazani yana to'xtatmoqchi bo'lib osilib qolmasin.
    (pg as unknown as { process?: unknown }).process = undefined;
  } catch {
    await pg.stop();
  }
  if (persistent) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.warn(`Vaqtinchalik baza papkasi qoldi: ${dir}`);
  }
}

export async function startLocalDb(dir: string, port: number, persistent: boolean) {
  const fresh = !fs.existsSync(path.join(dir, 'PG_VERSION'));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'kitobbor',
    password: 'kitobbor',
    port,
    persistent,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: () => {},
    onError: () => {},
  });
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase('kitobbor');
  return { stop: () => stopLocalDb(pg, dir, persistent), url: `postgresql://kitobbor:kitobbor@127.0.0.1:${port}/kitobbor` };
}
