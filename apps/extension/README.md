# Trench extension (Chrome MV3 side panel)

Reads the active tab's URL (GMGN, Pump.fun, DexScreener), shows the token's live market data and coach tips, and places paper orders through the `place-order` Edge Function. It never touches the page itself.

## Run it

```
npm install                          # from the repo root
npm run build -w @trench/extension   # → apps/extension/dist
```

Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → pick `apps/extension/dist`. Click the Trench icon to open the panel.

Sign-in and trading need `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the repo's `.env.local` (see `.env.example`), then rebuild. Without them, the panel still shows prices and quotes.

`npm run watch -w @trench/extension` rebuilds on save; reload the extension at `chrome://extensions` afterwards.

## Preview without Chrome

```
npm run build -w @trench/extension && npm run preview -w @trench/extension
```

Open `http://localhost:5179/?url=https://pump.fun/coin/<mint>`. `dev/chrome-stub.js` fakes the few `chrome.*` calls the panel makes.

## Files

- `src/panel.ts`: panel UI and order flow. Network text is rendered with `textContent` only.
- `src/coach.ts`: pre-trade tips and result messages (tested in `coach.test.ts`).
- `src/api.ts`: Supabase auth, the user's own rows (via RLS) and `place-order`.
- Quote preview reuses `supabase/functions/_shared/fill.ts`, the server's own fill maths.
