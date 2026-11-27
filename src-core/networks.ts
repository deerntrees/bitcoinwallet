/**
 * Network definitions for the wallet.
 *
 * Networks that ship in the UI: mainnet, testnet (testnet3), and testnet4.
 * Regtest is reachable by pointing the chain source at a local node, so the
 * app keeps it out of the public UI but the core supports it (see
 * node/chain-source.ts).
 *
 * testnet4 reuses the testnet key/address parameters: same tb1… bech32 hrp,
 * same WIF and xprv version bytes, same coin_type 1 derivation. Only the
 * chain (and the Esplora base URL) differs, so one WalletNetwork entry with
 * the testnet bitcoinjs params covers it.
 */
import { networks as bitcoinjsNetworks, type Network } from 'bitcoinjs-lib';

export type NetworkId = 'mainnet' | 'testnet' | 'testnet4' | 'regtest';

export interface WalletNetwork {
  id: NetworkId;
  bitcoinjs: Network;
  /** BIP44 coin_type value. */
  coinType: 0 | 1;
  bech32: 'bc' | 'tb' | 'bcrt';
}

export const NETWORKS: Record<NetworkId, WalletNetwork> = {
  mainnet: {
    id: 'mainnet',
    bitcoinjs: bitcoinjsNetworks.bitcoin,
    coinType: 0,
    bech32: 'bc',
  },
  testnet: {
    id: 'testnet',
    bitcoinjs: bitcoinjsNetworks.testnet,
    coinType: 1,
    bech32: 'tb',
  },
  testnet4: {
    id: 'testnet4',
    bitcoinjs: bitcoinjsNetworks.testnet,
    coinType: 1,
    bech32: 'tb',
  },
  regtest: {
    id: 'regtest',
    bitcoinjs: bitcoinjsNetworks.regtest,
    coinType: 1,
    bech32: 'bcrt',
  },
};

export function getNetwork(id: NetworkId): WalletNetwork {
  const net = NETWORKS[id];
  if (!net) throw new Error(`Unknown network: ${id}`);
  return net;
}
