// Bot buyruqlari va menyu tugmasini Telegramga yozadi. Bir marta va PUBLIC_URL o'zgarganda ishga tushiriladi.
import fs from 'node:fs';
import { Api } from 'grammy';
import { loadConfig } from '@kb/core';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig({ DATABASE_URL: 'unused', UPLOAD_DIR: 'unused', ...process.env });
const api = new Api(config.BOT_TOKEN);
await api.setMyCommands([{ command: 'start', description: 'Bosh menyu' }, { command: 'lang', description: 'Tilni almashtirish' }]);
await api.setMyCommands([{ command: 'start', description: 'Главное меню' }, { command: 'lang', description: 'Сменить язык' }], { language_code: 'ru' });
await api.setChatMenuButton({
  menu_button: config.PUBLIC_URL ? { type: 'web_app', text: 'Ilova', web_app: { url: `${config.PUBLIC_URL}/app/` } } : { type: 'commands' },
});
console.log(`@${(await api.getMe()).username} sozlandi`);
