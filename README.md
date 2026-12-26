# AniStation

Unofficial Windows / Linux desktop app for AniStation — a Tauri v2 (Rust)
port of the AniStation Android app (v3.5.2). Browse, search and watch anime
with sub/dub streams, offline downloads and a local account or Google sign-in.

Latest: **v0.5.7** — AniFam-style integrated top bar (double titlebar removed, profile + window controls in the notch) and AniFam watch page layout (player card, episodes panel, related rail); seekbar unchanged. v0.5.6 — device-verification fix: Google sign-in and the content API work again (APK v3.5.2 challenge + signed requests, session auto-renew). v0.5.5 — new UI (AniFam glass sidebar, Seanime-style design,
light + dark themes, accent colour presets), AniFam in-app update system
(resume download, SHA-256 verify, installer launch), RVX aspect modes
(Fit default no-cut, Stretch, Crop labelled, presets; aspect button/A key
cycle with toast), buffering + stall failover to the next server,
Next/Previous from downloaded episodes work offline and series end
starts another series (Auto Next countdown names it), whole-app
optimization, F11 whole-app fullscreen (F stays player-only).
v0.5.4 (released) — subtitle style redesigned (segmented panel),
download total + pause/resume, rounded app icon like AniFam's.
v0.5.3 (released) — resume bug fixed, saved-server prefetch, ASS tag
strip, details re-render on close, light-theme placeholder, subtitle
styles, Auto Next countdown, sleep timer, reverse sort, Watch stats.

## Download

Get the latest Windows installer (`.exe` / `.msi`) from
[Releases](https://github.com/VertexShihab/AniStation/releases).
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
