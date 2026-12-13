import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { simulateFill, type Pool } from '../functions/_shared/fill.ts';
import { as, createDb, newUser } from './db.ts';

const SOL = 1_000_000_000n;
const MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
let db: PGlite;

type Trade = { id: string; status: string; account_id: string; cash_lamports: string; qty_atoms: string };
type Account = { id: string; cash: string };

async function openAccount(user: string): Promise<Account> {
  const [acct] = await as<Account>(db, { user }, `select id, cash::text from open_practice_account()`);
  return acct!;
}

let keySeq = 0;
async function claim(user: string, account: string, side: 'buy' | 'sell', amount: bigint, key = `order-key-${++keySeq}`) {
  const [t] = await as<Trade>(
    db, 'service',
    `select * from claim_order($1, $2, $3, $4, 'solana', $5, $6)`,
    [user, account, key, side, MINT, amount.toString()],
  );
  return t!;
}

async function settle(trade: string, status: string, qty: bigint, cash: bigint, fee = 0n, prio = 0n) {
  const [t] = await as<Trade>(
    db, 'service',
    `select id, status, cash_lamports::text, qty_atoms::text from settle_order($1, $2, $3, $4, $5, $6, '{}')`,
    [trade, status, qty.toString(), cash.toString(), fee.toString(), prio.toString()],
  );
  return t!;
}

async function position(account: string) {
  const { rows } = await db.query<{ qty: string; cost: string; realised: string }>(
    `select qty_atoms::text qty, cost_lamports::text cost, realised_lamports::text realised from positions where account_id = $1`,
    [account],
  );
  return rows[0];
}

/** Lets tests place more orders than the live rate limit (5 per 10 s) allows. */
async function ageTrades() {
  await db.exec(`update trades set created_at = created_at - interval '1 minute'`);
}

async function assertInvariants() {
  const broken = await db.query(`
    select a.id from accounts a
    left join (select account_id, sum(delta) s from ledger group by 1) l on l.account_id = a.id
    where a.cash <> coalesce(l.s, 0)`);
  expect(broken.rows, 'cash must equal the sum of the ledger').toEqual([]);
  const neg = await db.query(`select 1 from accounts where cash < 0 union all select 1 from positions where qty_atoms < 0`);
  expect(neg.rows).toEqual([]);
  const filledWithoutLedger = await db.query(`
    select t.id from trades t where t.status = 'filled'
    and not exists (select 1 from ledger l where l.trade_id = t.id)`);
  expect(filledWithoutLedger.rows).toEqual([]);
}

beforeAll(async () => {
  db = await createDb();
});

