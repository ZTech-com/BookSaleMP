# DEPLOYMENT

Step-by-step move from the laptop to a server (Uzbek): `docs/SERVERGA-KOCHISH.md`. This file is the checklist.

## Requirements

- Linux server, 2 GB RAM, Node 24.11+, PostgreSQL 18 (or `docker compose`: db, migrate, api, worker, daily backup).
- HTTPS domain in front of the API (nginx example: `infra/nginx.example.conf`). The API listens on 127.0.0.1 only.

## Environment (`.env`, never committed)

| Key | Note |
|---|---|
| `BOT_TOKEN` | From @BotFather. One token must run in one place only |
| `SUPERADMIN_TELEGRAM_ID` | Your numeric Telegram id |
| `ADMIN_LOGIN_HASH` | scrypt hash of the superadmin login (`node scripts/set-admin-login.ts`). The plain login is never stored |
| `ENCRYPTION_KEY`, `WEBHOOK_SECRET`, `POSTGRES_PASSWORD` | `npm run init` fills them. Keep a separate safe copy of `ENCRYPTION_KEY` |
| `DATABASE_URL` | Server database |
| `PUBLIC_URL` | `https://your-domain`. The bot migrates every chat's menu button when this changes |
| `BOT_MODE` | `webhook` on a server, `polling` on a laptop |
| Optional | `S3_*`, `ANTHROPIC_API_KEY`, `ISBN_LOOKUP`, `GOOGLE_BOOKS_API_KEY` (see `.env.example`) |

## Release steps

1. Back up the database: `infra/backup.sh` (or `pg_dump -Fc`).
2. `npm ci`
3. `npm run db:migrate` (this release adds `20270103090000_store_accounts`, additive only; see `DATABASE.md`).
4. `npm run check` (typecheck, tests, Mini App build), or at least `npm run build`.
5. Start `npm run start:api` and `npm run start:worker` under systemd / pm2 / compose with restart on failure.
6. Stop the laptop copy of the bot.
7. Verify: `GET /health` → `{"status":"ok","database":true,"worker":true}`, then in Telegram: `/start` → `🔐 Superadmin` → login → `➕ Yangi do'kon`.

## After this release

- Existing shops keep working with their current owners. To give an existing shop the new username/password login: Boshqaruv → Barcha do'konlar → shop → `🔑 Login berish`.
- The public seller application in the bot is **off** by default (`sellerApply` setting). Switch it on in the Mini App settings if you want strangers to apply.
- Store sessions don't expire on their own. An owner leaves with `🚪 Chiqish`, or the superadmin resets the password.
