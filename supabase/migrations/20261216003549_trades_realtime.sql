-- Live trade updates on the HQ site: changes to trades are published to Supabase Realtime. Realtime applies the
-- table's RLS to each subscriber, so a signed-in user only ever receives their own trades ("trades: your own").
-- Low volume (one event per fill), within the free tier; prices are never sent this way (docs/03).
-- Guarded so the in-process test database (no supabase_realtime publication) can run this migration.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.trades;
  end if;
end;
$$;
