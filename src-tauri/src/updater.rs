//! In-app update system, ported from AniFam (its rounds 10/27/50)
//! on 2026-12-26, adapted to this repo: `VertexShihab/AniStation`.
//!
//! The check asks the rate-limit-free web endpoint first —
//! `github.com/<repo>/releases/latest` answers 302 with the latest
//! tag in the `Location` header — and only spends a GitHub API call
//! (60/hour/IP unauthenticated) when a newer release actually exists
//! (to fetch the asset's exact URL, size, SHA-256 digest and the
//! release notes) or when the web endpoint itself fails. Transient
//! failures retry once; every failure carries a `kind` (offline /
//! rate_limited / server / not_found / bad_payload / http) so the UI
//! can say what really happened instead of always blaming the
//! user's connection.
//!
//! The installer download streams to a stable `.part` sibling in the
//! app-data `updates` folder with progress events and a cancel flag;
//! a failure keeps the partial so Retry resumes with a Range
//! request, Cancel deletes it, and the finished file is verified
//! against the expected size + SHA-256 before it is renamed and
//! launched. Old installers at/below the running version are swept
//! from Downloads + the update folder at startup.
//!
//! This is check + download-and-run-the-installer, NOT silent
//! background auto-update (that would need the Tauri updater plugin
//! plus signing keys). A bad tag or a network failure never counts
//! as an update: the check fails closed.

use serde::Serialize;
use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// The web "latest release" page. GETting it (without following the
/// redirect) returns `302 Location: .../releases/tag/vX.Y.Z` for the
/// newest non-prerelease, non-draft release — the same release the
/// REST API's `/releases/latest` returns, but with no API rate limit.
pub const RELEASES_LATEST_PAGE_URL: &str =
    "https://github.com/VertexShihab/AniStation/releases/latest";

/// The public releases API for this repo (fallback / enrichment).
pub const RELEASES_LATEST_URL: &str =
    "https://api.github.com/repos/VertexShihab/AniStation/releases/latest";

const RELEASES_BASE: &str = "https://github.com/VertexShihab/AniStation/releases";
const DOWNLOAD_PREFIX: &str =
    "https://github.com/VertexShihab/AniStation/releases/download/";

pub const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(10);
pub const UPDATE_CONNECT_TIMEOUT_CHECK: Duration = Duration::from_secs(6);
pub const UPDATE_RETRY_DELAY: Duration = Duration::from_millis(800);
pub const UPDATE_ENRICH_TIMEOUT: Duration = Duration::from_secs(5);

pub const UPDATE_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
pub const UPDATE_READ_TIMEOUT: Duration = Duration::from_secs(30);
pub const UPDATE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

/// A `MAJOR.MINOR.PATCH` version, optionally with a pre-release suffix.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Option<String>,
}

impl SemVer {
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        let s = s
            .strip_prefix('v')
            .or_else(|| s.strip_prefix('V'))
            .unwrap_or(s);
        let s = s.split('+').next().unwrap_or(s);
        let (core, pre) = match s.split_once('-') {
            Some((core, pre)) if !pre.is_empty() => (core, Some(pre.to_string())),
            _ => (s, None),
        };
        let mut parts = core.split('.');
        let num = |p: Option<&str>| -> Option<u64> {
            match p {
                None => Some(0),
                Some("") => None,
                Some(x) => x.parse::<u64>().ok(),
            }
        };
        let major = num(parts.next())?;
        let minor = num(parts.next())?;
        let patch = num(parts.next())?;
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            major,
            minor,
            patch,
            pre,
        })
    }

    pub fn cmp_semver(&self, other: &Self) -> Ordering {
        self.major
            .cmp(&other.major)
            .then(self.minor.cmp(&other.minor))
            .then(self.patch.cmp(&other.patch))
            .then(match (&self.pre, &other.pre) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => cmp_prerelease(a, b),
            })
    }
}

