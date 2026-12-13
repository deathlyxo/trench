export default function NotConnected() {
  return (
    <div className="empty">
      <strong>Not connected to a Trench server yet</strong>
      This build has no Supabase project configured, so there are no accounts or trades to show. Add{' '}
      <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> to <code>.env.local</code> and rebuild.
    </div>
  );
}
