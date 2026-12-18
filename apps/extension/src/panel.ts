// Side panel: detects the token on the active tab (Axiom, GMGN, Padre, DexScreener), shows live market data and
// coach tips, and paper trades it against the local wallet. Everything from the network (token names included) is
// rendered with textContent, never innerHTML.
import { parsePageUrl, type Chain, type PageToken } from '@trench/shared';
import type { Speed } from '../../../supabase/functions/_shared/fill.ts';
import { CHAINS, networkFee } from './chains.ts';
import { preTradeTips } from './coach.ts';
import * as f from './format.ts';
import { BREAKEVEN, avgPrices, exitValue, filledMcap, initialsPct, orderHit, posKey, triggerMcap, triggerProblem, quote, rounds, summary, type Round, type InstantPreset, type LivePool, type Order, type Position, type Trade, type WalletState } from './ledger.ts';
import { applyTick, fetchMarket, fetchMarkets, nativeUsd, resolvePage, withLive, type Market } from './market.ts';
import { LiveStreams, streamKind } from './stream.ts';
import { LIVE_TICK, type LiveTick } from './lines-protocol.ts';
import * as api from './api.ts';
import { missingLive, tokenSafety, type Stat } from './safety.ts';
import * as wallet from './wallet.ts';
import * as images from './images.ts';
import { viaGateway } from './images.ts';

type Mode = 'market' | 'limit' | 'tp' | 'sl';
type Tab = 'positions' | 'activity' | 'orders';

const state = {
  w: null as WalletState | null,
  page: null as PageToken | null,
  /** Chain of the token page, known before its price loads ('evm' pages once resolved). */
  pageChain: null as Chain | null,
  market: null as Market | null,
  marketAt: 0,
  side: 'buy' as 'buy' | 'sell',
  mode: 'market' as Mode,
  sellPct: 100,
  tab: 'positions' as Tab,
  sending: false,
  detectSeq: 0,
  windowId: -1,
  native: {} as Partial<Record<Chain, number>>,
  /** Instant Trade: editing presets */
  editPresets: false,
};

const SITE_NAMES: Record<string, string> = { axiom: 'Axiom', gmgn: 'GMGN', padre: 'Padre', dexscreener: 'DexScreener' };
const SPEED_NAMES: Record<Speed, string> = { normal: 'Normal', fast: 'Fast', turbo: 'Turbo' };
const STATUS_TEXT: Record<string, string> = {
  failed_slippage: 'Price moved past your slippage while the order was in flight. Network fee charged, like on chain.',
  failed_pool_cap: "Too big for this pool: a position can't exceed 10% of the pool's tokens. Nothing charged.",
  failed_no_liquidity: "Couldn't get a price for this pool. Nothing charged.",
};

// ── tiny DOM helpers (text only) ────────────────────────────────────────────
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', children: Node[] = []): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  e.append(...children);
  return e;
}
function signed(node: HTMLElement, text: string, value: number | null | undefined) {
  node.textContent = text;
  node.classList.toggle('up', (value ?? 0) > 0);
  node.classList.toggle('down', (value ?? 0) < 0);
}
// ── money: one unit for the whole panel (settings.unit), switched by clicking any value marked .money ──
const usdMode = () => state.w?.settings.unit !== 'native';
/** A native amount in the panel's unit. nUsd converts to USD; chain names the coin. */
function money(native: number, chain: Chain, nUsd: number, signedOut = false): string {
  if (usdMode()) return signedOut ? f.usdSigned(native * nUsd) : f.usd(native * nUsd, 2);
  return `${signedOut && native > 0 ? '+' : ''}${f.amount(native)} ${CHAINS[chain].native}`;
}
/** Marks an element as a money value: clickable to switch SOL/ETH ↔ USD. */
function asMoney<T extends HTMLElement>(e: T): T {
  e.classList.add('money');
  e.title = usdMode() ? 'Click to show in SOL / BNB / ETH' : 'Click to show in USD';
  return e;
}

/** Picture URLs that failed to load this session: never retried, so a broken picture can't flicker. */
const badImages = new Set<string>();
/** Each coin's loaded list picture, moved into the rebuilt row on every render instead of reloading. */
const rowImages = new Map<string, HTMLImageElement>();
/** Bumped per list render: a pooled picture serves one row per render (a coin can have several Activity rows). */
let renderGen = 0;

type AvatarToken = { chain: Chain; address: string; symbol: string; image: string };

/**
 * Draws a coin's picture without flicker: renders run on every live tick, so the header keeps its <img> and list
 * rows reuse the coin's already-loaded <img>. Tries the known-good URL, then the data's URL (via a fast IPFS
 * gateway, then as is), then a lookup (images.ts), then initials. Failed URLs are never tried again.
 */
function avatar(target: HTMLElement, t: AvatarToken, pooled = false) {
  const key = `${t.chain}:${t.address}`;
  const cur = target.firstElementChild as HTMLImageElement | null;
  // already showing a working picture of this coin: keep it, even if the data now names another URL
  if (target.dataset.key === key && cur && !badImages.has(cur.src)) return;
  target.dataset.key = key;

  if (pooled) {
    const old = rowImages.get(key);
    if (old && old.dataset.gen !== String(renderGen) && !badImages.has(old.src)) {
      old.dataset.gen = String(renderGen);
      return target.replaceChildren(old);
    }
  }

  const url = [images.known.get(key), t.image && viaGateway(t.image), t.image]
    .flatMap((u) => (u ? [images.thumb(u), u] : []))
    .find((u) => !badImages.has(u));
  if (!url) {
    if (!target.firstChild || target.firstElementChild) target.replaceChildren(document.createTextNode(t.symbol.slice(0, 2).toUpperCase() || '?'));
    images.tokenImage(t.chain, t.address).then((u) => {
      if (u && !badImages.has(u) && target.dataset.key === key && target.isConnected && !target.firstElementChild) avatar(target, { ...t, image: u }, pooled);
    });
    return;
  }

  const img = el('img');
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => images.remember(key, url);
  img.onerror = () => {
    badImages.add(url).add(img.src);
    if (rowImages.get(key) === img) rowImages.delete(key);
    if (target.dataset.key === key && target.firstElementChild === img) {
      target.replaceChildren();
      avatar(target, t, pooled); // next URL, a lookup, or initials
    }
  };
  img.src = url;
  if (pooled) {
    img.dataset.gen = String(renderGen);
    if (!rowImages.has(key)) rowImages.set(key, img);
  }
  target.replaceChildren(img);
}
const chainChip = (chain: Chain) => el('span', `chip c-${chain}`, CHAINS[chain].short);
const parseNum = (raw: string) => {
  const n = Number(raw.replace(/[,\s$]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};
let toastTimer = 0;
function toast(text: string, kind: 'ok' | 'fail' | '' = '') {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast ${kind}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), 3500);
}