fn cmp_prerelease(a: &str, b: &str) -> Ordering {
    let mut ai = a.split('.');
    let mut bi = b.split('.');
    loop {
        match (ai.next(), bi.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let ord = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(nx), Ok(ny)) => nx.cmp(&ny),
                    _ => x.cmp(y),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

/// Whether `latest` is newer than `current`. Unparseable tags never
/// count as an update.
pub fn is_newer(current: &str, latest: &str) -> bool {
    match (SemVer::parse(current), SemVer::parse(latest)) {
        (Some(c), Some(l)) => l.cmp_semver(&c) == Ordering::Greater,
        _ => false,
    }
}

/// What the update check returns for one GitHub release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReleaseInfo {
    pub tag: String,
    pub version: String,
    pub html_url: String,
    pub download_url: Option<String>,
    pub notes: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_digest: Option<String>,
}

/// The Windows installer asset name for a release version.
pub fn setup_asset_name(version: &str) -> String {
    format!("AniStation_{version}_x64-setup.exe")
}

/// The version in a filename that is EXACTLY an AniStation installer
/// name this app ships, else `None`. The only pattern the startup
/// cleanup may delete by, deliberately narrow:
/// `AniStation_<x.y.z>_x64-setup.exe`, `AniStation_<x.y.z>-setup.exe`,
/// `AniStation_<x.y.z>_x64_en-US.msi`, any with `.part` or a browser
/// duplicate suffix (`…-setup (1).exe`). Plain three-part version,
/// case-insensitive (Downloads lives on Windows).
pub fn installer_version_from_name(name: &str) -> Option<SemVer> {
    let mut s = name.to_ascii_lowercase();
    if let Some(stripped) = s.strip_suffix(".part") {
        s = stripped.to_string();
    }
    for ext in [".exe", ".msi"] {
        if let Some(stem) = s.strip_suffix(ext) {
            if let Some(open) = stem.rfind(" (") {
                let digits = stem[open + 2..].strip_suffix(')')?;
                if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                    s = format!("{}{ext}", &stem[..open]);
                }
            }
            break;
        }
    }
    let version = [
        ("anistation_", "_x64-setup.exe"),
        ("anistation_", "-setup.exe"),
        ("anistation_", "_x64_en-us.msi"),
    ]
    .iter()
    .find_map(|(prefix, suffix)| {
        s.strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(suffix))
    })?;
    let mut parts = version.split('.');
    let mut nums = [0u64; 3];
    for slot in &mut nums {
        let part = parts.next()?;
        if part.is_empty()
            || !part.bytes().all(|b| b.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
        {
            return None;
        }
        *slot = part.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(SemVer {
        major: nums[0],
        minor: nums[1],
        patch: nums[2],
        pre: None,
    })
}

/// Where update installers download to: app-data, never Downloads.
pub fn update_dir(app_data: &Path) -> PathBuf {
    app_data.join("updates")
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct InstallerCleanup {
    pub removed: Vec<PathBuf>,
    pub failed: Vec<PathBuf>,
}

/// Delete AniStation installers at or below the running version from
/// one folder. Only regular files matching
/// [`installer_version_from_name`]; a NEWER installer is kept; an
/// unparseable running version deletes nothing (fail closed).
pub fn cleanup_old_installers(dir: &Path, current: &str) -> InstallerCleanup {
    let mut out = InstallerCleanup::default();
    let Some(current) = SemVer::parse(current) else {
        return out;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if !kind.is_file() || kind.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(version) = installer_version_from_name(name) else {
            continue;
        };
        if version.cmp_semver(&current) == Ordering::Greater {
            continue;
        }
        let path = entry.path();
        match std::fs::remove_file(&path) {
            Ok(()) => out.removed.push(path),
            Err(_) => out.failed.push(path),
        }
    }
    out.removed.sort();
    out.failed.sort();
    out
}

/// Release info for a tag learned from the redirect endpoint, where
/// no asset list is available: the installer URL follows the repo's
/// fixed naming. API enrichment replaces it when it runs.
pub fn release_info_for_tag(tag: &str) -> Option<ReleaseInfo> {
    let tag = tag.trim().to_string();
    let version = tag
        .strip_prefix('v')
        .or_else(|| tag.strip_prefix('V'))
        .unwrap_or(&tag)
        .to_string();
    SemVer::parse(&version)?;
    Some(ReleaseInfo {
        html_url: format!("{RELEASES_BASE}/tag/{tag}"),
        download_url: Some(format!(
            "{RELEASES_BASE}/download/{tag}/{}",
            setup_asset_name(&version)
        )),
        tag,
        version,
        notes: None,
        asset_size: None,
        asset_digest: None,
    })
}

/// Extract the tag from a `releases/latest` redirect `Location`.
pub fn tag_from_location(location: &str) -> Option<String> {
    let path = location.trim().split(['?', '#']).next()?;
    let tag = path.rsplit("/releases/tag/").next()?;
    if tag == path || tag.is_empty() || tag.contains('/') {
        return None;
    }
    let tag = percent_decode(tag);
    SemVer::parse(&tag)?;
    Some(tag)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(n) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(n);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Clean release-notes Markdown into short plain text for the dialog:
/// headings/bullets/bold/code/links flattened, blank runs collapsed,
/// truncated to ~700 chars. `None` when nothing is left.
pub fn clean_notes(body: &str) -> Option<String> {
    let mut lines: Vec<String> = Vec::new();
    for raw in body.lines() {
        let mut line = raw.trim().to_string();
        while line.starts_with('#') {
            line.remove(0);
        }
        let line = line.trim();
        let line = line
            .strip_prefix("- ")
            .or_else(|| line.strip_prefix("* "))
            .unwrap_or(line)
            .trim();
        let mut out = String::new();
        let mut chars = line.chars().peekable();
        while let Some(c) = chars.next() {
            match c {
                '*' | '`' => {}
                '[' => {
                    let mut text = String::new();
                    let mut closed = false;
                    for c2 in chars.by_ref() {
                        if c2 == ']' {
                            closed = true;
                            break;
                        }
                        text.push(c2);
                    }
                    if closed && chars.peek() == Some(&'(') {
                        for c2 in chars.by_ref() {
                            if c2 == ')' {
                                break;
                            }
                        }
                        out.push_str(&text);
                    } else {
                        out.push('[');
                        out.push_str(&text);
                    }
                }
                _ => out.push(c),
            }
        }
        let out = out.trim().to_string();
        if out.is_empty() {
            if lines.last().is_some_and(|l: &String| !l.is_empty()) {
                lines.push(String::new());
            }
        } else {
            lines.push(out);
        }
    }
    while lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    if lines.is_empty() {
        return None;
    }
    let mut text = lines.join("\n");
    if text.chars().count() > 700 {
        text = text.chars().take(700).collect();
        if let Some(cut) = text.rfind('\n') {
            text.truncate(cut);
        }
        text.push_str("\n…");
    }
    Some(text)
}

/// Pick the Windows installer out of a parsed GitHub release payload.
/// Exact `AniStation_<ver>_x64-setup.exe` wins; any other
/// `*-setup.exe` is the fallback (never the MSI).
pub fn parse_release(json: &serde_json::Value) -> Option<ReleaseInfo> {
    let tag = json.get("tag_name")?.as_str()?.trim().to_string();
    let version = tag
        .strip_prefix('v')
        .or_else(|| tag.strip_prefix('V'))
        .unwrap_or(&tag)
        .to_string();
    SemVer::parse(&version)?;
    let html_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("{RELEASES_BASE}/tag/{tag}"));
    let wanted = setup_asset_name(&version);
    let assets = json.get("assets").and_then(|a| a.as_array());
    let pick = |exact: bool| {
        assets.and_then(|assets| {
            assets.iter().find(|asset| {
                let Some(name) = asset.get("name").and_then(|n| n.as_str()) else {
                    return false;
                };
                if exact {
                    name == wanted
                } else {
                    name.ends_with("-setup.exe")
                }
            })
        })
    };
    let asset = pick(true).or_else(|| pick(false));
    let download_url = asset
        .and_then(|a| a.get("browser_download_url"))
        .and_then(|u| u.as_str())
        .map(String::from);
    let asset_size = asset
        .and_then(|a| a.get("size"))
        .and_then(|s| s.as_u64())
        .filter(|s| *s > 0);
    let asset_digest = asset
        .and_then(|a| a.get("digest"))
        .and_then(|d| d.as_str())
        .and_then(|d| d.strip_prefix("sha256:"))
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()));
    let notes = json.get("body").and_then(|b| b.as_str()).and_then(clean_notes);
    Some(ReleaseInfo {
        tag,
        version,
        html_url,
        download_url,
        notes,
        asset_size,
        asset_digest,
    })
}

