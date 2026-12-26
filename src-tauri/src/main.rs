//! AniStation — Tauri v2 app.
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

//! v0.3.0: frameless window (decorations:false + custom titlebar), no
//! console window on Windows (windows_subsystem), logs go to a file.

// Windows release builds must NOT spawn a console window (the user saw a
// cmd window over the app on his PC): this attribute removes it. Debug
// builds keep the console, which is useful on the VM.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Append one log line to the app log file (temp dir) — never stdout.
/// The app must never print to a visible console on Windows; the file is
/// there if the user ever needs to send us a log.
pub fn log_msg(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("anistation-desktop.log");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(f, "{}", msg);
    }
}

mod api;
mod auth;
mod downloads;
mod hls;
mod schedule;
mod updater;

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

    let mut builder = tauri::Builder::default();
    // Single instance FIRST (the deep-link plugin docs: "should
    // always be the first plugin you register"). Without it, clicking
    // the browser's "Open AniStation" link while the app was running
    // launched a SECOND window, which completed the sign-in while the
    // first window sat on the wait screen until its 120s timeout
    // (v0.4.5). Now the second process hands its argv to the running
    // app, which stashes the callback URL in AuthState so the waiting
    // Google poll completes it in the SAME window. The plugin focuses
    // the existing window itself.
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(url) = argv
                .iter()
                .find(|a| a.starts_with("com.anistation.android://oauth/google"))
            {
                app.state::<AppState>()
                    .auth
                    .note_forwarded_deep_link(url.clone());
            }
        }));
    }
    builder
        // Deep-link plugin: reads `plugins.deep-link.desktop.schemes`
        // from tauri.conf.json so the installer registers
        // `com.anistation.android://` at install time. (Runtime
        // registration is still done by
        // `auth::register_browser_protocol` at Google-start, and
        // launch-argument handling by `auth.rs`.)
        .plugin(tauri_plugin_deep_link::init())
        .manage(updater::UpdateDownloadState::default())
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
            // Old update installers: sweep AniStation installers
            // at/below the running version out of Downloads and the
            // app-data update folder (AniFam update system port) —
            // exact installer names only, a newer hand-downloaded
            // installer is kept, launch never waits on it.
            {
                let mut dirs = vec![updater::update_dir(&app_data)];
                if let Ok(downloads) = app.path().download_dir() {
                    dirs.push(downloads);
                }
                let version = app.package_info().version.to_string();
                std::thread::spawn(move || {
                    for dir in &dirs {
                        let out = updater::cleanup_old_installers(dir, &version);
                        if !out.removed.is_empty() || !out.failed.is_empty() {
                            crate::log_msg(&format!(
                                "[anistation] installer cleanup in {}: removed {}, failed {}",
                                dir.display(),
                                out.removed.len(),
                                out.failed.len()
                            ));
                        }
                    }
                });
            }
            let download_dir = downloads::resolve_download_dir(&app_data);
            // Start the loopback HLS proxy before the window is created,
            // so the renderer can play through it from the first paint.
            // The download dir is set inside the same task, before the
            // proxy starts listening, so /dl is live from the start.
            let proxy = Arc::clone(&proxy_for_setup);
            tauri::async_runtime::spawn(async move {
                *proxy.download_dir.lock().await = Some(download_dir);
                match hls::start_proxy(proxy).await {
                    Ok(port) => {
                        crate::log_msg(&format!("[anistation] HLS proxy on 127.0.0.1:{port}"))
                    }
                    Err(e) => {
                        crate::log_msg(&format!("[anistation] HLS proxy failed to start: {e}"))
                    }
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
            downloads::reset_download_dir,
            downloads::disk_usage,
            downloads::dl_start,
            downloads::dl_list,
            downloads::dl_delete,
            downloads::dl_pause,
            downloads::dl_resume,
            downloads::dl_progress,
            downloads::save_text_file,
            downloads::clear_cache,
            auth::auth_status,
            auth::auth_google_start,
            auth::auth_google_status,
            auth::auth_google_exchange,
            auth::auth_google_revoke,
            auth::auth_google_cancel,
            updater::check_update,
            updater::download_update,
            updater::cancel_update_download,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AniStation");
}
