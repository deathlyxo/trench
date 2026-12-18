// POST /functions/v1/record-trade: records one trade exactly as the extension filled it (its market cap, amounts and
// fill time: the owner's decision, so the profile always matches the panel). The server still takes its own market
// reading (_shared/price.ts, the same reader the extension uses) and tags the trade verified or not, never refusing it. Writes go through claim_order + settle_order like place-order, so the
// ledger invariants (idempotency, row locks, average cost) are the same. Refused trades stay in the extension only.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { checkTrade, parseSync, serverMarket, toAtoms, toUnits, type ServerMarket, type SyncTrade } from '../_shared/verify.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*', // auth is a bearer token, not cookies, so * is safe here
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });

type Account = { id: string; cash: string };
type Trade = { id: string; status: string; token_id: number };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const user = jwt ? (await admin.auth.getUser(jwt)).data.user : null;
  if (!user) return json({ error: 'unauthorized' }, 401);

  const t = parseSync(await req.json().catch(() => null));
  if ('error' in t) return json(t, 400);

  const market = await serverMarket(t.chain, t.address, t.pool).catch(() => null);
  // a tag only (for a verified-only board later): late or mismatched trades are still recorded as filled
  const unverified = checkTrade(t, market);

  try {
    const account = await practiceAccount(jwt!, user.id, t.chain);
    const trade = await record(user.id, account, t, market, unverified);
    // e.g. a sell of a coin the site never saw bought: the extension shows it as not on the profile
    if (trade.status !== 'filled') return json({ error: trade.status }, 409);
    return json({ trade });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('rate_limited')) return json({ error: 'rate_limited' }, 429);
    console.error('record-trade', t.key, msg);
    return json({ error: 'record_failed' }, 500);
  }
});

/** The user's practice account on this chain, opened on first use (as the user, so auth.uid() is theirs). */
async function practiceAccount(jwt: string, userId: string, chain: SyncTrade['chain']): Promise<Account> {
  const { data } = await admin.from('accounts').select('id, cash').eq('user_id', userId).eq('chain', chain).eq('kind', 'practice').maybeSingle();
  if (data) return data as Account;
  const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: opened, error } = await asUser.rpc('open_practice_account', { p_chain: chain });
  if (error || !opened) throw new Error(`open_account: ${error?.message}`);
  return opened as Account;
}

async function record(userId: string, account: Account, t: SyncTrade, m: ServerMarket | null, unverified: string | null) {
  const units = toUnits(t.native);
  // the extension's wallet can be topped up: cover a buy the server balance can't, as money put in
  if (t.side === 'buy' && BigInt(account.cash) < units) {
    const { error } = await admin.rpc('add_refill', { p_account: account.id, p_amount: (units - BigInt(account.cash)).toString() });
    if (error) throw new Error(`refill: ${error.message}`);
  }

  const { data: token } = await admin.from('tokens').select('id, decimals').eq('chain', t.chain).eq('address', t.address).maybeSingle();
  const decimals = (token?.decimals as number | null) ?? 9;
  let atoms = toAtoms(t.qty, decimals);
  if (t.side === 'sell' && token) {
    // float rounding on a 100% sell can land an atom or two above the position: sell what is held
    const { data: p } = await admin.from('positions').select('qty_atoms').eq('account_id', account.id).eq('token_id', token.id).maybeSingle();
    const held = p ? BigInt(p.qty_atoms as string) : 0n;
    if (atoms > held && atoms * 1000n <= held * 1001n) atoms = held;
  }

  const { data: claimed, error: claimError } = await admin.rpc('claim_order', {
    p_user: userId,
    p_account: account.id,
    p_key: t.key,
    p_side: t.side,
    p_chain: t.chain,
    p_address: t.address,
    p_amount: (t.side === 'buy' ? units : atoms).toString(),
  });
  if (claimError) throw new Error(claimError.message);
  const trade = claimed as Trade;
  if (trade.status !== 'pending') return trade; // a retry of a trade already recorded

  await admin.from('tokens').update({ symbol: t.symbol || null, name: t.name || null, decimals }).eq('id', trade.token_id).is('decimals', null);
  if (t.image) await admin.from('tokens').update({ image_url: t.image }).eq('id', trade.token_id).is('image_url', null);

  const { data: settled, error } = await admin.rpc('settle_order', {
    p_trade: trade.id,
    p_status: 'filled',
    p_qty_delta: (t.side === 'buy' ? atoms : -atoms).toString(),
    p_cash_delta: (t.side === 'buy' ? -units : units).toString(), // a sell's units are signed (below 0: a drained pool)
    p_fee: toUnits(t.fee).toString(),
    p_priority_fee: '0',
    p_meta: {
      // what the trade paid per token, fees and impact included
      price_usd: m && m.nativeUsd > 0 && t.native > 0 ? (t.native * m.nativeUsd) / t.qty : null,
      context: {
        // the profile shows where it filled; the check (verified / server_mcap_usd) compares the market cap before it
        mcap_usd: t.fillMcapUsd ?? t.mcapUsd, spot_mcap_usd: t.mcapUsd, via: 'extension', filled_at: new Date(t.at).toISOString(),
        verified: !unverified, check: unverified, server_mcap_usd: m?.mcapUsd ?? null, server_source: m?.source ?? null,
      },
    },
  });
  if (error) throw new Error(`settle: ${error.message}`);
  // the trade's time is when it filled in the extension (late or re-sent trades keep their real time)
  const at = new Date(Math.min(t.at, Date.now())).toISOString();
  await admin.from('trades').update({ created_at: at, settled_at: at }).eq('id', (settled as Trade).id);
  return settled as Trade;
}