/* ------------------------- check errors ------------------------- */

/// Why an update check failed, classified so the UI can tell the
/// truth. `message` is user-ready English; `retry_after_secs` is set
/// for rate limits when GitHub says when the quota resets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateCheckError {
    pub kind: &'static str,
    pub message: String,
    pub retry_after_secs: Option<u64>,
}

impl std::fmt::Display for UpdateCheckError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

fn check_err(kind: &'static str, message: impl Into<String>) -> UpdateCheckError {
    UpdateCheckError {
        kind,
        message: message.into(),
        retry_after_secs: None,
    }
}

/// Classify a non-success HTTP status from either GitHub endpoint.
/// A bare 403 from GitHub is, in practice, its abuse/secondary rate
/// limit (the repo is public), so it is reported as rate limiting
/// rather than a connection problem.
pub fn classify_http_error(
    status: u16,
    retry_after: Option<u64>,
    rate_remaining: Option<u64>,
    rate_reset_epoch: Option<u64>,
    now_epoch: u64,
) -> UpdateCheckError {
    match status {
        403 | 429 => {
            let wait = retry_after
                .or_else(|| rate_reset_epoch.map(|reset| reset.saturating_sub(now_epoch)))
                .filter(|w| *w > 0);
            let _ = rate_remaining;
            UpdateCheckError {
                kind: "rate_limited",
                message: "GitHub is rate-limiting update checks from your network. \
                          Please try again later."
                    .to_string(),
                retry_after_secs: wait,
            }
        }
        404 => check_err("not_found", "No AniStation release was found on GitHub."),
        500..=599 => check_err(
            "server",
            format!("GitHub is having problems right now (HTTP {status}). Please try again later."),
        ),
        _ => check_err(
            "http",
            format!("The update check failed (HTTP {status}). Please try again later."),
        ),
    }
}

/// Classify a transport failure. The only class that may mention
/// the user's connection.
fn classify_transport_error(e: &reqwest::Error) -> UpdateCheckError {
    if e.is_timeout() {
        check_err(
            "offline",
            "GitHub took too long to respond. Check your connection and try again.",
        )
    } else {
        check_err(
            "offline",
            "Could not reach GitHub. Check your connection and try again.",
        )
    }
}

