//! Episode downloads: manifest + background downloads + disk usage.
//!
//! A download fetches sources through the same `ApiClient` chain as
//! playback (`/v2/anime/sources`, proxy `PlaybackCtx` headers + playlist
//! key), downloads the highest-bandwidth variant, and stores the
//! segments **as-is** (raw AES-128 ciphertext disguised as `.png`/`.webp`)
//! plus `key.bin` and a locally rewritten `master.m3u8` under
//! `<downloadDir>/<anilistId>-<episode>-<type>/`. The proxy serves those
//! files back offline at `GET /dl/<id>/<file>` (see `hls.rs`).
//!
//! Manifest: `<downloadDir>/manifest.json`, guarded by a tokio Mutex in
//! `DownloadsState`. No new crates: disk free/total comes from `df -k`
//! (Linux) / PowerShell `Get-PSDrive` (Windows), parsed defensively.

use crate::api::AppState;
use crate::hls::{decode_b64url_key, decode_playlist, resolve_url, PlaybackCtx};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
#[cfg(target_os = "windows")]
use std::path::Component;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

pub const DOWNLOAD_DIR_FILE: &str = "download_dir.txt";
pub const MANIFEST_FILE: &str = "manifest.json";

/// One manifest row. Field names are the camelCase wire names the
/// frontend expects.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct DownloadEntry {
    pub id: String,
    #[serde(rename = "anilistId")]
    pub anilist_id: i64,
    pub title: String,
    pub cover: String,
    pub episode: u32,
    #[serde(rename = "type_")]
    pub type_: String,
    pub provider: String,
    pub quality: String,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
    #[serde(rename = "downloadedBytes")]
    pub downloaded_bytes: u64,
    /// "downloading" | "done" | "error"
    pub status: String,
    pub error: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

/// Shared download state. `app_data_dir` is set once in `setup`
/// (std Mutex so the sync setup closure can set it); the manifest lock
/// serialises manifest read-modify-write cycles.
pub struct DownloadsState {
    pub app_data_dir: std::sync::Mutex<Option<PathBuf>>,
    pub manifest_lock: Mutex<()>,
}

impl DownloadsState {
    pub fn new() -> Self {
        Self {
            app_data_dir: std::sync::Mutex::new(None),
            manifest_lock: Mutex::new(()),
        }
    }

    pub fn set_app_data_dir(&self, dir: PathBuf) {
        if let Ok(mut guard) = self.app_data_dir.lock() {
            *guard = Some(dir);
        }
    }

    pub fn app_data_dir(&self) -> PathBuf {
        self.app_data_dir
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(|| std::env::temp_dir().join("anistation-desktop"))
    }

    /// Current download dir: the persisted override if one exists, else
    /// the OS default.
    pub async fn download_dir(&self) -> PathBuf {
        resolve_download_dir(&self.app_data_dir())
    }
}

/// Default dir: `~/Downloads/AniStation` (Windows:
/// `%USERPROFILE%\Downloads\AniStation`).
pub fn default_download_dir() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);
    match home {
        Some(h) => h.join("Downloads").join("AniStation"),
        None => std::env::temp_dir().join("AniStation"),
    }
}

