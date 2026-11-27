import { describe, expect, it } from 'vitest';
import {
  encryptWalletFile,
  decryptWalletFile,
  WrongPasswordError,
  type WalletSecret,
} from '../src-core/wallet-file.js';

const SECRET: WalletSecret = {
  mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  passphrase: '',
  addressType: 'p2tr',
  account: 0,
};

describe('wallet file encryption', () => {
  it('round-trips a secret through encrypt/decrypt', () => {
    const env = encryptWalletFile(SECRET, 'correct horse battery staple');
    const { secret } = decryptWalletFile(env, 'correct horse battery staple');
    expect(secret).toEqual(SECRET);
  });

  it('rejects a wrong password with a typed error (no plaintext leak)', () => {
    const env = encryptWalletFile(SECRET, 'hunter2');
    expect(() => decryptWalletFile(env, 'hunter3')).toThrow(WrongPasswordError);
  });

  it('never stores the mnemonic in the envelope', () => {
    const env = encryptWalletFile(SECRET, 'pw');
    const json = JSON.stringify(env);
    expect(json).not.toContain('abandon');
    expect(env.ciphertext).not.toEqual('');
    expect(env.kdf.salt).toHaveLength(32); // 16 bytes hex
  });

  it('produces a fresh salt and nonce per encryption', () => {
    const a = encryptWalletFile(SECRET, 'pw');
    const b = encryptWalletFile(SECRET, 'pw');
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.nonce).not.toBe(b.nonce);
  });

  it('detects ciphertext tampering (AEAD tag)', () => {
    const env = encryptWalletFile(SECRET, 'pw');
    const flipped = env.ciphertext.slice(0, -2) + (env.ciphertext.endsWith('00') ? '01' : '00');
    expect(() => decryptWalletFile({ ...env, ciphertext: flipped }, 'pw')).toThrow(WrongPasswordError);
  });

  it('refuses empty passwords', () => {
    expect(() => encryptWalletFile(SECRET, '')).toThrow(/empty/);
  });

  it('refuses future versions and foreign formats', () => {
    expect(() => decryptWalletFile({ format: 'other', version: 1 }, 'pw')).toThrow(/bad magic/);
    const env = encryptWalletFile(SECRET, 'pw');
    expect(() => decryptWalletFile({ ...env, version: 99 }, 'pw')).toThrow(/newer/);
  });
});
