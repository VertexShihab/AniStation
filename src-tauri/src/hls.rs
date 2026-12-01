//! HLS proxy + stream-decryption helpers.
//!
//! How AniStation streams work (verified live 2026-12-01, see
//! `../anistation/API_MAP.md`):
//!
//! 1. `/v2/anime/sources` returns a master `.m3u8` URL plus a `playback`
//!    object. The playlist body is **not** plaintext: it is base64 text.
//!    Decode base64, then XOR every byte with the playlist key repeated
//!    (`playback.playlist.key`, base64url, 32 bytes). The result is a valid
//!    HLS master playlist. Variant playlists use the same wrapping + key.
//! 2. Variant playlists contain `#EXT-X-KEY:METHOD=AES-128,URI="key.bin"`
//!    and segment URLs disguised as `.png`/`.webp`. The segment bytes are
//!    raw AES-128 ciphertext; **hls.js decrypts them natively** using the
//!    key + IV from the playlist, so the proxy passes segments and
//!    `key.bin` through untouched. Do NOT strip headers or XOR segments:
//!    on the one segment verified end-to-end (One Piece ep 1, seg-0) the
//!    raw bytes decrypted to valid MPEG-TS (sync byte 0x47 every 188 bytes).
//!    (Caveat: other CDNs/segments may wrap differently — see BUILD.md.)
//! 3. The webview must never fetch flixcloud/CDN URLs directly (CORS +
//!    Referer/Origin headers). Everything goes through the loopback proxy
//!    below, which fetches with the `headers` from the sources response and
//!    rewrites every URL inside playlists to a proxy URL, so quality
//!    switching, audio groups and seeking keep working through hls.js.
//! 4. The same server also proxies images (`GET /img?url=…`): the webview's
//!    direct image fetches can be blocked (s4.anilist.co 403s some
//!    datacenter/proxy IPs), while the Rust client loads them fine.

use base64::{engine::general_purpose::STANDARD as B64_STD, Engine as _};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;

/// Headers the sources endpoint told us to send when fetching playlists /
/// segments (Referer/Origin/User-Agent for flixcloud). Stored per playback
/// session by the `api_sources` command.
#[derive(Clone, Debug, Default)]
pub struct PlaybackCtx {
    /// Request headers for CDN fetches (from `sources.headers`).
    pub headers: HashMap<String, String>,
    /// Playlist XOR key (from `sources.playback.playlist.key`), 32 bytes.
    pub playlist_key: Vec<u8>,
}

