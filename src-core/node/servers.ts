/**
 * Default server seeds and the random-pick policy.
 *
 * POLICY:
 *  - "Own node" mode is the recommended default and talks to 127.0.0.1 only.
 *  - "Random public node" mode: on every fresh session we pick ONE server,
 *    chosen uniformly at random from the seed list below. Randomizing the
 *    pick spreads your address-set across servers instead of profiling you
 *    against a single one, and a dead server just triggers a re-roll.
 *  - Seeds are static: verify they are alive before every release
 *    (docs/SECURITY-MODEL.md has the check procedure). A dead seed degrades
 *    to "try the next one", never to a hard-coded monopoly.
 */
import { randomBytes } from '@noble/hashes/utils.js';

export interface ElectrumServer {
  host: string;
  /** SSL port (993-style TLS wrap for the classic Electrum TCP protocol). */
  sslPort: number;
  /** WebSocket port if the server also speaks Electrum over WS. */
  wsPort?: number;
  hoster: string;
}

export interface EsploraServer {
  id: string;
  /** REST base per network, no trailing slash. Public instances publish
   * mainnet at /api and testnets at /testnet/api, /testnet4/api. */
  bases: Record<'mainnet' | 'testnet' | 'testnet4', string>;
  hoster: string;
}

/**
 * Electrum seeds. The sslPort is the classic TCP+TLS port (50002). Over the
 * WebSocket transport use `wsPort` when the hoster publishes one.
 */
export const ELECTRUM_SEEDS: ElectrumServer[] = [
  { host: 'electrum.blockstream.info', sslPort: 50002, wsPort: 50004, hoster: 'Blockstream' },
  { host: 'electrum.emzy.de', sslPort: 50002, hoster: 'emzy' },
  { host: 'b.1209k.com', sslPort: 50002, hoster: '1209k' },
  { host: 'electrum.bitaroo.net', sslPort: 50002, hoster: 'Bitaroo' },
];

/** Esplora seeds for REST mode (CORS-friendly public instances, all verified
 * live and CORS-open on 2026-11-27; re-verify before every release — see
 * docs/SECURITY-MODEL.md). */
export const ESPLORA_SEEDS: EsploraServer[] = [
  {
    id: 'mempool.space',
    bases: {
      mainnet: 'https://mempool.space/api',
      testnet: 'https://mempool.space/testnet/api',
      testnet4: 'https://mempool.space/testnet4/api',
    },
    hoster: 'mempool.space',
  },
  {
    id: 'blockstream.info',
    bases: {
      mainnet: 'https://blockstream.info/api',
      testnet: 'https://blockstream.info/testnet/api',
      testnet4: 'https://blockstream.info/testnet4/api',
    },
    hoster: 'Blockstream',
  },
];

/** Base URL a seed serves a given network on. Unknown ids fall back to the
 * mainnet base so a future seed without testnet bases never crashes the app —
 * it just answers "no coins" for that network. */
export function esploraBaseUrl(seed: EsploraServer, networkId: 'mainnet' | 'testnet' | 'testnet4' | 'regtest'): string {
  const bases = seed.bases as Record<string, string>;
  return bases[networkId] ?? seed.bases.mainnet;
}

/**
 * Uniform random pick via rejection sampling (no modulo bias).
 * `avoid` enables rotate-on-failure.
 */
export function pickRandom<T>(list: T[], avoid?: T): T {
  if (list.length === 0) throw new Error('pickRandom: empty list');
  if (list.length === 1) return list[0]!;
  for (let attempt = 0; attempt < 32; attempt++) {
    const idx = randomIndex(list.length);
    const chosen = list[idx]!;
    if (avoid === undefined || chosen !== avoid) return chosen;
  }
  // Fallback (only if `avoid` somehow kept winning): walk the list.
  return list.find((x) => x !== avoid) ?? list[0]!;
}

/** Unbiased random integer in [0, n) from the OS CSPRNG. */
function randomIndex(n: number): number {
  if (!Number.isInteger(n) || n <= 0) throw new Error('randomIndex: bad n');
  // 4 bytes of entropy; reject values that would skew modulo bias.
  const range = 0x1_0000_0000;
  const limit = range - (range % n);
  for (let i = 0; i < 16; i++) {
    const b = randomBytes(4);
    const v = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    if (v < limit) return v % n;
  }
  return 0; // unreachable in practice (16 straight rejections ~ 2^-96)
}
