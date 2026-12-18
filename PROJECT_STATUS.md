# PROJECT_STATUS — KitobBor (BookSell) audit

Audit date: 2026-12-18 · Code version: `0.6.0` (package.json) · Auditor: Claude. Updated the same day after Task 1 and the ISBN lookup (see §12)

Status legend: **NOT STARTED · IN PROGRESS · BLOCKED · IMPLEMENTED · TESTED · VERIFIED**.
"TESTED" here means covered by the automated suite that passed during this audit. **Nothing is VERIFIED**: no record exists that the manual phone checklists (`docs/TEKSHIRUV-1..6.md`) were run, and no real-store pilot has happened.

## 1. Overview

The project is not a stub. It is a working multi-vendor book marketplace (~24k lines of TypeScript) built in six internal stages, recorded in `CHANGELOG.md` and `DECISIONS.md`:
0.1 Foundation → 0.2 Catalog → 0.3 Trade → 0.4 Money → 0.5 Growth → 0.6 Expansion.
Those internal stages don't line up one-to-one with the six stages in the master prompt (see §10).

## 2. Technology stack

| Layer | Technology |
|---|---|
| Runtime | Node.js ≥ 24.11, native TypeScript (type stripping, no build step for the server) |
| API | Fastify 5, zod 4 (`fastify-type-provider-zod`), `@fastify/rate-limit`, swagger |
| Bot | grammY 1.48 (polling locally, webhook with secret token in production) |
| DB | PostgreSQL 18, Prisma 7 (`@prisma/adapter-pg`) plus hand-written SQL triggers and CHECK constraints |
| Mini App | React 19 + Vite 8, `zxing-wasm` camera scanner, served at `/app/` with CSP |
| Worker | Single long-running loop: outbox, timers, broadcasts, imports, reconciliation |
| Files | Local disk or S3-compatible storage (images); documents are always kept on local disk |
| Other | sharp (image re-encode), tesseract.js (on-server OCR), pdfkit, optional Anthropic SDK |
| Dev/test | `embedded-postgres` (no Docker needed), vitest, Chrome e2e script, bench script |
| Deploy | `docker-compose.yml` (db, migrate, api, worker, daily backup), nginx example |

Monorepo: `apps/{api,miniapp,worker}`, `packages/{contracts,core,db,i18n}`, `tests/`, `scripts/`, `infra/`, `docs/`.

## 3. Feature status

