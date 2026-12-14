# Trench extension (Chrome MV3 side panel)

Paper trades memecoins beside the token page you're on. Real prices, fake money.

- **Sites:** Axiom, GMGN, Padre (pump.fun's terminal, trade.padre.gg), DexScreener. Pump.fun itself is not targeted. The token is read from the tab's URL only; the extension never touches the page.
- **Chains:** Solana (SOL), BNB Chain (BNB), Robinhood Chain (ETH). Axiom pages that don't say which EVM chain they're on are looked up on both EVM chains.
- **Trading:** market buys and sells, limit buys, take-profit and stop-loss orders (triggered on market cap). Orders keep filling while the panel is closed (background alarm every 30 s; every 5 s while the panel is open).
- **Fills:** the same rules as the server ledger (`supabase/functions/_shared/fill.ts`). The panel quotes, waits the chosen speed's latency, re-reads the live pool, then fills: constant-product price impact that can't be gamed by splitting orders, a 1% platform fee, the chain's network and priority fees, a 10% pool cap, and slippage failures that still pay the network fee.
- **Instant Trade** (default mode): P1–P3 presets for buys and sells, four one-click buttons each (every click is a market order), per-preset slippage and speed, ✎ to edit, and the position (balance, bought, sold, P&L) underneath. **Advanced** mode keeps the quote, coach tips, limit, TP and SL.
- **Chart lines:** on Axiom, GMGN and Padre, a green line at the average market cap of your paper buys and a red one at the average of your sells (current position), drawn on the site's own TradingView chart. They're locked, never saved to the site's layout, follow a switch between MC and price view, and can be turned off in settings. `content.ts` (isolated world) reads the wallet and posts the averages; `chart-lines.ts` (page world) draws them through the chart iframe's `tradingViewApi`. Verified on GMGN; Axiom and Padre need a login, so they're unverified but use the same library.
- **On-chain streaming (`stream.ts`, `pools.ts`):** while the panel is open, every open position and the token on screen stream from the chain over one free websocket per chain (PublicNode, no key):
  - Solana: `accountSubscribe` on pump.fun bonding curves and PumpSwap vaults (plus the pool's virtual SOL reserve). The official `api.mainnet.solana.com` refuses browser/extension origins, so it can't be used.
  - BNB Chain: PancakeSwap v2. PublicNode serves block subscriptions but not log subscriptions, so each held pool's `getReserves()` is read on new blocks, at most once a second per pool.
  - Robinhood Chain and other DEXes (Raydium, Meteora, Pancake v3, four.meme): not streamed yet. They use the chart feed and polling.
  Chain ticks carry exact reserves and take priority over the chart feed and the API. The panel shows LIVE with the source on hover.
- **Live market cap:** on Axiom, GMGN and Padre the panel follows the site's own chart, which the site streams over its websocket. `chart-lines.ts` reads the newest candle about once a second, `content.ts` converts it to a market cap and relays it, and `market.ts` (`applyTick` / `withLive`) reprices the pool along its constant-product curve. P&L, position value, fills and orders all use it, and the panel shows LIVE while it flows. Elsewhere, and for other open positions, prices come from DexScreener every 4–5 s.
- **Market cap first:** the panel shows market caps and money (position value, bought, sold, P&L), never token counts or per-token prices.
- **Coach tips** before each trade (`coach.ts`).

## Wallet: local first

Until the HQ site is live, the wallet lives in `chrome.storage.local` (`wallet.ts`), so the extension works with no account or server. Starting balances are 10 SOL, 1.5 BNB and 0.4 ETH, and you can top them up or reset them in the panel.

Every trade carries an idempotency key (`id`, `ext-<uuid>`) and a `synced: false` flag (`ledger.ts`), so trades can be replayed into the HQ ledger once accounts exist there. `api.ts` (Supabase sign-in and `place-order`) is kept for that sync but isn't loaded by the panel yet.

## Run it

```
npm install                          # from the repo root
npm run build -w @trench/extension   # → apps/extension/dist
```

Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → pick `apps/extension/dist`. Click the Trench icon to open the panel, then open a token on Axiom, GMGN or Padre.

`npm run watch -w @trench/extension` rebuilds on save. Reload the extension at `chrome://extensions` afterwards.

## Preview without Chrome

```
npm run build -w @trench/extension && npm run preview -w @trench/extension
```

Open `http://localhost:5179/?url=<a token page URL>`, e.g. `?url=https://axiom.trade/meme/<pair>`. `dev/chrome-stub.js` fakes the `chrome.*` calls the panel makes and keeps the wallet in the page's localStorage.

## Restyling

All colors, sizes, radii and fonts are CSS variables in **`src/theme.css`**. `src/panel.css` holds layout only and reads those variables, so a redesign starts and mostly ends in `theme.css`.

## Files

- `src/panel.ts` / `panel.html`: panel UI. Network text is rendered with `textContent` only.
- `src/market.ts`: multi-chain market data (DexScreener, GeckoTerminal fallback for pools DexScreener can't size) and page → token resolution.
- `src/ledger.ts`: pure wallet state and fill maths (tested in `ledger.test.ts`).
- `src/wallet.ts`: storage, Web Lock and order execution, shared by the panel and the background worker.
- `src/chains.ts`: per-chain fees, presets and starting balances.
- `src/background.ts`: opens the panel; fills orders on an alarm.
- `src/coach.ts`: pre-trade tips.
