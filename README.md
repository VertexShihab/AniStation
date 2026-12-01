# AniStation Desktop

Windows / Linux desktop app for AniStation — a Tauri v2 (Rust) port of the
AniStation Android app (v3.5.1), rebuilt from the APK analysis, the live
API map in `../anistation/` (`REPORT.md`, `API_MAP.md`) and the user's
screen recording of the real app (`../anistation/VIDEO_ANALYSIS.md`).

**Playback verified in-app on the VM (2026-12-02, v0.3.0):** NARUTO ep 1
sub (mimi) played in the popup player, resumed at 3:14 and played to
4:07/23:20; sub → dub switch via the B key reloaded the dub stream at the
same position; time-to-first-frame 5.2 s with the details-page prefetch,
8.4 s without it. The downloaded ep 1 (446 MB · 1080p) played offline at
9:50/24:37 (v0.2.0) — see `screenshots/` and `BUILD.md`.

**Round-2 (2026-12-02, pushed as version 0.3.1):** the
player is now a real full-window opaque surface (no app dimmed behind
it), the settings sheet and the Download All sheet are centered popups,
and the title bar + sidebar are redesigned Spotify/YouTube-Music style
(hamburger, Back/Forward/refresh, centered search, avatar; sidebar with
MY LISTS rows + Settings at the bottom, collapsible to icons). F toggles
true fullscreen, Esc exits fullscreen and Esc again closes the player;
Space/M/A/B all work in fullscreen. Verified on the VM — see
`BUILD.md` ("Status: v0.3.1 round-2") and `screenshots/v3-1-*.png`.

## Features (v0.3.1)

- **Dedicated app shell, not a web page:** frameless window with a custom
  48px in-app titlebar (hamburger that collapses the sidebar, Back,
  Forward, refresh, CENTERED search bar, profile avatar, circular
  min / max / close), left sidebar (Home / Schedule / My List /
  Downloads / You, MY LISTS rows with live counts, Settings at the
  bottom), AniStation logo, black `#000` background, `#1C1C1E` cards,
  white pills, green AIRING, red progress. Splash screen (black +
  white "A") while booting, the APK's dancing mascot on loading states.
  Offline chip when showing saved data. No console window on Windows;
  no emoji anywhere (SVG / text glyphs only).
- **Home feed (real app order):** hero recent[0] → Watch History →
  Trending → hero recent[1] → Popular → remaining recent heroes.
  Genre chips filter the Trending/Popular grids via the search API.
- **Schedule:** day chips for the week + timeline (time, poster, episode,
  AIRING/AIRED/UPCOMING). Data from AniList AiringSchedule; when AniList is
  unreachable it falls back to `nextAiringEpisode` from the details API
  and caches the week locally, so the page works offline.
- **Details:** popup player (opens over the app, not inline), title/meta,
  Add to list (opens a status chooser: Watching / Plan to watch /
  Completed / On hold / Dropped / Rewatching), like/dislike, Audio/Server
  pills, description expand, Episodes (rows with progress + kebab menu:
  Download / Mark watched / Copy link), Watch order, More like this,
  Characters, Relations. Download opens the Download All sheet (Server /
  Audio / Subtitle / Quality 1080p-720p-360p / Location / episode range,
  vertically centered) with an animated confirmation after starting — free on desktop, no ads.
- **Player (AniFam layout, AniStation style, full-window):** the player
  fills the whole window, opaque black — no app visible behind it. Top
  bar (back, APK logo, title + episode, mini-player, CC, settings), centre prev / −10 / play / +10 / next, red
  seek bar with buffer + skip markers, time, volume, PiP, aspect-ratio
  button, fullscreen. Click toggles controls, controls auto-hide after
  ~3 s, double-click fullscreen (left/right half seeks ±10 s), keyboard
  (Space/K play-pause, ←/→ seek 10 s, ↑/↓ volume, **M** mute, **B**
  sub/dub, **A** cycle aspect ratio 16:10 → 16:9 → 4:3 → 21:9 → 1:1 →
  5:4, **F** true fullscreen, **C** subtitles, **N/P** next/prev episode,
  Esc back), hold to fast-forward 2×, mouse wheel volume. Settings
  CENTERED popup: Quality, Audio, Server, Download, Playback speed,
  Auto Skip, Auto Next, Subtitles, plus a "Stream started in Xs · server
  Y" diagnostics row and the shortcuts list. Mini-player keeps playing
  in a corner while browsing. Prefs persist globally and per anime
  (server, audio, subtitle, volume, speed, aspect). Error card + Retry
  on dead streams. Details-page prefetch (servers+sources, 200 s cache)
  + HLS fragment prefetch keep the start fast.
