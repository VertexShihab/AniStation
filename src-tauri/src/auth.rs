//! Device identity, real signed headers, best-effort register, and
//! Google sign-in (PKCE, system browser + localhost redirect).
//!
//! Background (see `../anistation/VIDEO_ANALYSIS.md` §15 and the Auth
//! notes in `../anistation/API_MAP.md`): v0.1.0 sent *dummy*
//! `X-AniStation-*` headers (one session UUID repeated in all four).
//! The server currently only checks header *presence* (the challenge
//! endpoint returns `enabled:false`), so dummy headers work — but the
//! real app signs requests with a per-device P-256 (secp256r1) ECDSA
//! key, method "b": the canonical string
//! `ANISTATION-REQUEST-1\n<request-uuid>\n<timestamp-millis>`,
//! signed SHA256withECDSA, DER-encoded, base64 in `X-AniStation-Proof`.
//!
//! This module implements that signing for real. The header mapping is
//! a **best reconstruction** (the APK's signing helpers were not fully
//! decompiled): Session = stable installation id, Time = epoch millis,
//! Request = fresh per-request UUID, Proof = base64(DER signature).
//!
//! HONEST LIMITS — do not fake:
//! * The register body shape was never cracked (~30 probes, all 400
//!   "Failed to read HTTP message"). The attempt in
//!   `attempt_register_once` sends our best reconstruction
//!   (`{"signedRequest":"<Registration JSON string>"}`) exactly once
//!   and records the outcome; it never retries automatically.
//! * Google sign-in uses the APK's web client ID, but no client secret
//!   exists in the APK (the app's server holds it), so the code
//!   exchange at Google will almost certainly fail with
//!   `invalid_client`/`unauthorized_client`. That failure is reported
//!   verbatim, never faked as a signed-in state.
//! * v0.4.2, PROVEN (user's PC + live curl probe 2026-12-02): the
//!   "response_type missing" error he saw was `open_url` routing the
//!   auth URL through `cmd /C start` on Windows — cmd splits on `&`,
//!   so Google received only `?client_id=...`. Fixed by opening URLs
//!   with rundll32 (see `api::open_url`). The NEXT error is also
//!   proven: with the URL intact, Google answers
//!   `redirect_uri_mismatch` — this web client ID does not accept
//!   `http://127.0.0.1:<port>` (only its registered redirect URIs). The
//!   real Android app's callback is `https://anistation.top/oauth/
//!   google/return` (AndroidManifest intent filter for
//!   GoogleBrowserCallbackActivity), which only AniStation's server
//!   can complete — and the server's browser-start endpoint path was
//!   never found (~31 guesses, all 404). So desktop Google sign-in
//!   cannot complete without the server; the local account is the
//!   real path. The UI says this plainly.
//! * No cloud backup/sync account endpoints are known; the local
//!   profile is the real account.
//!
//! Installation file (`api-installation.json`, app data dir):
//! ```json
//! {
//!   "installationId": "<uuid>",
//!   "keyAlias": "anistation-api-<installation-id>",
//!   "privateKeyBase64": "<base64 (standard) of the 32-byte P-256 secret scalar>",
//!   "createdAt": <epoch seconds>
//! }
//! ```
//! The private key lives in that file in the user-private app data
//! dir. That is "securely-ish": it is NOT backed by an OS keystore
//! (no keyring dependency), and it is a *device identity* key, not a
//! user credential — it only ever signs request proofs.

use crate::api::{ApiClient, AppState, API_BASE, APP_USER_AGENT};
use base64::{
    engine::general_purpose::{STANDARD as B64_STD, URL_SAFE_NO_PAD as B64_URL_NOPAD},
    Engine as _,
};
use p256::ecdsa::{signature::Signer, Signature, SigningKey};
#[cfg(test)]
use p256::ecdsa::{signature::Verifier, VerifyingKey};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

pub const INSTALLATION_FILE: &str = "api-installation.json";
pub const REGISTER_MARKER_FILE: &str = "auth_registered.json";
pub const SESSION_FILE: &str = "auth_session.json";

