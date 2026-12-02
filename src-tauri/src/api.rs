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

use crate::auth::{AuthState, DeviceIdentity};
use crate::downloads::DownloadsState;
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
    /// Per-install device identity (P-256 keypair, `auth.rs`). When set,
    /// requests carry REAL signed headers (method "b"); when absent the
    /// client falls back to the v0.1.0 dummy headers.
    pub identity: RwLock<Option<Arc<DeviceIdentity>>>,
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
            identity: RwLock::new(None),
        }
    }

    pub fn set_session(&self, session: String) {
        if let Ok(mut guard) = self.session.write() {
            *guard = session;
        }
    }

    pub fn set_identity(&self, identity: Arc<DeviceIdentity>) {
        if let Ok(mut guard) = self.identity.write() {
            *guard = Some(identity);
        }
    }

    /// The device identity, if one was loaded (set in `setup`).
    pub fn identity(&self) -> Option<Arc<DeviceIdentity>> {
        self.identity.read().ok().and_then(|g| g.clone())
    }

    /// Stable installation/device id, when an identity is loaded.
    pub fn device_id(&self) -> Option<String> {
        self.identity().map(|i| i.installation_id.clone())
    }

    /// `"signed"` when requests carry real ECDSA proofs, `"dummy"` when
    /// no identity is loaded and the v0.1.0 fallback headers are used.
    pub fn headers_mode(&self) -> &'static str {
        if self.identity().is_some() {
            "signed"
        } else {
            "dummy"
        }
    }

    /// The four `X-AniStation-*` header values for one request:
    /// `(session, request-id, time-millis, proof)`.
    ///
    /// With an identity loaded this is the real method-"b" signature:
    /// Session = installation id, Request = fresh per-request UUID,
    /// Time = epoch millis, Proof = base64(DER ECDSA signature of
    /// `ANISTATION-REQUEST-1\n<request-id>\n<millis>`). Without one it
    /// is the v0.1.0 dummy (session UUID in every field). The header
    /// mapping is a best reconstruction — see `auth.rs`.
    pub fn signed_headers(&self) -> (String, String, String, String) {
        let identity = self.identity();
        let session = identity
            .as_ref()
            .map(|i| i.installation_id.clone())
            .unwrap_or_else(|| self.session());
        let request_id = uuid::Uuid::new_v4().to_string();
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let proof = match &identity {
            Some(id) => id.sign_proof(&request_id, millis),
            None => session.clone(),
        };
        (session, request_id, millis.to_string(), proof)
    }

    fn session(&self) -> String {
        self.session.read().map(|g| g.clone()).unwrap_or_default()
    }

    /// GET `API_BASE + path` with the AniStation headers; unwrap the
    /// `{"data": …}` envelope (or return the server's error message).
    pub async fn get(&self, path: &str) -> Result<Value, String> {
        let url = format!("{API_BASE}{path}");
        let (session, request_id, time, proof) = self.signed_headers();
        let resp = self
            .client
            .get(&url)
            .header("User-Agent", APP_USER_AGENT)
            .header("X-AniStation-Session", &session)
            .header("X-AniStation-Time", &time)
            .header("X-AniStation-Request", &request_id)
            .header("X-AniStation-Proof", &proof)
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

/// App state shared by commands: API client + HLS proxy state +
/// download state + Google sign-in flow state.
pub struct AppState {
    pub api: ApiClient,
    pub proxy: Arc<ProxyState>,
    pub downloads: DownloadsState,
    pub auth: AuthState,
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

/// Update check (public endpoint, no AniStation headers needed).
/// Returns the inner `data` object as-is.
#[tauri::command]
pub async fn api_updates(state: State<'_, AppState>) -> Result<Value, String> {
    let url = format!(
        "{API_BASE}/app/updates/check?currentVersionCode=8&platform=android&channel=prod&packageName=com.anistation.android&architecture=arm64-v8a"
    );
    let resp = state
        .api
        .client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("updates check failed: {e}"))?;
    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("bad JSON from updates check: {e}"))?;
    if !status.is_success() {
        return Err(body
            .get("message")
            .and_then(|m| m.as_str())
            .map(|m| format!("HTTP {status}: {m}"))
            .unwrap_or_else(|| format!("HTTP {status} from updates check")));
    }
    Ok(body.get("data").cloned().unwrap_or(Value::Null))
}

