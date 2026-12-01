//! AniStation Desktop — Tauri v2 app.
//!
//! A Windows/Linux desktop port of the AniStation Android app (v3.5.1),
//! built on the verified API map in `../anistation/API_MAP.md`:
//! catalog + search + details from `open.anistation.top`, playback via
//! the sources endpoint + a loopback HLS proxy (`hls.rs`) that decrypts
//! the base64-XOR playlists and rewrites URLs so hls.js can play them.
//!
//! v0.2.0 adds: a weekly airing schedule (`schedule.rs`, AniList GraphQL
//! with an AniStation fallback + disk cache), episode downloads
//! (`downloads.rs`, manifest + background fetching + offline serving
//! through the proxy at `/dl/<id>/<file>`), an update check and advanced
//! search (`api.rs`), export/backup helpers (`save_text_file`,
//! `clear_cache`), and real signed auth (`auth.rs`: per-install P-256
//! device identity, method-"b" signed headers, best-effort register,
//! Google sign-in via PKCE + localhost redirect).
//!
//! No sign-in, Chromecast or Discord in v2. MyList, history and resume
//! progress live in the frontend's localStorage.

mod api;
mod auth;
mod downloads;
mod hls;
mod schedule;

use api::{ApiClient, AppState};
use auth::AuthState;
use downloads::DownloadsState;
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
            downloads: DownloadsState::new(),
            auth: AuthState::new(),
        })
        .setup(move |app| {
            // Session UUID first, so every command carries it.
            let session = load_or_create_session(app.handle());
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"));
            app.state::<AppState>()
                .downloads
                .set_app_data_dir(app_data.clone());
            app.state::<AppState>().api.set_session(session);
            // Device identity (P-256 keypair, generated once per install):
            // from here on every API request carries real signed headers.
            let identity = auth::DeviceIdentity::load_or_create(&app_data);
            app.state::<AppState>().api.set_identity(Arc::new(identity));
            // Best-effort register, once, in the background: never blocks
            // startup and never retries (the body shape is uncracked).
            let register_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                auth::attempt_register_once(register_app).await;
            });
            // Download dir (persisted override or OS default), so the
            // proxy can serve offline downloads from the first paint.
            let download_dir = downloads::resolve_download_dir(&app_data);
            // Start the loopback HLS proxy before the window is created,
            // so the renderer can play through it from the first paint.
            // The download dir is set inside the same task, before the
            // proxy starts listening, so /dl is live from the start.
            let proxy = Arc::clone(&proxy_for_setup);
            tauri::async_runtime::spawn(async move {
                *proxy.download_dir.lock().await = Some(download_dir);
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
            api::api_search_adv,
            api::api_suggestions,
            api::api_details,
            api::api_servers,
            api::api_sources,
            api::api_updates,
            api::fetch_text,
            api::proxy_base,
            api::open_url,
            schedule::api_schedule,
            downloads::get_download_dir,
            downloads::set_download_dir,
            downloads::disk_usage,
            downloads::dl_start,
            downloads::dl_list,
            downloads::dl_delete,
            downloads::dl_progress,
            downloads::save_text_file,
            downloads::clear_cache,
            auth::auth_status,
            auth::auth_google_start,
            auth::auth_google_status,
            auth::auth_google_exchange,
            auth::auth_google_revoke,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AniStation Desktop");
}
