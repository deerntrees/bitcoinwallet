import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { secureRandom, assertEntropy, bytesEqual } from '../src-core/rng.js';
import { ELECTRUM_SEEDS, ESPLORA_SEEDS, esploraBaseUrl, pickRandom } from '../src-core/node/servers.js';
import { electrumScriptHash } from '../src-core/addresses.js';

describe('secure randomness', () => {
  it('generates the requested number of bytes', () => {
    const b = secureRandom(32);
    expect(b).toHaveLength(32);
  });

  it('two draws differ (whp)', () => {
    expect(bytesEqual(secureRandom(32), secureRandom(32))).toBe(false);
  });

  it('rejects invalid lengths', () => {
    for (const n of [0, -1, 1.5, 2000]) {
      expect(() => secureRandom(n as number)).toThrow(/invalid length/);
    }
  });

  it('assertEntropy catches constant buffers', () => {
    expect(() => assertEntropy(new Uint8Array(16))).toThrow(/all zeros/);
    expect(() => assertEntropy(new Uint8Array(16).fill(7))).toThrow(/constant byte/);
    expect(() => assertEntropy(secureRandom(16))).not.toThrow();
  });
});

describe('random server pick', () => {
  it('picks from the list', () => {
    const one = pickRandom(ELECTRUM_SEEDS);
    expect(ELECTRUM_SEEDS.map((s) => s.host)).toContain(one.host);
  });

  it('rotate-on-failure eventually changes the pick', () => {
    const first = pickRandom(ELECTRUM_SEEDS);
    let changed = false;
    for (let i = 0; i < 10; i++) {
      if (pickRandom(ELECTRUM_SEEDS, first).host !== first.host) changed = true;
    }
    expect(changed).toBe(true);
  });

  it('single-element list returns that element', () => {
    expect(pickRandom([{ only: 1 }]).only).toBe(1);
  });

  it('seed lists are non-empty and unique', () => {
    expect(ELECTRUM_SEEDS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(ELECTRUM_SEEDS.map((s) => s.host)).size).toBe(ELECTRUM_SEEDS.length);
    expect(new Set(ESPLORA_SEEDS.map((s) => s.id)).size).toBe(ESPLORA_SEEDS.length);
  });

  it('every esplora seed serves every UI network', () => {
    for (const seed of ESPLORA_SEEDS) {
      for (const net of ['mainnet', 'testnet', 'testnet4'] as const) {
        expect(seed.bases[net]).toMatch(/^https:\/\//);
        expect(seed.bases[net]).not.toMatch(/\/$/);
        expect(esploraBaseUrl(seed, net)).toBe(seed.bases[net]);
      }
      // regtest is never public: falls back to the mainnet base instead of
      // crashing (a local esplora is configured manually anyway).
      expect(esploraBaseUrl(seed, 'regtest')).toBe(seed.bases.mainnet);
    }
  });
});

describe('electrum scripthash', () => {
  it('is the reversed sha256 of the script, lowercase hex', () => {
    const script = new Uint8Array(22).fill(0x00);
    const h = electrumScriptHash(script);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    const manual = bytesToHex(sha256(script).slice().reverse());
    expect(h).toBe(manual);
  });
});
