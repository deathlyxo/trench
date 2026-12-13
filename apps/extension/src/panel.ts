// Side panel: detects the token on the active tab, shows market + coach tips, and places paper orders.
// Everything from the network (token names included) is rendered with textContent, never innerHTML.
import { parsePageUrl } from '@trench/shared';
import {
  BASE_FEE_LAMPORTS,
  MAX_POOL_SHARE,
  PLATFORM_FEE_BPS,
  SPEEDS,
  exitValueLamports,
  swapOut,
  type Pool,
  type Speed,
} from '../../../supabase/functions/_shared/fill.ts';
import type { Market } from '../../../supabase/functions/_shared/market.ts';
import {
  configured,
  fetchMarket,
  loadAccount,
  loadPosition,
  loadToken,
  openPracticeAccount,
  placeOrder,
  resolveMint,
  supabase,
  type Account,
  type Position,
  type TokenRow,
} from './api.ts';
import { preTradeTips, resultMessage, type TradeRow } from './coach.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PLATFORM_FEE = Number(PLATFORM_FEE_BPS) / 10_000;

const state = {
  mint: null as string | null,
  market: null as Market | null,
  marketAt: 0,
  token: null as TokenRow | null,
  account: null as Account | null,
  position: null as Position | null,
  signedIn: false,
  side: 'buy' as 'buy' | 'sell',
  sellPct: 100,
  sending: false,
  detectSeq: 0,
  windowId: -1,
  email: '',
};

