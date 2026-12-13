# 05 — Virtual economy, monetisation & crypto payments

**Rule zero:** paper money can never be bought, sold, earned with real money or cashed out. Real payments buy features and time, never balance. This keeps the competition fair, and it keeps the product clear of e-money and gambling classification (see [06](06-risks.md)).

## 1. Virtual economy

### Two accounts (per chain; Solana only in the MVP)

| | **Practice** | **Ranked** |
|---|---|---|
| Purpose | Learning, academy missions, experiments | Competition |
| Bankroll | 10 paper SOL | 10 paper SOL when you join a season, the same for everyone |
| Refills | **3 instant refills in your first 7 days** (each after a 2-minute post-mortem), then back to 10 SOL once every 24h when equity is below 10 | **Rebuys** (below) |
| On leaderboards | Never | Yes |
| Entry | Immediate | After Boot Camp **or** passing a 5-minute placement test. Needs Google, X or wallet sign-in (not email alone). One Ranked account per person (see [06](06-risks.md)). |
| Position cap | 10% of pool liquidity | 10% of pool liquidity **and 25% of account equity** per token |
| Resets | Never (keeps your history) | New account each season (monthly). Old seasons are archived on your profile. |

**Ranked equity = cash + exit value of every position** (the real sell quote for your full size). A token whose sell fails (honeypot, no liquidity) counts as **0**. Paper gains on unsellable tokens never reach the leaderboard.

### Rebuys: your "debt" idea, made workable

The brief asks for negative balances and simulated debt. True negative cash would make the engine allow trades it can't settle. The same incentive works more simply as **poker-style rebuys recorded as debt**:

