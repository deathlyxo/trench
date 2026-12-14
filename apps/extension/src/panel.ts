// Side panel: detects the token on the active tab (Axiom, GMGN, Padre, DexScreener), shows live market data and
// coach tips, and paper trades it against the local wallet. Everything from the network (token names included) is
// rendered with textContent, never innerHTML.
import { parsePageUrl, type Chain, type PageToken } from '@trench/shared';
import type { Speed } from '../../../supabase/functions/_shared/fill.ts';
import { CHAINS, networkFee } from './chains.ts';
import { preTradeTips } from './coach.ts';
import * as f from './format.ts';
import { exitValue, posKey, quote, summary, type InstantPreset, type Order, type Position, type Trade, type WalletState } from './ledger.ts';
import { fetchMarket, nativeUsd, resolvePage, type Market } from './market.ts';
import * as wallet from './wallet.ts';

type Mode = 'market' | 'limit' | 'tp' | 'sl';
type Tab = 'positions' | 'activity' | 'orders';

const state = {
  w: null as WalletState | null,
  page: null as PageToken | null,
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
  /** Instant Trade: editing presets, PnL shown in USD (else native) */
  editPresets: false,
  pnlUsd: true,
};

const SITE_NAMES: Record<string, string> = { axiom: 'Axiom', gmgn: 'GMGN', padre: 'Padre', dexscreener: 'DexScreener' };
const SPEED_NAMES: Record<Speed, string> = { normal: 'Normal', fast: 'Fast', turbo: 'Turbo' };
const STATUS_TEXT: Record<string, string> = {
  failed_slippage: 'Price moved past your slippage while the order was in flight. Network fee charged, like on chain.',
  failed_pool_cap: "Too big for this pool: a position can't exceed 10% of the pool's tokens. Nothing charged.",
  failed_no_liquidity: 'No live pool price right now. Nothing charged.',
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
function avatar(target: HTMLElement, symbol: string, image: string) {
  target.replaceChildren();
  if (image) {
    const img = el('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = image;
    img.onerror = () => target.replaceChildren(document.createTextNode(symbol.slice(0, 2).toUpperCase()));
    target.append(img);
  } else target.textContent = symbol.slice(0, 2).toUpperCase() || '?';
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
  state.market = null;
  $('result').hidden = true;
  if (!page) return showEmpty('Open a token on Axiom, GMGN or Padre to paper trade it here.');
  showEmpty('Finding this token…');
  try {
    const target = await resolvePage(page);
    if (seq !== state.detectSeq) return;
    if (!target) return showEmpty('No tradable pool found for this page on Solana, BNB Chain or Robinhood Chain.');
    const market = await fetchMarket(target.chain, target.address, true);
    if (seq !== state.detectSeq) return;
    if (!market) return showEmpty('No tradable pool for this token right now.');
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

function setMarket(m: Market, isNew = false) {
  const prev = state.market;
  state.market = m;
  state.marketAt = Date.now();
  state.native[m.chain] = m.nativeUsd;
  if (isNew || prev?.chain !== m.chain) {
    if (state.mode !== 'market') state.mode = 'market';
    $<HTMLInputElement>('amount').value = '';
    $<HTMLInputElement>('trigger-mcap').value = '';
    renderTradeControls();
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
  return state.market?.chain ?? state.w!.settings.homeChain;
}

function renderWalletPill() {
  const c = activeChain();
  $('wallet-dot').style.background = `var(--t-chain-${c})`;
  $('wallet-bal').textContent = `${f.amount(state.w!.balances[c])} ${CHAINS[c].native}`;
}

function renderToken(m: Market) {
  avatar($('t-avatar'), m.symbol, m.image);
  $('t-symbol').textContent = m.symbol || '???';
  $('t-name').textContent = m.name;
  const chip = $('t-chain');
  chip.className = `chip c-${m.chain}`;
  chip.textContent = CHAINS[m.chain].short;
  $('t-site').textContent = SITE_NAMES[state.page?.site ?? ''] ?? '';
  $('t-copy').textContent = `${f.short(m.address)} ⧉`;
  $('t-price').textContent = f.price(m.priceUsd);
  signed($('t-m5'), `5m ${f.pct(m.context.chg_m5_pct)}`, m.context.chg_m5_pct);
  $('t-mcap').textContent = f.usd(m.context.mcap_usd);
  $('t-liq').textContent = f.usd(m.context.liq_usd);
  signed($('t-h1'), f.pct(m.context.chg_h1_pct), m.context.chg_h1_pct);
  $('t-age').textContent = f.age(m.context.age_s);
  const note = $('t-note');
  note.hidden = !m.estimated;
  note.textContent = m.source === 'geckoterminal'
    ? 'Pool depth estimated from GeckoTerminal: fills are approximate.'
    : 'Bonding-curve token: pool depth derived from the curve.';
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
      b.onclick = () => ((state.mode = k), renderTradeControls(), render());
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
        ['You get ≈', valid ? `${f.qty(q.qtyDelta)} ${m.symbol}` : q.status === 'failed_pool_cap' ? 'Over the 10% pool cap' : '–'],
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
      ['Selling', `${f.qty(sell)} ${m.symbol} (${state.sellPct}%)`],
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
  const triggerOk = state.mode === 'market' || parseNum($<HTMLInputElement>('trigger-mcap').value) != null;
  submit.disabled = state.sending || !valid || !triggerOk;
  submit.textContent = state.sending
    ? 'Sending…'
    : state.mode === 'market'
      ? `${buy ? 'Buy' : 'Sell'} ${m.symbol}`
      : `Place ${state.mode === 'limit' ? 'limit buy' : state.mode === 'tp' ? 'take profit' : 'stop loss'}`;

  $('meta-slip').textContent = `Slippage ${w.settings.slippageBps / 100}%`;
  $('meta-speed').textContent = SPEED_NAMES[w.settings.speed];
  $('meta-bal').textContent = buy ? `${f.amount(w.balances[m.chain])} ${c.native}` : `${f.qty(held)} ${m.symbol}`;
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
  $('it-sell-bal').textContent = `${f.qty(p?.qty ?? 0)} ${m.symbol}`;
  if (!p) {
    for (const id of ['it-s-bal', 'it-s-bought', 'it-s-sold', 'it-s-pnl']) signed($(id), '–', 0);
    return;
  }
  const exit = exitValue({ ...m.pool, decimals: 0 }, m.chain, p.qty, w.settings.speed);
  const pnl = p.realised + (p.qty > 0 ? exit - p.cost : 0);
  const pct = p.bought ? (pnl / p.bought) * 100 : 0;
  $('it-s-bal').textContent = f.qty(p.qty);
  $('it-s-bought').textContent = `${f.amount(p.bought)} ${c.native}`;
  $('it-s-sold').textContent = `${f.amount(p.sold)} ${c.native}`;
  signed($('it-s-pnl'), `${state.pnlUsd ? f.usdSigned(pnl * m.nativeUsd) : `${pnl >= 0 ? '+' : ''}${f.amount(pnl)}`} (${f.pct(pct, 0)})`, pnl);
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
    else if (side === 'buy') toast(`Bought ${f.qty(t.qtyDelta)} ${t.symbol} for ${f.amount(-t.cashDelta)} ${c.native} · ${t.latencyMs} ms`, 'ok');
    else toast(`Sold ${value}% for ${f.amount(t.cashDelta)} ${c.native} · P&L ${f.amount(t.pnl ?? 0)} ${c.native}`, (t.pnl ?? 0) >= 0 ? 'ok' : '');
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
  $('p-qty').textContent = `${f.qty(p.qty)} ${m.symbol}`;
  $('p-exit').textContent = `${f.amount(exit)} ${c.native}`;
  signed($('p-pnl'), p.qty > 0 ? `${f.usdSigned(pnl * m.nativeUsd)} (${f.pct(p.cost ? (pnl / p.cost) * 100 : 0)})` : '–', pnl);
  signed($('p-real'), f.usdSigned(p.realised * m.nativeUsd), p.realised);
  $('p-entry').textContent = entryMc ? f.usd(entryMc) : '–';
  $('p-cost').textContent = `${f.amount(p.cost)} ${c.native}`;
}

function renderSummary() {
  const s = summary(state.w!, state.native);
  const cell = (label: string, value: string, v: number | null, cls = '') => {
    const b = el('b', '', value);
    if (v != null) signed(b, value, v);
    return el('div', cls, '', [el('span', '', label), b]);
  };
  $('summary').replaceChildren(
    cell('Paper portfolio', f.usd(s.valueUsd, 2), null, 'total'),
    cell('Total P&L', f.usdSigned(s.pnlUsd), s.pnlUsd),
    cell('Win rate', s.winRate == null ? '–' : `${Math.round(s.winRate * 100)}% (${s.closed})`, null),
  );
}

function renderList() {
  const w = state.w!;
  document.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === state.tab)));
  const list = $('list');
  let rows: HTMLElement[] = [];
  if (state.tab === 'positions') {
    rows = Object.values(w.positions).filter((p) => p.qty > 0).sort((a, b) => b.openedAt - a.openedAt).map(positionRow);
    if (!rows.length) rows = [el('div', 'none', 'No open positions yet.')];
  } else if (state.tab === 'activity') {
    rows = w.trades.slice(0, 100).map(tradeRow);
    if (!rows.length) rows = [el('div', 'none', 'Your paper trades show up here.')];
  } else {
    rows = w.orders.slice(0, 100).map(orderRow);
    if (!rows.length) rows = [el('div', 'none', 'No orders. Use Limit, Take profit or Stop loss.')];
  }
  list.replaceChildren(...rows);
}

function tokenCell(t: { chain: Chain; symbol: string; image: string }, sub: string) {
  const av = el('span', 'avatar sm');
  avatar(av, t.symbol, t.image);
  return [av, el('div', 'mid', '', [el('div', '', '', [el('b', '', t.symbol), chainChip(t.chain)]), el('span', 'muted small ellipsis', sub)])];
}

function positionRow(p: Position) {
  const n = state.native[p.chain] ?? p.lastNativeUsd ?? 0;
  const exit = p.lastPool ? exitValue({ ...p.lastPool, decimals: 0 }, p.chain, p.qty, state.w!.settings.speed) : 0;
  const pnl = exit - p.cost;
  const row = el('button', 'item', '', [
    ...tokenCell(p, `${f.qty(p.qty)} · MC ${f.usd(p.lastMcapUsd)}`),
    el('div', 'end', '', [el('b', '', f.usd(exit * n, 2)), (() => {
      const s = el('span', 'small');
      signed(s, `${f.usdSigned(pnl * n)} ${f.pct(p.cost ? (pnl / p.cost) * 100 : 0, 0)}`, pnl);
      return s;
    })()]),
  ]);
  row.onclick = () => openToken(p.chain, p.address);
  return row;
}

function tradeRow(t: Trade) {
  const filled = t.status === 'filled';
  const what = !filled ? 'Failed' : t.side === 'buy' ? 'Buy' : 'Sell';
  const sub = `${what}${t.via !== 'market' ? ` · ${t.via.toUpperCase()}` : ''} · ${f.ago(t.ts)} ago`;
  const amountText = `${t.cashDelta >= 0 ? '+' : ''}${f.amount(t.cashDelta)} ${CHAINS[t.chain].native}`;
  const right = el('div', 'end', '', [el('b', filled ? (t.side === 'buy' ? 'down' : 'up') : 'muted', amountText)]);
  if (t.pnl != null) {
    const s = el('span', 'small');
    signed(s, `P&L ${f.amount(t.pnl)} ${CHAINS[t.chain].native}`, t.pnl);
    right.append(s);
  } else if (!filled) right.append(el('span', 'small muted', t.status.replace('failed_', '').replace('_', ' ')));
  const row = el('button', 'item', '', [...tokenCell(t, sub), right]);
  row.onclick = () => openToken(t.chain, t.address);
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
      await wallet.addOrder({ market: m, kind: state.mode, targetMcap: parseNum($<HTMLInputElement>('trigger-mcap').value) ?? 0, amount, pct: state.sellPct });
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
        ? `Bought ${f.qty(t.qtyDelta)} ${t.symbol} for ${f.amount(-t.cashDelta)} ${c.native}. Impact ${(t.impactBps / 100).toFixed(1)}%, slippage ${(t.slippageBps / 100).toFixed(1)}%, ${t.latencyMs} ms.`
        : `Sold for ${f.amount(t.cashDelta)} ${c.native} (P&L ${f.amount(t.pnl ?? 0)} ${c.native}). Impact ${(t.impactBps / 100).toFixed(1)}%, ${t.latencyMs} ms.`;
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

function renderSheet() {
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
  const setMode = (mode: 'instant' | 'advanced') => void wallet.updateSettings({ mode });
  $('mode-instant').onclick = () => setMode('instant');
  $('mode-advanced').onclick = () => setMode('advanced');
  $('it-edit').onclick = () => {
    state.editPresets = !state.editPresets;
    (document.activeElement as HTMLElement | null)?.blur();
    renderTradeControls();
  };
  $('it-s-pnl-btn').onclick = () => ((state.pnlUsd = !state.pnlUsd), render());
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
  $('reset').onclick = async () => {
    if (!confirm('Reset the paper wallet on every chain? Positions, history and orders are deleted.')) return;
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

async function init() {
  wire();
  state.w = await wallet.load();
  wallet.onChange((w) => {
    state.w = w;
    renderTradeControls();
    render();
    if (!$('sheet').hidden) renderSheet();
  });
  render();
  void refreshNative();

  state.windowId = (await chrome.windows.getCurrent()).id ?? -1;
  chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
    if (windowId === state.windowId) void detect((await chrome.tabs.get(tabId)).url);
  });
  chrome.tabs.onUpdated.addListener((_id, info, tab) => {
    if (info.url && tab.active && tab.windowId === state.windowId) void detect(info.url);
  });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await detect(tab?.url);

  const visible = () => !document.hidden;
  setInterval(() => visible() && void refreshMarket(), 4000);
  setInterval(() => visible() && void wallet.checkOrders().catch(console.error), 5000);
  setInterval(() => visible() && void wallet.markPositions().catch(console.error), 15000);
  setInterval(() => visible() && void refreshNative(), 60000);
}

void init();
