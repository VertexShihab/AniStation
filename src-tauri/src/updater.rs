//! In-app update check for the desktop build (v0.4.6, workstream F).
//!
//! Source of truth: the public GitHub releases of
//! `VertexShihab/AniStation-Desktop` —
//! `GET https://api.github.com/repos/VertexShihab/AniStation-Desktop/releases/latest`.
//! No auth needed (public repo). The current version is read from the
//! app's own package info (Tauri `package_info().version`), never
//! hardcoded, and compared as semver.
//!
//! What this is — and is NOT: this is a *check + download-and-run-the-
//! installer* flow. "Download & Install" downloads the release's NSIS
//! setup exe (`AniStation_<ver>_x64-setup.exe`) to the temp dir,
//! verifies its size and SHA-256 against the release, then LAUNCHES
//! the installer, which upgrades in place. It is NOT a silent
//! background auto-update: true silent auto-update would need the
//! Tauri updater plugin plus signing keys, which is a bigger task.
//! Nothing here claims otherwise.

use crate::api::AppState;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use tauri::{AppHandle, State};

pub const GITHUB_LATEST_URL: &str =
    "https://api.github.com/repos/VertexShihab/AniStation-Desktop/releases/latest";
const GITHUB_USER_AGENT: &str = "AniStation-Desktop";

/// What the frontend needs to show the update dialog / status.
#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub latest_tag: String,
    pub update_available: bool,
    pub release_name: String,
    /// Non-empty body lines of the release notes, in order.
    pub release_notes: Vec<String>,
    pub html_url: String,
    /// The Windows NSIS setup exe picked from the release assets
    /// (by name pattern, never a hardcoded URL).
    pub asset_name: String,
    pub asset_url: String,
    pub asset_size: u64,
    /// Hex SHA-256 from the asset's `digest` field, if GitHub gave one.
    pub asset_sha256: String,
}

/// Compare two semver-ish version strings (`"0.4.5"`, `"v0.4.10"`,
/// `"1.0.0-beta.1"`). Numeric parts compare numerically (so 0.4.10 >
/// 0.4.9); a missing part counts as 0; a pre-release version is lower
/// than the same version without one. Leading `v`/`V` and surrounding
/// whitespace are ignored.
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let (a_core, a_pre) = split_prerelease(a);
    let (b_core, b_pre) = split_prerelease(b);
    let a_parts = numeric_parts(a_core);
    let b_parts = numeric_parts(b_core);
    let len = a_parts.len().max(b_parts.len());
    for i in 0..len {
        let x = a_parts.get(i).copied().unwrap_or(0);
        let y = b_parts.get(i).copied().unwrap_or(0);
        match x.cmp(&y) {
            Ordering::Equal => {}
            ord => return ord,
        }
    }
    match (a_pre, b_pre) {
        (None, None) => Ordering::Equal,
        // A release outranks its own pre-release.
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) => compare_prerelease(x, y),
    }
}

fn split_prerelease(v: &str) -> (&str, Option<&str>) {
    let v = v.trim().trim_start_matches(['v', 'V']);
    match v.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (v, None),
    }
}

fn numeric_parts(core: &str) -> Vec<u64> {
    core.split('.')
        .map(|p| {
            // A non-numeric segment (shouldn't happen in a release tag)
            // sorts as 0 rather than crashing the compare.
            p.trim().parse::<u64>().unwrap_or(0)
        })
        .collect()
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
    // Semver §11: dot-separated identifiers; numeric identifiers
    // compare numerically, alphanumeric lexically, numeric < alpha,
    // and a shorter list that is a prefix of the longer one is lower.
    let a_ids: Vec<&str> = a.split('.').collect();
    let b_ids: Vec<&str> = b.split('.').collect();
    for (x, y) in a_ids.iter().zip(b_ids.iter()) {
        let ord = match (x.parse::<u64>(), y.parse::<u64>()) {
            (Ok(nx), Ok(ny)) => nx.cmp(&ny),
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => x.cmp(y),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a_ids.len().cmp(&b_ids.len())
}

/// Pick the Windows NSIS setup exe from a release's `assets` array:
/// prefer the exact `AniStation_<ver>_x64-setup.exe`, then any asset
/// ending in `_x64-setup.exe`, then any `.exe` asset. Returns
/// `(name, browser_download_url, size, sha256-hex-or-empty)`.
fn pick_setup_asset(
    release: &serde_json::Value,
    latest: &str,
) -> Option<(String, String, u64, String)> {
    let assets = release.get("assets")?.as_array()?;
    let exact = format!("AniStation_{latest}_x64-setup.exe");
    let by_name = |name: &str| {
        assets
            .iter()
            .find(|a| a.get("name").and_then(|n| n.as_str()) == Some(name))
    };
    let chosen = by_name(&exact)
        .or_else(|| {
            assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .map(|n| n.ends_with("_x64-setup.exe"))
                    .unwrap_or(false)
            })
        })
        .or_else(|| {
            assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .map(|n| n.ends_with(".exe"))
                    .unwrap_or(false)
            })
        })?;
    let name = chosen.get("name")?.as_str()?.to_string();
    let url = chosen
        .get("browser_download_url")
        .and_then(|u| u.as_str())
        .unwrap_or("")
        .to_string();
    if url.is_empty() {
        return None;
    }
    let size = chosen.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
    let sha256 = chosen
        .get("digest")
        .and_then(|d| d.as_str())
        .and_then(|d| d.strip_prefix("sha256:"))
        .unwrap_or("")
        .to_string();
    Some((name, url, size, sha256))
}

