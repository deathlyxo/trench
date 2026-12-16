# Trench

Memecoin paper-trading academy. A browser extension paper-trades on real terminals (GMGN, Pump.fun, DexScreener, later Axiom). The website (HQ) holds profiles, leaderboards, social features, the academy and the coach.

- **Current plan:** `docs/08-lean-plan.md`. Decisions that still apply: `docs/00-decisions.md`. Don't re-decide what those docs settle; change the doc in a PR if a decision changes.
- **Extension and site integration (`abdo` branch):** read `docs/09-abdo-progress.md` first. It says what is built, how it fits together, how to run and deploy it on this machine, and what is still open. Keep it current in the same commit as each change.
- **Budget rule:** free tiers first (Supabase, Cloudflare Pages, DexScreener, Jupiter free key, Helius free). No new paid service without the owner's OK.

## Multi-device, multi-chat workflow (read before every session)

The owner works from more than one device (Windows PC, laptop), with several Claude chats at once, each on a different feature branch of this repo. **GitHub (`origin`) is the only shared state.** Anything not pushed doesn't exist for the other devices or chats.

### Start of every session
```
git fetch origin
git status                      # know which branch you're on; never start with uncommitted work from someone else
git rebase origin/main          # bring your feature branch up to date (or: git merge origin/main)
```
If the rebase conflicts in files your feature doesn't own, stop and ask the owner instead of guessing.

### While working
- **One feature = one branch = one chat.** Branch from up-to-date `main`: `git switch -c feat/<area>-<short-name> origin/main` (areas: `web`, `ext`, `db`, `academy`, `docs`, `infra`).
- **Never commit directly to `main`.** Work reaches `main` only through a pull request.
- Commit small and often, with clear messages.
- **Stay inside your feature's folders** (table below). If you must touch another area's files, keep that change small and separate, and mention it in the PR.

### End of every session (even if unfinished)
Commit your work. **The owner pushes manually. Don't push, open PRs or merge unless the owner asks.** End the session by reminding them what to push:
```
git push -u origin <branch>     # so the other device can continue
```
Unfinished work is fine on a feature branch. Unpushed work is lost to the other devices.

### Continuing on another device
```
git fetch origin
git switch <branch>             # first time on this device: git switch -c <branch> --track origin/<branch>
git pull --rebase
```
**Don't work on the same branch on two devices at once.** Push on one before you pull on the other.

### After a PR merges into `main`
Every other open branch rebases onto `origin/main` at its next session start (see above). Delete merged branches.

### Force-push
Only on your own feature branch, and only with `git push --force-with-lease`. Never on `main`.

## Folder ownership (keeps parallel chats out of each other's way)

| Folder | Area | Notes |
|---|---|---|
| `apps/web/` | `web` | HQ website (Next.js static export → Cloudflare Pages) |
| `apps/extension/` | `ext` | Chrome MV3 side-panel extension |
| `supabase/migrations/` | `db` | **Always create with `supabase migration new <name>`** (timestamped names, so two branches never collide). **Never edit a migration that is already on `main`**; add a new one. |
| `supabase/functions/` | `db` | Edge Functions (Deno): `place-order`, `record-trade` (records extension fills), `link-extension` (one-time sign-in pass for the extension). Testable logic lives in `supabase/functions/_shared/` (fill maths, the shared price reader `price.ts`, Solana decoders, order and sync validation). |
| `supabase/tests/` | `db` | Migration + ledger tests on PGlite (real Postgres in Node, no Docker) |
| `packages/shared/` | shared | Code used by both the extension and the site (page URL parsers, shared types). Change in small, separate PRs, because both depend on it. |
| `content/academy/` | `academy` | MDX lessons + missions |
| `docs/` | `docs` | Plan and decisions |

Lockfile conflicts (`package-lock.json`): don't hand-merge. Take `main`'s version, run `npm install`, and commit the result.

## Secrets & per-device setup

- Never commit `.env*` files (except `.env.example`). Each device keeps its own `.env.local`, copied from `.env.example`. When you add a new variable, add its **name** (no value) to `.env.example` in the same PR.
- The Supabase service-role key is used only by Edge Functions and is never put in `apps/web` or `apps/extension`.
- Node version: `.nvmrc` (24). Package manager: **npm** (ships with Node, so there is nothing extra to install per device).
- Line endings are LF everywhere (`.gitattributes`). Don't change it.

**New device checklist:** install Git, Node 24 and the GitHub CLI → `gh auth login` → `git clone https://github.com/deathlyxo/trench.git` → copy `.env.local` from a password manager (never by committing it) → `npm install` → `npm test`.

## Commands

- `npm test`: every test, including migrations on a real (in-process) Postgres. Run it before every commit.
- `npm run typecheck`: TypeScript check for everything, the site included (Deno-only files like `supabase/functions/*/index.ts` are excluded).
- HQ site: `npm run dev -w @trench/web` (http://localhost:3000), `npm run build -w @trench/web` (static files in `apps/web/out`, for Cloudflare Pages).
- Extension: `npm run build -w @trench/extension`, then load `apps/extension/dist` unpacked. See `apps/extension/README.md`.
- Supabase CLI (needed for deploys and `supabase migration new`): `npx supabase <command>`, nothing to install globally.
  - Live project ref `kilvqbouzmcxmzvycmrp` (owner's account; `abdo` uses it since 15 Dec 2026). JJ's earlier project was `hmuximqfdpgpundwgcua`. `npx supabase login` once per device, then `npx supabase link --project-ref kilvqbouzmcxmzvycmrp`. On Windows PowerShell use `npx.cmd`.
  - Deploy: `npx supabase db push --remote` (migrations), `npx supabase functions deploy place-order --remote --use-api`, `npx supabase config push` (auth settings in `supabase/config.jsonc`; run `npx supabase config diff` first so you only change what you mean to).

## Code rules that protect the ledger

- Prices: the extension fills paper trades locally and `record-trade` records them **exactly as filled** (its market cap, amounts and fill time), so the profile always matches the panel (owner decision, 16 Dec 2026, [docs/00 #11](docs/00-decisions.md)). The server takes its own reading with the same shared reader and only tags each trade `verified` or not; it never refuses one. Never accept a price from the page itself. Server-filled orders (`place-order`) still price on the server.
- One price reader for everything: `supabase/functions/_shared/price.ts` (chain first: pump.fun curve, PumpSwap, BSC/RH v2/v3 pools; then DexScreener checked against its reserves; then GeckoTerminal's busiest pool). The extension and the Edge Functions both use it; don't add a second one.
- All writes to accounts, trades, positions and progress go through Edge Functions or Postgres functions. RLS denies client writes.
- Keep the ledger invariants in `docs/03-architecture.md` ("Integrity invariants") covered by tests.

## Notes for Claude

Chat memory lives on one device only. Put anything every chat needs to know in this file or in `docs/`, then commit it. The owner pushes it.
