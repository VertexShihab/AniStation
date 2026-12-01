#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! AniStation Desktop — Tauri v2 app.
//!
//! A Windows/Linux desktop port of the AniStation Android app (v3.5.1),
//! built on the verified API map in `../anistation/API_MAP.md`:
//! catalog + search + details from `open.anistation.top`, playback via
//! the sources endpoint + a loopback HLS proxy (`hls.rs`) that decrypts
//! the base64-XOR playlists and rewrites URLs so hls.js can play them.
//!
//! No sign-in, downloads, Chromecast or Discord in v1. MyList, history
//! and resume progress live in the frontend's localStorage.

mod api;
mod hls;

use api::{ApiClient, AppState};
use hls::ProxyState;
use std::sync::Arc;
use tauri::Manager;

/// File in the app data dir holding the per-install session UUID
/// (the `X-AniStation-Session` header value). Generated once, reused
/// across launches — the server only checks the header is present, but
/// a stable session id is what the Android app does.
const SESSION_FILE: &str = "session.txt";

fn load_or_create_session(app: &tauri::AppHandle) -> String {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"));
    if std::fs::create_dir_all(&dir).is_err() {
        return uuid::Uuid::new_v4().to_string();
    }
    let path = dir.join(SESSION_FILE);
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let id = existing.trim().to_string();
        if uuid::Uuid::parse_str(&id).is_ok() {
            return id;
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let _ = std::fs::write(&path, &id);
    id
}

fn main() {
    let proxy = Arc::new(ProxyState::new());
    let proxy_for_setup = Arc::clone(&proxy);

    tauri::Builder::default()
        .manage(AppState {
            api: ApiClient::new(String::new()), // session set in setup
            proxy,
        })
        .setup(move |app| {
            // Session UUID first, so every command carries it.
            let session = load_or_create_session(app.handle());
            app.state::<AppState>().api.set_session(session);
            // Start the loopback HLS proxy before the window is created,
            // so the renderer can play through it from the first paint.
            let proxy = Arc::clone(&proxy_for_setup);
            tauri::async_runtime::spawn(async move {
                match hls::start_proxy(proxy).await {
                    Ok(port) => println!("[anistation] HLS proxy on 127.0.0.1:{port}"),
                    Err(e) => eprintln!("[anistation] HLS proxy failed to start: {e}"),
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api::api_home,
            api::api_search,
            api::api_suggestions,
            api::api_details,
            api::api_servers,
            api::api_sources,
            api::fetch_text,
            api::proxy_base,
            api::open_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AniStation Desktop");
}
