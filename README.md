# AniStation

Unofficial Windows / Linux desktop app for AniStation — a Tauri v2 (Rust)
port of the AniStation Android app (v3.5.1). Browse, search and watch anime
with sub/dub streams, offline downloads and a local account or Google sign-in.

Latest: **v0.5.0** — episode range picker: a dropdown at the top-right of
the episode tabs (1-99, 100-199, 200-299…), ranges auto-generated from the
episode count, so new episodes add new ranges automatically.

## Download

Get the latest Windows installer (`.exe` / `.msi`) from
[Releases](https://github.com/VertexShihab/AniStation-Desktop/releases).
The app also checks for updates itself (You → Settings → Check for Updates).

![Home](screenshots/home.png)
![Player](screenshots/player.png)

## Features

- **Browse:** home feed (Continue Watching, Trending, Popular), weekly schedule, search with filters
- **Watch:** HLS player with sub/dub audio, multiple servers, quality picker, subtitles, skip intro/outro, keyboard shortcuts
- **Library:** My List, watch history, episode downloads for offline playback
- **Account:** local account, Google sign-in, AniList username import, backup & restore
- **Polish:** dark / light themes, frameless window with custom title bar, no ads

## Build

See [BUILD.md](BUILD.md) — prerequisites plus `cargo tauri build`.

## Credits

- AniStation Android app and API: [anistation.top](https://anistation.top)
- Data: AniList, MyAnimeList
- Built with [Tauri v2](https://v2.tauri.app/) (Rust)