// ── detection ───────────────────────────────────────────────────────────────
async function detect(url: string | undefined) {
  const seq = ++state.detectSeq;
  const page = url ? parsePageUrl(url) : null;
  const same = page && state.market && state.page && page.address === state.page.address && page.chain === state.page.chain;
  if (same) return;
  state.page = page;
  state.pageChain = page && page.chain !== 'evm' ? page.chain : null;
  state.market = null;
  $('result').hidden = true;
  if (!page) return showEmpty('Open a token on Axiom, GMGN or Padre to paper trade it here.');
  showEmpty('Finding this token…');
  try {
    const target = await resolvePage(page);
    // start Token info's lookups now, while the price loads: the card picks the same requests up when it draws
    if (target) void tokenSafety(target.chain, target.address);
    if (seq !== state.detectSeq) return;
    if (!target) return showEmpty('No tradable pool found for this page on SOL, BSC or RH.');
    state.pageChain = target.chain;
    let market = await fetchMarket(target.chain, target.address, true);
    // brand-new coins reach DexScreener ~35-45 s after creation: keep trying while this page stays open
    while (!market) {
      if (seq !== state.detectSeq) return;
      showEmpty('No tradable pool for this token yet. Retrying every few seconds…');
      await new Promise((r) => setTimeout(r, 3000));
      if (seq !== state.detectSeq) return;
      market = await fetchMarket(target.chain, target.address, true).catch(() => null);
    }
    if (seq !== state.detectSeq) return;
    setMarket(market, true);
  } catch (e) {
    console.error(e);
    if (seq === state.detectSeq) showEmpty("Couldn't load market data. Retrying…");
  }
}

function showEmpty(text: string) {
  $('empty-text').textContent = text;
  render();
}

/** A trade on the coin on screen moved its holders: refresh Token info shortly (one refresh in flight at a time). */
let safetyTimer: ReturnType<typeof setTimeout> | undefined;
function safetySoon() {
  if (safetyTimer) return;
  safetyTimer = setTimeout(() => {
    safetyTimer = undefined;
    if (state.market && !document.hidden) void renderSafety(state.market);
  }, 3000);
}

/** Token info card: holder and safety stats for the coin on screen. The fast public sources are drawn first (~1 s);
 * the live chain stats replace them when they arrive, and are asked for again if our server answered without its slow
 * parts (bundlers, snipers, fresh wallets) on a coin's first request. */
const liveRetries = new Map<string, number>();
async function renderSafety(m: Market) {
  const key = `${m.chain}:${m.address}`;
  const card = $('safety');
  card.hidden = false;
  if (card.dataset.key !== key) {
    card.dataset.key = key;
    delete card.dataset.full;
    $('safety-grid').replaceChildren(el('span', 'muted small', 'Loading…'));
    $('safety-note').textContent = '';
  }
  const { early, full } = tokenSafety(m.chain, m.address, [m.context.pair]);
  let done = false;
  // the quick card only fills an empty one: a refresh never steps back from live stats to RugCheck's
  void early.then((stats) => !done && card.dataset.full !== key && drawSafety(key, m.chain, stats));
  const stats = await full;
  done = true;
  drawSafety(key, m.chain, stats);
  if (card.dataset.key === key) card.dataset.full = key;
  const tries = liveRetries.get(key) ?? 0;
  // the server finishes them in the background, 10-30 s after a coin's first request: look again every 4 s, 8 times at most
  if (missingLive(m.chain, stats) && tries < 8) {
    liveRetries.set(key, tries + 1);
    setTimeout(() => state.market && `${state.market.chain}:${state.market.address}` === key && void renderSafety(state.market), 4000);
  }
}

function drawSafety(key: string, chain: Chain, fetched: Stat[]) {
  if ($('safety').dataset.key !== key || !state.market) return; // switched or closed the coin meanwhile
  // a launchpad's own tax (flap.sh, read from its portal) is invisible to GoPlus / RugCheck: the chain's figure wins
  const tax = (state.market.pool.taxBps ?? 0) / 100;
  // RugCheck reports no pool both for a coin on its launch curve and for one whose new pool it hasn't indexed yet (seen:
  // a 3-minute-old coin already on PumpSwap shown as "Curve"): say "Curve" only when we priced it from a curve
  const onCurve = ['pumpfun', 'pumpfun-quote', 'meteora-dbc', 'launchlab', 'four-meme', 'flapsh', 'pons'].includes(state.market.context.dex);
  const stats = fetched.map((s) =>
    s.label === 'Tax' && tax
      ? { ...s, value: `${tax}%`, health: tax > 5 ? ('bad' as const) : ('good' as const), title: 'Taken by the launchpad on every buy and sell' }
      : s.label === 'LP burned' && s.value === 'Curve' && !onCurve
        ? { ...s, value: '–', title: 'RugCheck has not seen this pool yet' }
        : s,
  );
  $('safety-grid').replaceChildren(
    ...(stats.length
      ? stats.map((s) => {
          const d = el('div', s.health, '', [el('span', '', s.label), el('b', '', s.value)]);
          if (s.title) d.title = s.title;
          return d;
        })
      : [el('span', 'muted small', 'No holder data for this coin yet.')]),
  );
  const live = stats.some((s) => s.label === 'Holders' && s.title?.includes('live from the chain'));
  $('safety-note').textContent =
    chain === 'solana'
      ? live
        ? `Holders, Top 10, Dev${stats.some((s) => s.label === 'Bundlers') ? ', bundlers, snipers, fresh wallets' : ''}: live from the chain · Safety: RugCheck · Dex Paid: DexScreener`
        : 'Holders and safety: RugCheck · Dex Paid: DexScreener · live holder stats loading…'
      : 'Holders and safety: GoPlus · Dex Paid: DexScreener';
}

function setMarket(m: Market, isNew = false) {
  const prev = state.market;
  state.market = m;
  state.marketAt = Date.now();
  state.native[m.chain] = m.nativeUsd;
  if (isNew || prev?.chain !== m.chain) {
    void syncStreams(); // stream the token on screen too, held or not
    if (state.mode !== 'market') state.mode = 'market';
    $<HTMLInputElement>('amount').value = '';
    $<HTMLInputElement>('trigger-mcap').value = '';
    renderTradeControls();
    void renderSafety(m);
    void wallet.repairCoin(m).catch(console.error); // this coin's fills priced with the wrong supply
  }
  render();
}

async function refreshMarket() {
  const m = state.market;
  if (!m || state.sending) return;
  const next = await fetchMarket(m.chain, m.address, true).catch(() => null);
  if (next && state.market?.address === next.address) setMarket(next);
}

// ── rendering ───────────────────────────────────────────────────────────────
function render() {
  const w = state.w;
  if (!w) return;
  const m = state.market;
  $('empty').hidden = Boolean(m);
  $('token').hidden = !m;
  // Token info belongs to the coin on screen: hidden (and forgotten) while no coin is open
  if (!m) {
    $('safety').hidden = true;
    delete $('safety').dataset.key;
  }
  $('trade').hidden = !m;
  renderWalletPill();
  if (m) {
    renderToken(m);
    renderQuote(m);
    renderPosition(m);
    renderInstantStats(m);
    // Instant mode shows its own position strip; the full position card is for Advanced
    if (state.w!.settings.mode === 'instant') $('position').hidden = true;
  } else {
    $('position').hidden = true;
  }
  renderSummary();
  renderList();
}

function activeChain(): Chain {
  return state.market?.chain ?? state.pageChain ?? state.w!.settings.homeChain;
}

function renderWalletPill() {
  const c = activeChain();
  $('wallet-dot').style.background = `var(--t-chain-${c})`;
  $('wallet-bal').textContent = `${f.amount(state.w!.balances[c])} ${CHAINS[c].native}`;
}

