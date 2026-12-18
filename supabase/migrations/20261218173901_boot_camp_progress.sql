-- Boot Camp progress on the server: which lessons each trader has passed, so it follows them across devices
-- and the Certified Degen ring shows on their profile for everyone.
-- Quiz answers ship to the browser, so a pass is taken on trust: this records progress, it doesn't prove skill.

-- The lessons that count, in content/academy/lessons.json order. A test keeps the two in step;
-- adding a lesson means a new migration that replaces this function.
create function public.boot_camp_lessons()
returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'what-is-a-memecoin', 'wallets-and-terminals', 'reading-a-token', 'your-first-paper-trade',
    'bonding-curves', 'price-impact-and-slippage', 'holders-and-order-flow', 'narratives-and-metas',
    'scams-and-rugs', 'bundles-and-snipers', 'fake-volume', 'social-traps',
    'risk-and-sizing', 'entries-and-exits', 'tracking-wallets', 'trading-psychology'
  ]
$$;

create table public.lesson_passes (
  user_id uuid not null references auth.users (id) on delete cascade,
  slug text not null,
  passed_at timestamptz not null default now(),
  primary key (user_id, slug)
);
alter table public.lesson_passes enable row level security;
-- you read your own; writes only through pass_lessons()
create policy "lesson_passes: read your own" on public.lesson_passes for select to authenticated
  using (user_id = (select auth.uid()));
revoke insert, update, delete on public.lesson_passes from anon, authenticated;

-- Records passed lessons, and 'final-exam' for the full-marks final exam, for the signed-in trader (several at once,
-- to upload what a browser saved before sign-in). Unknown slugs are ignored. Returns every lesson the trader has passed.
create function public.pass_lessons(p_slugs text[])
returns text[]
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'sign in first' using errcode = '42501'; end if;
  insert into public.lesson_passes (user_id, slug)
  select uid, s from unnest(p_slugs) s where s = any (public.boot_camp_lessons() || 'final-exam'::text)
  on conflict do nothing;
  return array(select slug from public.lesson_passes where user_id = uid order by passed_at);
end $$;
revoke all on function public.pass_lessons(text[]) from public, anon;

-- When a public trader (or you) earned the certificate: every lesson plus the final exam. Null if not yet.
create function public.certified_at(p_handle text)
returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(lp.passed_at)
  from public.profiles p join public.lesson_passes lp on lp.user_id = p.user_id
  where lower(p.handle) = lower(p_handle) and (p.is_public or p.user_id = (select auth.uid()))
    and lp.slug = any (public.boot_camp_lessons() || 'final-exam'::text)
  group by p.user_id
  having count(*) = cardinality(public.boot_camp_lessons()) + 1
$$;
