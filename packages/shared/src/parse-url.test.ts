import { describe, expect, it } from 'vitest';
import { parsePageUrl } from './parse-url.ts';

const MINT = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
const PUMP_MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
const EVM = '0x55d398326f99059fF775485246999027B3197955';

describe('parsePageUrl', () => {
  it.each([
    [`https://gmgn.ai/sol/token/${MINT}`, { site: 'gmgn', chain: 'solana', address: MINT, kind: 'token' }],
    [`https://gmgn.ai/sol/token/aB12cD34_${MINT}?tab=holders`, { site: 'gmgn', chain: 'solana', address: MINT, kind: 'token' }],
    [`https://www.gmgn.ai/bsc/token/${EVM}`, { site: 'gmgn', chain: 'bsc', address: EVM.toLowerCase(), kind: 'token' }],
    [`https://pump.fun/coin/${PUMP_MINT}`, { site: 'pumpfun', chain: 'solana', address: PUMP_MINT, kind: 'token' }],
    [`https://pump.fun/${PUMP_MINT}`, { site: 'pumpfun', chain: 'solana', address: PUMP_MINT, kind: 'token' }],
    [`https://dexscreener.com/solana/${MINT}`, { site: 'dexscreener', chain: 'solana', address: MINT, kind: 'pair_or_token' }],
  ])('%s', (url, expected) => {
    expect(parsePageUrl(url)).toEqual(expected);
  });

  it.each([
    'not a url',
    'https://example.com/sol/token/' + MINT,
    'https://gmgn.ai/sol/address/' + MINT, // wallet page, not a token
    'https://gmgn.ai/eth/token/' + EVM, // unsupported chain
    'https://gmgn.ai/sol/token/notAnAddress',
    'https://pump.fun/board',
    'https://pump.fun/coin/0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl', // base58 excludes 0 O I l
    'https://dexscreener.com/solana',
    'https://dexscreener.com/ethereum/' + EVM,
    'https://dexscreener.com/bsc/' + MINT, // solana address on an EVM chain
  ])('rejects %s', (url) => {
    expect(parsePageUrl(url)).toBeNull();
  });
});
