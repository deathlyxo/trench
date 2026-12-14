// Real-time pool state from free public endpoints, one websocket per chain per user:
// - Solana (PublicNode; the official RPC refuses browser origins): accountSubscribe pushes every change to a
//   pump.fun curve or PumpSwap vault.
// - BNB Chain (PublicNode): log subscriptions aren't served on the free tier (tested), so we subscribe to new blocks
//   and read each held v2 pool's reserves over the same socket, at most once a second per pool.
// - Robinhood Chain: no free websocket yet; the chart feed and polling cover it.
// Ticks go through market.applyTick, so P&L, exit value, fills and orders all use them.
import type { Chain } from '@trench/shared';
import { CHAINS, normAddress } from './chains.ts';
import type { Market, Tick } from './market.ts';
import {
  decodeAddress, decodePumpCurve, decodePumpSwapPool, decodeUint, decodeV2Reserves, fromBase64, pumpSwapReserves, tickFromReserves,
  type PumpSwapPool, type Reserves, type VaultAmount,
} from './pools.ts';

type Json = Record<string, unknown>;
type SubSpec = { method: string; params: unknown[]; unsub: string; onData: (result: unknown) => void; serverId?: string | number };

/** JSON-RPC over a websocket that reconnects with backoff and re-subscribes everything after a reconnect. */
export class RpcSocket {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private queue: string[] = [];
  private subs = new Map<number, SubSpec>();
  private byServer = new Map<string, number>();
  private subReq = new Map<number, number>(); // request id → local sub id
  private backoff = 1000;
  private closed = false;
  status: 'connecting' | 'open' | 'down' = 'connecting';

  constructor(private url: string) {
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    this.status = 'connecting';
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.status = 'open';
      this.backoff = 1000;
      for (const m of this.queue.splice(0)) ws.send(m);
      for (const [local, s] of this.subs) this.sendSub(local, s);
    };
    ws.onmessage = (ev) => this.onMessage(String(ev.data));
    ws.onclose = () => {
      this.status = 'down';
      this.byServer.clear();
      for (const s of this.subs.values()) delete s.serverId;
      if (this.closed) return;
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
    ws.onerror = () => ws.close();
  }

  private send(msg: Json) {
    const text = JSON.stringify({ jsonrpc: '2.0', ...msg });
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(text);
    else this.queue.push(text);
  }

  private onMessage(text: string) {
    let m: { id?: number; result?: unknown; error?: { message?: string }; params?: { subscription?: string | number; result?: unknown } };
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof m.id === 'number') {
      const local = this.subReq.get(m.id);
      if (local != null) {
        this.subReq.delete(m.id);
        const s = this.subs.get(local);
        if (s && m.result != null) {
          s.serverId = m.result as string | number;
          this.byServer.set(String(m.result), local);
        }
        return;
      }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message ?? 'rpc error'));
      else p.resolve(m.result);
      return;
    }
    const sid = m.params?.subscription;
    if (sid == null) return;
    const local = this.byServer.get(String(sid));
    const s = local == null ? undefined : this.subs.get(local);
    if (s) {
      try {
        s.onData(m.params!.result);
      } catch (e) {
        console.debug('[trench] stream handler', e);
      }
    }
  }

  request<T = unknown>(method: string, params: unknown[]): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, 10_000);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ id, method, params });
    });
  }

  private sendSub(local: number, s: SubSpec) {
    const id = this.nextId++;
    this.subReq.set(id, local);
    this.send({ id, method: s.method, params: s.params });
  }

  /** Subscribes, and keeps the subscription across reconnects. Returns an unsubscribe function. */
  subscribe(method: string, params: unknown[], unsub: string, onData: (result: unknown) => void): () => void {
    const local = this.nextId++;
    const s: SubSpec = { method, params, unsub, onData };
    this.subs.set(local, s);
    this.sendSub(local, s);
    return () => {
      this.subs.delete(local);
      if (s.serverId != null) {
        this.byServer.delete(String(s.serverId));
        if (this.ws?.readyState === WebSocket.OPEN) this.send({ id: this.nextId++, method: s.unsub, params: [s.serverId] });
      }
    };
  }

  get idle() {
    return this.subs.size === 0 && this.pending.size === 0;
  }

  close() {
    this.closed = true;
    this.ws?.close();
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }
}

async function solanaHttp<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`solana rpc ${res.status}`);
  const j = (await res.json()) as { result?: T; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? 'solana rpc error');
  return j.result as T;
}

