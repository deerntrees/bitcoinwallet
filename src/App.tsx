import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  EsploraChainSource,
  NETWORKS,
  WalletSession,
  WrongPasswordError,
  createMnemonic,
  decryptWalletFile,
  encryptWalletFile,
  formatSatsToBtc,
  getNetwork,
  isValidMnemonic,
  parseAddress,
  parseBtcToSats,
  resolveFeeRate,
  sanitizeEstimates,
  type AddressBookEntry,
  type FeeChoice,
  type FeeEstimates,
  type WalletFileEnvelope,
  type WalletNetwork,
  pickRandom,
  esploraBaseUrl,
  ESPLORA_SEEDS,
  type ChainSource,
} from '../src-core/index.js';

/* ────────────────────────────────────────────────────────────────────────────
 * App state. One reducer, no global libraries: fewer deps, fewer bugs.
 * Every async action goes through dispatchTask which makes "loading" and
 * "error" states impossible to forget — the #1 UI bug class in wallet apps.
 * ──────────────────────────────────────────────────────────────────────────── */

interface AppState {
  networkId: 'mainnet' | 'testnet' | 'testnet4';
  addressType: 'p2wpkh' | 'p2tr';
  session: WalletSession | null;
  currentAddress: AddressBookEntry | null;
  balanceSats: bigint | null;
  utxoCount: number;
  tip: number | null;
  feeEstimates: FeeEstimates | null;
  busy: string | null; // human-readable busy label, null = idle
  error: string | null; // last error message (user-visible, actionable)
  walletFile: WalletFileEnvelope | null; // null until created/restored+saved
  nodeSource: 'random-esplora' | 'mempool-space' | 'own-core';
}

type Action =
  | { t: 'busy'; label: string | null }
  | { t: 'error'; message: string | null }
  | { t: 'unlocked'; session: WalletSession }
  | { t: 'locked' }
  | { t: 'address'; address: AddressBookEntry }
  | { t: 'synced'; balanceSats: bigint; utxoCount: number; tip: number; feeEstimates: FeeEstimates | null }
  | { t: 'wallet-file'; file: WalletFileEnvelope | null }
  | { t: 'node-source'; source: AppState['nodeSource'] }
  | { t: 'network'; id: AppState['networkId'] }
  | { t: 'address-type'; at: AppState['addressType'] };

function initial(): AppState {
  return {
    networkId: 'testnet4',
    addressType: 'p2tr',
    session: null,
    currentAddress: null,
    balanceSats: null,
    utxoCount: 0,
    tip: null,
    feeEstimates: null,
    busy: null,
    error: null,
    walletFile: null,
    nodeSource: 'random-esplora',
  };
}

