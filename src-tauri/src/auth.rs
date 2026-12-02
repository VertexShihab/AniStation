//! Device identity, real signed headers, best-effort register, and
//! Google sign-in (the app's own server browser flow — see below).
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
//! * No cloud backup/sync account endpoints are known; the local
//!   profile is the real account.
//!
//! GOOGLE SIGN-IN — THE REAL FLOW (v0.4.3, recovered from the APK
//! with androguard + proven live 2026-12-02; this REPLACES the v0.4.2
//! localhost flow, which Google rejects with redirect_uri_mismatch):
//! * The app NEVER talks to Google directly. It calls the app's own
//!   server: `POST /oauth/google/start {"challenge": <PKCE challenge>}`
//!   (Ktor client `Lwa8.e`, POST = `Lol3.c`, path segments
//!   `[oauth, google, start]`, body `GoogleBrowserStartRequest{challenge}`)
//!   → `Response<GoogleBrowserAuthorization{state, authorizationUrl}>`.
//!   Proven live: 200 with a 43-char `state` and a Google auth URL.
//! * The app opens that `authorizationUrl` in the system browser
//!   (Custom Tabs on Android). The URL is built BY THE SERVER: its
//!   `redirect_uri` is `https://open.anistation.top/oauth/google/callback`
//!   (response_mode=form_post) — a URI registered with Google, so
//!   Google answers with the normal sign-in page (302 to
//!   `/v3/signin/identifier`), NOT redirect_uri_mismatch. Proven live.
//! * After sign-in Google form-posts `code`+`state` to
//!   `/oauth/google/callback`, which 303-redirects the browser to
//!   `https://open.anistation.top/oauth/google/return#<state>.<ticket>`
//!   (proven live, even for a fake code — the server mints the ticket
//!   there). That page ("Return to AniStation") shows an "Open
//!   AniStation" link to `com.anistation.android://oauth/google#<state>.<ticket>`.
//! * The app's `GoogleBrowserCallbackActivity` accepts BOTH forms
//!   (AndroidManifest intent filters, `autoVerify=true` on the https
//!   one): `https://open.anistation.top/oauth/google/return` AND the
//!   custom scheme `com.anistation.android://oauth/google`. It parses
//!   the URL FRAGMENT with the regex
//!   `([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})` → `(state, ticket)`
//!   (`Lx93{a, b}` via `Lvq9.T`), then `MainActivity` checks the
//!   fragment's state equals the stored `state` from the start
//!   response (bundle "google_browser_attempt", keys `state` +
//!   `verifier`), and calls:
//! * `POST /oauth/google/complete {"state", "ticket", "verifier",
//!   "timezone"}` (Ktor `Lwa8.a`, POST, segments
//!   `[oauth, google, complete]`, body
//!   `GoogleBrowserCompleteRequest{state, ticket, verifier, timezone}`,
//!   timezone = `ZoneId.systemDefault().getId()`, e.g. "Asia/Dhaka")
//!   → `Response<AuthResponse{userId, accessToken, refreshToken}>`.
//!   Proven live with a fake-code ticket: HTTP 400 "This browser
//!   sign-in is invalid or expired. Please try again." — the endpoint
//!   and the shape are right; a real Google sign-in mints a valid
//!   ticket and returns 200. The profile then comes from
//!   `GET /users/me` (Bearer accessToken) → `User{name, email,
//!   username, profileImage, ...}`.
//! * v0.4.2 CLAIM CORRECTED: the callback is NOT
//!   `https://anistation.top/oauth/google/return`. The manifest says
//!   host `open.anistation.top`, path `/oauth/google/return`, and the
//!   redirect_uri Google actually uses is
//!   `https://open.anistation.top/oauth/google/callback`.
//! * Desktop deep link: the browser's "Open AniStation" link uses the
//!   `com.anistation.android://` scheme, so the desktop app registers
//!   that scheme as its protocol handler (runtime: `reg add` on
//!   Windows / `.desktop` + `xdg-mime` on Linux; install-time: the
//!   `deep-link` plugin's `desktop.schemes` in `tauri.conf.json`, so
//!   the NSIS/MSI installer writes the same keys) and accepts the
//!   callback URL as a launch argument. If the OS hands the link
//!   back, the flow completes automatically; if not, the wait screen
//!   offers a paste box for the link (right-click the "Open
//!   AniStation" link → copy → paste) — same data, same completion.
//!   The attempt (state + verifier) is persisted to
//!   `google_browser_attempt.json` so a second instance launched by
//!   the deep link can finish the flow.
//! * v0.4.5 findings (user tested v0.4.4 on his PC, 2026-12-02):
//!   - THE RETURN PAGE NEVER AUTO-NAVIGATES. Re-fetched
//!     `https://open.anistation.top/oauth/google/return` (688 bytes,
//!     static): its only script tests the `#state.ticket` hash and
//!     unhides the "Open AniStation" link. No `setTimeout`, no
//!     `location.href`, no meta refresh. One click on that link is
//!     UNAVOIDABLE — it is the server's page, not ours. The wait
//!     screen now says so outright. Chrome may also ask once whether
//!     to open the link in the app — tick "Always allow"; that is a
//!     Chrome behaviour, not something the app controls.
//!   - THE "CMD POPUP" WAS `reg.exe`, NOT THE BROWSER OPEN. The
//!     `rundll32` browser open is a GUI-subsystem binary and never
//!     creates a console; the flash was the three `reg.exe` spawns in
//!     `register_browser_protocol` (console-subsystem, spawned
//!     without `CREATE_NO_WINDOW`) running just before the browser
//!     opened. Fixed: every `reg` spawn goes through
//!     `crate::api::quiet_command` (`CREATE_NO_WINDOW`), and the
//!     browser open does too. The URL is still one argv element, so
//!     `&` survives (v0.4.2 lesson intact).
//!   - SECOND-INSTANCE HANDOFF. Without the single-instance plugin,
//!     clicking "Open AniStation" while the app was running launched
//!     a SECOND window, which completed the sign-in while the first
//!     window sat on the wait screen until its 120s timeout. v0.4.5
//!     adds `tauri-plugin-single-instance` (first plugin registered):
//!     the second process hands its argv to the running app, which
//!     stashes the callback URL via `note_forwarded_deep_link` and
//!     the waiting poll completes it in the SAME window.
//! * What is still NOT possible: nothing server-side is faked, and a
//!   completed sign-in still needs a real Google sign-in in the
//!   browser (the ticket is only valid for the Google code the user
//!   just approved). Session refresh (`POST /users/refresh`) is not
//!   wired yet — the refresh token is stored with the account for a
//!   later step.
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
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

