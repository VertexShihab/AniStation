# AniStation — BUILD.md

Tauri v2 (Rust) desktop port of the AniStation Android app (v3.5.1), built
from the APK analysis and the verified live API map in `../anistation/`
(`REPORT.md`, `API_MAP.md`).

## Version history

| Version | Date | What changed |
|---|---|---|
| v0.1.0 | 2026-12-01 | First build; playback proven on the VM (mimi + shiro) |
| v0.2.0 | 2026-12-01 | Full-app rebuild: home, schedule, details, downloads, auth |
| v0.2.1 | 2026-12-02 | No-emoji fix |
| v0.3.0 | 2026-12-02 | Rebuild from the user's PC test of v0.2.0 |
| v0.3.1 | 2026-12-02 | Fullscreen + shortcut fixes (local only) |
| v0.4.0 | 2026-12-02 | Premium redesign; player rebuilt |
| v0.4.1 | 2026-12-02 | Compact settings, inline pickers, click-to-fullscreen |
| v0.4.2 | 2026-12-02 | Login + drag fixes; Shorts-style home shelves |
| v0.4.3 | 2026-12-02 | Server Google sign-in flow (shipped inside v0.4.4) |
| v0.4.4 | 2026-12-02 | Title bar rebuilt from the real ytm-rs app |
| v0.4.5 | 2026-12-02 | Renamed to AniStation; Google login fixes, profile pics, VLC keys |
| v0.4.6 | 2026-12-02 | Centered window, auth window buttons, in-app update check |
| v0.4.7 | 2026-12-02 | Minimal wait screen, AniFam-style fullscreen, animated icon search |
| v0.4.8 | 2026-12-02 | Episodes in a grid; smaller search bar, smoother animation; repo cleaned up |
| v0.4.9 | 2026-12-03 | Episodes as compact two-column rows (picked 3B design); grid starts lower |
| v0.5.0 | 2026-12-03 | Episode range picker (1-99, 100-199, …) — ranges auto-generated from the episode count, so new episodes add new ranges automatically |
| v0.5.1 | 2026-12-03 | Episode search in the Episodes header (range dropdown moved next to it); nav buttons moved left + levelled; title-bar search bar smaller (320px); CC button toggles subtitles on/off only; new bold refresh icon |
| v0.5.2 | 2026-12-03 | Drag works while loading (splash drag); offline auto-retry with backoff 5/10/15/20/30s + live countdown (cold "You're offline" box, warm "Offline — showing saved data" chip, silent retry); refresh / Retry now trigger an immediate attempt without freezing; auto-recovers when the network returns |
| v0.5.3 | 2026-12-04 | Resume bug fixed (near-end resume no longer fails with bufferAppendError); prefetch warms the saved per-anime server; ASS subtitle tags stripped; episode list re-renders on player close; light-theme cover placeholder fixed; subtitle style settings (size/colour/background/outline); Auto Next 5s countdown with Cancel; sleep timer 15/30/60 min; episode reverse sort (Newest first); Watch stats on the You page; Continue Watching items can be removed |
| v0.5.4 | 2026-12-04 | Subtitle style redesigned to the compact segmented panel (Size S/M/L/XL bar, colour circles, Outline, Backdrop — old saved styles migrated); download total fixed (was always 0 B / 0%, downloads were never stuck) + per-segment retry + live progress; download pause/resume (segment-granularity); app icon rounded like AniFam's, same hexagon-A artwork |
| v0.5.5 | 2026-12-26 | New UI: AniFam glass sidebar (208px, collapse to 68px rail, Ctrl+B), Seanime-style design everywhere else, light + dark themes, accent colour presets, details banner page, Seanime player chrome; AniFam in-app update system (redirect check, cache/backoff, resume download, SHA-256 verify, installer launch); RVX aspect modes: Fit (default, no cut) / Stretch / Crop (labelled, edges cut) + preset frames, aspect button + A key cycle with toast; buffering (bigger buffer, stall watchdog, failover to next server, segment prefetch); Next/Previous work from downloaded episodes offline, series end starts another series; whole-app optimization; F11 whole-app fullscreen with size/position restore (F stays player-only) |

| v0.5.6 | 2026-12-26 | Device-verification fix for APK v3.5.2: challenge fetch, P-256 device registration, signed API requests (session token, clock offset, re-register on 401/expiry, startup warm-up) — Google sign-in and content API restored after the upstream gate |