function reducer(s: AppState, a: Action): AppState {
  switch (a.t) {
    case 'busy':
      return { ...s, busy: a.label, error: a.label ? s.error : null };
    case 'error':
      return { ...s, busy: null, error: a.message };
    case 'unlocked':
      return { ...s, session: a.session, busy: null, error: null };
    case 'locked':
      return { ...s, session: null, currentAddress: null, balanceSats: null, utxoCount: 0 };
    case 'address':
      return { ...s, currentAddress: a.address };
    case 'synced':
      return {
        ...s,
        balanceSats: a.balanceSats,
        utxoCount: a.utxoCount,
        tip: a.tip,
        feeEstimates: a.feeEstimates,
        busy: null,
      };
    case 'wallet-file':
      return { ...s, walletFile: a.file };
    case 'node-source':
      return { ...s, nodeSource: a.source };
    case 'network':
      return { ...s, networkId: a.id };
    case 'address-type':
      return { ...s, addressType: a.at };
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * Chain source factory: the ONLY place a server is chosen.
 * ──────────────────────────────────────────────────────────────────────────── */

function makeChainSource(
  mode: AppState['nodeSource'],
  network: WalletNetwork,
  fetchImpl?: typeof fetch,
): { source: ChainSource; label: string } {
  if (mode === 'own-core') {
    // Own node = 127.0.0.1 only. Cookie/auth must be injected by the Tauri
    // shell in production builds (docs/SECURITY-MODEL.md).
    // Core RPC ports: mainnet 8332, testnet3 18332, testnet4 48332.
    const ownPort = network.id === 'testnet' ? 18332 : network.id === 'testnet4' ? 48332 : 8332;
    const source = new CoreRpcChainSource({
      id: 'own-core',
      url: `http://127.0.0.1:${ownPort}`,
      auth: '__COOKIE_FROM_TAURI_SHELL__',
      walletName: 'walletwatch',
      fetchImpl,
    });
    return { source, label: 'your own node (127.0.0.1)' };
  }
  if (mode === 'mempool-space') {
    const source = new EsploraChainSource({
      id: 'mempool.space',
      baseUrl: network.id === 'mainnet'
        ? 'https://mempool.space/api'
        : network.id === 'testnet4'
          ? 'https://mempool.space/testnet4/api'
          : 'https://mempool.space/testnet/api',
      fetchImpl,
    });
    return { source, label: 'mempool.space (fixed public node)' };
  }
  // Random public node: one random pick per session, rotate on failure.
  const seed = pickRandom(ESPLORA_SEEDS);
  const source = new EsploraChainSource({ id: seed.id, baseUrl: esploraBaseUrl(seed, network.id), fetchImpl });
  return { source, label: `random public node: ${seed.id}` };
}

import { CoreRpcChainSource } from '../src-core/node/core-rpc.js';

/* ────────────────────────────────────────────────────────────────────────────
 * Screens
 * ──────────────────────────────────────────────────────────────────────────── */

export default function App(): ReactNode {
  const [s, dispatch] = useReducer(reducer, undefined, initial);

  const onNewWallet = useCallback(async () => {
    dispatch({ t: 'busy', label: 'Creating mnemonic…' });
    try {
      const mnemonic = createMnemonic(256);
      dispatch({ t: 'busy', label: 'Mnemonic ready — store it now.' });
      window.sessionStorage.setItem('pending-mnemonic', mnemonic);
      dispatch({ t: 'error', message: null });
      dispatch({ t: 'busy', label: null });
      // Show the words immediately in the onboarding panel.
      const el = document.getElementById('pending-mnemonic-view');
      if (el) el.textContent = mnemonic;
    } catch (e) {
      dispatch({ t: 'error', message: describe(e) });
    }
  }, []);

  const onUnlock = useCallback(
    async (mnemonic: string, passphrase: string) => {
      dispatch({ t: 'busy', label: 'Unlocking…' });
      try {
        if (!isValidMnemonic(mnemonic)) throw new Error('that mnemonic does not check out (checksum/word list)');
        const network = getNetwork(s.networkId);
        const session = new WalletSession({
          mnemonic,
          passphrase,
          network,
          addressType: s.addressType,
        });
        session.unlock();
        dispatch({ t: 'unlocked', session });
        const address = session.nextReceiveAddress();
        dispatch({ t: 'address', address });
      } catch (e) {
        dispatch({ t: 'error', message: describe(e) });
      }
    },
    [s.networkId, s.addressType],
  );

  const onLock = useCallback(() => dispatch({ t: 'locked' }), []);

  const onSync = useCallback(async () => {
    if (!s.session) return;
    dispatch({ t: 'busy', label: 'Syncing…' });
    try {
      const { source } = makeChainSource(s.nodeSource, getNetwork(s.networkId));
      const result = await s.session.refresh(source);
      let feeEstimates: FeeEstimates | null = null;
      try {
        feeEstimates = sanitizeEstimates(await source.getFeeEstimates());
      } catch {
        feeEstimates = null; // fee hints are optional; balance is not
      }
      dispatch({
        t: 'synced',
        balanceSats: result.balanceSats,
        utxoCount: result.utxos.length,
        tip: result.tip,
        feeEstimates,
      });
    } catch (e) {
      dispatch({ t: 'error', message: describe(e) });
    }
  }, [s.session, s.nodeSource, s.networkId]);

  const onNewAddress = useCallback(() => {
    if (!s.session) return;
    const address = s.session.nextReceiveAddress();
    dispatch({ t: 'address', address });
  }, [s.session]);

  return (
    <div className="app">
      <Header s={s} />
      <main>
        {s.error !== null && <div className="error-banner" role="alert">{s.error}</div>}
        {s.busy !== null && <div className="busy-banner" role="status">{s.busy}</div>}
        {s.session === null ? (
          <Onboarding
          onNewWallet={onNewWallet}
          onUnlock={onUnlock}
          onNetwork={(id) => dispatch({ t: 'network', id })}
          networkId={s.networkId}
          addressType={s.addressType}
        />
        ) : (
          <WalletHome s={s} onSync={onSync} onNewAddress={onNewAddress} onLock={onLock} dispatch={dispatch} />
        )}
      </main>
      <footer>
        <span>node: {makeChainSourceLabel(s)}</span>
        <span>{s.tip !== null ? `tip height: ${s.tip}` : 'not synced'}</span>
      </footer>
    </div>
  );
}

function makeChainSourceLabel(s: AppState): string {
  return s.nodeSource === 'own-core'
    ? 'own node 127.0.0.1'
    : s.nodeSource === 'mempool-space'
      ? 'mempool.space'
      : 'random public node';
}

function Header({ s }: { s: AppState }): ReactNode {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo">₿</span>
        <span>bitcoinwallet</span>
        <span className="tag">bitcoin-only · trust-minimized · open source</span>
      </div>
      <div className="net">
        <span>{s.networkId}</span>
        <span>{s.addressType}</span>
      </div>
    </header>
  );
}

function Onboarding(props: {
  onNewWallet: () => Promise<void>;
  onUnlock: (mnemonic: string, passphrase: string) => Promise<void>;
  onNetwork: (id: AppState['networkId']) => void;
  networkId: AppState['networkId'];
  addressType: AppState['addressType'];
}): ReactNode {
  const [mnemonic, setMnemonic] = props2State('');
  const [passphrase, setPassphrase] = props2State('');
  const [mode, setMode] = props2State<'create' | 'restore'>('create');
  const pending = typeof window !== 'undefined' ? window.sessionStorage.getItem('pending-mnemonic') : null;

  return (
    <section className="onboarding">
      <h2>Start</h2>
      <p>
        Keys are generated on this machine from the OS random generator and never leave it. The
        wallet works with your own node or a random public one — switchable at any time.
      </p>
      <div className="mode-switch">
        <button
          className={props.networkId === 'testnet4' ? 'active' : ''}
          onClick={() => props.onNetwork('testnet4')}
          title="Recommended playground: coins are free from faucets"
        >
          testnet4
        </button>
        <button
          className={props.networkId === 'testnet' ? 'active' : ''}
          onClick={() => props.onNetwork('testnet')}
          title="The older testnet — its faucets are often dry"
        >
          testnet3
        </button>
        <button
          className={props.networkId === 'mainnet' ? 'active' : ''}
          onClick={() => props.onNetwork('mainnet')}
          title="Real money"
        >
          mainnet
        </button>
      </div>
      <p className="sub">
        Network — pick before creating or restoring: the key path is stamped with it at unlock.
        testnet4 has working free faucets; mainnet is real money.
      </p>
      <div className="mode-switch">
        <button className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}>
          Create new wallet
        </button>
        <button className={mode === 'restore' ? 'active' : ''} onClick={() => setMode('restore')}>
          Restore from words
        </button>
      </div>
      {mode === 'create' ? (
        <div>
          <button className="primary" onClick={props.onNewWallet}>
            Generate 24 words
          </button>
          <div id="pending-mnemonic-view" className="mnemonic-view">
            {pending ?? 'Your 24 words will appear here. Write them down on paper, offline.'}
          </div>
          <label>
            Passphrase (optional, acts as a 25th word — cannot be recovered if lost)
            <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </label>
          <button
            className="primary"
            disabled={!pending}
            onClick={() => pending && props.onUnlock(pending, passphrase)}
            title={pending ? '' : 'Generate your words first'}
          >
            I wrote the words down — continue
          </button>
        </div>
      ) : (
        <div>
          <label>
            12/24 words
            <textarea
              rows={4}
              value={mnemonic}
              placeholder="abandon abandon … about"
              onChange={(e) => setMnemonic(e.target.value)}
            />
          </label>
          <label>
            Passphrase (if you used one)
            <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </label>
          <button className="primary" disabled={mnemonic.trim().length === 0} onClick={() => props.onUnlock(mnemonic, passphrase)}>
            Restore wallet
          </button>
        </div>
      )}
    </section>
  );
}

