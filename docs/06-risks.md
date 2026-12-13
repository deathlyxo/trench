# 06 — Risks, security & compliance

Ranked by likelihood × impact within each group.

## Technical & data

| Risk | Impact | Mitigation |
|---|---|---|
| **Data provider latency or coverage gaps** on brand-new tokens (pump.fun launches are continuous) | Users can't trade the very newest tokens, so the trenches feel fake | M0 bake-off that measures time from launch to first price on our screen. Helius RPC fallback reading curve state directly. Show "indexing…" honestly. |
| **Provider outage or stale prices** | Wrong fills, which ruin trust and the leaderboard | Reject orders when the price is older than 5 s (`failed_stale`). Secondary fallback (GeckoTerminal/DexScreener) for display only, never for fills. Status banner. |
| **Data cost spikes** as users grow | Margin wiped out | Ref-counted subscriptions, shared discovery polling, coalesced fan-out, alerts at 80% of plan quota |
| **Data licence forbids redistribution** | Forced migration or legal exposure | Get written confirmation of end-user display rights before choosing |
| **Thin-liquidity manipulation**: a user creates or pumps a tiny real pool to inflate their paper portfolio | Leaderboard fraud | Leaderboards use exit value only, with honeypot and frozen tokens valued at 0. Own-impact pricing so split orders can't dodge impact. Cap total position at 10% of pool liquidity and 25% of equity (Ranked). On-chain mint checks (freeze authority, Token-2022 hooks and delegates) at order time. Ranked excludes tokens below a liquidity/age floor. Flag accounts whose profit concentrates in one micro-pool. |
| **Paper trades don't move the market** | Slightly flattering results | Size cap plus an explicit lesson on the limitation |
| **Jupiter rate limits / API changes** (lite-api deprecation is pending) | Fills fail | Use `api.jup.ag` with a key from day one. Constant-product fallback. Budget for a paid tier at launch. |
| **Ledger bugs** | Corrupted balances | Append-only ledger, CHECK constraints, row locks, idempotency keys, nightly invariant check, property tests |
| **WebSocket scale** | Lag during market frenzies | Coalescing, horizontal gateways + Redis, load test at 3× the expected peak in M5 |

## Security (application)

| Threat | Control |
|---|---|
| **Supabase RLS misconfiguration** (the most common Supabase data leak) | No client write policies on money tables. RLS enabled on every table by default. A CI test that tries forbidden reads and writes with an anon key. |
| **XSS and phishing via token metadata**: token names, symbols, descriptions and image URLs are attacker-controlled | Render as plain text only (never HTML). Strip or neutralise URLs in names. Proxy and re-encode token images (no SVG passthrough, no hotlinking that leaks user IPs). Strict CSP. |
| IDOR on accounts, trades, insights | Every engine query scoped by `user_id` from the JWT, never from the request body |
| Bots and multi-accounting on leaderboards (many accounts = many lottery tickets) | Turnstile on signup. Ranked requires Google, X or wallet sign-in (not email alone) and Boot Camp or the placement test. One Ranked account per identity. Per-user and per-IP rate limits. A review queue for multi-accounting signals (device, IP, wallet overlap); flagged accounts are held off the board until reviewed. |
| Order spam / denial of service | Rate limits at Cloudflare (IP) and in the engine (user). Per-account order lock. Idempotency keys scoped to the account. |
| WebSocket auth and abuse | JWT in the first message, re-checked on token refresh. Close on expiry. Caps on subscriptions per socket, sockets per user and per IP, plus a global cap on paid upstream subscriptions. |
| Client writes to progress tables (skipping Boot Camp, editing snapshots) | RLS denies client writes on every table. Quizzes and missions are graded by the engine. |
| Account takeover | Supabase Auth with MFA available. Re-authenticate for billing and email changes. Notify on new login. |
| Secrets leakage | Platform secret stores, never in the repo. Separate keys per environment. Service-role key only in the engine. |
| Admin panel | Separate role, 2FA, IP allowlist, every action audited |
| Payment fraud | See [05](05-economy-monetisation.md#payment-fraud-and-security-risks) |
| Social engineering of users ("support" DMs asking for seed phrases) | We never ask for keys. Make that visible in the UI and lessons. Verified badges for staff accounts. |

Before launch, run `/security-review` and `ponytail-review` on the engine and billing code, and get an external penetration test before taking payments.

## Compliance & legal

**I'm not a lawyer. These are the questions to take to one.** The answers depend on your jurisdiction and target markets.

| Area | Issue | Proposed position |
|---|---|---|
| **Financial promotions (UK)** | UK crypto promotions are regulated. The FCA began proceedings against an offshore platform in Feb 2026, and the full UK crypto regime starts 25 Oct 2027. | Content is education about simulated trading. No calls to buy real tokens. **No referral or affiliate links to real trading services** until reviewed. Risk warnings on lessons about real markets. |
| **Investment advice** | The coach gives personalised feedback | Frame it as feedback on *simulated* trades and general education. Never recommend real tokens. Add disclaimers. Use "practice" language. |
| **Gambling** | Fake money + leaderboards + prizes can look like gambling | Paper money can't be bought or cashed out. **No real-money prizes for paid entry.** Any free-entry prizes need sweepstakes rules per country. |
| **Age** | Crypto content and trading-like mechanics | 18+ gate at signup. Note it in the terms. |
| **Trademarks / passing off** | Skins inspired by real terminals. "Robinhood" in marketing. | Our own names and styling. Refer to "Robinhood Chain" factually, never in our branding. |
| **KOL wallets** | Linking a wallet to a named person is personal data (GDPR). Calling someone a rugger can be defamation. | Only label wallets that the person has publicly self-identified. Use neutral, factual stats. Provide a takedown process. |
| **X/Twitter** | Scraping breaks the ToS | Official API only, within its display rules |
| **Data protection** | GDPR/UK GDPR: behavioural profiling of users | Privacy notice. Profiling used only to give the user their own feedback. Export and delete-my-data. EU-region backups if required. DPAs with vendors. |
| **Consumer & tax (payments)** | See [05 §5](05-economy-monetisation.md#5-legal--compliance-for-payments) | |
| **Simulated ≠ real** | Users may overestimate their readiness | Persistent "PAPER" labels, an onboarding statement, a reminder on graduation that simulated results don't predict real results. Teach the paper-trading limitations (no market impact, no emotional stakes). |
| **Token deployment** (dropped) | Issuing real tokens has legal exposure | Simulated launches only |

## Operational

- **Content quality:** a wrong lesson about scams is worse than none. Two-person review for academy PRs.
- **Moderation:** handles, avatars and bios (P2: comments). Start with a profanity/slur filter and a report button.
- **Support load** after payments launch: macros for wrong-network and underpayment cases.
- **Bus factor on the engine:** document the order lifecycle and the invariants (this doc plus tests).
