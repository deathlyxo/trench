import { describe, expect, it } from 'vitest';
import { abiString, retryAfter, thumb, viaGateway } from './images.ts';

const CID = 'bafkreibiue3p5nekm7fnqvrmwkhwybww5376mt4n3abjheun2odxfflm3i';

describe('viaGateway', () => {
  it('moves IPFS links from any gateway or ipfs:// onto the fast gateway', () => {
    expect(viaGateway(`https://ipfs.io/ipfs/${CID}`)).toBe(`https://4everland.io/ipfs/${CID}`);
    expect(viaGateway(`https://gateway.pinata.cloud/ipfs/${CID}/img.png`)).toBe(`https://4everland.io/ipfs/${CID}/img.png`);
    expect(viaGateway(`ipfs://${CID}`)).toBe(`https://4everland.io/ipfs/${CID}`);
  });

  it('leaves other links alone', () => {
    const ds = 'https://cdn.dexscreener.com/cms/images/zAmwz89s7WaCrO4V?width=800';
    expect(viaGateway(ds)).toBe(ds);
  });
});

describe('abiString', () => {
  // logo() of a Pons coin on RH, as returned by eth_call
  const word = (n: number) => n.toString(16).padStart(64, '0');
  const enc = (s: string) => {
    const hex = Buffer.from(s).toString('hex');
    return '0x' + word(32) + word(s.length) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  };
  it('decodes a returned string', () => {
    expect(abiString(enc('ipfs://QmWbAHYE3qSSi79JVQdq4QeP5gcBGo8m8YBJMkufLBgJ5W'))).toBe('ipfs://QmWbAHYE3qSSi79JVQdq4QeP5gcBGo8m8YBJMkufLBgJ5W');
  });
  it('rejects empty and short results', () => {
    expect(abiString('0x')).toBe('');
    expect(abiString('0x' + word(32) + word(0))).toBe('');
    expect(abiString('0x' + word(32) + word(99) + 'ab')).toBe('');
  });
});

describe('bare IPFS ids', () => {
  it('serves a bare CID through the gateway', () => {
    expect(viaGateway('bafybeidpv55n6yn5dhrz6uqyvuee3hlfp27asy6t2fbfniwbjhfxwpmrey')).toBe('https://4everland.io/ipfs/bafybeidpv55n6yn5dhrz6uqyvuee3hlfp27asy6t2fbfniwbjhfxwpmrey');
    expect(viaGateway('QmWbAHYE3qSSi79JVQdq4QeP5gcBGo8m8YBJMkufLBgJ5W')).toBe('https://4everland.io/ipfs/QmWbAHYE3qSSi79JVQdq4QeP5gcBGo8m8YBJMkufLBgJ5W');
    expect(viaGateway('not-a-cid')).toBe('not-a-cid');
  });
});

describe('thumb', () => {
  it('wraps a picture once in the resizer', () => {
    const t = thumb('https://static.four.meme/market/a b.png');
    expect(t).toBe('https://wsrv.nl/?url=https%3A%2F%2Fstatic.four.meme%2Fmarket%2Fa%20b.png&w=96&h=96&fit=cover&output=webp');
    expect(thumb(t)).toBe(t);
  });
});

describe('retryAfter', () => {
  it('waits 15 s after the first miss, doubling to at most 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(retryAfter)).toEqual([15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  });
});