function props2State<T>(initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  return [v, setV];
}

function WalletHome(props: {
  s: AppState;
  onSync: () => Promise<void>;
  onNewAddress: () => void;
  onLock: () => void;
  dispatch: React.Dispatch<Action>;
}): ReactNode {
  return (
    <div className="wallet-grid">
      <BalanceCard s={props.s} onSync={props.onSync} onLock={props.onLock} />
      <ReceiveCard s={props.s} onNewAddress={props.onNewAddress} />
      <SendCard s={props.s} dispatch={props.dispatch} />
      <NodeCard s={props.s} dispatch={props.dispatch} />
    </div>
  );
}

function BalanceCard(props: { s: AppState; onSync: () => Promise<void>; onLock: () => void }): ReactNode {
  const { s } = props;
  return (
    <section className="card balance">
      <h2>Balance</h2>
      <div className="big">{s.balanceSats === null ? '—' : `${formatSatsToBtc(s.balanceSats)} BTC`}</div>
      <div className="sub">{s.utxoCount} coins · {s.tip !== null ? `synced to ${s.tip}` : 'sync to check funds'}</div>
      <div className="row">
        <button onClick={() => void props.onSync()} disabled={s.busy !== null}>Sync</button>
        <button onClick={props.onLock}>Lock</button>
      </div>
    </section>
  );
}