/// Resolve the download dir for an app data dir: read the override file
/// (`download_dir.txt`) if present and non-empty, else the default.
pub fn resolve_download_dir(app_data_dir: &Path) -> PathBuf {
    let override_path = app_data_dir.join(DOWNLOAD_DIR_FILE);
    if let Ok(text) = std::fs::read_to_string(&override_path) {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_download_dir()
}

pub fn manifest_path(dir: &Path) -> PathBuf {
    dir.join(MANIFEST_FILE)
}

/// Load the manifest; missing or corrupt files read as an empty list
/// (a corrupt manifest must not block the UI).
pub fn load_manifest(dir: &Path) -> Vec<DownloadEntry> {
    std::fs::read_to_string(manifest_path(dir))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

pub fn save_manifest(dir: &Path, entries: &[DownloadEntry]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let text = serde_json::to_string_pretty(entries)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(manifest_path(dir), text)
}

/// Recursive total size of a directory tree (0 when missing).
pub fn dir_size(dir: &Path) -> u64 {
    fn walk(path: &Path, total: &mut u64) {
        if let Ok(md) = std::fs::metadata(path) {
            if md.is_file() {
                *total += md.len();
                return;
            }
        }
        if let Ok(rd) = std::fs::read_dir(path) {
            for entry in rd.flatten() {
                walk(&entry.path(), total);
            }
        }
    }
    let mut total = 0;
    walk(dir, &mut total);
    total
}

/// (freeBytes, totalBytes) for the filesystem holding `dir`.
/// Parsed defensively: any failure yields (0, 0), never an error.
pub fn disk_space(dir: &Path) -> (u64, u64) {
    #[cfg(target_os = "windows")]
    {
        disk_space_windows(dir)
    }
    #[cfg(not(target_os = "windows"))]
    {
        disk_space_unix(dir)
    }
}

#[cfg(not(target_os = "windows"))]
fn disk_space_unix(dir: &Path) -> (u64, u64) {
    // `df` needs an existing path; walk up to the nearest existing ancestor.
    let mut target = dir.to_path_buf();
    loop {
        if target.exists() {
            break;
        }
        match target.parent() {
            Some(p) if !p.as_os_str().is_empty() => target = p.to_path_buf(),
            _ => return (0, 0),
        }
    }
    let out = std::process::Command::new("df")
        .arg("-k")
        .arg(&target)
        .output();
    let Ok(out) = out else { return (0, 0) };
    if !out.status.success() {
        return (0, 0);
    }
    let text = String::from_utf8_lossy(&out.stdout);
    // Header line, then: filesystem 1K-blocks Used Available Use% Mounted
    for line in text.lines().skip(1) {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() >= 4 {
            if let (Ok(total_kb), Ok(avail_kb)) =
                (fields[1].parse::<u64>(), fields[3].parse::<u64>())
            {
                return (avail_kb * 1024, total_kb * 1024);
            }
        }
    }
    (0, 0)
}

#[cfg(target_os = "windows")]
fn disk_space_windows(dir: &Path) -> (u64, u64) {
    // Drive letter from the path, e.g. `C:` from `C:\Users\…\Downloads`.
    let drive = dir
        .components()
        .find_map(|c| match c {
            Component::Prefix(p) => p.as_os_str().to_str().map(|s| s.to_string()),
            _ => None,
        })
        .unwrap_or_else(|| "C:".to_string());
    let letter = drive.trim_end_matches(':');
    let script = format!("(Get-PSDrive {letter}).Free; (Get-PSDrive {letter}).Used");
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output();
    let Ok(out) = out else { return (0, 0) };
    if !out.status.success() {
        return (0, 0);
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut nums = text.lines().filter_map(|l| l.trim().parse::<u64>().ok());
    match (nums.next(), nums.next()) {
        (Some(free), Some(used)) => (free, free + used),
        _ => (0, 0),
    }
}

// ---------------------------------------------------------------------------
// Filename sanitising (unit-tested)
// ---------------------------------------------------------------------------

/// Strip path separators / traversal out of a user-supplied filename.
/// `"../evil.json"` -> `"evil.json"`, `"a/b.txt"` -> `"b.txt"`,
/// `"plain.json"` unchanged. Never returns an empty string.
pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !c.is_control()).collect();
    let last = cleaned
        .replace('\\', "/")
        .split('/')
        .rev()
        .find(|s| !s.is_empty() && *s != "." && *s != "..")
        .unwrap_or("")
        .trim_start_matches('.')
        .to_string();
    if last.is_empty() {
        "file".to_string()
    } else {
        last
    }
}

/// Segment filename from a segment URL's path: keep the original name
/// when it is a plain safe filename, else `seg-NNNN` + the original
/// extension (default `.ts`).
pub fn safe_segment_name(url: &str, index: usize) -> String {
    let base = url
        .split('?')
        .next()
        .unwrap_or("")
        .rsplit('/')
        .next()
        .unwrap_or("");
    let safe = !base.is_empty()
        && base.len() <= 128
        && !base.contains("..")
        && base
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_');
    if safe {
        return base.to_string();
    }
    let ext = Path::new(base)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or("ts");
    format!("seg-{index:04}.{ext}")
}

// ---------------------------------------------------------------------------
// Playlist parsing (unit-tested)
// ---------------------------------------------------------------------------

/// One variant from a master playlist.
#[derive(Clone, Debug, PartialEq)]
pub struct Variant {
    pub bandwidth: u64,
    pub resolution: Option<String>,
    pub uri: String,
}

fn attr_value(attrs: &str, key: &str) -> Option<String> {
    for part in attrs.split(',') {
        let part = part.trim();
        if let Some(rest) = part.strip_prefix(key).and_then(|r| r.strip_prefix('=')) {
            let rest = rest.trim_matches('"');
            return Some(rest.to_string());
        }
    }
    None
}

/// Parse `#EXT-X-STREAM-INF` variants out of a master playlist.
pub fn parse_master_variants(text: &str) -> Vec<Variant> {
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if let Some(attrs) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            let bandwidth = attr_value(attrs, "BANDWIDTH")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let resolution = attr_value(attrs, "RESOLUTION");
            // The variant URI is the next non-tag line.
            for next in lines.iter().skip(i + 1) {
                let next = next.trim();
                if next.is_empty() {
                    continue;
                }
                if next.starts_with('#') {
                    break;
                }
                out.push(Variant {
                    bandwidth,
                    resolution,
                    uri: next.to_string(),
                });
                break;
            }
        }
    }
    out
}

