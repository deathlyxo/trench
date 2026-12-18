# 00 — Decisions, challenges and open questions

> **Update (13 Dec 2026): the current plan is [08 — Lean plan v2](08-lean-plan.md)**, an extension on real terminals plus a social HQ site at about $1–26/month. The decisions below on seasons, academy, coach, compliance and later payments still apply. The ones about our own terminal, data stack and hosting are on hold.

## The plan in one paragraph

Build a **Solana-only** web app first: a real-time paper-trading terminal where every fill is priced from a **real on-chain swap quote** (real slippage, real rugs, real honeypots), wrapped in an academy that **grades your own trades** and points you to the lesson you need. Competition runs in **monthly seasons with equal starting bankrolls**, Positions count at what they would actually sell for, and returns are penalised for drawdown, so the leaderboard measures skill, not who refilled most or who holds unsellable bags. Add the EVM chains (Robinhood Chain, BNB) together in Phase 2 because they share one code path. Charge money only once there is something worth paying for (analytics, KOL tracking, alerts); do not build payments for the MVP. Run it on **Cloudflare (edge) + Vercel (web) + one container service (engine) + Supabase (Postgres + auth)**. That costs **about $10–40/month in development** plus the market-data plan (about $350 once real-time streaming is needed), and **about $570–810/month at launch**. Market data is the largest single cost.

## Decisions that change the brief

| # | Brief says | Recommendation | Why |
|---|-----------|----------------|-----|
| 1 | Solana, BNB and Robinhood in the initial focus | **MVP = Solana only.** Robinhood Chain and BNB together in Phase 2. | Each chain needs its own quote path, fee model, token-safety checks and launchpad logic. Solana is where most of the trenches volume is: on 16 Nov 2026, Pump.fun did about $89M a day against about $0.24M on Four.meme. Robinhood Chain (an Arbitrum L2 on mainnet since 1 Jul 2026) and BNB are both EVM chains, so one code path covers both. |
| 2 | "Robinhood" | Read as **Robinhood Chain** (chain ID 4663), not the Robinhood brokerage app. | Memecoins are most of its DEX volume. Codex, GeckoTerminal and DexScreener cover it. **Please confirm.** |
| 3 | Deposit more virtual funds within limits; negative balances | **Seasons, with a Ranked and a Practice account.** Ranked: same bankroll for everyone, a limited number of "rebuys" that count against your return (your debt idea, made workable). Practice: free refills, never ranked. | Without this, the leaderboard rewards whoever resets most. Details in [05](05-economy-monetisation.md#1-virtual-economy). |
| 4 | Limit daily paper trades on the free tier | **Never limit trades.** Gate analytics, tracking, alerts and history instead. | Trades are the learning loop and your engagement metric. Each one costs about one quote call, close to free. |
| 5 | Behavioural feedback in Phase 2 | **Rule-based trade report card in the MVP.** AI coach summaries in Phase 2. | It is your main differentiator and is cheap with rules, *provided* each trade's market context is stored from day one. If it is not stored, it cannot be added later. |
| 6 | Payments as part of the monetisation planning | **No payments in the MVP.** Add them with Pro features in Phase 2. | There is nothing premium to sell until the analytics and tracking exist. Crypto billing is also the riskiest code in the system. |
| 7 | Skins "inspired by" Photon, Axiom, BullX, GMGN | Ship **layout archetypes** with our own names ("Scope", "Pro", "Lite"): 2 in the MVP. No brand names, logos or copied trade dress. | Teaches the same workflows without trademark or passing-off risk. Lessons can describe these as "common terminal layouts" without naming them. |
| 8 | Twitter/X monitoring | **Phase 3, Elite only, curated shared lists.** | The X API is pay-per-use, roughly $0.005 per post read, capped at 3M reads a month. Per-user keyword search is the expensive part. Use one shared poll of a curated KOL list. |
| 9 | Optional real coin deployment | **Drop it** for the foreseeable future. Keep simulated launches (a bonding curve run inside our own engine). | Real deployment turns an education site into a token-issuance tool, which brings scam, liability and regulatory exposure with no learning benefit. |
| 12 | "Trades" counted per fill (1 buy + 1 sell = 2) | **A trade is a round trip on one coin**: from the buy made while holding none of it until it is fully sold (18 Dec 2026, owner). Extra entries and partial exits inside it don't add trades; an open round counts. Leaderboard, profile and top coins all count this way (`round_counts`); buys and sells stay shown separately. | It matches how traders talk about trades and how the extension's Activity groups them. |
| 11 | Prices come from the server only (fills priced server-side) | **Extension trades are recorded on the site exactly as the extension filled them** (16 Dec 2026, owner). The server reads the market with the same shared reader (`_shared/price.ts`) and tags each trade `verified` or not, but never refuses one. | Refusing trades whose market cap the server saw differently left real positions stuck open on profiles (fast new coins, migrated pools). Trade-off: someone editing their extension's local data can put fake results on their profile. A verified-only leaderboard can use the tag later. |
| 10 | "Then enter the real market" | Keep the graduation moment, but **no affiliate or referral links to real trading tools at launch.** | In the UK, a referral to a crypto trading service is a financial promotion. The FCA has started enforcing (see [06](06-risks.md)). Revisit with a lawyer. |

## What makes this worth building

1. **Fills priced from real swap quotes** for your actual trade size. Slippage, price impact, failed sells on honeypots and rugs going to zero all happen the way they would with real money. Most paper-trading tools use mark price and teach bad habits.
2. **Feedback on your own trades**, each piece linked to a lesson, instead of generic articles.
3. **A fair competition**: seasons, equal bankrolls, ranking by return and drawdown.

## Open questions (your call)

1. Robinhood = Robinhood Chain? (assumed yes)
2. Company jurisdiction and target markets. This changes the compliance work a lot (UK FCA promotions, EU MiCA, US state law). The British spelling in the brief suggests UK; confirm.
3. Team size and the monthly budget ceiling. The roadmap assumes 2–3 developers and one designer.
4. Product name and brand. "Trench" is the repo name. Check the trademark before building the brand.
5. Real-money prizes for competitions? Default **no**: paid entry plus a prize can count as gambling (see [06](06-risks.md)).
