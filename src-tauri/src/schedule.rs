//! Weekly airing schedule (`api_schedule`).
//!
//! Primary source: AniList GraphQL `airingSchedules` for the next 7 days
//! (no auth). AniList 403s some datacenter IPs (including this dev VM),
//! so the fallback path matters: it reuses the AniStation `ApiClient`
//! (`/v2/anime/home` + per-item `/v2/anime/<id>` details, whose
//! `nextAiringEpisode` carries the airing time).
//!
//! The built week is cached as `schedule_cache.json` in the app data dir.
//! If both live paths fail and a cache file exists (even stale), the cache
//! is returned with `source: "cache"`. The command never errors: with no
//! cache at all it returns 7 empty day shells with `source: "cache"` and
//! `cachedAt: null`.

use crate::api::AppState;
use chrono::{DateTime, Duration, Local, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};

pub const ANILIST_GRAPHQL: &str = "https://graphql.anilist.co";

const ANILIST_QUERY: &str = "query ($start: Int, $end: Int, $page: Int) { Page(page: $page, perPage: 50) { airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) { id airingAt episode media { id title { userPreferred romaji english } coverImage { large } format seasonYear status } } } }";

const CACHE_FILE: &str = "schedule_cache.json";

/// One airing entry. Field names are the camelCase wire names the
/// frontend expects.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ScheduleEntry {
    #[serde(rename = "anilistId")]
    pub anilist_id: i64,
    pub title: String,
    pub cover: String,
    pub episode: i64,
    #[serde(rename = "airingAt")]
    pub airing_at: i64,
    pub format: String,
    pub year: Option<i64>,
    pub status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScheduleDay {
    pub date: String,
    pub label: String,
    pub entries: Vec<ScheduleEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScheduleResponse {
    pub days: Vec<ScheduleDay>,
    pub source: String,
    #[serde(rename = "cachedAt")]
    pub cached_at: Option<i64>,
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/// "Tue Dec 01" — English abbreviations, zero-padded day.
pub fn day_label(date: chrono::NaiveDate) -> String {
    date.format("%a %b %d").to_string()
}

/// The 7 local days starting today: `(date "YYYY-MM-DD", label)`.
pub fn week_days(now: DateTime<Local>) -> Vec<(String, String)> {
    let today = now.date_naive();
    (0..7)
        .map(|i| {
            let d = today + Duration::days(i);
            (d.format("%Y-%m-%d").to_string(), day_label(d))
        })
        .collect()
}

/// Group entries into the 7 day shells (local dates), sorted by
/// `airingAt` ascending within each day. Entries outside the week are
/// dropped.
pub fn group_entries(entries: Vec<ScheduleEntry>, days: &[(String, String)]) -> Vec<ScheduleDay> {
    let mut by_day: HashMap<String, Vec<ScheduleEntry>> = HashMap::new();
    for entry in entries {
        let local = Local
            .timestamp_opt(entry.airing_at, 0)
            .single()
            .map(|dt| dt.date_naive().format("%Y-%m-%d").to_string());
        if let Some(date) = local {
            if days.iter().any(|(d, _)| *d == date) {
                by_day.entry(date).or_default().push(entry);
            }
        }
    }
    days.iter()
        .map(|(date, label)| {
            let mut list = by_day.remove(date).unwrap_or_default();
            list.sort_by_key(|e| e.airing_at);
            ScheduleDay {
                date: date.clone(),
                label: label.clone(),
                entries: list,
            }
        })
        .collect()
}

fn empty_week(days: &[(String, String)]) -> Vec<ScheduleDay> {
    days.iter()
        .map(|(date, label)| ScheduleDay {
            date: date.clone(),
            label: label.clone(),
            entries: Vec::new(),
        })
        .collect()
}

fn build_response(
    entries: Vec<ScheduleEntry>,
    days: &[(String, String)],
    source: &str,
) -> ScheduleResponse {
    ScheduleResponse {
        days: group_entries(entries, days),
        source: source.to_string(),
        cached_at: Some(Utc::now().timestamp()),
    }
}

fn title_of(media: &Value) -> String {
    media
        .get("title")
        .and_then(|t| {
            t.get("userPreferred")
                .or_else(|| t.get("romaji"))
                .or_else(|| t.get("english"))
        })
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string()
}

fn cover_of(media: &Value) -> String {
    media
        .get("coverImage")
        .and_then(|c| c.get("large").or_else(|| c.get("extraLarge")))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string()
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

fn cache_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("anistation-desktop"))
        .join(CACHE_FILE)
}

async fn write_cache(app: &AppHandle, resp: &ScheduleResponse) {
    let path = cache_path(app);
    if let Ok(text) = serde_json::to_string(resp) {
        if let Some(parent) = path.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
        let _ = tokio::fs::write(&path, text).await;
    }
}

async fn read_cache(app: &AppHandle) -> Option<ScheduleResponse> {
    let text = tokio::fs::read_to_string(cache_path(app)).await.ok()?;
    let mut resp: ScheduleResponse = serde_json::from_str(&text).ok()?;
    // The cache file was written with source anilist/fallback; when it is
    // served as a fallback it must say so.
    resp.source = "cache".to_string();
    Some(resp)
}

// ---------------------------------------------------------------------------
// Live sources
// ---------------------------------------------------------------------------

/// AniList GraphQL, 7 days from today 00:00 UTC.
async fn fetch_anilist(state: &State<'_, AppState>) -> Result<Vec<ScheduleEntry>, String> {
    let now_utc = Utc::now();
    let start = now_utc
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| "bad midnight".to_string())?
        .and_utc()
        .timestamp();
    let end = start + 7 * 86_400;
    let resp = state
        .api
        .client
        .post(ANILIST_GRAPHQL)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .json(&json!({
            "query": ANILIST_QUERY,
            "variables": { "start": start, "end": end, "page": 1 },
        }))
        .send()
        .await
        .map_err(|e| format!("AniList request failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("AniList HTTP {status}"));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("AniList bad JSON: {e}"))?;
    if let Some(errors) = body.get("errors") {
        return Err(format!("AniList GraphQL errors: {errors}"));
    }
    let schedules = body
        .get("data")
        .and_then(|d| d.get("Page"))
        .and_then(|p| p.get("airingSchedules"))
        .and_then(|s| s.as_array())
        .ok_or_else(|| "AniList response missing Page.airingSchedules".to_string())?;
    let mut entries = Vec::new();
    for item in schedules {
        let Some(media) = item.get("media") else {
            continue;
        };
        entries.push(ScheduleEntry {
            anilist_id: media.get("id").and_then(|v| v.as_i64()).unwrap_or(0),
            title: title_of(media),
            cover: cover_of(media),
            episode: item.get("episode").and_then(|v| v.as_i64()).unwrap_or(0),
            airing_at: item.get("airingAt").and_then(|v| v.as_i64()).unwrap_or(0),
            format: media
                .get("format")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            year: media.get("seasonYear").and_then(|v| v.as_i64()),
            status: media
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        });
    }
    Ok(entries)
}

/// Fallback: AniStation home (trending + popular + recent, up to 12
/// distinct titles) + per-item details' `nextAiringEpisode`.
async fn fetch_fallback(state: &State<'_, AppState>) -> Result<Vec<ScheduleEntry>, String> {
    let home = state.api.get("/v2/anime/home").await?;
    let mut ids: Vec<i64> = Vec::new();
    for key in ["trending", "popular", "recent"] {
        if let Some(items) = home.get(key).and_then(|v| v.as_array()) {
            for item in items {
                if let Some(id) = item.get("anilistId").and_then(|v| v.as_i64()) {
                    if id != 0 && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
                if ids.len() >= 12 {
                    break;
                }
            }
        }
        if ids.len() >= 12 {
            break;
        }
    }
    let mut entries = Vec::new();
    for id in ids {
        // One failing details call must not sink the whole fallback.
        let Ok(details) = state.api.get(&format!("/v2/anime/{id}")).await else {
            continue;
        };
        let Some(next) = details.get("nextAiringEpisode") else {
            continue;
        };
        let Some(airing_at) = next.get("airingAt").and_then(|v| v.as_i64()) else {
            continue;
        };
        entries.push(ScheduleEntry {
            anilist_id: id,
            title: title_of(&details),
            cover: cover_of(&details),
            episode: next
                .get("episodeNumber")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            airing_at,
            format: details
                .get("format")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            year: details.get("seasonYear").and_then(|v| v.as_i64()),
            status: details
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        });
    }
    Ok(entries)
}

// ---------------------------------------------------------------------------
// Command
// ---------------------------------------------------------------------------

/// Weekly airing schedule. Never errors — see the module docs.
#[tauri::command]
pub async fn api_schedule(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let days = week_days(Local::now());
    let value = match fetch_anilist(&state).await {
        Ok(entries) => {
            let resp = build_response(entries, &days, "anilist");
            write_cache(&app, &resp).await;
            serde_json::to_value(&resp)
                .unwrap_or(json!({"days": [], "source": "anilist", "cachedAt": null}))
        }
        Err(_) => match fetch_fallback(&state).await {
            Ok(entries) => {
                let resp = build_response(entries, &days, "fallback");
                write_cache(&app, &resp).await;
                serde_json::to_value(&resp)
                    .unwrap_or(json!({"days": [], "source": "fallback", "cachedAt": null}))
            }
            Err(_) => match read_cache(&app).await {
                Some(resp) => serde_json::to_value(&resp)
                    .unwrap_or(json!({"days": [], "source": "cache", "cachedAt": null})),
                None => json!({
                    "days": empty_week(&days),
                    "source": "cache",
                    "cachedAt": null,
                }),
            },
        },
    };
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn entry(anilist_id: i64, airing_at: i64) -> ScheduleEntry {
        ScheduleEntry {
            anilist_id,
            title: format!("Title {anilist_id}"),
            cover: String::new(),
            episode: 1,
            airing_at,
            format: "TV".to_string(),
            year: Some(2026),
            status: "RELEASING".to_string(),
        }
    }

    #[test]
    fn day_label_format() {
        // 2026-12-01 is a Tuesday (verified against `date` on the VM).
        let d = chrono::NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        assert_eq!(day_label(d), "Tue Dec 01");
        let d = chrono::NaiveDate::from_ymd_opt(2026, 1, 5).unwrap();
        assert_eq!(day_label(d), "Mon Jan 05");
    }

    #[test]
    fn week_days_are_seven_consecutive_local_days() {
        let now = Local.with_ymd_and_hms(2026, 12, 1, 15, 30, 0).unwrap();
        let days = week_days(now);
        assert_eq!(days.len(), 7);
        assert_eq!(
            days[0],
            ("2026-12-01".to_string(), "Tue Dec 01".to_string())
        );
        assert_eq!(
            days[6],
            ("2026-12-07".to_string(), "Mon Dec 07".to_string())
        );
    }

    #[test]
    fn grouping_sorts_by_airing_at_and_drops_out_of_week() {
        let now = Local.with_ymd_and_hms(2026, 12, 1, 12, 0, 0).unwrap();
        let days = week_days(now);
        // 2026-12-01 10:00 UTC and 08:00 UTC (order deliberately reversed),
        // plus one entry 10 days out that must be dropped.
        let t1 = Utc
            .with_ymd_and_hms(2026, 12, 1, 10, 0, 0)
            .unwrap()
            .timestamp();
        let t2 = Utc
            .with_ymd_and_hms(2026, 12, 1, 8, 0, 0)
            .unwrap()
            .timestamp();
        let t3 = Utc
            .with_ymd_and_hms(2026, 12, 11, 10, 0, 0)
            .unwrap()
            .timestamp();
        let grouped = group_entries(vec![entry(1, t1), entry(2, t2), entry(3, t3)], &days);
        assert_eq!(grouped.len(), 7);
        assert_eq!(grouped[0].date, "2026-12-01");
        assert_eq!(grouped[0].label, "Tue Dec 01");
        // Sorted ascending by airingAt within the day.
        let ids: Vec<i64> = grouped[0].entries.iter().map(|e| e.anilist_id).collect();
        assert_eq!(ids, vec![2, 1]);
        // Out-of-week entry dropped; other days empty.
        assert!(grouped[1..].iter().all(|d| d.entries.is_empty()));
    }
}