/// Google OAuth web client ID found in the APK (no client secret exists
/// in the APK — the app's server holds it).
pub const GOOGLE_CLIENT_ID: &str =
    "801867429014-7q3lgpp400ld4prjhlqm7hdma62eqsip.apps.googleusercontent.com";
const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL: &str = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";

// ---------------------------------------------------------------------------
// Device identity
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct InstallationFile {
    #[serde(rename = "installationId")]
    installation_id: String,
    #[serde(rename = "keyAlias")]
    key_alias: String,
    #[serde(rename = "privateKeyBase64")]
    private_key_base64: String,
    #[serde(rename = "createdAt")]
    created_at: i64,
}

/// Per-install device identity: stable id + P-256 signing key.
#[derive(Clone)]
pub struct DeviceIdentity {
    pub installation_id: String,
    signing_key: SigningKey,
}

impl DeviceIdentity {
    pub fn key_alias(&self) -> String {
        format!("anistation-api-{}", self.installation_id)
    }

    /// Test-only: verify a proof produced by `sign_proof`.
    #[cfg(test)]
    pub fn verifying_key(&self) -> VerifyingKey {
        VerifyingKey::from(&self.signing_key)
    }
    /// Canonical string for method "b" signing.
    pub fn canonical_string(request_id: &str, timestamp_millis: i64) -> String {
        format!("ANISTATION-REQUEST-1\n{request_id}\n{timestamp_millis}")
    }

    /// Sign the canonical string for (`request_id`, `timestamp_millis`);
    /// returns base64 (standard) of the DER-encoded ECDSA signature.
    pub fn sign_proof(&self, request_id: &str, timestamp_millis: i64) -> String {
        let canonical = Self::canonical_string(request_id, timestamp_millis);
        let signature: Signature = self.signing_key.sign(canonical.as_bytes());
        B64_STD.encode(signature.to_der().as_bytes())
    }

    /// Test-only: verify a proof produced by `sign_proof`.
    #[cfg(test)]
    pub fn verify_proof(&self, request_id: &str, timestamp_millis: i64, proof_b64: &str) -> bool {
        let Ok(der) = B64_STD.decode(proof_b64) else {
            return false;
        };
        let Ok(signature) = Signature::from_der(&der) else {
            return false;
        };
        let canonical = Self::canonical_string(request_id, timestamp_millis);
        self.verifying_key()
            .verify(canonical.as_bytes(), &signature)
            .is_ok()
    }

    fn generate() -> Result<Self, String> {
        // Fill 32 random bytes and use them as the secret scalar, retrying
        // the (negligible-probability) invalid-scalar case.
        for _ in 0..10 {
            let mut bytes = [0u8; 32];
            OsRng.fill_bytes(&mut bytes);
            if let Ok(key) = SigningKey::from_bytes(&bytes.into()) {
                return Ok(Self {
                    installation_id: uuid::Uuid::new_v4().to_string(),
                    signing_key: key,
                });
            }
        }
        Err("could not generate a valid P-256 key".to_string())
    }

    fn to_file(&self) -> InstallationFile {
        InstallationFile {
            installation_id: self.installation_id.clone(),
            key_alias: self.key_alias(),
            private_key_base64: B64_STD.encode(self.signing_key.to_bytes()),
            created_at: chrono::Utc::now().timestamp(),
        }
    }

    fn save(&self, app_data_dir: &Path) -> std::io::Result<()> {
        let text = serde_json::to_string_pretty(&self.to_file())
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        std::fs::create_dir_all(app_data_dir)?;
        std::fs::write(app_data_dir.join(INSTALLATION_FILE), text)
    }

    fn load(app_data_dir: &Path) -> Option<Self> {
        let text = std::fs::read_to_string(app_data_dir.join(INSTALLATION_FILE)).ok()?;
        let file: InstallationFile = serde_json::from_str(&text).ok()?;
        let bytes = B64_STD.decode(&file.private_key_base64).ok()?;
        if bytes.len() != 32 {
            return None;
        }
        let mut scalar = [0u8; 32];
        scalar.copy_from_slice(&bytes);
        let signing_key = SigningKey::from_bytes(&scalar.into()).ok()?;
        if uuid::Uuid::parse_str(&file.installation_id).is_err() {
            return None;
        }
        Some(Self {
            installation_id: file.installation_id,
            signing_key,
        })
    }

