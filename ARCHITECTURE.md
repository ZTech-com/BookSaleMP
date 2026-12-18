# ARCHITECTURE

## Layout

```
apps/api        Fastify 5 HTTP API + grammY bot (same process)
apps/miniapp    React 19 Telegram Mini App (served at /app/)
apps/worker     Background loop: outbox (Telegram messages), timers, imports, broadcasts
packages/core   All business rules. The bot and the API are thin adapters over it
packages/db     Prisma 7 schema, hand-written SQL migrations (triggers, CHECKs, RLS-style guards)
packages/i18n   uz / ru texts (JSON). Cyrillic Uzbek is generated: node scripts/gen-cyrillic.ts
packages/contracts  zod schemas shared by API and Mini App
tests/          vitest: real PostgreSQL, bot driven through grammY with simulated Telegram
```

Rule: **every permission and ownership check lives in `packages/core`**, never only in a button. The bot never trusts a shop id from callback data. It resolves the caller's shop from the database (`myShop` / `myStore` / `requireShop`) and filters every query by that shop.

## Roles

| Role | How identified | Entry |
|---|---|---|
| Superadmin | `SUPERADMIN_TELEGRAM_ID` or staff row, **plus** the admin login (scrypt hash in `.env`, 12 h session, 5 tries → 15 min lock) | `🔐 Superadmin` button (shown only to staff) |
| Store owner | `store_accounts` username + password (scrypt). On success the account is bound to that Telegram user and `shops.owner_id` is set | `🔐 Do'kon kirish` |
| Customer | Any Telegram user, no login | `/start` |

Older shop roles (OWNER / MANAGER / CLERK via `shop_members`) still work. A shop **without** a `store_accounts` row (opened through the earlier application or shop-key flows) keeps the earlier full seller menu (ISBN scan, used books, PRO tools). The superadmin can move it to the new login with `🔑 Login berish`. Staff who are not superadmin (moderator, support) see the earlier permission-based admin menu, not the superadmin one.

## Bot structure (`apps/api/src/bot`)

| File | Responsibility |
|---|---|
| `bot.ts` | Middleware: per-user limiter (25 actions / 10 s), update de-duplication (`processed_updates`), access loading, routing by callback prefix |
| `menus.ts` | `/start`, `home()` dispatch: superadmin → `superHome`, other staff → `adminHome`, store owner → `storeHome` (or the earlier `sellerHome` for shops without a login), everyone else → `customerHome` |
| `public.ts` | Customer menu: books, stores, search, help (`p:*`) |
| `store.ts` | Store-owner menu, login, password change, add / edit book wizard (`m:*`) |
| `super.ts` | Superadmin menu: dashboard, create store, store list / page, catalog moderation, events (`z:*`) |
| `admin.ts`, `seller.ts`, `catalog.ts`, `orders.ts`, … | Earlier full features (applications, moderation, PRO tools, orders). Still reachable |

UX contract for every screen: one message is edited in place (`render`), every screen has Back or Main menu, destructive actions need a confirm screen, forms (`form_drafts`) survive restarts and are claimed atomically on save, so a double tap creates one record.

## Store-account flow

```
superadmin: createStore ─► shops (APPROVED, BASIC, owner_id NULL) + branch + store_accounts(must_change=true)
owner:      storeLogin  ─► checks lock / suspension / binding ─► binds account, owner_id=user, OWNER member
            must_change ─► only password screens work until changeStorePassword
            logout      ─► owner_id NULL (books stay)
superadmin: resetStorePassword ─► new temp password, unbinds, notifies the old owner
```

Passwords: generated or typed by the superadmin, scrypt-hashed in `packages/core/src/admin-login.ts` helpers. Password chat messages are deleted. During the create wizard the draft password is kept only AES-encrypted (`ENCRYPTION_KEY`). Audit entries never contain passwords.

## Public catalog rule

`publicOfferWhere` (core/store.ts): shop APPROVED, book ACTIVE, offer ACTIVE, not archived, quantity > 0. Offers are never merged: one book can show several shops, each with its own price and stock.

## What is outside the MVP bot

Payments, cart, checkout, delivery, commission, payouts and orders exist in the codebase (PRO plan, Mini App) and are not removed. The default bot menus don't show them.
