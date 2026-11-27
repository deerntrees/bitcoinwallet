# Contributing to bitcoinwallet

Thanks for wanting to help. This is money software, so the bar is a bit
different from a typical app project.

## Ground rules

1. **Scope is Bitcoin-only.** PRs adding altcoins, exchanges, or "account
   systems" will be closed — respectfully, but closed.
2. **Keys and money paths need a test.** Any PR touching
   `src-core/{mnemonic,addresses,tx-builder,wallet-file,amount,fees}.ts`
   must include or update unit tests. For derivation/crypto, pin to official
   BIP test vectors where they exist (see `tests/`).
3. **BigInt for money.** A PR that turns an amount into a `Number` will be
   rejected on sight.
4. **No new dependencies without justification.** The crypto tree is
   intentionally tiny; every addition widens the supply-chain surface.
5. **Explain like a reviewer.** PRs describe what + why, with the failure
   mode you were worried about.

## Workflow

```bash
npm ci
npm run typecheck   # must pass
npm test            # must pass
```

- Branch off `main`; keep PRs focused (one area per PR).
- Commits: conventional-ish messages, no merges of your own forks.
- For UI changes: screenshots before/after in the PR description.

## Security issues

Do NOT file public issues for vulnerabilities. See `SECURITY.md`.

## Good first issues

Look for the `good-first-issue` label: UI states, docs, the regtest harness,
labeling (BIP329), coin-control table.crypto core files are great too —
just bring tests.