function renderToken(m: Market) {
  avatar($('t-avatar'), m);
  $('t-symbol').textContent = m.symbol || '???';
  $('t-name').textContent = m.name;
  const chip = $('t-chain');
  chip.className = `chip c-${m.chain}`;
  chip.textContent = CHAINS[m.chain].short;
  $('t-site').textContent = SITE_NAMES[state.page?.site ?? ''] ?? '';
  $('t-copy').textContent = `${f.short(m.address)} ⧉`;
  $('t-price').textContent = m.drained ? 'Pool emptied (rugged?)' : `MC ${f.usd(m.context.mcap_usd, 2)}`;
  // LIVE = market cap streamed from the blockchain, or from the site's own chart in the last 10 s; else the API
  const live = m.live === 'chain' || (m.live === 'chart' && Date.now() - m.updatedAt < 10_000);
  $('t-live').hidden = !live;
  $('t-live').title = m.live === 'chain' ? 'Streaming from the blockchain' : "From the site's live chart";
  signed($('t-m5'), `5m ${f.pct(m.context.chg_m5_pct)}`, m.context.chg_m5_pct);
  $('t-vol').textContent = f.usd(m.context.vol_h1_usd);
  $('t-liq').textContent = f.usd(m.context.liq_usd);
  signed($('t-h1'), f.pct(m.context.chg_h1_pct), m.context.chg_h1_pct);
  $('t-age').textContent = f.age(m.context.age_s);
  const note = $('t-note');
  const tax = m.pool.taxBps ?? 0;
  note.hidden = !m.estimated && !tax;
  note.textContent = [
    m.estimated ? (m.source === 'geckoterminal' ? 'Pool depth estimated from GeckoTerminal: fills are approximate.' : 'Bonding-curve token: pool depth derived from the curve.') : '',
    tax ? `This coin takes a ${tax / 100}% tax on every buy and sell: your fills pay it, as on chain.` : '',
  ].filter(Boolean).join(' ');
}

/** Rebuilds the parts of the trade box that change with side / mode / chain (not on every price tick). */
function renderTradeControls() {
  const m = state.market;
  const w = state.w;
  if (!m || !w) return;
  const instant = w.settings.mode === 'instant';
  $('mode-instant').setAttribute('aria-pressed', String(instant));
  $('mode-advanced').setAttribute('aria-pressed', String(!instant));
  $('instant').hidden = !instant;
  $('advanced').hidden = instant;
  renderInstantControls(m);
  const buy = state.side === 'buy';
  $('side-buy').setAttribute('aria-pressed', String(buy));
  $('side-sell').setAttribute('aria-pressed', String(!buy));

  const modes: [Mode, string][] = buy ? [['market', 'Market'], ['limit', 'Limit']] : [['market', 'Market'], ['tp', 'Take profit'], ['sl', 'Stop loss']];
  if (!modes.some(([k]) => k === state.mode)) state.mode = 'market';
  $('modes').replaceChildren(
    ...modes.map(([k, label]) => {
      const b = el('button', '', label);
      b.setAttribute('aria-pressed', String(state.mode === k));
      // each mode starts from its own default target: a take profit's 2x left in place made a stop loss fire at once
      b.onclick = () => (($<HTMLInputElement>('trigger-mcap').value = ''), (state.mode = k), renderTradeControls(), render());
      return b;
    }),
  );

  const trigger = state.mode !== 'market';
  $('trigger').hidden = !trigger;
  if (trigger) {
    $('trigger-label').textContent = state.mode === 'limit' ? 'Buy when market cap drops to' : state.mode === 'tp' ? 'Sell when market cap reaches' : 'Sell when market cap falls to';
    const steps = state.mode === 'limit' ? [-10, -25, -50] : state.mode === 'tp' ? [50, 100, 200, 400] : [-20, -35, -50];
    $('trigger-chips').replaceChildren(
      ...steps.map((p) => {
        const b = el('button', '', `${p > 0 ? '+' : ''}${p}%`);
        b.onclick = () => {
          const mc = state.market?.context.mcap_usd ?? 0;
          $<HTMLInputElement>('trigger-mcap').value = String(Math.round(mc * (1 + p / 100)));
          render();
        };
        return b;
      }),
    );
    if (!$<HTMLInputElement>('trigger-mcap').value) {
      const mc = m.context.mcap_usd ?? 0;
      $<HTMLInputElement>('trigger-mcap').value = String(Math.round(mc * (state.mode === 'tp' ? 2 : state.mode === 'sl' ? 0.65 : 0.75)));
    }
  }

  const amount = $<HTMLInputElement>('amount');
  amount.parentElement!.hidden = !buy;
  $('amount-unit').textContent = CHAINS[m.chain].native;
  const presets = buy ? w.settings.presets[m.chain] : w.settings.sellPresets;
  $('presets').replaceChildren(
    ...presets.map((v) => {
      const b = el('button', '', buy ? f.amount(v) : `${v}%`);
      b.setAttribute('aria-pressed', String(!buy && state.sellPct === v));
      b.onclick = () => {
        if (buy) amount.value = String(v);
        else state.sellPct = v;
        renderTradeControls();
        render();
      };
      return b;
    }),
  );
}