| Module | Status | Current implementation (evidence) | Remaining work |
|---|---|---|---|
| Telegram bot | TESTED | `apps/api/src/bot/*` (admin, books, catalog, orders, seller, growth), deep links, inline mode, idempotent updates (`processed_updates`) | Live-bot run of TEKSHIRUV checklists |
| Authentication | TESTED | initData HMAC check plus 1 h freshness (`core/sessions.ts`), 12 h hashed session tokens, TOTP 2FA for staff actions, webhook `secretToken` | — |
| Roles / RBAC | TESTED | Staff roles plus 15 permissions (`core/access.ts`); shop roles OWNER/MANAGER/CLERK; returns 404 when access is missing; `tests/access.test.ts` | — |
| Superadmin | TESTED | Shop approve/reject/suspend, staff, settings, texts, audit, disputes, finance, broadcasts, banners, users block/export, fraud signals | No store-wide "customer management" beyond search/block |
| Seller onboarding | TESTED (partial vs spec) | 5-step form with draft resume: name, phone, region, address, location, hours, days, STIR/JSHSHIR, certificate, offer consent | **Missing:** owner full name, city field, business-registration details beyond tax ID, multiple document types |
| Store management | IMPLEMENTED (partial) | Hours, days, location, branches, team invites, channel, payment accounts, external API keys | **Missing:** logo, cover, description, explicit pickup/delivery-coverage settings per store |
| Book catalog (shared) | TESTED | One `Book` per barcode (unique), independent `Offer` per shop; unique NEW offer per shop+book; merge, aliases, moderation queue | — |
| Multi-store comparison | TESTED | Book card lists offers sorted by total incl. delivery; nearest-store computed on the phone | Pilot verification with real stores |
| ISBN scanner | TESTED | Camera, photo, typed code; ISBN-10→13, checksum. **Unknown ISBN → Open Library, then Google Books** (`core/isbn-lookup.ts`): prefills the bot and Mini App forms, the seller confirms, results are cached, manual fallback | Google needs `GOOGLE_BOOKS_API_KEY` to be reliable. No cover import, by decision |
| Inventory | TESTED | Append-only `stock_movements` with trigger-maintained totals, per-branch stock, reservation on order | — |
| Search | TESTED | Latin/Cyrillic-agnostic, typo-tolerant (pg_trgm), ISBN/author/publisher, filters/sort in the Mini App, bench to 100k books | — |
| Categories | TESTED | DB-managed `categories` (i18n JSON names), collections; superadmin-editable | Category list differs from the spec's 15 (data change only) |
| Cart / checkout | TESTED | Per-shop orders, server-side total recompute, delivery tariffs by region and weight, pickup code | Trade is closed by default until LLC name and STIR are set |
| Orders | TESTED | Full status machine, timers, cancellations restore stock, PDF labels, fiscal receipt link | — |
| Payments | TESTED (sandbox only) | Click SHOP API and Payme Merchant API per shop (money goes straight to the store); signature checks, idempotent, row-locked; refunds tracked | No live sandbox run recorded. Click reconciliation is missing (no docs). No split payments, by design |
| Commission | TESTED | Ledger (`commission_entries`), monthly invoices plus PDF, per-shop rate, reversals | Accounting/legal treatment is open (DECISIONS §4–5) |
| Delivery | IMPLEMENTED (manual) | Pickup plus configurable tariffs per method/region/weight; district list | **No courier API integrations** (BTS/EMU/UzPost/Yandex), by decision; no tracking numbers from carriers |
| Reviews | TESTED | Only verified buyers, text immutable via trigger, one seller reply, hide/report | — |
| Find a book for me | TESTED (partial) | `book_requests`: title, condition, max price, region; region then wide broadcast; shops answer with a real offer | **Missing:** photo, separate author/ISBN fields, per-answer delivery estimate and expiry |
| Notifications | TESTED | Transactional outbox, 25 msg/s pacing, digests, quiet hours | — |
| Disputes / returns | TESTED | 10-day returns with photos, escalation to superadmin, conflict-of-interest guard | — |
| Religious literature | BLOCKED | `religious` category hard-locked (`moderation.ts:197`) | **Missing:** whole review workflow (conclusion number, doc images, hologram, approval history). Needs a legal decision |
| Transparency / legal docs | PARTIAL | Versioned **seller offer** only (`PolicyKind.SELLER_OFFER`) plus consents | **Missing:** public pages for verification, ranking, commission, complaints, privacy policy |
| Growth (promos, bonus, channel, broadcasts, school lists, OCR) | TESTED | Stage 0.5 features | Beyond spec V1 scope; keep |
| AI assistant | TESTED (off by default) | Claude-based recommendations, limited to listed stock | Legal question on cross-border data is open |
| Security | TESTED (partial) | Rate limits, zod validation, CSP, encrypted pay keys, audit log triggers, re-encoded uploads, documents served only to permitted staff | No independent security review; secrets sit in a OneDrive folder (see §5) |
| Deployment | IMPLEMENTED | Docker compose, migrate job, healthcheck, daily verified `pg_dump` plus 14-day retention, restore script | Never deployed per available evidence (UNKNOWN) |

## 4. Automated checks run during this audit

| Check | Result |
|---|---|
| `npm run typecheck` (server + Mini App) | **PASS** (exit 0) |
| `vitest run` (real PostgreSQL in a temp dir) | **PASS**: 9/9 files, 140/140 tests (after the ISBN work) |
| `npm run e2e` (Chrome, 360 px) | **PASS**: 19/19 steps. Details in `TEST_REPORT.md` |
| `npm run bench` | Not run |

### 4a. Test results
All 132 tests passed. The only noise is a `pg` deprecation warning (concurrent `client.query()`), which needs fixing before `pg@9`.

## 5. Critical problems and risks

