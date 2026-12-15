// Per-chain settings for local paper trading. Fees are in the chain's native coin (UI units).
import type { Chain } from '@trench/shared';
import type { Speed } from '../../../supabase/functions/_shared/fill.ts';

export type ChainConfig = {
  id: Chain;
  name: string;
  short: string;
  native: string;
  /** DexScreener / GeckoTerminal network ids */
  ds: string;
  gt: string;
  /** quote tokens that count as the native coin (wrapped native and the zero/0xeee placeholders) */
  nativeQuotes: string[];
  /** wrapped native, used to look up the native coin's USD price */
  wrapped: string;
  /** starting paper balance */
  start: number;
  /** base network fee per transaction */
  baseFee: number;
  /** extra fee per speed (priority fee on Solana, higher gas price on EVM) */
  priority: Record<Speed, number>;
  presets: number[];
  explorer: (address: string) => string;
  /** free public endpoints for live pool reads (no key); null = no usable free websocket on this chain */
  rpcHttp: string | null;
  rpcWs: string | null;
};

const ZERO = '0x0000000000000000000000000000000000000000';
const EEE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

export const CHAINS: Record<Chain, ChainConfig> = {
  solana: {
    id: 'solana',
    name: 'Solana',
    short: 'SOL',
    native: 'SOL',
    ds: 'solana',
    gt: 'solana',
    nativeQuotes: ['So11111111111111111111111111111111111111112'],
    wrapped: 'So11111111111111111111111111111111111111112',
    start: 10, // same as an HQ practice account
    baseFee: 0.000005,
    priority: { normal: 0.0001, fast: 0.001, turbo: 0.005 }, // matches fill.ts SPEEDS
    presets: [0.1, 0.25, 0.5, 1],
    explorer: (a) => `https://solscan.io/token/${a}`,
    // PublicNode (no key, limits unpublished). The official api.mainnet.solana.com refuses browser and extension
    // origins with 403 (tested), so it can't be used from here. One socket carries every subscription.
    rpcHttp: 'https://solana-rpc.publicnode.com',
    rpcWs: 'wss://solana-rpc.publicnode.com',
  },
  bsc: {
    id: 'bsc',
    name: 'BNB Chain',
    short: 'BSC',
    native: 'BNB',
    ds: 'bsc',
    gt: 'bsc',
    nativeQuotes: ['0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', ZERO, EEE],
    wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
    start: 1.5,
    baseFee: 0.00002, // ~150k gas swap at 0.1 gwei
    priority: { normal: 0.00001, fast: 0.00005, turbo: 0.0002 },
    presets: [0.01, 0.05, 0.1, 0.25],
    explorer: (a) => `https://bscscan.com/token/${a}`,
    // PublicNode: block subscriptions work, log subscriptions don't (tested), so pools are read once per new block
    rpcHttp: 'https://bsc-rpc.publicnode.com',
    rpcWs: 'wss://bsc-rpc.publicnode.com',
  },
  robinhood: {
    id: 'robinhood',
    name: 'Robinhood Chain',
    short: 'RH',
    native: 'ETH',
    ds: 'robinhood',
    gt: 'robinhood',
    nativeQuotes: ['0x0bd7d308f8e1639fab988df18a8011f41eacad73', ZERO, EEE],
    wrapped: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
    start: 0.4,
    baseFee: 0.000002, // Arbitrum Orbit L2: cheap gas
    priority: { normal: 0.000003, fast: 0.00001, turbo: 0.00005 },
    presets: [0.005, 0.01, 0.025, 0.05],
    // shortcut: no settled public explorer URL for Robinhood Chain yet; link to DexScreener instead
    explorer: (a) => `https://dexscreener.com/robinhood/${a}`,
    // no free public websocket for Robinhood Chain yet: chart feed + polling only
    rpcHttp: 'https://rpc.mainnet.chain.robinhood.com', // official, CORS *
    rpcWs: null,
  },
};

export const networkFee = (chain: Chain, speed: Speed) => CHAINS[chain].baseFee + CHAINS[chain].priority[speed];

/** EVM addresses are case-insensitive: one canonical form so positions and lookups always match. */
export const normAddress = (chain: Chain, a: string) => (chain === 'solana' ? a : a.toLowerCase());