    /// Load the installation file, or generate + save a fresh identity.
    /// A corrupt file is replaced with a fresh identity (the old key is
    /// unrecoverable by definition).
    pub fn load_or_create(app_data_dir: &Path) -> Self {
        if let Some(identity) = Self::load(app_data_dir) {
            return identity;
        }
        match Self::generate() {
            Ok(identity) => {
                if let Err(e) = identity.save(app_data_dir) {
                    crate::log_msg(&format!(
                        "[anistation] could not save installation file: {e}"
                    ));
                }
                identity
            }
            Err(e) => {
                // Key generation failing must not take the app down:
                // fall back to a random id with an ephemeral key. The
                // ApiClient reports "dummy" mode only when there is no
                // identity at all, so this path still signs — with a
                // fresh key each launch. It should never happen.
                crate::log_msg(&format!(
                    "[anistation] key generation failed ({e}); using ephemeral key"
                ));
                Self::generate().unwrap_or_else(|_| Self {
                    installation_id: uuid::Uuid::new_v4().to_string(),
                    signing_key: SigningKey::from_bytes(&[1u8; 32].into())
                        .expect("constant 1 is a valid scalar"),
                })
            }
        }
    }
}

// ---------------------------------------------------------------------------
// PKCE helpers (unit-tested)
// ---------------------------------------------------------------------------

/// PKCE code challenge: base64url(SHA256(verifier)), no padding.
pub fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    B64_URL_NOPAD.encode(digest)
}

/// A fresh PKCE code_verifier: 32 random bytes, base64url, 43 chars.
pub fn pkce_verifier() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    B64_URL_NOPAD.encode(bytes)
}

// ---------------------------------------------------------------------------
// Google sign-in shared state
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct PendingFlow {
    verifier: String,
    redirect_uri: String,
}