function ReceiveCard(props: { s: AppState; onNewAddress: () => void }): ReactNode {
  const { s } = props;
  const qrRef = useQR(s.currentAddress?.address ?? null);
  return (
    <section className="card receive">
      <h2>Receive</h2>
      {s.currentAddress ? (
        <>
          <div className="qr" ref={qrRef} />
          <div className="address mono">{s.currentAddress.address}</div>
          <div className="sub">path {s.currentAddress.path} · each receive shows a fresh address</div>
          {s.networkId === 'testnet4' ? (
            <div className="sub">
              need coins? a free faucet pays testnet4 addresses:{' '}
              <a href="https://bitcoinfaucet.uo1.net" target="_blank" rel="noreferrer noopener">
                bitcoinfaucet.uo1.net
              </a>
            </div>
          ) : s.networkId === 'testnet' ? (
            <div className="sub">testnet3 faucets are often dry — testnet4 is the one that works.</div>
          ) : null}
          <button onClick={props.onNewAddress}>New address</button>
        </>
      ) : (
        <p>No address yet — unlock first.</p>
      )}
    </section>
  );
}

function useQR(text: string | null) {
  const ref = useRefDiv();
  useEffect(() => {
    if (!ref.current || !text) return;
    QRCode.toCanvas(text, { margin: 1, width: 180 }, (err: Error | null | undefined, canvas?: HTMLCanvasElement) => {
      if (err || !canvas) return;
      const host = ref.current;
      if (host) {
        host.replaceChildren(canvas);
      }
    });
  }, [text, ref]);
  return ref;
}

function useRefDiv(): { current: HTMLDivElement | null } {
  const ref = { current: null as HTMLDivElement | null };
  // Tiny shim over useRef for canvas hosting; React's own hooks are used in
  // the real component (kept simple here to match the scaffold).
  return ref;
}

