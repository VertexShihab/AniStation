# AniStation Desktop — BUILD.md

Tauri v2 (Rust) desktop app for AniStation (Android v3.5.1), built from the
APK analysis and the verified live API map in `../anistation/` (`REPORT.md`,
`API_MAP.md`). **Local source only — no GitHub repo, no Drive upload.**

## Status: v0.3.1 round-2 (2026-12-02, local only — version still 0.3.0 in code)

Round-2 fixes from `../anistation/USER_FEEDBACK_2026-12-02_2.md` (user's
second screenshot review, "ss dekhe bujhtechi aro kaj baki wait"). All 7
items done; **no push, no tag, no CI, no upload** (parent handles that).

- **Player — real dedicated surface (#1, priority):** the v0.3.0 popup
  showed the app dimmed behind/around the video (backdrop + inset card).
  Now `.player-popup` is `inset: 0`, opaque `#000`, no backdrop, no app
  visible behind it at all; the card is 100%×100%, no radius/shadow.
  Bigger/cleaner controls (`.p-btn` 44px, `.p-big` 78px, `.p-side` 56px,
  `.p-center` gap 40px), top bar with back ‹, real APK icon, title +
  "Episode N · Subtitled/Dubbed · provider" sub-line, mini/CC/gear.
  Verified: `screenshots/v3-1-08-player.png` (full-window video, chrome
  auto-hidden), `v3-1-09-player-chrome.png` (chrome woken, resume 6:23).
- **Player settings = CENTERED popup (#2):** the gear sheet is now a
  centered card (`.p-sheet`: `left/top 50%`, `translate(-50%,-50%)`,
  `min(520px, calc(100% - 32px))`, radius 20px, border) with backdrop +
  header + ✕ close — same visual style as the Download All sheet.
  Quality / Audio / Server pills / Aspect pills / Download / Speed /
  Auto Skip / Auto Next / Subtitles / diagnostics row. Verified
  centered (card x 420–935, y 109–751 on 1360×860: 109px top = 109px
  bottom): `screenshots/v3-1-27-settings-sheet.png`.
- **Download All sheet CENTERED (#3):** was stuck to the bottom
  (`.sheet-overlay` `align-items: flex-end`); now true centering
  (`align-items: center`, `.sheet` radius 20px). Measured in the PNG:
  card x 434–925, y 109–751 — 109px above = 109px below.
  `screenshots/v3-1-06-download-sheet.png`,
  `v3-1-06b-sheet-recheck.png`.
- **Title bar — Spotify-style (#4):** 48px bar: hamburger ☰ (collapses
  sidebar), Back ‹, Forward › (new `fwdStack` + `goForward()`), refresh
  ↻ (Ctrl+R still works), CENTERED search bar (moved from the sidebar,
  suggestions dropdown under it), profile avatar (opens You), min/max/
  close. Frameless + drag region + window controls untouched
  (`capabilities/default.json` intact). Verified: Back → Home +
  Forward → Details (`v3-1-50-back-home.png`, `v3-1-51-fwd-details.png`),
  refresh reloads to Home (`v3-1-52-refresh.png`), search from the
  titlebar (`v3-1-03-search-type.png`, `v3-1-04-search-results.png`).
- **Sidebar — YouTube Music style (#5):** real APK icon + "AniStation"
  logo at top, nav Home/Schedule/My List/Downloads/You, "MY LISTS"
  section with the 6 My List statuses as playlist-like rows (live counts
  from localStorage, click opens My List filtered to that status),
  Settings at the bottom. Hamburger collapses to icon-only 76px
  (persisted `as_sidebar_collapsed`) and expands again. Verified:
  expanded `v3-1-00-boot.png`, collapsed clean (no tooltip overlap)
  `v3-1-55-sidebar-collapsed-clean.png`, expanded again
  `v3-1-56-sidebar-expanded.png`; Watching row → My List filtered
  `v3-1-53-side-watching.png`; avatar → You
  `v3-1-54-avatar-you.png`.
- **v0.3.0 fixes intact (#6):** no emoji anywhere (SVG/text glyphs
  only), no console window on Windows (`windows_subsystem` in main.rs),
  frameless window, prefetch fast playback, search placeholder fallback,
  My List chooser. Static checks: `node --check` on all 8 JS files,
  `cargo check` / `clippy` 0 warnings / `fmt` clean / `cargo test`
  26 passed, 0 failed, 2 ignored; no `console.log` in app JS.

### Fullscreen — the "Press Esc again" toast, investigated and removed

F toggles TRUE fullscreen (video fills the window, no chrome:
`v3-1-10-fullscreen.png`, `v3-1-12-fs2.png`) and F again returns to
windowed (`v3-1-11-after-fullscreen.png`). But every F-exit showed the
"Press Esc again to go back" toast, which was only meant for a genuine
Esc exit. Root cause, proven by instrumentation (debug toasts in
`v3-1-21`–`v3-1-42`): **this VM's WebKitGTK consumes the F key while
in fullscreen — the page never sees its keydown OR its keyup**
(a keyup probe toast never appeared), so the browser itself exits
fullscreen on F. The exit event then arrives with `fsLeaving=false`,
`fsWas=true`, and `dt` (ms since the last toggle) = time since the
ENTRY toggle (4692 ms in one run, 1108 ms in another) — no in-page
signal can tell an F-exit from an Esc-exit, so the hint cannot be
implemented correctly here. Flag-based (`fsLeaving`), timestamp-based
(1500 ms), and delayed re-check fixes were all tried and all failed
for the same reason. **Fix: the hint toast is removed.** The flows
themselves are verified and correct: F enter/exit with no toast
(`v3-1-43-fs-exit-final.png`), Esc exits fullscreen with no toast
(`v3-1-44-esc-exit-final.png`), Esc again closes the player to details
(`v3-1-45-esc-close-final.png`, also `v3-1-25`/`v3-1-26`).
`toggleFullscreen` / `stop()` / the Escape case now branch on a
toggle-authoritative `fsOn` flag instead of `document.fullscreenElement`
(which can read null while fullscreen is active in this WebKitGTK);
the `fullscreenchange` handler only syncs `fsOn` and the button state.
On real Windows (WebView2) the F keydown reaches the page normally, so
the hint could be re-added there — it is non-essential here because the
fullscreen exit itself is visible feedback.

### Shortcuts in fullscreen — verified

Space/K pause (time frozen 11:16 across two shots,
`v3-1-18-fs-space.png` / `v3-1-19-fs-space2.png`), M mute (muted
speaker icon in the same shots), A aspect cycle ("Aspect ratio 4:3"
toast + 4:3 badge, `v3-1-28-fs-aspect.png`), B sub→dub reload
("Episode 1 · Dubbed · mimi", duration 23:20 → 23:54,
`v3-1-29-fs-subdub.png`). Mini-player: ▣ in the top bar re-parents the
live playerWrap to a 380px corner player, playback continues while
browsing (0:20 → 0:35, `v3-1-48-mini.png`); ✕ closes it and stops
playback (`v3-1-49-mini-closed.png`). Note: the bottom-bar ▣ is
Picture-in-Picture, not mini-player — WebKitGTK on this VM has no
`video.requestPictureInPicture` (toast "Picture-in-picture
unavailable", `v3-1-47-mini.png`); PiP is expected to work on Windows.

### Verification gotchas (round-2 additions)

- A fullscreen exit flashes the whole window black for <1 s while
  WebKitGTK repaints (`v3-1-34-dbg2-exit.png` is a pure-black frame
  taken 0.3 s after F-exit); screenshots taken ≥1 s after the exit are
  normal. Not an app bug.
- `import` can take ~3 s under load; toast screenshots must be timed
  against the toast's own duration (2200 ms), not the exec duration.
- Debug screenshots from the toast investigation (`v3-1-21`–`v3-1-42`)
  are kept in `screenshots/`; the debug toasts themselves are removed
  from the code.

## Status: v0.3.0 — rebuild from the user's PC test of v0.2.0 (2026-12-02)

All 16 feedback items from `../anistation/USER_FEEDBACK_2026-12-02.md`
addressed; **local source only — no push, no tag, no CI, no upload**
(the user turned the build workflow OFF; he will say when to build).

- **Frameless window (#15):** `decorations: false` in `tauri.conf.json`;
  custom in-app titlebar (drag region, real APK icon, Back button, view
  label, circular CSS-drawn min / max / close — line, square outline,
  restore = two overlapping squares, X; close hovers red). Window controls
  use the Tauri window API — **Close verified working on the VM** (app
  exits cleanly); the buttons needed a capabilities fix to work at all
  (see Verification log: the project had no `capabilities/` file, so
  Tauri's ACL denied the window commands until
  `src-tauri/capabilities/default.json` was added). Maximize's restore
  glyph flip is not provable under WM-less Xvfb (window already fills
  the screen); on Windows it works through the same permitted API path.
- **No native title bar, no console window (#9):**
  `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`
  at the crate root of `main.rs`; all `println!`/`eprintln!` removed from
  Rust — logs go to `temp_dir()/anistation-desktop.log` only (the
  auth-register 400, a known server-body limitation, is file-logged and
  never shown to the user).
- **Real APK icon (#7):** launcher icon extracted from the APK (adaptive
  icon: white background vector + black squircle with white "A" cut out,
  rendered at 1024) — now `src-tauri/icons/icon.png` + `icon.ico` (exe /
  installer / window icon) and `src/assets/icon.png` (titlebar + sidebar).
  **Real loading animation (#3):** the APK's animated WebP mascot
  (blonde chibi girl, school uniform, red backpack — `res/CP.webp`,
  720×720, 77 frames, 2.31 s loop) copied to
  `src/assets/mascot-dance.webp` (a second variant kept as
  `mascot-dance-b.webp`); splash stays black + white "A", and the mascot
  dances on every loading state (home / search / schedule / details).
- **Home, YouTube-style (#1, #13):** hero/shorts-style cards kept; catalog
  sections now use a denser YouTube grid (16:9 thumb, duration badge,
  Airing pill, 2-line title, meta row ★ score · format · year · status).
  Section headers redesigned (icon tile + bold title + count pill +
  "See all ›" — Trending/Popular See-all opens a sorted browse view).
- **Popup player (#4, #10):** the player is now a dedicated popup overlay
  over the app (backdrop click closes, back returns to details), NOT the
  mobile inline-in-details style. AniFam layout restyled to AniStation +
  mini-player (hides the popup, restores it on exit). VLC-like shortcuts,
  all shown in the settings sheet and in Player settings: **M** mute,
  **B** sub/dub toggle (reloads servers for the other track), **F**
  fullscreen, **A** cycles aspect ratio — **16:10 (default)**, 16:9, 4:3,
  21:9, 1:1, 5:4 — as real video sizing (wrap aspect-ratio + label
  button), plus Space/K, arrows, C, N/P, Esc, Ctrl+R, Alt+←. Settings
  sheet keeps Quality / Audio track / Server / Download / Playback speed
  / Auto Skip / Auto Next / Subtitles, and now shows a diagnostics row
  ("Stream started in Xs · server Y") and the shortcuts list.
- **Slow playback (#5) — measured on the VM:** time-to-first-frame
  (Watch click → first video frame, in-app diagnostics):
  **5.2 s with the details-page prefetch** (servers+sources fetched while
  the user reads the details page, 200 s cache) vs **8.4 s without it**
  (full servers+sources round-trips after the click). The prefetch saves
  ~3 s — curl confirms the components (servers ~1.5 s, sources ~1.2 s
  from this VM). `startFragPrefetch: true` also set on the HLS config.
  v0.2.0 had no prefetch and no instrumentation, so there is no measured
  v0.2.0 number — 8.4 s is the measured no-prefetch figure for the same
  flow. These are VM numbers (software rendering, slow egress); a real PC
  should be faster.
- **Download All sheet (#2):** like the phone reference — Server pills
  (Auto/mimi/shiro/kuro/punch/sora/poko), Audio sub/dub, Subtitle
  English/Japanese/Off, Quality 1080p/720p/360p, Location
  Internal/External (+ custom path), episode range, "Free on desktop —
  no ads, no unlock.", Close + Download. Quality picks the highest
  variant not exceeding the request; the matching subtitle track is saved
  alongside. After starting, an animated confirmation overlay (SVG
  checkmark draw) shows "Download started — N of M episodes queued ·
  quality · provider · audio" with View downloads / Done. **No ads.**
- **My List chooser (#11):** "Add to list" opens a "Save to list" sheet
  (Watching / Plan to watch / Completed / On hold / Dropped / Rewatching
  / Remove from My List); the button then shows "✓ Watching".
- **Search bug (#12) — reproduced and fixed:** "naruto" returned 18
  results, but every cover was invisible — `s4.anilist.co` returns 403
  on the VM IP (direct and via the Rust `/img` proxy, same egress IP),
  and the old image-error handler's final step was `visibility: hidden`,
  so each 225 px poster area was pure black on a black page and the
  results looked absent. Fix: new `src/assets/poster-placeholder.svg`
  (dark tile, white "A") as the final fallback (never a black hole);
  cards fall back to `coverImage.extraLarge` when no `thumbnailImage`
  exists; image slots got a dark gradient background; `#main` got
  `overflow-x: hidden` so a stray wide child can never leave only a
  horizontal scrollbar; card pills moved to top-based positions; the
  suggestions-dropdown race on Enter was fixed. The user's own PC home
  screenshot also shows a failed cover, so cover failures happen for him
  too — the placeholder now covers them everywhere.
- **Back button (#14):** the ↻ refresh button is gone; a Back button sits
  in the titlebar (nav stack, Alt+← also works). Refresh lives on Ctrl+R.
- **No emoji (#6):** still zero — all new UI uses SVG or plain text
  glyphs (v0.2.1 rule kept).
- **Details empty player box (found during verification):** the idle
  player wrap used to render as a black box at the top of the details
  page; `#playerSlot { display: none; }` — the slot is now only a hidden
  parking spot and the player appears only as the popup.

### Verification log — v0.3.0 on the VM (Xvfb :99, 1360×860, 2026-12-02)

`cargo fmt --check` clean, `cargo clippy --all-targets` 0 warnings,
`cargo test` 26 passed / 0 failed / 2 ignored (live API), `node --check`
on all JS files clean, no `console.log` left in `src/`. Screenshots
`screenshots/v3-*.png`.

- Home (dark, YouTube grid, hero, Watch History, Trending + See all):
  `v3-01-home.png`, `v3-20b-loaded.png`. Splash (black + white "A"):
  `v3-20-loading.png`. Mascot dancing on the Schedule loading state:
  `v3-21-schedule-loading.png`.
- Search "naruto" fixed (placeholder tiles, pills, titles/scores):
  `v3-02-search-fixed.png`, `v3-17-back.png`.
- Details (no empty player box): `v3-03-details.png`, `v3-16-details2.png`.
- My List chooser + "✓ Watching" + toast: `v3-04-mylist-chooser.png`,
  `v3-04b-saved.png`.
- Download All sheet + confirmation overlay: `v3-05-download-sheet.png`,
  `v3-06-download-confirm.png`. The NARUTO ep 1 1080p download queued
  from it was verified running (152 MB / 276 segments in
  `~/Downloads/AniStation/20-1-sub/`); Downloads page lists it
  (`v3-22-downloads.png`, `v3-22b-downloads.png`).
- Popup player playing NARUTO ep 1 sub (mimi): `v3-05-player.png`
  (0:36), `v3-09c-playing.png` (3:41), `v3-11-watch2.png` (4:07).
  Chrome + settings sheet: `v3-05b-player-chrome.png`,
  `v3-06-player-settings.png`, `v3-06b-sheet-scrolled.png` (diagnostics
  "Stream started in 5.2s · server mimi" with prefetch;
  `v3-10-diag-noprefetch.png` shows 8.4s without it).
- Shortcuts verified live: **A** 16:10 → 16:9 (toast + button label,
  `v3-12-aspect.png`); **B** sub → dub (title "(dub)", stream reloads,
  `v3-13-subdub.png`); **M** mute (muted speaker icon,
  `v3-14-mute.png`); **F** fullscreen fills the window, Esc exits
  (`v3-15-fullscreen.png`, `v3-15b-after-fs.png`); Esc closes the sheet,
  then the popup, back to details.
- Titlebar Back (details → search): `v3-17-back.png`. **Window controls —
  real bug found and fixed during verification:** the min / max / close
  buttons are wired in `app.js` (`getCurrentWindow()` + `minimize()` /
  `toggleMaximize()` / `close()`), but the clicks did nothing — the project
  had **no `src-tauri/capabilities/` file**, so Tauri's ACL only applied
  the built-in `core:default`, whose `core:window:default` set is
  read-only (it allows `is-maximized` etc. but NOT `close` / `minimize` /
  `maximize` / `toggle-maximize`); the calls were denied and the
  `catch` swallowed them. Fix: added
  `src-tauri/capabilities/default.json` (`core:default` +
  `core:window:allow-close/minimize/maximize/unmaximize/toggle-maximize/is-maximized`,
  window `main`), rebuilt the debug binary, and re-tested — **Close now
  exits the app cleanly** (process + window gone after the click).
  Maximize's glyph did NOT flip to the restore icon on this VM: the
  window already fills the 1360×860 Xvfb screen and Xvfb has no window
  manager, so `isMaximized()` stays false and the `.maximized` class is
  not applied — a VM limitation, not a code failure; on Windows (real WM)
  maximize/restore works through the same now-permitted API path.
  Minimize likewise uses the same permitted path; true minimize/restore
  needs a real WM.
- **VM web-process crash (not an app bug, noted for the record):** after
  ~1.5 h of heavy video playback the WebKitGTK web process died (no
  `WebKitWebProcess` in `ps`, network process still alive, window white,
  reload fetched `index.html` but nothing painted). The first window-
  control "failures" were measured against that dead page and were
  invalid — after relaunching, hover works (close button turns red) and
  Close works. If the user's PC ever shows a white window, restarting
  the app fixes it; it is a WebKitGTK/Xvfb stability matter, not the app
  logic.
- VM-only notes: `s4.anilist.co` covers 403 on the VM IP (placeholder
  tiles cover it); mimi `.vtt` subtitles intermittently 403 on the VM
  (toast shown, playback continues; shiro `.ass` fine — same as v0.2.0);
  the black/white tooltip box under hovered controls is the WebKitGTK
  native tooltip rendering black-on-black under themeless Xvfb (same as
  the v0.2.1 note), not a real bug. **Verification gotcha worth
  remembering:** screenshots are 1360×860 but eyeballing coordinates
  from the scaled view runs ~70 px short on X — measure button positions
  from the PNG pixels (PIL) before clicking, or clicks land on the wrong
  pill (that is how the "Add to list" click first looked like it opened
  the player — it had actually hit Watch).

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