pub(crate) struct GoogleState {
    pending: Option<PendingFlow>,
    /// The redirect result, once: `Ok(code)` or `Err(message)`.
    result: Option<Result<String, String>>,
    /// True after a "code" result was handed out (status then reads
    /// "idle" — the code is delivered once — while `pending` is kept
    /// until `auth_google_exchange` consumes the verifier).
    code_delivered: bool,
    /// The callback listener task, so `auth_google_cancel` can abort
    /// it (v0.4.2: a flow whose browser errored never gets a callback,
    /// and without this the stale `pending` blocked every retry).
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

/// Shared auth state (Google flow). Managed in `AppState`.
pub struct AuthState {
    pub google: Mutex<GoogleState>,
}

impl AuthState {
    pub fn new() -> Self {
        Self {
            google: Mutex::new(GoogleState {
                pending: None,
                result: None,
                code_delivered: false,
                task: None,
            }),
        }
    }
}

// ---------------------------------------------------------------------------
// Best-effort register (once, background, never blocks startup)
// ---------------------------------------------------------------------------

/// Attempt `POST /app/auth/register` once, on first launch only. The
/// body shape is uncracked, so this sends the best reconstruction and
/// records the outcome in `auth_registered.json` — success or failure —
/// and never retries automatically.
pub async fn attempt_register_once(app: AppHandle) {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"));
    let marker_path = dir.join(REGISTER_MARKER_FILE);
    if marker_path.exists() {
        return;
    }
    let outcome: (bool, String) = attempt_register(&app, &dir).await;
    let (success, note) = outcome;
    let marker = json!({
        "attemptedAt": chrono::Utc::now().timestamp(),
        "success": success,
        "note": note,
    });
    if let Ok(text) = serde_json::to_string_pretty(&marker) {
        let _ = tokio::fs::create_dir_all(&dir).await;
        if let Err(e) = tokio::fs::write(&marker_path, text).await {
            crate::log_msg(&format!(
                "[anistation] could not write register marker: {e}"
            ));
        }
    }
    if success {
        crate::log_msg("[anistation] auth register succeeded");
    } else {
        crate::log_msg(&format!(
            "[anistation] auth register failed (recorded, will not retry): {note}"
        ));
    }
}

async fn attempt_register(app: &AppHandle, dir: &Path) -> (bool, String) {
    let state = app.state::<AppState>();
    let Some(identity) = state.api.identity() else {
        return (false, "no device identity available".to_string());
    };
    let request_id = uuid::Uuid::new_v4().to_string();
    let now_ms = chrono::Utc::now().timestamp_millis();
    let proof = identity.sign_proof(&request_id, now_ms);
    // Best reconstruction of the Registration model, serialised as the
    // signed string inside {"signedRequest": "<string>"} (the APK
    // contains the literal `{"signedRequest":"` prefix).
    let signed_string = json!({
        "challenge": null,
        "proof": proof,
        "requestId": request_id,
        "appVersion": "3.5.1",
        "manufacturer": "Desktop",
        "osVersion": std::env::consts::OS,
    })
    .to_string();
    let (session, req_id, time, req_proof) = state.api.signed_headers();
    let resp = state
        .api
        .client
        .post(format!("{API_BASE}/app/auth/register"))
        .header("User-Agent", APP_USER_AGENT)
        .header("X-AniStation-Session", session)
        .header("X-AniStation-Time", time)
        .header("X-AniStation-Request", req_id)
        .header("X-AniStation-Proof", req_proof)
        .json(&json!({ "signedRequest": signed_string }))
        .send()
        .await;
    let resp = match resp {
        Ok(r) => r,
        Err(e) => return (false, format!("request failed: {e}")),
    };
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let snippet: String = text.chars().take(300).collect();
        return (false, format!("HTTP {status}: {snippet}"));
    }
    // 200: look for a SessionResponse token.
    let body: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => return (false, "HTTP 200 but response was not JSON".to_string()),
    };
    let token = body
        .get("data")
        .and_then(|d| d.get("token"))
        .or_else(|| body.get("token"))
        .and_then(|t| t.as_str())
        .map(|t| t.to_string());
    match token {
        Some(token) if !token.is_empty() => {
            let session_file = json!({
                "token": token,
                "storedAt": chrono::Utc::now().timestamp(),
            });
            if let Ok(text) = serde_json::to_string_pretty(&session_file) {
                let _ = tokio::fs::write(dir.join(SESSION_FILE), text).await;
            }
            (true, "registered; session token stored".to_string())
        }
        _ => (
            false,
            "HTTP 200 but no session token in response".to_string(),
        ),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// `{ deviceId, registered, hasToken, headersMode: "signed"|"dummy" }`.
/// `registered` is true only when the one-time register attempt
/// succeeded; `hasToken` when a session token file exists.
#[tauri::command]
pub async fn auth_status(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"));
    let registered = std::fs::read_to_string(dir.join(REGISTER_MARKER_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("success").and_then(|s| s.as_bool()))
        .unwrap_or(false);
    let has_token = std::fs::read_to_string(dir.join(SESSION_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| {
            v.get("token")
                .and_then(|t| t.as_str())
                .map(|t| !t.is_empty())
        })
        .unwrap_or(false);
    Ok(json!({
        "deviceId": state.api.device_id().unwrap_or_default(),
        "registered": registered,
        "hasToken": has_token,
        "headersMode": state.api.headers_mode(),
    }))
}

fn enc(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect::<String>()
}

/// Build the Google authorization URL (v0.4.2: extracted so it can be
/// unit-tested — the v0.4.1 URL was correct here, but `open_url` fed
/// it through `cmd /C start` on Windows, which ate every param after
/// the first `&` and Google answered "response_type missing").
fn build_auth_url(redirect_uri: &str, challenge: &str, state: &str) -> String {
    format!(
        "{GOOGLE_AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=select_account",
        enc(GOOGLE_CLIENT_ID),
        enc(redirect_uri),
        enc("openid email profile"),
        enc(challenge),
        enc(state),
    )
}

/// Start Google sign-in: PKCE + localhost redirect listener + system
/// browser. Returns `{ url, port }`. The frontend polls
/// `auth_google_status` for the code.
///
/// NOTE (v0.4.2, proven): Google rejects this flow's redirect URI
/// (`http://127.0.0.1:<port>`) with `redirect_uri_mismatch` — the APK's
/// web client ID only accepts its registered URIs, and the real
/// callback (`https://anistation.top/oauth/google/return`) belongs to
/// AniStation's server. The flow is still attempted honestly (the
/// browser shows Google's own error), and the frontend explains the
/// block and offers the local account instead. A stale flow left over
/// from a failed attempt is cancelled here first, so a retry works.
#[tauri::command]
pub async fn auth_google_start(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    {
        // Cancel any stale flow (e.g. the browser errored and never
        // redirected back) instead of refusing the retry.
        let mut guard = state.auth.google.lock().await;
        if guard.pending.is_some() {
            if let Some(handle) = guard.task.take() {
                handle.abort();
            }
            guard.pending = None;
            guard.result = None;
            guard.code_delivered = false;
        }
    }
    let verifier = pkce_verifier();
    let challenge = pkce_challenge(&verifier);
    let flow_state = uuid::Uuid::new_v4().to_string();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("could not bind localhost redirect listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}");
    {
        let mut guard = state.auth.google.lock().await;
        guard.pending = Some(PendingFlow {
            verifier: verifier.clone(),
            redirect_uri: redirect_uri.clone(),
        });
        guard.result = None;
        guard.code_delivered = false;
    }
    // Accept exactly ONE callback connection, record code/error, then
    // stop listening (the listener is dropped when this task ends).
    // The JoinHandle is kept so auth_google_cancel can abort it.
    let task_app = app.clone();
    let expected_state = flow_state.clone();
    let handle = tauri::async_runtime::spawn(async move {
        let outcome = accept_google_callback(listener, &expected_state).await;
        let state = task_app.state::<AppState>();
        let mut guard = state.auth.google.lock().await;
        guard.result = Some(outcome);
    });
    {
        let mut guard = state.auth.google.lock().await;
        guard.task = Some(handle);
    }
    let url = build_auth_url(&redirect_uri, &challenge, &flow_state);
    // Best effort: if the browser cannot be opened the frontend still
    // has the URL to show/copy.
    if let Err(e) = crate::api::open_url(app, url.clone()).await {
        crate::log_msg(&format!(
            "[anistation] could not open browser for Google sign-in: {e}"
        ));
    }
    Ok(json!({ "url": url, "port": port }))
}

async fn accept_google_callback(
    listener: tokio::net::TcpListener,
    expected_state: &str,
) -> Result<String, String> {
    let (mut stream, _) = listener
        .accept()
        .await
        .map_err(|e| format!("callback listener failed: {e}"))?;
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16_384 {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buf);
    let request_line = head.lines().next().unwrap_or("");
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let parsed = url::Url::parse(&format!("http://127.0.0.1{target}"))
        .map_err(|e| format!("bad callback URL: {e}"))?;
    let params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
    // Always answer the browser window, success or failure.
    let (page_title, page_text) = if params.contains_key("code") {
        (
            "Sign-in complete",
            "You can close this window and return to AniStation.",
        )
    } else {
        (
            "Sign-in failed",
            "No authorization code was received. You can close this window.",
        )
    };
    let body = format!(
        "<!doctype html><html><body style=\"font-family:sans-serif;text-align:center;padding-top:20vh\"><h2>{page_title}</h2><p>{page_text}</p></body></html>"
    );
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.flush().await;
    if let Some(err) = params.get("error") {
        return Err(format!(
            "Google sign-in error: {err}{}",
            params
                .get("error_description")
                .map(|d| format!(" — {d}"))
                .unwrap_or_default()
        ));
    }
    let code = params
        .get("code")
        .cloned()
        .ok_or_else(|| "callback had no authorization code".to_string())?;
    let got_state = params.get("state").cloned().unwrap_or_default();
    if got_state != expected_state {
        return Err("callback state mismatch".to_string());
    }
    Ok(code)
}

/// Cancel a Google sign-in flow in progress: aborts the localhost
/// callback listener and clears the pending state, so a fresh attempt
/// can start. Without this, a flow whose browser errored (Google
/// shows the error page and never redirects back) left `pending` set
/// and every retry answered "already in progress". The frontend calls
/// this from Cancel, from the timeout, and when showing the fail panel.
#[tauri::command]
pub async fn auth_google_cancel(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.auth.google.lock().await;
    if let Some(handle) = guard.task.take() {
        handle.abort();
    }
    guard.pending = None;
    guard.result = None;
    guard.code_delivered = false;
    Ok(())
}

/// Poll the Google flow: `{ status: "pending"|"code"|"error"|"idle",
/// code?, error? }`. A "code" is delivered ONCE, then status reads
/// "idle" (the verifier is kept for `auth_google_exchange`).
#[tauri::command]
pub async fn auth_google_status(state: State<'_, AppState>) -> Result<Value, String> {
    let mut guard = state.auth.google.lock().await;
    if let Some(result) = guard.result.take() {
        return Ok(match result {
            Ok(code) => {
                guard.code_delivered = true;
                json!({ "status": "code", "code": code })
            }
            Err(err) => json!({ "status": "error", "error": err }),
        });
    }
    if guard.pending.is_some() && !guard.code_delivered {
        Ok(json!({ "status": "pending" }))
    } else {
        Ok(json!({ "status": "idle" }))
    }
}

/// Exchange the authorization code at Google. There is NO client secret
/// (the APK has none — the app's server holds it), so Google is
/// expected to answer `invalid_client`/`unauthorized_client`; that
/// error is returned verbatim as `{ ok: false, error }`. On the
/// (unexpected) success path the profile is fetched from userinfo and
/// returned with the access token (the token is NOT stored server-side;
/// the frontend keeps it locally if it needs revoke).
#[tauri::command]
pub async fn auth_google_exchange(
    state: State<'_, AppState>,
    code: String,
) -> Result<Value, String> {
    let pending = {
        let mut guard = state.auth.google.lock().await;
        guard.task.take();
        guard.pending.take()
    };
    let Some(flow) = pending else {
        return Ok(json!({
            "ok": false,
            "error": "no Google sign-in flow in progress — call auth_google_start first",
        }));
    };
    let resp = exchange_code(&state.api, &code, &flow).await;
    match resp {
        Ok(value) => Ok(value),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

async fn exchange_code(api: &ApiClient, code: &str, flow: &PendingFlow) -> Result<Value, String> {
    let resp = api
        .client
        .post(GOOGLE_TOKEN_URL)
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("client_id", GOOGLE_CLIENT_ID),
            ("code_verifier", flow.verifier.as_str()),
            ("redirect_uri", flow.redirect_uri.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("token request failed: {e}"))?;
    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("token response was not JSON: {e}"))?;
    if !status.is_success() {
        let err = body
            .get("error_description")
            .or_else(|| body.get("error"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        return Err(if err.is_empty() {
            format!("Google token exchange failed: HTTP {status}")
        } else {
            err
        });
    }
    let Some(access_token) = body.get("access_token").and_then(|v| v.as_str()) else {
        return Err("Google token response had no access_token".to_string());
    };
    let access_token = access_token.to_string();
    let profile_resp = api
        .client
        .get(GOOGLE_USERINFO_URL)
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| format!("userinfo request failed: {e}"))?;
    if !profile_resp.status().is_success() {
        return Err(format!(
            "token exchange succeeded but userinfo failed: HTTP {}",
            profile_resp.status()
        ));
    }
    let profile: Value = profile_resp
        .json()
        .await
        .map_err(|e| format!("userinfo was not JSON: {e}"))?;
    Ok(json!({
        "ok": true,
        "profile": {
            "name": profile.get("name").and_then(|v| v.as_str()).unwrap_or(""),
            "email": profile.get("email").and_then(|v| v.as_str()).unwrap_or(""),
            "picture": profile.get("picture").and_then(|v| v.as_str()).unwrap_or(""),
        },
        "accessToken": access_token,
    }))
}

/// Revoke a Google token (best effort). `{ ok: bool }`.
#[tauri::command]
pub async fn auth_google_revoke(
    state: State<'_, AppState>,
    token: String,
) -> Result<Value, String> {
    let ok = state
        .api
        .client
        .post(GOOGLE_REVOKE_URL)
        .form(&[("token", token.as_str())])
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false);
    Ok(json!({ "ok": ok }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Verifier;

    #[test]
    fn canonical_string_format() {
        let request_id = uuid::Uuid::new_v4().to_string();
        let ts = 1_764_000_000_123i64;
        let canonical = DeviceIdentity::canonical_string(&request_id, ts);
        assert!(canonical.starts_with("ANISTATION-REQUEST-1\n"));
        let lines: Vec<&str> = canonical.split('\n').collect();
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0], "ANISTATION-REQUEST-1");
        assert!(uuid::Uuid::parse_str(lines[1]).is_ok(), "line 2 is a uuid");
        assert_eq!(lines[2], "1764000000123");
        assert_eq!(lines[2].parse::<i64>().unwrap(), ts);
    }

    #[test]
    fn sign_verify_roundtrip_with_fresh_key() {
        let identity = DeviceIdentity::generate().expect("key generates");
        let request_id = uuid::Uuid::new_v4().to_string();
        let ts = chrono::Utc::now().timestamp_millis();
        let proof = identity.sign_proof(&request_id, ts);
        assert!(identity.verify_proof(&request_id, ts, &proof));
        // Wrong timestamp / request must not verify.
        assert!(!identity.verify_proof(&request_id, ts + 1, &proof));
        assert!(!identity.verify_proof(&uuid::Uuid::new_v4().to_string(), ts, &proof));
        // The proof is base64 DER: decodes and parses as a DER signature.
        let der = B64_STD.decode(&proof).expect("proof is base64");
        let signature = Signature::from_der(&der).expect("proof is DER");
        assert!(identity
            .verifying_key()
            .verify(
                DeviceIdentity::canonical_string(&request_id, ts).as_bytes(),
                &signature
            )
            .is_ok());
    }

    #[test]
    fn pkce_rfc7636_appendix_b_vector() {
        // RFC 7636 Appendix B test vector.
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            pkce_challenge(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        // A generated verifier is 43 chars (32 random bytes, base64url).
        assert_eq!(pkce_verifier().len(), 43);
    }

    #[test]
    fn auth_url_has_every_required_param() {
        // v0.4.2 regression test: the URL must carry response_type=code
        // and every other param Google requires — the user's PC error
        // ("Required parameter is missing: response_type") was the URL
        // being truncated by `cmd /C start`, not this construction,
        // but this test pins the construction itself.
        let url = build_auth_url(
            "http://127.0.0.1:8765",
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            "test-state",
        );
        assert!(url.starts_with("https://accounts.google.com/o/oauth2/v2/auth?"));
        for param in [
            "client_id=801867429014-7q3lgpp400ld4prjhlqm7hdma62eqsip.apps.googleusercontent.com",
            "redirect_uri=http%3A%2F%2F127.0.0.1%3A8765",
            "response_type=code",
            "scope=openid+email+profile",
            "code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            "code_challenge_method=S256",
            "state=test-state",
            "access_type=offline",
            "prompt=select_account",
        ] {
            assert!(url.contains(param), "auth URL is missing {param}");
        }
        // No raw `&` inside a value, and the query parses back cleanly.
        let parsed = url::Url::parse(&url).expect("auth URL parses");
        let params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        assert_eq!(
            params.get("response_type").map(String::as_str),
            Some("code")
        );
        assert_eq!(
            params.get("redirect_uri").map(String::as_str),
            Some("http://127.0.0.1:8765")
        );
    }

    #[test]
    fn installation_file_roundtrip() {
        let dir = std::env::temp_dir().join("anistation-auth-install-test");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        let first = DeviceIdentity::load_or_create(&dir);
        assert!(dir.join(INSTALLATION_FILE).exists());
        let second = DeviceIdentity::load_or_create(&dir);
        assert_eq!(first.installation_id, second.installation_id);
        assert_eq!(first.key_alias(), second.key_alias());
        // Same key: a proof from one verifies under the other's key.
        let request_id = uuid::Uuid::new_v4().to_string();
        let ts = 1_764_000_000_000i64;
        let proof = first.sign_proof(&request_id, ts);
        assert!(second.verify_proof(&request_id, ts, &proof));
        // Corrupt file -> fresh identity (new id), never a crash.
        std::fs::write(dir.join(INSTALLATION_FILE), "not json at all").unwrap();
        let third = DeviceIdentity::load_or_create(&dir);
        assert_ne!(third.installation_id, first.installation_id);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