/// When both endpoints fail, report the most informative error: a
/// rate limit or server error proves the network works, so it
/// outranks an "offline" from the other attempt.
fn prefer_error(a: UpdateCheckError, b: UpdateCheckError) -> UpdateCheckError {
    fn rank(kind: &str) -> u8 {
        match kind {
            "rate_limited" => 5,
            "server" => 4,
            "not_found" => 3,
            "http" => 2,
            "bad_payload" => 1,
            _ => 0,
        }
    }
    if rank(b.kind) > rank(a.kind) {
        b
    } else {
        a
    }
}

fn header_u64(resp: &reqwest::Response, name: &str) -> Option<u64> {
    resp.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
}

fn now_epoch() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn status_error(resp: &reqwest::Response) -> UpdateCheckError {
    classify_http_error(
        resp.status().as_u16(),
        header_u64(resp, "retry-after"),
        header_u64(resp, "x-ratelimit-remaining"),
        header_u64(resp, "x-ratelimit-reset"),
        now_epoch(),
    )
}

/* ------------------------- check clients ------------------------- */

/// Shared clients, built once. The page client must NOT follow
/// redirects — the `Location` header *is* the answer. No idle
/// pooling: checks are rare, and a pooled connection dropped while
/// idle fails on reuse (first click fails, second works).
fn page_client() -> Result<reqwest::Client, UpdateCheckError> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(UPDATE_CHECK_TIMEOUT)
                .connect_timeout(UPDATE_CONNECT_TIMEOUT_CHECK)
                .pool_max_idle_per_host(0)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| format!("update client: {e}"))
        })
        .clone()
        .map_err(|e| check_err("http", e))
}

fn api_client() -> Result<reqwest::Client, UpdateCheckError> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(UPDATE_CHECK_TIMEOUT)
                .connect_timeout(UPDATE_CONNECT_TIMEOUT_CHECK)
                .pool_max_idle_per_host(0)
                .build()
                .map_err(|e| format!("update client: {e}"))
        })
        .clone()
        .map_err(|e| check_err("http", e))
}

fn user_agent(current: &str) -> String {
    format!("AniStation/{current}")
}

/// Primary check: the rate-limit-free redirect endpoint.
async fn check_via_page(
    client: &reqwest::Client,
    url: &str,
    current: &str,
) -> Result<ReleaseInfo, UpdateCheckError> {
    let resp = client
        .get(url)
        .header(reqwest::header::USER_AGENT, user_agent(current))
        .send()
        .await
        .map_err(|e| classify_transport_error(&e))?;
    let status = resp.status();
    if status.is_redirection() {
        let location = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        return tag_from_location(location)
            .and_then(|tag| release_info_for_tag(&tag))
            .ok_or_else(|| {
                check_err(
                    "bad_payload",
                    "GitHub returned an unexpected response. Please try again later.",
                )
            });
    }
    if status.is_success() {
        return Err(check_err(
            "bad_payload",
            "GitHub returned an unexpected response. Please try again later.",
        ));
    }
    Err(status_error(&resp))
}

/// Fallback / enrichment check: the REST API.
async fn check_via_api(
    client: &reqwest::Client,
    url: &str,
    current: &str,
    timeout: Duration,
) -> Result<ReleaseInfo, UpdateCheckError> {
    let resp = client
        .get(url)
        .timeout(timeout)
        .header(reqwest::header::USER_AGENT, user_agent(current))
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .header("x-github-api-version", "2022-11-28")
        .send()
        .await
        .map_err(|e| classify_transport_error(&e))?;
    if !resp.status().is_success() {
        return Err(status_error(&resp));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| classify_transport_error(&e))?;
    let json: serde_json::Value = serde_json::from_str(&text).map_err(|_| {
        check_err(
            "bad_payload",
            "GitHub returned an unexpected response. Please try again later.",
        )
    })?;
    parse_release(&json).ok_or_else(|| {
        check_err(
            "bad_payload",
            "GitHub returned an unexpected response. Please try again later.",
        )
    })
}

