# 09 — `abdo` branch: progress and handoff (16 Dec 2026)

Read this first when continuing the extension or the extension ↔ site integration in a new chat. It records what is
built, how it fits together, what was decided, and what is still open. Keep it current: update it in the same commit as
the change.

## Who works where

- **`abdo`** (owner: ABDO) owns `apps/extension` and the extension ↔ site integration (sync, `/connect`, profile and
  portfolio trade history, chain tabs, coin pictures, live updates).
- **`JJ`** builds the HQ website (KOL tracking, profiles, academy). `abdo` was forked from `JJ` at `b73a2b9`; JJ's later
  work, if any, isn't merged. JJ should stop editing `apps/extension` and should rebase onto `abdo` (or merge it) before
  touching the profile functions, `apps/web/app/(hq)/u`, `portfolio`, `leaderboard`, or `supabase/functions/_shared`.
- The owner pushes manually. Chats commit, never push (see CLAUDE.md).

## The extension (`apps/extension`)

Chrome MV3 side panel, local-first paper wallet (`chrome.storage.local`, Web Lock), for **SOL, BSC, RH** (Robinhood
Chain, ETH) on **Axiom, GMGN, Padre** (pump.fun's terminal, `trade.padre.gg`); DexScreener pages are parsed too.

- Panel shows only on those three sites and opens on the first click there (`background.ts`, `content.ts`).
- **Pricing:** everything in market cap, never token counts. One shared reader for the extension *and* the server:
  `supabase/functions/_shared/price.ts` (see below). Live layers on top: on-chain streams (`stream.ts`: pump.fun curve,
  PumpSwap, Pancake v2 over PublicNode websockets) and the site chart's latest candle (`chart-lines.ts` → `content.ts`).
- **Trading:** Instant mode (P1–P3 presets, one-click) and Advanced (limit, take-profit, stop-loss on market cap). Fills
  simulate fees, impact, slippage (`ledger.ts`, JJ's `_shared/fill.ts`). Repaired on load: fills whose recorded price is
  >10× off what they paid (`repairTrade`).
- **Chart lines** on the site's TradingView chart: avg buy (green, dashed) / avg sell (red, dashed), and each open order
  (dotted, "Limit 0.5 SOL", "TP 100%"); labels on the right. Handles USD/coin and MC/price charts (`chartScale`).
- **Lists** follow the chain you're on (positions, Activity round trips, orders). Win rate counts ±5% as breakeven;
  clicking it opens your closed positions on the site.
- **Token info card** (bottom, only while a coin is open, `safety.ts`): SOL from our `token-stats` function (live from
  the chain: holders, Top 10, Dev, Bundlers, Snipers, Fresh wallets) with RugCheck for insiders, authorities, tax, LP;
  BSC/RH from GoPlus; Dex Paid from DexScreener. Green = healthy, red = not. Refreshes ~3 s after each live trade.
- **Coin pictures:** shared lookup `_shared/images.ts` (DexScreener, Jupiter, mint metadata, four.meme, on-chain
  logo/tokenURI/metaURI, GeckoTerminal), shown through the wsrv.nl resizer.
- **Site link:** ⚙ → HQ profile → *Connect to Trench HQ* opens the site's `/connect`, which hands the extension a
  one-time sign-in pass (`link-extension`; no second email). Shows "Signed in as @handle", View profile, Sign out
  (extension only). Each fill is sent to `record-trade`; trades the site doesn't have are re-sent oldest first.
- Reset paper wallet (connected) also deletes the practice accounts on the site (`reset_practice`).

## Price reader (`supabase/functions/_shared/price.ts`) — one source for extension and server

Freshest first: Solana pump.fun curve (also curves quoted in other tokens, e.g. NVDAx) and PumpSwap pools read from the
chain; BSC/RH busiest v2/v3 pool against BNB/ETH read from the chain; then DexScreener with its price checked against
its reserves (it is sometimes off by a decimals factor) and pools without liquidity skipped; then GeckoTerminal's
busiest pool. **Market cap = price × the chain's supply**, as GMGN, Axiom and Padre count it: the mint's supply on Solana,
totalSupply on BSC/RH with burned tokens included (`chainSupply`, cached 10 min). DexScreener's own market cap uses its
"circulating" guess (seen: 208M of a 1B BSC coin, every market cap 4.8x low, chart lines drawn off-screen), so it is only
a fallback, and only from a listing at $100 or more (it rounds to the cent: a dead $0.03 listing made OLLIE 18% high).
Fills recorded with the wrong supply are repaired in the extension (`repairMcap`: what the fill paid × supply).
Every pool read from the chain is remembered per coin with its supply (`knownPools`), and read again when neither
DexScreener nor GeckoTerminal names one (GeckoTerminal refuses past ~30 calls a minute). The extension keeps the list in
`chrome.storage.local` (`trench.pools`), so a cold background worker still prices coins it has seen.
A pool read from the chain holding under $100 of the chain's coin is drained (a rug): price and market cap are 0, the
panel shows "Pool emptied", and fills still sell into what is left (about nothing), so positions are valued at ~0.
Fills there record market cap 0; `record-trade` accepts them (and a sell's proceeds below 0, i.e. less than its fees,
sent signed) and tags them verified when its own reading also sees the pool drained. Stop-losses and other sell orders
fire on a drained coin (at 0); buy orders never fire into one. Uniswap v4 pools (RH) can't be read on chain: listings only.
Every bug found live is a test in `price.test.ts`, `market.test.ts`, `pools.test.ts`.

## Server (Supabase)

- **Project:** `kilvqbouzmcxmzvycmrp` ("trench", Mumbai), on the owner's own account (org "Trench"). JJ's old project
  `hmuximqfdpgpundwgcua` is no longer used by `abdo`. Free plan: pauses after ~1 week idle; built-in email sends only a
  few sign-in codes an hour.
- **Edge Functions:** `record-trade` (records extension fills exactly as filled, tags `verified`; decision #11 in
  00-decisions), `link-extension`, `token-stats` (Helius; secret `HELIUS_API_KEY`), JJ's `place-order` (not deployed
  here). `verify_jwt` is off for all; each checks auth itself where needed (`token-stats` is public).
- **Migrations added on `abdo`:** `extension_sync` (RH accounts, 10 SOL / 1.5 BNB / 0.4 ETH, cash in 1e9 units of the
  chain coin on every chain, `add_refill`, per-chain profile functions), `profile_rounds` (round trips),
  `my_rounds`, `reset_practice`, `token_images` (`tokens.image_url`), `trades_realtime` (Realtime on trades).
  All applied to the live project.
- **Helius credits** are used only by `token-stats`, only while a panel is open on a Solana coin: holders/Top 10 at most
  every 10 s per coin (shared), launch buyers and wallet freshness once per 10 min. Check the Helius dashboard for usage.

## The site (`apps/web`) — parts `abdo` changed

SOL / BSC / RH tabs (`?c=`) on profile, leaderboard, portfolio; round-trip trade history (`RoundsTable`); click any
amount to switch coin/USD (`Money`); coin marks; coin pictures (`CoinPic`); `/connect`; live updates (`useLiveTrades`:
Realtime for your own trades, 15 s polling otherwise).

## Working on this machine (Windows)

- Node 24 at `C:\Program Files\nodejs`. In PowerShell `npx` is blocked by the execution policy: use **`npx.cmd`**.
- `.env.local` (repo root, gitignored) holds `SUPABASE_URL` / `SUPABASE_ANON_KEY` of the project above; the extension
  build and the site read it. Never put the service-role key or the Helius key there.
- Checks before every commit: `npx vitest run` (all tests, incl. PGlite DB tests), `npx tsc --noEmit`,
  `npm run build -w @trench/extension`, `npm run build -w @trench/web`.
- Deploy (project is linked in `supabase/.temp`): `npx.cmd --yes supabase@3.6.0 db push --linked --yes`,
  `npx.cmd --yes supabase@3.6.0 functions deploy <name> --use-api --yes`. `migration new` has hung here: creating the
  file with a UTC timestamp name (`YYYYMMDDHHMMSS_name.sql`) works too.
- Previews (`.claude/launch.json`): `extension-panel` (port 5179, `?url=<site page>` picks the page), `web` (port 3000).
  Load the extension unpacked from `apps/extension/dist` and reload it at `chrome://extensions` after each build.

## Open items

- **Rotate the Helius key** (it was pasted into a chat), then `npx.cmd --yes supabase@3.6.0 secrets set HELIUS_API_KEY=...`.
- Moving the database to another region means a new project and migrating (owner asked; region not chosen yet).
- Not available from free sources: Phishing, Pro traders; BSC/RH bundlers/snipers (Solana only for now).
- Fresh coins on four.meme / Raydium LaunchLab / Meteora / RH launchpads price only once listed (no chain decoder yet);
  RH Uniswap v4-only coins have no pool depth, so the extension can't fill them.
- Real Chrome not fully verified for: side-panel auto-open, chart lines on Axiom/Padre (login needed), Padre's exact URL
  format.
- The site's live position values (holdings) are SOL-only; BSC/RH show "–".
- When the site gets a real address: add it to the extension (`SITE_URL`, `link.ts` match in `manifest.json`) and to the
  Supabase auth redirect URLs.
- JJ's server `_shared/market.ts` still has the negative-liquidity bug fixed in the extension long ago.
