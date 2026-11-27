/**
 * Randomness. All randomness comes from the OS CSPRNG via @noble/hashes
 * (`crypto.getRandomValues` in browsers, `crypto.randomBytes` under Node).
 *
 * Rules enforced by this module:
 *  1. `Math.random()` is forbidden anywhere in the wallet. CI greps for it
 *     (see .github/workflows/ci.yml).
 *  2. Every buffer that feeds key material passes a cheap sanity check:
 *     it must not be all zeros and must not repeat a single byte for all
 *     positions. This catches gross RNG failure, not statistical weakness.
 */
import { randomBytes } from '@noble/hashes/utils.js';

export function secureRandom(length: number): Uint8Array {
  if (!Number.isInteger(length) || length <= 0 || length > 1024) {
    throw new Error(`secureRandom: invalid length ${length}`);
  }
  const bytes = randomBytes(length);
  assertEntropy(bytes);
  return bytes;
}

/** Cheap failure detector for RNG output. Throws, never returns a value. */
export function assertEntropy(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new Error('assertEntropy: empty buffer');
  let allZero = true;
  let allSame = true;
  const first = bytes[0]!;
  for (const b of bytes) {
    if (b !== 0) allZero = false;
    if (b !== first) allSame = false;
    if (!allZero && !allSame) return;
  }
  if (allZero) throw new Error('assertEntropy: buffer is all zeros — RNG failure');
  if (allSame && bytes.length > 1) {
    throw new Error('assertEntropy: constant byte repeated — RNG failure');
  }
}

/** Constant-time-ish comparison, used for nonces and ids in tests. */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
