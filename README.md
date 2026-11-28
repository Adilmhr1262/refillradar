# RefillRadar

Never run out of everyday essentials.

A personal household consumption and refill tracker. Add supplies like toothpaste, shampoo, detergent or cooking oil, record how much you use, and RefillRadar estimates when each one will run out from your actual usage — so you can buy a replacement before it is gone.

## Features

- **Dashboard** — total supplies, running low, out of stock, refills due within 7 days, upcoming refills, recently updated supplies.
- **My Supplies** — add, edit, delete, search, filter (category/status) and sort (refill priority, alphabetical, recently added, lowest remaining). Each card shows remaining quantity, a progress bar, stock status, daily use and an estimated depletion date.
- **Usage History** — every consumption and refill event with date and quantity; filter by supply, event type and date range.
- **Settings** — light / dark / system themes, JSON backup export, strictly validated JSON import, CSV history export, delete-all gated on typing DELETE.
- Works offline after the first visit (service worker). Data stays in this browser only (localStorage). No account, no server, no external requests.

## How the predictions work

- **Daily use** = total used ÷ inclusive calendar days from the first to the last consumption date, counting both endpoint days (Nov 26–28 is 3 days, not 2). It needs at least 2 consumption events on different dates. One event, or several events all on one day, shows "Not enough usage data" instead of inventing a prediction. Predictions are estimates from past use; actual use varies day to day.
- **Runs out** = today + ceil(remaining ÷ daily use). 5.2 days left means it runs out during day 6.
- **Status** is derived, never stored: Out of Stock (0 left), Running Low (remaining at or below your low-stock threshold %), otherwise In Stock.
- **Refills due within 7 days** counts out-of-stock supplies plus any supply whose estimated depletion date falls within 7 days.
- History is kept when a supply is refilled or deleted. Refills never exceed capacity; usage never exceeds what is left; dates can never be in the future.

## Files

- `index.html` — app shell (Dashboard, My Supplies, Usage History, Settings)
- `styles.css` — all styling, light/dark themes, responsive 320px–1920px
- `app.js` — UI, routing, dialogs, forms
- `calculations.js` — pure date/rate/prediction math (also unit-tested in Node)
- `storage.js` — localStorage with in-memory fallback; corrupt data preserved for download
- `backup.js` — strict backup validation, JSON export, CSV export with formula-injection protection
- `sw.js` — offline cache; `manifest.webmanifest` — install metadata

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

```sh
npm test                  # Node unit tests (calculations, storage, backup)
npm run test:browser      # headless Firefox UI suite (needs playwright-core)
npm run test:responsive   # 320px and 1920px layout checks
npm run test:verify       # persistence, keyboard, offline verification
```

## Privacy

Everything is stored in your browser's localStorage. Nothing leaves the device.