/// The flixcloud headers the sources endpoint returns. They are the same
/// for every playback (verified on the sub + dub probes), so they are the
/// proxy's default; `api_sources` still overwrites them per playback in
/// case the server ever changes them.
pub fn default_headers() -> HashMap<String, String> {
    [
        ("Accept", "*/*"),
        ("Accept-Encoding", "identity"),
        ("Accept-Language", "en-US,en;q=0.9"),
        ("Referer", "https://flixcloud.cc/"),
        ("Origin", "https://flixcloud.cc"),
        (
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
        ),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

/// Shared mutable state: the current playback context + the HTTP client.
/// The proxy reads the context on every request, so a new episode / server
/// switch is picked up without restarting the proxy.
pub struct ProxyState {
    pub ctx: Mutex<Option<PlaybackCtx>>,
    pub client: reqwest::Client,
    pub port: Mutex<Option<u16>>,
    /// Download dir for offline serving (`GET /dl/<id>/<file>`). Set at
    /// startup in `main.rs` and updated by `set_download_dir`.
    pub download_dir: Mutex<Option<std::path::PathBuf>>,
}

impl ProxyState {
    pub fn new() -> Self {
        Self {
            ctx: Mutex::new(None),
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("reqwest client builds"),
            port: Mutex::new(None),
            download_dir: Mutex::new(None),
        }
    }
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in `tests` below)
// ---------------------------------------------------------------------------

/// Decode a base64url key that may be missing its `=` padding
/// (the API returns 43 chars for a 32-byte key).
pub fn decode_b64url_key(key: &str) -> Result<Vec<u8>, String> {
    let mut padded = key.trim().to_string();
    while !padded.len().is_multiple_of(4) {
        padded.push('=');
    }
    base64::engine::general_purpose::URL_SAFE
        .decode(padded)
        .map_err(|e| format!("bad playlist key: {e}"))
}

/// XOR every byte of `data` with `key` repeated from the start.
/// Encryption and decryption are the same operation.
pub fn xor_bytes(data: &[u8], key: &[u8]) -> Vec<u8> {
    if key.is_empty() {
        return data.to_vec();
    }
    data.iter()
        .enumerate()
        .map(|(i, b)| b ^ key[i % key.len()])
        .collect()
}

/// Try to turn a fetched body into a plaintext HLS playlist:
/// base64-decode, XOR with the playlist key, require a `#EXTM3U` prefix.
/// Returns `None` when the body is not a wrapped playlist (segments,
/// `key.bin`, …) so the caller passes it through untouched.
pub fn decode_playlist(body: &[u8], key: &[u8]) -> Option<String> {
    // Playlists arrive as base64 text; reject binary bodies fast.
    if body.len() > 1_048_576
        || !body
            .iter()
            .all(|b| b.is_ascii_graphic() || b.is_ascii_whitespace())
    {
        return None;
    }
    let text = std::str::from_utf8(body).ok()?;
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.is_empty()
        || !compact
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '=')
    {
        return None;
    }
    let raw = B64_STD.decode(compact.as_str()).ok()?;
    let plain = xor_bytes(&raw, key);
    let s = String::from_utf8(plain).ok()?;
    if s.trim_start().starts_with("#EXTM3U") {
        Some(s)
    } else {
        None
    }
}

/// Resolve `uri` (relative or absolute) against the playlist it came from.
/// If the playlist URL carries a query string (e.g. a `?token=…` on the
/// mimi provider's master playlist) and the resolved URL has none *and the
/// same origin*, the base query is carried over: tokenized hosts
/// authenticate every same-origin request (master, variant) with that
/// query, and a relative URL would otherwise silently drop it — which
/// stalls playback with no error (hls.js just keeps retrying the 403s).
/// Absolute URLs on a *different* host (mimi's segments live on
/// zenithnode.icu, not nexabloom.top) do NOT get the token: they 404
/// with it and play fine without it.
pub fn resolve_url(base: &str, uri: &str) -> String {
    match url::Url::parse(base).and_then(|b| b.join(uri)) {
        Ok(mut u) => {
            if u.query().is_none() {
                if let Ok(b) = url::Url::parse(base) {
                    if b.origin() == u.origin() {
                        if let Some(q) = b.query() {
                            u.set_query(Some(q));
                        }
                    }
                }
            }
            u.to_string()
        }
        Err(_) => uri.to_string(),
    }
}

/// Rewrite every URI inside a playlist to a proxy URL so hls.js always
/// fetches through this proxy (which adds the flixcloud headers).
/// Handles both bare URI lines and `URI="..."` attributes
/// (`#EXT-X-KEY`, `#EXT-X-MEDIA` audio-group playlists).
/// When `key` is given, the proxy URLs also carry it as `&pk=` so every
/// downstream fetch (variants, audio playlists) is self-contained: the
/// proxy does not have to remember the key from `api_sources`.
pub fn rewrite_playlist(
    text: &str,
    base_url: &str,
    proxy_base: &str,
    key: Option<&[u8]>,
) -> String {
    let mut out = String::with_capacity(text.len() + 256);
    for line in text.lines() {
        if line.starts_with('#') {
            out.push_str(&rewrite_uri_attributes(line, base_url, proxy_base, key));
        } else if line.trim().is_empty() {
            // keep blank lines as-is
        } else {
            let abs = resolve_url(base_url, line.trim());
            out.push_str(&proxy_url(proxy_base, &abs, key));
        }
        out.push('\n');
    }
    out
}

/// Rewrite `URI="..."` occurrences inside a tag line (e.g. `#EXT-X-KEY`
/// and `#EXT-X-MEDIA`). Only the URI value is replaced; the rest of the
/// line is copied verbatim.
fn rewrite_uri_attributes(
    line: &str,
    base_url: &str,
    proxy_base: &str,
    key: Option<&[u8]>,
) -> String {
    let mut out = String::with_capacity(line.len() + 128);
    let mut rest = line;
    loop {
        match rest.find("URI=\"") {
            Some(idx) => {
                let after = &rest[idx + 5..];
                match after.find('"') {
                    Some(end) => {
                        let uri = &after[..end];
                        let abs = resolve_url(base_url, uri);
                        out.push_str(&rest[..idx + 5]);
                        out.push_str(&proxy_url(proxy_base, &abs, key));
                        out.push('"');
                        rest = &after[end + 1..];
                    }
                    None => {
                        out.push_str(rest);
                        break;
                    }
                }
            }
            None => {
                out.push_str(rest);
                break;
            }
        }
    }
    out
}

/// Proxy URL for an absolute upstream URL:
/// `http://127.0.0.1:<port>/hls?url=<urlencoded>[&pk=<base64url key>]`.
pub fn proxy_url(proxy_base: &str, absolute_url: &str, key: Option<&[u8]>) -> String {
    let mut url = format!(
        "{}/hls?url={}",
        proxy_base.trim_end_matches('/'),
        url::form_urlencoded::byte_serialize(absolute_url.as_bytes()).collect::<String>()
    );
    if let Some(k) = key {
        if !k.is_empty() {
            use base64::engine::general_purpose::URL_SAFE_NO_PAD;
            url.push_str("&pk=");
            url.push_str(&URL_SAFE_NO_PAD.encode(k));
        }
    }
    url
}

/// MPEG-TS sanity check: sync byte 0x47 at the start of every 188-byte
/// packet. Test-only helper: it pins down the segment format the proxy
/// relies on (segments must reach hls.js as valid TS) — see the tests
/// below and the fallback notes in BUILD.md.
#[cfg(test)]
pub fn is_ts_sync(data: &[u8]) -> bool {
    if data.is_empty() {
        return false;
    }
    let (chunks, remainder) = data.as_chunks::<188>();
    remainder.is_empty() && chunks.iter().all(|packet| packet[0] == 0x47)
}

// ---------------------------------------------------------------------------
// Loopback proxy server
// ---------------------------------------------------------------------------

/// Start the loopback HLS proxy on 127.0.0.1:0 (OS picks a free port).
/// Returns the port. Runs until the process exits.
pub async fn start_proxy(state: Arc<ProxyState>) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("could not bind HLS proxy: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    *state.port.lock().await = Some(port);
    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let st = Arc::clone(&state);
                    tokio::spawn(async move {
                        if let Err(e) = handle_conn(stream, st).await {
                            crate::log_msg(&format!("[hls-proxy] connection error: {e}"));
                        }
                    });
                }
                Err(e) => {
                    crate::log_msg(&format!("[hls-proxy] accept error: {e}"));
                    break;
                }
            }
        }
    });
    Ok(port)
}

