# RELEASING — the zero-terminal runbook

Everything below happens in the browser, on github.com. No git, no npm, no
Rust on your machine. You only need the repository contents (from the
starter zip) and a GitHub account.

The one-time rule that matters: the repository name must be `bitcoinwallet`,
because the web build is configured to be served at
`https://deerntrees.github.io/bitcoinwallet/`.

---

## A. One-time setup (≈ 10 minutes, browser only)

1. **Create the repository.**
   github.com → top-right `+` → *New repository*.
   - Owner: you. Name: `bitcoinwallet`. Public.
   - Description: `Bitcoin-only desktop wallet. Keys stay on your machine; nodes are replaceable.`
   - **Leave all three checkboxes OFF** (README / .gitignore / license) — the
     project already contains all three. Ticking them creates files that
     conflict with the upload.
   - *Create repository.*

2. **Upload the project.**
   In your file manager, open the unzipped `bitcoinwallet` folder — the one
   containing `README.md`, `src/`, `src-core/`, … (not its parent). Press
   `Ctrl+H` so hidden files like `.gitignore` appear. Select **everything**
   (`Ctrl+A`), drag it onto the repo's upload area
   (*Add file* → *Upload files*). Dragging the folder contents, not the
   folder itself, keeps files at the right paths.
   - The web uploader takes at most 100 files per commit; this project is
     ~70 files, so it fits in one go. If you ever split it: upload folders
     one by one, `.github` last.
   - **Never** upload `node_modules/`, `src-tauri/target/`, or anything
     ending in `.wallet.json` — the web uploader does not respect
     `.gitignore`, so this is a manual responsibility. Wallet files contain
     your encrypted keys; wallet *backups* belong nowhere public.
   - Commit message: `initial source` → *Commit changes*.

3. **Enable the web build.**
   Repo → *Settings* → *Pages* → *Build and deployment* → Source:
   **GitHub Actions** → Save. (Until this is switched, the site won't
   serve even though the workflow runs.)
   - Repo → *Actions* → *web build* → wait for the first run to go green.
   - Open `https://deerntrees.github.io/bitcoinwallet/` — the wallet UI
     should load. That link is shareable with anyone: visitors just open a
     URL, nothing installed. (Caveat: fine for testnet exploring; for real
     funds use the desktop installers.)

4. **First deposit (proves it all works).**
   On the wallet start screen (testnet4 is the default): *Generate 24 words*
   → continue → in the Receive card copy the `tb1…` address → get free
   coins from a faucet such as `bitcoinfaucet.uo1.net` (paste the address,
   the page solves its own proof-of-work, press send) → back in the wallet
   press **Sync** → the balance appears. You now hold depositable, spendable
   coins in a wallet whose keys exist only in your browser.

5. **Verify CI is green.**
   Repo → *Actions* → *CI*: type-check, the 54 crypto-core tests, dependency
   audit, and a Rust `cargo check` of the shell all run on GitHub's machines
   after every upload. If any job is red, read its log — the fix is usually
   visible in the last lines.

## B. Publishing installers (every release, browser only)

1. Repo → *Releases* → *Draft a new release*.
2. *Choose a tag* → type `v0.1.0` → *Create new tag on publish*.
   The number comes from `src-tauri/tauri.conf.json` (`"version"`): bump
   that field (via the web file editor, pencil icon) before each release,
   and use the same number here — `v` + version.
3. Title: `bitcoinwallet v0.1.0`. Notes: what changed.
4. *Publish release.*
5. The *release installers* workflow now builds, on GitHub's machines:
   - Windows: `bitcoinwallet_0.1.0_x64-setup.exe` and `.msi`
   - macOS: `.dmg` for Apple Silicon and a separate one for Intel
   - Linux: `.AppImage` and `.deb`
   First run: ~20–30 minutes (cold Rust build). Later runs are much faster.
6. When the workflow is green, refresh the release page — the installers
   are attached as assets. That is the download page your users share.

## C. Small day-to-day edits (browser only)

- Any file: open it → pencil icon → edit → *Commit changes*. The web build
  and CI re-run automatically.
- Re-upload / add files: *Add file* → *Upload files* (same caveats as A2).
- New version: bump `version` in `src-tauri/tauri.conf.json` (pencil),
  then repeat section B with the matching tag.

## D. What still deserves a real terminal eventually

The web UI can't do these; when you're ready, the git + gh CLI flow in the
handbook is the grown-up version of the same steps:

- signing releases / code-signing certificates (removes Windows SmartScreen
  and macOS Gatekeeper warnings on other people's machines),
- verified git history (currently every commit says "uploaded by web UI"),
- `scripts/regtest.sh` — the local regnet integration loop.

---

### Pre-release checklist

- [ ] CI green (tests + audit + cargo check)
- [ ] testnet4 smoke on the web build: create → faucet deposit → sync → send
  (the full loop was verified live on 2026-11-27 by `scripts/e2e-deposit.ts`)
- [ ] Electrum/Esplora seed servers alive (procedure in `docs/SECURITY-MODEL.md`)
- [ ] installers from the release run tested on at least one OS you own
- [ ] mainnet still marked "not yet" — it ships when the roadmap says so