- When Ranked equity falls below 0.05 SOL, you are **Rekt**.
- You may **rebuy** up to **2 times per season**. Each rebuy adds 10 SOL of cash **and 10 SOL of "House debt"**, shown in the UI exactly that way.
- Before a rebuy you must complete a 2-minute **post-mortem** that walks through your last 5 trades with the coach's flags. The learning happens at the moment of pain.
- A rebuy has a 24h cooldown.
- **Season return = (equity − capital in) / capital in**, where capital in = 10 SOL × (1 + rebuys). After two rebuys you need 30 SOL of equity just to break even.
- **A rebuy moves you off the main board.** The main board ("Clean") only ranks accounts with zero rebuys. Rebought accounts compete on a separate "Open" board. Without this, busting costs almost nothing (you're already at −99.5%), so each rebuy is a free lottery ticket and all-in gambling would win.
- After the maximum rebuys, you are out of Ranked until next season. Practice stays open.
- Boards sort by **Season Score** (return penalised by drawdown, defined in [03](03-architecture.md#season-score-and-trench-rating)), not raw return. The persistent **Trench Rating** is a Phase 2 feature.
- Late joiners: alongside the season board there are **weekly sprint boards**, measured from each account's equity at the start of the week (or at the join time). Joining on day 20 still gives you a fair race.

### Earning without money

Academy modules, missions, streaks and season placements earn **cosmetics and status only**: badges, titles, profile frames, skin colourways, a "Licensed" mark. None of these affect Ranked balances.

### Why not daily allowances or deposit limits?

Both blur what a number on the leaderboard means. Seasons with equal bankrolls make every rank comparable. Practice refills cover "I want to keep experimenting".

## 2. Feature access by tier

Principle: **the whole learning loop is free.** Paid tiers sell depth (analytics, coaching), reach (tracking, alerts) and convenience.

| Feature | Free | Pro | Elite |
|---|---|---|---|
| Account, profile, all chains | ✓ | ✓ | ✓ |
| Paper trading (market orders), Practice + Ranked | **Unlimited** | Unlimited | Unlimited |
| Limit / TP / SL orders (P2) | 5 open | 50 open | Unlimited |
| Terminal skins | **All** | All | All + custom layouts |
| Watchlists | 1 (50 tokens) | 10 | Unlimited |
| Discover filters | Standard | Saved filters | Saved + alerts on filter matches |
| Token page, safety checklist | ✓ | ✓ | ✓ |
| Academy: Boot Camp, Reading a Token, Risk & Sizing, Entries & Exits, **Scams & Rugs**, **Psychology**, Licence exam | ✓ | ✓ | ✓ |
| Academy: Advanced track (strategy deep-dives, case studies), replay library (P2) | 3 replays/week | Full | Full |
| Coach: per-trade report card | ✓ | ✓ | ✓ |
| Coach: weekly summary | Rules summary | **AI coach report** + counterfactuals | AI coach + strategy deep-dives |
| Stats & history | Current + last season | Full history, equity curve, exports | Same |
| Leaderboards, seasons | ✓ | ✓ | ✓ |
| Private leagues (P2) | Join | Join + create (up to 50) | Create (up to 500) |
| KOL wallet tracker (P3) | View top lists, follow 3 | Follow 25, delayed alerts | Follow 200, **real-time alerts** |
| Shadow a KOL (P3) | — | 3 wallets | Unlimited |
| X monitor (P3) | Curated public feed (delayed) | Curated feed, real-time | Custom lists, keyword and token-mention alerts |
| Notifications | In-app + **weekly summary and season recap by email** | + alert emails | + Telegram/Discord webhook |
| Badges & cosmetics | ✓ | ✓ + Pro badge | ✓ + Elite badge |

What changed from the brief: **no daily trade limits**, **no limits on core lessons**, **no paid balance top-ups**.

## 3. Pricing

| Plan | 30 days | 90 days | 365 days (2 months free) | Who it's for |
|---|---|---|---|---|
| **Free** ("Recruit") | $0 | $0 | $0 | Everyone |
| **Pro** ("Operator") | **$19** | **$49** | **$190** | Learners who want coaching and analytics |
| **Elite** ("Whale") | **$49** | **$129** | **$490** | Active traders who want tracking and alerts |

Rationale: Pro sits below most real-trader analytics and alert tools, because the buyer is a learner. Elite is priced to cover its real per-user data cost (X reads and wallet webhooks, roughly $3–8 per active Elite user a month at Stage 3) with margin. Consider launch pricing such as "first 1,000 Pro: $12/mo for life" to seed the community.

**Conversion risk:** the Pro buyer is a learner, and many learners don't hold stablecoins. Because passes don't auto-renew, every month is a new decision to pay. To soften both: show **90-day and annual passes first** at checkout, and prefer a processor whose checkout links to a crypto on-ramp. The user buys crypto with a card from the on-ramp provider and pays us in crypto, which keeps our "crypto-only" rule.

**Optional add-ons (later):** league hosting for creators (~$29/mo), extra tracked-wallet packs. Hold these until you see demand.

## 4. Crypto payments

### Approaches compared

| Approach | How it works | Pros | Cons |
|---|---|---|---|
| **A. Direct on-chain (Solana Pay)** | Each invoice carries a unique `reference` key. The backend finds the tx by reference and validates recipient, mint and amount at `finalized`. | ~0 fees, no third party, fast | Solana only. CEX withdrawals can't attach a reference, so users must pay from a wallet. We write and own the code. |
| **B. Direct on-chain (EVM)** | Per-invoice deposit address from an xpub, or unique-amount tagging, while watching ERC-20 `Transfer` logs | No third party | Sweeping funds and paying gas from many addresses, or fragile amount matching. Reorg handling. Most work. |
| **C. Payment processor** (hosted invoice) | Processor gives a per-invoice address, QR and checkout page, tracks confirmations, then sends a signed webhook | Multi-chain, works from a CEX, handles under/overpayment, often includes sanctions screening, least code | 0.5–1% fee, merchant KYB, a third party in the loop, possible custody of funds |
| **D. Wallet-connect checkout** | User connects a wallet and signs a transfer in our UI | Smooth for wallet users | Still needs A/B/C behind it to verify. Excludes CEX payers. |
| **E. True auto-renew** | User grants a token allowance or delegate; the server pulls each period | Real subscriptions | Users are rightly wary of allowances. Revocation edge cases. A security-sensitive signer key on our server. **Not at launch.** |

### Recommendation

1. **Assets at launch:** **USDC and USDT on Solana and BNB Chain.** Stablecoins mean a fixed price, simple accounting and simple refunds. Add **SOL** (processor-converted with a 15-minute locked quote) if checkout data shows demand. Add Robinhood Chain USDC when the processor supports it.
2. **Use a processor (C) at launch.** Shortlist **Coinbase Commerce** (third-party comparisons list ~0.8% and Solana + BNB support), **NOWPayments**, and **Helio / MoonPay Commerce** (Solana-native, ~0.75% per one comparison). Choose by: supports USDC/USDT on Solana and BSC; signed webhooks plus a server API to re-fetch payment status; non-custodial settlement to our wallet; accepts our jurisdiction for KYB; includes sanctions screening. **Verify the current fees and chain lists directly; the figures above come from third-party comparisons.**
3. **Later, add direct Solana Pay (A)** for USDC on Solana to cut fees for wallet users. Keep the processor for everything else.
4. **Subscriptions = prepaid time passes** (30 or 365 days). There is no auto-renew; renewal means paying again. This is honest about what crypto supports, and simpler for consumer law.

### Flow

```
1  User picks plan ─► engine creates billing.invoices row (server-side price, 30-min expiry)
2  engine ─► processor: create invoice (order_id = our invoice id) ─► checkout URL / address + QR
3  User pays from any wallet or exchange (no wallet connection required)
4  processor ─► POST /webhooks/payments
     a. verify HMAC signature + timestamp window; reject otherwise
     b. idempotency: processor_payment_id unique — duplicates return 200 and do nothing
     c. re-fetch the payment from the processor API (never trust the webhook body alone)
     d. require: status final/confirmed · asset+network in allowlist · payment arrived within 72 h of invoice creation
        (exchange withdrawals can be slow; the 30-min expiry only stops *new* payments being started)
     e. one DB transaction: insert payment (unique tx_hash); paid_total = Σ payments for this invoice;
        if paid_total ≥ amount (tolerance): invoice → paid, then
          if subscription.plan_id ≠ invoice.plan_id: remaining_days × old_daily_price ÷ new_daily_price → converted days
          subscription.period_end = greatest(now(), period_end_after_conversion) + plan.days (+ pro-rata days for any overpayment)
        else: invoice → partially_paid (checkout shows what's left); audit row
5  Reconciler job every 10 min re-checks pending invoices (covers missed webhooks)
6  Entitlements = server-side check of subscription.period_end > now() on every gated request.
   The frontend only *displays* plan state; it never grants it.
```

### Renewals, expiry, failures, refunds

| Case | Handling |
|---|---|
| Renewal | Reminders at T−7, T−3 and T−1 days (in-app + email). "Renew" extends from the current expiry, so no days are lost. |
| Expiry | 3-day grace period with a banner, then downgrade to Free. **Nothing is deleted.** Tracked items over the Free limit are paused, not removed. |
| Underpayment | Checkout shows the remaining amount. If still short after 24h, support either refunds or credits pro-rata days. |
| Overpayment | Credited as extra days, pro-rata. |
| Wrong token or network | Not credited automatically. Support recovers it if possible (the processor may not be able to). Checkout warns clearly. |
| Upgrade Pro → Elite (or down) | Done in step 4e: remaining days are converted at the ratio of daily prices, then the new period is added. Example: 300 Pro days ≈ 116 Elite days. This prevents "buy a year of Pro, add a month of Elite, get a year of Elite". |
| Refunds | Within 14 days, on request, to a **user-supplied address in the same asset and network**, minus the network fee. Pro-rata after that only where the law requires it. Every refund is logged with its tx hash. |

### Billing data (separate `billing` schema; no link to trading tables except `user_id`)

```sql
billing.plans(id, name, price_usd_cents, days, active)
billing.invoices(id, user_id, plan_id, amount_usd_cents, status, processor, processor_invoice_id, created_at, expires_at)
billing.payments(id, invoice_id, processor_payment_id unique, chain, asset, tx_hash unique, amount_atoms,
                 amount_usd_cents, confirmed_at, raw jsonb)
billing.subscriptions(user_id pk, plan_id, period_end, updated_at)
billing.events(id, user_id, kind, actor, payload jsonb, created_at)   -- audit, incl. any manual grants by staff
```

The billing UI (Settings → Billing) shows the current plan, expiry date, renew/upgrade buttons, payment history with tx hashes linking to an explorer, and optionally linked wallets.

### Costs per payment

- Processor fee 0.5–1% → **$0.10–0.19 on a $19 payment**, **$1–5 on an annual plan**.
- Network fee, paid by the user: Solana < $0.01, BSC typically cents.
- Converting to fiat (if needed): about 1% spread plus bank or wire fees. Hold USDC for running costs where possible; many data and infra vendors bill in USD by card, so plan the off-ramp.

### Payment fraud and security risks

| Risk | Control |
|---|---|
| Forged webhook | HMAC verification plus re-fetching from the processor API |
| Replayed webhook | Timestamp window plus a unique `processor_payment_id` |
| Fake token ("USDC" with the wrong mint or contract) | Allowlist exact mint/contract addresses per network |
| Double credit | Unique `tx_hash`. Credit only inside the invoice-state transaction. |
| Client-set price or plan | Price is always read from `billing.plans` on the server |
| Reorg / unconfirmed payment | Credit only on the processor's final status (or `finalized` for direct Solana Pay) |
| Account takeover changes billing | Re-authenticate before billing actions. Email on every payment and plan change. |
| Staff abuse (manual grants) | Admin actions require 2FA, are written to `billing.events`, and are reviewed weekly |
| Sanctioned payers | Processor screening. For direct payments, screen the sender address against a sanctions list API. |
| "Never received" refund claims | Refund only to a user-supplied address after support verification. Log the tx hash. |

## 5. Legal & compliance for payments

**I'm not a lawyer. Get advice in your launch jurisdiction before taking payments.**

- **Tax:** VAT/GST on digital services to consumers applies whatever the payment method. For example, UK VAT is 20% and EU VAT is collected via OSS at the customer's rate. Collect location evidence. Crypto received is income at its fiat value on the day; converting it later can create gains.
- **Consumer law:** UK and EU consumers have a 14-day withdrawal right for digital services unless they expressly ask for immediate access *and* acknowledge losing that right. Add both checkboxes at checkout. Show clear T&Cs and the renewal terms. Prepaid passes with no auto-renew avoid most subscription-trap rules. Check the UK DMCC Act subscription rules as they take effect.
- **Payments and AML:** accepting crypto for your own services is generally not money transmission, but confirm locally. Processors will run KYB on your company. Keep records for at least 6 years.
- **Separation:** separate schema, separate UI, a "real payment" label, USD pricing, and no way to convert real money into paper money. This satisfies the brief's "never confuse subscription funds with simulated funds" requirement in both code and UI.
