# Security model

This document is the contract the code is written against. If code and this
file disagree, that is a bug.

## Threat model: what a malicious server can and cannot do

| Attacker capability | What they could try | Why it fails / what it costs you |
| --- | --- | --- |
| Lies about your balance | Show fake utxo set | Wallet displays wrong balance; **funds untouched**. Cross-check against a second source or your own node. |
| Hides an incoming payment | Not show a utxo | Payment still confirms on-chain; wallet shows it once you check with another node. Not stolen, just invisible at that server. |
| Fake fee estimate | Suggest absurd sat/vB | Fee values are clamped (1–1000 sat/vB) and the final fee is verified against the local quote before broadcast. You approve the fee on screen. |
| Substitute a receive address | They cannot: addresses are derived locally from your seed. Never accepted from the network. | — |
| Corrupt your broadcast | Reject a valid tx | Transaction is still valid; you can broadcast it from any other node. Keep the signed hex. |
| Replay/inject PSBTs | They never see unsigned PSBTs: construction and signing happen in-process. | — |
| Steal keys | Keys never touch the network stack; the chain source interface has no access to the session keys. | — |

**The one thing a bad server can really do: censor and surveil.** It sees
your addresses (privacy leak) and can refuse service. Mitigations: random
server pick per session (rotation), own-node mode (127.0.0.1, zero exposure),
and (roadmap) Tor + Electrum-over-TLS-only.

## Key handling rules

1. Entropy: OS CSPRNG only (`@noble/hashes` randomBytes →
   `crypto.getRandomValues` / `crypto.randomBytes`). `Math.random` is banned;
   CI greps for it.
2. Seed → root → account node lives in `WalletSession` memory only. `lock()`
   drops the node reference; the BIP39 seed bytes themselves are never stored
   (re-derived from the mnemonic on unlock).
3. On disk, the only artifact is the encrypted wallet file:
   `scrypt(N=2^15, r=8, p=1)` → 32-byte key → XChaCha20-Poly1305 with a
   random 192-bit nonce. Tampering = AEAD tag failure = `WrongPasswordError`
   indistinguishable from a wrong password (no oracle for corrupted files).
4. Mnemonic never logged; addresses never logged by default (they are
   personal data). No telemetry, no crash uploads.

## Amount and fee discipline

- All amounts are `BigInt` satoshis. `Number` for money is banned in the core
  (the type system plus tests enforce parse/format round-trips).
- Fee = vsize × rate, both BigInt; `verifyExtractedTx` rejects a final fee
  below the quote floor or more than 2 vB above it.
- vsize is estimated before signing (p2wpkh in 68.25 vB, p2tr key-path in
  57.75 vB, outputs 31/43 vB) and re-measured after signing from the real
  witness — the quoted fee can never be exceeded silently.

## Dependency policy

The crypto surface is intentionally minimal:

| Package | What it does | Audit status |
| --- | --- | --- |
| `bitcoinjs-lib` | PSBT, tx encode/decode, scripts, address | long history, widely reviewed |
| `@scure/bip39`, `@scure/bip32` | BIP39/32 | noble family, audited |
| `@noble/hashes`, `@noble/curves`, `@noble/ciphers` | sha/ripemd/scrypt, secp256k1/schnorr, XChaCha20-Poly1305 | audited (noble audits 2023/2024) |
| `qrcode` | QR rendering | isolated to UI |

Rules: lockfile committed, `npm audit --omit=dev` in CI, updates land via
reviewed PRs (Dependabot grouped), no postinstall scripts, no runtime
downloads of code. Bitcoinjs's ECC backend is our own 30-line adapter pinned
to BIP86 vectors — no native crypto addons.

## Server seed policy

`src-core/node/servers.ts` ships a static seed list (Electrum + Esplora
instances). Before every release: verify each seed still answers a
`server.version`/REST ping; retire dead ones in the same commit that removes
them (never leave a single-server default). Picks are uniform via rejection
sampling — no modulo bias.

## Release checklist (per release)

- [ ] `npm ci && npm run typecheck && npm test` green on the tag
- [ ] server seeds re-verified
- [ ] `npm audit --omit=dev` clean of high+ findings or explicitly waived in notes
- [ ] SHA256SUMS + signed git tag for the release
- [ ] SECURITY.md contact address actually monitored
