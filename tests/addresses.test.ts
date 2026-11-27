import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { accountKeysFromRoot, deriveAddress, accountDescriptor } from '../src-core/addresses.js';
import { NETWORKS } from '../src-core/networks.js';
import { initEcc, xOnlyPointAddTweak } from '../src-core/ecc.js';
import { hexToBytes } from '@noble/hashes/utils.js';

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const root = () => HDKey.fromMasterSeed(mnemonicToSeedSync(MNEMONIC, ''));

describe('address derivation (official BIP vectors)', () => {
  describe('BIP84 (p2wpkh, m/84h/0h/0h)', () => {
    it('account xpub matches the BIP84 vector', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2wpkh');
      expect(keys.xpubAccount.publicExtendedKey).toBe(
        'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
      );
    });

    it('first receive address matches m/84h/0h/0h/0/0', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2wpkh');
      const d = deriveAddress(keys, 'p2wpkh', NETWORKS.mainnet, 0, 0);
      expect(d.address).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
      expect(d.path).toBe("m/84'/0'/0'/0/0");
    });

    it('second receive address matches m/84h/0h/0h/0/1', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2wpkh');
      const d = deriveAddress(keys, 'p2wpkh', NETWORKS.mainnet, 0, 1);
      expect(d.address).toBe('bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g');
    });

    it('first change address matches m/84h/0h/0h/1/0', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2wpkh');
      const d = deriveAddress(keys, 'p2wpkh', NETWORKS.mainnet, 1, 0);
      expect(d.address).toBe('bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
    });

    it('descriptor format is wpkh(<account>/0/*)', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2wpkh');
      const d = accountDescriptor(keys, 'p2wpkh', 0);
      expect(d).toBe(`wpkh(${keys.xpubAccount.publicExtendedKey}/0/*)`);
    });
  });

  describe('BIP86 (p2tr, m/86h/0h/0h)', () => {
    it('account xprv matches the BIP86 vector', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2tr');
      expect(keys.xprvAccount.privateExtendedKey).toBe(
        'xprv9xgqHN7yz9MwCkxsBPN5qetuNdQSUttZNKw1dcYTV4mkaAFiBVGQziHs3NRSWMkCzvgjEe3n9xV8oYywvM8at9yRqyaZVz6TYYhX98VjsUk',
      );
    });

    it('first receive address matches m/86h/0h/0h/0/0', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2tr');
      const d = deriveAddress(keys, 'p2tr', NETWORKS.mainnet, 0, 0);
      expect(d.address).toBe('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr');
      expect(d.path).toBe("m/86'/0'/0'/0/0");
    });

    it('second receive address matches m/86h/0h/0h/0/1', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2tr');
      const d = deriveAddress(keys, 'p2tr', NETWORKS.mainnet, 0, 1);
      expect(d.address).toBe('bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh');
    });

    it('first change address matches m/86h/0h/0h/1/0', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2tr');
      const d = deriveAddress(keys, 'p2tr', NETWORKS.mainnet, 1, 0);
      expect(d.address).toBe('bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7');
    });

    it('x-only internal key matches the BIP86 vector (before tweak)', () => {
      const keys = accountKeysFromRoot(root(), NETWORKS.mainnet, 'p2tr');
      const d = deriveAddress(keys, 'p2tr', NETWORKS.mainnet, 0, 0);
      expect(Buffer.from(d.xOnlyPubkey!).toString('hex')).toBe(
        'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115',
      );
    });
  });
});

describe('taproot ECC adapter (initEccLib backend)', () => {
  it('tweak matches BIP86 internal -> output key vectors', () => {
    initEcc();
    // From the official BIP86 test vectors.
    const vectors: Array<[string, string]> = [
      ['cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115', 'a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c'],
      ['83dfe85a3151d2517290da461fe2815591ef69f2b18a2ce63f01697a8b313145', 'a82f29944d65b86ae6b5e5cc75e294ead6c59391a1edc5e016e3498c67fc7bbb'],
      ['399f1b2f4393f29a18c937859c5dd8a77350103157eb880f02e8c08214277cef', '882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc'],
    ];
    for (const [internalHex, outputHex] of vectors) {
      const tweak = tweakForInternal(internalHex);
      const res = xOnlyPointAddTweak(hexToBytes(internalHex), tweak);
      expect(res).not.toBeNull();
      expect(Buffer.from(res!.xOnlyPubkey).toString('hex')).toBe(outputHex);
    }
  });
});

/**
 * The tweak bitcoinjs computes internally is taggedHash("TapTweak", xOnly).
 * To pin the tweak direction we recompute it with the tagged hash defined
 * by BIP341 and verify our adapter reproduces the official output keys.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';

function tweakForInternal(internalHex: string): Uint8Array {
  const xOnly = hexToBytes(internalHex);
  const tag = sha256(new TextEncoder().encode('TapTweak'));
  const t = sha256(concatBytes(tag, tag, xOnly));
  return t;
}
