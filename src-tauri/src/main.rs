// bitcoinwallet — Tauri shell.
//
// The shell does three things and nothing else:
//   1. host the webview UI,
//   2. expose the http plugin fetch (CORS-free) for own-node RPC,
//   3. (later, see electrum.rs notes) stream framed Electrum TCP traffic.
// No Bitcoin logic lives here on purpose: one reviewable core in TypeScript.

// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running bitcoinwallet");
}

// ---------------------------------------------------------------------------
// electrum.rs (v2 roadmap, wired behind a Tauri command)
//
// The TypeScript core speaks the Electrum protocol already; it needs a byte
// pipe. The command below is the intended shape (newline-delimited JSON
// over TLS), roughly:
//
// #[tauri::command]
// async fn electrum_stream(app: AppHandle, host: String, port: u16) -> Result<String, String> {
//     // 1. connect TLS to host:port (rustls),
//     // 2. return a session id,
//     // 3. `electrum_send(session, line)` and events `electrum://line/{session}`
// }
//
// Until then the core uses the WebSocket transport (works with servers that
// publish a wss port, e.g. electrum.blockstream.info:50004) and Esplora
// REST. This is why src-core treats transports as an interface.
// ---------------------------------------------------------------------------
