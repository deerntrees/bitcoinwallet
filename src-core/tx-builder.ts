/**
 * Transaction construction on PSBT (BIP174, taproot fields per BIP371).
 *
 * Rules baked in:
 *  - RBF: every input gets sequence = 0xfffffffd (BIP125 opt-in) so the user
 *    can always bump a stuck transaction.
 *  - vsize is ESTIMATED before signing and VERIFIED after signing; the fee is
 *    recomputed from the final weight and must stay within tolerance of the
 *    quote ("never pay more than quoted").
 *  - Amounts are BigInt everywhere; fee rates are BigInt sat/vB*100.
 */
import { Psbt, type Network as BjsNetwork, script as bscript } from 'bitcoinjs-lib';
import { HDKey } from '@scure/bip32';
import { hexToBytes } from '@noble/hashes/utils.js';
import { secp256k1, schnorr } from '@noble/curves/secp256k1.js';
import type { AddressType } from './addresses.js';
import { initEcc, tweakTaprootPrivateKey } from './ecc.js';

export interface Utxo {
  txid: string; // hex, display order
  vout: number;
  value: bigint; // sats
  script: Uint8Array; // scriptPubKey
  /** Derivation path of the key that owns this coin (relative to account). */
  path: string; // e.g. "/0/4"
  /** Compressed pubkey (33 bytes). */
  pubkey: Uint8Array;
  height?: number; // undefined for mempool coins
}

export interface Recipient {
  address: string;
  value: bigint;
}

export interface SendRequest {
  utxos: Utxo[];
  recipients: Recipient[];
  /** Fee rate in sat/vB * 100 (e.g. 1250n = 12.50 sat/vB). */
  feeRateHundredths: bigint;
  changeAddress: string;
  network: BjsNetwork;
  addressType: AddressType;
  rbf: boolean;
}

export const RBF_SEQUENCE = 0xfffffffd;
export const DUST_LIMIT = 546n;

export interface BuiltPsbt {
  psbt: Psbt;
  estimatedVsize: number;
  feeSats: bigint;
  inputsTotal: bigint;
  outputsTotal: bigint;
}

export function buildSendPsbt(req: SendRequest): BuiltPsbt {
  initEcc();
  if (req.recipients.length === 0) throw new Error('send: no recipients');
  if (req.recipients.length > 16) throw new Error('send: too many recipients');
  if (req.utxos.length === 0) throw new Error('send: no inputs');
  if (req.feeRateHundredths < 1n) throw new Error('send: fee rate below 0.01 sat/vB');

  const psbt = new Psbt({ network: req.network, maximumFeeRate: 1000 });
  let inputsTotal = 0n;

  for (const u of req.utxos) {
    if (u.value <= 0n) throw new Error('send: zero-value utxo');
    if (!/^[0-9a-f]{64}$/i.test(u.txid)) throw new Error('send: bad txid');
    if (!Number.isInteger(u.vout) || u.vout < 0) throw new Error('send: bad vout');
    if (u.pubkey.length !== 33) throw new Error('send: bad pubkey length');
    inputsTotal += u.value;
    // PSBT input hashes use raw byte order (little-endian), while txid strings
    // are displayed big-endian: reverse.
    const hash = hexToBytes(u.txid).slice().reverse();
    const sequence = req.rbf ? RBF_SEQUENCE : 0xffffffff;
    if (req.addressType === 'p2wpkh') {
      psbt.addInput({
        hash,
        index: u.vout,
        sequence,
        witnessUtxo: { script: u.script, value: u.value },
        bip32Derivation: [
          {
            // Fingerprint of the wallet root; zeros mark "self-issued PSBT"
            // (our own signer trusts its own utxo paths).
            masterFingerprint: new Uint8Array(4),
            path: u.path,
            pubkey: u.pubkey,
          },
        ],
      });
    } else {
      psbt.addInput({
        hash,
        index: u.vout,
        sequence,
        witnessUtxo: { script: u.script, value: u.value },
        tapInternalKey: u.pubkey.slice(1, 33),
      });
    }
  }

  let outputsTotal = 0n;
  for (const r of req.recipients) {
    if (r.value <= 0n) throw new Error('send: zero-value output');
    if (r.value < DUST_LIMIT) throw new Error('send: output below dust limit (546 sats)');
    outputsTotal += r.value;
  }

  const estimatedVsize = estimateVsize(req.utxos.length, req.addressType, req.recipients.length + 1);
  const feeSats = feeFromRate(estimatedVsize, req.feeRateHundredths);
  const change = inputsTotal - outputsTotal - feeSats;
  if (change < 0n) throw new Error('send: inputs cannot cover outputs + fee');

  psbt.addOutputs(req.recipients.map((r) => ({ address: r.address, value: r.value })));
  if (change >= DUST_LIMIT) {
    psbt.addOutput({ address: req.changeAddress, value: change });
  }
  // change < DUST_LIMIT: remainder folds into the fee; the effective fee
  // is reported by verifyExtractedTx after signing.

  return { psbt, estimatedVsize, feeSats, inputsTotal, outputsTotal };
}

/**
 * Sign all inputs with the account node, then finalize.
 * `paths[i]` is the account-relative path ("/0/4") of input i — the wallet
 * always knows it from its own utxo set, so no guessing.
 */
