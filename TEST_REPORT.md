# TEST_REPORT

Everything below was run on Windows 11, Node 24.11.0, with embedded PostgreSQL in a throwaway temp directory. Last run: 2026-12-18.

| Check | Command | Result |
|---|---|---|
| Types (server + Mini App) | `npm run typecheck` | PASS |
| Unit + integration (real PostgreSQL, bot simulated through grammY) | `npx vitest run` | PASS: 9 files, 140 tests (132 before + 8 new ISBN tests) |
| Mini App build | `npm run build` | PASS |
| Mini App in headless Chrome, 360 px, camera feed faked with a barcode video | `npm run e2e` | PASS: 19 steps (18 before + 1 new ISBN step) |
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

## Not verified (needs a real environment)

- The live Telegram bot: `.env` has **no BOT_TOKEN**, so the bot has never been started from this machine.
- The Mini App inside Telegram: needs an HTTPS `PUBLIC_URL`.
- Manual phone checklists `docs/TEKSHIRUV-1..6.md`, the 5-store pilot, and Click/Payme sandbox payments.

## Known noise

- `pg` deprecation warning: "client.query() when the client is already executing a query". It doesn't break anything today but must be fixed before upgrading to `pg@9`.
