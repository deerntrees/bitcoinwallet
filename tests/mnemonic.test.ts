import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { createMnemonic, isValidMnemonic, normalizeMnemonic, assertValidMnemonic, mnemonicToRoot } from '../src-core/mnemonic.js';

const TREZOR_VECTOR_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('mnemonic (BIP39)', () => {
  it('validates the official 12-word vector', () => {
    expect(isValidMnemonic(TREZOR_VECTOR_MNEMONIC)).toBe(true);
  });

  it('rejects corrupted checksums', () => {
    const broken = TREZOR_VECTOR_MNEMONIC.replace('about', 'abandon');
    expect(isValidMnemonic(broken)).toBe(false);
    expect(() => assertValidMnemonic(broken)).toThrow(/checksum/);
  });

  it('rejects unknown words and wrong lengths', () => {
    expect(() => assertValidMnemonic('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo')).toThrow();
    expect(() => assertValidMnemonic('abandon abandon abandon')).toThrow(/words/);
  });

  it('normalizes casing and extra whitespace before validating', () => {
    const noisy =
      '  Abandon  abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon ABout  ';
    expect(isValidMnemonic(noisy)).toBe(true);
    expect(normalizeMnemonic(noisy)).toBe(TREZOR_VECTOR_MNEMONIC);
  });

  it('creates and round-trips a fresh 24-word mnemonic', () => {
    const fresh = createMnemonic(256);
    expect(fresh.split(' ')).toHaveLength(24);
    expect(isValidMnemonic(fresh)).toBe(true);
    expect(() => assertValidMnemonic(fresh)).not.toThrow();
  });

  it('BIP39 seed matches the official Trezor vector (passphrase TREZOR)', () => {
    // Source: python-mnemonic vectors.json (english), entropy 000...000
    const seed = mnemonicToSeedSync(TREZOR_VECTOR_MNEMONIC, 'TREZOR');
    expect(Buffer.from(seed).toString('hex')).toBe(
      'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04',
    );
  });

  it('root xprv matches the BIP86 vector (empty passphrase)', () => {
    // Source: BIP86 test vector (same mnemonic, no passphrase)
    const root = mnemonicToRoot(TREZOR_VECTOR_MNEMONIC, '');
    expect(root.privateExtendedKey).toBe(
      'xprv9s21ZrQH143K3GJpoapnV8SFfukcVBSfeCficPSGfubmSFDxo1kuHnLisriDvSnRRuL2Qrg5ggqHKNVpxR86QEC8w35uxmGoggxtQTPvfUu',
    );
  });

  it('root fingerprint from the vector seed is stable', () => {
    const seed = mnemonicToSeedSync(TREZOR_VECTOR_MNEMONIC, '');
    const root = HDKey.fromMasterSeed(seed);
    expect(root.fingerprint).toBeDefined();
    const again = mnemonicToRoot(TREZOR_VECTOR_MNEMONIC, '');
    expect(again.publicExtendedKey).toBe(root.publicExtendedKey);
  });
});
void wordlist;