/// One HTTP/1.0-ish request on a proxy connection. Serves `GET /hls?url=…`
/// (playlists/segments), `GET /sub?url=…` (subtitles), `GET /img?url=…`
/// (images) and `GET /dl/<id>/<file>` (offline downloads); everything
/// else is 404. Responses are `Connection: close`, which is all hls.js
/// needs.
async fn handle_conn(mut stream: TcpStream, state: Arc<ProxyState>) -> Result<(), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("client closed connection".to_string());
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16_384 {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buf);
    let request_line = head.lines().next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method != "GET" {
        return respond(&mut stream, 404, "text/plain", b"not found").await;
    }
    // Offline downloads: `GET /dl/<id>/<file...>` serves files from the
    // download dir so downloaded episodes play without network. Path
    // traversal is rejected by `resolve_dl_file` (only files inside
    // `<downloadDir>/<id>/` are reachable).
    if target.starts_with("/dl/") {
        return serve_download(&mut stream, &state, target).await;
    }
    // Image proxy: `GET /img?url=…` fetches a cover/banner/character
    // image with reqwest and serves the bytes. The webview's direct
    // fetches can be blocked (e.g. s4.anilist.co 403s some datacenter /
    // proxy IPs, as seen on the dev VM), while the Rust client — which
    // already reaches the API — loads them fine. Same loopback-only
    // trust model as /hls.
    if target.starts_with("/img?") {
        let query = target.trim_start_matches("/img?");
        let params: HashMap<String, String> = url::form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect();
        let upstream = match params.get("url") {
            Some(u) if !u.is_empty() => u.clone(),
            _ => return respond(&mut stream, 400, "text/plain", b"missing url").await,
        };
        let resp = match state
            .client
            .get(&upstream)
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return respond(&mut stream, 502, "text/plain", format!("image fetch failed: {e}").as_bytes()).await;
            }
        };
        if !resp.status().is_success() {
            return respond(
                &mut stream,
                resp.status().as_u16(),
                "text/plain",
                format!("upstream HTTP {}", resp.status()).as_bytes(),
            )
            .await;
        }
        let ctype = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("image/jpeg")
            .to_string();
        let body = match resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                return respond(
                    &mut stream,
                    502,
                    "text/plain",
                    format!("image read failed: {e}").as_bytes(),
                )
                .await;
            }
        };
        return respond(&mut stream, 200, &ctype, &body).await;
    }
    // Subtitle proxy: `GET /sub?url=…` fetches a subtitle file (.vtt/.ass/
    // .srt) with the SAME per-playback headers the HLS proxy uses
    // (Referer/Origin/User-Agent from the sources response). The old
    // frontend path (`fetch_text`) sent only a User-Agent, so hosts that
    // check Referer (e.g. mimi's .vtt host) answered 403 and subtitles
    // failed. The body is served as text so the frontend can convert
    // ASS/SRT to WebVTT before building a blob track. Errors are generic
    // on purpose: the upstream URL must never leak into a response.
    if target.starts_with("/sub?") {
        let query = target.trim_start_matches("/sub?");
        let params: HashMap<String, String> = url::form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect();
        let upstream = match params.get("url") {
            Some(u) if !u.is_empty() => u.clone(),
            _ => return respond(&mut stream, 400, "text/plain", b"missing url").await,
        };
        let headers = {
            let guard = state.ctx.lock().await;
            match guard.as_ref() {
                Some(ctx) if !ctx.headers.is_empty() => ctx.headers.clone(),
                _ => default_headers(),
            }
        };
        let mut req = state.client.get(&upstream);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let resp = match req.send().await {
            Ok(r) => r,
            Err(_) => {
                return respond(&mut stream, 502, "text/plain", b"subtitle fetch failed").await;
            }
        };
        if !resp.status().is_success() {
            return respond(&mut stream, 502, "text/plain", b"subtitle fetch failed").await;
        }
        let body = match resp.bytes().await {
            Ok(b) => b,
            Err(_) => {
                return respond(&mut stream, 502, "text/plain", b"subtitle fetch failed").await;
            }
        };
        return respond(&mut stream, 200, sub_content_type(&upstream), &body).await;
    }
    if !target.starts_with("/hls?") {
        return respond(&mut stream, 404, "text/plain", b"not found").await;
    }
    let query = target.trim_start_matches("/hls?");
    let params: HashMap<String, String> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let upstream = match params.get("url") {
        Some(u) if !u.is_empty() => u.clone(),
        _ => return respond(&mut stream, 400, "text/plain", b"missing url").await,
    };

    // Fetch upstream with the playback headers (flixcloud Referer/Origin/UA).
    // Falls back to the constant default headers when no playback context
    // has been set yet (api_sources overwrites them per playback).
    // The playlist key comes from the context, or from an explicit `pk`
    // query param (base64url) — the frontend uses the context; `pk` exists
    // so the proxy can be exercised standalone (see BUILD.md).
    let (headers, key) = {
        let guard = state.ctx.lock().await;
        let headers = match guard.as_ref() {
            Some(ctx) if !ctx.headers.is_empty() => ctx.headers.clone(),
            _ => default_headers(),
        };
        let key = match params.get("pk").and_then(|k| decode_b64url_key(k).ok()) {
            Some(k) => k,
            None => guard
                .as_ref()
                .map(|ctx| ctx.playlist_key.clone())
                .unwrap_or_default(),
        };
        (headers, key)
    };
    let mut req = state.client.get(&upstream);
    for (k, v) in &headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return respond(
                &mut stream,
                502,
                "text/plain",
                format!("upstream fetch failed: {e}").as_bytes(),
            )
            .await;
        }
    };
    let status = resp.status();
    if !status.is_success() {
        return respond(
            &mut stream,
            status.as_u16(),
            "text/plain",
            format!("upstream HTTP {status}").as_bytes(),
        )
        .await;
    }
    let body = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => {
            return respond(
                &mut stream,
                502,
                "text/plain",
                format!("upstream read failed: {e}").as_bytes(),
            )
            .await;
        }
    };

    // Wrapped playlist? Decrypt + rewrite URLs, serve as m3u8.
    if !key.is_empty() {
        if let Some(text) = decode_playlist(&body, &key) {
            let proxy_base = format!("http://127.0.0.1:{}", state.port.lock().await.unwrap_or(0));
            let rewritten = rewrite_playlist(&text, &upstream, &proxy_base, Some(&key));
            return respond(
                &mut stream,
                200,
                "application/vnd.apple.mpegurl",
                rewritten.as_bytes(),
            )
            .await;
        }
    }
    // Plaintext playlist (e.g. mimi's master: not base64-XOR wrapped)?
    // Its relative URLs would otherwise resolve against the proxy URL
    // itself and 404, so rewrite them exactly like a decrypted one —
    // but WITHOUT a pk: there is no playlist key for this provider.
    if let Ok(text) = std::str::from_utf8(&body) {
        if text.trim_start().starts_with("#EXTM3U") {
            let proxy_base = format!("http://127.0.0.1:{}", state.port.lock().await.unwrap_or(0));
            let rewritten = rewrite_playlist(text, &upstream, &proxy_base, None);
            return respond(
                &mut stream,
                200,
                "application/vnd.apple.mpegurl",
                rewritten.as_bytes(),
            )
            .await;
        }
    }
    // Segments / key.bin / anything else: pass through untouched so hls.js
    // can do its native AES-128 handling.
    let ctype = if upstream.ends_with(".bin") || upstream.contains("key") {
        "application/octet-stream"
    } else {
        "video/mp2t"
    };
    respond(&mut stream, 200, ctype, &body).await
}

