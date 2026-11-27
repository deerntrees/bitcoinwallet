# bitcoinwallet

An open-source, **Bitcoin-only** desktop wallet. Not a brand, not a company — a
tool. Keys are created on your machine, stay on your machine, and are encrypted
at rest with a password you choose. The wallet talks to **your own node** or a
**random public one** — a server can show you a wrong balance at worst; it
cannot spend, redirect, or reprice anything you sign.

> Status: **scaffold (v0.1)**. The crypto core is implemented and pinned to
> official BIP test vectors (BIP39/BIP84/BIP86, PSBT send pipeline for
> p2wpkh + taproot). The desktop shell and hardware-wallet PSBT flow are the
> next milestones — see the roadmap in `docs/SECURITY-MODEL.md`.
> **Do not put real mainnet funds in unreleased software.**

## Get the app

Two ways to run it, no build tools required:

- **Installers** — grab the file for your OS from the
  [Releases](../../releases) page: Windows `…-setup.exe` / `.msi`,
  macOS `.dmg` (Apple Silicon and Intel builds), Linux `.AppImage` / `.deb`.
  They are built automatically from the source you see here.
- **In the browser** — if GitHub Pages is enabled (see
  [docs/RELEASING.md](docs/RELEASING.md)), the wallet also runs at
  <https://deerntrees.github.io/bitcoinwallet/> with nothing installed.

A note on the browser build: it is the same code, keys included, running
locally in the page — but the *page itself* is fetched from a server each
visit, so a compromised host could serve you modified code. Fine for trying
it out on testnet; use the desktop installer for anything you care about.

## Networks — deposits work out of the box

The wallet boots on **testnet4** (the 2025+ testnet, reset-free, with
working free faucets): create a wallet, copy the address, get coins from a
faucet (e.g. `bitcoinfaucet.uo1.net`), hit Sync — the coins are there, and
you can spend them. Mainnet and the older testnet3 are one click away in
the start screen.

Verified end-to-end on 2026-11-27 with this exact code
(`scripts/e2e-deposit.ts`): fresh wallet → faucet deposit (61 000 sats) →
sync shows the balance → self-spend broadcast (taproot, RBF, custom fee) →
final balance reconciled to the satoshi.

## Why this exists

Most wallets quietly decide things for you: which server to trust, what fee
to pay, which UTXOs to spend. This project's contract is the opposite:

- **Bitcoin-only.** No altcoins, no swaps, no accounts, no KYC — one protocol,
  done carefully.
- **Keys never leave.** Seed and private keys live in process memory only,
  zeroized on lock, and are stored only as an AEAD-encrypted file
  (XChaCha20-Poly1305, scrypt-derived key).
- **Servers are untrusted by design.** See `docs/SECURITY-MODEL.md` for the
  full "what a malicious server can and cannot do" table.
- **Fees are yours.** Fee presets come from the connected node, but a custom
  sat/vB rate is always one click away, and the final fee is verified against
  the quote before broadcast.
- **RBF everywhere.** Every spend signals replace-by-fee so you are never
  stuck. Bumping is a first-class action.
- **Address rotation.** Every receive hands out a fresh address (gap-limited
  scan against your own derivation, BIP44-style).

## Feature map

| Area | Status |
| --- | --- |
| BIP39 mnemonic (create/restore/passphrase) | done, vector-tested |
| BIP84 (p2wpkh) + BIP86 (taproot) addresses | done, vector-tested |
| Address rotation + gap limit | done (core) |
| Encrypted wallet file (scrypt + XChaCha20-Poly1305) | done, tamper-tested |
| PSBT send pipeline (build → sign → verify) | done, p2wpkh + p2tr |
| Fee policy: presets + custom sat/vB + sanity caps | done |
| RBF signing + bump helper | done (core API) |
| Networks: mainnet / testnet3 / testnet4 selector | done |
| Public nodes per network (mempool.space, blockstream.info) | done, live-verified 2026-11 |
| End-to-end: faucet deposit → balance → send → broadcast | live-verified on testnet4 |
| Own node: Bitcoin Core JSON-RPC (watch-only) | implemented, needs regtest run |
| Random public node: Electrum protocol (WS) | implemented, needs live run |
| Hardware wallet PSBT signing | roadmap (M5) |
| Tauri desktop shell | basic |
| UI (React + TS) | basic |

## Build

```bash
npm install
npm run test          # runs the crypto-core suite (no network)
npm run dev           # pure browser UI (Esplora mode) at localhost:5173
```

For the desktop shell you need Rust and Tauri v2 prerequisites:

```bash
npm run dev:tauri     # desktop app in dev mode
npm run build:tauri   # bundled desktop binaries
```

All three OS installers are normally built by
[.github/workflows/release.yml](.github/workflows/release.yml) on GitHub's
computers — see [docs/RELEASING.md](docs/RELEASING.md) for the zero-terminal
publishing runbook.

A regtest harness (Bitcoin Core in Docker, funded test wallet loop) is
included: `npm run regtest:up` → see `scripts/regtest.sh`.

## Repository layout

```
src-core/      the wallet library: no DOM, no Node APIs, fully unit-tested
  ├ ecc.ts        taproot ECC adapter for bitcoinjs-lib (BIP86-pinned)
  ├ mnemonic.ts   BIP39 create/validate/derive-root
  ├ addresses.ts  BIP84/BIP86 derivation, rotation, parse/validate
  ├ wallet-file.ts scrypt + XChaCha20-Poly1305 encrypted wallet envelope
  ├ tx-builder.ts PSBT build/sign/verify + RBF + fee guards
  ├ wallet.ts     WalletSession: unlock → rotate/refresh/send → lock
  ├ amount.ts     BigInt satoshis discipline (no Number anywhere)
  ├ fees.ts       fee policy: presets, custom rates, clamps
  └ node/         chain sources: Esplora REST, Electrum (WS), Bitcoin Core RPC
src/          React UI (screens, state machine, honest error handling)
src-tauri/    Rust shell (window, later: raw TCP transport for Electrum)
tests/        vitest suite pinned to official BIP test vectors
docs/         SECURITY-MODEL.md, ARCHITECTURE.md
scripts/      regtest.sh (dockerized Bitcoin Core harness)
              e2e-deposit.ts (live testnet4 loop: faucet deposit → sync → send)
```

## Security disclosures

See `SECURITY.md`. Short version: report privately to the address in that
file; fixes ship fast; disclosure happens after a fix window. Funds-loss bugs
take absolute priority.

## License

MIT — see `LICENSE`. This project is free software forever.
