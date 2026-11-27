/**
 * Wallet session: ties keys + addresses + chain source together.
 *
 * Lifetime: unlock() -> usable -> lock() (node dropped, seed unreachable).
 * The session keeps ONLY what it needs in memory: the account node, the
 * rotation counter, and the utxo cache. It never logs keys or addresses.
 */
import { HDKey } from '@scure/bip32';
import {
  accountKeysFromRoot,
  deriveAddress,
  type AccountKeys,
  type AddressType,
  type Chain,
  type DerivedAddress,
} from './addresses.js';
import { mnemonicToRoot } from './mnemonic.js';
import type { WalletNetwork } from './networks.js';
import type { ChainSource, WatchTarget } from './node/chain-source.js';
import type { Utxo, Recipient } from './tx-builder.js';
import { buildSendPsbt, signPsbt, verifyExtractedTx, estimateVsize, feeFromRate } from './tx-builder.js';
import type { FeeChoice, FeeEstimates } from './fees.js';
import { resolveFeeRate } from './fees.js';

export const GAP_LIMIT = 20;

export interface WalletSessionOptions {
  mnemonic: string;
  passphrase: string;
  network: WalletNetwork;
  addressType: AddressType;
  account?: number;
}

export interface AddressBookEntry extends DerivedAddress {
  chain: Chain;
  index: number;
}

export class WalletSession {
  readonly network: WalletNetwork;
  readonly addressType: AddressType;
  readonly account: number;
  private accountNode: HDKey | null = null;
  private readonly mnemonic: string;
  private readonly passphrase: string;
  private nextReceiveIndex = 0;
  private utxoCache: Utxo[] = [];
  private keysView: AccountKeys | null = null;

  constructor(opts: WalletSessionOptions) {
    this.mnemonic = opts.mnemonic;
    this.passphrase = opts.passphrase;
    this.network = opts.network;
    this.addressType = opts.addressType;
    this.account = opts.account ?? 0;
  }

  /** Unlock: derive the account node. Call lock() when the user locks. */
  unlock(): AccountKeys {
    if (this.keysView) return this.keysView;
    const root = mnemonicToRoot(this.mnemonic, this.passphrase);
    this.keysView = accountKeysFromRoot(root, this.network, this.addressType, this.account);
    this.accountNode = this.keysView.xprvAccount;
    return this.keysView;
  }

  /** Lock: drop the account node so subsequent sends throw. */
  lock(): void {
    this.accountNode = null;
    this.keysView = null;
  }

  isUnlocked(): boolean {
    return this.accountNode !== null;
  }

  private keys(): AccountKeys {
    if (!this.keysView) throw new Error('wallet: locked');
    return this.keysView;
  }

  /** Next unused receive address. ROTATES: never repeats an index. */
  nextReceiveAddress(): AddressBookEntry {
    this.requireUnlocked();
    const keys = this.keys();
    const index = this.nextReceiveIndex;
    const derived = deriveAddress(keys, this.addressType, this.network, 0, index);
    this.nextReceiveIndex = index + 1;
    return { ...derived, chain: 0, index };
  }

  /** Refresh wallet state against the chain source. */
  async refresh(chain: ChainSource): Promise<{ balanceSats: bigint; utxos: Utxo[]; tip: number }> {
    this.requireUnlocked();
    const keys = this.keys();
    const targets: (WatchTarget & { address: string })[] = [];
    const windowEnd = this.nextReceiveIndex + GAP_LIMIT;
    for (const ch of [0, 1] as const) {
      for (let i = 0; i < windowEnd; i++) {
        const d = deriveAddress(keys, this.addressType, this.network, ch, i);
        targets.push({
          script: d.scriptPubKey,
          path: `/${ch}/${i}`,
          pubkey: d.pubkey,
          address: d.address,
        });
      }
    }
    const [utxos, tip] = await Promise.all([chain.listUtxos(targets), chain.getTipHeight()]);
    this.utxoCache = utxos;
    const balance = utxos.reduce((a, u) => a + u.value, 0n);
    return { balanceSats: balance, utxos, tip };
  }

  get utxos(): Utxo[] {
    return this.utxoCache;
  }

  get balanceSats(): bigint {
    return this.utxoCache.reduce((a, u) => a + u.value, 0n);
  }

  /** Full send pipeline: select coins, build PSBT, sign, verify. */
  async send(
    chain: ChainSource,
    recipients: Recipient[],
    fee: FeeChoice,
    estimates: FeeEstimates,
    opts: { rbf?: boolean } = {},
  ): Promise<{ txid: string; txHex: string; feeSats: bigint; vsize: number }> {
    this.requireUnlocked();
    const keys = this.keys();
    const rate = resolveFeeRate(fee, estimates);
    const rbf = opts.rbf ?? true;
    if (this.utxoCache.length === 0) {
      await this.refresh(chain);
    }
    const coins = selectCoins(this.utxoCache, recipients, rate, this.addressType);
    const changeAddress = this.deriveChangeAddress(coins.maxUsedChangeIndex);
    const built = buildSendPsbt({
      utxos: coins.selected,
      recipients,
      feeRateHundredths: rate,
      changeAddress,
      network: this.network.bitcoinjs,
      addressType: this.addressType,
      rbf,
    });
    signPsbt(built.psbt, keys.xprvAccount, this.addressType, coins.selected.map((u) => u.path));
    const verified = verifyExtractedTx(built.psbt, { feeRateHundredths: rate, rbf });
    return { txid: verified.txid, txHex: verified.txHex, feeSats: verified.feeSats, vsize: verified.vsize };
  }

  private deriveChangeAddress(maxUsedChangeIndex: number): string {
    const keys = this.keys();
    const d = deriveAddress(keys, this.addressType, this.network, 1, maxUsedChangeIndex + 1);
    return d.address;
  }

  private requireUnlocked(): void {
    if (!this.accountNode) throw new Error('wallet: locked — unlock() first');
  }
}

/** Coin selection: largest-first until target + fee + dust headroom is covered. */
export function selectCoins(
  utxos: Utxo[],
  recipients: Recipient[],
  rateHundredths: bigint,
  addressType: AddressType,
): { selected: Utxo[]; feeSats: bigint; maxUsedChangeIndex: number } {
  const target = recipients.reduce((a, r) => a + r.value, 0n);
  const sorted = [...utxos].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const chosen: Utxo[] = [];
  let chosenSum = 0n;
  for (const u of sorted) {
    chosen.push(u);
    chosenSum += u.value;
    const est = estimateVsize(chosen.length, addressType, recipients.length + 1);
    const fee = feeFromRate(est, rateHundredths);
    if (chosenSum >= target + fee + 546n) {
      return { selected: chosen, feeSats: fee, maxUsedChangeIndex: maxChangeIndex(chosen) };
    }
  }
  throw new Error('coin selection: insufficient funds');
}

function maxChangeIndex(utxos: Utxo[]): number {
  let max = -1;
  for (const u of utxos) {
    const m = /^\/1\/([0-9]+)$/.exec(u.path);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}