type AccountValue = { data: [string, string] | { parsed?: { info?: { tokenAmount?: { amount?: string; decimals?: number } } } } } | null;
const vaultAmount = (v: AccountValue): VaultAmount | null => {
  const t = v && !Array.isArray(v.data) ? v.data.parsed?.info?.tokenAmount : undefined;
  return t?.amount != null && t.decimals != null ? { raw: BigInt(t.amount), decimals: t.decimals } : null;
};
const accountBytes = (v: AccountValue): Uint8Array | null => (v && Array.isArray(v.data) ? fromBase64(v.data[0]) : null);

export type StreamKind = 'pump-curve' | 'pumpswap' | 'v2';

/** Which pools we can stream for free, from the API market's DEX and labels. */
export function streamKind(m: Pick<Market, 'chain' | 'labels' | 'context'>): StreamKind | null {
  const dex = m.context.dex.toLowerCase();
  if (m.chain === 'solana' && dex === 'pumpfun') return 'pump-curve';
  if (m.chain === 'solana' && dex === 'pumpswap') return 'pumpswap';
  if (m.chain === 'bsc' && dex.startsWith('pancakeswap') && m.labels.includes('v2')) return 'v2';
  return null;
}

type Watcher = { stop: () => void; market: Market };
type OnTick = (chain: Chain, address: string, tick: Tick) => void;

/** Keeps one live subscription per streamable open position; call sync() whenever the set of tokens changes. */
export class LiveStreams {
  private sockets = new Map<Chain, RpcSocket>();
  private watchers = new Map<string, Watcher>();
  private v2 = new Map<string, { read: () => Promise<void>; last: number }>();
  private heads = new Map<Chain, () => void>();

  constructor(private onTick: OnTick) {}

  private socket(chain: Chain): RpcSocket | null {
    const url = CHAINS[chain].rpcWs;
    if (!url) return null;
    let s = this.sockets.get(chain);
    if (!s) this.sockets.set(chain, (s = new RpcSocket(url)));
    return s;
  }

  /** Streams exactly these markets (one per token). Markets carry the pool address and supply to convert reserves. */
  sync(markets: Market[]) {
    const want = new Map<string, Market>();
    for (const m of markets) if (streamKind(m)) want.set(`${m.chain}:${m.address}:${m.context.pair}`, m);
    for (const [k, w] of this.watchers) {
      if (!want.has(k)) {
        w.stop();
        this.watchers.delete(k);
      }
    }
    for (const [k, m] of want) {
      const w = this.watchers.get(k);
      if (w) w.market = m; // fresher supply / native price for the conversion
      else this.watchers.set(k, this.start(k, m));
    }
    // close sockets nothing uses any more, so idle users hold no connections
    for (const [chain, s] of this.sockets) {
      const used = [...this.watchers.keys()].some((k) => k.startsWith(`${chain}:`));
      if (!used) {
        this.heads.get(chain)?.();
        this.heads.delete(chain);
        s.close();
        this.sockets.delete(chain);
      }
    }
  }

  status(): Partial<Record<Chain, RpcSocket['status']>> {
    return Object.fromEntries([...this.sockets].map(([c, s]) => [c, s.status]));
  }

  close() {
    this.sync([]);
  }

  private start(k: string, m: Market): Watcher {
    const w: Watcher = { stop: () => {}, market: m };
    const emit = (r: Reserves | null) => {
      const t = r && tickFromReserves(r, w.market);
      if (t) this.onTick(w.market.chain, w.market.address, t);
    };
    const kind = streamKind(m)!;
    if (kind === 'pump-curve') w.stop = this.watchPumpCurve(m, emit);
    else if (kind === 'pumpswap') w.stop = this.watchPumpSwap(m, emit);
    else w.stop = this.watchV2(k, m, emit);
    return w;
  }

  private watchPumpCurve(m: Market, emit: (r: Reserves | null) => void): () => void {
    const ws = this.socket('solana');
    const http = CHAINS.solana.rpcHttp;
    if (!ws || !http) return () => {};
    const curve = m.context.pair;
    let stopped = false;
    // the subscription only reports changes: read the current state once so the first tick is immediate
    void solanaHttp<{ value: AccountValue }>(http, 'getAccountInfo', [curve, { encoding: 'base64', commitment: 'processed' }])
      .then((r) => !stopped && emit(decodeCurve(r.value)))
      .catch(() => {});
    const unsub = ws.subscribe('accountSubscribe', [curve, { encoding: 'base64', commitment: 'processed' }], 'accountUnsubscribe', (res) =>
      emit(decodeCurve((res as { value: AccountValue }).value)),
    );
    return () => {
      stopped = true;
      unsub();
    };
  }