/// Advanced search: `GET /v2/anime/search` with query params built from
/// the `filters` object. Only params present in `filters` are sent:
/// `genres` (array of strings, comma-joined), `format`, `status`,
/// `season`, `seasonYear` (number), `sort`, `adult` ("true"/"false").
/// Returns the inner `data` as-is.
#[tauri::command]
pub async fn api_search_adv(
    state: State<'_, AppState>,
    query: String,
    page: u32,
    filters: Value,
) -> Result<Value, String> {
    let mut params: Vec<(String, String)> = vec![
        ("query".to_string(), query),
        ("page".to_string(), page.to_string()),
        ("perPage".to_string(), "18".to_string()),
    ];
    if let Some(obj) = filters.as_object() {
        if let Some(genres) = obj.get("genres").and_then(|v| v.as_array()) {
            let list: Vec<String> = genres
                .iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect();
            if !list.is_empty() {
                params.push(("genres".to_string(), list.join(",")));
            }
        }
        for key in ["format", "status", "season", "sort"] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                if !s.is_empty() {
                    params.push((key.to_string(), s.to_string()));
                }
            }
        }
        if let Some(n) = obj.get("seasonYear").and_then(|v| v.as_i64()) {
            params.push(("seasonYear".to_string(), n.to_string()));
        }
        if let Some(b) = obj.get("adult").and_then(|v| v.as_bool()) {
            params.push(("adult".to_string(), b.to_string()));
        } else if let Some(s) = obj.get("adult").and_then(|v| v.as_str()) {
            if !s.is_empty() {
                params.push(("adult".to_string(), s.to_string()));
            }
        }
    }
    let qs = params
        .iter()
        .map(|(k, v)| {
            format!(
                "{k}={}",
                url::form_urlencoded::byte_serialize(v.as_bytes()).collect::<String>()
            )
        })
        .collect::<Vec<_>>()
        .join("&");
    api(&state).get(&format!("/v2/anime/search?{qs}")).await
}

/// Fetch an arbitrary text URL (subtitle .ass/.srt files) with a browser
/// UA. Used by the frontend's subtitle converter; keeps subtitle fetches
/// out of the webview (no CORS issues). Errors are deliberately generic:
/// the URL must never appear in an error string shown to the user.
/// (The player now prefers the `/sub` proxy route, which also sends the
/// per-playback Referer/Origin headers; this command is kept for other
/// plain-text fetches.)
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
        .map_err(|_| "fetch failed".to_string())?;
    if !resp.status().is_success() {
        return Err("fetch failed".to_string());
    }
    resp.text().await.map_err(|_| "fetch failed".to_string())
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

/// `CREATE_NO_WINDOW` (0x08000000): `CreateProcess` flag so a spawned
/// helper runs with NO console window. Needed on Windows because the
/// app itself is a GUI-subsystem binary (`windows_subsystem` in
/// main.rs): spawning a console-subsystem helper (e.g. `reg.exe`)
/// without this flag pops a console window over the app for the life
/// of the helper.
#[cfg(target_os = "windows")]
pub(crate) const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Build a `Command` for a helper process. On Windows the process is
/// spawned with `CREATE_NO_WINDOW`, so console-subsystem helpers
/// never flash a console window over the app.
///
/// v0.4.5 diagnosis of the user's "CMD popup" when starting Google
/// sign-in: the flash was NOT the browser open — `rundll32.exe` is a
/// GUI-subsystem binary and never creates a console. It was the three
/// `reg.exe` spawns in `auth::register_browser_protocol` (a
/// console-subsystem binary, spawned without this flag) running just
/// before the browser opened. Both paths now use this helper anyway,
/// belt and braces.
pub(crate) fn quiet_command(program: &str) -> std::process::Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new(program);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new(program)
    }
}

