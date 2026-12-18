# TEST_REPORT

Everything below was run on Windows 11, Node 24.11.0, with embedded PostgreSQL in a throwaway temp directory. Last run: 2026-12-18.

| Check | Command | Result |
|---|---|---|
| Types (server + Mini App) | `npm run typecheck` | PASS |
| Unit + integration (real PostgreSQL, bot simulated through grammY) | `npx vitest run` | PASS: 16 files, 182 tests (incl. 6 in `tests/store.test.ts`) |
| Mini App build | `npm run build` | PASS |
| Mini App in headless Chrome, 360 px, camera feed faked with a barcode video | `npm run e2e` | PASS: 22 steps |
| Real ISBN providers (manual smoke run, ISBN only sent) | one-off script | Open Library: 9780140449136 found (title, author, publisher, year, pages). Google Books without a key: **HTTP 429**, shared daily quota exhausted |
| Search speed on 100k books | `npm run bench` | Not run |

## Bot redesign tests (`tests/store.test.ts`, last run 2026-12-18: 6/6 PASS)

Driven through the real bot handlers with real buttons (a button that isn't on screen fails the test).

1. **Superadmin journey:** create a store through the wizard (auto password, skip optional fields, confirm). A duplicate username (any case) is refused and nothing is created. Only a scrypt hash is stored. The plain password is not in the audit log, form drafts or the account row. List, open, edit name, suspend with confirm, resume, history.
2. **Store-owner journey:** login (wrong password counted, password message deleted), forced password change (menu buttons blocked until then, mismatch rejected). Add a book with invalid price/quantity re-asked. A double tap on Save creates one offer. Edit price, set quantity 0 (shown as sold out), +1. Duplicate title refused. Search, inventory totals, logout (owner unbound, books kept, old buttons dead). Another Telegram account is refused until the superadmin resets the password; then it logs in.
3. **Lockout:** 5 wrong passwords lock the account and notify the superadmin.
4. **Customer journey:** no login; menu Books/Stores/Search/Help/Store login/Language. All books show each store's price and stock separately; quantity 0 hidden; usernames never shown. Store list, Cyrillic search for a Latin title. Owner and superadmin callbacks pressed by a customer do nothing and change no data.
5. **Isolation:** store A presses B's book, price, stock, hide, delete and author buttons and even submits a forged edit form for B's offer: B's offer is unchanged. A can't open superadmin screens or start the create-store wizard. Suspending B hides its books from customers without deleting them, and B's owner sees the suspended notice. The superadmin's global catalog shows both stores.
6. **Default config:** the public application is off: `/start seller` opens the login screen without an application button.

Existing tests updated for the new navigation (language → customer menu; seller application is reached through `Do‘kon kirish` when `sellerApply` is on, which the test harness enables for the older flows).

## New tests (`tests/isbn.test.ts`)

1. Open Library response is mapped and cleaned (whitespace, duplicate authors).
2. Google Books is the fallback; a result whose ISBN doesn't match exactly is ignored.
3. If a provider fails and nothing is found, the lookup throws (not cached). If every provider answers "not found", it returns null. The API key is passed through.
4. Results missing a title or author are rejected; out-of-range fields become null.
5. Seller API returns the suggestion and caches it. Local EAN-13 codes and books already in the catalog never trigger an outside request.
6. Provider down: the card opens for manual entry, nothing is cached, and the next lookup asks again.
7. Bot: the suggestion is shown, "To'g'ri, davom etish" skips title and author, and the saved card has publisher, year and pages and is PENDING for moderation.
8. Bot: "Qo'lda kiritish" starts the normal empty form.

## Admin login tests (`tests/admin-login.test.ts`)

1. Hash round trip: the login is case-sensitive and never appears in the hash.
2. Bot: screen 1 is language, screen 2 is buyer/seller plus a small Superadmin button. A wrong login leaves 4 tries. The correct login opens admin. Login messages are deleted from the chat. Logging out closes admin again. Audit trail recorded.
3. Non-staff with the correct login: same "wrong" answer, no admin.
4. 5 wrong tries lock entry for 15 minutes (the correct login is refused too), and superadmins are notified.
5. API: `/api/admin/*` returns 404 until login. Login opens it, logout closes it.
6. API: a non-staff user with the correct login still gets nothing.

Live system (2026-12-18): the real login hash is set in `.env` and both migrations are applied to the local database (`admin_*` columns present, 12 triggers intact). Bot and tunnel healthy.

## Not verified (needs a real environment)

- The live Telegram bot is running (polling) with the correct token, but nobody has clicked through it on a phone yet. That includes the new store-login and superadmin flows.
- The Mini App inside Telegram: reachable through a temporary Cloudflare quick tunnel (the URL changes whenever the tunnel restarts). Not yet opened on a phone.
- Manual phone checklists `docs/TEKSHIRUV-1..6.md`, the 5-store pilot, and Click/Payme sandbox payments.

## Known noise

- `pg` deprecation warning: "client.query() when the client is already executing a query". It doesn't break anything today but must be fixed before upgrading to `pg@9`.
