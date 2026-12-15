// POST /functions/v1/link-extension: the HQ site (signed in) asks for a one-time sign-in pass for the same account,
// and hands it to the Trench extension on the /connect page. No email is sent. The extension redeems the pass for
// its own session (auth.verifyOtp with the token hash), so the site and the extension never share refresh tokens.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const CORS = {
  'Access-Control-Allow-Origin': '*', // auth is a bearer token, not cookies, so * is safe here
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const user = jwt ? (await admin.auth.getUser(jwt)).data.user : null;
  if (!user?.email) return json({ error: 'unauthorized' }, 401);

  // a pass for the caller's own account only; single use, and it expires like any sign-in link
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) {
    console.error('link-extension', error?.message);
    return json({ error: 'link_failed' }, 500);
  }
  return json({ token_hash: tokenHash });
});
