-- Core paper-trading schema: profiles, seasons, accounts, tokens, trades, ledger, positions.
-- Money is numeric(38,0) in base units (lamports, token atoms). Never floats.
-- Browsers may only READ their own rows. Every money write goes through the functions at the bottom,
-- which only the Edge Functions (service_role) may call. See docs/03-architecture.md.

-- ── tables ────────────────────────────────────────────────────────────────────

create table public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  handle     text not null check (handle ~ '^[A-Za-z0-9_]{3,20}$'),
  avatar_url text check (char_length(avatar_url) <= 500),
  bio        text check (char_length(bio) <= 280),
  is_public  boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index profiles_handle_lower on public.profiles (lower(handle));

create table public.seasons (
  id                bigint generated always as identity primary key,
  name              text not null,
  starts_at         timestamptz not null,
  ends_at           timestamptz not null check (ends_at > starts_at),
  starting_lamports numeric(38,0) not null default 10000000000, -- 10 SOL
  max_rebuys        int not null default 2
);

create table public.accounts (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  chain               text not null default 'solana' check (chain in ('solana', 'bsc')),
  kind                text not null check (kind in ('practice', 'ranked')),
  season_id           bigint references public.seasons (id),
  cash                numeric(38,0) not null check (cash >= 0),
  rebuys              int not null default 0,
  refill_available_at timestamptz,
  created_at          timestamptz not null default now(),
  check ((kind = 'ranked') = (season_id is not null)),
  -- practice accounts have a NULL season; without NULLS NOT DISTINCT a user could get duplicates
  unique nulls not distinct (user_id, chain, kind, season_id)
);

create table public.tokens (
  id                bigint generated always as identity primary key,
  chain             text not null,
  address           text not null,
  symbol            text,
  name              text,
  decimals          int check (decimals between 0 and 30),
  safety            jsonb not null default '{}',
  safety_checked_at timestamptz,
  created_at        timestamptz not null default now(),
  unique (chain, address)
);

create table public.trades (
  id                    uuid primary key default gen_random_uuid(),
  account_id            uuid not null references public.accounts (id) on delete cascade,
  token_id              bigint not null references public.tokens (id),
  side                  text not null check (side in ('buy', 'sell')),
  idempotency_key       text not null check (char_length(idempotency_key) between 8 and 64),
  status                text not null default 'pending' check (status in (
                          'pending', 'filled', 'failed_slippage', 'failed_pool_cap', 'failed_no_liquidity',
                          'failed_honeypot', 'failed_stale', 'failed_insufficient')),
  requested_amount      numeric(38,0) not null check (requested_amount > 0), -- buy: lamports, sell: atoms
  qty_atoms             numeric(38,0) not null default 0, -- signed change to the position
  cash_lamports         numeric(38,0) not null default 0, -- signed change to cash, fees included
  fee_lamports          numeric(38,0) not null default 0,
  priority_fee_lamports numeric(38,0) not null default 0,
  price_usd             numeric,
  impact_bps            int,
  slippage_bps          int,
  latency_ms            int,
  quote                 jsonb, -- pool snapshots used for the fill (audit)
  context               jsonb, -- market context at entry, for the coach
  created_at            timestamptz not null default now(),
  settled_at            timestamptz,
  -- scoped to the account: another user's key can never collide with or return your trade
  unique (account_id, idempotency_key)
);
create index trades_account_created on public.trades (account_id, created_at desc);
create index trades_pending on public.trades (created_at) where status = 'pending';

-- append-only; accounts.cash is a cache of sum(delta)
create table public.ledger (
  id         bigint generated always as identity primary key,
  account_id uuid not null references public.accounts (id) on delete cascade,
  delta      numeric(38,0) not null,
  reason     text not null check (reason in ('open', 'trade', 'fee', 'refill', 'rebuy')),
  trade_id   uuid references public.trades (id),
  created_at timestamptz not null default now()
);
create index ledger_account on public.ledger (account_id);

create table public.positions (
  account_id        uuid not null references public.accounts (id) on delete cascade,
  token_id          bigint not null references public.tokens (id),
  qty_atoms         numeric(38,0) not null default 0 check (qty_atoms >= 0),
  cost_lamports     numeric(38,0) not null default 0 check (cost_lamports >= 0), -- includes buy fees
  realised_lamports numeric(38,0) not null default 0,
  opened_at         timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (account_id, token_id)
);