export function signPsbt(
  psbt: Psbt,
  account: HDKey,
  addressType: AddressType,
  paths: string[],
): void {
  initEcc();
  if (paths.length !== psbt.inputCount) {
    throw new Error('sign: paths must cover every input');
  }
  for (let i = 0; i < psbt.inputCount; i++) {
    const node = account.derive(`m${paths[i]!.replace(/^m?/, '')}`);
    const priv = node.privateKey;
    if (!priv) throw new Error('sign: account node is public-only');
    if (addressType === 'p2wpkh') {
      const signer = {
        publicKey: node.publicKey!,
        // bitcoinjs v7 expects the 64-byte compact r||s and DER-encodes it
        // together with the sighash byte itself.
        sign: (hash: Uint8Array): Uint8Array => secp256k1.sign(hash, priv, { lowS: true }),
      };
      psbt.signInput(i, signer as never);
    } else {
      // Taproot key-path: bitcoinjs matches the signer's x-only pubkey
      // against the PREVOUT output key, and the signature must be made with
      // the parity-correct tweaked private scalar.
      const internalKey = node.publicKey!.slice(1, 33);
      const { tweakedPriv, outputKey } = tweakTaprootPrivateKey(priv, internalKey);
      const compressedOutput = new Uint8Array(33);
      compressedOutput[0] = 0x02;
      compressedOutput.set(outputKey, 1);
      const signer = {
        publicKey: compressedOutput,
        signSchnorr: (hash: Uint8Array): Uint8Array => schnorr.sign(hash, tweakedPriv),
      };
      psbt.signTaprootInput(i, signer as never);
    }
  }
  psbt.finalizeAllInputs();
}

/** Taproot key-path: see signPsbt. Kept exported for tests. */
export function schnorrSign(priv: Uint8Array, hash: Uint8Array): Uint8Array {
  return schnorr.sign(hash, priv);
}

/**
 * vsize estimation (conservative, within 1-2 vB of the signed result):
 *  - overhead 10 vB (nVersion 4 + input/output counts 2 + nLockTime 4)
 *  - p2wpkh input 68.25 vB (41 base + 27.25 witness/4)
 *  - p2tr key-path input 57.75 vB (41 base + 16.75 witness/4)
 *  - p2wpkh output 31 vB; p2tr output 43 vB
 */
export function estimateVsize(
  inputCount: number,
  addressType: AddressType,
  outputCount: number,
): number {
  if (inputCount < 1 || inputCount > 1000) throw new Error('vsize: bad input count');
  if (outputCount < 1 || outputCount > 100) throw new Error('vsize: bad output count');
  const inputV = addressType === 'p2wpkh' ? 68.25 : 57.75;
  const outputV = addressType === 'p2wpkh' ? 31 : 43;
  return Math.ceil(10 + inputCount * inputV + outputCount * outputV);
}

/** Absolute fee (sats) for vsize at rate (sat/vB*100), rounded up. */
export function feeFromRate(vsize: number, rateHundredths: bigint): bigint {
  const num = BigInt(Math.ceil(vsize)) * rateHundredths;
  return (num + 99n) / 100n;
}

export interface VerifiedTx {
  txHex: string;
  txid: string;
  feeSats: bigint;
  vsize: number;
  rbf: boolean;
}

/**
 * Final safety gate before broadcast. Checks:
 *  1. fee >= quoted minimum for the FINAL vsize (never pay less than needed),
 *  2. fee <= quote tolerance (never pay more than a couple vB beyond quote),
 *  3. inputs still signal RBF when the send requested it.
 */
export function verifyExtractedTx(
  psbt: Psbt,
  opts: { feeRateHundredths: bigint; rbf: boolean; toleranceVb?: number },
): VerifiedTx {
  const tolerance = opts.toleranceVb ?? 2;
  const tx = psbt.extractTransaction();
  const vsize = tx.virtualSize();
  const fee = psbt.getFee();
  const quotedFloor = feeFromRate(vsize, opts.feeRateHundredths);
  const quotedCeil = feeFromRate(vsize + tolerance, opts.feeRateHundredths);
  if (fee < quotedFloor) {
    throw new Error(`verify: final fee ${fee} sats below quoted floor ${quotedFloor} sats`);
  }
  if (fee > quotedCeil) {
    throw new Error(`verify: final fee ${fee} sats exceeds tolerance (max ${quotedCeil} sats)`);
  }
  const rbf = tx.ins.every((i) => i.sequence === RBF_SEQUENCE);
  if (opts.rbf && !rbf) throw new Error('verify: RBF not signalled but requested');
  return { txHex: tx.toHex(), txid: tx.getId(), feeSats: fee, vsize, rbf };
}

/**
 * Fee-bump (RBF) rebuild: same recipients, higher fee, inputs = original
 * inputs (re-signed) or a new utxo added to pay the fee.
 */
export function buildBumpPsbt(original: {
  txid: string;
  utxos: Utxo[];
  recipients: Recipient[];
  changeAddress: string;
  network: BjsNetwork;
  addressType: AddressType;
  newFeeRateHundredths: bigint;
  extraUtxos?: Utxo[];
}): BuiltPsbt {
  // RBF replace-by-fee requires the new absolute fee to exceed the old one;
  // we rebuild from scratch with the original inputs (their outputs are now
  // spendable again in the mempool view of full-RBF nodes) plus optional
  // extra coins, then re-check conservation in verifyExtractedTx.
  const utxos = [...original.utxos, ...(original.extraUtxos ?? [])];
  return buildSendPsbt({
    utxos,
    recipients: original.recipients,
    feeRateHundredths: original.newFeeRateHundredths,
    changeAddress: original.changeAddress,
    network: original.network,
    addressType: original.addressType,
    rbf: true,
  });
}