1. ~~No version control~~ fixed: now in git and on GitHub. The folder still sits inside **OneDrive**, which syncs everything, `.env` included.
2. **`BOT_TOKEN` is empty in `.env`.** The bot cannot start until a token from @BotFather is added (correction: the first version of this report wrongly said it was filled in). **Secrets in a cloud-synced folder:** `.env` holds `ENCRYPTION_KEY`, `WEBHOOK_SECRET` and `POSTGRES_PASSWORD`. If `ENCRYPTION_KEY` is lost, stores' Click/Payme keys can't be decrypted. A separate offline backup is needed.
3. **Migration timestamps are in the future** (`20261220…`, `20261222…`, `20261224…`; today is 2026-12-18). Any new migration must be named **after `20261224090000`**, or the ordering breaks.
4. **Prisma does not see the hand-written SQL.** Triggers, partial unique indexes and CHECK constraints are listed in `DECISIONS.md` ("Keyingi migratsiyalar uchun ogohlantirish"). A generated migration could silently drop them, so every migration needs a manual SQL review.
5. **No manual or pilot verification.** All six phone checklists have no recorded results. Payments have never run against a real Click/Payme sandbox (as far as the repo shows).
6. **Single-worker constraint.** Running two workers breaks channel posting (documented).
7. **Legal items are unresolved** (DECISIONS.md): ad consent, platform-discount accounting, refund of delivery fee on NOT_TAKEN, IKPU codes on receipts, AI cross-border data, the religious literature process. Per the master prompt, none of these should be treated as verified.
8. Minor: `release/` has zips up to 0.5.0 only, so 0.6.0 isn't packaged.

No broken flows, dead buttons or code that doesn't compile turned up in the parts audited. Buttons for features that are off by default are hidden (DECISIONS stage 2 and 3).

## 6. Database status

- 6 migrations, additive only, `migration_lock.toml` present; ~80 models.
- Money is stored in tiyin as `BigInt`; UUIDv7 keys; FKs and indexes throughout.
- Stock and audit integrity are enforced in SQL (append-only movements, immutable audit and review triggers).
- Missing compared with the spec: no `PriceHistory` table (price-watch keeps the last price on `favorites` only), no shop profile media or description, no religious-document model.

## 7. API status

- ~208 Fastify routes: `/api/*` (session bearer), `/pay/*` (provider-signed), `/v1/*` (shop API keys, OpenAPI at `/v1/openapi.json`, `docs/API.md`), `/images/*`, `/health`.
- The internal OpenAPI is only exposed outside production.

## 8. Telegram integration

- Bot: chat flows for buyer, seller and admin in three languages (uz / cy / ru, locale files in sync). Cyrillic is generated from Latin by script.
- Mini App: requires `PUBLIC_URL` (HTTPS). Without it the bot works in chat only and cart/checkout aren't available. The current `.env` value is UNKNOWN (not inspected).
- Webhook mode uses the secret token. Polling is used locally.

## 9. Missing documentation (requested by the master prompt)

Present: `README.md` (setup and deploy), `CHANGELOG.md`, `DECISIONS.md`, `docs/API.md`, `docs/TEKSHIRUV-*.md`.
Added since the audit: `IMPLEMENTATION_PLAN.md`, `TEST_REPORT.md`, `ARCHITECTURE.md`, `DATABASE.md`, `DEPLOYMENT.md`. Still absent: `API_DOCUMENTATION.md` (partly covered by `docs/API.md`).

## 10. Current stage, mapped to the master prompt

| Master-prompt stage | State |
|---|---|
| 1 Recovery & foundation | Mostly done. Needs git, a secrets hygiene step and this report |
| 2 Core marketplace | Done, except seller/store profile gaps |
| 3 Seller MVP + 5-store pilot | Code is done. **Pilot is NOT STARTED.** ISBN external lookup is missing |
| 4 Customer shopping | Done, except Find-a-book gaps |
| 5 Admin, finance, integrations | Mostly done. Missing: religious workflow, courier APIs, Click reconciliation |
| 6 Hardening & launch | Partial: backups, rate limits and health exist. Still needed: security review, real deployment, guides |

**Overall:** the code sits at the end of stage 5. In verification terms the project is at the start of stage 3, because nothing has been checked with real users.

## 11. Recommended recovery sequence