/// Content-Type for a proxied subtitle file, by extension. `.vtt` is
/// served as WebVTT; anything else (`.ass`/`.srt`) is plain text for the
/// frontend converter.
pub fn sub_content_type(url: &str) -> &'static str {
    let lower = url.to_ascii_lowercase();
    let path = lower.split('?').next().unwrap_or(&lower);
    if path.ends_with(".vtt") {
        "text/vtt"
    } else {
        "text/plain; charset=utf-8"
    }
}

/// Content-Type for an offline-download file, by extension.
pub fn dl_content_type(file_name: &str) -> &'static str {
    if file_name.ends_with(".m3u8") {
        "application/vnd.apple.mpegurl"
    } else if file_name.ends_with(".ts")
        || file_name.ends_with(".png")
        || file_name.ends_with(".webp")
    {
        "video/mp2t"
    } else if file_name.ends_with(".bin") {
        "application/octet-stream"
    } else if file_name.ends_with(".vtt") {
        "text/vtt"
    } else {
        "application/octet-stream"
    }
}

/// Resolve a `/dl/<id>/<file...>` request to a file inside the download
/// dir. Returns `None` for any traversal attempt (`..`, `.`, empty or
/// absolute segments) — the caller then 404s.
pub fn resolve_dl_file(
    download_dir: &std::path::Path,
    segments: &[String],
) -> Option<std::path::PathBuf> {
    if segments.len() < 2 {
        return None;
    }
    let mut path = download_dir.to_path_buf();
    for seg in segments {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains('/') || seg.contains('\\') {
            return None;
        }
        path.push(seg);
    }
    Some(path)
}