- **My List:** status filter chips (Watching / Plan to watch / Completed /
  On hold / Dropped / Rewatching), per-item status change. The same six
  statuses appear as playlist-like rows in the sidebar (MY LISTS) with
  live counts; clicking one opens My List filtered to that status.
  Empty state with the real app's copy.
- **Watch History page:** full list, newest first, duration + minutes left,
  red progress, Clear history.
- **Downloads (real, offline playback):** episodes download through the
  Rust proxy (playlist decrypted, segments + key saved), play offline via
  the same proxy. Per-anime download list, progress, delete. Bulk
  download with an episode-range picker (skips already-downloaded).
  Free in v0.2 — the phone's rewarded-ad gate is not reproduced.
- **Search:** live suggestions, recent searches, advanced filters
  (genres, format, status, season, year, sort).
- **You / Profile:** local account (name/handle/avatar/bio, Edit Profile,
  Log out clears it). Auth screen on first launch: Sign in with Google
  (system browser + PKCE — see honest limits), Create account (real local
  account), Continue as guest. Import/Export list (AniList
  username import with status filter + clean import; JSON export),
  Backup & Restore (real `.anistationbackup` files, auto-backup settings,
  restore from local file; cloud restore honestly disabled),
  Connected apps (AniList/MAL — Connect opens the username-import flow,
  sync is local-only, nothing faked as connected), About (version 0.3.1,
  privacy/terms, Support → Donate page, Bug report page), Experimental
  settings, Appearance (System / Dark / Light — real light theme),
  Check for Updates (update sheet), Player settings, Notification
  settings (new episode / announcements / app updates / test), Subtitle
  settings (font, weight, size, position, outline, background, colours —
  actually styles the player's subtitles, live preview), Download
  settings (real location + real disk numbers), Content settings
  (Adult/Ecchi toggle), Haptics toggle (phone-only), Clear data.

## Auth (v0.3.0)

- **Auth screen** on first launch: Sign in with Google (system browser +
  PKCE, web client ID from the APK), Create account (real local account:
  display name, username/handle, avatar, bio — the DevProfile model),
  Continue as guest.
- **Device identity in Rust:** a P-256 keypair + installation file
  (`api-installation.json` equivalent) in the app data dir; every API
  request carries REAL ECDSA-signed `X-AniStation-*` headers
  (canonical `ANISTATION-REQUEST-1`, SHA256withECDSA), replacing the
  v0.1.0 dummy headers. A best-effort `/app/auth/register` attempt runs
  once on first launch; the register body shape was never cracked
  (400 on every tried shape), so a failure is recorded, never retried,
  and never faked as success.
- **Honest limits (do not fake):** the server-side Google sign-in (the
  app's server holds the OAuth client secret; its browser-start endpoint
  path could not be recovered), cloud backup/sync account endpoints
  (unknown), register body shape (400). Until any of these is cracked,
  the local account is the real account and the UI says so — cloud
  buttons show the app's own strings ("Sign in to restore your cloud
  backup.", "Sign-in is required to use this API.").

## Not in v0.2 (honest)

- Real AniStation server account / cloud sync
  (needs the app's OAuth credentials — local account instead).
- AniList/MAL OAuth connect (no client credentials — username import
  instead, local-only sync).
- Chromecast, Discord Rich Presence.
- In-app rewarded ads (downloads are free in v0.2).

## How playback works

The stream playlists are wrapped: base64 text, XORed with a 32-byte
playlist key from the sources response. The Rust proxy (`src-tauri/src/hls.rs`)
fetches playlists with the per-playback headers from the sources response
(currently `megaplay.buzz` for mimi, `flixcloud.cc` for shiro — the provider
hosts change; the proxy follows the response, nothing is hardcoded),
base64-decodes + XOR-decrypts them, rewrites every URL to a proxy URL, and
passes segments / `key.bin` through untouched — hls.js does the AES-128
segment decryption natively. Downloaded episodes are served from disk by
the same proxy (`/dl/<id>/master.m3u8`). See `BUILD.md` for the full picture
and the known caveats.

## Build

See [BUILD.md](BUILD.md).