  private watchPumpSwap(m: Market, emit: (r: Reserves | null) => void): () => void {
    const ws = this.socket('solana');
    const http = CHAINS.solana.rpcHttp;
    if (!ws || !http) return () => {};
    const wsol = CHAINS.solana.wrapped;
    let stopped = false;
    let pool: PumpSwapPool | null = null;
    let base: VaultAmount | null = null;
    let quote: VaultAmount | null = null;
    const unsubs: (() => void)[] = [];
    // both vaults change in the same transaction: wait a moment so a swap reports once, with both sides updated
    let timer: ReturnType<typeof setTimeout> | null = null;
    const update = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (pool && base && quote) emit(pumpSwapReserves(pool, base, quote, wsol));
      }, 40);
    };
    void (async () => {
      try {
        const acc = await solanaHttp<{ value: AccountValue }>(http, 'getAccountInfo', [m.context.pair, { encoding: 'base64' }]);
        const bytes = accountBytes(acc.value);
        pool = bytes && decodePumpSwapPool(bytes);
        if (!pool || stopped) return;
        const p = pool;
        const vaults = await solanaHttp<{ value: AccountValue[] }>(http, 'getMultipleAccounts', [[p.baseVault, p.quoteVault], { encoding: 'jsonParsed', commitment: 'processed' }]);
        if (stopped) return;
        base = vaultAmount(vaults.value[0]);
        quote = vaultAmount(vaults.value[1]);
        update();
        const sub = (vault: string, set: (v: VaultAmount) => void) =>
          ws.subscribe('accountSubscribe', [vault, { encoding: 'jsonParsed', commitment: 'processed' }], 'accountUnsubscribe', (res) => {
            const v = vaultAmount((res as { value: AccountValue }).value);
            if (v) {
              set(v);
              update();
            }
          });
        unsubs.push(sub(p.baseVault, (v) => (base = v)), sub(p.quoteVault, (v) => (quote = v)));
      } catch (e) {
        console.debug('[trench] pumpswap stream', e);
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      unsubs.forEach((u) => u());
    };
  }

  private watchV2(k: string, m: Market, emit: (r: Reserves | null) => void): () => void {
    const ws = this.socket(m.chain);
    if (!ws) return () => {};
    const pair = m.context.pair;
    const native = CHAINS[m.chain].nativeQuotes;
    const call = (to: string, data: string) => ws.request<string>('eth_call', [{ to, data }, 'latest']);
    let layout: { tokenIs0: boolean; tokenDec: number; nativeDec: number } | null = null;
    let lastKey = '';
    const read = async () => {
      if (!layout) {
        const [t0, t1] = await Promise.all([call(pair, '0x0dfe1681'), call(pair, '0xd21220a7')]).then((r) => r.map(decodeAddress));
        const tokenIs0 = t0 === normAddress(m.chain, m.address);
        const other = tokenIs0 ? t1 : t0;
        if (!native.includes(other)) throw new Error('not a native-quoted pool');
        const [dt, dn] = await Promise.all([call(m.address, '0x313ce567'), call(other, '0x313ce567')]).then((r) => r.map(decodeUint));
        layout = { tokenIs0, tokenDec: dt, nativeDec: dn };
      }
      const res = decodeV2Reserves(await call(pair, '0x0902f1ac'));
      if (!res) return;
      const keyNow = `${res[0]}:${res[1]}`;
      if (keyNow === lastKey) return; // no swap since the last block we read
      lastKey = keyNow;
      const [tr, nr] = layout.tokenIs0 ? res : [res[1], res[0]];
      emit({ tokenReserve: Number(tr) / 10 ** layout.tokenDec, solReserve: Number(nr) / 10 ** layout.nativeDec });
    };
    const entry = { read, last: 0 };
    this.v2.set(k, entry);
    void read().catch(() => {});
    // one new-block subscription per chain drives every v2 pool on it
    if (!this.heads.has(m.chain)) {
      const chain = m.chain;
      this.heads.set(
        chain,
        ws.subscribe('eth_subscribe', ['newHeads'], 'eth_unsubscribe', () => {
          const now = Date.now();
          for (const [key, e] of this.v2) {
            if (!key.startsWith(`${chain}:`) || now - e.last < 1000) continue;
            e.last = now;
            void e.read().catch(() => {});
          }
        }),
      );
    }
    return () => this.v2.delete(k);
  }
}

function decodeCurve(v: AccountValue): Reserves | null {
  const b = accountBytes(v);
  return b ? decodePumpCurve(b) : null;
}
