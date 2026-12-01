# AniStation Desktop — BUILD.md

Tauri v2 (Rust) desktop app for AniStation (Android v3.5.1), built from the
APK analysis and the verified live API map in `../anistation/` (`REPORT.md`,
`API_MAP.md`). **Local source only — no GitHub repo, no Drive upload.**

## Status: v0.1.0 — playback PROVEN on the VM (2026-12-01)

- Home / Search (+ live suggestions) / Details / Episodes / Player all work
  against the live `open.anistation.top` API.
- **Playback verified in-app on the VM** (Xvfb screenshots in
  `screenshots/`):
  - **mimi** (default server) — ONE PIECE ep 1 sub, 0:24 / 24:37, frames
    advancing (`01-player-mimi.png`).
  - **shiro** — ONE PIECE ep 2 sub, 0:35 / 24:36, frames advancing, Skip
    Intro button visible, audio picker (Native/English) and subtitle
    picker (English (Episode Name) active) working (`02-player-shiro.png`).
  - Resume progress persisted: Home shows "Continue Watching — ONE PIECE
    Ep 2 · sub" across launches (`00-home.png`).
- `cargo check`, `cargo clippy --all-targets` (0 warnings),
  `cargo fmt --check`, `node --check src/app.js`, `cargo test` (10 passed,
  1 live test passed) — all clean. Debug bundles built: `.deb` ~59 MB,
  `.AppImage` ~127 MB.

## Build on Windows (the user's PC)

Prerequisites: [Rust](https://rustup.rs/) (stable), Node.js (only for the
vendored `src/vendor/hls.min.js` — already in the repo, no npm install
needed), and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)
(WebView2 — preinstalled on Windows 10/11; Rust toolchain via rustup).

```powershell
cd anistation-desktop\src-tauri
cargo tauri build
# -> src-tauri\target\release\bundle\nsis\AniStation Desktop_0.1.0_x64-setup.exe
#    src-tauri\target\release\bundle\msi\AniStation Desktop_0.1.0_x64_en-US.msi
```

No console window on Windows: `src-tauri/src/main.rs` has the
`#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`
attribute (same pattern as AniFam).

## Build on Linux (this VM)

```bash
# System deps (apt) — NOTE: they do NOT survive a VM service restart;
# reinstall if the build complains about missing webkit/gtk.
sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf
# If apt hits a libzstd1 version conflict (VM has a +hatch2 build):
sudo apt install libzstd1=1.5.5+dfsg2-2build1.1 --allow-downgrades

export PATH="$HOME/.cargo/bin:$PATH"
cd anistation-desktop/src-tauri
# /tmp is a 512M tmpfs and bundling can run it out — use a workspace TMPDIR:
TMPDIR="$HOME/workspace/anistation-desktop/.tmp-bundle" cargo tauri build --debug
# -> src-tauri/target/debug/bundle/deb/*.deb
# -> src-tauri/target/debug/bundle/appimage/*.AppImage
```

For a video-capable test run on the VM, GStreamer is needed
(`gstreamer1.0-tools`, `plugins-base`, `plugins-good`, `plugins-bad`,
`plugins-ugly`, `libav`) and an X server (`Xvfb :99 -screen 0 1360x860x24`,
run the binary with `DISPLAY=:99`).

## How playback works (the part that matters)

- Every API call carries `User-Agent: AniStation/3.5.1 (Android)` + 4
  `X-AniStation-*` headers (Session = per-install UUID stored in the app
  data dir, Time, Request, Proof — any values; the server checks header
  *presence*, not the signature). See `../anistation/API_MAP.md`.
- `GET /v2/anime/sources` returns a master playlist URL + a `playback`
  object. Two provider families:
  - **shiro / kuro / punch / sora / poko (flixcloud):** master is base64
    text, XORed with a 32-byte playlist key (`playback.playlist.key`).
    Variants are wrapped the same way. Segments are AES-128
    (`#EXT-X-KEY`, `key.bin` + IV) — decrypted by hls.js, NOT by the
    proxy. The segment `image-wrapper-xor` key in the response must NOT
    be applied (verified: raw AES-128-CBC decrypt gives valid TS).
  - **mimi (default, nexabloom):** master is **plaintext** HLS, no
    `playback` object, no playlist key. Token in the master URL query
    (`?token=…`), headers are Referer/Origin `https://megaplay.buzz/`,
    subtitles are `.vtt` from `distantdaydreams.org`, segments are
    plaintext TS on `zenithnode.icu` (absolute URLs, **no token**).
- The Rust loopback HLS proxy (`src-tauri/src/hls.rs`,
  `http://127.0.0.1:<ephemeral>/hls?url=…[&pk=…]`) fetches upstream with
  the per-playback headers and:
  1. If a key is given and the body decrypts (base64 → XOR) to `#EXTM3U`,
     serves the decrypted playlist with every URL rewritten to a proxy
     URL **carrying `&pk=`** (so variant fetches are self-contained).
  2. Else if the body is plaintext `#EXTM3U`, rewrites its URLs the same
     way **without** a key. (This was the mimi bug: plaintext masters were
     passed through unrewritten, so relative variant URLs 404'd against
     the proxy and playback stalled at 0:00.)
  3. Otherwise passes the body through untouched (segments, `key.bin`).
