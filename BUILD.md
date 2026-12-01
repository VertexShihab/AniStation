# AniStation Desktop — BUILD.md

Tauri v2 (Rust) desktop app for AniStation (Android v3.5.1), built from the
APK analysis and the verified live API map in `../anistation/` (`REPORT.md`,
`API_MAP.md`). **Local source only — no GitHub repo, no Drive upload.**

## Status: v0.2.0 — full-app rebuild from the real app (2026-12-01)

- Sidebar app shell (Home / Schedule / My List / Downloads / You),
  splash, offline cache + offline chip, update check + update sheet.
- Home feed in the real app's order (heroes, Watch History, Trending,
  Popular), genre-chip filtering, Schedule (AniList AiringSchedule +
  nextAiringEpisode fallback + local cache), Details with inline player
  (AniFam layout, AniStation style) + mini-player, My List with
  statuses, Watch History page, real Downloads with offline playback
  (Rust proxy serves saved segments) + bulk download with range picker,
  advanced Search filters, You page with ALL sub-pages (Import/Export,
  Backup & Restore with real `.anistationbackup` files, Connected apps
  — local-only, honest; About, Donate, Bug report, Content settings,
  Experimental, Appearance dark/light/system, Check for Updates, Player
  / Notification / Subtitle / Download settings, Haptics, Adult, Clear
  data). See `../anistation/VIDEO_ANALYSIS.md` (§1–§14) for the spec.
- **Playback core unchanged from v0.1.0** (api.rs + hls.rs proxy +
  decryption) and re-verified on the VM — see Verification log below.
- **Auth (§15):** first launch shows the Auth screen (Google via browser
  + PKCE, Create local account, Continue as guest). Rust holds a P-256
  device keypair + installation file and signs every API request with
  real ECDSA `X-AniStation-*` headers; best-effort register attempt once
  on first launch (body shape uncracked — failure is recorded, never
  faked). Cloud buttons show the app's own honest strings when not
  signed in. NOTE for VM verification: the app now boots to the Auth
  screen — pick "Continue as guest" to reach Home.
- Local source only — no GitHub repo, no Drive upload (per task).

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
- **Schedule on this VM:** AniList GraphQL 403s the VM's egress IP, so the
  schedule page uses the fallback path here (nextAiringEpisode from the
  details API) and says so on the page. On the user's PC AniList should
  work and the page will say "Live from AniList".
- **AniList username import** also needs AniList reachable — same 403 on
  this VM, works on a residential PC. The import page says so on failure.
- **"Update Now"** opens the GitHub releases page in the system browser:
  the updates feed is the Android app's, and desktop builds are published
  from the repo. If no newer desktop build exists there, there is nothing
  to download yet.
- **"Change location"** in Download settings asks for a full path typed in
  (no native folder picker — the app has no dialog plugin); the path is
  validated by Rust before it is saved.
- Not in v0.2 (by design): server-side Google sign-in / cloud backup &
  sync (the app's server holds the OAuth secret and the cloud endpoints
  were not recovered — the Auth screen is honest about this), AniList/MAL
  OAuth, Chromecast, Discord presence, in-app ads. Episode counts come
  from the details response (`availability` sub/dub).
