/**
 * ECC adapter for bitcoinjs-lib v7.
 *
 * bitcoinjs-lib v7 needs a tiny secp256k1 adapter (`initEccLib`) for the two
 * x-only operations used by Taproot (BIP340/BIP341): `isXOnlyPoint` and
 * `xOnlyPointAddTweak`. We implement both on top of @noble/curves, which is
 * audited, so we do not drag in another dependency.
 *
 * Correctness is pinned by tests:
 *  - tests/addresses.test.ts checks the tweak against the official BIP86
 *    vectors (internal_key -> output_key).
 */
import { initEccLib, crypto as bjsCrypto } from 'bitcoinjs-lib';
import { secp256k1 } from '@noble/curves/secp256k1.js';

// In @noble/curves v2 the field parameters live on Point.Fp / Point.Fn.
const Fp = secp256k1.Point.Fp;
const Fn = secp256k1.Point.Fn;
const P = Fp.ORDER as bigint; // field prime p
const N = Fn.ORDER as bigint; // group order n

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
}

function bigintToBytes32BE(n: bigint): Uint8Array {
  if (n < 0n || n >= 1n << 256n) throw new Error('value does not fit in 32 bytes');
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

/**
 * BIP340 liftX: the unique curve point with x-coordinate `x` and even y.
 * Returns null when x is not a valid x-only key (x^3 + 7 not a residue).
 */
function liftX(x: Uint8Array): { x: bigint; y: bigint } | null {
  if (x.length !== 32) return null;
  const xB = bytesToBigIntBE(x);
  if (xB <= 0n || xB >= P) return null;
  const y2 = Fp.create(xB * xB * xB + 7n);
  let y: bigint;
  try {
    y = Fp.sqrt(y2);
  } catch {
    return null; // not a quadratic residue -> invalid x-only key
  }
  if (y % 2n !== 0n) y = P - y; // force even y (BIP340 convention)
  return { x: xB, y };
}

function isXOnlyPoint(p: Uint8Array): boolean {
  return liftX(p) !== null;
}

/**
 * Taproot output tweak: Q = P + int(t)*G.
 * Returns { parity, xOnlyPubkey } or null when the input is not a valid
 * x-only point or the tweak produces the point at infinity.
 */
function xOnlyPointAddTweak(
  p: Uint8Array,
  tweak: Uint8Array,
): { parity: 1 | 0; xOnlyPubkey: Uint8Array } | null {
  if (tweak.length !== 32) return null;
  const lifted = liftX(p);
  if (lifted === null) return null;
  const t = bytesToBigIntBE(tweak);
  if (t === 0n || t >= N) return null;
  try {
    const base = secp256k1.Point.fromAffine(lifted);
    const tweaked = base.add(secp256k1.Point.BASE.multiply(t));
    if (tweaked.equals(secp256k1.Point.ZERO)) return null;
    const { x, y } = tweaked.toAffine();
    return { parity: y % 2n === 0n ? 0 : 1, xOnlyPubkey: bigintToBytes32BE(x) };
  } catch {
    return null;
  }
}

/**
 * Taproot key-path signing helper.
 *
 * Given the internal PRIVATE key and its x-only public key, produce:
 *  - the tweaked private scalar d' = d + t (mod n), adjusted for parity:
 *    if d's compressed pubkey has odd y, the lifted internal point is -dG,
 *    so d' = (n - d) + t instead (the classic taproot parity gotcha);
 *  - the tweaked OUTPUT key Q (32 bytes) the PSBT signer must present.
 */
export function tweakTaprootPrivateKey(
  priv: Uint8Array,
  xOnlyInternal: Uint8Array,
): { tweakedPriv: Uint8Array; outputKey: Uint8Array } {
  const t = tapTweak(xOnlyInternal);
  const tweak = bytesToBigIntBE(t);
  const d = bytesToBigIntBE(priv);
  const pub = secp256k1.getPublicKey(priv, true); // 33B compressed
  const parityOdd = pub[0] === 0x03;
  const effective = parityOdd ? N - d : d; // lifted point = effective*G
  const tweaked = Fn.create(effective + tweak);
  const tweakedPriv = bigintToBytes32BE(tweaked);
  const outputKey = xOnlyPointAddTweak(xOnlyInternal, t)?.xOnlyPubkey;
  if (!outputKey) throw new Error('taproot tweak failed');
  return { tweakedPriv, outputKey };
}

/**
 * Call once at app startup, before any p2tr()/taproot PSBT usage. Idempotent;
 * re-initialization re-verifies and swaps in the same adapter.
 */
export function initEcc(): void {
  initEccLib({ isXOnlyPoint, xOnlyPointAddTweak });
}

/** t = tagged_hash("TapTweak", xOnlyInternal) via bitcoinjs's own crypto. */
function tapTweak(xOnly: Uint8Array): Uint8Array {
  return bjsCrypto.taggedHash('TapTweak' as never, xOnly);
}

export { isXOnlyPoint, xOnlyPointAddTweak };