-- ── row-level security: read own rows, write nothing ──────────────────────────

alter table public.profiles  enable row level security;
alter table public.seasons   enable row level security;
alter table public.accounts  enable row level security;
alter table public.tokens    enable row level security;
alter table public.trades    enable row level security;
alter table public.ledger    enable row level security;
alter table public.positions enable row level security;

revoke insert, update, delete, truncate on
  public.seasons, public.accounts, public.tokens, public.trades, public.ledger, public.positions
  from anon, authenticated;
revoke update, delete, truncate on public.profiles from anon, authenticated;
grant update (handle, avatar_url, bio, is_public) on public.profiles to authenticated;

create policy "profiles: public ones and your own" on public.profiles
  for select using (is_public or user_id = (select auth.uid()));
create policy "profiles: create your own" on public.profiles
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "profiles: edit your own" on public.profiles
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "seasons: everyone" on public.seasons for select using (true);
create policy "tokens: everyone" on public.tokens for select using (true);

create policy "accounts: your own" on public.accounts
  for select to authenticated using (user_id = (select auth.uid()));
create policy "trades: your own" on public.trades
  for select to authenticated using (account_id in (select id from public.accounts where user_id = (select auth.uid())));
create policy "ledger: your own" on public.ledger
  for select to authenticated using (account_id in (select id from public.accounts where user_id = (select auth.uid())));
create policy "positions: your own" on public.positions
  for select to authenticated using (account_id in (select id from public.accounts where user_id = (select auth.uid())));

-- ── functions ─────────────────────────────────────────────────────────────────

-- Called by a signed-in user. Idempotent: returns the existing account on repeat calls.
create function public.open_practice_account(p_chain text default 'solana')
returns public.accounts
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_acct public.accounts;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;

  insert into public.accounts (user_id, chain, kind, cash)
  values (v_uid, p_chain, 'practice', 10000000000)
  on conflict do nothing
  returning * into v_acct;

  if v_acct.id is null then
    select * into v_acct from public.accounts
    where user_id = v_uid and chain = p_chain and kind = 'practice';
    return v_acct;
  end if;

  insert into public.ledger (account_id, delta, reason) values (v_acct.id, v_acct.cash, 'open');
  return v_acct;
end $$;

-- Step 1 of an order: claim the idempotency key BEFORE any waiting or pricing, so a retry never fills twice.
create function public.claim_order(
  p_user uuid, p_account uuid, p_key text, p_side text, p_chain text, p_address text, p_amount numeric
) returns public.trades
language plpgsql security definer set search_path = public
as $$
declare
  v_trade public.trades;
  v_token bigint;
begin
  perform 1 from public.accounts where id = p_account and user_id = p_user and chain = p_chain;
  if not found then raise exception 'account_not_found' using errcode = 'P0002'; end if;

  select * into v_trade from public.trades where account_id = p_account and idempotency_key = p_key;
  if found then return v_trade; end if;

  if (select count(*) from public.trades
      where account_id = p_account and created_at > now() - interval '10 seconds') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.tokens (chain, address) values (p_chain, p_address) on conflict (chain, address) do nothing;
  select id into v_token from public.tokens where chain = p_chain and address = p_address;

  insert into public.trades (account_id, token_id, side, idempotency_key, requested_amount)
  values (p_account, v_token, p_side, p_key, p_amount)
  on conflict (account_id, idempotency_key) do nothing
  returning * into v_trade;

  if v_trade.id is null then -- lost a race with the same key
    select * into v_trade from public.trades where account_id = p_account and idempotency_key = p_key;
  end if;
  return v_trade;
end $$;

-- Step 2: apply a computed fill atomically. Safe to call twice: a settled trade is returned unchanged.
-- Re-checks balances under row locks, so the caller's maths can't overdraw an account.
create function public.settle_order(
  p_trade uuid, p_status text, p_qty_delta numeric, p_cash_delta numeric,
  p_fee numeric, p_priority_fee numeric, p_meta jsonb default '{}'
) returns public.trades
language plpgsql security definer set search_path = public
as $$
declare
  t public.trades;
  a public.accounts;
  p public.positions;
  v_status text := p_status;
  v_qty numeric := p_qty_delta;
  v_cash numeric := p_cash_delta;
  v_cost_out numeric;