- **Provider hosts change:** mimi's streams now come from
  `fetch.nexabloom.top` with `Referer: https://megaplay.buzz/` (was
  flixcloud.cc in v0.1.0). The proxy uses the per-playback headers from
  the sources response, so it follows the provider — no hardcoded host.
  Verified live: mimi master fetches 200 through the proxy with the
  current headers, 403 with the old flixcloud ones.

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
│   ├── 00-home.png           # v0.1.0 home
│   ├── 01-player-mimi.png    # v0.1.0 mimi ep 1 playing, 0:24 / 24:37
│   ├── 02-player-shiro.png   # v0.1.0 shiro ep 2 playing, 0:35 / 24:36
│   ├── 03-player-shiro-early.png
│   ├── v2-00-auth.png      # v0.2.0 screenshots (see Verification log)
│   ├── v2-01-home.png      # dark home, hero + Watch History + Trending
│   ├── v2-02-schedule.png  # Fri Dec 04, both entries UPCOMING
│   ├── v2-03-player.png    # mimi ep 1 resumed 8:44, playing 9:03/24:37
│   ├── v2-03b-player-shiro.png  # shiro after server switch, 9:25/24:37
│   ├── v2-04-mylist.png    # ONE PIECE card, status chips
│   ├── v2-05-downloads.png # ONE PIECE · 1 episode · 1 downloaded
│   ├── v2-05b-offline-playback.png  # downloaded ep 1 playing, 9:50/24:37
│   ├── v2-06-you.png       # You page (Guest profile + sections)
│   ├── v2-07-player-settings.png  # gear sheet: quality/server/speed
│   ├── v2-08-subtitle-settings.png  # live preview + style controls
│   └── v2-09-search-filters.png  # genre chips + readable selects
├── src/
│   ├── index.html            # sidebar shell, all views, sheets, modals
│   ├── styles.css            # black #000 theme + light theme
│   ├── subtitles.js          # ASS/SRT -> WebVTT + live subtitle styling
│   ├── app.js                # boot, settings, home, search, schedule
│   ├── player.js             # AniFam-style player + mini-player + offline play
│   ├── details.js            # details page, episodes, bulk download
│   ├── library.js            # My List, History, Downloads (+ per-anime list)
│   ├── settings.js           # You page + all sub-pages
│   ├── assets/profile.jpg    # user's own photo, used as profile avatar
│   └── vendor/hls.min.js     # hls.js v1.6.5 (vendored, no CDN)
└── src-tauri/
    ├── Cargo.toml            # tauri 2, reqwest (rustls-tls-native-roots),
    │                         # serde, tokio, base64, url, uuid
    ├── tauri.conf.json
    ├── icons/icon.png, icon.ico
    └── src/
        ├── main.rs           # windows_subsystem, session UUID, proxy start
        ├── api.rs            # ApiClient + Tauri commands
        ├── hls.rs            # loopback proxy, playlist decrypt/rewrite, tests
        ├── schedule.rs       # AniList AiringSchedule + fallback + cache
        └── downloads.rs      # download manifest, background downloads,
                              # disk usage, save_text_file, clear_cache
```

## Verification log (2026-12-01, VM)

### v0.1.0 (earlier same day)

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

### v0.2.0 (final, after all fixes below)

| Check | Result |
|---|---|
| `cargo check` | clean |
| `cargo clippy --all-targets` | 0 warnings |
| `cargo fmt --check` | clean |
| `cargo test` | **24 passed, 0 failed, 2 ignored** |
| `cargo test -- --ignored` (live home, incl. signed headers) | **2 passed** |
| `node --check` (app/player/details/library/settings/auth/subtitles.js) | all OK |
| `cargo tauri build --debug` | `.deb` 62.29 MiB, `.AppImage` 129.71 MiB |
| Auth screen | logo, Google / Create account / Continue as guest |
| Home (dark + light) | hero, Watch History, Trending; guest + Dark persist |
| Schedule | day chips Tue Dec 01–Mon Dec 07, fallback note; Fri Dec 04 entries UPCOMING |
| Search filters | genre chips + Format/Status/Season/Year/Sort selects readable |
| Details | poster, meta, Watch / In your list / Download, tabs, episode rows |
| Player (mimi ep 1 sub) | **resumed at 8:44, playing 9:03 / 24:37** |
| Player settings sheet (gear) | Quality Auto/1080p, Server mimi/shiro/kuro/sora, speed, Auto Skip OFF, Auto Next ON |
| Server switch mimi → shiro | playing 9:25 / 24:37, resume carried over |
| My List | ONE PIECE card, status chips, "Plan to watch" |
| Downloads | ONE PIECE · 1 episode · 1 downloaded (446 MB · 1080p) |
| Offline playback | downloaded ep 1 plays from disk, **9:50 / 24:37**, title "(Downloaded)" |
| You page | Guest profile (user's photo), all APP + PREFERENCES rows |
| Subtitle settings | live preview ("I'm going to be the King of the Pirates!") + font/size/position/outline/background/colour controls |

### Bugs found by VM verification and fixed in v0.2.0

1. **Schedule status** (`app.js`): future episodes showed "AIRED" — the
   `aired` variable was computed but never used. Now
   `AIRING` / `AIRED` / `UPCOMING` (new accent-coloured `.tl-status.upcoming`).
2. **Hero title in light theme** (`styles.css`): inherited dark text on
   the dark banner gradient — now explicitly white.
3. **Native `<select>` white-on-white in dark theme** (`styles.css`):
   added `color-scheme: dark` / `light` + a base select/input/textarea rule.
4. **CRITICAL — player.js IIFE killed at load** (`player.js`): `q("#miniClose")`
   searched inside the player wrap, but `#miniClose` lives in `#miniPlayer`
   in index.html → `TypeError` before `window.Player` was set; Watch and
   episode rows silently did nothing. Fixed to use the shared `els` map.