fn release_notes_of(release: &serde_json::Value) -> Vec<String> {
    let body = release.get("body").and_then(|b| b.as_str()).unwrap_or("");
    body.lines()
        .map(|l| {
            let l = l.trim().trim_start_matches(['#', ' ', '-', '*']);
            l.trim().to_string()
        })
        .filter(|l| !l.is_empty())
        .collect()
}

/// Build the `UpdateInfo` for `current_version` from one parsed
/// GitHub latest-release JSON object. Pure (no network), so the
/// "newer version" dialog path is unit-testable without faking a
/// release on GitHub.
pub fn update_info_from_release(current_version: &str, release: &serde_json::Value) -> UpdateInfo {
    let tag = release
        .get("tag_name")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string();
    let latest = tag.trim_start_matches(['v', 'V']).to_string();
    let update_available = compare_versions(&latest, current_version) == Ordering::Greater;
    let (asset_name, asset_url, asset_size, asset_sha256) =
        pick_setup_asset(release, &latest).unwrap_or_default();
    UpdateInfo {
        current_version: current_version.to_string(),
        latest_version: latest,
        latest_tag: tag,
        update_available,
        release_name: release
            .get("name")
            .and_then(|n| n.as_str())
            .unwrap_or("")
            .to_string(),
        release_notes: release_notes_of(release),
        html_url: release
            .get("html_url")
            .and_then(|u| u.as_str())
            .unwrap_or("")
            .to_string(),
        asset_name,
        asset_url,
        asset_size,
        asset_sha256,
    }
}

/// Check GitHub for the latest desktop release. Fails (Err) when
/// offline / GitHub is unreachable — the frontend treats that as
/// "quietly skip" on launch and "could not check" on a manual check.
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let resp = state
        .api
        .client
        .get(GITHUB_LATEST_URL)
        .header("User-Agent", GITHUB_USER_AGENT)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("update check failed: {e}"))?;
    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("bad JSON from GitHub releases: {e}"))?;
    if !status.is_success() {
        return Err(format!("GitHub releases returned HTTP {status}"));
    }
    Ok(update_info_from_release(&current, &body))
}

