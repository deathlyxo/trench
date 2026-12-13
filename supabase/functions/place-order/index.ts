// POST /functions/v1/place-order: executes one paper order. Flow and invariants: docs/03-architecture.md §7.
// Prices are always fetched here, never taken from the client.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { BASE_FEE_LAMPORTS, SPEEDS, latencyMs, simulateFill } from '../_shared/fill.ts';
import { fetchMarket, fetchMintSafety, type MintSafety } from '../_shared/market.ts';
import { parseOrder, type OrderRequest } from '../_shared/order.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
// shortcut: public RPC is heavily rate-limited; set SOLANA_RPC_URL to a free Helius key before launch.
const RPC_URL = Deno.env.get('SOLANA_RPC_URL') ?? 'https://api.mainnet-beta.solana.com';
const SAFETY_TTL_MS = 60 * 60 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*', // auth is a bearer token, not cookies, so * is safe here
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
  });

type Trade = { id: string; status: string; token_id: number };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const user = jwt ? (await admin.auth.getUser(jwt)).data.user : null;
  if (!user) return json({ error: 'unauthorized' }, 401);

  const order = parseOrder(await req.json().catch(() => null));
  if ('error' in order) return json(order, 400);

  const { data: trade, error } = await admin.rpc('claim_order', {
    p_user: user.id,
    p_account: order.account_id,
    p_key: order.idempotency_key,
    p_side: order.side,
    p_chain: order.chain,
    p_address: order.address,
    p_amount: order.amount.toString(),
  });
  if (error) {
    const status = error.message.includes('rate_limited') ? 429 : error.message.includes('account_not_found') ? 404 : 500;
    return json({ error: status === 500 ? 'claim_failed' : error.message }, status);
  }
  // a retry of an order already in flight or done: return it as is (the client can poll its row)
  if ((trade as Trade).status !== 'pending') return json({ trade });

  try {
    return json({ trade: await execute(trade as Trade, order) });
  } catch (e) {
    console.error('place-order', (trade as Trade).id, e);
    await settle((trade as Trade).id, 'failed_stale', 0n, 0n, 0n, 0n, { context: { error: 'market_unavailable' } }).catch(
      () => {}, // the sweeper closes it within a minute
    );
    return json({ error: 'market_unavailable' }, 503);
  }
});

async function execute(trade: Trade, order: OrderRequest) {
  const safety = await tokenSafety(trade.token_id, order.address);
  const ref = await fetchMarket(order.address);
  if (!safety || !ref) return settle(trade.id, 'failed_no_liquidity', 0n, 0n, 0n, 0n, { context: { safety } });

  const networkFee = BASE_FEE_LAMPORTS + SPEEDS[order.speed].priorityLamports;
  if (safety.sell_blocked) {
    if (order.side === 'sell') {
      // like a real honeypot: the sell transaction fails and still costs fees
      return settle(trade.id, 'failed_honeypot', 0n, -networkFee, 0n, SPEEDS[order.speed].priorityLamports, {
        context: { safety },
      });
    }
    const { data: acct } = await admin.from('accounts').select('kind').eq('id', order.account_id).single();
    if (acct?.kind === 'ranked') return settle(trade.id, 'failed_honeypot', 0n, 0n, 0n, 0n, { context: { safety } });
  }

  const latency = latencyMs(order.speed);
  await new Promise((r) => setTimeout(r, latency));
  const live = await fetchMarket(order.address, true);
  if (!live) return settle(trade.id, 'failed_no_liquidity', 0n, 0n, 0n, 0n, { context: { safety } });

  const { data: pos } = await admin
    .from('positions')
    .select('qty_atoms::text')
    .eq('account_id', order.account_id)
    .eq('token_id', trade.token_id)
    .maybeSingle();

  const decimals = safety.decimals;
  const fill = simulateFill({ ...ref.pool, decimals }, { ...live.pool, decimals }, {
    side: order.side,
    amount: order.amount,
    positionAtoms: BigInt((pos as { qty_atoms?: string } | null)?.qty_atoms ?? '0'),
    speed: order.speed,
    maxSlippageBps: order.max_slippage_bps,
  });

  return settle(trade.id, fill.status, fill.qtyDelta, fill.cashDelta, fill.feeLamports, fill.priorityFeeLamports, {
    price_usd: live.priceUsd,
    impact_bps: fill.impactBps,
    slippage_bps: fill.slippageBps,
    latency_ms: latency,
    quote: { ref: ref.pool, live: live.pool, decimals },
    context: { ...live.context, safety },
  });
}

/** Mint flags and decimals, cached on the tokens row for an hour. */
async function tokenSafety(tokenId: number, mint: string): Promise<MintSafety | null> {
  const { data: row } = await admin.from('tokens').select('safety, safety_checked_at').eq('id', tokenId).single();
  if (row?.safety_checked_at && Date.now() - Date.parse(row.safety_checked_at) < SAFETY_TTL_MS) {
    return row.safety as MintSafety;
  }
  const safety = await fetchMintSafety(RPC_URL, mint);
  if (!safety) return null;
  const market = await fetchMarket(mint);
  await admin
    .from('tokens')
    .update({
      safety,
      decimals: safety.decimals,
      safety_checked_at: new Date().toISOString(),
      ...(market ? { symbol: market.symbol, name: market.name } : {}),
    })
    .eq('id', tokenId);
  return safety;
}

async function settle(
  tradeId: string,
  status: string,
  qty: bigint,
  cash: bigint,
  fee: bigint,
  priority: bigint,
  meta: Record<string, unknown>,
) {
  const { data, error } = await admin.rpc('settle_order', {
    p_trade: tradeId,
    p_status: status,
    p_qty_delta: qty.toString(),
    p_cash_delta: cash.toString(),
    p_fee: fee.toString(),
    p_priority_fee: priority.toString(),
    p_meta: meta,
  });
  if (error) throw new Error(`settle_order: ${error.message}`);
  return data;
}
