/**
 * Mnemonic handling (BIP39). Thin wrapper so the rest of the code has one
 * import for seed lifecycle, and so tests can pin the official vectors.
 */
import { HDKey } from '@scure/bip32';
import {
  generateMnemonic,
  mnemonicToSeedSync,
  validateMnemonic,
} from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

export const MNEMONIC_LENGTHS = [12, 15, 18, 21, 24] as const;

/** Create a new 24-word mnemonic (256 bits of OS entropy). */
export function createMnemonic(strength: 128 | 256 = 256): string {
  return generateMnemonic(wordlist, strength);
}

export function isValidMnemonic(phrase: string): boolean {
  return validateMnemonic(normalizeMnemonic(phrase), wordlist);
}

/** BIP39 normalization: NFKD + lowercase + collapse whitespace. */
export function normalizeMnemonic(phrase: string): string {
  return phrase
    .normalize('NFKD')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .join(' ');
}

/** Validate strictly (exact word count, checksum), throw with reason. */
export function assertValidMnemonic(phrase: string): void {
  const normalized = normalizeMnemonic(phrase);
  const words = normalized.split(' ');
  if (!MNEMONIC_LENGTHsIncludes(words.length)) {
    throw new Error(`mnemonic: ${words.length} words (need 12/15/18/21/24)`);
  }
  if (!validateMnemonic(normalized, wordlist)) {
    throw new Error('mnemonic: invalid checksum or unknown word');
  }
}

function MNEMONIC_LENGTHsIncludes(n: number): boolean {
  return (MNEMONIC_LENGTHS as readonly number[]).includes(n);
}

/** BIP39 seed with optional passphrase (the "25th word"). */
export function mnemonicToRoot(phrase: string, passphrase = ''): HDKey {
  assertValidMnemonic(phrase);
  const seed = mnemonicToSeedSync(normalizeMnemonic(phrase), passphrase);
  return HDKey.fromMasterSeed(seed);
}