function renderQuote(m: Market) {
  const w = state.w!;
  const c = CHAINS[m.chain];
  const buy = state.side === 'buy';
  const pos = w.positions[posKey(m.chain, m.address)];
  const held = pos?.qty ?? 0;
  const pool = { ...m.pool, decimals: 0 };
  const rows: [string, string][] = [];
  let valid = false;
  let tradeNative = 0;
  let impactBps = 0;

  if (buy) {
    const amt = parseNum($<HTMLInputElement>('amount').value);
    if (amt) {
      const q = quote(pool, m.chain, 'buy', amt, held, w.settings.speed);
      valid = q.status === 'filled';
      tradeNative = amt;
      impactBps = q.impactBps;
      rows.push(
        // the market cap you effectively buy in at: spot MC lifted by your own price impact
        ['Entry MC ≈', valid ? f.usd((m.context.mcap_usd ?? 0) / Math.max(0.01, 1 - q.impactBps / 10_000), 2) : q.status === 'failed_pool_cap' ? 'Over the 10% pool cap' : '–'],
        ['Price impact', `${(q.impactBps / 100).toFixed(2)}%`],
        ['Fees', `${f.amount(q.platformFee + q.networkFee)} ${c.native}`],
      );
      if (amt + networkFee(m.chain, w.settings.speed) > w.balances[m.chain]) {
        rows.push(['⚠', `Balance is ${f.amount(w.balances[m.chain])} ${c.native}`]);
        valid = false;
      }
    }
  } else if (held > 0) {
    const sell = (held * state.sellPct) / 100;
    const q = quote(pool, m.chain, 'sell', sell, held, w.settings.speed);
    valid = q.status === 'filled';
    tradeNative = q.cashDelta;
    impactBps = q.impactBps;
    rows.push(
      ['Selling', `${state.sellPct}% at MC ${f.usd(m.context.mcap_usd, 2)}`],
      ['You get ≈', `${f.amount(q.cashDelta)} ${c.native} · ${f.usd(q.cashDelta * m.nativeUsd, 2)}`],
      ['Price impact', `${(q.impactBps / 100).toFixed(2)}%`],
    );
  } else {
    rows.push(['', "You don't hold this token"]);
  }

  $('quote').replaceChildren(...rows.map(([k, v]) => el('div', '', '', [el('span', '', k), el('b', '', v)])));

  const tips = $('tips');
  tips.replaceChildren();
  if (valid && state.mode === 'market') {
    const balance = w.balances[m.chain];
    for (const t of preTradeTips({ side: state.side, context: m.context, impactBps, tradeSol: tradeNative, balanceSol: balance })) {
      tips.append(el('li', t.level, t.text, [el('span', 'lesson', `Lesson: ${t.lesson}`)]));
    }
  }

  const submit = $<HTMLButtonElement>('submit');
  submit.className = `cta ${buy ? 'buy' : 'sell'}`;
  const triggerNote = state.mode === 'market' ? null
    : triggerProblem(state.mode, f.parseMcap($<HTMLInputElement>('trigger-mcap').value) ?? 0, m.context.mcap_usd ?? 0);
  if (triggerNote && $<HTMLInputElement>('trigger-mcap').value) $('quote').append(el('div', '', '', [el('span', '', '⚠'), el('b', '', triggerNote)]));
  const triggerOk = !triggerNote;
  submit.disabled = state.sending || !valid || !triggerOk;
  submit.textContent = state.sending
    ? 'Sending…'
    : state.mode === 'market'
      ? `${buy ? 'Buy' : 'Sell'} ${m.symbol}`
      : `Place ${state.mode === 'limit' ? 'limit buy' : state.mode === 'tp' ? 'take profit' : 'stop loss'}`;

  $('meta-slip').textContent = `Slippage ${w.settings.slippageBps / 100}%`;
  $('meta-speed').textContent = SPEED_NAMES[w.settings.speed];
  $('meta-bal').textContent = buy ? `${f.amount(w.balances[m.chain])} ${c.native}` : `Holding ${f.usd(exitValue(pool, m.chain, held, w.settings.speed) * m.nativeUsd, 2)}`;
}

// ── Instant Trade ───────────────────────────────────────────────────────────
const SLIPS = [500, 1000, 1500, 2500, 5000];

/** Saves a change to the Instant presets (a copy, so the stored object is replaced, not mutated). */
function saveInstant(edit: (i: WalletState['settings']['instant']) => void) {
  const inst = structuredClone(state.w!.settings.instant);
  edit(inst);
  void wallet.updateSettings({ instant: inst });
}

function presetTabs(target: HTMLElement, active: number, onPick: (i: number) => void) {
  target.replaceChildren(
    ...[0, 1, 2].map((i) => {
      const b = el('button', '', `P${i + 1}`);
      b.setAttribute('aria-pressed', String(i === active));
      b.onclick = () => onPick(i);
      return b;
    }),
  );
}

function presetMeta(target: HTMLElement, p: InstantPreset, chain: Chain, onChange: (patch: Partial<InstantPreset>) => void) {
  if (!state.editPresets) {
    const fee = networkFee(chain, p.speed);
    target.replaceChildren(
      el('span', '', `Slip ${p.slippageBps / 100}%`),
      el('span', '', SPEED_NAMES[p.speed]),
      el('span', '', `Fee ${f.amount(fee)} ${CHAINS[chain].native}`),
    );
    return;
  }
  const slip = el('select');
  slip.append(...SLIPS.map((v) => Object.assign(el('option', '', `${v / 100}%`), { value: String(v), selected: v === p.slippageBps })));
  slip.onchange = () => onChange({ slippageBps: Number(slip.value) });
  const speed = el('select');
  speed.append(...(['normal', 'fast', 'turbo'] as Speed[]).map((v) => Object.assign(el('option', '', SPEED_NAMES[v]), { value: v, selected: v === p.speed })));
  speed.onchange = () => onChange({ speed: speed.value as Speed });
  target.replaceChildren(el('span', '', 'Slip'), slip, el('span', '', 'Speed'), speed);
}

function presetButtons(target: HTMLElement, p: InstantPreset, side: 'buy' | 'sell', disabled: boolean, onEdit: (i: number, v: number) => void) {
  target.replaceChildren(
    ...p.values.map((v, i) => {
      if (state.editPresets) {
        const input = el('input');
        input.inputMode = 'decimal';
        input.value = String(v);
        input.setAttribute('aria-label', `${side} preset ${i + 1}`);
        input.onchange = () => {
          const n = parseNum(input.value);
          if (n && (side === 'buy' || n <= 100)) onEdit(i, n);
          else input.value = String(v);
        };
        return input;
      }
      const b = el('button', '', side === 'buy' ? f.amount(v) : `${v}%`);
      b.disabled = disabled;
      b.onclick = () => void instantTrade(side, v, p, b);
      return b;
    }),
  );
}

/** Rebuilds the Instant buttons (on preset / chain / position / edit changes, not on price ticks). */
function renderInstantControls(m: Market) {
  const w = state.w!;
  // don't yank an input out from under the user while they edit presets
  if (state.editPresets && document.activeElement?.closest('#instant input, #instant select')) return;
  const inst = w.settings.instant;
  const buyIdx = Math.min(2, inst.activeBuy);
  const sellIdx = Math.min(2, inst.activeSell);
  const bp = inst.buy[m.chain][buyIdx];
  const sp = inst.sell[sellIdx];
  const held = w.positions[posKey(m.chain, m.address)]?.qty ?? 0;

  $('it-edit').setAttribute('aria-pressed', String(state.editPresets));
  $('it-edit').textContent = state.editPresets ? '✓' : '✎';
  presetTabs($('it-buy-tabs'), buyIdx, (i) => saveInstant((x) => (x.activeBuy = i)));
  presetTabs($('it-sell-tabs'), sellIdx, (i) => saveInstant((x) => (x.activeSell = i)));
  presetButtons($('it-buy'), bp, 'buy', false, (i, v) => saveInstant((x) => (x.buy[m.chain][buyIdx].values[i] = v)));
  presetButtons($('it-sell'), sp, 'sell', !(held > 0), (i, v) => saveInstant((x) => (x.sell[sellIdx].values[i] = v)));
  presetMeta($('it-buy-meta'), bp, m.chain, (patch) => saveInstant((x) => Object.assign(x.buy[m.chain][buyIdx], patch)));
  presetMeta($('it-sell-meta'), sp, m.chain, (patch) => saveInstant((x) => Object.assign(x.sell[sellIdx], patch)));
}

