// Extension sync migration: per-chain practice accounts (SOL, BSC, RH), refills, and per-chain profiles.
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDb, newUser } from './db.ts';

const UNIT = 1_000_000_000n; // 1e9 units of the chain's coin on every chain
let db: PGlite;
let seq = 0;

async function account(user: string, chain: string) {
  const [a] = await as<{ id: string; cash: string }>(db, { user }, `select id, cash from open_practice_account($1)`, [chain]);
  return a!;
}

async function roundTrip(user: string, acct: string, chain: string, token: string, pnl: bigint) {
  const trade = async (side: string, amount: bigint, qty: bigint, cash: bigint) => {
    const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, $5, $6, $7)`, [
      user, acct, `sync-key-${++seq}`, side, chain, token, amount.toString(),
    ]);
    await as(db, 'service', `select settle_order($1, 'filled', $2, $3, 0, 0, '{"context":{"mcap_usd":5000}}')`, [
      t!.id, qty.toString(), cash.toString(),
    ]);
  };
  await trade('buy', UNIT / 10n, 1000n, -UNIT / 10n);
  await trade('sell', 1000n, -1000n, UNIT / 10n + pnl);
}

let user: string;

beforeAll(async () => {
  db = await createDb();
  user = await newUser(db);
  await as(db, { user }, `insert into profiles (user_id, handle, is_public) values ($1, 'multi', true)`, [user]);
  const sol = await account(user, 'solana');
  const rh = await account(user, 'robinhood');
  await roundTrip(user, sol.id, 'solana', 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump', UNIT / 100n); // +0.01 SOL
  await roundTrip(user, rh.id, 'robinhood', '0x0e1d1121d0220a0da4f464da850d207bc55e4401', -UNIT / 50n); // −0.02 ETH
});

describe('practice accounts per chain', () => {
  it('start with the extension wallet balances, in 1e9 units', async () => {
    const other = await newUser(db);
    expect((await account(other, 'solana')).cash).toBe('10000000000');
    expect((await account(other, 'bsc')).cash).toBe('1500000000');
    expect((await account(other, 'robinhood')).cash).toBe('400000000');
    await expect(account(other, 'eth')).rejects.toThrow(/unsupported_chain/);
  });

  it('refills only through the service role, recorded as money put in', async () => {
    const other = await newUser(db);
    const a = await account(other, 'bsc');
    await expect(as(db, { user: other }, `select add_refill($1, 5)`, [a.id])).rejects.toThrow(/permission denied/);
    await as(db, 'service', `select add_refill($1, 500000000)`, [a.id]);
    const [row] = await as<{ cash: string; refills: string }>(db, 'service',
      `select cash::text, (select sum(delta)::text from ledger where account_id = $1 and reason = 'refill') refills from accounts where id = $1`, [a.id]);
    expect(row).toEqual({ cash: '2000000000', refills: '500000000' });
  });
});

describe('profiles per chain', () => {
  it('show only the chosen chain, SOL by default', async () => {
    const [{ p: sol }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('multi') p`);
    const [{ p: rh }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('multi', 'robinhood') p`);
    expect(sol.chain).toBe('solana');
    expect(sol.realised_lamports).toBe(String(UNIT / 100n));
    expect(sol.trades.map((t: any) => t.address)).toEqual(Array(2).fill('Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump'));
    expect(rh.realised_lamports).toBe(String(-UNIT / 50n));
    expect(rh.trades).toHaveLength(2);
    expect(rh.trades[0].address).toBe('0x0e1d1121d0220a0da4f464da850d207bc55e4401');
  });

  it('rank each chain on its own leaderboard', async () => {
    const sol = await as<{ handle: string }>(db, 'anon', `select handle from leaderboard(10)`);
    const rh = await as<{ handle: string; return_pct: string }>(db, 'anon', `select handle, return_pct::text from leaderboard(10, 'robinhood')`);
    const bsc = await as(db, 'anon', `select * from leaderboard(10, 'bsc')`);
    expect(sol.map((r) => r.handle)).toContain('multi');
    expect(rh).toEqual([{ handle: 'multi', return_pct: '-5.00' }]); // −0.02 on 0.4 put in
    expect(bsc).toEqual([]);
  });

  it('style stats per chain', async () => {
    const [{ s }] = await as<{ s: Record<string, any> }>(db, 'anon', `select profile_style('multi', 'robinhood') s`);
    expect(s.buys).toBe(1);
    expect(s.top_coins[0].realised_lamports).toBe(String(-UNIT / 50n));
  });
});

describe('round trips on profiles', () => {
  it('one row per coin round trip, with entry and exit market caps', async () => {
    const [{ p }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('multi') p`);
    expect(p.rounds).toHaveLength(1);
    const r = p.rounds[0];
    expect(r).toMatchObject({ buys: 1, sells: 1, entry_mcap: 5000, exit_mcap: 5000 });
    expect(r.spent_lamports).toBe(String(UNIT / 10n));
    expect(r.received_lamports).toBe(String(UNIT / 10n + UNIT / 100n));
    expect(r.closed_at).not.toBeNull();
  });

  it('splits a coin bought again after selling out, and keeps an open round open', async () => {
    const u = await newUser(db);
    await as(db, { user: u }, `insert into profiles (user_id, handle, is_public) values ($1, 'again', true)`, [u]);
    const a = await account(u, 'bsc');
    const token = '0x9d8ab131bcd2d79d3288bad9bf02c6dabe0dffff';
    const fill = async (side: string, qty: bigint, cash: bigint, mcap: number) => {
      const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, 'bsc', $5, $6)`, [
        u, a.id, `again-key-${++seq}`, side, token, (side === 'buy' ? -cash : -qty).toString(),
      ]);
      await as(db, 'service', `select settle_order($1, 'filled', $2, $3, 0, 0, $4)`, [
        t!.id, qty.toString(), cash.toString(), JSON.stringify({ context: { mcap_usd: mcap } }),
      ]);
    };
    await fill('buy', 100n, -UNIT / 100n, 2000); // round 1: two buys, token-weighted entry (100 @ 2K, 300 @ 6K = 5K)
    await fill('buy', 300n, -UNIT / 100n, 6000);
    await fill('sell', -400n, UNIT / 20n, 9000); // fully sold
    await fill('buy', 50n, -UNIT / 100n, 12000); // round 2: still open
    const [{ p }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('again', 'bsc') p`);
    expect(p.rounds).toHaveLength(2);
    const [open, closed] = p.rounds; // newest first
    expect(open).toMatchObject({ buys: 1, sells: 0, entry_mcap: 12000, exit_mcap: null, closed_at: null });
    expect(closed).toMatchObject({ buys: 2, sells: 1, entry_mcap: 5000, exit_mcap: 9000 });
    expect(closed.spent_lamports).toBe(String(UNIT / 50n));
  });
});

