# TEST_REPORT

Everything below was run on Windows 11, Node 24.11.0, with embedded PostgreSQL in a throwaway temp directory. Last run: 2026-12-18.

| Check | Command | Result |
|---|---|---|
| Types (server + Mini App) | `npm run typecheck` | PASS |
| Unit + integration (real PostgreSQL, bot simulated through grammY) | `npx vitest run` | PASS: 10 files, 146 tests (132 + 8 ISBN + 6 admin login) |
| Mini App build | `npm run build` | PASS |
| Mini App in headless Chrome, 360 px, camera feed faked with a barcode video | `npm run e2e` | PASS: 20 steps (18 + 1 ISBN + 1 admin login) |
| Real ISBN providers (manual smoke run, ISBN only sent) | one-off script | Open Library: 9780140449136 found (title, author, publisher, year, pages). Google Books without a key: **HTTP 429**, shared daily quota exhausted |
| Search speed on 100k books | `npm run bench` | Not run |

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

- The live Telegram bot is running (polling) with the correct token, but nobody has clicked through it on a phone yet.
- The Mini App inside Telegram: reachable through a temporary Cloudflare quick tunnel (the URL changes whenever the tunnel restarts). Not yet opened on a phone.
- Manual phone checklists `docs/TEKSHIRUV-1..6.md`, the 5-store pilot, and Click/Payme sandbox payments.

## Known noise

- `pg` deprecation warning: "client.query() when the client is already executing a query". It doesn't break anything today but must be fixed before upgrading to `pg@9`.
