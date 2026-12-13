-- Social profiles: a banner, picture uploads, and the numbers a profile page shows (P&L over time, biggest wins
-- and losses, what's held now, days traded). Still read-only for browsers: everything comes through
-- public_profile(), which shows nothing for private profiles except to their owner.

alter table public.profiles
  add column banner_url text check (char_length(banner_url) <= 500 and banner_url ~ '^https://');
grant update (banner_url) on public.profiles to authenticated;

-- Realised P&L of every sell, replayed from the filled trades with the same average-cost rule settle_order uses
-- (the sold share of a position takes the same share of its cost, truncated). Per token, the sum equals
-- positions.realised_lamports (tested). Internal: only public_profile calls it.
-- shortcut: replays all of a user's trades per call; store realised on the trade row if profiles get slow.
create function public.realised_sells(p_user uuid)
returns table (sold_at timestamptz, token bigint, realised numeric, cost_out numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  t record;
  q numeric;
  c numeric;
  co numeric;
  st jsonb := '{}';
begin
  for t in
    select tr.token_id, tr.qty_atoms, tr.cash_lamports, coalesce(tr.settled_at, tr.created_at) as at
    from public.trades tr
    join public.accounts a on a.id = tr.account_id
    where a.user_id = p_user and a.kind = 'practice' and tr.status = 'filled'
    order by coalesce(tr.settled_at, tr.created_at), tr.created_at, tr.id
  loop
    q := coalesce((st -> t.token_id::text ->> 'q')::numeric, 0);
    c := coalesce((st -> t.token_id::text ->> 'c')::numeric, 0);
    if t.qty_atoms > 0 then
      q := q + t.qty_atoms;
      c := c - t.cash_lamports; -- buys cost -cash, fees included
    elsif t.qty_atoms < 0 and q > 0 then
      co := trunc(c * (-t.qty_atoms) / q);
      q := q + t.qty_atoms;
      c := c - co;
      sold_at := t.at; token := t.token_id; realised := t.cash_lamports - co; cost_out := co;
      return next;
    end if;
    st := st || jsonb_build_object(t.token_id::text, jsonb_build_object('q', q, 'c', c));
  end loop;
end;
$$;
revoke execute on function public.realised_sells(uuid) from public, anon, authenticated;

-- A public profile, or your own even if private. Null if it doesn't exist or isn't visible to you.
create or replace function public.public_profile(p_handle text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with pr as (
    select * from public.profiles p
    where lower(p.handle) = lower(p_handle) and (p.is_public or p.user_id = (select auth.uid()))
  ),
  acct as (
    select a.id from public.accounts a, pr where a.user_id = pr.user_id and a.kind = 'practice' and a.chain = 'solana'
  ),
  rs as (select r.* from pr, public.realised_sells(pr.user_id) r),
  per_token as (
    select r.token, sum(r.realised) as realised, sum(r.cost_out) as cost, max(r.sold_at) as sold_at
    from rs r group by r.token
  ),
  closes as (
    select tk.symbol, tk.address, pt.realised::text as realised_lamports,
      round(100 * pt.realised / nullif(pt.cost, 0), 1) as return_pct, pt.sold_at, pt.realised as sort_key
    from per_token pt join public.tokens tk on tk.id = pt.token
  )
  select jsonb_build_object(
    'handle', pr.handle,
    'avatar_url', pr.avatar_url,
    'banner_url', pr.banner_url,
    'bio', pr.bio,
    'is_public', pr.is_public,
    'is_me', coalesce(pr.user_id = (select auth.uid()), false),
    'joined_at', pr.created_at,
    'stats', (select to_jsonb(b) - 'user_id' from public.practice_board() b where b.user_id = pr.user_id),
    'realised_lamports', (select coalesce(sum(realised), 0)::text from rs),
    'sold_cost_lamports', (select coalesce(sum(cost_out), 0)::text from rs),
    -- cumulative realised P&L at the end of each day something was sold
    'pnl_series', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'pnl', pnl::text) order by d)
      from (
        select d, sum(day_pnl) over (order by d) as pnl
        from (select (r.sold_at at time zone 'utc')::date as d, sum(r.realised) as day_pnl from rs r group by 1) days
      ) cum
    ), '[]'::jsonb),
    'best', coalesce((
      select jsonb_agg(to_jsonb(c) - 'sort_key' order by c.sort_key desc)
      from (select * from closes where sort_key > 0 order by sort_key desc limit 3) c
    ), '[]'::jsonb),
    'worst', coalesce((
      select jsonb_agg(to_jsonb(c) - 'sort_key' order by c.sort_key)
      from (select * from closes where sort_key < 0 order by sort_key limit 3) c
    ), '[]'::jsonb),
    'holdings', coalesce((
      select jsonb_agg(h order by h.opened_at desc) from (
        select tk.symbol, tk.address, tk.decimals, p.qty_atoms::text as qty_atoms, p.cost_lamports::text as cost_lamports, p.opened_at
        from public.positions p join acct on acct.id = p.account_id join public.tokens tk on tk.id = p.token_id
        where p.qty_atoms > 0
      ) h
    ), '[]'::jsonb),
    -- filled trades per day over the last 26 weeks, for the activity grid
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'n', n) order by d) from (
        select (tr.created_at at time zone 'utc')::date as d, count(*) as n
        from public.trades tr join acct on acct.id = tr.account_id
        where tr.status = 'filled' and tr.created_at > now() - interval '182 days'
        group by 1
      ) a
    ), '[]'::jsonb),
    'trades', coalesce((
      select jsonb_agg(t order by t.created_at desc) from (
        select tr.side, tk.symbol, tk.address, tk.decimals, tr.qty_atoms::text as qty_atoms,
          tr.cash_lamports::text as cash_lamports, tr.price_usd, tr.context -> 'mcap_usd' as mcap_usd, tr.created_at
        from public.trades tr join acct on acct.id = tr.account_id join public.tokens tk on tk.id = tr.token_id
        where tr.status = 'filled'
        order by tr.created_at desc
        limit 25
      ) t
    ), '[]'::jsonb)
  )
  from pr;
$$;

-- Picture uploads: a public bucket; each user writes only inside a folder named after their user id.
-- Guarded so the in-process test database (no storage schema) can run this migration.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('profile-media', 'profile-media', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
    on conflict (id) do nothing;
    execute $p$
      create policy "profile-media: upload to your own folder" on storage.objects for insert to authenticated
      with check (bucket_id = 'profile-media' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;
    execute $p$
      create policy "profile-media: delete your own" on storage.objects for delete to authenticated
      using (bucket_id = 'profile-media' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;
  end if;
end;
$$;
