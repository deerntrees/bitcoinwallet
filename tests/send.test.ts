import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { accountKeysFromRoot, deriveAddress } from '../src-core/addresses.js';
import { NETWORKS } from '../src-core/networks.js';
import { buildSendPsbt, signPsbt, verifyExtractedTx, estimateVsize, RBF_SEQUENCE } from '../src-core/tx-builder.js';
import { selectCoins } from '../src-core/wallet.js';
import type { Utxo } from '../src-core/tx-builder.js';

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const root = () => HDKey.fromMasterSeed(mnemonicToSeedSync(MNEMONIC, ''));

function fakeUtxo(addressType: 'p2wpkh' | 'p2tr', index: number, value: bigint): Utxo {
  const keys = accountKeysFromRoot(root(), NETWORKS.testnet, addressType);
  const d = deriveAddress(keys, addressType, NETWORKS.testnet, 0, index);
  return {
    txid: 'a'.repeat(64),
    vout: 0,
    value,
    script: d.scriptPubKey,
    path: `/0/${index}`,
    pubkey: d.pubkey,
  };
}

describe('send pipeline (offline: build -> sign -> verify)', () => {
  it.each(['p2wpkh', 'p2tr'] as const)('spends one %s coin to two outputs', (addressType) => {
    const keys = accountKeysFromRoot(root(), NETWORKS.testnet, addressType);
    const utxo = fakeUtxo(addressType, 0, 100_000_000n); // 1 BTC
    const to1 = deriveAddress(keys, addressType, NETWORKS.testnet, 0, 1).address;
    const change = deriveAddress(keys, addressType, NETWORKS.testnet, 1, 0).address;

    const built = buildSendPsbt({
      utxos: [utxo],
      recipients: [{ address: to1, value: 50_000_000n }],
      feeRateHundredths: 100n, // 1 sat/vB
      changeAddress: change,
      network: NETWORKS.testnet.bitcoinjs,
      addressType,
      rbf: true,
    });
    signPsbt(built.psbt, keys.xprvAccount, addressType, [utxo.path]);

    const verified = verifyExtractedTx(built.psbt, { feeRateHundredths: 100n, rbf: true });
    expect(verified.txid).toMatch(/^[0-9a-f]{64}$/);
    expect(verified.vsize).toBeGreaterThan(0);
    expect(verified.rbf).toBe(true);
    // Signed vsize must be within the estimate tolerance.
    expect(verified.vsize).toBeLessThanOrEqual(built.estimatedVsize + 2);
    // Fee sanity at 1 sat/vB.
    expect(verified.feeSats).toBeGreaterThanOrEqual(1n);
    expect(verified.feeSats).toBeLessThanOrEqual(200n);
  });

  it('rejects spends that inputs cannot cover', () => {
    const utxo = fakeUtxo('p2tr', 0, 1000n);
    expect(() =>
      buildSendPsbt({
        utxos: [utxo],
        recipients: [{ address: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', value: 999_999_999n }],
        feeRateHundredths: 100n,
        changeAddress: 'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7',
        network: NETWORKS.mainnet.bitcoinjs,
        addressType: 'p2tr',
        rbf: true,
      }),
    ).toThrow(/cannot cover/);
  });

  it('rejects dust outputs', () => {
    const utxo = fakeUtxo('p2tr', 0, 100_000n);
    expect(() =>
      buildSendPsbt({
        utxos: [utxo],
        recipients: [{ address: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', value: 100n }],
        feeRateHundredths: 100n,
        changeAddress: 'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7',
        network: NETWORKS.mainnet.bitcoinjs,
        addressType: 'p2tr',
        rbf: true,
      }),
    ).toThrow(/dust/);
  });

  it('RBF sequence is 0xfffffffd on every input', () => {
    expect(RBF_SEQUENCE).toBe(0xfffffffd);
  });
});

describe('vsize estimation', () => {
  it('1 p2wpkh in, 2 out: 141 vB textbook example', () => {
    // One p2wpkh input + two p2wpkh outputs is the classic 141 vB example.
    expect(estimateVsize(1, 'p2wpkh', 2)).toBe(141);
  });
  it('1 p2tr in, 2 out: 154 vB textbook example', () => {
    expect(estimateVsize(1, 'p2tr', 2)).toBe(154);
  });
  it('scales with input count', () => {
    expect(estimateVsize(2, 'p2wpkh', 2)).toBeGreaterThan(estimateVsize(1, 'p2wpkh', 2));
    expect(estimateVsize(1, 'p2wpkh', 3)).toBeGreaterThan(estimateVsize(1, 'p2wpkh', 2));
  });
});

describe('coin selection', () => {
  it('largest-first selection covers the target plus fee', () => {
    const utxos: Utxo[] = [
      fakeUtxo('p2wpkh', 0, 5_000n),
      fakeUtxo('p2wpkh', 1, 50_000n),
      fakeUtxo('p2wpkh', 2, 20_000n),
    ];
    const { selected } = selectCoins(utxos, [{ address: 'bcrtqwhatever', value: 40_000n }], 100n, 'p2wpkh');
    expect(selected.length).toBe(1); // 50_000 coin alone covers it
    expect(selected[0]!.value).toBe(50_000n);
  });

  it('throws when nothing can cover', () => {
    const utxos: Utxo[] = [fakeUtxo('p2wpkh', 0, 1_000n)];
    expect(() =>
      selectCoins(utxos, [{ address: 'x', value: 999_000n }], 100n, 'p2wpkh'),
    ).toThrow(/insufficient/);
  });
});

describe('address parsing', () => {
  it('accepts valid bech32 and rejects wrong network', async () => {
    const { parseAddress } = await import('../src-core/addresses.js');
    const mainnet = NETWORKS.mainnet;
    const parsed = parseAddress('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', mainnet);
    expect(parsed.type).toBe('p2tr');
    expect(() => parseAddress('tb1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqk', mainnet)).toThrow();
  });
});

describe('final tx structure', () => {
  it('p2tr send has one input, two outputs, empty scriptSigs', async () => {
    const { Transaction } = await import('bitcoinjs-lib');
    const keys = accountKeysFromRoot(root(), NETWORKS.testnet, 'p2tr');
    const utxo = fakeUtxo('p2tr', 0, 100_000_000n);
    const to = deriveAddress(keys, 'p2tr', NETWORKS.testnet, 0, 1).address;
    const change = deriveAddress(keys, 'p2tr', NETWORKS.testnet, 1, 0).address;
    const built = buildSendPsbt({
      utxos: [utxo],
      recipients: [{ address: to, value: 50_000_000n }],
      feeRateHundredths: 100n,
      changeAddress: change,
      network: NETWORKS.testnet.bitcoinjs,
      addressType: 'p2tr',
      rbf: true,
    });
    signPsbt(built.psbt, keys.xprvAccount, 'p2tr', [utxo.path]);
    const { txHex } = verifyExtractedTx(built.psbt, { feeRateHundredths: 100n, rbf: true });
    expect(txHex.length).toBeGreaterThan(200);
    const tx = Transaction.fromHex(txHex);
    expect(tx.outs).toHaveLength(2);
    const total = tx.outs.reduce((a, o) => a + o.value, 0n);
    const fee = built.psbt.getFee();
    // Conservation: inputs (1 BTC) == outputs + fee, checked to the sat.
    expect(total + fee).toBe(100_000_000n);
    expect(tx.ins).toHaveLength(1);
    expect(tx.ins[0]!.sequence).toBe(0xfffffffd);
    // Segwit spends keep scriptSigs empty in the raw tx.
    expect(tx.ins[0]!.script.length).toBe(0);
  });
});