async fn serve_download(
    stream: &mut TcpStream,
    state: &Arc<ProxyState>,
    target: &str,
) -> Result<(), String> {
    let path_part = target.split('?').next().unwrap_or(target);
    // Parse as a URL so percent-encoded segments are decoded for us.
    let url = match url::Url::parse(&format!("http://127.0.0.1{path_part}")) {
        Ok(u) => u,
        Err(_) => return respond(stream, 400, "text/plain", b"bad path").await,
    };
    let segments: Vec<String> = url
        .path_segments()
        .map(|s| s.map(|seg| seg.to_string()).collect())
        .unwrap_or_default();
    // Drop the leading "dl" segment.
    let segments = segments
        .strip_prefix(&["dl".to_string()])
        .map(|s| s.to_vec())
        .unwrap_or_default();
    let download_dir = state.download_dir.lock().await.clone();
    let Some(base) = download_dir else {
        return respond(stream, 404, "text/plain", b"downloads not configured").await;
    };
    let Some(file) = resolve_dl_file(&base, &segments) else {
        return respond(stream, 404, "text/plain", b"not found").await;
    };
    let bytes = match tokio::fs::read(&file).await {
        Ok(b) => b,
        Err(_) => return respond(stream, 404, "text/plain", b"not found").await,
    };
    let name = file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    respond(stream, 200, dl_content_type(&name), &bytes).await
}

