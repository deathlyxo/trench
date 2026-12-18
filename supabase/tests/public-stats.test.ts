import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDb, newUser } from './db.ts';

const SOL = 1_000_000_000n;
const MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
let db: PGlite;
let seq = 0;

/** A user with a profile and a practice account that round-trips one token for `pnl` lamports. */
async function trader(handle: string, pnl: bigint | null, isPublic = true) {
  const user = await newUser(db);
  await as(db, { user }, `insert into profiles (user_id, handle, is_public) values ($1, $2, $3)`, [user, handle, isPublic]);
  const [acct] = await as<{ id: string }>(db, { user }, `select id from open_practice_account()`);
  if (pnl === null) return user;
  const trade = async (side: string, amount: bigint, qty: bigint, cash: bigint) => {
    const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, 'solana', $5, $6)`, [
      user, acct!.id, `order-key-${++seq}`, side, MINT, amount.toString(),
    ]);
    await as(db, 'service', `select settle_order($1, 'filled', $2, $3, 0, 0, '{"context":{"mcap_usd":50000}}')`, [
      t!.id, qty.toString(), cash.toString(),
    ]);
  };
  await trade('buy', SOL, 1000n, -SOL);
  await trade('sell', 1000n, -1000n, SOL + pnl);
  return user;
}

beforeAll(async () => {
  db = await createDb();
  await trader('winner', 2n * SOL); // +20%
  await trader('loser', -SOL / 2n); // −5%
  await trader('hidden', 5n * SOL, false); // would be first, but private
  await trader('lurker', null); // no trades: not ranked
});

describe('leaderboard', () => {
  it('ranks public traders by return, without user ids', async () => {
    const rows = await as<Record<string, unknown>>(db, 'anon', `select * from leaderboard(10)`);
    expect(rows.map((r) => [Number(r.rank), r.handle, String(r.return_pct)])).toEqual([
      [1, 'winner', '20.00'],
      [2, 'loser', '-5.00'],
    ]);
    expect([rows[0]!.trades, rows[0]!.wins, rows[0]!.closed].map(Number)).toEqual([1, 1, 1]); // a buy and a sell: one trade
    expect(Object.keys(rows[0]!)).not.toContain('user_id');
  });

  it('keeps the unfiltered board private', async () => {
    await expect(as(db, 'anon', `select * from practice_board()`)).rejects.toThrow(/permission denied/);
    const user = await newUser(db);
    await expect(as(db, { user }, `select * from practice_board()`)).rejects.toThrow(/permission denied/);
  });
});

describe('public_profile', () => {
  it('shows stats and filled trades for a public handle, any case', async () => {
    const [{ p }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('WINNER') p`);
    expect(p.handle).toBe('winner');
    expect(p.stats).toMatchObject({ rank: 1, return_pct: 20 });
    expect(p.stats).not.toHaveProperty('user_id');
    expect(p.trades.map((t: { side: string }) => t.side)).toEqual(['sell', 'buy']);
    expect(p.trades[0]).toMatchObject({ address: MINT, cash_lamports: String(3n * SOL), mcap_usd: 50000 });
  });

  it('shows realised P&L over time, biggest wins and losses, holdings and activity', async () => {
    const [{ p: w }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('winner') p`);
    expect(w).toMatchObject({ is_me: false, banner_url: null, realised_lamports: String(2n * SOL), holdings: [], worst: [] });
    expect(w.best).toEqual([expect.objectContaining({ address: MINT, realised_lamports: String(2n * SOL), return_pct: 200 })]);
    expect(w.pnl_series).toEqual([expect.objectContaining({ pnl: String(2n * SOL) })]);
    expect(w.activity).toEqual([expect.objectContaining({ n: 2 })]);
    const [{ p: l }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('loser') p`);
    expect(l.best).toEqual([]);
    expect(l.worst).toEqual([expect.objectContaining({ realised_lamports: String(-SOL / 2n), return_pct: -50 })]);
  });

  it('lets owners set an https banner only', async () => {
    const [{ owner }] = await as<{ owner: string }>(db, 'service', `select user_id owner from profiles where handle = 'winner'`);
    await as(db, { user: owner }, `update profiles set banner_url = 'https://img.example/b.png' where user_id = $1`, [owner]);
    await expect(as(db, { user: owner }, `update profiles set banner_url = 'javascript:alert(1)' where user_id = $1`, [owner])).rejects.toThrow();
    const [{ p }] = await as<{ p: Record<string, any> }>(db, { user: owner }, `select public_profile('winner') p`);
    expect(p).toMatchObject({ is_me: true, banner_url: 'https://img.example/b.png' });
  });

  it('summarises how a trader trades, with the same privacy as the profile', async () => {
    const [{ s: w }] = await as<{ s: Record<string, any> }>(db, 'anon', `select profile_style('Winner') s`);
    expect(w).toMatchObject({
      trades: 1, buys: 1, sells: 1, volume_lamports: String(4n * SOL), avg_buy_lamports: String(SOL), avg_entry_mcap: 50000,
      most_traded: { address: MINT, trades: 1 },
    });
    expect(w.top_coins).toEqual([
      { symbol: null, address: MINT, trades: 1, volume_lamports: String(4n * SOL), realised_lamports: String(2n * SOL) },
    ]);
    expect(w.avg_hold_seconds).toBeGreaterThanOrEqual(0);
    const [{ s: hidden }] = await as<{ s: unknown }>(db, 'anon', `select profile_style('hidden') s`);
    expect(hidden).toBeNull();
  });

  it('keeps the replay function private', async () => {
    await expect(as(db, 'anon', `select * from realised_sells(gen_random_uuid())`)).rejects.toThrow(/permission/);
  });

  it('hides private profiles from others but not from their owner', async () => {
    const [{ p }] = await as<{ p: unknown }>(db, 'anon', `select public_profile('hidden') p`);
    expect(p).toBeNull();
    const [{ owner }] = await as<{ owner: string }>(db, 'service', `select user_id owner from profiles where handle = 'hidden'`);
    const [{ p: own }] = await as<{ p: Record<string, unknown> }>(db, { user: owner }, `select public_profile('hidden') p`);
    expect(own).toMatchObject({ handle: 'hidden', is_public: false, stats: null });
  });

  it('returns null for unknown handles', async () => {
    const [{ p }] = await as<{ p: unknown }>(db, 'anon', `select public_profile('nobody_here') p`);
    expect(p).toBeNull();
  });
});