pub const INSTALLATION_FILE: &str = "api-installation.json";
pub const REGISTER_MARKER_FILE: &str = "auth_registered.json";
pub const SESSION_FILE: &str = "auth_session.json";

/// Google OAuth web client ID found in the APK. The desktop app no
/// longer builds a Google auth URL itself (v0.4.3: the server builds
/// it — see the module docs), so this is kept only as the reference
/// value for the account the server uses; it is not sent anywhere.
#[allow(dead_code)]
pub const GOOGLE_CLIENT_ID: &str =
    "801867429014-7q3lgpp400ld4prjhlqm7hdma62eqsip.apps.googleusercontent.com";
/// The server's browser-sign-in endpoints (Ktor `Lwa8.e` / `Lwa8.a`).
const GOOGLE_START_PATH: &str = "/oauth/google/start";
const GOOGLE_COMPLETE_PATH: &str = "/oauth/google/complete";
const GOOGLE_ME_PATH: &str = "/users/me";
/// The redirect URI Google actually uses for this client ID (built
/// into the server's authorizationUrl — NOT a desktop URI).
#[allow(dead_code)]
const GOOGLE_CALLBACK_URL: &str = "https://open.anistation.top/oauth/google/callback";
/// The "Return to AniStation" page the server redirects to after the
/// Google callback, and the custom scheme the page's "Open AniStation"
/// link uses. Both are accepted by the real app's callback activity.
#[allow(dead_code)]
const GOOGLE_RETURN_URL: &str = "https://open.anistation.top/oauth/google/return";
const BROWSER_CALLBACK_SCHEME: &str = "com.anistation.android";
/// Persisted browser attempt (mirrors the app's "google_browser_attempt"
/// bundle: keys `state` + `verifier`), so a second instance launched
/// by the deep link can finish the flow.
const BROWSER_ATTEMPT_FILE: &str = "google_browser_attempt.json";
/// Revoking a Google token at Google (kept for the best-effort revoke
/// command; the server flow's own session is local-only, see below).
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
// Google sign-in shared state (server browser flow, v0.4.3)
// ---------------------------------------------------------------------------