async fn respond(
    stream: &mut TcpStream,
    status: u16,
    ctype: &str,
    body: &[u8],
) -> Result<(), String> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        502 => "Bad Gateway",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        body.len()
    );
    stream
        .write_all(head.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.write_all(body).await.map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The real playlist key from the verified 2026-12-01 probe
    /// (One Piece ep 1, sub, shiro — see API_MAP.md).
    const REAL_KEY_B64URL: &str = "rYRnHFOaXpGa5pMvYE8qFtJsk9VUXpD3ZRhWFFPC50Q";

    /// First 512 chars of the real encrypted master playlist
    /// (`/tmp/master_enc.b64`, same probe). Decrypts to a playlist that
    /// starts with `#EXTM3U`.
    const REAL_CIPHER_B64_PREFIX: &str = "jsE/SB6pC5u5o8t7TRcHQJc+wJwbEKrEbzsTTAfvv2ngwSNVEqAKyMqjrm41C2NZ/ivBmgEOvb4hJXR1JqaOK4+oK10d3QvQ3aOuDQo/RDT+ItKYEWOyuQRsP2I24MsA6MImSR/OY8jftb9uNRtlRZcg1pYAY8myNjQDRhr/xWqDqxdJCc8m1fKr+Fk1DBpR4yT653kL+bEdXSRLYZCVaca9EHIh7gumqIGgfy4JUkeaFvaQGDfKuSJ/eXUmpo4rguoGaDrsO7/31eYXQkUJU4o4vo15E9WzLFlsQAqSonns0SNVHLYZw9WzwwIpCxc0sxn3vDt8vLskVhFBEoWieY/hCXtxthDQ16OuDSUhTXq7H/v3eBrVsSRNGkBujKho7NEzUwDfEtTZsq52JRwGQ4Alrvd6cL+HMEIDbBeqqi/b0SQsFKsW+KjLxkYmN29kjV7Bp3k1qYALaiJBZPCAd/3KIWQC0iT036r6dS4ITTmzGfe8O3H1mQJ0P2c77Ip3";

    #[test]
    fn playlist_key_decodes_to_32_bytes() {
        let key = decode_b64url_key(REAL_KEY_B64URL).expect("key decodes");
        assert_eq!(key.len(), 32);
        // base64url without padding must also work
        assert_eq!(
            decode_b64url_key("rYRnHFOaXpGa5pMvYE8qFtJsk9VUXpD3ZRhWFFPC50Q")
                .unwrap()
                .len(),
            32
        );
        assert!(decode_b64url_key("!!!not-base64!!!").is_err());
    }

    #[test]
    fn xor_roundtrip() {
        let key = decode_b64url_key(REAL_KEY_B64URL).unwrap();
        let plain = b"#EXTM3U\n#EXT-X-VERSION:3\n";
        let cipher = xor_bytes(plain, &key);
        assert_ne!(cipher, plain.to_vec());
        assert_eq!(xor_bytes(&cipher, &key), plain.to_vec());
        // empty key is a no-op (never happens in practice, but must not panic)
        assert_eq!(xor_bytes(plain, &[]), plain.to_vec());
    }

    #[test]
    fn real_encrypted_master_decrypts_to_extm3u() {
        let key = decode_b64url_key(REAL_KEY_B64URL).unwrap();
        let raw = B64_STD
            .decode(REAL_CIPHER_B64_PREFIX)
            .expect("b64 prefix decodes");
        let plain = xor_bytes(&raw, &key);
        let text = String::from_utf8(plain).expect("decrypted bytes are UTF-8");
        assert!(text.starts_with("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-MEDIA:TYPE=AUDIO"));
        // The 512-char prefix covers the first 384 plaintext bytes, which
        // end mid-way through the English audio URI — assert on what is
        // actually inside that window.
        assert!(text.contains("LANGUAGE=\"jpn\""));
        assert!(text.contains("LANGUAGE=\"eng\""));
    }

    #[test]
    fn decode_playlist_accepts_wrapped_and_rejects_binary() {
        let key = decode_b64url_key(REAL_KEY_B64URL).unwrap();
        let raw = B64_STD.decode(REAL_CIPHER_B64_PREFIX).unwrap();
        let cipher_b64 = B64_STD.encode(xor_bytes(b"#EXTM3U\n#EXT-X-VERSION:3\n", &key));
        assert_eq!(
            decode_playlist(cipher_b64.as_bytes(), &key).as_deref(),
            Some("#EXTM3U\n#EXT-X-VERSION:3\n")
        );
        // raw encrypted bytes (not the base64 text) must NOT be treated as a playlist
        assert!(decode_playlist(&raw, &key).is_none());
        // binary segment bytes must pass through untouched
        let mut ts = vec![0u8; 188 * 3];
        for p in ts.as_chunks_mut::<188>().0 {
            p[0] = 0x47;
        }
        assert!(decode_playlist(&ts, &key).is_none());
        // wrong key -> not a playlist
        assert!(decode_playlist(cipher_b64.as_bytes(), &[0u8; 32]).is_none());
    }

    #[test]
    fn sub_content_type_by_extension() {
        assert_eq!(
            sub_content_type("https://example.invalid/subs/eng-4.vtt"),
            "text/vtt"
        );
        assert_eq!(
            sub_content_type("https://example.invalid/subs/eng-4.vtt?token=abc"),
            "text/vtt"
        );
        assert_eq!(
            sub_content_type("https://example.invalid/subs/sub.ass"),
            "text/plain; charset=utf-8"
        );
        assert_eq!(
            sub_content_type("https://example.invalid/subs/sub.srt"),
            "text/plain; charset=utf-8"
        );
    }

    #[test]
    fn ts_sync_check() {
        let mut good = vec![0u8; 188 * 4];
        for p in good.as_chunks_mut::<188>().0 {
            p[0] = 0x47;
        }
        assert!(is_ts_sync(&good));
        let mut bad = good.clone();
        bad[188] = 0x00;
        assert!(!is_ts_sync(&bad));
        assert!(!is_ts_sync(&[]));
        assert!(!is_ts_sync(&[0x47; 100])); // not a multiple of 188
    }

    #[test]
    fn url_rewriting() {
        let proxy = "http://127.0.0.1:51234";
        let base = "https://fetch8.flixcloud.cc/_v8/abc123/master.m3u8";
        let playlist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",LANGUAGE=\"jpn\",NAME=\"Native\",DEFAULT=YES,URI=\"../abc123/audio/native.m3u8\"\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x00000000000000000000000000000001\n#EXT-X-STREAM-INF:BANDWIDTH=3888,RESOLUTION=1440x1080,AUDIO=\"audio\"\n../abc123/video.m3u8\nhttps://vault-94.monsooncdn.space/_v8/x/seg-0-f1-v1-a0.png\n";
        let out = rewrite_playlist(playlist, base, proxy, None);
        // tag lines survive, only the URI value is rewritten
        assert!(out.contains("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",LANGUAGE=\"jpn\",NAME=\"Native\",DEFAULT=YES,URI=\"http://127.0.0.1:51234/hls?url=https%3A%2F%2Ffetch8.flixcloud.cc%2F_v8%2Fabc123%2Faudio%2Fnative.m3u8\""));
        assert!(out.contains("URI=\"http://127.0.0.1:51234/hls?url=https%3A%2F%2Ffetch8.flixcloud.cc%2F_v8%2Fabc123%2Fkey.bin\""));
        // relative variant resolved against the master URL, then proxied
        assert!(out.contains("http://127.0.0.1:51234/hls?url=https%3A%2F%2Ffetch8.flixcloud.cc%2F_v8%2Fabc123%2Fvideo.m3u8"));
        // absolute segment URL is proxied too (never fetched directly)
        assert!(out.contains("http://127.0.0.1:51234/hls?url=https%3A%2F%2Fvault-94.monsooncdn.space%2F_v8%2Fx%2Fseg-0-f1-v1-a0.png"));
        // nothing leaks the raw upstream URL as a bare playlist line
        for line in out.lines() {
            if !line.starts_with('#') {
                assert!(
                    line.starts_with("http://127.0.0.1:51234/hls?url="),
                    "{line}"
                );
            }
        }
    }

    #[test]
    fn plaintext_playlist_would_be_rewritten() {
        // mimi's master is plaintext, not wrapped: the proxy must still
        // rewrite its relative URLs (else they 404 against the proxy).
        // (The rewrite itself is covered by url_rewriting; here we pin
        // the detection the proxy uses.)
        let plain = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1201097,RESOLUTION=1440x1080\nindex-f1-v1-a1.m3u8\n";
        assert!(plain.trim_start().starts_with("#EXTM3U"));
        let out = rewrite_playlist(
            plain,
            "https://fetch.nexabloom.top/anime/a/b/master.m3u8?token=XYZ",
            "http://127.0.0.1:51234",
            None,
        );
        assert!(out.contains("http://127.0.0.1:51234/hls?url=https%3A%2F%2Ffetch.nexabloom.top%2Fanime%2Fa%2Fb%2Findex-f1-v1-a1.m3u8%3Ftoken%3DXYZ"));
        assert!(!out.contains("&pk="), "plaintext rewrite carries no key");
    }

    #[test]
    fn rewritten_urls_carry_the_key_when_known() {
        let key = decode_b64url_key(REAL_KEY_B64URL).unwrap();
        let out = rewrite_playlist(
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3888\n../abc123/video.m3u8\n",
            "https://fetch8.flixcloud.cc/_v8/abc123/master.m3u8",
            "http://127.0.0.1:51234",
            Some(&key),
        );
        let line = out.lines().find(|l| l.contains("video.m3u8")).unwrap();
        assert!(
            line.contains("&pk=rYRnHFOaXpGa5pMvYE8qFtJsk9VUXpD3ZRhWFFPC50Q"),
            "{line}"
        );
        // the pk value decodes back to the same 32-byte key
        let pk = line.split("&pk=").nth(1).unwrap();
        assert_eq!(decode_b64url_key(pk).unwrap(), key);
    }

    #[test]
    fn resolve_url_handles_absolute_and_relative() {
        assert_eq!(
            resolve_url("https://a.b/c/d/master.m3u8", "../x/video.m3u8"),
            "https://a.b/c/x/video.m3u8"
        );
        assert_eq!(
            resolve_url("https://a.b/c/d/master.m3u8", "https://other.host/v.m3u8"),
            "https://other.host/v.m3u8"
        );
    }

    #[test]
    fn resolve_url_carries_over_token_query() {
        // mimi's master carries ?token=…; relative variant/segment URLs
        // must keep it or the CDN 403s and playback stalls.
        assert_eq!(
            resolve_url(
                "https://fetch.nexabloom.top/anime/a/b/master.m3u8?token=XYZ",
                "index-f1-v1-a1.m3u8"
            ),
            "https://fetch.nexabloom.top/anime/a/b/index-f1-v1-a1.m3u8?token=XYZ"
        );
        // a relative URL with its own query wins
        assert_eq!(
            resolve_url("https://a.b/c/master.m3u8?token=XYZ", "v.m3u8?x=1"),
            "https://a.b/c/v.m3u8?x=1"
        );
        // absolute URL on a DIFFERENT host: no token (mimi segments on
        // zenithnode.icu 404 with the nexabloom token, play fine without)
        assert_eq!(
            resolve_url(
                "https://fetch.nexabloom.top/anime/a/master.m3u8?token=XYZ",
                "https://uifyt.zenithnode.icu/anime/a/seg-1.jpg"
            ),
            "https://uifyt.zenithnode.icu/anime/a/seg-1.jpg"
        );
        // no query on the base: unchanged
        assert_eq!(
            resolve_url("https://a.b/c/master.m3u8", "seg-0.ts"),
            "https://a.b/c/seg-0.ts"
        );
    }
}