/// Highest-bandwidth variant wins (first on a tie).
pub fn pick_best_variant(variants: &[Variant]) -> Option<&Variant> {
    variants.iter().max_by_key(|v| v.bandwidth)
}

/// Height (in pixels) of a variant, from its `RESOLUTION=WxH` tag.
pub fn variant_height(v: &Variant) -> Option<u32> {
    v.resolution
        .as_deref()
        .and_then(|res| res.rsplit('x').next())
        .and_then(|h| h.parse::<u32>().ok())
        .filter(|h| *h > 0)
}

/// Pick a variant for a requested height ("1080p" / "720p" / "360p"):
/// the highest variant whose height does not exceed the request; if every
/// variant is taller, the smallest one; `None` means best available.
/// Used by the Download All sheet's quality pills.
pub fn pick_variant_for_height(variants: &[Variant], height: Option<u32>) -> Option<&Variant> {
    let Some(want) = height else {
        return pick_best_variant(variants);
    };
    let mut under: Option<&Variant> = None;
    let mut smallest: Option<&Variant> = None;
    for v in variants {
        let h = variant_height(v).unwrap_or(u32::MAX);
        let smallest_h = smallest.map(|s| variant_height(s).unwrap_or(u32::MAX));
        if smallest_h.is_none() || h < smallest_h.unwrap() {
            smallest = Some(v);
        }
        if h <= want {
            let under_h = under.map(|u| variant_height(u).unwrap_or(0));
            if under_h.is_none() || h > under_h.unwrap() {
                under = Some(v);
            }
        }
    }
    under.or(smallest)
}

/// Parse a quality label ("1080p", "720p", "360p", "Auto") to a height.
pub fn parse_quality_height(q: Option<&str>) -> Option<u32> {
    q.and_then(|s| s.trim_end_matches(['p', 'P']).parse::<u32>().ok())
        .filter(|h| *h > 0)
}

/// Quality label from a variant, e.g. `1440x1080` -> `"1080p"`.
pub fn quality_label(variant: Option<&Variant>) -> String {
    match variant.and_then(|v| v.resolution.as_deref()) {
        Some(res) => match res.rsplit('x').next().and_then(|h| h.parse::<u32>().ok()) {
            Some(h) if h > 0 => format!("{h}p"),
            _ => "Auto".to_string(),
        },
        None => "Auto".to_string(),
    }
}

/// Parsed variant (media) playlist.
#[derive(Clone, Debug, Default)]
pub struct VariantMedia {
    pub version: Option<String>,
    pub target_duration: Option<String>,
    pub media_sequence: Option<String>,
    pub key_uri: Option<String>,
    pub key_iv: Option<String>,
    /// (EXTINF duration string, segment URI)
    pub segments: Vec<(String, String)>,
}

pub fn parse_variant_playlist(text: &str) -> VariantMedia {
    let mut media = VariantMedia::default();
    let lines: Vec<&str> = text.lines().collect();
    for (i, line) in lines.iter().enumerate() {
        let line = line.trim();
        if let Some(v) = line.strip_prefix("#EXT-X-VERSION:") {
            media.version = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("#EXT-X-TARGETDURATION:") {
            media.target_duration = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media.media_sequence = Some(v.trim().to_string());
        } else if let Some(attrs) = line.strip_prefix("#EXT-X-KEY:") {
            media.key_uri = attr_value(attrs, "URI");
            media.key_iv = attr_value(attrs, "IV");
        } else if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let duration = rest.split(',').next().unwrap_or("").trim().to_string();
            for next in lines.iter().skip(i + 1) {
                let next = next.trim();
                if next.is_empty() {
                    continue;
                }
                if next.starts_with('#') {
                    break;
                }
                media.segments.push((duration, next.to_string()));
                break;
            }
        }
    }
    media
}