/// The full check: redirect endpoint first (one retry on transient
/// failure), API enrichment only when a newer release exists, API
/// fallback when the redirect endpoint fails.
async fn check_latest_with(
    page: &reqwest::Client,
    api: &reqwest::Client,
    page_url: &str,
    api_url: &str,
    current: &str,
) -> Result<ReleaseInfo, UpdateCheckError> {
    let page_result = match check_via_page(page, page_url, current).await {
        Err(e) if e.kind == "offline" || e.kind == "server" => {
            tokio::time::sleep(UPDATE_RETRY_DELAY).await;
            match check_via_page(page, page_url, current).await {
                Ok(info) => Ok(info),
                Err(retry_err) => Err(prefer_error(e, retry_err)),
            }
        }
        other => other,
    };
    match page_result {
        Ok(info) => {
            if !is_newer(current, &info.tag) {
                return Ok(info);
            }
            match check_via_api(api, api_url, current, UPDATE_ENRICH_TIMEOUT).await {
                Ok(enriched) if enriched.tag == info.tag || is_newer(&info.tag, &enriched.tag) => {
                    let mut enriched = enriched;
                    if enriched.download_url.is_none() {
                        enriched.download_url = info.download_url;
                    }
                    Ok(enriched)
                }
                _ => Ok(info),
            }
        }
        Err(page_err) => match check_via_api(api, api_url, current, UPDATE_CHECK_TIMEOUT).await {
            Ok(info) => Ok(info),
            Err(api_err) => Err(prefer_error(page_err, api_err)),
        },
    }
}

/// Ask GitHub for the latest release.
pub async fn check_latest(current: &str) -> Result<ReleaseInfo, UpdateCheckError> {
    check_latest_with(
        &page_client()?,
        &api_client()?,
        RELEASES_LATEST_PAGE_URL,
        RELEASES_LATEST_URL,
        current,
    )
    .await
}

/* ------------------------- installer download ------------------------- */

/// Why an installer download did not produce a file. `Cancelled` is
/// the user asking to stop, never an alarming error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DownloadError {
    Cancelled,
    Failed(String),
}

impl std::fmt::Display for DownloadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DownloadError::Cancelled => write!(f, "cancelled"),
            DownloadError::Failed(msg) => write!(f, "{msg}"),
        }
    }
}

fn dl_failed(msg: impl Into<String>) -> DownloadError {
    DownloadError::Failed(msg.into())
}

/// What the check learned about the installer asset, verified after
/// the download. Both optional (redirect-only path knows neither).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExpectedAsset {
    pub size: Option<u64>,
    pub sha256: Option<String>,
}

fn download_client() -> Result<reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(UPDATE_CONNECT_TIMEOUT)
                .read_timeout(UPDATE_READ_TIMEOUT)
                .timeout(UPDATE_DOWNLOAD_TIMEOUT)
                .user_agent("AniStation")
                .build()
                .map_err(|e| format!("update client: {e}"))
        })
        .clone()
}

/// Stable `.part` sibling so a retry resumes with a Range request.
/// The installer only appears under its real name once complete.
fn part_path(dest: &Path) -> PathBuf {
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "installer".to_string());
    dest.with_file_name(format!("{name}.part"))
}

/// Stream a release asset to `dest`, progress throttled to one call
/// per 256 KiB (plus the final total). Failure keeps the `.part`
/// for a resuming Retry; Cancel deletes it; size + SHA-256 verify
/// before rename.
pub async fn download_asset<F: FnMut(u64, Option<u64>)>(
    url: &str,
    dest: &Path,
    cancel: &AtomicBool,
    expected: &ExpectedAsset,
    on_progress: F,
) -> Result<PathBuf, DownloadError> {
    let client = download_client().map_err(DownloadError::Failed)?;
    download_asset_with_client(&client, url, dest, cancel, expected, on_progress).await
}