describe('my_rounds', () => {
  it('returns only the signed-in user’s own round trips, and nothing to anonymous callers', async () => {
    const [{ r }] = await as<{ r: unknown[] }>(db, { user }, `select my_rounds('robinhood') r`);
    expect(r).toHaveLength(1);
    const other = await newUser(db);
    const [{ r: none }] = await as<{ r: unknown[] }>(db, { user: other }, `select my_rounds('robinhood') r`);
    expect(none).toEqual([]);
    await expect(as(db, 'anon', `select my_rounds()`)).rejects.toThrow(/permission denied/);
  });
});

describe('reset_practice', () => {
  it('deletes only the caller’s practice accounts and everything on them', async () => {
    const u = await newUser(db);
    await as(db, { user: u }, `insert into profiles (user_id, handle, is_public) values ($1, 'resetter', true)`, [u]);
    const sol = await account(u, 'solana');
    await roundTrip(u, sol.id, 'solana', 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump', UNIT / 100n);
    await account(u, 'bsc');
    const before = await as<{ n: string }>(db, 'service', `select count(*)::text n from trades t join accounts a on a.id = t.account_id where a.user_id = $1`, [u]);
    expect(before[0]!.n).toBe('2');

    await as(db, { user: u }, `select reset_practice()`);
    const left = await as<{ a: string; t: string; l: string }>(db, 'service', `
      select (select count(*) from accounts where user_id = $1)::text a,
             (select count(*) from trades t join accounts a on a.id = t.account_id where a.user_id = $1)::text t,
             (select count(*) from ledger l join accounts a on a.id = l.account_id where a.user_id = $1)::text l`, [u]);
    expect(left[0]).toEqual({ a: '0', t: '0', l: '0' });
    const [{ p }] = await as<{ p: Record<string, any> }>(db, 'anon', `select public_profile('resetter') p`);
    expect(p.rounds).toEqual([]);
    expect(p.stats).toBeNull();

    // other traders keep theirs; a fresh account opens with the starting balance
    const [{ r }] = await as<{ r: unknown[] }>(db, { user }, `select my_rounds('robinhood') r`);
    expect(r).toHaveLength(1);
    expect((await account(u, 'solana')).cash).toBe('10000000000');
  });

  it('is only for signed-in users', async () => {
    await expect(as(db, 'anon', `select reset_practice()`)).rejects.toThrow(/permission denied/);
  });
});

describe('a rugged coin', () => {
  it('records a sell that returned less than its fees and closes the position at a full loss', async () => {
    const u = await newUser(db);
    const a = await account(u, 'solana');
    const token = 'RuGzz3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
    const fill = async (side: string, amount: bigint, qty: bigint, cash: bigint, mcap: number) => {
      const [t] = await as<{ id: string }>(db, 'service', `select id from claim_order($1, $2, $3, $4, $5, $6, $7)`, [
        u, a.id, `rug-key-${++seq}`, side, 'solana', token, amount.toString(),
      ]);
      const [s] = await as<{ status: string }>(db, 'service', `select (settle_order($1, 'filled', $2, $3, 0, 0, $4)).status`, [
        t!.id, qty.toString(), cash.toString(), JSON.stringify({ context: { mcap_usd: mcap } }),
      ]);
      return s!.status;
    };
    expect(await fill('buy', UNIT / 10n, 1000n, -UNIT / 10n, 5000)).toBe('filled');
    // the pool was drained: selling everything returned 0.0001 SOL less than the 0.001 SOL of fees
    expect(await fill('sell', 1000n, -1000n, -900_000n, 0)).toBe('filled');
    const [p] = await as<{ qty: string; cost: string; realised: string; cash: string; ledger: string }>(db, 'service',
      `select p.qty_atoms::text qty, p.cost_lamports::text cost, p.realised_lamports::text realised, a.cash::text cash,
              (select sum(delta)::text from ledger where account_id = a.id) ledger
         from positions p join accounts a on a.id = p.account_id where p.account_id = $1`, [a.id]);
    expect(p).toMatchObject({ qty: '0', cost: '0', realised: String(-UNIT / 10n - 900_000n) });
    expect(p!.cash).toBe(p!.ledger); // cash = Σ ledger still holds
  });
});
