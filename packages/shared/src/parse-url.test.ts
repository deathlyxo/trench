import { describe, expect, it } from 'vitest';
import { parsePageUrl } from './parse-url.ts';

const MINT = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
const PUMP_MINT = 'Ae8z3LVmbTaWJsj3fH9vfGv4wiDrPsoWuQGGGCVGpump';
const EVM = '0x55d398326f99059fF775485246999027B3197955';
const POOL_ID = '0xF106c6d3612a52b3242de4f82d45cd6caad28cc05225e661aa0c9c0f215c05dd';

describe('parsePageUrl', () => {
  it.each([
    [`https://gmgn.ai/sol/token/${MINT}`, { site: 'gmgn', chain: 'solana', address: MINT, kind: 'token' }],
    [`https://gmgn.ai/sol/token/aB12cD34_${MINT}?tab=holders`, { site: 'gmgn', chain: 'solana', address: MINT, kind: 'token' }],
    [`https://www.gmgn.ai/bsc/token/${EVM}`, { site: 'gmgn', chain: 'bsc', address: EVM.toLowerCase(), kind: 'token' }],
    [`https://trade.padre.gg/trade/solana/${PUMP_MINT}`, { site: 'padre', chain: 'solana', address: PUMP_MINT, kind: 'token' }],
    [`https://trade.padre.gg/trade/robinhood/${EVM}`, { site: 'padre', chain: 'robinhood', address: EVM.toLowerCase(), kind: 'token' }],
    [`https://trade.padre.gg/token/${PUMP_MINT}?ref=x`, { site: 'padre', chain: 'solana', address: PUMP_MINT, kind: 'pair_or_token' }],
    [`https://trade.padre.gg/trade/bsc/${EVM}`, { site: 'padre', chain: 'bsc', address: EVM.toLowerCase(), kind: 'token' }],
    [`https://trade.padre.gg/trade?chain=robinhood&address=${EVM}`, { site: 'padre', chain: 'robinhood', address: EVM.toLowerCase(), kind: 'pair_or_token' }],
    [`https://trade.padre.gg/t/${EVM}`, { site: 'padre', chain: 'evm', address: EVM.toLowerCase(), kind: 'pair_or_token' }],
    [`https://dexscreener.com/solana/${MINT}`, { site: 'dexscreener', chain: 'solana', address: MINT, kind: 'pair_or_token' }],
    [`https://dexscreener.com/robinhood/${POOL_ID}`, { site: 'dexscreener', chain: 'robinhood', address: POOL_ID.toLowerCase(), kind: 'pair_or_token' }],
    [`https://gmgn.ai/robinhood/token/${EVM}`, { site: 'gmgn', chain: 'robinhood', address: EVM.toLowerCase(), kind: 'token' }],
    [`https://axiom.trade/meme/${MINT}`, { site: 'axiom', chain: 'solana', address: MINT, kind: 'pair_or_token' }],
    [`https://axiom.trade/meme/${MINT}?chain=sol`, { site: 'axiom', chain: 'solana', address: MINT, kind: 'pair_or_token' }],
    [`https://axiom.trade/meme/${EVM}?chain=bnb`, { site: 'axiom', chain: 'bsc', address: EVM.toLowerCase(), kind: 'pair_or_token' }],
    [`https://axiom.trade/meme/${EVM}`, { site: 'axiom', chain: 'evm', address: EVM.toLowerCase(), kind: 'pair_or_token' }],
    [`https://axiom.trade/t/${PUMP_MINT}`, { site: 'axiom', chain: 'solana', address: PUMP_MINT, kind: 'token' }],
  ])('%s', (url, expected) => {
    expect(parsePageUrl(url)).toEqual(expected);
  });

  it.each([
    'not a url',
    'https://example.com/sol/token/' + MINT,
    'https://gmgn.ai/sol/address/' + MINT, // wallet page, not a token
    'https://gmgn.ai/eth/token/' + EVM, // unsupported chain
    'https://gmgn.ai/sol/token/notAnAddress',
    'https://pump.fun/coin/' + PUMP_MINT, // pump.fun itself is not targeted; its terminal (Padre) is
    'https://trade.padre.gg/trenches',
    'https://trade.padre.gg/trade/solana/0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl', // base58 excludes 0 O I l
    'https://dexscreener.com/solana',
    'https://dexscreener.com/ethereum/' + EVM,
    'https://dexscreener.com/bsc/' + MINT, // solana address on an EVM chain
    'https://gmgn.ai/bsc/token/' + POOL_ID, // pool ids are only accepted where the path may hold a pair
    'https://axiom.trade/pulse',
    'https://axiom.trade/meme/notAnAddress',
    'https://axiom.trade/meme/' + EVM + '?chain=sol', // chain hint contradicts the address
  ])('rejects %s', (url) => {
    expect(parsePageUrl(url)).toBeNull();
  });
});
