import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import { defineConfig } from 'vite';

const bootKeys = ['app.loading', 'app.retry', 'app.openInTelegram', 'err.network', 'err.server'];
const bootTexts = Object.fromEntries(['uz', 'cy', 'ru'].map((lang) => {
  const all = JSON.parse(fs.readFileSync(new URL(`../../packages/i18n/locales/${lang}.json`, import.meta.url), 'utf8'));
  return [lang, Object.fromEntries(bootKeys.map((key) => [key, all[key]]))];
}));

export default defineConfig({
  base: '/app/',
  define: { __BOOT_TEXTS__: JSON.stringify(bootTexts) },
  plugins: [react()],
  build: { target: 'es2022' },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3100', '/images': 'http://127.0.0.1:3100' } },
});