function renderInstantStats(m: Market) {
  const w = state.w!;
  const c = CHAINS[m.chain];
  const p = w.positions[posKey(m.chain, m.address)];
  $('it-buy-bal').textContent = `${f.amount(w.balances[m.chain])} ${c.native}`;
  const worth = p && p.qty > 0 ? exitValue({ ...m.pool, decimals: 0 }, m.chain, p.qty, w.settings.speed) : 0;
  asMoney($('it-sell-bal')).textContent = `Holding ${money(worth, m.chain, m.nativeUsd)}`;
  const initials = $<HTMLButtonElement>('it-initials');
  if (!p) {
    for (const id of ['it-s-bal', 'it-s-bought', 'it-s-sold', 'it-s-pnl']) signed($(id), '–', 0);
    Object.assign(initials, { disabled: true, title: 'Buy first' });
    return;
  }
  const exit = exitValue({ ...m.pool, decimals: 0 }, m.chain, p.qty, w.settings.speed);
  const takeBack = initialsPct(p, exit);
  initials.disabled = takeBack == null;
  initials.dataset.pct = String(takeBack ?? '');
  initials.title = takeBack != null
    ? `Sells ${takeBack}% to take back the ${money(p.bought - p.sold, m.chain, m.nativeUsd)} still in, so the rest rides for free`
    : p.qty > 0 && p.bought - p.sold > 0 ? 'Not worth more than you put in yet' : 'Nothing left to take back';
  const pnl = p.realised + (p.qty > 0 ? exit - p.cost : 0);
  const pct = p.bought ? (pnl / p.bought) * 100 : 0;
  // what the holding is worth now (after selling it all, fees and impact included), not a token count
  const cash = (n: number) => money(n, m.chain, m.nativeUsd);
  $('it-s-bal').textContent = cash(p.qty > 0 ? exit : 0);
  $('it-s-bought').textContent = cash(p.bought);
  $('it-s-sold').textContent = cash(p.sold);
  signed($('it-s-pnl'), `${money(pnl, m.chain, m.nativeUsd, true)} (${f.pct(pct, 0)})`, pnl);
  for (const id of ['it-s-bal', 'it-s-bought', 'it-s-sold', 'it-s-pnl']) asMoney($(id));
}

/** One click, one market order, with the clicked preset's slippage and speed. */
async function instantTrade(side: 'buy' | 'sell', value: number, preset: InstantPreset, btn: HTMLButtonElement) {
  const m = state.market;
  if (!m || btn.classList.contains('busy')) return;
  btn.classList.add('busy');
  try {
    const t = await wallet.placeOrder({
      market: m, side, via: 'quick', speed: preset.speed, slippageBps: preset.slippageBps,
      amount: side === 'buy' ? value : undefined, pct: side === 'sell' ? value : undefined,
    });
    const c = CHAINS[m.chain];
    if (t.status !== 'filled') toast(STATUS_TEXT[t.status] ?? t.status, 'fail');
    else if (side === 'buy') toast(`Bought ${t.symbol} at MC ${f.usd(filledMcap(t), 2)} for ${f.amount(-t.cashDelta)} ${c.native} · ${t.latencyMs} ms`, 'ok');
    else toast(`Sold ${value}% at MC ${f.usd(filledMcap(t), 2)} for ${f.amount(t.cashDelta)} ${c.native} · P&L ${f.amount(t.pnl ?? 0)} ${c.native}`, (t.pnl ?? 0) >= 0 ? 'ok' : '');
  } catch (e) {
    toast((e as Error).message, 'fail');
  } finally {
    btn.classList.remove('busy');
  }
}

function renderPosition(m: Market) {
  const p = state.w!.positions[posKey(m.chain, m.address)];
  const box = $('position');
  box.hidden = !p || (p.qty <= 0 && p.sells === 0);
  if (!p || box.hidden) return;
  const c = CHAINS[m.chain];
  const exit = exitValue({ ...m.pool, decimals: 0 }, m.chain, p.qty, state.w!.settings.speed);
  const pnl = p.qty > 0 ? exit - p.cost : 0;
  const supply = m.priceUsd > 0 && m.context.mcap_usd ? m.context.mcap_usd / m.priceUsd : 0;
  const entryMc = p.qty > 0 && supply ? ((p.cost * m.nativeUsd) / p.qty) * supply : null;
  asMoney($('p-value')).textContent = p.qty > 0 ? money(exit, m.chain, m.nativeUsd) : '–';
  $('p-mcap').textContent = f.usd(m.context.mcap_usd, 2);
  signed(asMoney($('p-pnl')), p.qty > 0 ? `${money(pnl, m.chain, m.nativeUsd, true)} (${f.pct(p.cost ? (pnl / p.cost) * 100 : 0)})` : '–', pnl);
  signed(asMoney($('p-real')), money(p.realised, m.chain, m.nativeUsd, true), p.realised);
  const avg = avgPrices(state.w!, m.chain, m.address);
  $('p-entry').textContent = avg.buyMcap ? f.usd(avg.buyMcap, 2) : entryMc ? f.usd(entryMc, 2) : '–';
  asMoney($('p-cost')).textContent = money(p.cost, m.chain, m.nativeUsd);
}

const livePool: LivePool = (p) => {
  const m = liveMarketFor(p.chain, p.address);
  return m ? { pool: m.pool, nativeUsd: m.nativeUsd } : undefined;
};

/** Win rate opens your closed positions on the HQ site: your profile's trade history on this chain (Portfolio if you
 * haven't picked a handle, or aren't connected). */
function winRateCell(d: HTMLElement) {
  if (!api.configured) return d;
  d.classList.add('link');
  d.title += ' · click to see your closed positions on the site';
  d.onclick = async () => {
    const c = activeChain();
    const chainQ = c === 'solana' ? '' : `c=${c}`;
    const handle = (await api.session()) ? await api.myHandle().catch(() => null) : null;
    const url = handle
      ? `${api.SITE_URL}/u/?h=${encodeURIComponent(handle)}${chainQ ? '&' + chainQ : ''}`
      : `${api.SITE_URL}/portfolio/${chainQ ? '?' + chainQ : ''}`;
    void chrome.tabs.create({ url });
  };
  return d;
}

function renderSummary() {
  const cell = (label: string, value: string, v: number | null, cls = '', title = '') => {
    const b = el('b', '', value);
    if (v != null) signed(b, value, v);
    if (label !== 'Win rate') asMoney(b);
    const d = el('div', cls, '', [el('span', '', label), b]);
    if (title) d.title = title;
    return d;
  };
  // the chain you're on; every chain together is in the wallet sheet (click the balance, top right)
  const c = activeChain();
  const s = summary(state.w!, state.native, livePool, c);
  const n = state.native[c] ?? 0;
  const inCoin = !usdMode() && n > 0;
  const total = inCoin ? money(s.valueUsd / n, c, n) : f.usd(s.valueUsd, 2);
  const pnl = inCoin ? money(s.pnlUsd / n, c, n, true) : f.usdSigned(s.pnlUsd);
  $('summary').replaceChildren(
    cell(`${CHAINS[c].short} portfolio`, total, null, 'total'),
    cell('P&L', pnl, s.pnlUsd),
    winRateCell(cell(
      'Win rate',
      s.winRate == null ? '–' : `${Math.round(s.winRate * 100)}%`,
      null,
      '',
      `${s.wins} wins · ${s.losses} losses · ${s.breakeven} breakeven (within ±${BREAKEVEN * 100}%)`,
    )),
  );
  renderAllChains();
}

/** Every chain added up, in USD (they have different coins). Shown in the wallet sheet. */
function renderAllChains() {
  const s = summary(state.w!, state.native, livePool);
  const box = $('all-chains');
  const b = el('b', '', f.usd(s.valueUsd, 2));
  const p = el('b', '', '');
  signed(p, f.usdSigned(s.pnlUsd), s.pnlUsd);
  box.replaceChildren(
    el('div', '', '', [el('span', '', 'All chains'), b]),
    el('div', '', '', [el('span', '', 'P&L'), p]),
    el('div', '', '', [el('span', '', 'Win rate'), el('b', '', s.winRate == null ? '–' : `${Math.round(s.winRate * 100)}%`)]),
  );
}

