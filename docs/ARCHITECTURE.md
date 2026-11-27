# Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Tauri shell (Rust)  — window, IPC, raw TCP (later)          │
│  src-tauri/        no Bitcoin logic, ever                    │
├──────────────────────────────────────────────────────────────┤
│  UI (React + TS)    screens, state machine, QR               │
│  src/               sees addresses/amounts, never raw keys     │
├──────────────────────────────────────────────────────────────┤
│  CORE (pure TS)     src-core/                                │
│   mnemonic → root → account → addresses                       │
│   utxo set + fee policy + PSBT build/sign/verify             │
│   wallet-file: scrypt + XChaCha20-Poly1305                   │
│   no DOM, no Node APIs, no imports from src/                  │
├──────────────────────────────────────────────────────────────┤
│  NODE LAYER         src-core/node/                           │
│   ChainSource interface: Esplora REST │ Electrum │ Core RPC │
└──────────────────────────────────────────────────────────────┘
```

## Rules that keep this reviewable

1. **Dependencies point downward only.** `src-core` imports nothing from
   `src/`; the UI imports the core; the shell hosts the UI. No cycles.
2. **The core is pure.** No DOM, no fetch-in-module-scope, no globals — so
   the whole wallet is unit-testable in Node and could later run inside a
   worker or even be wrapped for a CLI.
3. **The UI never sees keys.** It calls `session.send(...)`; the seed never
   crosses the UI boundary by type (`WalletSession` exposes only addresses,
   utxo, and send/refresh methods).
4. **The chain layer is an interface.** `ChainSource` implementations differ
   wildly (REST vs Electrum vs Core RPC) but share one contract: they may
   provide history and fee hints, and nothing else.
5. **Money is BigInt.** There is no code path where an amount is a `Number`
   (see `src-core/amount.ts` doc comment — this is the #1 funds-loss bug in
   JavaScript wallet history).

## Send flow (v1)

```
UI (address, amount, fee choice)
  → WalletSession.send()
      → selectCoins (largest-first)
      → buildSendPsbt (RBF sequence, change, dust rules)
      → signPsbt (ECDSA low-S / Schnorr w/ taproot tweak)
      → verifyExtractedTx (fee floor+ceiling, RBF flags)
  → ChainSource.broadcast()
```

The PSBT and signatures never leave the process; only the final hex crosses
the network boundary.

## Taproot notes (the subtle bits)

- Address derivation uses `payments.p2tr({ internalPubkey })`, whose tweak
  runs through our ECC adapter (`src-core/ecc.ts`), pinned to the official
  BIP86 vectors.
- Signing presents the **tweaked output key** as the signer pubkey (bitcoinjs
  matches it against the prevout script) and signs with the **parity-correct
  tweaked private scalar** — `tweakTaprootPrivateKey()` handles the classic
  "odd-y means n − d + t" trap. This is the single most bug-prone line in
  taproot wallets; the test suite pins both parities.

## Hardware wallets (M5 plan)

The send pipeline already produces a PSBT; hardware signing means:

1. build the PSBT as today,
2. hand its base64 to a transport (HWI CLI or a WebHID transport in the shell),
3. verify the returned signatures against the PSBT before finalize/broadcast.

`verifyExtractedTx` is the same safety gate for both software and hardware
signatures — that symmetry is why PSBT was chosen early.