| v0.5.7 | 2026-12-26 | AniFam-style integrated top bar ported from AniFam code: separate titlebar band removed (no double brand), back/forward/refresh/search top-left, theme toggle + profile pic/GIF + minimize/maximize/close in the top-right notch, drag + double-click maximize; AniFam watch page layout: player card, title/meta, My List/Download/Details pills, episodes panel with NOW PLAYING, All/Related/More like this rail; seekbar unchanged |

Releases live at
https://github.com/VertexShihab/AniStation/releases — v0.5.7 is
the latest release.
Full per-version detail is in git history, not here.

## Build runs

- v0.4.9: Actions run 46950924515 (tag push auto-triggered)
- v0.5.0: Actions run 46961650637 (tag push auto-triggered)
- v0.5.1: Actions run 46990577756 (tag push auto-triggered)
- v0.5.2: Actions run 47152668486 (tag push auto-triggered)
- v0.5.3: Actions run 47252561613 (tag push auto-triggered)
- v0.5.4: Actions run 47266525709 (tag push auto-triggered)

## Build on Windows

Prerequisites: [Rust](https://rustup.rs/) (stable) and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)
(WebView2 is preinstalled on Windows 10/11). No npm install needed —
the vendored `src/vendor/hls.min.js` is already in the repo.

```powershell
cd anistation-desktop\src-tauri
cargo tauri build
# -> src-tauri\target\release\bundle\nsis\*.exe
#    src-tauri\target\release\bundle\msi\*.msi
```

No console window on Windows: `src-tauri/src/main.rs` has the
`#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`
attribute.

## Build on Linux

```bash
sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf

export PATH="$HOME/.cargo/bin:$PATH"
cd anistation-desktop/src-tauri
# /tmp is a 512M tmpfs and bundling can run it out — use a workspace TMPDIR:
TMPDIR="$HOME/workspace/anistation-desktop/.tmp-bundle" cargo tauri build --debug
# -> src-tauri/target/debug/bundle/deb/*.deb
# -> src-tauri/target/debug/bundle/appimage/*.AppImage
```

Video playback on a headless VM also needs GStreamer
(`gstreamer1.0-tools`, `plugins-base`, `plugins-good`, `plugins-bad`,
`plugins-ugly`, `libav`) and an X server
(`Xvfb :99 -screen 0 1360x860x24`, run the binary with `DISPLAY=:99`).

## How playback works

- Every API call carries `User-Agent: AniStation/3.5.1 (Android)` plus
  `X-AniStation-*` headers (per-install UUID, time, request, proof — the
  server checks header *presence*, not the signature). See
  `../anistation/API_MAP.md`.
- `GET /v2/anime/sources` returns a master playlist URL plus a `playback`
  object. Two provider families:
  - **shiro / kuro / punch / sora / poko:** master is base64 text, XORed
    with a 32-byte playlist key (`playback.playlist.key`); variants are
    wrapped the same way. Segments are AES-128 — decrypted by hls.js,
    not by the proxy. Do not apply the `image-wrapper-xor` key to segments.
  - **mimi (default):** master is **plaintext** HLS, no `playback`
    object, no playlist key. Token lives in the master URL query.
- The Rust loopback HLS proxy (`src-tauri/src/hls.rs`,
  `http://127.0.0.1:<port>/hls?url=…[&pk=…]`) fetches upstream with the
  per-playback headers, base64-decodes + XOR-decrypts wrapped playlists,
  rewrites every URL to a proxy URL, and passes segments / `key.bin`
  through untouched. Downloads are served from disk by the same proxy
  (`/dl/<id>/master.m3u8`).

## Known caveats

- **VM-only:** `s4.anilist.co` and mimi's `.vtt` subtitles 403 this VM's
  egress IP — the app falls back to TMDB covers and keeps playing without
  subtitles. On a residential PC both should work.
- **Intermittent `bufferAppendError`** under WebKitGTK: the player calls
  `hls.recoverMediaError()` once per load before showing the overlay;
  Retry (switch server) is the fallback.
- **Sources tokens expire in ~240 s**; the player refreshes sources once
  on a fatal network error.
- **Provider hosts change** (mimi moved from flixcloud.cc to
  `fetch.nexabloom.top`); the proxy follows the per-playback headers from
  the sources response, nothing is hardcoded.
- **Not included:** server-side Google sign-in / cloud backup & sync (the
  app's server holds the OAuth secret), AniList/MAL OAuth, Chromecast,
  Discord presence, in-app ads. The Auth screen says so honestly.

## Releasing (GitHub Actions)

Push a `v*` tag (or run the workflow manually) — `.github/workflows/build.yml`
builds the Windows NSIS installer + MSI and publishes the release.