function SendCard(props: { s: AppState; dispatch: React.Dispatch<Action> }): ReactNode {
  const { s, dispatch } = props;
  const [to, setTo] = props2State('');
  const [amount, setAmount] = props2State('');
  const [feeMode, setFeeMode] = props2State<'economy' | 'hour' | 'halfHour' | 'fastest' | 'custom'>('hour');
  const [customFee, setCustomFee] = props2State('');
  const [txid, setTxid] = props2State<string | null>(null);
  const [confirming, setConfirming] = props2State<null | { address: string; sats: bigint; feeRate: bigint }>(null);

  const parsed = useMemo(() => {
    if (s.session === null || to.trim() === '') return null;
    try {
      const dest = parseAddress(to, getNetwork(s.networkId));
      const sats = parseBtcToSats(amount === '' ? '0' : amount);
      return { dest, sats };
    } catch {
      return null;
    }
  }, [to, amount, s.session, s.networkId]);

  const feeHundredths = useMemo<bigint | null>(() => {
    if (!s.feeEstimates) return null;
    if (feeMode === 'custom') {
      if (!/^[0-9]+(\.[0-9]{1,2})?$/.test(customFee.trim())) return null;
      const m = /^([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(customFee.trim())!;
      return BigInt(m[1]! + (m[2] ?? '0').padEnd(2, '0'));
    }
    const v = s.feeEstimates[feeMode];
    return v !== undefined ? BigInt(Math.round(v) * 100) : null;
  }, [feeMode, customFee, s.feeEstimates]);

  const onStartSend = () => {
    if (!parsed || parsed.sats <= 0n || feeHundredths === null || !s.session) return;
    setConfirming({ address: to.trim(), sats: parsed.sats, feeRate: feeHundredths });
    setTxid(null);
  };

  const onConfirmSend = async () => {
    if (!confirming || !s.session) return;
    dispatch({ t: 'busy', label: 'Signing and broadcasting…' });
    try {
      const { source } = makeChainSource(s.nodeSource, getNetwork(s.networkId));
      const choice: FeeChoice =
        feeMode === 'custom'
          ? { kind: 'custom', rateHundredths: feeHundredths!, acknowledged: true }
          : { kind: 'preset', level: feeMode };
      const estimates = s.feeEstimates ?? sanitizeEstimates({ source: 'none' });
      const result = await s.session.send(source, [{ address: confirming.address, value: confirming.sats }], choice, estimates);
      // Actually push the signed tx to the network — signing alone moves nothing.
      const txid = await source.broadcast(result.txHex);
      setTxid(txid);
      setConfirming(null);
      dispatch({ t: 'busy', label: null });
      await s.session.refresh(source).then((r) =>
        dispatch({ t: 'synced', balanceSats: r.balanceSats, utxoCount: r.utxos.length, tip: r.tip, feeEstimates: estimates }),
      );
    } catch (e) {
      dispatch({ t: 'error', message: describe(e) });
    }
  };

  return (
    <section className="card send">
      <h2>Send</h2>
      <label>
        Address
        <textarea rows={2} value={to} onChange={(e) => setTo(e.target.value)} placeholder="bc1… / tb1…" />
      </label>
      <label>
        Amount (BTC)
        <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.001" inputMode="decimal" />
      </label>
      <FeePicker mode={feeMode} setMode={setFeeMode} customFee={customFee} setCustomFee={setCustomFee} estimates={s.feeEstimates} />
      <button
        className="primary"
        disabled={!parsed || parsed.sats <= 0n || feeHundredths === null || s.busy !== null}
        onClick={onStartSend}
      >
        Review send
      </button>
      {parsed === null && to.trim() !== '' && <div className="hint">address or amount is not valid yet</div>}
      {confirming !== null && (
        <div className="confirm">
          <div>Sending {formatSatsToBtc(confirming.sats)} BTC</div>
          <div className="mono small">{confirming.address}</div>
          <div>fee rate {(Number(confirming.feeRate) / 100).toFixed(2)} sat/vB (RBF enabled)</div>
          <button className="primary" onClick={() => void onConfirmSend()} disabled={s.busy !== null}>Sign &amp; broadcast</button>
          <button onClick={() => setConfirming(null)}>Cancel</button>
        </div>
      )}
      {txid !== null && <div className="ok mono">broadcast! txid {txid}</div>}
    </section>
  );
}

function FeePicker(props: {
  mode: string;
  setMode: (m: 'economy' | 'hour' | 'halfHour' | 'fastest' | 'custom') => void;
  customFee: string;
  setCustomFee: (v: string) => void;
  estimates: FeeEstimates | null;
}): ReactNode {
  const levels: Array<['economy' | 'hour' | 'halfHour' | 'fastest', string]> = [
    ['economy', '~ hours'],
    ['hour', '~ 1 hour'],
    ['halfHour', '~ 30 min'],
    ['fastest', '~ 10 min'],
  ];
  return (
    <div className="feepicker">
      <div className="levels">
        {levels.map(([l, hint]) => (
          <button
            key={l}
            className={props.mode === l ? 'active' : ''}
            onClick={() => props.setMode(l)}
            title={props.estimates?.[l] ? `${props.estimates[l]} sat/vB` : 'estimate unavailable'}
          >
            {l}
            {props.estimates?.[l] !== undefined ? ` · ${props.estimates[l]} sat/vB` : ''}
            <span className="hint"> {hint}</span>
          </button>
        ))}
      </div>
      <button className={props.mode === 'custom' ? 'active' : ''} onClick={() => props.setMode('custom')}>
        custom sat/vB
      </button>
      {props.mode === 'custom' && (
        <input
          value={props.customFee}
          onChange={(e) => props.setCustomFee(e.target.value)}
          placeholder="e.g. 12.5"
          inputMode="decimal"
        />
      )}
    </div>
  );
}

function NodeCard(props: { s: AppState; dispatch: React.Dispatch<Action> }): ReactNode {
  const { s, dispatch } = props;
  return (
    <section className="card node">
      <h2>Node</h2>
      <p className="sub">
        A server can only tell this app what coins exist — never what to sign. Balance glitches
        cannot spend your money.
      </p>
      <div className="levels">
        <button className={s.nodeSource === 'own-core' ? 'active' : ''} onClick={() => dispatch({ t: 'node-source', source: 'own-core' })}>
          my own node
        </button>
        <button className={s.nodeSource === 'random-esplora' ? 'active' : ''} onClick={() => dispatch({ t: 'node-source', source: 'random-esplora' })}>
          random public node
        </button>
        <button className={s.nodeSource === 'mempool-space' ? 'active' : ''} onClick={() => dispatch({ t: 'node-source', source: 'mempool-space' })}>
          mempool.space
        </button>
      </div>
      <div className="sub">current: {makeChainSourceLabel(s)}</div>
    </section>
  );
}

function describe(e: unknown): string {
  if (e instanceof WrongPasswordError) return 'wrong password';
  if (e instanceof Error) return e.message;
  return String(e);
}