function renderList() {
  renderGen++;
  const w = state.w!;
  document.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === state.tab)));
  // positions, activity and orders follow the chain the panel is on, like the portfolio summary
  const c = activeChain();
  const name = CHAINS[c].short;
  const list = $('list');
  let rows: HTMLElement[] = [];
  if (state.tab === 'positions') {
    rows = Object.values(w.positions).filter((p) => p.qty > 0 && p.chain === c).sort((a, b) => b.openedAt - a.openedAt).map(positionRow);
    if (!rows.length) rows = [el('div', 'none', `No open ${name} positions yet.`)];
  } else if (state.tab === 'activity') {
    rows = rounds(w.trades).filter((r) => r.chain === c).slice(0, 100).map(roundRow);
    if (!rows.length) rows = [el('div', 'none', `Your ${name} paper trades show up here.`)];
  } else {
    rows = w.orders.filter((o) => o.chain === c).slice(0, 100).map(orderRow);
    if (!rows.length) rows = [el('div', 'none', `No ${name} orders. Use Limit, Take profit or Stop loss.`)];
  }
  list.replaceChildren(...rows);
}

function tokenCell(t: AvatarToken, sub: string) {
  const av = el('span', 'avatar sm');
  avatar(av, t, true);
  return [av, el('div', 'mid', '', [el('div', '', '', [el('b', '', t.symbol), chainChip(t.chain)]), el('span', 'muted small ellipsis', sub)])];
}

function positionRow(p: Position) {
  // the token on screen uses the live market (chart ticks); others use their last mark (every 5 s)
  const m = liveMarketFor(p.chain, p.address);
  const n = m?.nativeUsd ?? state.native[p.chain] ?? p.lastNativeUsd ?? 0;
  const pool = m?.pool ?? p.lastPool;
  const mcap = m?.context.mcap_usd ?? p.lastMcapUsd;
  const exit = pool ? exitValue({ ...pool, decimals: 0 }, p.chain, p.qty, state.w!.settings.speed) : 0;
  const pnl = exit - p.cost;
  const row = el('button', 'item', '', [
    ...tokenCell(p, `MC ${f.usd(mcap, 2)} · entry ${f.usd(avgPrices(state.w!, p.chain, p.address).buyMcap, 2)}`),
    el('div', 'end', '', [asMoney(el('b', '', money(exit, p.chain, n))), (() => {
      const s = asMoney(el('span', 'small'));
      signed(s, `${money(pnl, p.chain, n, true)} ${f.pct(p.cost ? (pnl / p.cost) * 100 : 0, 0)}`, pnl);
      return s;
    })()]),
  ]);
  row.onclick = () => openToken(p.chain, p.address);
  return row;
}

/** One row per round trip in a coin: P&L first, then what went in, entry → exit market cap underneath. */
function roundRow(r: Round) {
  const c = CHAINS[r.chain];
  let pnl = r.pnl;
  if (r.open) {
    // an open round's P&L: what selling the rest would return now, plus what partial sells already brought back
    const p = state.w!.positions[posKey(r.chain, r.address)];
    const m = liveMarketFor(r.chain, r.address);
    const pool = m?.pool ?? p?.lastPool;
    const exit = p && pool ? exitValue({ ...pool, decimals: 0 }, r.chain, p.qty, state.w!.settings.speed) : 0;
    pnl = exit + r.received - r.spent;
  }
  const pct = r.spent ? (pnl / r.spent) * 100 : 0;
  const n = state.native[r.chain] ?? liveMarketFor(r.chain, r.address)?.nativeUsd ?? 0;
  const top = asMoney(el('b', ''));
  signed(top, `${money(pnl, r.chain, n, true)} (${f.pct(pct, 0)})`, pnl);
  const right = el('div', 'end', '', [top, asMoney(el('span', 'small muted', `in ${money(r.spent, r.chain, n)}`))]);
  const mcaps = r.open
    ? `Open · entry MC ${f.usd(r.entryMcap, 2)}`
    : `MC ${f.usd(r.entryMcap, 2)} → ${f.usd(r.exitMcap, 2)} · ${f.ago(r.lastAt)} ago`;
  const row = el('button', 'item', '', [...tokenCell(r, mcaps), right]);
  row.title = `${r.buys} buy${r.buys === 1 ? '' : 's'}, ${r.sells} sell${r.sells === 1 ? '' : 's'}`;
  // a fill the server refused (its market reading disagreed, or it arrived too late) stays local only
  const refused = state.w!.trades.find((t) => t.chain === r.chain && t.address === r.address && t.ts >= r.openedAt && t.ts <= r.lastAt && t.syncError);
  if (refused) {
    right.append(el('span', 'badge-off', 'Not on profile'));
    row.title += ` · not on your profile: ${refused.syncError}`;
  }
  row.onclick = () => openToken(r.chain, r.address);
  return row;
}

function orderRow(o: Order) {
  const label = o.kind === 'limit' ? 'Limit buy' : o.kind === 'tp' ? 'Take profit' : 'Stop loss';
  const size = o.side === 'buy' ? `${f.amount(o.amount ?? 0)} ${CHAINS[o.chain].native}` : `${o.pct}%`;
  const right = el('div', 'end', '', [el('b', '', `MC ${o.dir === 'below' ? '≤' : '≥'} ${f.usd(o.targetMcap)}`), el('span', `small ${o.status === 'filled' ? 'up' : o.status === 'failed' ? 'down' : 'muted'}`, o.status)]);
  const row = el('div', 'item', '', [...tokenCell(o, `${label} · ${size}${o.error ? ` · ${o.error}` : ''}`), right]);
  if (o.status === 'open') {
    const x = el('button', 'x', '✕');
    x.title = 'Cancel order';
    x.onclick = () => void wallet.cancelOrder(o.id);
    row.append(x);
  }
  return row;
}

/** Opens a token from the portfolio on a site that supports its chain. */
function openToken(chain: Chain, address: string) {
  const url = chain === 'solana' ? `https://gmgn.ai/sol/token/${address}` : chain === 'bsc' ? `https://gmgn.ai/bsc/token/${address}` : `https://dexscreener.com/robinhood/${address}`;
  void chrome.tabs.update({ url });
}

