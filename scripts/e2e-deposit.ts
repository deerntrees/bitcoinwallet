/**
 * End-to-end deposit + send proof against the REAL testnet4 chain,
 * using the wallet's own src-core code paths (the exact ones the UI calls).
 *
 * Steps:
 *   1. fresh mnemonic -> WalletSession (testnet4, p2tr) -> receive address
 *   2. solve the bitcoinfaucet.uo1.net ALTCHA proof-of-work, POST a drip
 *   3. poll session.refresh() until the deposit shows (Esplora, testnet4)
 *   4. self-spend a part of it back to a fresh own address and broadcast
 *   5. re-sync and report the final state
 *
 * Run: npx vite-node scripts-deposit/deposit-check.ts   (from the repo dir)
 */
import { createHash } from 'node:crypto';
import {
  createMnemonic,
  WalletSession,
  getNetwork,
  EsploraChainSource,
  esploraBaseUrl,
  ESPLORA_SEEDS,
  pickRandom,
  type FeeEstimates,
} from '../src-core/index.js';

const FAUCET = 'https://bitcoinfaucet.uo1.net';
const AMOUNT = '0.00061'; // faucet default
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function hex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** ALTCHA PoW: find n where sha256(salt + str(n)) == challenge. */
function solveAltcha(salt: string, challenge: string, max: number): number | null {
  for (let n = 0; n <= max; n++) {
    if (hex(createHash('sha256').update(salt + n).digest()) === challenge) return n;
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  // 1. wallet + address, exactly like the UI's default (testnet4, p2tr).
  const mnemonic = createMnemonic(256);
  const session = new WalletSession({
    mnemonic,
    passphrase: '',
    network: getNetwork('testnet4'),
    addressType: 'p2tr',
  });
  session.unlock();
  const entry = session.nextReceiveAddress();
  console.log('[1] address:', entry.address, 'path', entry.path);

  // chain source: same as the UI default (random-esplora on testnet4)
  const seed = pickRandom(ESPLORA_SEEDS);
  const chain = new EsploraChainSource({ id: seed.id, baseUrl: esploraBaseUrl(seed, 'testnet4') });
  console.log('[2] node:  ', seed.id, 'at', esploraBaseUrl(seed, 'testnet4'));

  // 2. faucet: fetch page, solve PoW, POST drip
  const page = await (await fetch(FAUCET, { headers: { 'user-agent': UA } })).text();
  const m = page.match(/challengejson="([^"]*)"/);
  if (!m) throw new Error('faucet: challengejson not found');
  const attr = m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const ch = JSON.parse(attr) as { algorithm: string; challenge: string; salt: string; signature: string; maxnumber: number };
  const t0 = Date.now();
  const n = solveAltcha(ch.salt, ch.challenge, ch.maxnumber);
  if (n === null) throw new Error('faucet: PoW unsolved');
  console.log(`[3] pow:    solved n=${n} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const payload = Buffer.from(
    JSON.stringify({ algorithm: ch.algorithm, challenge: ch.challenge, number: n, salt: ch.salt, signature: ch.signature, took: Date.now() - t0 }),
  ).toString('base64');

  const body = new URLSearchParams({ to: entry.address, amount: AMOUNT, altcha: payload });
  const res = await fetch(`${FAUCET}/send.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA, referer: FAUCET + '/' },
    body: body.toString(),
  });
  const resText = (await res.text()).slice(0, 400).replace(/\s+/g, ' ');
  console.log('[4] faucet: HTTP', res.status, '->', resText);
  if (!res.ok) throw new Error('faucet rejected the drip');

  // 3. poll refresh() — the exact UI sync path
  let balance = 0n;
  for (let i = 0; i < 24 && balance === 0n; i++) {
    await sleep(15_000);
    const r = await session.refresh(chain);
    balance = r.balanceSats;
    console.log(`[5] sync #${i + 1}: balance ${balance} sats, ${r.utxos.length} coins, tip ${r.tip}`);
  }
  if (balance === 0n) throw new Error('deposit never showed up — check faucet tx manually');

  // 4. self-spend: 0.0001 BTC back to our own next address, RBF, broadcast
  const destEntry = session.nextReceiveAddress();
  const estimates: FeeEstimates = { source: 'none', fetchedAt: Date.now() };
  const sent = await session.send(chain, [{ address: destEntry.address, value: 10_000n }], { kind: 'custom', rateHundredths: 105n, acknowledged: true }, estimates);
  const txid = await chain.broadcast(sent.txHex);
  console.log('[6] sent:   txid', txid, `fee ${sent.feeSats} sats, vsize ${sent.vsize}`);

  // 5. final re-sync
  await sleep(20_000);
  const fin = await session.refresh(chain);
  console.log('[7] final:  balance', fin.balanceSats, 'sats,', fin.utxos.length, 'coins, tip', fin.tip);
  console.log('E2E OK — deposit received AND spend broadcast on testnet4.');
}

main().catch((e) => {
  console.error('E2E FAILED:', e instanceof Error ? e.message : e);
  process.exit(1);
});