- URL resolution (`resolve_url`): a base URL's query (`?token=…`) is
  carried over to relative URLs **only when the origin matches** — mimi
  segments are absolute URLs on a different host and 404 *with* the
  token, play fine without it. (This was the second mimi bug: the first
  fix carried the token to every URL.)

## Known caveats / untested on the user's PC

- **Covers on this VM only:** `s4.anilist.co` 403s the VM's egress IP
  (verified via curl — TMDB returns 200). The app falls back to the
  `thumbnailImage` (TMDB) cover, so posters still load here; on a
  residential PC the AniList covers should load directly (AniFam loads the
  same covers the same way). If a cover ever fails, it degrades to a
  hidden/broken-glyph-free card.
- **Subtitle 403 on this VM only:** mimi's `.vtt` tracks on
  `distantdaydreams.org` 403 this VM's IP; the app shows a toast and
  keeps playing. shiro's `.ass` tracks from `fetch1.subtites4you.com`
  load fine here. On the user's PC the mimi subtitles may load fine.
- **Intermittent `bufferAppendError`:** seen once under WebKitGTK+Xvfb
  (shiro ep 2 froze at 0:08 with the error overlay). The player now calls
  `hls.recoverMediaError()` once per load before showing the overlay;
  the next run played past 0:35 without it. If it recurs on the user's
  PC, it is an MSE/SourceBuffer hiccup, not a stream problem — the Retry
  path (switch server) is the fallback.
- **Audio picker** appears once hls.js reports audio tracks
  (`AUDIO_TRACKS_UPDATED`); on mimi's master there are no audio groups,
  so only the shiro-family streams show Native/English.
- **Sources tokens expire in ~240 s**; the player refreshes sources once
  on a fatal network error ("Stream expired — refreshing…").
- Not in v1 (by design): sign-in/Google sync, downloads, Chromecast,
  Discord presence, schedule page. Episode counts come from the details
  response (`availability` sub/dub).

## Windows installer — next step (GitHub Actions)

No repo exists yet (deliberate). When the user says so:

1. Create the public repo (e.g. `VertexShihab/AniStation-Desktop`) and push
   this folder's contents to `main`.
2. Add the workflow below via the **GitHub web UI** (the `gh` token lacks
   the `workflow` scope, so pushing `.github/workflows/*.yml` from the
   CLI is rejected — same blocker as AniFam / PLAYFy): repo → Add file →
   Create new file → path `.github/workflows/build.yml` → paste → Commit.
3. Run it from the Actions tab (workflow_dispatch) or push a `v*` tag —
   it produces the NSIS installer + MSI.

```yaml
name: Build AniStation Desktop (Windows)

on:
  workflow_dispatch:
  push:
    tags: ["v*"]

jobs:
  build:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - name: Install Tauri CLI
        run: cargo install tauri-cli --version "^2"
      - name: Build
        run: cargo tauri build
        working-directory: src-tauri
      - name: Upload installer
        uses: actions/upload-artifact@v4
        with:
          name: anistation-desktop-windows
          path: |
            src-tauri/target/release/bundle/nsis/*.exe
            src-tauri/target/release/bundle/msi/*.msi
```

## File tree

```
anistation-desktop/
├── README.md
├── BUILD.md                  # this file
├── screenshots/              # VM verification screenshots
│   ├── 00-home.png           # Home: Continue Watching + Recent + Trending
│   ├── 01-player-mimi.png    # mimi ep 1 playing, 0:24 / 24:37
│   ├── 02-player-shiro.png   # shiro ep 2 playing, 0:35 / 24:36, Skip Intro
│   └── 03-player-shiro-early.png
├── src/
│   ├── index.html
│   ├── styles.css
│   ├── app.js                # home/search/details/player, hls.js wiring
│   └── vendor/hls.min.js     # hls.js v1.6.5 (vendored, no CDN)
└── src-tauri/
    ├── Cargo.toml            # tauri 2, reqwest (rustls-tls-native-roots),
    │                         # serde, tokio, base64, url, uuid
    ├── tauri.conf.json
    ├── icons/icon.png, icon.ico
    └── src/
        ├── main.rs           # windows_subsystem, session UUID, proxy start
        ├── api.rs            # ApiClient + Tauri commands
        └── hls.rs            # loopback proxy, playlist decrypt/rewrite, tests
```

## Verification log (2026-12-01, VM)

| Check | Result |
|---|---|
| `cargo check` | clean |
| `cargo clippy --all-targets` | 0 warnings |
| `cargo fmt --check` | clean |
| `cargo test` | 10 passed, 1 ignored |
| `cargo test -- --ignored` (live `/v2/anime/home`) | 1 passed |
| `node --check src/app.js` | OK |
| `cargo tauri build --debug` | `.deb` ~59 MB, `.AppImage` ~127 MB |
| Home / search / details (Xvfb) | live data, covers via TMDB fallback |
| shiro ep 2 in-app | playing 0:35 / 24:36 |
| mimi ep 1 in-app | playing 0:24 / 24:37 |
| Proxy chain (fresh sources, curl/openssl) | master → variant → key.bin → segment AES-128 decrypt = valid TS (0x47 sync, 7022 packets) |