// ── actions ─────────────────────────────────────────────────────────────────
async function submit() {
  const m = state.market;
  if (!m || state.sending) return;
  const buy = state.side === 'buy';
  const amount = parseNum($<HTMLInputElement>('amount').value) ?? undefined;
  if (state.mode !== 'market') {
    try {
      await wallet.addOrder({ market: m, kind: state.mode, targetMcap: f.parseMcap($<HTMLInputElement>('trigger-mcap').value) ?? 0, amount, pct: state.sellPct });
      toast('Order placed. It fills when the market cap crosses your target, even with the panel closed.', 'ok');
      state.tab = 'orders';
      render();
    } catch (e) {
      toast((e as Error).message, 'fail');
    }
    return;
  }
  state.sending = true;
  render();
  try {
    const t = await wallet.placeOrder({ market: m, side: state.side, amount, pct: state.sellPct });
    const c = CHAINS[m.chain];
    const res = $('result');
    res.hidden = false;
    if (t.status === 'filled') {
      res.className = 'result small ok';
      res.textContent = buy
        ? `Bought ${t.symbol} at MC ${f.usd(filledMcap(t), 2)} for ${f.amount(-t.cashDelta)} ${c.native}. Impact ${(t.impactBps / 100).toFixed(1)}%, slippage ${(t.slippageBps / 100).toFixed(1)}%, ${t.latencyMs} ms.`
        : `Sold at MC ${f.usd(filledMcap(t), 2)} for ${f.amount(t.cashDelta)} ${c.native} (P&L ${f.amount(t.pnl ?? 0)} ${c.native}). Impact ${(t.impactBps / 100).toFixed(1)}%, ${t.latencyMs} ms.`;
      if (buy) $<HTMLInputElement>('amount').value = '';
    } else {
      res.className = 'result small fail';
      res.textContent = STATUS_TEXT[t.status] ?? t.status;
    }
  } catch (e) {
    toast((e as Error).message, 'fail');
  } finally {
    state.sending = false;
    render();
  }
}

/** HQ profile section of the sheet: email-code sign-in, or who is signed in with a link to their profile. */
async function renderHq() {
  if (!api.configured) return;
  $('hq').hidden = false;
  const s = await api.session();
  $('hq-out').hidden = Boolean(s);
  $('hq-in').hidden = !s;
  if (!s) return;
  const handle = await api.myHandle().catch(() => null);
  $('hq-who').textContent = handle ? `@${handle}` : (s.user.email ?? '');
  const link = $('hq-profile');
  link.dataset.url = handle ? `${api.SITE_URL}/u/?h=${encodeURIComponent(handle)}` : `${api.SITE_URL}/account/`;
  link.textContent = handle ? 'View profile' : 'Pick a handle on the site';
}

function wireHq() {
  if (!api.configured) return;
  $('hq-connect').onclick = () => void chrome.tabs.create({ url: `${api.SITE_URL}/connect/` });
  // the session is saved by the background once the site hands it over: refresh this section when it lands
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((k) => k.startsWith('sb-')) && !$('sheet').hidden) void renderHq();
  });
  // a link in the side panel doesn't reliably open a tab: open it explicitly, like Connect
  $('hq-profile').onclick = () => {
    const url = $('hq-profile').dataset.url;
    if (url) void chrome.tabs.create({ url });
  };
  $('hq-signout').onclick = async () => {
    await api.signOut();
    toast('Signed out of the extension. Trades stay in this panel only until you connect again.');
    void renderHq();
  };
}

function renderSheet() {
  void renderHq();
  const w = state.w!;
  const c = activeChain();
  $<HTMLSelectElement>('set-slip').value = String(w.settings.slippageBps);
  $<HTMLSelectElement>('set-speed').value = w.settings.speed;
  $<HTMLSelectElement>('set-lines').value = w.settings.chartLines ? 'on' : 'off';
  $('set-presets-unit').textContent = CHAINS[c].native;
  $<HTMLInputElement>('set-presets').value = w.settings.presets[c].join(', ');
  $<HTMLInputElement>('set-sell-presets').value = w.settings.sellPresets.join(', ');
  $('balances').replaceChildren(
    ...(Object.keys(CHAINS) as Chain[]).map((ch) => {
      const input = el('input');
      input.inputMode = 'decimal';
      input.placeholder = '+ add';
      const add = el('button', 'btn sm', 'Add');
      add.onclick = async () => {
        const v = parseNum(input.value);
        if (!v) return toast('Enter an amount', 'fail');
        await wallet.deposit(ch, v).catch((e) => toast(e.message, 'fail'));
        toast(`Added ${f.amount(v)} paper ${CHAINS[ch].native}`, 'ok');
        renderSheet();
      };
      return el('div', 'bal', '', [chainChip(ch), el('b', '', `${f.amount(w.balances[ch])} ${CHAINS[ch].native}`), input, add]);
    }),
  );
}

function wire() {
  // click any money value to switch the whole panel between the chain's coin and USD (capture: before a row's own click)
  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target as HTMLElement).closest?.('.money')) return;
      e.stopPropagation();
      e.preventDefault();
      void wallet.updateSettings({ unit: usdMode() ? 'native' : 'usd' });
    },
    true,
  );
  const setMode = (mode: 'instant' | 'advanced') => void wallet.updateSettings({ mode });
  $('mode-instant').onclick = () => setMode('instant');
  $('mode-advanced').onclick = () => setMode('advanced');
  $('it-initials').onclick = () => {
    const m = state.market;
    const pct = Number($('it-initials').dataset.pct);
    if (!m || !(pct > 0)) return;
    const inst = state.w!.settings.instant;
    void instantTrade('sell', pct, inst.sell[Math.min(2, inst.activeSell)], $<HTMLButtonElement>('it-initials'));
  };
  $('it-edit').onclick = () => {
    state.editPresets = !state.editPresets;
    (document.activeElement as HTMLElement | null)?.blur();
    renderTradeControls();
  };
  $('side-buy').onclick = () => ((state.side = 'buy'), renderTradeControls(), render());
  $('side-sell').onclick = () => ((state.side = 'sell'), renderTradeControls(), render());
  $('amount').oninput = () => render();
  $('trigger-mcap').oninput = () => render();
  $('submit').onclick = () => void submit();
  $('t-copy').onclick = () => state.market && navigator.clipboard.writeText(state.market.address).then(() => toast('Address copied'));
  document.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => (b.onclick = () => ((state.tab = b.dataset.tab as Tab), renderList())));

  const openSheet = () => (renderSheet(), ($('sheet').hidden = false));
  $('open-settings').onclick = openSheet;
  $('wallet-pill').onclick = openSheet;
  $('meta-slip').onclick = openSheet;
  $('meta-speed').onclick = openSheet;
  $('close-settings').onclick = () => ($('sheet').hidden = true);
  wireHq();
  $('sheet').onclick = (e) => e.target === $('sheet') && ($('sheet').hidden = true);
  $<HTMLSelectElement>('set-slip').onchange = (e) => void wallet.updateSettings({ slippageBps: Number((e.target as HTMLSelectElement).value) });
  $<HTMLSelectElement>('set-lines').onchange = (e) => void wallet.updateSettings({ chartLines: (e.target as HTMLSelectElement).value === 'on' });
  $<HTMLSelectElement>('set-speed').onchange = (e) => void wallet.updateSettings({ speed: (e.target as HTMLSelectElement).value as Speed });
  const list = (raw: string, max: number) => raw.split(',').map((x) => parseNum(x)).filter((x): x is number => x != null && x <= max).slice(0, 5);
  $<HTMLInputElement>('set-presets').onchange = (e) => {
    const v = list((e.target as HTMLInputElement).value, 1e6);
    if (v.length) void wallet.updateSettings({ presets: { ...state.w!.settings.presets, [activeChain()]: v } });
  };
  $<HTMLInputElement>('set-sell-presets').onchange = (e) => {
    const v = list((e.target as HTMLInputElement).value, 100);
    if (v.length) void wallet.updateSettings({ sellPresets: v });
  };
  // Reset asks Yes / No right in the panel (not the browser's pop-up); No is focused, so a stray Enter keeps the wallet
  let linked = false;
  const closeReset = () => {
    $('reset-confirm').hidden = true;
    $('reset').hidden = false;
  };
  $('reset').onclick = async () => {
    linked = api.configured && Boolean(await api.session());
    $('reset-confirm-text').textContent = `Reset the paper wallet on every chain? ${
      linked ? 'Positions, history and orders are deleted, and your profile on the site starts over too.' : 'Positions, history and orders are deleted.'
    }`;
    $('reset').hidden = true;
    $('reset-confirm').hidden = false;
    $('reset-no').focus();
  };
  $('reset-no').onclick = closeReset;
  $('reset-confirm').onkeydown = (e) => {
    if (e.key === 'Escape') {
      closeReset();
      $('reset').focus();
    }
  };
  $('reset-yes').onclick = async () => {
    closeReset();
    if (linked) {
      // site first: if that fails, keep the local wallet as it is so the two stay in step
      try {
        await api.resetProfile();
      } catch (e) {
        return toast(`Couldn't reset your profile on the site, so nothing was reset: ${(e as Error).message}`, 'fail');
      }
    }
    await wallet.reset();
    toast('Paper wallet reset', 'ok');
    renderSheet();
  };
}