/// The OS command that opens `url` in the system browser. Factored
/// out of `open_url` so tests can prove the URL is passed whole: as
/// ONE argv element, so `&` in OAuth query strings survives intact
/// (the v0.4.2 lesson — NEVER route a URL through `cmd /C start`:
/// cmd splits the command line on `&`, and Google saw only
/// `?client_id=...`).
fn browser_open_command(url: &str) -> std::process::Command {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = quiet_command("rundll32");
        cmd.args(["url.dll,FileProtocolHandler", url]);
        cmd
    }
    #[cfg(target_os = "linux")]
    {
        let mut cmd = quiet_command("xdg-open");
        cmd.arg(url);
        cmd
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = quiet_command("open");
        cmd.arg(url);
        cmd
    }
}

/// Open an external URL (AniList/MAL pages, Google sign-in) in the OS
/// browser, with no console flash on Windows (see `quiet_command`).
#[tauri::command]
pub async fn open_url(_app: AppHandle, url: String) -> Result<(), String> {
    browser_open_command(&url)
        .spawn()
        .map_err(|e| e.to_string())?;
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

    /// Live smoke test: the real home endpoint through the real client
    /// with REAL signed headers (device identity loaded, method "b").
    /// This is the proof the signature change did not break the API:
    /// the server checks header presence, not validity, so a real
    /// ECDSA proof must still return 200. Ignored by default (needs
    /// network); run with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_home_with_signed_headers() {
        use crate::auth::DeviceIdentity;
        let dir = std::env::temp_dir().join("anistation-live-signed-test");
        let _ = std::fs::remove_dir_all(&dir);
        let identity = DeviceIdentity::load_or_create(&dir);
        let api = ApiClient::new(uuid::Uuid::new_v4().to_string());
        api.set_identity(std::sync::Arc::new(identity.clone()));
        assert_eq!(api.headers_mode(), "signed");
        // The proof we send actually verifies under the device key.
        let (session, request_id, time, proof) = api.signed_headers();
        assert_eq!(session, identity.installation_id);
        let millis: i64 = time.parse().expect("time is epoch millis");
        assert!(identity.verify_proof(&request_id, millis, &proof));
        let data = api
            .get("/v2/anime/home")
            .await
            .expect("home endpoint works with signed headers");
        let recent = data
            .get("recent")
            .and_then(|r| r.as_array())
            .expect("recent[]");
        assert!(!recent.is_empty(), "home has recent items");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn browser_open_command_keeps_url_whole() {
        // A Google authorization URL: several `&`-separated query
        // params. It must reach the opener as ONE argv element — if
        // it were split on `&`, Google would see only the first
        // param (the v0.4.2 `cmd /C start` failure). The command is
        // built, never spawned, so this test opens no browser.
        let url = "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fexample.com%2Fcb&response_type=code&scope=openid";
        let cmd = browser_open_command(url);
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(args.last().unwrap(), url, "URL arrives as one argument");
        assert!(
            args.iter().any(|a| a.contains('&')),
            "the &-separated params are intact"
        );
        #[cfg(target_os = "windows")]
        {
            assert_eq!(cmd.get_program().to_string_lossy(), "rundll32");
            assert_eq!(args[0], "url.dll,FileProtocolHandler");
        }
        #[cfg(target_os = "linux")]
        {
            assert_eq!(cmd.get_program().to_string_lossy(), "xdg-open");
            assert_eq!(args.len(), 1);
        }
        #[cfg(target_os = "macos")]
        {
            assert_eq!(cmd.get_program().to_string_lossy(), "open");
            assert_eq!(args.len(), 1);
        }
    }

    /// Win32 `CREATE_NO_WINDOW` = 0x08000000. The no-console spawn
    /// (`quiet_command`, used for `reg.exe` and the browser open)
    /// depends on this exact value. Windows-only: it cannot run on
    /// the Linux VM, but the CI build on Windows runs it.
    #[test]
    #[cfg(target_os = "windows")]
    fn create_no_window_flag_value() {
        assert_eq!(CREATE_NO_WINDOW, 0x0800_0000);
    }
}