async fn download_asset_with_client<F: FnMut(u64, Option<u64>)>(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    cancel: &AtomicBool,
    expected: &ExpectedAsset,
    mut on_progress: F,
) -> Result<PathBuf, DownloadError> {
    if cancel.load(AtomicOrdering::Relaxed) {
        return Err(DownloadError::Cancelled);
    }
    let part = part_path(dest);
    for attempt in 0..2 {
        let mut resume_from = tokio::fs::metadata(&part)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        if let Some(size) = expected.size {
            if resume_from == size && resume_from > 0 {
                return finish_part(&part, dest, expected).await;
            }
            if resume_from > size {
                let _ = tokio::fs::remove_file(&part).await;
                resume_from = 0;
            }
        }
        let mut req = client.get(url);
        if resume_from > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={resume_from}-"));
        }
        let mut resp = req.send().await.map_err(|e| {
            if e.is_timeout() {
                dl_failed("The download timed out. Check your connection and try again — it will resume where it stopped.")
            } else {
                dl_failed("Could not reach GitHub to download the update. Check your connection and try again — it will resume where it stopped.")
            }
        })?;
        let status = resp.status();
        if status.as_u16() == 416 && resume_from > 0 && attempt == 0 {
            let _ = tokio::fs::remove_file(&part).await;
            continue;
        }
        if !status.is_success() {
            return Err(match status.as_u16() {
                404 => {
                    let _ = tokio::fs::remove_file(&part).await;
                    dl_failed("The installer file was not found on GitHub (HTTP 404). It may still be uploading — try again in a few minutes, or download it from the release page.")
                }
                403 | 429 => dl_failed("GitHub is rate-limiting downloads from your network. Please try again later — it will resume where it stopped."),
                500..=599 => dl_failed(format!("GitHub is having problems right now (HTTP {}). Please try again later — it will resume where it stopped.", status.as_u16())),
                code => dl_failed(format!("The download failed (HTTP {code}). Please try again.")),
            });
        }
        let append = status.as_u16() == 206 && resume_from > 0;
        if status.as_u16() == 206 {
            let range_start = resp
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("bytes "))
                .and_then(|v| v.split('-').next())
                .and_then(|v| v.parse::<u64>().ok());
            if range_start != Some(resume_from) {
                if attempt == 0 {
                    let _ = tokio::fs::remove_file(&part).await;
                    continue;
                }
                return Err(dl_failed("The download could not be resumed. Please try again."));
            }
        }
        let start = if append { resume_from } else { 0 };
        let total = expected.size.or_else(|| {
            resp.content_length()
                .map(|len| if append { start + len } else { len })
        });
        if start > 0 {
            on_progress(start, total);
        }
        let outcome =
            stream_to_part(&mut resp, &part, append, start, total, cancel, &mut on_progress).await;
        return match outcome {
            Ok(done) => {
                if cancel.load(AtomicOrdering::Relaxed) {
                    let _ = tokio::fs::remove_file(&part).await;
                    return Err(DownloadError::Cancelled);
                }
                if done == 0 {
                    let _ = tokio::fs::remove_file(&part).await;
                    return Err(dl_failed("The download was empty. Please try again."));
                }
                if let Some(expected_total) = total {
                    if done < expected_total {
                        return Err(dl_failed(format!(
                            "The download stopped early ({done} of {expected_total} bytes). Try again — it will resume where it stopped."
                        )));
                    }
                    if done > expected_total {
                        let _ = tokio::fs::remove_file(&part).await;
                        return Err(dl_failed(
                            "The downloaded file did not match the expected size, so it was discarded. Please try again.",
                        ));
                    }
                }
                finish_part(&part, dest, expected).await
            }
            Err(DownloadError::Cancelled) => {
                let _ = tokio::fs::remove_file(&part).await;
                Err(DownloadError::Cancelled)
            }
            Err(e) => Err(e),
        };
    }
    Err(dl_failed("The download failed. Please try again."))
}

/// Verify the completed partial and rename it to the installer name.
async fn finish_part(
    part: &Path,
    dest: &Path,
    expected: &ExpectedAsset,
) -> Result<PathBuf, DownloadError> {
    if let Some(size) = expected.size {
        let len = tokio::fs::metadata(part).await.map(|m| m.len()).unwrap_or(0);
        if len != size {
            let _ = tokio::fs::remove_file(part).await;
            return Err(dl_failed(
                "The downloaded file did not match the expected size, so it was discarded. Please try again.",
            ));
        }
    }
    if let Some(want) = &expected.sha256 {
        let bytes = tokio::fs::read(part)
            .await
            .map_err(|_| dl_failed("The download could not be verified. Please try again."))?;
        use sha2::Digest as _;
        let got = format!("{:x}", sha2::Sha256::digest(&bytes));
        if !got.eq_ignore_ascii_case(want) {
            let _ = tokio::fs::remove_file(part).await;
            return Err(dl_failed(
                "The downloaded file failed its integrity check, so it was discarded. Please try again.",
            ));
        }
    }
    tokio::fs::rename(part, dest)
        .await
        .map_err(|e| dl_failed(format!("The installer could not be saved: {e}")))?;
    Ok(dest.to_path_buf())
}

/// Response body → `.part` file, progress + cancellation. Cancel is
/// polled while waiting for bytes so it stays responsive on a stall.
async fn stream_to_part<F: FnMut(u64, Option<u64>)>(
    resp: &mut reqwest::Response,
    part: &Path,
    append: bool,
    start: u64,
    total: Option<u64>,
    cancel: &AtomicBool,
    on_progress: &mut F,
) -> Result<u64, DownloadError> {
    use tokio::io::AsyncWriteExt;
    let mut file = if append {
        tokio::fs::OpenOptions::new().append(true).open(part).await
    } else {
        tokio::fs::File::create(part).await
    }
    .map_err(|e| dl_failed(format!("The installer could not be saved: {e}")))?;
    let mut done: u64 = start;
    let mut reported: u64 = start;
    loop {
        if cancel.load(AtomicOrdering::Relaxed) {
            return Err(DownloadError::Cancelled);
        }
        let chunk = match tokio::time::timeout(Duration::from_millis(200), resp.chunk()).await {
            Ok(result) => result,
            Err(_) => continue,
        };
        match chunk {
            Ok(Some(bytes)) => {
                file.write_all(&bytes)
                    .await
                    .map_err(|e| dl_failed(format!("The installer could not be saved: {e}")))?;
                done += bytes.len() as u64;
                if done - reported >= 256 * 1024 || Some(done) == total {
                    reported = done;
                    on_progress(done, total);
                }
            }
            Ok(None) => break,
            Err(_) => {
                return Err(dl_failed(
                    "The connection dropped during the download. Try again — it will resume where it stopped.",
                ));
            }
        }
    }
    file.sync_all()
        .await
        .map_err(|e| dl_failed(format!("The installer could not be saved: {e}")))?;
    if reported != done {
        on_progress(done, total);
    }
    Ok(done)
}