// ── formatting ──────────────────────────────────────────────────────────────
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const fmtSol = (sol: number) => `◎ ${sol.toLocaleString('en', { maximumFractionDigits: sol < 1 ? 4 : 3 })}`;
const fmtUsd = (n: number | null) => (n == null ? '–' : `$${compact.format(n)}`);
// memecoin prices like 0.00000412 need significant digits, not rounding
const fmtPrice = (n: number) => (n >= 1 ? `$${n.toLocaleString('en', { maximumFractionDigits: 2 })}` : `$${Number(n.toPrecision(4))}`);
const fmtQty = (n: number) => compact.format(n);
const fmtPct = (n: number | null) => (n == null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);
function fmtAge(s: number | null) {
  if (s == null) return '–';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86_400)}d`;
}
function signed(el: HTMLElement, text: string, value: number | null) {
  el.textContent = text;
  el.classList.toggle('up', (value ?? 0) > 0);
  el.classList.toggle('down', (value ?? 0) < 0);
}

// ── data ────────────────────────────────────────────────────────────────────
async function detect(url: string | undefined) {
  const seq = ++state.detectSeq;
  Object.assign(state, { mint: null, market: null, token: null, position: null });
  setResult('');
  const page = url ? parsePageUrl(url) : null;
  if (!page) return render('Open a token on GMGN, Pump.fun or DexScreener to paper trade it here.');
  if (page.chain !== 'solana') return render('BNB Chain support is coming. Solana tokens only for now.');
  render('Loading token…');
  try {
    const mint = page.kind === 'token' ? page.address : await resolveMint(page.address);
    if (seq !== state.detectSeq) return;
    if (!mint) return render('No tradable SOL pool found for this page.');
    state.mint = mint;
    await refreshMarket(true);
    await refreshUser();
  } catch (e) {
    console.error(e);
    if (seq === state.detectSeq) render("Couldn't load market data. It will retry in a few seconds.");
  }
}

async function refreshMarket(fresh: boolean) {
  if (!state.mint) return;
  const mint = state.mint;
  const market = await fetchMarket(mint, fresh);
  if (mint !== state.mint) return;
  state.market = market;
  state.marketAt = Date.now();
  render(market ? undefined : 'No tradable SOL pool for this token right now.');
}

async function refreshUser() {
  if (!supabase) return render();
  const { data } = await supabase.auth.getSession();
  state.signedIn = Boolean(data.session);
  const mint = state.mint;
  state.token = mint ? await loadToken(mint) : null;
  if (!state.signedIn) {
    Object.assign(state, { account: null, position: null });
    return render();
  }
  state.account = await loadAccount();
  state.position = state.account && mint ? await loadPosition(state.account.id, mint) : null;
  render();
}

// ── rendering ───────────────────────────────────────────────────────────────
function render(noTokenText?: string) {
  const { market, account, signedIn } = state;
  const showToken = Boolean(market && state.mint);
  $('no-token').hidden = showToken;
  if (noTokenText) $('no-token-text').textContent = noTokenText;
  $('token').hidden = !showToken;
  $('trade').hidden = !showToken;

  $('balance').textContent = account ? fmtSol(Number(account.cash) / 1e9) : '';
  const kind = $('acct-kind');
  kind.hidden = !account;
  kind.textContent = account?.kind === 'ranked' ? 'RANKED' : 'PRACTICE';
  kind.classList.toggle('ranked', account?.kind === 'ranked');

  $('auth').hidden = signedIn;
  if (!configured) {
    $('auth-email').hidden = true;
    $('auth-msg').textContent = 'Trading is not connected yet: this build has no Trench server configured. Prices still work.';
  }
  $('open-account').hidden = !(signedIn && !account);
  $('sign-out').hidden = !signedIn;

  if (showToken) {
    renderToken(market!);
    renderPosition(market!);
    renderPreview(market!);
  } else {
    $('position').hidden = true;
  }
}

function pool(market: Market): Pool {
  return { ...market.pool, decimals: state.token?.decimals ?? 6 };
}

function renderToken(m: Market) {
  $('t-symbol').textContent = m.symbol || '???';
  $('t-name').textContent = m.name;
  $('t-price').textContent = fmtPrice(m.priceUsd);
  $('t-mcap').textContent = fmtUsd(m.context.mcap_usd);
  $('t-liq').textContent = fmtUsd(m.context.liq_usd);
  $('t-age').textContent = fmtAge(m.context.age_s);
  signed($('t-m5'), fmtPct(m.context.chg_m5_pct), m.context.chg_m5_pct);
  signed($('t-h1'), fmtPct(m.context.chg_h1_pct), m.context.chg_h1_pct);
  $('t-source').textContent = `Real prices from DexScreener (${m.context.dex}) · updated ${new Date(state.marketAt).toLocaleTimeString()}`;

  const list = $('safety');
  list.replaceChildren();
  const s = state.token?.safety;
  const chip = (text: string, good: boolean) => {
    const li = document.createElement('li');
    li.className = good ? 'ok' : 'bad';
    li.textContent = `${good ? '✓' : '✗'} ${text}`;
    list.append(li);
  };
  if (!s || s.mint_authority === undefined) {
    const li = document.createElement('li');
    li.textContent = 'Safety checks run on the first trade of this token';
    list.append(li);
    return;
  }
  chip(s.mint_authority ? 'Mint authority ON' : 'Mint revoked', !s.mint_authority);
  chip(s.freeze_authority ? 'Freeze authority ON' : 'Freeze revoked', !s.freeze_authority);
  if (s.sell_blocked) chip('Creator can block sells', false);
}

function renderPosition(m: Market) {
  const p = state.position;
  const qty = BigInt(p?.qty_atoms ?? '0');
  $('position').hidden = !p || (qty === 0n && BigInt(p.realised_lamports) === 0n);
  if (!p) return;
  const pl = pool(m);
  const qtyUi = Number(qty) / 10 ** pl.decimals;
  const cost = Number(p.cost_lamports) / 1e9;
  const mark = qtyUi * (pl.solReserve / pl.tokenReserve);
  const exit = state.token?.safety?.sell_blocked ? 0 : Number(exitValueLamports(pl, qty)) / 1e9;
  const realised = Number(p.realised_lamports) / 1e9;
  $('p-qty').textContent = `${fmtQty(qtyUi)} ${m.symbol}`;
  $('p-cost').textContent = fmtSol(cost);
  $('p-mark').textContent = fmtSol(mark);
  $('p-exit').textContent = fmtSol(exit);
  signed($('p-pnl'), `${exit - cost >= 0 ? '+' : ''}${fmtSol(exit - cost)}`, exit - cost);
  signed($('p-real'), `${realised >= 0 ? '+' : ''}${fmtSol(realised)}`, realised);
}

function parseSol(raw: string): number | null {
  if (!/^\d*\.?\d+$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n > 0 && n <= 1_000_000 ? n : null;
}

function row(label: string, value: string) {
  const div = document.createElement('div');
  div.className = 'row';
  const k = document.createElement('span');
  k.className = 'k';
  k.textContent = label;
  const v = document.createElement('span');
  v.textContent = value;
  div.append(k, v);
  return div;
}

/** Same maths as the server (fill.ts), so the estimate matches the fill unless the price moves. */
function renderPreview(m: Market) {
  const pl = pool(m);
  const speed = $<HTMLSelectElement>('speed').value as Speed;
  const slip = Number($<HTMLSelectElement>('slippage').value);
  const network = Number(BASE_FEE_LAMPORTS + SPEEDS[speed].priorityLamports) / 1e9;
  const posAtoms = BigInt(state.position?.qty_atoms ?? '0');
  const posUi = Number(posAtoms) / 10 ** pl.decimals;
  const rows: HTMLElement[] = [];
  let valid = false;
  let impactBps = 0;
  let tradeSol = 0;

  $('buy-inputs').hidden = state.side !== 'buy';
  $('sell-inputs').hidden = state.side !== 'sell';
  $('tab-buy').setAttribute('aria-pressed', String(state.side === 'buy'));
  $('tab-sell').setAttribute('aria-pressed', String(state.side === 'sell'));

  if (state.side === 'buy') {
    const sol = parseSol($<HTMLInputElement>('buy-amount').value);
    if (sol) {
      const net = sol * (1 - PLATFORM_FEE);
      const out = swapOut(pl, 'buy', net, posUi);
      impactBps = Math.round((1 - out / net / (pl.tokenReserve / pl.solReserve)) * 10_000);
      tradeSol = sol;
      valid = out > 0;
      rows.push(
        row('You get ≈', `${fmtQty(out)} ${m.symbol}`),
        row(`Min at ${slip / 100}% slippage`, `${fmtQty(out * (1 - slip / 10_000))} ${m.symbol}`),
        row('Price impact', `${(impactBps / 100).toFixed(2)}%`),
        row('Platform fee (1%)', fmtSol(sol * PLATFORM_FEE)),
        row('Network + priority', fmtSol(network)),
        row('Total cost', fmtSol(sol + network)),
      );
      if (posUi + out > pl.tokenReserve * MAX_POOL_SHARE) {
        rows.push(row('⚠', 'Over the 10% pool cap: this order will be refused'));
        valid = false;
      }
    } else rows.push(row('Amount', 'Enter a SOL amount'));
  } else if (posAtoms > 0n && !state.token?.safety?.sell_blocked) {
    const qtyUi = (posUi * state.sellPct) / 100;
    const out = swapOut(pl, 'sell', qtyUi, posUi);
    impactBps = Math.round((1 - out / qtyUi / (pl.solReserve / pl.tokenReserve)) * 10_000);
    tradeSol = out;
    valid = out > 0;
    rows.push(
      row('Selling', `${fmtQty(qtyUi)} ${m.symbol}`),
      row('You get ≈', fmtSol(out * (1 - PLATFORM_FEE) - network)),
      row(`Min at ${slip / 100}% slippage`, fmtSol(out * (1 - slip / 10_000) * (1 - PLATFORM_FEE) - network)),
      row('Price impact', `${(impactBps / 100).toFixed(2)}%`),
      row('Fees (1% + network)', fmtSol(out * PLATFORM_FEE + network)),
    );
  } else {
    rows.push(row('Sell', state.token?.safety?.sell_blocked ? 'Sells are blocked for this token' : "You don't hold this token"));
  }
  $('preview').replaceChildren(...rows);

  const tips = $('tips');
  tips.replaceChildren();
  if (valid) {
    const balanceSol = state.account ? Number(state.account.cash) / 1e9 : null;
    for (const t of preTradeTips({ side: state.side, context: m.context, impactBps, tradeSol, balanceSol })) {
      const li = document.createElement('li');
      li.className = t.level;
      li.textContent = t.text;
      const lesson = document.createElement('span');
      lesson.className = 'lesson';
      lesson.textContent = `Lesson: ${t.lesson}`;
      li.append(lesson);
      tips.append(li);
    }
  }

  const submit = $<HTMLButtonElement>('submit');
  const kind = state.account?.kind === 'ranked' ? 'RANKED' : 'PRACTICE';
  submit.classList.toggle('sell', state.side === 'sell');
  submit.textContent = !state.signedIn
    ? 'Sign in below to trade'
    : !state.account
      ? 'Open your account below'
      : state.sending
        ? 'Sending…'
        : `${state.side === 'buy' ? 'Buy' : 'Sell'} · ${kind}`;
  submit.disabled = !(valid && state.signedIn && state.account && !state.sending);
}

function setResult(text: string, ok?: boolean) {
  const el = $('result');
  el.textContent = text;
  el.classList.toggle('ok', ok === true);
  el.classList.toggle('fail', ok === false);
}

const FRIENDLY: Record<string, string> = {
  rate_limited: 'Slow down: up to 5 orders per 10 seconds.',
  unauthorized: 'Your session expired. Sign in again.',
  market_unavailable: 'Market data is unavailable right now. Nothing was charged.',
  account_not_found: 'Account not found. Reopen the panel.',
};

// ── actions ─────────────────────────────────────────────────────────────────
async function submit() {
  const { market, account, mint } = state;
  if (!market || !account || !mint || state.sending) return;
  const posAtoms = BigInt(state.position?.qty_atoms ?? '0');
  const amount =
    state.side === 'buy'
      ? BigInt(Math.round(parseSol($<HTMLInputElement>('buy-amount').value)! * 1e9))
      : (posAtoms * BigInt(state.sellPct)) / 100n;
  if (amount <= 0n) return;

  state.sending = true;
  render();
  setResult('Order in flight (simulated network delay)…');
  try {
    const trade = await placeOrder({
      account_id: account.id,
      chain: 'solana',
      address: mint,
      side: state.side,
      amount: amount.toString(),
      speed: $<HTMLSelectElement>('speed').value as Speed,
      max_slippage_bps: Number($<HTMLSelectElement>('slippage').value),
      idempotency_key: `ext-${crypto.randomUUID()}`,
    });
    await refreshUser(); // new balance, position and token decimals
    const msg = resultMessage(trade as unknown as TradeRow, market.symbol, state.token?.decimals ?? 6);
    setResult(msg.text, msg.ok);
  } catch (e) {
    const code = (e as Error).message;
    setResult(FRIENDLY[code] ?? `Order failed: ${code}`, false);
  } finally {
    state.sending = false;
    render();
  }
}

function wire() {
  $('tab-buy').onclick = () => ((state.side = 'buy'), render());
  $('tab-sell').onclick = () => ((state.side = 'sell'), render());
  for (const b of document.querySelectorAll<HTMLButtonElement>('#buy-inputs [data-sol]')) {
    b.onclick = () => {
      $<HTMLInputElement>('buy-amount').value = b.dataset.sol!;
      render();
    };
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#sell-inputs [data-pct]')) {
    b.onclick = () => {
      state.sellPct = Number(b.dataset.pct);
      document.querySelectorAll('#sell-inputs [data-pct]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      render();
    };
  }
  $('buy-amount').oninput = () => render();
  $('slippage').onchange = () => render();
  $('speed').onchange = () => render();
  $('submit').onclick = submit;
  $('copy-ca').onclick = () => state.mint && navigator.clipboard.writeText(state.mint);

  $('open-account-btn').onclick = async () => {
    try {
      await openPracticeAccount();
      await refreshUser();
    } catch (e) {
      setAuthMsg(`Couldn't open the account: ${(e as Error).message}`);
    }
  };

  $<HTMLFormElement>('auth-email').onsubmit = async (ev) => {
    ev.preventDefault();
    state.email = $<HTMLInputElement>('email').value.trim();
    const { error } = await supabase!.auth.signInWithOtp({ email: state.email });
    if (error) return setAuthMsg(error.message);
    $('auth-email').hidden = true;
    $('auth-code').hidden = false;
    setAuthMsg(`Code sent to ${state.email}.`);
  };
  $<HTMLFormElement>('auth-code').onsubmit = async (ev) => {
    ev.preventDefault();
    const token = $<HTMLInputElement>('code').value.trim();
    const { error } = await supabase!.auth.verifyOtp({ email: state.email, token, type: 'email' });
    if (error) return setAuthMsg(error.message);
    setAuthMsg('');
    $('auth-code').hidden = true;
    $('auth-email').hidden = false;
  };
  $('auth-back').onclick = () => {
    $('auth-code').hidden = true;
    $('auth-email').hidden = false;
    setAuthMsg('');
  };
  $('sign-out').onclick = () => supabase?.auth.signOut();
  supabase?.auth.onAuthStateChange(() => void refreshUser().catch(console.error));
}

function setAuthMsg(text: string) {
  $('auth-msg').textContent = text;
}

async function init() {
  wire();
  render();
  state.windowId = (await chrome.windows.getCurrent()).id ?? -1;
  chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
    if (windowId === state.windowId) void detect((await chrome.tabs.get(tabId)).url);
  });
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if (info.url && tab.active && tab.windowId === state.windowId) void detect(info.url);
  });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await detect(tab?.url);
  await refreshUser().catch(console.error);
  // live prices while the panel is visible; DexScreener's free limit is per user IP, so 5 s is safe
  setInterval(() => {
    if (!document.hidden && state.mint && !state.sending) refreshMarket(true).catch(console.error);
  }, 5000);
}

void init();
