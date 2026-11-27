/**
 * Address derivation and rotation.
 *
 * Supported script types: p2wpkh (BIP84) and p2tr (BIP86). Both are native
 * SegWit; the wallet never creates legacy or wrapped outputs.
 *
 * Address policy (privacy):
 *  - Every "Receive" action hands out the next unused address; the UI must
 *    not hand the same address out twice. Rotation state lives in the wallet
 *    file (see wallet-file.ts) so restarts do not rewind it.
 *  - The BIP44 gap limit (20 unused addresses) is enforced on scan, not on
 *    display: we only ever show an address whose index is < lastUsed + gap.
 */
import { address as bjsAddress, payments } from 'bitcoinjs-lib';
import { HDKey } from '@scure/bip32';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { WalletNetwork } from './networks.js';
import { initEcc } from './ecc.js';

export type AddressType = 'p2wpkh' | 'p2tr';
export type Chain = 0 | 1; // 0 = receive, 1 = change

/** Purpose value for each script type (BIP44/49/84/86). */
export const PURPOSE: Record<AddressType, number> = {
  p2wpkh: 84,
  p2tr: 86,
};

/** SLIP-0132 extended-key version bytes per network + script type. */
export const EXTENDED_KEY_VERSIONS: Record<
  AddressType,
  Record<'mainnet' | 'testnet' | 'testnet4' | 'regtest', { private: number; public: number }>
> = {
  // BIP84 ships zpub/zprv (mainnet) and vpub/vprv (testnet).
  // testnet4 shares testnet's version bytes (same coin_type 1 family).
  p2wpkh: {
    mainnet: { private: 0x04b2430c, public: 0x04b24746 },
    testnet: { private: 0x045f18bc, public: 0x045f1cf6 },
    testnet4: { private: 0x045f18bc, public: 0x045f1cf6 },
    regtest: { private: 0x045f18bc, public: 0x045f1cf6 },
  },
  // BIP86 vectors use plain xpub/xprv (mainnet) and tpub/tprv (testnet).
  p2tr: {
    mainnet: { private: 0x0488ade4, public: 0x0488b21e },
    testnet: { private: 0x04358394, public: 0x043587cf },
    testnet4: { private: 0x04358394, public: 0x043587cf },
    regtest: { private: 0x04358394, public: 0x043587cf },
  },
};

/** Re-serialize an HDKey node with different SLIP-132 version bytes. */
function withVersions(
  node: HDKey,
  versions: { private: number; public: number },
): HDKey {
  // HDKey computes the public key from the private key itself; passing both
  // is rejected by the constructor.
  return new HDKey({
    privateKey: node.privateKey ?? undefined,
    chainCode: node.chainCode ?? undefined,
    depth: node.depth,
    index: node.index,
    parentFingerprint: node.parentFingerprint,
    versions,
  });
}

export interface AccountKeys {
  /** Private account node: m/purpose'/coin'/account' */
  readonly xprvAccount: HDKey;
  /** Watch-only twin of the same node. */
  readonly xpubAccount: HDKey;
  readonly path: string;
}

export function accountKeysFromRoot(
  root: HDKey,
  network: WalletNetwork,
  addressType: AddressType,
  account = 0,
): AccountKeys {
  const purpose = PURPOSE[addressType];
  const path = `m/${purpose}'/${network.coinType}'/${account}'`;
  const plain = root.derive(path);
  const versions = EXTENDED_KEY_VERSIONS[addressType][network.id];
  const xprvAccount = withVersions(plain, versions);
  const xpubAccount = HDKey.fromExtendedKey(xprvAccount.publicExtendedKey, versions);
  return { xprvAccount, xpubAccount, path };
}

export interface DerivedAddress {
  readonly address: string;
  readonly path: string;
  readonly pubkey: Uint8Array; // compressed 33-byte
  /** x-only key for p2tr (32 bytes), equals pubkey[1..33]. */
  readonly xOnlyPubkey: Uint8Array | null;
  readonly scriptPubKey: Uint8Array;
}