1. **Safety baseline:** `git init` with a baseline commit (`.gitignore` already excludes `.env`), plus an offline copy of `.env`/`ENCRYPTION_KEY`. Consider moving the repo out of OneDrive.
2. **Verification pass:** run `npm run check`, `npm run e2e` and `npm run bench`, and write `TEST_REPORT.md`.
3. **Close spec gaps that are small and isolated:**
   a. ISBN external metadata lookup (cached, never invented, manual fallback).
   b. Store profile: owner full name, city, logo/cover, description, pickup/delivery coverage.
   c. Find-a-book: author/ISBN fields, optional photo, answer expiry and delivery estimate.
   d. Public transparency pages plus a versioned privacy policy (texts need legal input).
4. **Pilot prep:** a staging bot and HTTPS URL, then run TEKSHIRUV-1..3 with a test store. After that, onboard 5 real stores (with the owner's consent; no invented accounts).
5. **Sandbox payments:** a Click/Payme test cashbox on one pilot store (TEKSHIRUV-4).
6. **Legal track (parallel, owner + lawyer):** answer the DECISIONS.md open questions. Then design the religious-literature workflow.
7. **Hardening and launch:** security review, deploy to an Uzbekistan server, restore drill, user and seller guides.

## 12. Tasks

**Task 1: version-control baseline. DONE 2026-12-18:** git initialised, `.env` confirmed ignored, secret scan clean, baseline pushed to `github.com/ZTech-com/BookSaleMP` (branch `main`, **public repo**). e2e run and `TEST_REPORT.md` written: DONE.

**Task 2: ISBN external metadata lookup. DONE 2026-12-18** (`CHANGELOG.md`, `TEST_REPORT.md`). When a scanned or typed ISBN is not in the catalog, query a configured provider, starting with Open Library, which needs no key. Prefill the new-card form for the seller to confirm. Cache the result, never auto-publish, and fall back to manual entry when the provider fails. Covered by unit tests with a mocked provider.

**Task 3: admin login. DONE 2026-12-18.** Screen 1 is language, screen 2 is buyer/seller with a small "🔐 Superadmin" button. Login is checked on the server, works only for staff accounts, and only its hash is stored (`ADMIN_LOGIN_HASH`). See CHANGELOG and DECISIONS.

**Bot status 2026-12-18:** @BOOKSALE_MP_BOT runs locally in polling mode. The Mini App is served through a temporary Cloudflare tunnel.

**Next (needs the owner):** run `BOSHLASH.cmd` (or `npm run dev`), then walk through `docs/TEKSHIRUV-1.md` and `-2.md` on a phone. Without an HTTPS `PUBLIC_URL` only the chat bot works (no Mini App, cart or checkout).

**Next code task (proposal):** store profile gaps: owner full name, city, logo/cover, description, pickup and delivery coverage.


## 13. Bot redesign: three roles (2026-12-18)

**Status: TESTED** (automated, simulated Telegram). **Not VERIFIED** on a phone.

| Area | Status | Where |
|---|---|---|
| Superadmin creates stores with username + temporary password (confirm step, no duplicate usernames, scrypt hash) | TESTED | `core/store.ts` createStore, `bot/super.ts` |
| Store login: rate limit (5 → 15 min, superadmin notified), account bound to one Telegram, forced password change, logout, reset by superadmin | TESTED | storeLogin, changeStorePassword, storeLogout, resetStorePassword |
| Owner menu: My books (filters, search, paging), Add (title/price/qty, optional author/cover), Inventory, My store, Account, Logout; edit price/qty/±1/title/author/cover, hide, delete with confirm | TESTED | `bot/store.ts` |
| Customer without login: all books (price + stock, qty 0 hidden), stores, Latin/Cyrillic search, help; offers not merged | TESTED | `bot/public.ts`, publicOffers |
| Superadmin: dashboard, store list (search/filter/sort/paging), store page (edit, books, reset, suspend/resume, history), global catalog moderation, events | TESTED | `bot/super.ts` |
| Isolation: store A cannot read/change/delete store B's offers through buttons or forms; owners can't reach superadmin actions | TESTED | `tests/store.test.ts` |
| Old features (PRO, orders, Mini App, applications, shop keys) | Kept | Public application off by default (`sellerApply`) |

Known limits: store sessions don't expire by time; payments, cart and delivery are outside the default bot menus (PRO/Mini App only); no manual phone run yet.