/// One browser sign-in attempt: the `state` the server returned from
/// `/oauth/google/start` plus our PKCE `verifier`, which the server
/// needs back at `/oauth/google/complete` (the app keeps the verifier
/// in its "google_browser_attempt" bundle the same way).
#[derive(Clone, Debug, Serialize, Deserialize)]
struct BrowserAttempt {
    state: String,
    verifier: String,
    #[serde(default)]
    started_at: i64,
}

pub(crate) struct GoogleState {
    attempt: Option<BrowserAttempt>,
    /// A `com.anistation.android://oauth/google#state.ticket` URL the
    /// OS handed this process as a launch argument, not yet delivered
    /// to the frontend (see `take_launch_deep_link`).
    deep_link: Option<String>,
    deep_link_delivered: bool,
}

/// Shared auth state (Google flow). Managed in `AppState`.
pub struct AuthState {
    pub google: Mutex<GoogleState>,
    /// A callback URL forwarded by the single-instance plugin when a
    /// second process was launched with it (the browser's "Open
    /// AniStation" link while the app is already running). A plain
    /// `std` mutex on purpose: the single-instance callback is sync,
    /// so it cannot await the tokio mutex above. Drained by
    /// `auth_google_status` on the next poll (≤1.5s). If this slot is
    /// ever poisoned the link is dropped and the paste-box fallback
    /// still works — never a crash, never a fake sign-in.
    pub forwarded_deep_link: std::sync::Mutex<Option<String>>,
}

impl AuthState {
    pub fn new() -> Self {
        Self {
            google: Mutex::new(GoogleState {
                attempt: None,
                deep_link: None,
                deep_link_delivered: false,
            }),
            forwarded_deep_link: std::sync::Mutex::new(None),
        }
    }

    /// Remember a callback URL forwarded by the single-instance
    /// plugin (sync: the plugin callback cannot await). The URL is
    /// validated here — anything that is not a `#state.ticket`
    /// callback is ignored — and picked up by `auth_google_status`.
    pub(crate) fn note_forwarded_deep_link(&self, url: String) {
        if parse_browser_callback(&url).is_err() {
            return;
        }
        if let Ok(mut slot) = self.forwarded_deep_link.lock() {
            *slot = Some(url);
        }
    }
}

fn attempt_file_path(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"))
        .join(BROWSER_ATTEMPT_FILE)
}

fn persist_attempt(app: &AppHandle, attempt: &BrowserAttempt) {
    let path = attempt_file_path(app);
    if let Ok(text) = serde_json::to_string_pretty(attempt) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&path, text);
    }
}

fn load_attempt_file(app: &AppHandle) -> Option<BrowserAttempt> {
    let text = std::fs::read_to_string(attempt_file_path(app)).ok()?;
    serde_json::from_str(&text).ok()
}

fn clear_attempt_file(app: &AppHandle) {
    let _ = std::fs::remove_file(attempt_file_path(app));
}

/// The callback URL the OS handed this process as a launch argument
/// (a second instance started by the `com.anistation.android://`
/// protocol handler, or the dev binary started with the URL). The
/// fragment is part of the argument — browsers pass the whole URL,
/// including `#state.ticket`, to a registered protocol handler.
fn take_launch_deep_link() -> Option<String> {
    std::env::args()
        .find(|arg| arg.starts_with(&format!("{BROWSER_CALLBACK_SCHEME}://oauth/google")))
}

