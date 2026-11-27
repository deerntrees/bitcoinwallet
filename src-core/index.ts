/**
 * Public API of the wallet core. Import from here, never from internal paths.
 */
export { initEcc, isXOnlyPoint, xOnlyPointAddTweak } from './ecc.js';
export { NETWORKS, getNetwork, type NetworkId, type WalletNetwork } from './networks.js';
export { secureRandom, assertEntropy, bytesEqual } from './rng.js';
export {
  createMnemonic,
  isValidMnemonic,
  normalizeMnemonic,
  assertValidMnemonic,
  mnemonicToRoot,
} from './mnemonic.js';
export {
  accountKeysFromRoot,
  deriveAddress,
  deriveAddressPublic,
  accountDescriptor,
  electrumScriptHash,
  hash160,
  parseAddress,
  PURPOSE,
  type AddressType,
  type AccountKeys,
  type DerivedAddress,
  type Chain,
  type ParsedScriptType,
} from './addresses.js';
export {
  encryptWalletFile,
  decryptWalletFile,
  WrongPasswordError,
  DEFAULT_KDF,
  WALLET_FILE_MAGIC,
  WALLET_FILE_VERSION,
  type WalletFileEnvelope,
  type WalletSecret,
  type KdfParams,
} from './wallet-file.js';
export {
  buildSendPsbt,
  buildBumpPsbt,
  signPsbt,
  verifyExtractedTx,
  estimateVsize,
  feeFromRate,
  RBF_SEQUENCE,
  DUST_LIMIT,
  type Utxo,
  type Recipient,
  type SendRequest,
  type BuiltPsbt,
  type VerifiedTx,
} from './tx-builder.js';
export {
  parseBtcToSats,
  parseSats,
  formatSatsToBtc,
  formatSatsInteger,
  parseFeeRateSatVb,
  feeForVsize,
  sumOutputs,
  MAX_SATS,
  SATS_PER_BTC,
} from './amount.js';
export {
  sanitizeEstimates,
  estimatesFromMempoolSpace,
  resolveFeeRate,
  FEE_FLOOR_SAT_VB,
  FEE_CEILING_SAT_VB,
  FEE_HURRY_SAT_VB,
  type FeeEstimates,
  type FeeChoice,
} from './fees.js';
export { WalletSession, selectCoins, GAP_LIMIT, type WalletSessionOptions, type AddressBookEntry } from './wallet.js';
export {
  ChainSourceError,
  type ChainSource,
  type ChainSourceKind,
  type WatchTarget,
} from './node/chain-source.js';
export { EsploraChainSource, type EsploraOptions } from './node/esplora.js';
export { ElectrumChainSource, type ElectrumOptions, type ElectrumTransport } from './node/electrum.js';
export { WebSocketTransport, type WebSocketTransportOptions } from './node/electrum-ws.js';
export { CoreRpcChainSource, type CoreRpcOptions } from './node/core-rpc.js';
export {
  ELECTRUM_SEEDS,
  ESPLORA_SEEDS,
  esploraBaseUrl,
  pickRandom,
  type ElectrumServer,
  type EsploraServer,
} from './node/servers.js';
