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
- **Entries and exits** (panel, Activity, chart lines, profile) are the market cap each fill actually executed at
  (`filledMcap`: impact and coin tax in, our fee out), not the market cap before it; record-trade keeps the latter as
  `spot_mcap_usd` for its check.
- **Trading:** Instant mode (P1–P3 presets, one-click; ✎ edits them in place, same positions, as white values in gray boxes; **Inits.** (sell
  initials) at the right of the sell line sells just enough to take back what is still in the coin, `initialsPct`) and Advanced (limit, take-profit, stop-loss on market cap); with the panel open, orders fire on every live tick of their coin (chart ticks for the coin on screen, chain streams for held coins and coins with open orders), so a wick between polls still fills; the poll is every 5 s open, 30 s closed; triggers accept 73K / 1.2M). Fills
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

Every launchpad curve and DEX pool below is read **from the chain** (exact price, exact depth for fills); DexScreener
(price checked against its reserves) and GeckoTerminal's busiest pool are only fallbacks. Decoders: `solana.ts`,
`evm-curves.ts` (tested on live values in `launchpads.test.ts`); readers: `solanaPool`, `evmCurve`, `v4Pool`, `evmPool`.

| Chain | On a launchpad curve (New / Almost bonded) | Migrated |
|---|---|---|
| SOL | pump.fun (incl. 2B-supply "mayhem" curves and curves quoted in another coin, followed up to 3 coins deep), Meteora DBC (depth from the active curve segment), Raydium LaunchLab (pool = PDA of the mint) | PumpSwap, Meteora DAMM v2, Raydium CPMM |
| BSC | four.meme (TokenManager2 `_tokenInfos`: BNB or USDT quote), flap.sh (portal `getTokenV7`) | PancakeSwap v2/v3, also pools paired with a token instead of BNB |
| RH | flap.sh (portal), Pons v2 (per-coin curve contract), Pons v3 / lift.fun (Uniswap v4 pools with a hook) | Uniswap v3, Uniswap v4 (StateView `getSlot0`/`getLiquidity`) |

A coin no listing prices from the chain yet is found from its own latest transactions (`discoverSolanaPools`, the
deepest pool wins); a migrated Meteora coin on the "Customizable" fee option is found that way too (its DAMM v2 pool
can't be derived). flap.sh coins can tax buys and sells (seen 9-10%): the rate rides on the market's pool (`taxBps`) and
every fill, quote and exit value pays it; Token info shows it. Launchpads' own swap fees (about 1%) are not modelled.
Free RPCs drop calls under load: every RPC call is retried once. `scripts/audit-trenches.ts` (4 coins at a time, so it measures what users see, not its own burst) re-runs the live check
against GMGN's Trenches (instructions in the file). **Market cap = price × the chain's supply**, as GMGN, Axiom and Padre count it: the mint's supply on Solana,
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
fire on a drained coin (at 0); buy orders never fire into one. Uniswap v4 pools (RH) are read through StateView; their
two tokens come from PositionManager, or from the listing when PositionManager has no record (Long.xyz adds liquidity
with its own contract; its `…1e18` coins are quoted in DJT). Long.xyz coins have no picture we can fetch (its app sits
behind a bot check).
A four.meme coin that finished its curve (status 3, no curve tokens left) is read from its PancakeSwap v2 pool, which
`getPair(coin, quote)` on the factory names, so it doesn't wait for DexScreener to list the pool (seen: ANON, quoted
in ZEC, showed "no tradable pool" right after graduating).
Graduations on every launchpad find the new pool without a listing (checked 18 Dec 2026): pump.fun, Meteora DBC and
Raydium LaunchLab from the coin's own recent transactions (`discoverSolanaPools`), flap.sh from its portal, four.meme
from PancakeSwap's factory, and RH Uniswap v4 pools (Pons v2 graduates, Pons v3, lift.fun, Long.xyz) from the
PoolManager's `Initialize` events over ~6 days, oldest first, deepest wins (anyone can add empty pools: seen 6-9 per
coin, and lift.fun's API can name an empty one).
**Orders (18 Dec 2026 trader check):** a limit buy and a stop loss must sit below the market cap now and a take profit
above it (`triggerProblem`, enforced in the form and in `addOrder`); switching mode starts from that mode's default
target (a take profit's 2x left in place made a stop loss sell the whole position at once). Toasts show the executed
market cap, like positions and Activity. Token info shows "–" for anything GoPlus doesn't know yet (it showed
"Holders 0, Top 10 0.0%" as if checked), and no "LP burned" for Uniswap v3 / v4 NFT positions. GoPlus's RH records can
be stale (seen: a 5-month-old coin with 6 holders listed).
**Win rate on the site** is per closed trade with ±5% as breakeven, like the extension (migration `win_rate_per_trade`).
**Trades on the site** are round trips per coin (docs/00 #12): `round_counts` (migration `trades_as_rounds`) feeds the
leaderboard, the profile's Trades cell and top coins; buys and sells are still shown under it.
**Load (18 Dec 2026 recheck):** the panel re-reads open positions in the background; those reads share 4 slots
(`inSlot` in `market.ts`), a reading under 10 s old is reused by the 15 s marks and the stream sync, and drained coins
are re-read once a minute. The coin on screen skips the queue. Pictures found are kept in `chrome.storage`
(`trench.images`, newest 3000), and coins with no picture yet are retried 15 s, 30 s, 1 min … up to 5 min apart.
Before this, every panel open looked up every listed coin's picture at once and retried misses every 15 s, which got
four.meme to refuse us for 15 minutes, and many open positions flooded the free RPCs (slow coin, missing pictures).
Every bug found live is a test in `price.test.ts`, `market.test.ts`, `pools.test.ts`.

- **Token info speed** (18 Dec 2026): the card starts loading when the page's coin is known (not after the price), draws
  RugCheck / GoPlus + Dex Paid at once (~1 s) and swaps in our live chain stats when they arrive (`tokenSafety` returns
  `{ early, full }`). `token-stats` reads holders from Helius's token-account index (`getTokenAccounts`, by mint; the plain
  `getProgramAccounts` is refused for busy coins), answers after holders / Top 10 / Dev (~1.3 s) and finishes bundlers,
  snipers and fresh wallets in the background at a lower share of Helius's rate; the card asks again every 4 s until
  they are in.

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