/* ------------------------- Tauri commands ------------------------- */

/// Cancel/busy flags for the update download. `busy` makes a second
/// download command fail instead of racing the first.
#[derive(Default)]
pub struct UpdateDownloadState {
    pub cancel: Arc<AtomicBool>,
    pub busy: Arc<AtomicBool>,
}

struct UpdateBusyReset(Arc<AtomicBool>);
impl Drop for UpdateBusyReset {
    fn drop(&mut self) {
        self.0.store(false, AtomicOrdering::SeqCst);
    }
}

/// What the update check resolves to. A failure returns `error` +
/// `error_kind` instead of rejecting, so the renderer can fail
/// silently on the automatic check and show the real cause on the
/// manual one.
#[derive(Serialize)]
pub struct UpdateCheckResult {
    pub current: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest: Option<String>,
    pub update_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_digest: Option<String>,
    pub os: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_secs: Option<u64>,
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> UpdateCheckResult {
    let current = app.package_info().version.to_string();
    let os = std::env::consts::OS.to_string();
    match check_latest(&current).await {
        Ok(info) => {
            let update_available = is_newer(&current, &info.tag);
            UpdateCheckResult {
                current,
                latest: Some(info.version.clone()),
                update_available,
                download_url: if update_available {
                    info.download_url
                } else {
                    None
                },
                release_url: Some(info.html_url),
                notes: if update_available { info.notes } else { None },
                download_size: if update_available {
                    info.asset_size
                } else {
                    None
                },
                download_digest: if update_available {
                    info.asset_digest
                } else {
                    None
                },
                os,
                error: None,
                error_kind: None,
                retry_after_secs: None,
            }
        }
        Err(e) => UpdateCheckResult {
            current,
            latest: None,
            update_available: false,
            download_url: None,
            release_url: None,
            notes: None,
            download_size: None,
            download_digest: None,
            os,
            error: Some(e.message),
            error_kind: Some(e.kind.to_string()),
            retry_after_secs: e.retry_after_secs,
        },
    }
}

/// Download the Windows installer into the app-data `updates`
/// folder with `update:progress` events, then launch it and close
/// the app so the installer can replace the running files.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, UpdateDownloadState>,
    url: String,
    filename: String,
    expected_size: Option<u64>,
    expected_digest: Option<String>,
) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("updates install from the Windows setup.exe".to_string());
    }
    if !url.starts_with(DOWNLOAD_PREFIX) {
        return Err("unexpected download url".to_string());
    }
    if state.busy.swap(true, AtomicOrdering::SeqCst) {
        return Err("an update download is already in progress".to_string());
    }
    let _busy = UpdateBusyReset(state.busy.clone());
    state.cancel.store(false, AtomicOrdering::SeqCst);
    let dir = app
        .path()
        .app_data_dir()
        .map(|d| update_dir(&d))
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation").join("updates"));
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create update folder: {e}"))?;
    let _ = cleanup_old_installers(&dir, &app.package_info().version.to_string());
    let file = Path::new(&filename)
        .file_name()
        .ok_or_else(|| "bad installer filename".to_string())?;
    if !file.to_string_lossy().ends_with("-setup.exe") {
        return Err("bad installer filename".to_string());
    }
    let expected = ExpectedAsset {
        size: expected_size.filter(|s| *s > 0),
        sha256: expected_digest
            .map(|d| d.trim().to_ascii_lowercase())
            .filter(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit())),
    };
    let dest = dir.join(file);
    let dest_str = dest.to_string_lossy().into_owned();
    let dest_emit = dest_str.clone();
    let app_emit = app.clone();
    download_asset(&url, &dest, &state.cancel, &expected, |done, total| {
        let _ = app_emit.emit(
            "update:progress",
            serde_json::json!({ "downloaded": done, "total": total, "path": dest_emit }),
        );
    })
    .await
    .map_err(|e| e.to_string())?;
    // Launch detached (no console flash), then close the app.
    crate::api::quiet_command(dest.to_string_lossy().as_ref())
        .spawn()
        .map_err(|e| format!("could not launch installer: {e}"))?;
    tokio::time::sleep(Duration::from_millis(500)).await;
    app.exit(0);
    Ok(dest_str)
}

