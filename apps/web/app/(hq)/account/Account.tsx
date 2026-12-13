'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import NotConnected from '../../../components/NotConnected';
import { supabase } from '../../../lib/supabase';

type Profile = { handle: string; bio: string | null; avatar_url: string | null; banner_url: string | null; is_public: boolean };
type Msg = { text: string; ok?: boolean };
const HANDLE = /^[A-Za-z0-9_]{3,20}$/;

export default function Account() {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);

  async function load() {
    const { data } = await supabase!.auth.getUser();
    setUserId(data.user?.id ?? null);
    if (!data.user) return setProfile(null);
    const { data: p } = await supabase!.from('profiles').select('handle, bio, avatar_url, banner_url, is_public').eq('user_id', data.user.id).maybeSingle();
    setProfile(p as Profile | null);
  }

  useEffect(() => {
    if (!supabase) return;
    void load();
    const { data } = supabase.auth.onAuthStateChange(() => void load());
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return (<><Head title="Account" /><NotConnected /></>);
  if (userId === undefined) return <p className="notice">Loading…</p>;
  if (userId === null) return <SignIn />;
  return <ProfileForm userId={userId} profile={profile} onSaved={load} />;
}

function Head({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>({ text: '' });

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await supabase!.auth.signInWithOtp({ email: email.trim() });
    setBusy(false);
    if (error) return setMsg({ text: error.message });
    setSent(true);
    setMsg({ text: `We emailed a sign-in code to ${email.trim()}.`, ok: true });
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await supabase!.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) setMsg({ text: `${error.message}. Check the code or send a new one.` });
  }

  return (
    <>
      <Head title="Sign in" sub="Sign in with your email. We'll send a one-time code, so there's no password to remember." />
      {!sent ? (
        <form className="form" onSubmit={send}>
          <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <div><button className="btn btn-primary" disabled={busy}>Send sign-in code</button></div>
          <p className={`form-msg ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</p>
        </form>
      ) : (
        <form className="form" onSubmit={verify}>
          <label>Sign-in code
            <input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <button className="btn btn-primary" disabled={busy}>Sign in</button>
            <button type="button" className="link" onClick={() => { setSent(false); setCode(''); setMsg({ text: '' }); }}>Use another email</button>
          </div>
          <p className={`form-msg ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</p>
        </form>
      )}
    </>
  );
}

function ProfileForm({ userId, profile, onSaved }: { userId: string; profile: Profile | null; onSaved: () => void }) {
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [avatar, setAvatar] = useState(profile?.avatar_url ?? '');
  const [banner, setBanner] = useState(profile?.banner_url ?? '');
  const [uploading, setUploading] = useState<'' | 'avatar' | 'banner'>('');

  // Pictures go to the public profile-media bucket, in a folder only this user can write to.
  // shortcut: replaced pictures stay in storage; delete the old file on save if storage use grows.
  async function upload(kind: 'avatar' | 'banner', file: File | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return setMsg({ text: 'Pictures must be PNG, JPG, WebP or GIF.' });
    if (file.size > 2 * 1024 * 1024) return setMsg({ text: 'Pictures must be 2 MB or smaller.' });
    setUploading(kind);
    const path = `${userId}/${kind}-${Date.now()}.${file.type.split('/')[1]}`;
    const bucket = supabase!.storage.from('profile-media');
    const { error } = await bucket.upload(path, file, { contentType: file.type, cacheControl: '31536000' });
    setUploading('');
    if (error) return setMsg({ text: `Upload failed: ${error.message}` });
    const url = bucket.getPublicUrl(path).data.publicUrl;
    if (kind === 'avatar') setAvatar(url);
    else setBanner(url);
    setMsg({ text: 'Picture uploaded. Save to show it on your profile.', ok: true });
  }
  const [isPublic, setIsPublic] = useState(profile?.is_public ?? true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>({ text: '' });
  const creating = !profile;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!HANDLE.test(handle)) return setMsg({ text: 'Handles are 3 to 20 letters, numbers or underscores.' });
    if (avatar && !/^https:\/\/\S{1,490}$/.test(avatar)) return setMsg({ text: 'Profile picture must be an https:// image link.' });
    setBusy(true);
    const fields = { handle, bio: bio.trim() || null, avatar_url: avatar.trim() || null, banner_url: banner || null, is_public: isPublic };
    const { error } = creating
      ? await supabase!.from('profiles').insert({ user_id: userId, ...fields })
      : await supabase!.from('profiles').update(fields).eq('user_id', userId);
    setBusy(false);
    if (error) {
      return setMsg({ text: error.code === '23505' ? `“${handle}” is taken. Try another handle.` : error.message });
    }
    setMsg({ text: creating ? 'Profile created.' : 'Profile saved.', ok: true });
    onSaved();
  }

  return (
    <>
      <Head
        title={creating ? 'Pick your handle' : 'Your profile'}
        sub={creating ? 'This is how you appear on the leaderboard and to other traders.' : undefined}
      />
      {!creating && (
        <p style={{ marginTop: 8 }}>
          <Link className="link" href={`/u/?h=${encodeURIComponent(profile.handle)}`}>View your public profile</Link>
        </p>
      )}
      <form className="form" onSubmit={save}>
        <label>Handle <span className="hint">3–20 letters, numbers or underscores</span>
          <input type="text" required maxLength={20} value={handle} onChange={(e) => setHandle(e.target.value)} autoComplete="username" />
        </label>
        <label>Bio <span className="hint">Optional, up to 280 characters</span>
          <textarea maxLength={280} value={bio} onChange={(e) => setBio(e.target.value)} />
        </label>
        <div className="pics">
          <div className="pics-banner" style={banner ? { backgroundImage: `url("${banner}")` } : undefined}>
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="pics-avatar" src={avatar} alt="Your profile picture" referrerPolicy="no-referrer" />
            ) : (
              <span className="pics-avatar" aria-hidden>{(handle || '?')[0]!.toUpperCase()}</span>
            )}
          </div>
          <div className="pics-actions">
            <label className="btn btn-glass btn-sm">
              {uploading === 'avatar' ? 'Uploading…' : avatar ? 'Change picture' : 'Upload picture'}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={Boolean(uploading)}
                onChange={(e) => { void upload('avatar', e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <label className="btn btn-glass btn-sm">
              {uploading === 'banner' ? 'Uploading…' : banner ? 'Change banner' : 'Upload banner'}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={Boolean(uploading)}
                onChange={(e) => { void upload('banner', e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {(avatar || banner) && (
              <button type="button" className="link" onClick={() => { setAvatar(''); setBanner(''); }}>Remove pictures</button>
            )}
          </div>
          <p className="hint">PNG, JPG, WebP or GIF, up to 2 MB. A wide banner looks best (about 3 to 1).</p>
        </div>
        <label className="check">
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          Show my profile, trades and rank to everyone
        </label>
        <div><button className="btn btn-primary" disabled={busy}>{creating ? 'Create profile' : 'Save profile'}</button></div>
        <p className={`form-msg ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</p>
      </form>
      <p style={{ marginTop: 32 }}>
        <button className="link" onClick={() => supabase!.auth.signOut()}>Sign out</button>
      </p>
    </>
  );
}
