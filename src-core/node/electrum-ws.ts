/**
 * Electrum transport over WebSocket.
 *
 * Works in browsers and the Tauri webview for servers that publish a
 * WebSocket port (see servers.ts). For TCP-only servers, implement
 * ElectrumTransport on top of the Tauri Rust shell (src-tauri notes): the
 * class only needs connect/request/onNotification/close.
 */
import type { ElectrumTransport } from './electrum.js';
import { ChainSourceError } from './chain-source.js';

interface RpcFrame {
  jsonrpc?: string;
  id?: number;
  result?: unknown;
  error?: { message?: string; code?: number } | null;
  method?: string;
  params?: unknown[];
}

export interface WebSocketTransportOptions {
  url: string; // wss://host:port
  /** v1.4 protocol */
  connectTimeoutMs?: number;
  /** How long any single JSON-RPC call may take. */
  requestTimeoutMs?: number;
}

export class WebSocketTransport implements ElectrumTransport {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly connectTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private notifyCb: ((method: string, params: unknown[]) => void) | null = null;

  constructor(opts: WebSocketTransportOptions) {
    this.url = opts.url;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 10_000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 30_000;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (typeof WebSocket === 'undefined') {
        throw new ChainSourceError('network', 'no WebSocket implementation in this environment');
      }
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.close();
        reject(new ChainSourceError('network', `connect timeout: ${this.url}`));
      }, this.connectTimeoutMs);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new ChainSourceError('network', `websocket error: ${this.url}`));
      };
      ws.onmessage = (ev: MessageEvent) => this.onFrame(String(ev.data));
      ws.onclose = () => this.failAllPending(new ChainSourceError('network', 'connection closed'));
    });
  }

  request(method: string, params: unknown[]): Promise<unknown> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new ChainSourceError('network', 'transport not connected'));
    }
    const id = this.nextId++;
    const frame = { jsonrpc: '2.0', id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ChainSourceError('network', `timeout: ${method}`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify(frame));
    });
  }

  onNotification(cb: (method: string, params: unknown[]) => void): void {
    this.notifyCb = cb;
  }

  close(): void {
    this.ws?.close();
    this.failAllPending(new ChainSourceError('network', 'closed by client'));
  }

  private onFrame(data: string): void {
    if (data.length > 1024 * 1024) return; // hostile frame: drop
    let frame: RpcFrame;
    try {
      frame = JSON.parse(data) as RpcFrame;
    } catch {
      return; // not JSON: ignore, server bug
    }
    if (frame.method) {
      this.notifyCb?.(frame.method, frame.params ?? []);
      return;
    }
    if (typeof frame.id === 'number') {
      const entry = this.pending.get(frame.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(frame.id);
      if (frame.error) {
        entry.reject(new ChainSourceError('server', String(frame.error.message ?? 'rpc error')));
      } else {
        entry.resolve(frame.result);
      }
    }
  }

  private failAllPending(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }
}
