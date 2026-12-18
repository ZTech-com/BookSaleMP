// Loyihani release/ papkasiga ZIP qiladi. .env, node_modules va yig'ilgan fayllar kirmaydi.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
const out = path.join(root, 'release', `kitobbor-${version}.zip`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
const skip = new Set(['node_modules', 'release', 'backups', 'dist', 'generated', '.git', '.claude']);
const files: string[] = [];
const walk = (dir: string) => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = path.posix.join(dir, entry.name);
    if (skip.has(entry.name) || (entry.name.startsWith('.env') && entry.name !== '.env.example') || entry.name.endsWith('.log')) continue;
    if (entry.isDirectory()) walk(file);
    else files.push(file);
  }
};
walk('');
// Windows tarkibidagi tar ZIP yarata oladi, Linux da zip buyrug'i ishlatiladi.
if (process.platform === 'win32') {
  execFileSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', out, '-T', '-'], { cwd: root, input: files.join('\n') });
} else execFileSync('zip', ['-q', '-@', out], { cwd: root, input: files.join('\n') });
console.log(`${path.relative(root, out)}: ${files.length} ta fayl, ${Math.round(fs.statSync(out).size / 1024)} KB`);