SOL / BSC / RH tabs (`?c=`) on profile, leaderboard, portfolio, with live holding values on every chain (`lib/holdings.ts`:
the same shared reader as the extension, tax included; was Solana-only through JJ's `_shared/market.ts`); round-trip trade history (`RoundsTable`); click any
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
  The extension's icon and the panel's logo are the site's glowing candle (`apps/extension/icons/logo.svg`, rendered to `icon16/32/48/128.png` with `sharp`; re-render them if the logo changes).
- **How the owner wants chats to work:**
  - Rebuild the extension yourself after every change (`npm run build -w @trench/extension`). Never ask the owner to
    rebuild; tell them only to reload it at `chrome://extensions`.
  - Fix every bug you find in one pass, then report. Don't end turns offering to fix X, then Y.
  - Ask only about decisions that are truly the owner's (a paid service, a change to docs/00, anything outside the
    task).

## Open items

- **Deploy Boot Camp progress (JJ, 18 Dec 2026):** migration `20261218173901_boot_camp_progress.sql` (lesson_passes table, `pass_lessons`, `certified_at`; the certificate needs every lesson plus `final-exam`) is not on the live project yet; JJ's Supabase login can't see it. Run `npx.cmd supabase db push --remote` from a linked machine. Until then the site keeps progress in the browser and shows no certificate rings. Adding a lesson means a new migration that replaces `boot_camp_lessons()` (a test checks it matches `content/academy/lessons.json`).
- **Rotate the Helius key** (it was pasted into a chat), then `npx.cmd --yes supabase@3.6.0 secrets set HELIUS_API_KEY=...`.
- Moving the database to another region means a new project and migrating (owner asked; region not chosen yet).
- Gaps from the 18 Dec trader check: coins no listing knows yet show "Age –" (no free source for a launch time);
  when a coin's own metadata points at a picture that won't load, the panel shows its initials instead of trying
  another source; the site's Coins page shows DexScreener's figures as listed (it lagged a graduated Meteora coin at
  $2.1K vs $22.6K): it is JJ's page and pricing ~30 coins every 30 s from the chain would exceed the free RPC.
- Not available from free sources: Phishing, Pro traders; BSC/RH bundlers/snipers (Solana only for now).
- Not decoded yet (priced from DexScreener/GeckoTerminal only): Meteora DLMM, Orca Whirlpools, Raydium CLMM/AMM v4,
  Rialto's own launch curve on RH. GMGN prices coins quoted in another pump.fun coin as if the quote were dollars (seen:
  $1.44M for a coin worth ~$0.05); we don't copy that.
- Padre's token route is confirmed (`/trade/<solana|bsc|robinhood>/<token>`, public pages) and parsed exactly. Axiom
  checked signed in (18 Dec 2026): token pages are `/token/<mint>?chain=sol`, the chart is TradingView in a same-origin
  blob iframe plotting USD market cap, symbol `AXIOM-CHART-V1|TOKEN|SOL|USD|1|<MINT>|<MINT>`; chart-lines.js draws avg
  buy / sell and order lines at the right market caps. Padre checked signed in too: its chart always plots USD *price*
  (the Price/MCap toggle only relabels the axis), symbol `SOLANA-<POOL>` (the pool, matched via the market's pair);
  lines are converted to price by `chartScale` and land on the matching market caps in both modes.
- Real Chrome not fully verified for: side-panel auto-open (the chart lines were checked in a browser on GMGN, Axiom and
  Padre by loading the built chart-lines.js into each page).
- When the site gets a real address: add it to the extension (`SITE_URL`, `link.ts` match in `manifest.json`) and to the
  Supabase auth redirect URLs.
- JJ's server `_shared/market.ts` still has the negative-liquidity bug fixed in the extension long ago.