/// Download the release's setup exe to the OS temp dir, verifying its
/// size (when the release states one) and SHA-256 (when GitHub gave a
/// digest). Returns `{ "path", "size", "sha256" }`. The file is left
/// for `launch_installer`; a failed verification deletes it.
#[tauri::command]
pub async fn download_update(
    state: State<'_, AppState>,
    asset_url: String,
    asset_name: String,
    expected_size: u64,
    expected_sha256: String,
) -> Result<serde_json::Value, String> {
    if asset_url.is_empty() || asset_name.is_empty() {
        return Err("no installer asset to download".to_string());
    }
    // Keep the temp-dir name a plain file name: never let a release
    // asset name smuggle a path separator in.
    let safe_name: String = asset_name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let dest = std::env::temp_dir().join(&safe_name);
    let resp = state
        .api
        .client
        .get(&asset_url)
        .header("User-Agent", GITHUB_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("installer download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("installer download failed: HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("installer download failed: {e}"))?;
    if expected_size > 0 && bytes.len() as u64 != expected_size {
        return Err(format!(
            "installer download is incomplete (got {} bytes, expected {})",
            bytes.len(),
            expected_size
        ));
    }
    let hash = format!("{:x}", Sha256::digest(&bytes));
    if !expected_sha256.is_empty() && hash != expected_sha256.to_lowercase() {
        return Err("installer download failed its SHA-256 check".to_string());
    }
    std::fs::write(&dest, &bytes).map_err(|e| format!("could not save installer: {e}"))?;
    Ok(serde_json::json!({
        "path": dest.to_string_lossy(),
        "size": bytes.len(),
        "sha256": hash,
    }))
}

/// Launch a downloaded installer (the NSIS setup exe upgrades the
/// app in place). The installer itself is interactive — this only
/// starts it; it does not silently install anything.
#[tauri::command]
pub async fn launch_installer(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !p.is_file() {
        return Err("installer file not found".to_string());
    }
    crate::api::quiet_command(p.to_string_lossy().as_ref())
        .spawn()
        .map_err(|e| format!("could not launch installer: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_release() -> serde_json::Value {
        json!({
            "tag_name": "v0.4.6",
            "name": "AniStation v0.4.6",
            "html_url": "https://github.com/VertexShihab/AniStation-Desktop/releases/tag/v0.4.6",
            "body": "## What's new\n- Faster home load\n- Fixed the player bar\n",
            "assets": [
                { "name": "AniStation_0.4.6_x64-setup.exe",
                  "browser_download_url": "https://github.com/VertexShihab/AniStation-Desktop/releases/download/v0.4.6/AniStation_0.4.6_x64-setup.exe",
                  "size": 8153290,
                  "digest": "sha256:773ac3761e37f2848c9651548e7807ff72de2c3b98fd1f7a7813762ff629f6eb" },
                { "name": "AniStation_0.4.6_x64_en-US.msi",
                  "browser_download_url": "https://example.invalid/msi",
                  "size": 1 }
            ]
        })
    }

    #[test]
    fn compare_versions_orders_numeric_parts() {
        assert_eq!(compare_versions("0.4.5", "0.4.6"), Ordering::Less);
        assert_eq!(compare_versions("0.4.10", "0.4.9"), Ordering::Greater);
        assert_eq!(compare_versions("0.4.5", "0.4.5"), Ordering::Equal);
        assert_eq!(compare_versions("v0.4.5", "0.4.5"), Ordering::Equal);
        assert_eq!(compare_versions("1.0", "1.0.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.4.6", "0.4.5"), Ordering::Greater);
    }

    #[test]
    fn compare_versions_handles_prerelease() {
        assert_eq!(compare_versions("1.0.0-beta.1", "1.0.0"), Ordering::Less);
        assert_eq!(
            compare_versions("1.0.0-beta.1", "1.0.0-beta.2"),
            Ordering::Less
        );
        assert_eq!(
            compare_versions("1.0.0-beta.2", "1.0.0-beta.10"),
            Ordering::Less
        );
        assert_eq!(
            compare_versions("1.0.0-alpha", "1.0.0-beta"),
            Ordering::Less
        );
        assert_eq!(
            compare_versions("1.0.0-rc.1", "1.0.0-rc.1"),
            Ordering::Equal
        );
    }

    #[test]
    fn newer_release_is_picked_up_with_setup_asset() {
        // Test fixture only — this JSON is a local stand-in for the
        // shape GitHub returns, not a real release.
        let info = update_info_from_release("0.4.5", &sample_release());
        assert!(info.update_available);
        assert_eq!(info.latest_version, "0.4.6");
        assert_eq!(info.latest_tag, "v0.4.6");
        assert_eq!(info.asset_name, "AniStation_0.4.6_x64-setup.exe");
        assert!(info.asset_url.ends_with("AniStation_0.4.6_x64-setup.exe"));
        assert_eq!(info.asset_size, 8153290);
        assert_eq!(
            info.asset_sha256,
            "773ac3761e37f2848c9651548e7807ff72de2c3b98fd1f7a7813762ff629f6eb"
        );
        assert_eq!(
            info.release_notes,
            vec!["What's new", "Faster home load", "Fixed the player bar"]
        );
    }

    #[test]
    fn same_version_is_not_an_update() {
        let info = update_info_from_release("0.4.6", &sample_release());
        assert!(!info.update_available);
        assert_eq!(info.latest_version, "0.4.6");
    }

    #[test]
    fn older_app_version_is_an_update_but_newer_is_not() {
        let info = update_info_from_release("0.4.4", &sample_release());
        assert!(info.update_available);
        let info = update_info_from_release("0.4.10", &sample_release());
        assert!(!info.update_available);
    }

    #[test]
    fn missing_setup_asset_leaves_asset_fields_empty() {
        let release = json!({ "tag_name": "v0.4.6", "name": "x", "body": "", "assets": [] });
        let info = update_info_from_release("0.4.5", &release);
        assert!(info.update_available);
        assert!(info.asset_name.is_empty());
        assert!(info.asset_url.is_empty());
    }

    /// Live check against the real repo (needs network; ignored by
    /// default, run with `cargo test -- --ignored`). Latest is v0.4.5
    /// and this build is 0.4.5, so the up-to-date path must show.
    #[tokio::test]
    #[ignore]
    async fn live_latest_release_is_v045_and_up_to_date() {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("reqwest client builds");
        let body: serde_json::Value = client
            .get(GITHUB_LATEST_URL)
            .header("User-Agent", GITHUB_USER_AGENT)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .expect("GitHub releases reachable")
            .json()
            .await
            .expect("GitHub releases JSON parses");
        let info = update_info_from_release(env!("CARGO_PKG_VERSION"), &body);
        assert_eq!(info.latest_tag, "v0.4.5");
        assert!(!info.update_available, "0.4.5 is the latest, so no update");
        assert_eq!(info.asset_name, "AniStation_0.4.5_x64-setup.exe");
        assert!(!info.asset_url.is_empty());
        assert!(info.asset_size > 0);
    }
}