/// Build the local `master.m3u8`: a single-variant media playlist that
/// references the downloaded local files, preserving the original
/// `#EXT-X-KEY` URI (`key.bin`) + IV, version, target duration and media
/// sequence.
pub fn build_local_master(media: &VariantMedia, local_names: &[String]) -> String {
    let mut out = String::new();
    out.push_str("#EXTM3U\n");
    out.push_str(&format!(
        "#EXT-X-VERSION:{}\n",
        media.version.as_deref().unwrap_or("3")
    ));
    out.push_str(&format!(
        "#EXT-X-TARGETDURATION:{}\n",
        media.target_duration.as_deref().unwrap_or("10")
    ));
    out.push_str(&format!(
        "#EXT-X-MEDIA-SEQUENCE:{}\n",
        media.media_sequence.as_deref().unwrap_or("0")
    ));
    if media.key_uri.is_some() {
        match &media.key_iv {
            Some(iv) => out.push_str(&format!(
                "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV={iv}\n"
            )),
            None => out.push_str("#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n"),
        }
    }
    for ((duration, _), name) in media.segments.iter().zip(local_names.iter()) {
        out.push_str(&format!("#EXTINF:{duration},\n{name}\n"));
    }
    out.push_str("#EXT-X-ENDLIST\n");
    out
}

// ---------------------------------------------------------------------------
// Manifest helpers
// ---------------------------------------------------------------------------

async fn update_manifest_entry<F>(state: &DownloadsState, dir: &Path, id: &str, update: F)
where
    F: FnOnce(&mut DownloadEntry),
{
    let _guard = state.manifest_lock.lock().await;
    let mut entries = load_manifest(dir);
    if let Some(entry) = entries.iter_mut().find(|e| e.id == id) {
        update(entry);
        let _ = save_manifest(dir, &entries);
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Forget a custom download dir (delete the override file) and go back to
/// the default `~/Downloads/AniStation`. The Download All sheet's
/// "Internal" location uses this.
#[tauri::command]
pub async fn reset_download_dir(state: State<'_, AppState>) -> Result<Value, String> {
    let app_data = state.downloads.app_data_dir();
    let _ = tokio::fs::remove_file(app_data.join(DOWNLOAD_DIR_FILE)).await;
    let dir = default_download_dir();
    *state.proxy.download_dir.lock().await = Some(dir.clone());
    Ok(json!({ "dir": dir.to_string_lossy() }))
}

#[tauri::command]
pub async fn get_download_dir(state: State<'_, AppState>) -> Result<Value, String> {
    let dir = state.downloads.download_dir().await;
    Ok(json!({ "dir": dir.to_string_lossy() }))
}

#[tauri::command]
pub async fn set_download_dir(state: State<'_, AppState>, path: String) -> Result<Value, String> {
    let dir = PathBuf::from(path.trim());
    if dir.as_os_str().is_empty() {
        return Err("download dir must not be empty".to_string());
    }
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("could not create {dir:?}: {e}"))?;
    // Persist the override, then point the proxy at the new dir.
    let app_data = state.downloads.app_data_dir();
    tokio::fs::create_dir_all(&app_data)
        .await
        .map_err(|e| format!("could not create app data dir: {e}"))?;
    tokio::fs::write(
        app_data.join(DOWNLOAD_DIR_FILE),
        dir.to_string_lossy().as_bytes(),
    )
    .await
    .map_err(|e| format!("could not persist download dir: {e}"))?;
    *state.proxy.download_dir.lock().await = Some(dir.clone());
    Ok(json!({ "dir": dir.to_string_lossy() }))
}

#[tauri::command]
pub async fn disk_usage(state: State<'_, AppState>) -> Result<Value, String> {
    let dir = state.downloads.download_dir().await;
    let used = dir_size(&dir);
    let (free, total) = disk_space(&dir);
    Ok(json!({
        "downloadDir": dir.to_string_lossy(),
        "usedBytes": used,
        "freeBytes": free,
        "totalBytes": total,
    }))
}

async fn list_entries(state: &State<'_, AppState>) -> Vec<DownloadEntry> {
    let dir = state.downloads.download_dir().await;
    load_manifest(&dir)
}

#[tauri::command]
pub async fn dl_list(state: State<'_, AppState>) -> Result<Vec<DownloadEntry>, String> {
    Ok(list_entries(&state).await)
}

/// Same list as `dl_list`; the frontend polls this for progress.
#[tauri::command]
pub async fn dl_progress(state: State<'_, AppState>) -> Result<Vec<DownloadEntry>, String> {
    Ok(list_entries(&state).await)
}

/// The argument list is the Tauri command contract (one arg per
/// frontend field), so the arity lint is allowed here.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn dl_start(
    app: AppHandle,
    state: State<'_, AppState>,
    anilist_id: i64,
    mal_id: i64,
    episode: u32,
    type_: String,
    provider: String,
    title: String,
    cover: String,
    quality: Option<String>,
    subtitle_lang: Option<String>,
) -> Result<Value, String> {
    let quality_height = parse_quality_height(quality.as_deref());
    let id = format!("{anilist_id}-{episode}-{type_}");
    let dir = state.downloads.download_dir().await;
    {
        let _guard = state.downloads.manifest_lock.lock().await;
        let mut entries = load_manifest(&dir);
        if let Some(existing) = entries.iter().find(|e| e.id == id) {
            if existing.status == "done" {
                // Must NOT re-download a finished episode.
                return Ok(json!({ "id": id }));
            }
        }
        entries.retain(|e| e.id != id);
        entries.push(DownloadEntry {
            id: id.clone(),
            anilist_id,
            title,
            cover,
            episode,
            type_: type_.clone(),
            provider: provider.clone(),
            quality: String::new(),
            size_bytes: 0,
            downloaded_bytes: 0,
            status: "downloading".to_string(),
            error: None,
            created_at: chrono::Utc::now().timestamp(),
        });
        save_manifest(&dir, &entries).map_err(|e| format!("could not write manifest: {e}"))?;
    }
    let task_app = app.clone();
    let spawn_id = id.clone();
    tauri::async_runtime::spawn(async move {
        run_download(
            task_app,
            spawn_id,
            anilist_id,
            mal_id,
            episode,
            type_,
            provider,
            quality_height,
            subtitle_lang,
        )
        .await;
    });
    Ok(json!({ "id": id }))
}

