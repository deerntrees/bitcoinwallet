/**
 * Bitcoin Core JSON-RPC chain source — the "own node" mode.
 *
 * Auth: cookie (recommended) or rpcuser/rpcpassword. In a browser build the
 * fetch will hit CORS by design; inside Tauri, inject the http-plugin fetch
 * via EsploraChainSource-style fetchImpl (same idea here: rpcFetchImpl).
 *
 * The wallet uses Core as a WATCH-ONLY source of truth:
 *  - get the tip via getblockcount
 *  - fee hints via estimatesmartfee (sat/kB)
 *  - utxo set + history via scantxoutset-free descriptor wallet: the caller
 *    creates a watch-only descriptors wallet (createwallet(descriptors=true,
 *    load_on_startup=true, true)) and imports the account descriptor
 *    (importdescriptors) once; then listunspent(0, 9999999, [addresses])
 *    returns coins for arbitrary derived addresses.
 *  - broadcast via sendrawtransaction
 */
import type { Utxo } from '../tx-builder.js';
import type { FeeEstimates } from '../fees.js';
import { sanitizeEstimates } from '../fees.js';
import { ChainSourceError, type ChainSource, type WatchTarget } from './chain-source.js';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface CoreRpcOptions {
  id: string;
  /** e.g. http://127.0.0.1:8332 or a .onion for Tor-only nodes. */
  url: string;
  /** Contents of ~/.bitcoin/regtest/.cookie or user:pass. */
  auth: string;
  walletName?: string; // watch-only wallet name, e.g. "walletwatch"
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export class CoreRpcChainSource implements ChainSource {
  readonly kind = 'core-rpc' as const;
  readonly id: string;
  private readonly url: string;
  private readonly auth: string;
  private readonly walletName?: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private nextId = 1;

  constructor(opts: CoreRpcOptions) {
    this.id = opts.id;
    this.url = opts.url.replace(/\/$/, '');
    this.auth = opts.auth;
    this.walletName = opts.walletName;
    this.fetchImpl = opts.fetchImpl ?? defaultFetch();
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async getTipHeight(): Promise<number> {
    const r = Number(await this.rpc('getblockcount', []));
    if (!Number.isInteger(r) || r < 0) {
      throw new ChainSourceError('server', 'bad tip height from core');
    }
    return r;
  }

  async getFeeEstimates(): Promise<FeeEstimates> {
    const levels: Array<[FeeLevel, number]> = [
      ['fastest', 2],
      ['halfHour', 4],
      ['hour', 6],
      ['economy', 12],
    ];
    const out: FeeEstimates & Partial<Record<FeeLevel, number>> = {
      source: this.id,
      fetchedAt: Date.now(),
    };
    for (const [level, blocks] of levels) {
      try {
        const res = (await this.rpc('estimatesmartfee', [blocks])) as { feerate?: number };
        if (typeof res.feerate !== 'number' || res.feerate <= 0) continue;
        out[level] = Math.max(1, Math.ceil(res.feerate * 1000)); // BTC/kB -> sat/kB->sat/vB
      } catch {
        // node may be in --txindex-only or estimates disabled; skip level
      }
    }
    return sanitizeEstimates(out);
  }

  async listUtxos(targets: WatchTarget[]): Promise<Utxo[]> {
    if (targets.length === 0) return [];
    if (targets.length > 2000) throw new ChainSourceError('unsupported', 'too many watch targets');
    const addresses = targets.map((t) => (t as WatchTarget & { address?: string }).address).filter(
      (a): a is string => typeof a === 'string' && a.length > 0,
    );
    if (addresses.length === 0) {
      throw new ChainSourceError('unsupported', 'core mode requires address-bearing targets');
    }
    const rows = (await this.rpc('listunspent', [0, 9999999, addresses])) as CoreUtxoRow[];
    if (!Array.isArray(rows)) throw new ChainSourceError('server', 'listunspent malformed');
    const byAddr = new Map<string, WatchTarget>();
    for (const t of targets) {
      const addr = (t as WatchTarget & { address?: string }).address;
      if (addr) byAddr.set(addr, t);
    }
    const out: Utxo[] = [];
    for (const row of rows) {
      const t = byAddr.get(String(row.address));
      if (!t) continue;
      const value = satoshiStringToBigInt(row.amount);
      if (value === null || value <= 0n) continue;
      out.push({
        txid: String(row.txid),
        vout: Number(row.vout),
        value,
        script: t.script,
        path: t.path,
        pubkey: t.pubkey,
        height: typeof row.confirmations === 'number' && row.confirmations > 0 ? 1 : undefined,
      });
    }
    return out;
  }

  async broadcast(txHex: string): Promise<string> {
    const txid = String(await this.rpc('sendrawtransaction', [txHex]));
    if (!/^[0-9a-f]{64}$/.test(txid)) {
      throw new ChainSourceError('server', `sendrawtransaction returned non-txid: ${txid.slice(0, 40)}`);
    }
    return txid;
  }

  async close(): Promise<void> {
    /* stateless */
  }

  private async rpc(method: string, params: unknown[]): Promise<unknown> {
    const url = this.walletName ? `${this.url}/wallet/${this.walletName}` : this.url;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Basic ${base64Utf8(this.auth)}`,
        },
        body: JSON.stringify({ jsonrpc: '1.0', id: this.nextId++, method, params }),
        signal: ctrl.signal,
      });
      if (res.status === 401) throw new ChainSourceError('auth', 'core rpc auth failed (cookie/user-pass)');
      if (!res.ok) throw new ChainSourceError('server', `core rpc http ${res.status}`);
      const j = (await res.json()) as { result?: unknown; error?: { message?: string } | null };
      if (j.error) throw new ChainSourceError('server', String(j.error.message ?? 'core rpc error'));
      return j.result;
    } finally {
      clearTimeout(timer);
    }
  }
}

type FeeLevel = 'economy' | 'hour' | 'halfHour' | 'fastest';

interface CoreUtxoRow {
  txid: string;
  vout: number;
  address: string;
  amount: number | string; // BTC
  confirmations?: number;
}

/** Core amounts arrive as JSON numbers in BTC — parse via string to BigInt. */
function satoshiStringToBigInt(amount: number | string): bigint | null {
  const s = typeof amount === 'number' ? amount.toFixed(8) : String(amount);
  const m = /^([0-9]+)\.([0-9]{1,8})?$/.exec(s.trim());
  if (!m) return null;
  const whole = m[1]!;
  const frac = (m[2] ?? '').padEnd(8, '0').slice(0, 8);
  try {
    return BigInt(whole + frac);
  } catch {
    return null;
  }
}

function base64Utf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  if (typeof btoa === 'function') return btoa(bin);
  if (typeof Buffer !== 'undefined') return Buffer.from(bin, 'binary').toString('base64');
  throw new Error('no base64 implementation available');
}

function defaultFetch(): FetchLike {
  if (typeof fetch === 'function') return (url, init) => fetch(url, init);
  throw new Error('no fetch implementation available (pass fetchImpl)');
}