async function refreshNative() {
  await Promise.all((Object.keys(CHAINS) as Chain[]).map(async (c) => {
    const v = await nativeUsd(c);
    if (v) state.native[c] = v;
  }));
  render();
}

// ── real-time positions: on-chain websockets (stream.ts) ─────────────────────
/** Coins to stream: open positions and coins with open orders (so a limit / TP / SL sees every tick, not a poll). */
const watched = () => {
  const w = state.w;
  const keys = new Map<string, { chain: Chain; address: string }>();
  for (const p of Object.values(w?.positions ?? {})) if (p.qty > 0) keys.set(`${p.chain}:${p.address}`, p);
  for (const o of w?.orders ?? []) if (o.status === 'open') keys.set(`${o.chain}:${o.address}`, o);
  return keys;
};
const openKeys = () => [...watched().keys()].sort().join(',');

/** On every live tick: fire this coin's open orders the tick crossed, at that tick (polls every few seconds miss wicks). */
function ordersOnTick(chain: Chain, address: string) {
  const m = liveMarketFor(chain, address);
  if (!m || !state.w?.orders.some((o) => o.chain === chain && o.address === address && orderHit(o, triggerMcap(o.side, m)))) return;
  void wallet.checkOrders(m).catch(console.error);
}

/** API markets of everything we stream: the open token plus every open position. */
const streamMarkets = new Map<string, Market>();

/** The freshest market for a token: the one on screen, else a streamed one, with the newest live tick applied. */
function liveMarketFor(chain: Chain, address: string): Market | null {
  const m = state.market;
  if (m && m.chain === chain && m.address === address) return m;
  const s = streamMarkets.get(`${chain}:${address}`);
  return s ? withLive(s) : null;
}

let renderQueued = false;
/** Ticks can arrive many times a second across positions: render at most once per frame. */
function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  // a short timer, not requestAnimationFrame: rAF is paused while the panel is covered, which would stall updates
  setTimeout(() => {
    renderQueued = false;
    render();
  }, 80);
}

const streams = new LiveStreams((chain, address, tick) => {
  applyTick(chain, address, tick);
  if (state.market?.chain === chain && state.market.address === address) safetySoon();
  const m = state.market;
  if (m && m.chain === chain && m.address === address) state.market = withLive(m);
  ordersOnTick(chain, address);
  renderSoon();
});

/** Re-reads the API markets of open positions (pool address, supply, native price) and re-syncs the streams. */
async function syncStreams() {
  const open = [...watched().values()];
  const markets = await fetchMarkets(open, 10_000).catch(() => new Map<string, Market>());
  streamMarkets.clear();
  for (const [k, m] of markets) streamMarkets.set(k, m);
  const list = [...markets.values()];
  if (state.market && !markets.has(`${state.market.chain}:${state.market.address}`)) list.push(state.market);
  streams.sync(list);
}

/** Open positions with no free chain stream (Raydium, Meteora, Pancake v3, Robinhood…): re-read the API every 3 s. */
let polling = false;
async function pollUnstreamed() {
  if (polling) return;
  polling = true;
  try {
    const open = Object.values(state.w?.positions ?? {}).filter((p) => {
      if (!(p.qty > 0)) return false;
      const m = streamMarkets.get(`${p.chain}:${p.address}`);
      return !m || !streamKind(m);
    });
    if (!open.length) return;
    const markets = await fetchMarkets(open);
    for (const [k, m] of markets) streamMarkets.set(k, m);
    if (markets.size) renderSoon();
  } catch {
    /* next round */
  } finally {
    polling = false;
  }
}

async function init() {
  wire();
  await images.loadKnown().catch(() => {});
  state.w = await wallet.load();
  wallet.onChange((w) => {
    const before = openKeys();
    state.w = w;
    if (openKeys() !== before) void syncStreams(); // a position or order opened or closed
    renderTradeControls();
    render();
    if (!$('sheet').hidden) renderSheet();
  });
  render();
  void refreshNative();
  void syncStreams();

  state.windowId = (await chrome.windows.getCurrent()).id ?? -1;
  chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
    if (windowId === state.windowId) void detect((await chrome.tabs.get(tabId)).url);
  });
  // live market cap from the site's chart (content.ts) → reprice the open token and re-render P&L on every tick
  chrome.runtime.onMessage.addListener((msg: LiveTick, sender) => {
    if (msg?.type !== LIVE_TICK || !sender.tab || !(msg.mcapUsd > 0) || !(msg.priceUsd > 0)) return;
    applyTick(msg.chain as Chain, msg.address, { mcapUsd: msg.mcapUsd, priceUsd: msg.priceUsd, ts: Math.min(msg.ts, Date.now()), source: 'chart' });
    const m = state.market;
    if (m && m.chain === msg.chain && m.address === msg.address) {
      state.market = withLive(m);
      render();
    }
    ordersOnTick(msg.chain as Chain, msg.address);
  });
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if (info.url && tab.active && tab.windowId === state.windowId) void detect(info.url);
  });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await detect(tab?.url);

  const visible = () => !document.hidden;
  setInterval(() => visible() && void refreshMarket(), 3000);
  setInterval(() => visible() && void pollUnstreamed(), 3000);
  setInterval(() => visible() && void wallet.checkOrders().catch(console.error), 5000);
  setInterval(() => void wallet.syncTrades().catch(console.error), 5000); // retries for fills the network dropped
  // positions that stream live only need an occasional API mark (stored, for the background and HQ sync)
  setInterval(() => visible() && void wallet.markPositions().catch(console.error), 15000);
  // refresh pool addresses / supply and pick up new or closed positions
  setInterval(() => visible() && void syncStreams(), 20000);
  // Token info follows the coin: holders, top 10 and the rest move as people trade
  setInterval(() => visible() && state.market && void renderSafety(state.market), 30_000);
  setInterval(() => visible() && void refreshNative(), 60000);
}

void init();