#[tauri::command]
pub async fn dl_delete(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    let dir = state.downloads.download_dir().await;
    let folder = dir.join(&id);
    let existed = folder.exists();
    let _ = tokio::fs::remove_dir_all(&folder).await;
    let _guard = state.downloads.manifest_lock.lock().await;
    let mut entries = load_manifest(&dir);
    let had_entry = entries.iter().any(|e| e.id == id);
    entries.retain(|e| e.id != id);
    let _ = save_manifest(&dir, &entries);
    Ok(json!({ "id": id, "deleted": existed || had_entry }))
}

/// Write UTF-8 `content` into `<downloadDir>/<subdir>/<filename>`,
/// creating parent dirs. The filename is sanitised so it can never
/// escape the target dir (see `sanitize_filename`).
#[tauri::command]
pub async fn save_text_file(
    state: State<'_, AppState>,
    filename: String,
    content: String,
    subdir: String,
) -> Result<Value, String> {
    let dir = state.downloads.download_dir().await;
    let clean = sanitize_filename(&filename);
    let mut target = dir;
    for part in subdir.split(['/', '\\']) {
        if part.is_empty() || part == "." || part == ".." {
            continue;
        }
        target.push(part);
    }
    target.push(&clean);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("could not create {parent:?}: {e}"))?;
    }
    tokio::fs::write(&target, content.as_bytes())
        .await
        .map_err(|e| format!("could not write {target:?}: {e}"))?;
    Ok(json!({ "path": target.to_string_lossy() }))
}

/// Delete `schedule_cache.json` and any other cache JSON files in the app
/// data dir. `session.txt` is never touched. Never errors.
#[tauri::command]
pub async fn clear_cache(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| state.downloads.app_data_dir());
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let is_cache_json = name == "schedule_cache.json"
                || (name.ends_with(".json") && name.contains("cache"));
            if is_cache_json {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(json!({ "cleared": true }))
}

// ---------------------------------------------------------------------------
// Background download worker
// ---------------------------------------------------------------------------

async fn fetch_bytes(
    client: &reqwest::Client,
    url: &str,
    headers: &HashMap<String, String>,
) -> Result<Vec<u8>, String> {
    let mut req = client.get(url);
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("fetch {url} failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {status} fetching {url}"));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("read {url} failed: {e}"))
}

/// Decode a fetched playlist body: base64-XOR wrapped (shiro et al.) or
/// plaintext (mimi). Returns `None` when the body is not a playlist.
fn decode_playlist_body(body: &[u8], key: &[u8]) -> Option<String> {
    if let Some(text) = decode_playlist(body, key) {
        return Some(text);
    }
    if let Ok(text) = std::str::from_utf8(body) {
        if text.trim_start().starts_with("#EXTM3U") {
            return Some(text.to_string());
        }
    }
    None
}

#[allow(clippy::too_many_arguments)]
async fn run_download(
    app: AppHandle,
    id: String,
    anilist_id: i64,
    mal_id: i64,
    episode: u32,
    type_: String,
    provider: String,
    quality_height: Option<u32>,
    subtitle_lang: Option<String>,
) {
    let state = app.state::<AppState>();
    let dir = state.downloads.download_dir().await;
    let result: Result<(String, u64), String> = run_download_inner(
        &state,
        &dir,
        &id,
        anilist_id,
        mal_id,
        episode,
        &type_,
        &provider,
        quality_height,
        subtitle_lang.as_deref(),
    )
    .await;
    match result {
        Ok((quality, downloaded)) => {
            let size = dir_size(&dir.join(&id));
            update_manifest_entry(&state.downloads, &dir, &id, |e| {
                e.status = "done".to_string();
                e.error = None;
                e.quality = quality;
                e.size_bytes = size;
                e.downloaded_bytes = downloaded;
            })
            .await;
        }
        Err(msg) => {
            update_manifest_entry(&state.downloads, &dir, &id, |e| {
                e.status = "error".to_string();
                e.error = Some(msg);
            })
            .await;
        }
    }
}

