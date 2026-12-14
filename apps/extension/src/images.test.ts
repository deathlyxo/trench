import { describe, expect, it } from 'vitest';
import { viaGateway } from './images.ts';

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