export function deriveAddress(
  account: AccountKeys,
  addressType: AddressType,
  network: WalletNetwork,
  chain: Chain,
  index: number,
): DerivedAddress {
  if (!Number.isInteger(index) || index < 0 || index > 0x7fffffff) {
    throw new Error(`deriveAddress: invalid index ${index}`);
  }
  const child = account.xprvAccount.derive(`m/${chain}/${index}`);
  return addressForNode(child, addressType, network, chain, index, account.path);
}

/** Derive a receive/change address from the public account node only. */
export function deriveAddressPublic(
  account: AccountKeys,
  addressType: AddressType,
  network: WalletNetwork,
  chain: Chain,
  index: number,
): DerivedAddress {
  const child = account.xpubAccount.derive(`m/${chain}/${index}`);
  return addressForNode(child, addressType, network, chain, index, account.path);
}

function addressForNode(
  child: HDKey,
  addressType: AddressType,
  network: WalletNetwork,
  chain: Chain,
  index: number,
  accountPath: string,
): DerivedAddress {
  const pubkey = child.publicKey;
  if (!pubkey || pubkey.length !== 33) {
    throw new Error('deriveAddress: missing or malformed public key');
  }
  const path = `${accountPath}/${chain}/${index}`;
  if (addressType === 'p2wpkh') {
    const wpkh = payments.p2wpkh({ pubkey, network: network.bitcoinjs });
    if (!wpkh.address || !wpkh.output) throw new Error('p2wpkh derivation failed');
    return { address: wpkh.address, path, pubkey, xOnlyPubkey: null, scriptPubKey: wpkh.output };
  }
  initEcc();
  const xOnlyPubkey = pubkey.slice(1, 33);
  // p2tr({ internalPubkey }) applies the BIP86 TapTweak itself via our ECC
  // adapter, producing the output key + address.
  const p2trPayment = payments.p2tr({ internalPubkey: xOnlyPubkey, network: network.bitcoinjs });
  if (!p2trPayment.address || !p2trPayment.output) {
    throw new Error('p2tr derivation failed');
  }
  return {
    address: p2trPayment.address,
    path,
    pubkey,
    xOnlyPubkey,
    scriptPubKey: p2trPayment.output,
  };
}

/** Descriptor string for a chain, e.g. `tr(xpub/0/*)` or `wpkh(xpub/0/*)`. */
export function accountDescriptor(
  account: AccountKeys,
  addressType: AddressType,
  chain: Chain,
): string {
  const expr = addressType === 'p2tr' ? 'tr' : 'wpkh';
  const xpub = account.xpubAccount.publicExtendedKey;
  return `${expr}(${xpub}/${chain}/*)`;
}

/** Hash160 used by p2wpkh: RIPEMD160(SHA256(pubkey)). Exposed for tests. */
export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

/** Script hash used by Electrum: SHA256(scriptPubKey) reversed, hex encoded. */
export function electrumScriptHash(scriptPubKey: Uint8Array): string {
  const h = sha256(scriptPubKey);
  let out = '';
  for (let i = h.length - 1; i >= 0; i--) out += h[i]!.toString(16).padStart(2, '0');
  return out;
}

export type ParsedScriptType = 'p2wpkh' | 'p2wsh' | 'p2tr' | 'p2pkh' | 'p2sh';

/**
 * Parse and validate an address for the given network. Returns the output
 * script plus a type classification. bitcoinjs validates the bech32 HRP and
 * base58 version bytes against the network, so wrong-network addresses throw.
 */
export function parseAddress(input: string, network: WalletNetwork): { scriptPubKey: Uint8Array; type: ParsedScriptType } {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > 90) throw new Error('address: empty or too long');
  initEcc(); // bech32 v1 (p2tr) parsing needs the taproot ecc backend
  const scriptPubKey = bjsAddress.toOutputScript(raw, network.bitcoinjs);
  const op = scriptPubKey[0]!;
  if (op === 0x00) {
    // witness v0: 20-byte -> p2wpkh, 32-byte -> p2wsh
    return { scriptPubKey, type: scriptPubKey.length === 22 ? 'p2wpkh' : 'p2wsh' };
  }
  if (op === 0x51) return { scriptPubKey, type: 'p2tr' };
  if (op === 0xa9) return { scriptPubKey, type: 'p2sh' };
  return { scriptPubKey, type: 'p2pkh' };
}
