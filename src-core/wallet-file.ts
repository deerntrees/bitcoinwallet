/**
 * Wallet file: encrypted at rest, versioned, self-describing.
 *
 * Format (JSON envelope):
 *   {
 *     "format": "bitcoinwallet",
 *     "version": 1,
 *     "created": "2026-11-28T00:00:00.000Z",
 *     "kdf": { "name": "scrypt", "N": 32768, "r": 8, "p": 1, "salt": "<hex>" },
 *     "aead": "xchacha20poly1305",
 *     "nonce": "<hex 24 bytes>",
 *     "ciphertext": "<hex>"
 *   }
 *
 * Crypto choices:
 *  - KDF: scrypt N=2^15, r=8, p=1 (~32 MiB memory, ~100ms on desktop). This
 *    is a deliberate floor: a stronger machine may raise params, but files
 *    carry their params so old files still open (forward-compatible bump).
 *  - AEAD: XChaCha20-Poly1305, random 192-bit nonce. The nonce is huge so
 *    random nonces never collide in practice; the tag detects any tampering
 *    including a wrong password (no "maybe it worked" states).
 *
 * The plaintext payload (JSON) contains the encrypted secret blob plus public
 * metadata needed to re-sync history without unlocking (see wallet-file.ts
 * header in the docs). Plaintext NEVER contains the mnemonic or private keys.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { secureRandom } from './rng.js';

export const WALLET_FILE_MAGIC = 'bitcoinwallet';
export const WALLET_FILE_VERSION = 1;

export interface KdfParams {
  name: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string; // hex
}

export interface WalletFileEnvelope {
  format: typeof WALLET_FILE_MAGIC;
  version: number;
  created: string;
  kdf: KdfParams;
  aead: 'xchacha20poly1305';
  nonce: string; // hex, 24 bytes
  ciphertext: string; // hex
}

export const DEFAULT_KDF: Omit<KdfParams, 'salt'> = { name: 'scrypt', N: 32768, r: 8, p: 1 };

export class WrongPasswordError extends Error {
  constructor() {
    super('wrong password or corrupted file (authentication tag mismatch)');
    this.name = 'WrongPasswordError';
  }
}

export interface WalletSecret {
  /** BIP39 mnemonic words. */
  mnemonic: string;
  /** BIP39 passphrase (25th word), possibly empty. */
  passphrase: string;
  /** Address type + account index this file was created with. */
  addressType: 'p2wpkh' | 'p2tr';
  account: number;
}

function deriveKey(password: string, kdf: KdfParams): Uint8Array {
  if (kdf.name !== 'scrypt') throw new Error(`unsupported kdf: ${kdf.name as string}`);
  // 64 MiB headroom keeps noble's memory guard from rejecting N=32768,r=8.
  return scrypt(password, hexToBytes(kdf.salt), { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 64 << 20 });
}

export function encryptWalletFile(
  secret: WalletSecret,
  password: string,
  now = new Date(),
): WalletFileEnvelope {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('password: empty');
  }
  const salt = secureRandom(16);
  const nonce = secureRandom(24);
  const kdf: KdfParams = { ...DEFAULT_KDF, salt: bytesToHex(salt) };
  const key = deriveKey(password, kdf);
  const plaintext = new TextEncoder().encode(JSON.stringify(secret));
  const aead = xchacha20poly1305(key, nonce, new Uint8Array(0));
  const ciphertext = aead.encrypt(plaintext);
  return {
    format: WALLET_FILE_MAGIC,
    version: WALLET_FILE_VERSION,
    created: now.toISOString(),
    kdf,
    aead: 'xchacha20poly1305',
    nonce: bytesToHex(nonce),
    ciphertext: bytesToHex(ciphertext),
  };
}

export function decryptWalletFile(
  envelope: unknown,
  password: string,
): { secret: WalletSecret; kdf: KdfParams } {
  if (typeof envelope !== 'object' || envelope === null) {
    throw new Error('wallet file: not a JSON object');
  }
  const env = envelope as Record<string, unknown>;
  if (env.format !== WALLET_FILE_MAGIC) throw new Error('wallet file: bad magic');
  if (typeof env.version !== 'number' || env.version > WALLET_FILE_VERSION) {
    throw new Error(`wallet file: version ${String(env.version)} newer than supported`);
  }
  if (typeof env.nonce !== 'string' || typeof env.ciphertext !== 'string') {
    throw new Error('wallet file: missing encryption fields');
  }
  const kdf = env.kdf as KdfParams;
  const nonce = hexToBytes(env.nonce);
  if (nonce.length !== 24) throw new Error('wallet file: bad nonce length');
  const key = deriveKey(password, kdf);
  const aead = xchacha20poly1305(key, nonce, new Uint8Array(0));
  let plaintext: Uint8Array;
  try {
    plaintext = aead.decrypt(hexToBytes(env.ciphertext));
  } catch {
    throw new WrongPasswordError();
  }
  const secret = JSON.parse(new TextDecoder().decode(plaintext)) as WalletSecret;
  if (typeof secret.mnemonic !== 'string') throw new Error('wallet file: malformed secret');
  return { secret, kdf };
}
