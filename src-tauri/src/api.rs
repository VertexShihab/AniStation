//! AniStation API client (`https://open.anistation.top`).
//!
//! Auth (verified live 2026-12-01, see `../anistation/API_MAP.md`):
//! every request carries the app User-Agent plus four `X-AniStation-*`
//! headers. The server checks header *presence*, not the signature, so a
//! random per-install session UUID and the current epoch millis are enough.
//! Without the headers every protected endpoint returns
//! `403 {"message":"Access Denied!"}`.
//!
//! All responses are wrapped: `{"data": …, "success": bool, "message": …,
//! "status": "OK"}`. The commands below return the inner `data` value so
//! the frontend works with the plain API shapes.

use crate::hls::{decode_b64url_key, PlaybackCtx, ProxyState};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State};

pub const API_BASE: &str = "https://open.anistation.top";
pub const APP_USER_AGENT: &str = "AniStation/3.5.1 (Android)";

/// One shared client for the whole app. The session UUID is generated once
/// per install (stored in the app data dir by `main.rs`) and reused for
/// every request.
pub struct ApiClient {
    pub client: reqwest::Client,
    /// Per-install session UUID (`X-AniStation-Session`). Set once in
    /// `setup` (after the app data dir is known); read on every request.
    pub session: RwLock<String>,
}

impl ApiClient {
    pub fn new(session: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("reqwest client builds");
        Self {
            client,
            session: RwLock::new(session),
        }
    }

    pub fn set_session(&self, session: String) {
        if let Ok(mut guard) = self.session.write() {
            *guard = session;
        }
    }

    fn session(&self) -> String {
        self.session.read().map(|g| g.clone()).unwrap_or_default()
    }

    fn now_millis() -> String {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis().to_string())
            .unwrap_or_else(|_| "0".to_string())
    }

    /// GET `API_BASE + path` with the AniStation headers; unwrap the
    /// `{"data": …}` envelope (or return the server's error message).
    pub async fn get(&self, path: &str) -> Result<Value, String> {
        let url = format!("{API_BASE}{path}");
        let session = self.session();
        let resp = self
            .client
            .get(&url)
            .header("User-Agent", APP_USER_AGENT)
            .header("X-AniStation-Session", &session)
            .header("X-AniStation-Time", Self::now_millis())
            .header("X-AniStation-Request", &session)
            .header("X-AniStation-Proof", &session)
            .send()
            .await
            .map_err(|e| format!("request to {path} failed: {e}"))?;
        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("bad JSON from {path}: {e}"))?;
        if !status.is_success() {
            return Err(body
                .get("message")
                .and_then(|m| m.as_str())
                .map(|m| format!("HTTP {status}: {m}"))
                .unwrap_or_else(|| format!("HTTP {status} from {path}")));
        }
        if body.get("success").and_then(|s| s.as_bool()) == Some(false) {
            return Err(body
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("API error")
                .to_string());
        }
        Ok(body.get("data").cloned().unwrap_or(Value::Null))
    }
}

/// App state shared by commands: API client + HLS proxy state.
pub struct AppState {
    pub api: ApiClient,
    pub proxy: Arc<ProxyState>,
}

fn api<'a>(state: &'a State<'_, AppState>) -> &'a ApiClient {
    &state.api
}

#[tauri::command]
pub async fn api_home(state: State<'_, AppState>) -> Result<Value, String> {
    api(&state).get("/v2/anime/home").await
}

#[tauri::command]
pub async fn api_search(
    state: State<'_, AppState>,
    query: String,
    page: u32,
) -> Result<Value, String> {
    let q = url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>();
    api(&state)
        .get(&format!(
            "/v2/anime/search?query={q}&page={page}&perPage=18"
        ))
        .await
}

#[tauri::command]
pub async fn api_suggestions(state: State<'_, AppState>, query: String) -> Result<Value, String> {
    let q = url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>();
    api(&state)
        .get(&format!("/v2/anime/suggestions?query={q}&limit=6"))
        .await
}