/// Mirrors `dl_start`'s argument list; the arity lint is allowed.
#[allow(clippy::too_many_arguments)]
async fn run_download_inner(
    state: &State<'_, AppState>,
    dir: &Path,
    id: &str,
    anilist_id: i64,
    mal_id: i64,
    episode: u32,
    type_: &str,
    provider: &str,
    quality_height: Option<u32>,
    subtitle_lang: Option<&str>,
) -> Result<(String, u64), String> {
    // 1. Sources via the same ApiClient as playback.
    let data = state
        .api
        .get(&format!(
            "/v2/anime/sources?animeId={anilist_id}&malId={mal_id}&episodeNumber={episode}&type={type_}&providerId={provider}"
        ))
        .await?;
    let master_url = data
        .get("sources")
        .and_then(|s| s.as_array())
        .and_then(|s| s.first())
        .and_then(|s| s.get("url"))
        .and_then(|u| u.as_str())
        .ok_or_else(|| "sources response has no sources[0].url".to_string())?
        .to_string();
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
    // Subtitle track for the requested language ("English", "Japanese",
    // "Off"/None): matched on lang or label, best-effort (see step 4b).
    let subtitle_url = subtitle_lang.and_then(|want| {
        let want = want.to_lowercase();
        if want == "off" || want.is_empty() {
            return None;
        }
        data.get("tracks")
            .and_then(|t| t.as_array())
            .and_then(|tracks| {
                tracks
                    .iter()
                    .find(|t| {
                        let lang = t
                            .get("lang")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_lowercase();
                        let label = t
                            .get("label")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_lowercase();
                        lang.contains(&want) || label.contains(&want)
                    })
                    .and_then(|t| t.get("url"))
                    .and_then(|u| u.as_str())
                    .map(str::to_string)
            })
    });
    // Remember the playback context exactly like `api_sources` does.
    {
        let mut guard = state.proxy.ctx.lock().await;
        *guard = Some(PlaybackCtx {
            headers: headers.clone(),
            playlist_key: playlist_key.clone(),
        });
    }

    // 2. Master playlist (wrapped or plaintext).
    let master_body = fetch_bytes(&state.api.client, &master_url, &headers).await?;
    let master_text = decode_playlist_body(&master_body, &playlist_key)
        .ok_or_else(|| "master playlist could not be decoded".to_string())?;

    // 3. Requested-height variant (or the best one when no quality was
    // picked, or the master itself when it is already a media playlist).
    let variants = parse_master_variants(&master_text);
    let (variant_url, variant_text, quality) =
        match pick_variant_for_height(&variants, quality_height) {
            Some(best) => {
                let url = resolve_url(&master_url, &best.uri);
                let body = fetch_bytes(&state.api.client, &url, &headers).await?;
                let text = decode_playlist_body(&body, &playlist_key)
                    .ok_or_else(|| "variant playlist could not be decoded".to_string())?;
                (url, text, quality_label(Some(best)))
            }
            None => (master_url.clone(), master_text, "Auto".to_string()),
        };
    let media = parse_variant_playlist(&variant_text);
    if media.segments.is_empty() {
        return Err("variant playlist has no segments".to_string());
    }

    // 4. Write segments + key.bin into <downloadDir>/<id>/.
    let folder = dir.join(id);
    tokio::fs::create_dir_all(&folder)
        .await
        .map_err(|e| format!("could not create {folder:?}: {e}"))?;
    let mut downloaded: u64 = 0;
    if let Some(key_uri) = &media.key_uri {
        let key_url = resolve_url(&variant_url, key_uri);
        let key_bytes = fetch_bytes(&state.api.client, &key_url, &headers).await?;
        tokio::fs::write(folder.join("key.bin"), &key_bytes)
            .await
            .map_err(|e| format!("could not write key.bin: {e}"))?;
        downloaded += key_bytes.len() as u64;
    }
    // 4b. Subtitle track (best-effort): a failed fetch must not fail the
    // episode download, so errors are logged to the file log only.
    if let Some(sub_url) = &subtitle_url {
        match fetch_bytes(&state.api.client, sub_url, &headers).await {
            Ok(bytes) => {
                let ext = sub_url
                    .rsplit('.')
                    .next()
                    .unwrap_or("ass")
                    .split(['?', '#'])
                    .next()
                    .unwrap_or("ass");
                let ext = if ["ass", "srt", "vtt"].contains(&ext) {
                    ext
                } else {
                    "ass"
                };
                let name = format!("subtitle.{ext}");
                if tokio::fs::write(folder.join(&name), &bytes).await.is_ok() {
                    downloaded += bytes.len() as u64;
                }
            }
            Err(e) => crate::log_msg(&format!("[anistation] subtitle fetch failed: {e}")),
        }
    }
    let mut local_names: Vec<String> = Vec::with_capacity(media.segments.len());
    for (i, (_, uri)) in media.segments.iter().enumerate() {
        let seg_url = resolve_url(&variant_url, uri);
        let bytes = fetch_bytes(&state.api.client, &seg_url, &headers).await?;
        let name = safe_segment_name(&seg_url, i);
        tokio::fs::write(folder.join(&name), &bytes)
            .await
            .map_err(|e| format!("could not write {name}: {e}"))?;
        downloaded += bytes.len() as u64;
        local_names.push(name);
        // Progress: update the manifest after each segment.
        let done = downloaded;
        update_manifest_entry(&state.downloads, dir, id, |e| {
            e.downloaded_bytes = done;
        })
        .await;
    }

    // 5. Local master.m3u8 referencing the local files.
    let local_master = build_local_master(&media, &local_names);
    tokio::fs::write(folder.join("master.m3u8"), local_master.as_bytes())
        .await
        .map_err(|e| format!("could not write master.m3u8: {e}"))?;

    Ok((quality, downloaded))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_MASTER: &str = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=1024000,RESOLUTION=854x480\nindex-480.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3888000,RESOLUTION=1440x1080\nindex-1080.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=512000,RESOLUTION=640x360\nindex-360.m3u8\n";

    const SAMPLE_VARIANT: &str = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x00000000000000000000000000000001\n#EXTINF:6.0,\nseg-0-f1-v1-a0.png\n#EXTINF:6.0,\nseg-1-f1-v1-a0.png\n#EXT-X-ENDLIST\n";

    #[test]
    fn manifest_serde_roundtrip_and_status_transitions() {
        let entry = DownloadEntry {
            id: "123-1-sub".to_string(),
            anilist_id: 123,
            title: "Test Anime".to_string(),
            cover: "https://example.com/cover.jpg".to_string(),
            episode: 1,
            type_: "sub".to_string(),
            provider: "shiro".to_string(),
            quality: String::new(),
            size_bytes: 0,
            downloaded_bytes: 0,
            status: "downloading".to_string(),
            error: None,
            created_at: 1_764_000_000,
        };
        let text = serde_json::to_string(&vec![entry.clone()]).unwrap();
        // Wire shape: camelCase keys the frontend reads.
        assert!(text.contains("\"anilistId\":123"));
        assert!(text.contains("\"downloadedBytes\":0"));
        assert!(text.contains("\"status\":\"downloading\""));
        let back: Vec<DownloadEntry> = serde_json::from_str(&text).unwrap();
        assert_eq!(back, vec![entry]);

        // Status transitions: downloading -> done -> error.
        let mut e = back[0].clone();
        e.status = "done".to_string();
        e.size_bytes = 12_345;
        e.quality = "1080p".to_string();
        assert_eq!(e.status, "done");
        e.status = "error".to_string();
        e.error = Some("boom".to_string());
        let text = serde_json::to_string(&e).unwrap();
        let back: DownloadEntry = serde_json::from_str(&text).unwrap();
        assert_eq!(back.status, "error");
        assert_eq!(back.error.as_deref(), Some("boom"));
    }

    #[test]
    fn highest_bandwidth_variant_wins() {
        let variants = parse_master_variants(SAMPLE_MASTER);
        assert_eq!(variants.len(), 3);
        let best = pick_best_variant(&variants).unwrap();
        assert_eq!(best.bandwidth, 3_888_000);
        assert_eq!(best.resolution.as_deref(), Some("1440x1080"));
        assert_eq!(best.uri, "index-1080.m3u8");
        assert_eq!(quality_label(Some(best)), "1080p");
        assert_eq!(quality_label(None), "Auto");
    }

    #[test]
    fn local_master_preserves_key_and_rewrites_segments() {
        let media = parse_variant_playlist(SAMPLE_VARIANT);
        assert_eq!(media.segments.len(), 2);
        assert_eq!(media.key_uri.as_deref(), Some("key.bin"));
        assert_eq!(
            media.key_iv.as_deref(),
            Some("0x00000000000000000000000000000001")
        );
        let local = build_local_master(
            &media,
            &["seg-0000.png".to_string(), "seg-0001.png".to_string()],
        );
        assert!(local.starts_with("#EXTM3U\n#EXT-X-VERSION:3\n"));
        assert!(local.contains("#EXT-X-TARGETDURATION:6\n"));
        assert!(local.contains("#EXT-X-MEDIA-SEQUENCE:0\n"));
        assert!(local.contains(
            "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x00000000000000000000000000000001\n"
        ));
        assert!(local.contains("#EXTINF:6.0,\nseg-0000.png\n"));
        assert!(local.contains("#EXTINF:6.0,\nseg-0001.png\n"));
        // No upstream URLs leak into the local playlist.
        assert!(!local.contains("http"));
        assert!(local.contains("#EXT-X-ENDLIST\n"));
    }

    #[test]
    fn disk_usage_returns_numbers_without_erroring() {
        let dir = std::env::temp_dir().join("anistation-disk-usage-test");
        let _ = std::fs::create_dir_all(&dir);
        let (free, total) = disk_space(&dir);
        // On this VM df works; either way the function must not panic and
        // must return coherent numbers (free <= total when known).
        if total > 0 {
            assert!(free <= total, "free {free} <= total {total}");
        }
        assert_eq!(dir_size(&dir), 0);
        // Missing dir: used 0, disk numbers still from the parent fs.
        // Total is stable; free may move by a block between two `df`
        // calls (other processes write), so only bound it.
        let missing = dir.join("does-not-exist");
        assert_eq!(dir_size(&missing), 0);
        let (free2, total2) = disk_space(&missing);
        assert_eq!(total2, total);
        assert!(free2 <= total2);
    }

    #[test]
    fn default_download_dir_ends_with_anistation() {
        let dir = default_download_dir();
        assert_eq!(dir.file_name().and_then(|n| n.to_str()), Some("AniStation"));
        assert!(dir.to_string_lossy().contains("Downloads"));
    }

    #[test]
    fn filename_sanitizer_never_escapes() {
        assert_eq!(sanitize_filename("../evil.json"), "evil.json");
        assert_eq!(sanitize_filename("..\\evil.json"), "evil.json");
        assert_eq!(sanitize_filename("a/b/c.json"), "c.json");
        assert_eq!(
            sanitize_filename("backup.anistationbackup"),
            "backup.anistationbackup"
        );
        assert_eq!(sanitize_filename("../../"), "file");
        assert_eq!(sanitize_filename(""), "file");
        // A sanitised name joined under the target dir stays inside it.
        let target = Path::new("/tmp/dl/Backups").join(sanitize_filename("../evil.json"));
        assert_eq!(target, Path::new("/tmp/dl/Backups/evil.json"));
    }

    #[test]
    fn segment_names_keep_safe_originals() {
        assert_eq!(
            safe_segment_name("https://cdn.example/x/seg-0-f1-v1-a0.png", 0),
            "seg-0-f1-v1-a0.png"
        );
        assert_eq!(
            safe_segment_name("https://cdn.example/x/seg-0-f1-v1-a0.png?token=abc", 0),
            "seg-0-f1-v1-a0.png"
        );
        assert_eq!(
            safe_segment_name("https://cdn.example/x/%2e%2e%2fweird", 3),
            "seg-0003.ts"
        );
    }
    #[test]
    fn pick_variant_for_height_respects_request() {
        let variants = parse_master_variants(SAMPLE_MASTER);
        assert_eq!(variants.len(), 3);
        // 720p request -> 480p variant (highest not exceeding 720)
        let v = pick_variant_for_height(&variants, Some(720)).unwrap();
        assert_eq!(quality_label(Some(v)), "480p");
        // 1080p request -> the 1080p variant
        let v = pick_variant_for_height(&variants, Some(1080)).unwrap();
        assert_eq!(quality_label(Some(v)), "1080p");
        // 200p request -> smallest available (360p)
        let v = pick_variant_for_height(&variants, Some(200)).unwrap();
        assert_eq!(quality_label(Some(v)), "360p");
        // no request -> best (1080p)
        let v = pick_variant_for_height(&variants, None).unwrap();
        assert_eq!(quality_label(Some(v)), "1080p");
    }

    #[test]
    fn parse_quality_height_labels() {
        assert_eq!(parse_quality_height(Some("1080p")), Some(1080));
        assert_eq!(parse_quality_height(Some("720p")), Some(720));
        assert_eq!(parse_quality_height(Some("360p")), Some(360));
        assert_eq!(parse_quality_height(Some("Auto")), None);
        assert_eq!(parse_quality_height(None), None);
    }
}