describe('trade count', () => {
  it('counts a round trip on a coin as one trade, however many entries and exits, and an open round too', async () => {
    const user = await newUser(db);
    await as(db, { user }, `insert into profiles (user_id, handle, is_public) values ($1, 'scaler', true)`, [user]);
    const [acct] = await as<{ id: string }>(db, { user }, `select id from open_practice_account()`);
    const fill = async (side: string, qty: bigint, cash: bigint) => {
      const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, 'solana', $5, $6)`, [
        user, acct!.id, `order-key-${++seq}`, side, MINT, (side === 'buy' ? -cash : -qty).toString(),
      ]);
      await as(db, 'service', `select settle_order($1, 'filled', $2, $3, 0, 0, '{"context":{"mcap_usd":50000}}')`, [t!.id, qty.toString(), cash.toString()]);
    };
    // round 1: two entries, a partial exit, the rest sold; round 2: bought again, still open
    await fill('buy', 1000n, -SOL);
    await fill('buy', 1000n, -SOL);
    await fill('sell', -500n, SOL / 2n);
    await fill('sell', -1500n, 2n * SOL);
    await fill('buy', 400n, -SOL / 2n);
    const [{ s }] = await as<{ s: Record<string, any> }>(db, 'anon', `select profile_style('scaler') s`);
    expect(s).toMatchObject({ trades: 2, buys: 3, sells: 2, most_traded: { address: MINT, trades: 2 } });
    const [row] = await as<Record<string, unknown>>(db, 'anon', `select * from leaderboard(10) where handle = 'scaler'`);
    expect(Number(row!.trades)).toBe(2);
  });
});

describe('win rate', () => {
  it('counts closed trades, with ±5% as breakeven (as the extension does)', async () => {
    const user = await newUser(db);
    await as(db, { user }, `insert into profiles (user_id, handle, is_public) values ($1, 'bander', true)`, [user]);
    const [acct] = await as<{ id: string }>(db, { user }, `select id from open_practice_account()`);
    const fill = async (side: string, qty: bigint, cash: bigint, mint: string) => {
      const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, 'solana', $5, $6)`, [
        user, acct!.id, `order-key-${++seq}`, side, mint, (side === 'buy' ? -cash : -qty).toString(),
      ]);
      await as(db, 'service', `select settle_order($1, 'filled', $2, $3, 0, 0, '{"context":{"mcap_usd":50000}}')`, [t!.id, qty.toString(), cash.toString()]);
    };
    const A = 'BvBBQ1xH2jA3PkVTbGc3HBSo8dDdDUPrZmNzNkXdpump'; // +3%: breakeven
    const B = 'CwCCR2yJ3kB4QlWUcHd4ICTp9eEeEVQsAnOaOlYepump'; // +30%: win
    const C = 'DxDDS3zK4lC5RmXVdIe5JDUq0fFfFWRtBoPbPmZfpump'; // -20%: loss
    // 5 orders per 10 s per account: each finished round is moved a minute back before the next
    const earlier = () => as(db, 'service', `update trades set created_at = created_at - interval '1 minute', settled_at = settled_at - interval '1 minute' where account_id = $1`, [acct!.id]);
    await fill('buy', 1000n, -SOL, A); await fill('sell', -1000n, (SOL * 103n) / 100n, A); await earlier();
    await fill('buy', 1000n, -SOL, B); await fill('sell', -1000n, (SOL * 13n) / 10n, B); await earlier();
    await fill('buy', 1000n, -SOL, C); await fill('sell', -1000n, (SOL * 8n) / 10n, C);
    const [row] = await as<Record<string, unknown>>(db, 'anon', `select * from leaderboard(10) where handle = 'bander'`);
    expect([row!.trades, row!.wins, row!.closed].map(Number)).toEqual([3, 1, 2]); // 1 win of 2 decided, 1 breakeven
  });
});