#[tauri::command]
pub async fn api_details(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    // The endpoint accepts both the numeric AniList id and the slug id
    // (verified live: /v2/anime/200294 and /v2/anime/choujun-choujou-senpai-npd3m
    // return the same details). Search suggestions only carry the slug.
    api(&state).get(&format!("/v2/anime/{id}")).await
}

#[tauri::command]
pub async fn api_servers(
    state: State<'_, AppState>,
    anilist_id: i64,
    mal_id: i64,
    episode: u32,
) -> Result<Value, String> {
    api(&state)
        .get(&format!(
            "/v2/anime/servers?animeId={anilist_id}&malId={mal_id}&episodeNumber={episode}"
        ))
        .await
}

#[tauri::command]
pub async fn api_sources(
    state: State<'_, AppState>,
    anilist_id: i64,
    mal_id: i64,
    episode: u32,
    type_: String,
    provider: String,
) -> Result<Value, String> {
    let data = api(&state)
        .get(&format!(
            "/v2/anime/sources?animeId={anilist_id}&malId={mal_id}&episodeNumber={episode}&type={type_}&providerId={provider}"
        ))
        .await?;
    // Remember the playback context for the HLS proxy: the headers the
    // CDN expects plus the playlist XOR key. The sources response is
    // only valid ~240s (`playback.expiresAtEpochSeconds`), so the
    // frontend re-fetches sources (and this context) before playing.
    let mut headers = HashMap::new();
    if let Some(h) = data.get("headers").and_then(|v| v.as_object()) {
        for (k, v) in h {
            if let Some(s) = v.as_str() {
                headers.insert(k.clone(), s.to_string());
            }
        }
    }
    let playlist_key = data
        .get("playback")
        .and_then(|p| p.get("playlist"))
        .and_then(|p| p.get("key"))
        .and_then(|k| k.as_str())
        .and_then(|k| decode_b64url_key(k).ok())
        .unwrap_or_default();
    let mut guard = state.proxy.ctx.lock().await;
    *guard = Some(PlaybackCtx {
        headers,
        playlist_key,
    });
    Ok(data)
}

/// Fetch an arbitrary text URL (subtitle .ass/.srt files) with a browser
/// UA. Used by the frontend's subtitle converter; keeps subtitle fetches
/// out of the webview (no CORS issues).
#[tauri::command]
pub async fn fetch_text(state: State<'_, AppState>, url: String) -> Result<String, String> {
    let resp = state
        .api
        .client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("fetch {url} failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} fetching {url}", resp.status()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

/// Loopback proxy base URL, e.g. `http://127.0.0.1:51234`.
/// The frontend builds proxied playlist URLs as
/// `<base>/hls?url=<urlencoded upstream URL>`.
#[tauri::command]
pub async fn proxy_base(state: State<'_, AppState>) -> Result<String, String> {
    let port = *state.proxy.port.lock().await;
    port.map(|p| format!("http://127.0.0.1:{p}"))
        .ok_or_else(|| "HLS proxy is not running".to_string())
}

/// Open an external URL (AniList/MAL pages) in the OS browser.
#[tauri::command]
pub async fn open_url(_app: AppHandle, url: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Live smoke test: the real home endpoint through the real client.
    /// Ignored by default (needs network); run with
    /// `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_home_returns_rows() {
        let api = ApiClient::new(uuid::Uuid::new_v4().to_string());
        let data = api
            .get("/v2/anime/home")
            .await
            .expect("home endpoint works");
        let recent = data
            .get("recent")
            .and_then(|r| r.as_array())
            .expect("recent[]");
        assert!(!recent.is_empty(), "home has recent items");
        let first = &recent[0];
        assert!(first.get("anilistId").is_some());
        assert!(first.get("title").and_then(|t| t.get("romaji")).is_some());
    }
}
