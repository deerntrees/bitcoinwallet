# Security policy

## Reporting a vulnerability

**Do not open a public issue for anything that could lose people money.**

Email: security@bitcoinwallet.example   <!-- replace with a real, monitored address before public release -->

Include: steps to reproduce, affected versions, impact. A proof-of-concept is
welcome but not required. PGP key fingerprint for encrypted reports:
`UPDATE-BEFORE-RELEASE`  <!-- publish the fingerprint in the first release notes -->

## What we consider a vulnerability

- Any path where key material leaves the process or is written in plaintext.
- Any way a remote server (Electrum/Esplora/Core RPC) can influence what a
  signed transaction spends, pays, or is priced at.
- Fee/amount arithmetic that can produce a transaction paying more than the
  quote (e.g. Number-based float math).
- RNG usage that is not the OS CSPRNG.
- Anything that breaks the wallet file's authenticated encryption.

## Handling

- Funds-loss reports: fix window **72 hours**, coordinated disclosure after fix.
- Other issues: 90-day disclosure window.
- Reports are credited in release notes unless you prefer to stay anonymous.

## Out of scope (by design)

- Phishing sites, fake binaries downloaded from unofficial sources — the
  mitigations are reproducible builds, signed releases, and verifiable source.
- Physical attacks on the user's machine.
- Traffic correlation by a global passive adversary (on the roadmap: Tor mode).
