# KitobBor dizayn tizimi

The Mini App's look, kept in one place. The code lives in `apps/miniapp/src/style.css` (the "iOS uslubi" section is the main layer), `icons.tsx` and `tabbar.tsx`.

## Principles

1. **One screen, one main action.** The main button is `className="primary"`. The rest are plain or folded inside a "⋯ Ko'proq" `<details className="panel more">`.
2. **Nothing is deleted, only folded.** Rarely used features stay inside `<details>` panels.
3. **Real data only.** Empty states say so honestly (`.empty`, `.shelf`). No fake figures.
4. **Telegram theme.** Colours come from `--tg-theme-*`, so the app follows the user's light and dark theme.

## Tokens

| Token | Value | Purpose |
|---|---|---|
| `--bg` | `--tg-theme-secondary-bg-color`, `#f2f2f7` | Page background |
| `--card` | `--tg-theme-section-bg-color`, `#fff` | Cards, lists |
| `--brand` | Settings → brand colour | Main colour |
| `--tint` | brand 14% | Background of plain buttons |
| `--on-tint` | brand 62% + text | Text on a tinted background (readable in dark mode too) |
| `--fill` | text 8% | Input field background |
| `--sep` | text 12% | Thin separators |
| `--shadow` | 2 layers, 4% | Card shadow |
| `--r` | 14px | Corner radius |

## Typography

- Base: 17px / 1.4, system font (SF Pro, Segoe UI, Roboto).
- `h1` is 30px/700. `h2` is 21px/700. The brand name in the header is 20px.
- **Minimum 16px.** The only exceptions are the header and the bottom tab bar (a short label under an icon, 13px). `tests/e2e.ts` checks this automatically.

## Size and spacing

- Every button, `select` and `summary` is at least **44px** tall (e2e checks this).
- At 360px wide there is no horizontal scroll (e2e checks this).
- `main` has a 14–16px gap. Cards have 16px padding.

## Components

| Class or component | Where |
|---|---|
| `header` | Sticky and blurred. Holds the brand and the small "Superadmin" button in the corner. |
| `nav.sections` | iOS segmented control: "Kitob olaman" / "Kitob sotaman". |
| `TabBar` (`.tabbar`) | Buyer's bottom bar: Bosh, Sevimli, Savat (number badge), Buyurtmalar, Profil. |
| `.tiles` / `Tile` | Large-icon buttons on the home page (Do'konlar, Topib bering, AI). |
| `.panel`, `details.panel` | Grouped card. Its `summary` has a rotating `›` chevron. |
| `.list` | iOS grouped list with inset separators. |
| `Facts` | "Label — value" table. |
| `.chips` / `.chip` | Short status lines (the seller's "Bugun" card). |
| `.alert` | Warning, for example "view-only mode". |
| `.empty`, `.shelf` | Empty state. |
| `.skeleton` | Loading. |
| `Problem` | Error text (from the server's `err.*` key). |

## Icons

- In the app: line SVG from `icons.tsx`, 24px, `stroke="currentColor"`, 1.8px stroke. The colour comes from the text.
- In the chat (bot): emoji, because Telegram buttons cannot show SVG.
- To add a new icon, add a 24×24 path to the `icons` object.

## States

Each page is wrapped in `Loaded`:
- loading → `.skeleton`;
- error → `Problem` with a "Qayta urinish" button;
- empty → `.empty`;
- data → the content itself.

## Language

uz (Latin) and ru are written by hand. `cy` (Cyrillic) is generated with `node scripts/gen-cyrillic.ts`. Text that only staff should see (`adm.*`, `admin.*` and so on) is never sent to ordinary users.