describe('accounts', () => {
  it('opens a 10 SOL practice account once, with a matching ledger row', async () => {
    const user = await newUser(db);
    const a1 = await openAccount(user);
    const a2 = await openAccount(user);
    expect(a2.id).toBe(a1.id);
    expect(a1.cash).toBe((10n * SOL).toString());
    await assertInvariants();
  });

  it('rejects anonymous callers', async () => {
    await expect(as(db, 'anon', `select open_practice_account()`)).rejects.toThrow(/permission denied/);
  });

  it('allows only one practice account per user and chain, even inserted directly', async () => {
    const user = await newUser(db);
    await openAccount(user);
    await expect(
      db.query(`insert into accounts (user_id, kind, cash) values ($1, 'practice', 0)`, [user]),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe('orders', () => {
  it('buy then partial sell: cash, position, average cost and realised P&L', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);

    const buy = await claim(user, acct.id, 'buy', SOL);
    expect(buy.status).toBe('pending');
    const filled = await settle(buy.id, 'filled', 1_000_000n, -(SOL + 105_000n), SOL / 100n, 100_000n);
    expect(filled.status).toBe('filled');
    expect(await position(acct.id)).toEqual({ qty: '1000000', cost: '1000105000', realised: '0' });

    const sell = await claim(user, acct.id, 'sell', 250_000n);
    await settle(sell.id, 'filled', -250_000n, 400_000_000n);
    // a quarter of the position takes a quarter of the cost (250026250); proceeds 0.4 SOL
    expect(await position(acct.id)).toEqual({ qty: '750000', cost: '750078750', realised: String(400_000_000 - 250_026_250) });
    await assertInvariants();
  });

  it('is idempotent: same key returns the same trade, and settling twice moves money once', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    const t1 = await claim(user, acct.id, 'buy', SOL, 'retry-key-1');
    const t2 = await claim(user, acct.id, 'buy', SOL, 'retry-key-1');
    expect(t2.id).toBe(t1.id);
    await settle(t1.id, 'filled', 5n, -SOL);
    const again = await settle(t1.id, 'filled', 5n, -SOL);
    expect(again.status).toBe('filled');
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from ledger where trade_id = $1`, [t1.id]);
    expect(rows[0]!.n).toBe(1);
    await assertInvariants();
  });

  it('scopes idempotency keys to the account', async () => {
    const [u1, u2] = [await newUser(db), await newUser(db)];
    const [a1, a2] = [await openAccount(u1), await openAccount(u2)];
    const t1 = await claim(u1, a1.id, 'buy', SOL, 'shared-key-1');
    const t2 = await claim(u2, a2.id, 'buy', SOL, 'shared-key-1');
    expect(t2.id).not.toBe(t1.id);
    expect(t2.account_id).toBe(a2.id);
  });

  it("refuses to claim on someone else's account", async () => {
    const [u1, u2] = [await newUser(db), await newUser(db)];
    const a1 = await openAccount(u1);
    await expect(claim(u2, a1.id, 'buy', SOL)).rejects.toThrow(/account_not_found/);
  });

  it('rate limits to 5 orders per 10 seconds per account', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    for (let i = 0; i < 5; i++) await claim(user, acct.id, 'buy', SOL);
    await expect(claim(user, acct.id, 'buy', SOL)).rejects.toThrow(/rate_limited/);
    await ageTrades();
  });

  it('overspending or overselling fails with no money moved', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    const big = await claim(user, acct.id, 'buy', 11n * SOL);
    expect((await settle(big.id, 'filled', 1n, -(11n * SOL))).status).toBe('failed_insufficient');
    const sell = await claim(user, acct.id, 'sell', 1n);
    expect((await settle(sell.id, 'filled', -1n, 1n)).status).toBe('failed_insufficient');
    await assertInvariants();
  });

  it('a failed slippage order charges network fees only', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    const t = await claim(user, acct.id, 'buy', SOL);
    const r = await settle(t.id, 'failed_slippage', 0n, -105_000n, 0n, 100_000n);
    expect(r.status).toBe('failed_slippage');
    expect(r.cash_lamports).toBe('-105000');
    expect(await position(acct.id)).toBeUndefined();
    await assertInvariants();
  });

  it('rejects fills that break sign conventions', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    const t = await claim(user, acct.id, 'buy', SOL);
    await expect(settle(t.id, 'filled', 5n, SOL)).rejects.toThrow(/bad_fill/); // a buy that adds cash
    await expect(settle(t.id, 'failed_slippage', 5n, 0n)).rejects.toThrow(/bad_fill/);
  });

  it('sweeps orders stuck in pending', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    const t = await claim(user, acct.id, 'buy', SOL);
    await db.query(`update trades set created_at = now() - interval '31 seconds' where id = $1`, [t.id]);
    const [{ n }] = await as<{ n: number }>(db, 'service', `select sweep_stale_orders() n`);
    expect(n).toBeGreaterThanOrEqual(1);
    const { rows } = await db.query<{ status: string }>(`select status from trades where id = $1`, [t.id]);
    expect(rows[0]!.status).toBe('failed_stale');
  });
});

describe('row-level security', () => {
  it('users read only their own money rows and cannot write any', async () => {
    const [u1, u2] = [await newUser(db), await newUser(db)];
    const [a1] = [await openAccount(u1), await openAccount(u2)];
    const t = await claim(u1, a1.id, 'buy', SOL);
    await settle(t.id, 'filled', 7n, -SOL);

    expect(await as(db, { user: u1 }, `select id from trades`)).toHaveLength(1);
    expect(await as(db, { user: u2 }, `select id from trades`)).toHaveLength(0);
    expect(await as(db, { user: u2 }, `select id from accounts`)).toHaveLength(1);
    expect(await as(db, { user: u2 }, `select * from ledger where account_id = $1`, [a1.id])).toHaveLength(0);

    for (const sql of [
      `update accounts set cash = cash + 1000000000`,
      `insert into ledger (account_id, delta, reason) values ('${a1.id}', 1, 'refill')`,
      `insert into positions (account_id, token_id, qty_atoms) values ('${a1.id}', 1, 1)`,
      `update trades set status = 'filled'`,
      `delete from ledger`,
    ]) {
      await expect(as(db, { user: u1 }, sql), sql).rejects.toThrow(/permission denied/);
    }
  });

  it('users cannot call the money functions', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    await expect(
      as(db, { user }, `select claim_order($1, $2, 'my-own-key', 'buy', 'solana', $3, 1)`, [user, acct.id, MINT]),
    ).rejects.toThrow(/permission denied/);
    await expect(as(db, { user }, `select sweep_stale_orders()`)).rejects.toThrow(/permission denied/);
  });

  it('users edit only safe columns of their own profile', async () => {
    const [u1, u2] = [await newUser(db), await newUser(db)];
    await as(db, { user: u1 }, `insert into profiles (user_id, handle) values ($1, 'degen_one')`, [u1]);
    await expect(
      as(db, { user: u2 }, `insert into profiles (user_id, handle) values ($1, 'impostor')`, [u1]),
    ).rejects.toThrow(/row-level security/);
    await as(db, { user: u1 }, `update profiles set bio = 'gm' where user_id = $1`, [u1]);
    expect(await as(db, { user: u2 }, `update profiles set bio = 'hacked' returning 1`)).toHaveLength(0);
    await expect(as(db, { user: u1 }, `update profiles set created_at = now()`)).rejects.toThrow(/permission denied/);
    await expect(
      as(db, { user: u2 }, `insert into profiles (user_id, handle) values ($1, 'DEGEN_ONE')`, [u2]),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe('ledger invariants under random trading', () => {
  it('cash = Σ ledger, nothing negative, after 150 random orders through the real fill maths', async () => {
    const user = await newUser(db);
    const acct = await openAccount(user);
    let seed = 42;
    const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);

    for (let i = 0; i < 150; i++) {
      if (i % 5 === 0) await ageTrades();
      const pool: Pool = { solReserve: 20 + rand() * 200, tokenReserve: 1e8 + rand() * 9e8, decimals: 6 };
      const live: Pool = { ...pool, solReserve: pool.solReserve * (0.8 + rand() * 0.4) };
      const pos = BigInt((await position(acct.id))?.qty ?? '0');
      const side = rand() < 0.55 || pos === 0n ? 'buy' : 'sell';
      // sometimes ask for more than we have, to exercise failed_insufficient
      const amount = side === 'buy'
        ? BigInt(Math.floor(rand() * 4e9)) + 1n
        : rand() < 0.2 ? pos * 2n : (pos * BigInt(Math.ceil(rand() * 100))) / 100n || 1n;
      const t = await claim(user, acct.id, side, amount);
      const f = simulateFill(pool, live, { side, amount, positionAtoms: pos, speed: 'fast', maxSlippageBps: 1500 });
      await settle(t.id, f.status, f.qtyDelta, f.cashDelta, f.feeLamports, f.priorityFeeLamports);
    }
    await assertInvariants();
    // the profile's replayed per-sell P&L must add up to what settle_order booked on the position
    const { rows: replay } = await db.query<{ replayed: string; booked: string }>(
      `select (select coalesce(sum(realised), 0) from realised_sells($1))::text replayed,
              (select coalesce(sum(realised_lamports), 0) from positions where account_id = $2)::text booked`, [user, acct.id]);
    expect(replay[0]!.replayed).toBe(replay[0]!.booked);
    const { rows } = await db.query<{ status: string; n: number }>(
      `select status, count(*)::int n from trades where account_id = $1 group by 1`, [acct.id]);
    expect(rows.map((r) => r.status)).toContain('filled');
  });
});