/// Cancel an in-flight update download. No-op when idle.
#[tauri::command]
pub fn cancel_update_download(state: State<'_, UpdateDownloadState>) {
    state.cancel.store(true, AtomicOrdering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_and_order_versions() {
        assert!(is_newer("0.5.4", "v0.5.5"));
        assert!(is_newer("0.5.9", "v0.5.10"));
        assert!(!is_newer("0.5.5", "v0.5.5"));
        assert!(!is_newer("0.5.5", "v0.5.4"));
        assert!(!is_newer("0.5.5", "not-a-version"));
        assert!(is_newer("0.5.5", "v0.6.0-beta.1"));
        assert!(is_newer("0.6.0-beta.1", "v0.6.0"));
        assert_eq!(SemVer::parse("v0.5"), SemVer::parse("0.5.0"));
        assert_eq!(SemVer::parse("v0.5.5.1"), None);
    }

    #[test]
    fn installer_name_pattern_is_exact() {
        let v = |n: &str| installer_version_from_name(n).map(|s| (s.major, s.minor, s.patch));
        assert_eq!(v("AniStation_0.5.4_x64-setup.exe"), Some((0, 5, 4)));
        assert_eq!(v("AniStation_0.5.4_x64-setup.exe.part"), Some((0, 5, 4)));
        assert_eq!(v("AniStation_0.5.4_x64_en-US.msi"), Some((0, 5, 4)));
        assert_eq!(v("AniStation_0.5.4_x64-setup (1).exe"), Some((0, 5, 4)));
        assert_eq!(v("anistation_0.5.4_X64-SETUP.EXE"), Some((0, 5, 4)));
        for name in [
            "AniStation_0.5_x64-setup.exe",
            "AniStation_v0.5.4_x64-setup.exe",
            "AniStation_0.5.4-beta_x64-setup.exe",
            "AniStation backup.exe",
            "AniFam_2.3.46_x64-setup.exe",
            "setup.exe",
        ] {
            assert_eq!(v(name), None, "{name}");
        }
    }

    #[test]
    fn tag_from_redirect_location() {
        assert_eq!(
            tag_from_location("https://github.com/VertexShihab/AniStation/releases/tag/v0.5.5"),
            Some("v0.5.5".to_string())
        );
        assert_eq!(tag_from_location("https://example.com/nope"), None);
        let info = release_info_for_tag("v0.5.5").unwrap();
        assert_eq!(
            info.download_url.as_deref(),
            Some("https://github.com/VertexShihab/AniStation/releases/download/v0.5.5/AniStation_0.5.5_x64-setup.exe")
        );
    }

    #[test]
    fn parse_release_picks_setup_asset_and_notes() {
        let release = json!({
            "tag_name": "v0.5.5",
            "html_url": "https://github.com/VertexShihab/AniStation/releases/tag/v0.5.5",
            "body": "## What's new\n- **Seanime** UI port\n- Fixed [the player](https://example.com)\n",
            "assets": [
                { "name": "AniStation_0.5.5_x64_en-US.msi",
                  "browser_download_url": "https://example.invalid/msi", "size": 1 },
                { "name": "AniStation_0.5.5_x64-setup.exe",
                  "browser_download_url": "https://github.com/VertexShihab/AniStation/releases/download/v0.5.5/AniStation_0.5.5_x64-setup.exe",
                  "size": 8269553,
                  "digest": "sha256:773AC3761E37F2848C9651548E7807FF72DE2C3B98FD1F7A7813762FF629F6EB" }
            ]
        });
        let info = parse_release(&release).unwrap();
        assert_eq!(info.version, "0.5.5");
        assert_eq!(info.asset_size, Some(8269553));
        assert_eq!(
            info.asset_digest.as_deref(),
            Some("773ac3761e37f2848c9651548e7807ff72de2c3b98fd1f7a7813762ff629f6eb")
        );
        assert_eq!(
            info.notes.as_deref(),
            Some("What's new\nSeanime UI port\nFixed the player")
        );
    }

    #[test]
    fn classify_errors_truthfully() {
        assert_eq!(classify_http_error(403, None, Some(0), None, 0).kind, "rate_limited");
        assert_eq!(classify_http_error(404, None, None, None, 0).kind, "not_found");
        assert_eq!(classify_http_error(502, None, None, None, 0).kind, "server");
        let rl = classify_http_error(429, Some(120), None, None, 0);
        assert_eq!(rl.retry_after_secs, Some(120));
        let a = check_err("offline", "x");
        let b = check_err("rate_limited", "y");
        assert_eq!(prefer_error(a, b).kind, "rate_limited");
    }

    #[test]
    fn cleanup_keeps_newer_installers() {
        let dir = std::env::temp_dir().join(format!("anistation-upd-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in [
            "AniStation_0.5.4_x64-setup.exe",
            "AniStation_0.5.5_x64-setup.exe",
            "AniStation_0.6.0_x64-setup.exe",
            "AniFam_2.3.46_x64-setup.exe",
            "notes.txt",
        ] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let out = cleanup_old_installers(&dir, "0.5.5");
        assert_eq!(out.removed.len(), 2);
        assert!(dir.join("AniStation_0.6.0_x64-setup.exe").exists());
        assert!(dir.join("AniFam_2.3.46_x64-setup.exe").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