/// The system IANA timezone id (the server records it as `timezone`
/// in the complete request, like Android's `ZoneId.systemDefault()`
/// — e.g. "Asia/Dhaka"). Best effort: `$TZ`, then the `/etc/localtime`
/// symlink target, then the Windows time-zone key name mapped to IANA,
/// else "UTC". A wrong value here does not block sign-in; the server
/// only records it.
fn system_timezone_id() -> String {
    if let Ok(tz) = std::env::var("TZ") {
        let tz = tz.trim_matches('/');
        if !tz.is_empty() && tz.contains('/') {
            return tz.to_string();
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(target) = std::fs::read_link("/etc/localtime") {
            if let Some(name) = target.to_string_lossy().split("zoneinfo/").nth(1) {
                if !name.is_empty() {
                    return name.to_string();
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = crate::api::quiet_command("reg")
            .args([
                "query",
                r"HKLM\SYSTEM\CurrentControlSet\Control\TimeZoneInformation",
                "/v",
                "TimeZoneKeyName",
            ])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(line) = text.lines().find(|l| l.contains("TimeZoneKeyName")) {
                if let Some(name) = line.split("REG_SZ").nth(1) {
                    let name = name.trim();
                    // Common Windows key names → IANA ids.
                    let mapped = match name {
                        "Bangladesh Standard Time" => "Asia/Dhaka",
                        "India Standard Time" => "Asia/Kolkata",
                        "Pakistan Standard Time" => "Asia/Karachi",
                        "UTC" => "UTC",
                        "GMT Standard Time" => "Europe/London",
                        "Central European Standard Time" => "Europe/Berlin",
                        "Eastern Standard Time" => "America/New_York",
                        "Central Standard Time" => "America/Chicago",
                        "Pacific Standard Time" => "America/Los_Angeles",
                        _ => "",
                    };
                    if !mapped.is_empty() {
                        return mapped.to_string();
                    }
                }
            }
        }
    }
    "UTC".to_string()
}

/// Register `com.anistation.android://` as this app's protocol handler
/// so the browser's "Open AniStation" link on the return page can hand
/// the callback URL back to the app (the desktop equivalent of the
/// Android intent filter). Best effort, idempotent, no admin needed
/// (HKCU on Windows, `~/.local/share/applications` on Linux). If it
/// fails, the paste box on the wait screen is the fallback — the flow
/// still works, the user just pastes the link instead of clicking it.
fn register_browser_protocol() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    #[cfg(target_os = "windows")]
    {
        let exe = exe.to_string_lossy().to_string();
        let base = format!(r"HKCU\Software\Classes\{BROWSER_CALLBACK_SCHEME}");
        let command = format!("\"{exe}\" \"%1\"");
        let run = |args: &[&str]| {
            // `quiet_command`: `reg.exe` is a console-subsystem
            // binary — without CREATE_NO_WINDOW each spawn flashes a
            // console window over the app (the v0.4.5 "CMD popup").
            let _ = crate::api::quiet_command("reg").args(args).output();
        };
        run(&[
            "add",
            &base,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            "URL:AniStation Protocol",
            "/f",
        ]);
        run(&[
            "add",
            &base,
            "/v",
            "URL Protocol",
            "/t",
            "REG_SZ",
            "/d",
            "",
            "/f",
        ]);
        run(&[
            "add",
            &format!(r"{base}\shell\open\command"),
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &command,
            "/f",
        ]);
        crate::log_msg(
            "[anistation] registered com.anistation.android:// protocol handler (best effort)",
        );
    }
    #[cfg(target_os = "linux")]
    {
        let apps_dir = match std::env::var("HOME") {
            Ok(home) => std::path::PathBuf::from(home).join(".local/share/applications"),
            Err(_) => return,
        };
        let desktop = apps_dir.join("anistation-desktop.desktop");
        let content = format!(
            "[Desktop Entry]\nName=AniStation\nExec={} %u\nType=Application\nTerminal=false\nMimeType=x-scheme-handler/com.anistation.android;\n",
            exe.to_string_lossy()
        );
        if std::fs::create_dir_all(&apps_dir).is_ok() && std::fs::write(&desktop, content).is_ok() {
            let _ = std::process::Command::new("xdg-mime")
                .args([
                    "default",
                    "anistation-desktop.desktop",
                    "x-scheme-handler/com.anistation.android",
                ])
                .output();
            crate::log_msg(
                "[anistation] registered com.anistation.android:// protocol handler (best effort)",
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        // macOS registers schemes in the app bundle's Info.plist at
        // install time (tauri.conf.json) — nothing to do at runtime.
        let _ = exe;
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

/// The server's `Response<T>` wrapper: `{data, success, message, status}`.
/// `message` is the human sentence the server itself returns on failure
/// (e.g. "This browser sign-in is invalid or expired. Please try
/// again.") — it is shown to the user verbatim.
fn server_error_message(text: &str, status: reqwest::StatusCode) -> String {
    if let Ok(body) = serde_json::from_str::<Value>(text) {
        if let Some(msg) = body.get("message").and_then(|m| m.as_str()) {
            if !msg.is_empty() {
                return msg.to_string();
            }
        }
    }
    format!("AniStation's server refused the request (HTTP {status})")
}

/// A JSON POST to the AniStation API with the signed X-headers, like
/// every other call in this module.
fn authed_json(api: &ApiClient, path: &str, body: Value) -> reqwest::RequestBuilder {
    let (session, req_id, time, req_proof) = api.signed_headers();
    api.client
        .post(format!("{API_BASE}{path}"))
        .header("User-Agent", APP_USER_AGENT)
        .header("X-AniStation-Session", session)
        .header("X-AniStation-Time", time)
        .header("X-AniStation-Request", req_id)
        .header("X-AniStation-Proof", req_proof)
        .json(&body)
}

/// Parse the browser callback the user pastes (or the OS hands back via
/// the deep link) into `(state, ticket)`.
///
/// Accepted forms — all carry the same `#<state>.<ticket>` fragment the
/// real app parses with the regex `([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})`
/// (`Lx93` via `Lvq9.T`):
/// * `com.anistation.android://oauth/google#<state>.<ticket>`
/// * `https://open.anistation.top/oauth/google/return#<state>.<ticket>`
/// * a bare `<state>.<ticket>` fragment (copied from the address bar)
fn parse_browser_callback(input: &str) -> Result<(String, String), String> {
    let input = input.trim();
    // The fragment is everything after the first '#'; a bare fragment
    // has no '#' at all. Anything before it is ignored (scheme/host
    // are not validated — the state check below is the real gate).
    let fragment = match input.find('#') {
        Some(idx) => &input[idx + 1..],
        None => input,
    };
    let (state, ticket) = fragment
        .split_once('.')
        .ok_or_else(|| "that link has no sign-in result in it — it should look like …/oauth/google#<state>.<ticket>".to_string())?;
    let is_token = |s: &str| {
        s.len() == 43
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    if !is_token(state) || !is_token(ticket) {
        return Err("that link doesn't look like a sign-in result — it should end with #<43 characters>.<43 characters>".to_string());
    }
    Ok((state.to_string(), ticket.to_string()))
}

/// Start Google sign-in the way the real app does it (v0.4.3): PKCE +
/// the app's own server, NOT a localhost redirect.
///
/// 1. Generate a PKCE verifier + challenge.
/// 2. `POST /oauth/google/start {"challenge": ...}` → the server
///    returns `{state, authorizationUrl}` (a Google URL whose
///    redirect_uri is the server's own
///    `https://open.anistation.top/oauth/google/callback`).
/// 3. Remember `{state, verifier}` (memory + disk, so a second
///    instance launched by the deep link can finish) and open the
///    authorization URL in the system browser.
///
/// Returns `{ url, state }`. The frontend shows the wait screen with
/// the paste box; completion arrives either via the deep link (the
/// browser's "Open AniStation" link) or via the pasted callback URL —
/// both go through `auth_google_exchange`.
#[tauri::command]
pub async fn auth_google_start(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    // A stale attempt from a failed run must not block a retry.
    {
        let mut guard = state.auth.google.lock().await;
        guard.attempt = None;
        guard.deep_link = None;
        guard.deep_link_delivered = false;
    }
    clear_attempt_file(&app);
    let verifier = pkce_verifier();
    let challenge = pkce_challenge(&verifier);
    let resp = authed_json(
        &state.api,
        GOOGLE_START_PATH,
        json!({ "challenge": challenge }),
    )
    .send()
    .await
    .map_err(|e| format!("could not reach AniStation's server to start Google sign-in: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(server_error_message(&text, status));
    }
    let body: Value = serde_json::from_str(&text).map_err(|_| {
        "AniStation's server answered with something unexpected — try again.".to_string()
    })?;
    let data = body.get("data").cloned().unwrap_or(Value::Null);
    let server_state = data
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let authorization_url = data
        .get("authorizationUrl")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if server_state.is_empty() || authorization_url.is_empty() {
        return Err("AniStation's server started the sign-in but sent back an incomplete answer — try again.".to_string());
    }
    let attempt = BrowserAttempt {
        state: server_state.clone(),
        verifier,
        started_at: chrono::Utc::now().timestamp(),
    };
    {
        let mut guard = state.auth.google.lock().await;
        guard.attempt = Some(attempt.clone());
    }
    persist_attempt(&app, &attempt);
    // Best effort: let the browser hand the callback back to us.
    register_browser_protocol();
    if let Err(e) = crate::api::open_url(app, authorization_url.clone()).await {
        crate::log_msg(&format!(
            "[anistation] could not open browser for Google sign-in: {e}"
        ));
    }
    Ok(json!({ "url": authorization_url, "state": server_state }))
}

/// Cancel a Google sign-in flow in progress: forgets the stored
/// attempt (memory + disk) so a fresh attempt can start. The frontend
/// calls this from Cancel, from the timeout, and on the error path.
#[tauri::command]
pub async fn auth_google_cancel(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.auth.google.lock().await;
    guard.attempt = None;
    guard.deep_link = None;
    guard.deep_link_delivered = false;
    clear_attempt_file(&app);
    Ok(())
}

/// Poll the Google flow: `{ status: "pending"|"code"|"idle" }`.
///
/// * `"code"` — the OS launched this process with the callback URL
///   (`com.anistation.android://oauth/google#state.ticket`), delivered
///   ONCE as `code`; the frontend completes it via
///   `auth_google_exchange`. (A second instance launched by the
///   protocol handler boots straight into this.)
/// * `"pending"` — an attempt is in flight, still waiting for the
///   browser (or for the user to paste the callback link).
/// * `"idle"` — no attempt in flight.
#[tauri::command]
pub async fn auth_google_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let mut guard = state.auth.google.lock().await;
    // A deep link that arrived as a launch argument.
    if !guard.deep_link_delivered {
        if guard.deep_link.is_none() {
            guard.deep_link = take_launch_deep_link();
        }
        if guard.deep_link.is_none() {
            // A second instance launched by the protocol handler:
            // the single-instance plugin forwarded its argv to this
            // running instance (see `note_forwarded_deep_link`).
            if let Ok(mut slot) = state.auth.forwarded_deep_link.lock() {
                guard.deep_link = slot.take();
            }
        }
        if let Some(url) = guard.deep_link.clone() {
            // Only deliver it when it parses AND an attempt exists to
            // check it against (memory or the persisted file).
            let attempt = match &guard.attempt {
                Some(a) => Some(a.clone()),
                None => load_attempt_file(&app),
            };
            if attempt.is_some() && parse_browser_callback(&url).is_ok() {
                guard.deep_link_delivered = true;
                if guard.attempt.is_none() {
                    guard.attempt = attempt;
                }
                return Ok(json!({ "status": "code", "code": url }));
            }
        }
    }
    if guard.attempt.is_some() || load_attempt_file(&app).is_some() {
        Ok(json!({ "status": "pending" }))
    } else {
        Ok(json!({ "status": "idle" }))
    }
}

/// Complete Google sign-in with the callback the browser produced.
///
/// `code` is the callback URL / fragment — pasted by the user from the
/// browser's "Return to AniStation" page, or delivered by the deep
/// link: `com.anistation.android://oauth/google#<state>.<ticket>`
/// (also accepts the https return URL or a bare `<state>.<ticket>`).
///
/// The fragment's `state` must equal the stored attempt's state (the
/// real app does the same check in `Le50`); then
/// `POST /oauth/google/complete {state, ticket, verifier, timezone}`
/// exchanges the ticket for an AniStation session, and
/// `GET /users/me` fetches the profile. Returns
/// `{ ok: true, profile: {name, email, picture, username},
///   accessToken, refreshToken, userId }`, or `{ ok: false, error }`
/// with the server's own message. Nothing is faked: a bad/expired
/// ticket fails here with the server's words.
#[tauri::command]
pub async fn auth_google_exchange(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<Value, String> {
    let attempt = {
        let mut guard = state.auth.google.lock().await;
        let attempt = match guard.attempt.take() {
            Some(a) => Some(a),
            None => load_attempt_file(&app),
        };
        guard.deep_link = None;
        guard.deep_link_delivered = false;
        attempt
    };
    let Some(attempt) = attempt else {
        return Ok(json!({
            "ok": false,
            "error": "no Google sign-in was started — press \"Sign in with Google\" first, then paste the link from the browser.",
        }));
    };
    // The attempt is single-use: clear it now, whatever happens next.
    clear_attempt_file(&app);
    let (cb_state, ticket) = match parse_browser_callback(&code) {
        Ok(pair) => pair,
        Err(err) => return Ok(json!({ "ok": false, "error": err })),
    };
    if cb_state != attempt.state {
        return Ok(json!({
            "ok": false,
            "error": "that link is from a different sign-in attempt — start Google sign-in again and use the fresh link.",
        }));
    }
    let resp = authed_json(
        &state.api,
        GOOGLE_COMPLETE_PATH,
        json!({
            "state": attempt.state,
            "ticket": ticket,
            "verifier": attempt.verifier,
            "timezone": system_timezone_id(),
        }),
    )
    .send()
    .await;
    let resp = match resp {
        Ok(r) => r,
        Err(e) => {
            return Ok(
                json!({ "ok": false, "error": format!("could not reach AniStation's server to finish the sign-in: {e}") }),
            );
        }
    };
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Ok(json!({ "ok": false, "error": server_error_message(&text, status) }));
    }
    let body: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => {
            return Ok(
                json!({ "ok": false, "error": "AniStation's server finished the sign-in but sent back an unexpected answer — try again." }),
            );
        }
    };
    let data = body.get("data").cloned().unwrap_or(Value::Null);
    let access_token = data
        .get("accessToken")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let refresh_token = data
        .get("refreshToken")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let user_id = data
        .get("userId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if access_token.is_empty() {
        return Ok(
            json!({ "ok": false, "error": "AniStation's server finished the sign-in but sent back no session — try again." }),
        );
    }
    // The profile lives behind /users/me (Bearer access token).
    let (session, req_id, time, req_proof) = state.api.signed_headers();
    let me = state
        .api
        .client
        .get(format!("{API_BASE}{GOOGLE_ME_PATH}"))
        .header("User-Agent", APP_USER_AGENT)
        .header("Authorization", format!("Bearer {access_token}"))
        .header("X-AniStation-Session", session)
        .header("X-AniStation-Time", time)
        .header("X-AniStation-Request", req_id)
        .header("X-AniStation-Proof", req_proof)
        .send()
        .await;
    let (name, email, picture, username) = match me {
        Ok(r) if r.status().is_success() => {
            let text = r.text().await.unwrap_or_default();
            let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let user = body.get("data").cloned().unwrap_or(Value::Null);
            (
                user.get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                user.get("email")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                user.get("profileImage")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                user.get("username")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            )
        }
        _ => (String::new(), String::new(), String::new(), String::new()),
    };
    Ok(json!({
        "ok": true,
        "profile": {
            "name": name,
            "email": email,
            "picture": picture,
            "username": username,
        },
        "accessToken": access_token,
        "refreshToken": refresh_token,
        "userId": user_id,
    }))
}

/// Revoke a Google token at Google (best effort). `{ ok: bool }`.
/// NOTE (v0.4.3): the server browser flow produces an *AniStation*
/// session, not a Google token — there is no known server endpoint
/// that revokes it, so signing out is local-only (the stored account
/// is cleared) and this command only ever revokes a real Google token
/// if one is handed to it.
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
    fn browser_callback_parses_all_forms() {
        // v0.4.3: the callback the browser produces carries the result
        // in the URL fragment `#<state>.<ticket>` (43 chars each — the
        // same shape the app's `Lvq9.T` regex requires). All three
        // forms the user can paste (or the OS can hand back) must parse
        // to the same pair. Uses the real state/ticket shape from the
        // live probe of /oauth/google/callback (fake code).
        let state = "QpKd3Wmp-IjvpxyjUslvEQZAI82jO58-mjlNJxpYHi4";
        let ticket = "9JDpvZOCACZHiXfeUjtNNsgA1_kYZdNUH7ALP0j5n1M";
        let expected = (state.to_string(), ticket.to_string());
        assert_eq!(
            parse_browser_callback(&format!(
                "com.anistation.android://oauth/google#{state}.{ticket}"
            ))
            .unwrap(),
            expected
        );
        assert_eq!(
            parse_browser_callback(&format!(
                "https://open.anistation.top/oauth/google/return#{state}.{ticket}"
            ))
            .unwrap(),
            expected
        );
        assert_eq!(
            parse_browser_callback(&format!("{state}.{ticket}")).unwrap(),
            expected
        );
        // Rejects: no fragment, short parts, illegal chars, wrong shape.
        assert!(parse_browser_callback("com.anistation.android://oauth/google").is_err());
        assert!(parse_browser_callback("https://open.anistation.top/oauth/google/return").is_err());
        assert!(parse_browser_callback("short.ticket").is_err());
        assert!(parse_browser_callback(&format!("{state}.short")).is_err());
        assert!(parse_browser_callback(&format!("{state}.{ticket}extra")).is_err());
        assert!(parse_browser_callback(&format!("{}.{}", "A".repeat(43), "B".repeat(42))).is_err());
        // A Google code (slashes, wrong length) must not parse as a ticket.
        assert!(parse_browser_callback("4/0AeaYSH1234567890abcdefghij").is_err());
    }

    #[test]
    fn forwarded_deep_link_slot() {
        // v0.4.5: the single-instance plugin hands the second
        // process's argv to the running app; the callback URL is
        // stashed (sync) and drained by the status poll.
        let auth = AuthState::new();
        assert!(auth.forwarded_deep_link.lock().unwrap().is_none());
        // Garbage is rejected and leaves the slot empty.
        auth.note_forwarded_deep_link("not a link".to_string());
        auth.note_forwarded_deep_link("https://example.com/no-fragment".to_string());
        assert!(auth.forwarded_deep_link.lock().unwrap().is_none());
        // A real callback URL is kept, verbatim.
        let state = "QpKd3Wmp-IjvpxyjUslvEQZAI82jO58-mjlNJxpYHi4";
        let ticket = "9JDpvZOCACZHiXfeUjtNNsgA1_kYZdNUH7ALP0j5n1M";
        let url = format!("com.anistation.android://oauth/google#{state}.{ticket}");
        auth.note_forwarded_deep_link(url.clone());
        assert_eq!(
            auth.forwarded_deep_link.lock().unwrap().as_deref(),
            Some(url.as_str())
        );
    }

    #[test]
    fn browser_flow_request_shapes() {
        // v0.4.3: the exact JSON the server expects at each step
        // (field names from the APK's kotlinx serializers:
        // GoogleBrowserStartRequest{challenge},
        // GoogleBrowserCompleteRequest{state, ticket, verifier, timezone}).
        let start = json!({ "challenge": "V-hycsPlrR-_FvE-0S1YNqvWhR3de5E655blZo7SYeo" });
        assert_eq!(start["challenge"].as_str().unwrap().len(), 43);
        let complete = json!({
            "state": "QpKd3Wmp-IjvpxyjUslvEQZAI82jO58-mjlNJxpYHi4",
            "ticket": "9JDpvZOCACZHiXfeUjtNNsgA1_kYZdNUH7ALP0j5n1M",
            "verifier": "zSEiSow6eCVHkSxN0yl2kVe5arJ7Z-zbcwvmmyfkChw",
            "timezone": "Asia/Dhaka",
        });
        for key in ["state", "ticket", "verifier", "timezone"] {
            assert!(complete.get(key).is_some(), "complete body needs {key}");
        }
        // The server's error message surfaces verbatim.
        let err = server_error_message(
            r#"{"data":null,"success":false,"message":"This browser sign-in is invalid or expired. Please try again.","status":"BAD_REQUEST"}"#,
            reqwest::StatusCode::BAD_REQUEST,
        );
        assert_eq!(
            err,
            "This browser sign-in is invalid or expired. Please try again."
        );
        // And the callback/return URLs the flow uses are the server's,
        // not localhost and not anistation.top (v0.4.2's wrong host).
        assert_eq!(
            GOOGLE_CALLBACK_URL,
            "https://open.anistation.top/oauth/google/callback"
        );
        assert_eq!(
            GOOGLE_RETURN_URL,
            "https://open.anistation.top/oauth/google/return"
        );
        assert!(GOOGLE_RETURN_URL.starts_with("https://open.anistation.top/"));
        assert!(!GOOGLE_RETURN_URL.starts_with("https://anistation.top/")); // v0.4.2's wrong host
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
