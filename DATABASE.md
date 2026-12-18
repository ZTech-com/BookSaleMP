# DATABASE

PostgreSQL 18, Prisma 7 schema in `packages/db/prisma/schema.prisma`, migrations in `packages/db/prisma/migrations` (applied with `npm run db:migrate`; dev applies them on start).

Prisma does not model the hand-written SQL in the migrations: CHECK constraints, triggers (stock totals from `stock_movements`, immutable `audit_logs`, review text lock, …). Never let a generated migration drop them. All migrations so far are additive.

## Core tables

| Table | Purpose |
|---|---|
| `users` | Telegram users. Admin-login and store-login failure counters and locks |
| `staff`, `staff_roles` | Platform staff and permissions |
| `shops` | Stores. `owner_id` (nullable since 2027-01-03, unique), `status` PENDING/APPROVED/REJECTED/SUSPENDED, `plan` BASIC/PRO |
| `store_accounts` | Store login: `username` (unique, `^[a-z0-9_]{4,32}$`), `password_hash` (scrypt), `must_change`, `owner_name`, `bound_user_id`, `failures`, `locked_until`, `last_login_at`, `password_changed_at` |
| `shop_members` | OWNER / MANAGER / CLERK of a shop |
| `branches` | Shop locations; one default branch per shop |
| `books` | Shared catalog: one row per real book (barcode unique when known). `title_key` / `search_text` for Latin–Cyrillic search |
| `offers` | A shop's listing of a book: price (BigInt, tiyin = so'm × 100), quantity (maintained by trigger), status ACTIVE/HIDDEN, `archived_at` |
| `stock_movements` | Append-only stock journal; a trigger keeps `offers.quantity` and branch stock |
| `audit_logs` | Append-only journal (trigger blocks UPDATE/DELETE). Actions such as `store.create`, `store.login`, `store.passwordReset`, `shop.suspend`, `offer.adminHide` |
| `form_drafts` | Bot conversation state per user and form; survives restarts |
| `processed_updates` | Telegram update ids, for exactly-once handling |
| `outbox` | Messages to send; the worker delivers them with pacing |
| `settings` | Key/value platform settings (brand, maintenance, `sellerApply`, `publicUrl`, …) |
| `categories` | Category list with uz/cy/ru names. `other` added for quick store listings |

Order, payment, commission, delivery, review, promo and growth tables exist for the PRO plan and the Mini App.

## Migration `20270103090000_store_accounts`

```
ALTER TABLE shops ALTER COLUMN owner_id DROP NOT NULL;       -- a store can exist before its owner logs in
CREATE TABLE store_accounts (...);                           -- see above; FK shop_id ON DELETE CASCADE
ALTER TABLE users ADD COLUMN store_failures, store_locked_until;
INSERT INTO categories ('other', ...) ON CONFLICT DO NOTHING;
```

No data is changed or dropped. RLS policies, grants and triggers are not touched.

**Rollback** (only if the release is reverted, after a backup): `DROP TABLE store_accounts; ALTER TABLE users DROP COLUMN store_failures, DROP COLUMN store_locked_until;` and set `owner_id` back to NOT NULL **only if** no shop has a NULL owner.

## Backups

`infra/backup.sh` (daily in docker-compose) and `infra/restore.sh`. Make a backup before every migration in production.
