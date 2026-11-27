/**
 * Chain sources: what the wallet asks a node for, and what it must never ask
 * a node for.
 *
 * A chain source may supply: transaction history (utxos, merkle chains,
 * fee hints). A chain source may NOT supply: amounts the user must accept,
 * addresses the user must send to, or anything that changes what a
 * transaction spends. All of those are decided locally from the user's input
 * and the wallet's own derivation state — this is why a lying server can
 * annoy you (wrong balance display) but cannot steal funds (the PSBT is built
 * from your own utxo set, your own fee, and your own destination).
 */
import type { Utxo } from '../tx-builder.js';
import type { FeeEstimates } from '../fees.js';

export type ChainSourceKind = 'esplora' | 'electrum' | 'core-rpc';

export interface WatchTarget {
  script: Uint8Array;
  path: string;
  pubkey: Uint8Array;
}

export interface ChainSource {
  readonly kind: ChainSourceKind;
  readonly id: string;
  getTipHeight(): Promise<number>;
  getFeeEstimates(): Promise<FeeEstimates>;
  listUtxos(targets: WatchTarget[]): Promise<Utxo[]>;
  broadcast(txHex: string): Promise<string>;
  close(): Promise<void> | void;
}

export class ChainSourceError extends Error {
  readonly code: 'network' | 'server' | 'auth' | 'unsupported' | 'tx-rejected';
  constructor(code: ChainSourceError['code'], message: string) {
    super(`${message} (${code})`);
    this.name = 'ChainSourceError';
    this.code = code;
  }
}
