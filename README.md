# AniStation Desktop

Windows / Linux desktop app for AniStation — a Tauri v2 (Rust) port of the
AniStation Android app (v3.5.1). Built from the APK analysis and the live
API map in `../anistation/` (`REPORT.md`, `API_MAP.md`).

**Playback verified in-app on the VM (2026-12-01):** mimi ep 1 and shiro
ep 2 both play with advancing time — see `screenshots/` and `BUILD.md`.

## Features (v1)

- Home: Recent episodes, Trending, Popular, Top 10
- Search with live suggestions
- Details: description, genres, studios, next airing episode, watch order,
  relations, recommendations, characters, Sub/Dub episode counts
- Player (hls.js + Rust loopback HLS proxy):
  - Sub/Dub toggle, server picker (mimi / shiro / kuro / punch / sora / poko)
  - Quality picker (from master playlist variants), audio picker (jpn/eng)
  - Subtitle picker — `.ass`/`.srt` tracks converted to WebVTT in the frontend
  - Skip Intro / Skip Outro buttons, prev/next episode, resume progress
- My List + Continue Watching (localStorage — no account/sync in v1)

## How playback works

The stream playlists are wrapped: base64 text, XORed with a 32-byte
playlist key from the sources response. The Rust proxy (`src-tauri/src/hls.rs`)
fetches playlists with the flixcloud headers, base64-decodes + XOR-decrypts
them, rewrites every URL to a proxy URL, and passes segments / `key.bin`
through untouched — hls.js does the AES-128 segment decryption natively.
See `BUILD.md` for the full picture and the known caveats.

## Build

See [BUILD.md](BUILD.md).

## Not in v1

Sign-in / Google sync, downloads, Chromecast, Discord presence, schedule
page (endpoint unmapped — airing info comes from details instead).
