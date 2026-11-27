/**
 * Electrum protocol client (v1.4) with a pluggable transport.
 *
 * The protocol is JSON-RPC 2.0 over newline-delimited frames. Two transports:
 *  - WebSocketTransport (browser + Tauri webview) — works with servers that
 *    expose `wss://` (see servers.ts seeds).
 *  - Your own transport over the Tauri Rust shell for raw TLS sockets: see
 *    src-tauri/src/electrum.rs notes. The class below only needs
 *    connect()/send(line)/onLine().
 *
 * Methods used:
 *  - server.version handshake (client name + "1.4")
 *  - blockchain.scripthash.get_mempool / listunspent for utxos
 *  - blockchain.headers.subscribe for the tip height
 *  - blockchain.estimatefee for fee hints (sat/kB), optional
 *  - blockchain.transaction.broadcast
 *
 * SECURITY POSTURE: treat every value the server returns as untrusted input.
 * Values are validated and clamped before use; broadcast responses are checked
 * to be 64-hex; a server returning garbage fails closed, never open.
 */
import type { Utxo } from '../tx-builder.js';
import type { FeeEstimates } from '../fees.js';
import { sanitizeEstimates } from '../fees.js';
import { ChainSourceError, type ChainSource, type WatchTarget } from './chain-source.js';
import { electrumScriptHash } from '../addresses.js';

export interface ElectrumTransport {
  connect(): Promise<void>;
  /** Send one JSON-RPC frame; resolve when the matching response arrives. */
  request(method: string, params: unknown[]): Promise<unknown>;
  onNotification(cb: (method: string, params: unknown[]) => void): void;
  close(): Promise<void> | void;
}

export interface ElectrumOptions {
  id: string;
  transport: ElectrumTransport;
  clientName?: string;
}

interface RpcResponse {
  jsonrpc?: string;
  id?: number;
  result?: unknown;
  error?: { message?: string; code?: number } | null;
  method?: string;
  params?: unknown[];
}

export class ElectrumChainSource implements ChainSource {
  readonly kind = 'electrum' as const;
  readonly id: string;
  private readonly transport: ElectrumTransport;
  private readonly clientName: string;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private headerHeight: number | null = null;

  constructor(opts: ElectrumOptions) {
    this.id = opts.id;
    this.transport = opts.transport;
    this.clientName = opts.clientName ?? 'bitcoinwallet 0.1';
  }

  async connect(): Promise<{ serverVersion: string; banner?: string }> {
    await this.transport.connect();
    this.transport.onNotification((method, params) => {
      if (method === 'blockchain.headers.subscribe') {
        const h = params?.[0] as { height?: number } | undefined;
        if (h && typeof h.height === 'number') this.headerHeight = h.height;
      }
    });
    const version = await this.request('server.version', [this.clientName, '1.4']);
    const [serverSoftware] = Array.isArray(version) ? (version as unknown[]) : [version];
    // Ping the header feed for the current tip.
    const tip = await this.request('blockchain.headers.subscribe', []);
    const height = extractHeight(tip);
    this.headerHeight = height;
    return { serverVersion: String(serverSoftware ?? 'unknown') };
  }

  async getTipHeight(): Promise<number> {
    const raw = await this.request('blockchain.headers.subscribe', []);
    this.headerHeight = extractHeight(raw);
    return this.headerHeight;
  }

  async getFeeEstimates(): Promise<FeeEstimates> {
    // Conf-target -> fee level. estimatefee answers in sat/kB.
    const levels: Array<[FeeLevel, number]> = [
      ['fastest', 2],
      ['halfHour', 4],
      ['hour', 6],
      ['economy', 12],
    ];
    const out: FeeEstimates & Partial<Record<FeeLevel, number>> = { source: this.id, fetchedAt: Date.now() };
    let any = false;
    for (const [level, blocks] of levels) {
      try {
        const raw = await this.request('blockchain.estimatefee', [blocks]);
        const satPerKb = Number(raw);
        if (!Number.isFinite(satPerKb) || satPerKb <= 0) continue;
        out[level] = Math.max(1, Math.ceil(satPerKb / 1000));
        any = true;
      } catch {
        // some servers drop estimatefee entirely; ignore per-target
      }
    }
    if (!any) return sanitizeEstimates({ source: this.id, fetchedAt: Date.now() });
    return sanitizeEstimates(out);
  }

  async listUtxos(targets: WatchTarget[]): Promise<Utxo[]> {
    if (targets.length === 0) return [];
    if (targets.length > 2000) {
      throw new ChainSourceError('unsupported', 'too many watch targets');
    }
    const out: Utxo[] = [];
    // Sequential to keep server load polite; batches in v2.
    for (const t of targets) {
      const scripthash = electrumScriptHash(t.script);
      const raw = await this.request('blockchain.scripthash.listunspent', [scripthash]);
      if (!Array.isArray(raw)) continue;
      for (const row of raw as Array<Record<string, unknown>>) {
        const value = BigInt(String(row.value ?? '0'));
        if (value <= 0n) continue;
        const txid = String(row.tx_hash ?? '');
        const vout = Number(row.tx_pos ?? -1);
        if (!/^[0-9a-f]{64}$/.test(txid) || !Number.isInteger(vout) || vout < 0) {
          continue; // hostile row: skip
        }
        const height = Number(row.height ?? 0);
        out.push({
          txid,
          vout,
          value,
          script: t.script,
          path: t.path,
          pubkey: t.pubkey,
          height: height > 0 ? height : undefined,
        });
      }
    }
    return out;
  }

  async broadcast(txHex: string): Promise<string> {
    if (!/^[0-9a-f]+$/.test(txHex) || txHex.length < 60) {
      throw new ChainSourceError('tx-rejected', 'refusing to broadcast non-hex blob');
    }
    const txid = String(await this.request('blockchain.transaction.broadcast', [txHex]));
    if (!/^[0-9a-f]{64}$/.test(txid)) {
      throw new ChainSourceError('server', `broadcast returned non-txid: ${txid.slice(0, 40)}`);
    }
    return txid;
  }

  async close(): Promise<void> {
    await this.transport.close();
  }

  private request(method: string, params: unknown[]): Promise<unknown> {
    return this.transport.request(method, params);
  }
}

type FeeLevel = 'economy' | 'hour' | 'halfHour' | 'fastest';

function extractHeight(raw: unknown): number {
  if (raw && typeof raw === 'object' && 'height' in raw) {
    const h = (raw as { height: unknown }).height;
    if (typeof h === 'number' && Number.isInteger(h) && h >= 0) return h;
  }
  throw new ChainSourceError('server', 'malformed header notification');
}
