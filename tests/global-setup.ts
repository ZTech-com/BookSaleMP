import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import type { TestProject } from 'vitest/node';
import { migrate, startLocalDb } from '../scripts/local-db.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Testlar haqiqiy PostgreSQL da, vaqtinchalik bazada ishlaydi. */
export default async function setup(project: TestProject) {
  const { stop, url } = await startLocalDb(path.join(os.tmpdir(), `kitobbor-test-${process.pid}`), await freePort(), false);
  migrate(url);
  project.provide('databaseUrl', url);
  return stop;
}