5. **CRITICAL — `.p-center` swallowed all top-bar clicks** (`styles.css`):
   `position:absolute; inset:0` layer at the same z-index as `.p-top`, later
   in DOM order, intercepted Back / Mini / CC / Gear. Fixed with
   `pointer-events:none` on the layer, `auto` on its buttons. Real bug —
   would fail identically on the user's PC.
6. **Player top bar hidden behind the sticky appbar after auto-scroll**
   (`styles.css`): `scrollIntoView` put the player top under the appbar.
   Fixed with `scroll-margin-top: 70px` on `#playerSlot`.
7. **Resume never fired** (`player.js`): the resume seek ran on
   `MANIFEST_PARSED`, where `video.duration` is still NaN. Now stored as
   `pendingResume` and applied on `loadedmetadata` (online + offline paths).
   Verified: "Resumed at 8:44" toast, playback continued from there.
8. **Kebab "Download episode" silently did nothing** (`details.js`): it
   called `Player.downloadEpisode`, which no-ops when the player `ctx` is
   null (re-opening Details stops inline playback). Now uses the details
   page's own `currentDetails` (`downloadOne()`); `downloadEpisode` toasts
   instead of silently returning.
9. **`dl_start` arg name** (`details.js`, `player.js` — 4 call sites):
   frontend passed `type_:` but Tauri strips the trailing underscore, so
   the command expects `type` ("missing required key type"). All four
   sites now pass `type:`. Same fix covers bulk download + player downloads.
10. **My List card title "Unknown"** (`app.js`): `titleOf()` only handled
    the API's title object, but stored entries keep a plain string title.
    Now accepts both.

### One unresolved observation (VM only, not conclusively diagnosed)

One playback attempt (first Watch click of the 18:33 session) sat on the
loading spinner at 0:00/0:00 for ~7 minutes with no error; a second Watch
click on the same episode loaded and played within ~12 s (and every later
load worked). The API answered 200 in 1.5 s during the stall and the proxy
served other masters fine, so the stall was not a dead API or proxy. Most
likely a slow first contact with mimi's new CDN host
(`fetch.nexabloom.top`, see caveats) or a stalled first manifest fetch;
it did not reproduce. If it recurs on the PC, the player shows the error
overlay after one refresh retry — report the server + time.
| Proxy chain (fresh sources, curl/openssl) | master → variant → key.bin → segment AES-128 decrypt = valid TS (0x47 sync, 7022 packets) |

### v0.2.1 — no-emoji fix (2026-12-02, user request)
User: app e abar emoji use korcho — all colour emoji removed from the UI.
Shared inline SVG icon set in `src/icons.js` (ICO: flame, heart, volume, mute,
link, flask, bell, shield, activity, adult 18+, trash, globe, chat, lock, file,
flag, save); `app.js`/`player.js`/`settings.js` use it, like/dislike are inline
SVG thumbs in `index.html`. Plain monochrome text symbols (★ ✓ ⚙ ⬇ ✕ ⛶ ⬆)
kept — they render as text, not emoji. Verified on VM (Xvfb): cargo check /
clippy 0 warnings / fmt clean; Home (red flame SVG, pink heart SVG), You page
(all rows clean line icons), About cards, player (outline thumbs 0/0, speaker
icon on load) — zero emoji, zero broken icons. Screenshots v2-10/11/11b/12.
Note: a solid black box sometimes appears under a hovered player button on
the VM only — the WebKitGTK native `title` tooltip rendering black-on-black
under themeless Xvfb; on Windows WebView2 tooltips render normally. If the
user sees it on his PC, it is real.
