// Validates a place-order request body. This is the trust boundary: the extension is an untrusted client.
import type { Side, Speed } from './fill.ts';

export type OrderRequest = {
  account_id: string;
  chain: 'solana';
  address: string;
  side: Side;
  /** buy: lamports to spend; sell: token atoms. Sent as a digit string so bigints survive JSON. */
  amount: bigint;
  speed: Speed;
  max_slippage_bps: number;
  idempotency_key: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const KEY = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_BUY_LAMPORTS = 1_000_000n * 1_000_000_000n; // 1M SOL, far above any paper balance

export function parseOrder(body: unknown): OrderRequest | { error: string } {
  if (typeof body !== 'object' || body === null) return { error: 'body must be a JSON object' };
  const b = body as Record<string, unknown>;

  if (typeof b.account_id !== 'string' || !UUID.test(b.account_id)) return { error: 'invalid account_id' };
  if (b.chain !== 'solana') return { error: 'unsupported chain' };
  if (typeof b.address !== 'string' || !SOLANA_ADDRESS.test(b.address)) return { error: 'invalid address' };
  if (b.side !== 'buy' && b.side !== 'sell') return { error: 'invalid side' };
  if (typeof b.amount !== 'string' || !/^[1-9][0-9]{0,30}$/.test(b.amount)) return { error: 'invalid amount' };
  const amount = BigInt(b.amount);
  if (b.side === 'buy' && amount > MAX_BUY_LAMPORTS) return { error: 'amount too large' };
  const speed = b.speed ?? 'normal';
  if (speed !== 'normal' && speed !== 'fast' && speed !== 'turbo') return { error: 'invalid speed' };
  const slip = b.max_slippage_bps ?? 1500;
  if (typeof slip !== 'number' || !Number.isInteger(slip) || slip < 1 || slip > 5000) {
    return { error: 'max_slippage_bps must be an integer from 1 to 5000' };
  }
  if (typeof b.idempotency_key !== 'string' || !KEY.test(b.idempotency_key)) return { error: 'invalid idempotency_key' };

  return {
    account_id: b.account_id,
    chain: 'solana',
    address: b.address,
    side: b.side,
    amount,
    speed,
    max_slippage_bps: slip,
    idempotency_key: b.idempotency_key,
  };
}