begin
  select * into t from public.trades where id = p_trade for update;
  if not found then raise exception 'trade_not_found' using errcode = 'P0002'; end if;
  if t.status <> 'pending' then return t; end if;

  select * into a from public.accounts where id = t.account_id for update;
  select * into p from public.positions where account_id = t.account_id and token_id = t.token_id for update;

  -- the caller must respect sign conventions; anything else is a bug, not a user error
  if v_status = 'filled' then
    if (t.side = 'buy' and (v_qty <= 0 or v_cash >= 0)) or (t.side = 'sell' and v_qty >= 0) then
      raise exception 'bad_fill: sign mismatch' using errcode = '22023';
    end if;
  elsif v_status in ('failed_slippage', 'failed_pool_cap', 'failed_no_liquidity', 'failed_honeypot', 'failed_stale') then
    if v_qty <> 0 or v_cash > 0 then raise exception 'bad_fill: failed order moved funds' using errcode = '22023'; end if;
  else
    raise exception 'bad_fill: unknown status %', v_status using errcode = '22023';
  end if;

  if (v_status = 'filled' and t.side = 'sell' and coalesce(p.qty_atoms, 0) < -v_qty)
     or a.cash + v_cash < 0 then
    v_status := 'failed_insufficient';
    v_qty := 0;
    v_cash := 0;
  end if;

  if v_cash <> 0 then
    insert into public.ledger (account_id, delta, reason, trade_id)
    values (a.id, v_cash, case when v_status = 'filled' then 'trade' else 'fee' end, t.id);
    update public.accounts set cash = cash + v_cash where id = a.id;
  end if;

  if v_status = 'filled' and t.side = 'buy' then
    insert into public.positions (account_id, token_id, qty_atoms, cost_lamports)
    values (a.id, t.token_id, v_qty, -v_cash)
    on conflict (account_id, token_id) do update
      set qty_atoms = positions.qty_atoms + excluded.qty_atoms,
          cost_lamports = positions.cost_lamports + excluded.cost_lamports,
          opened_at = case when positions.qty_atoms = 0 then now() else positions.opened_at end,
          updated_at = now();
  elsif v_status = 'filled' then
    -- average cost: the sold share of the position takes the same share of its cost
    v_cost_out := trunc(p.cost_lamports * (-v_qty) / p.qty_atoms);
    update public.positions
      set qty_atoms = qty_atoms + v_qty,
          cost_lamports = cost_lamports - v_cost_out,
          realised_lamports = realised_lamports + v_cash - v_cost_out,
          updated_at = now()
      where account_id = a.id and token_id = t.token_id;
  end if;

  update public.trades set
    status = v_status,
    qty_atoms = v_qty,
    cash_lamports = v_cash,
    fee_lamports = case when v_status = 'failed_insufficient' then 0 else p_fee end,
    priority_fee_lamports = case when v_status = 'failed_insufficient' then 0 else p_priority_fee end,
    price_usd = (p_meta ->> 'price_usd')::numeric,
    impact_bps = (p_meta ->> 'impact_bps')::int,
    slippage_bps = (p_meta ->> 'slippage_bps')::int,
    latency_ms = (p_meta ->> 'latency_ms')::int,
    quote = p_meta -> 'quote',
    context = p_meta -> 'context',
    settled_at = now()
  where id = t.id
  returning * into t;
  return t;
end $$;

-- Orders stuck in 'pending' (e.g. the function crashed mid-wait) are closed after 30 s. Run every minute.
create function public.sweep_stale_orders()
returns int
language sql security definer set search_path = public
as $$
  with swept as (
    update public.trades set status = 'failed_stale', settled_at = now()
    where status = 'pending' and created_at < now() - interval '30 seconds'
    returning 1
  )
  select count(*)::int from swept;
$$;

-- Supabase grants EXECUTE to anon/authenticated by default; money functions are for service_role only.
revoke all on function public.claim_order(uuid, uuid, text, text, text, text, numeric) from public, anon, authenticated;
revoke all on function public.settle_order(uuid, text, numeric, numeric, numeric, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.sweep_stale_orders() from public, anon, authenticated;
revoke all on function public.open_practice_account(text) from public, anon;
grant execute on function public.claim_order(uuid, uuid, text, text, text, text, numeric) to service_role;
grant execute on function public.settle_order(uuid, text, numeric, numeric, numeric, numeric, jsonb) to service_role;
grant execute on function public.sweep_stale_orders() to service_role;
grant execute on function public.open_practice_account(text) to authenticated;
