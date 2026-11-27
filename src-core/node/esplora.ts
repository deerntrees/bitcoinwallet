/**
 * Esplora / block-explorer REST chain source.
 *
 * Endpoints used (Esplora-compatible, works against mempool.space, your own
 * esplora instance in docker, or electrs behind an Esplora front-end):
 *   GET  {base}/address/:addr/utxo
 *   GET  {base}/address/:addr
 *   GET  {base}/v1/fees/recommended        (mempool.space shape)
 *   POST {base}/tx                         (body: raw tx hex)
 *
 * Notes:
 *  - fetch is injectable so tests can stub it and Tauri can inject the
 *    http-plugin fetch (bypasses browser CORS rules for local nodes).
 *  - Every response is length-capped before JSON.parse to keep a hostile
 *    server from OOM-ing the client.
 */
import type { Utxo } from '../tx-builder.js';
import type { FeeEstimates } from '../fees.js';
import { estimatesFromMempoolSpace } from '../fees.js';
import { ChainSourceError, type ChainSource, type WatchTarget } from './chain-source.js';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024; // 8 MiB hard cap

export interface EsploraOptions {
  id: string;
  baseUrl: string;
  /** Timeout per request, ms. */
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

export class EsploraChainSource implements ChainSource {
  readonly kind = 'esplora' as const;
  readonly id: string;
  private readonly base: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(opts: EsploraOptions) {
    this.id = opts.id;
    this.base = opts.baseUrl.replace(/\/$/, '');
    this.fetchImpl = opts.fetchImpl ?? defaultFetch();
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async getTipHeight(): Promise<number> {
    const j = await this.getJson(`/blocks/tip/height`) as unknown;
    const n = Number(j);
    if (!Number.isInteger(n) || n < 0) {
      throw new ChainSourceError('server', 'bad tip height');
    }
    return n;
  }

  async getFeeEstimates(): Promise<FeeEstimates> {
    try {
      const j = await this.getJson(`/v1/fees/recommended`) as Record<string, unknown>;
      return estimatesFromMempoolSpace(j, this.id);
    } catch (e) {
      if (e instanceof ChainSourceError && e.code === 'server' && is404(e)) {
        // Not all Esplora front-ends expose fee endpoints: return "unknown"
        // so the fee UI falls back to its conservative default.
        return { source: this.id, fetchedAt: Date.now() };
      }
      throw e;
    }
  }

  async listUtxos(targets: WatchTarget[]): Promise<Utxo[]> {
    if (targets.length === 0) return [];
    if (targets.length > 400) throw new ChainSourceError('unsupported', 'too many watch targets for esplora mode');
    // Esplora is address-based, so we need the address for each script — the
    // caller passes scripts; we re-derive addresses lazily via the tx's
    // address field... but REST wants the address string. The wallet supplies
    // both by mapping targets 1:1 with its address book (see wallet.ts).
    const out: Utxo[] = [];
    for (const t of targets) {
      const addr = (t as WatchTarget & { address?: string }).address;
      if (!addr) continue;
      const rows = (await this.getJson(`/address/${addr}/utxo`)) as EsploraUtxoRow[];
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        const value = BigInt(r.value);
        if (value <= 0n) continue; // hostile junk: skip, do not throw
        out.push({
          txid: String(r.txid),
          vout: Number(r.vout),
          value,
          script: t.script,
          path: t.path,
          pubkey: t.pubkey,
          height: r.status?.block_height ?? undefined,
        });
      }
    }
    return dedupeUtxos(out);
  }

  async broadcast(txHex: string): Promise<string> {
    const res = await this.fetchWithTimeout(`${this.base}/tx`, {
      method: 'POST',
      body: txHex,
      headers: { 'content-type': 'text/plain' },
    });
    const text = await limitedText(res);
    if (!res.ok) {
      throw new ChainSourceError('tx-rejected', `broadcast rejected: ${res.status} ${text.slice(0, 200)}`);
    }
    // Returns txid as plain text.
    const txid = text.trim();
    if (!/^[0-9a-f]{64}$/i.test(txid)) {
      throw new ChainSourceError('server', `broadcast returned non-txid: ${txid.slice(0, 40)}`);
    }
    return txid.toLowerCase();
  }

  async close(): Promise<void> {
    /* stateless */
  }

  private async getJson(path: string): Promise<unknown> {
    const res = await this.fetchWithTimeout(`${this.base}${path}`, { method: 'GET' });
    if (!res.ok) {
      const err = new ChainSourceError('server', `GET ${path} -> ${res.status}`) as ChainSourceError & { status?: number };
      err.status = res.status;
      throw err;
    }
    const text = await limitedText(res);
    try {
      return JSON.parse(text);
    } catch {
      throw new ChainSourceError('server', `GET ${path}: invalid JSON`);
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}

interface EsploraUtxoRow {
  txid: string;
  vout: number;
  value: number | string;
  status?: { confirmed?: boolean; block_height?: number; block_time?: number };
}

function is404(e: ChainSourceError & { status?: number }): boolean {
  return (e as unknown as { message?: string }).message?.includes('404') === true || e.status === 404;
}

async function limitedText(res: Response): Promise<string> {
  const len = Number(res.headers.get('content-length') ?? '0');
  if (len > MAX_RESPONSE_BYTES) {
    throw new ChainSourceError('server', 'response too large');
  }
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new ChainSourceError('server', 'response too large');
  }
  return text;
}

function dedupeUtxos(utxos: Utxo[]): Utxo[] {
  const seen = new Set<string>();
  const out: Utxo[] = [];
  for (const u of utxos) {
    const key = `${u.txid}:${u.vout}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
  }
  return out;
}

function defaultFetch(): FetchLike {
  if (typeof fetch === 'function') return (url, init) => fetch(url, init);
  throw new Error('no fetch implementation available (pass fetchImpl)');
}
