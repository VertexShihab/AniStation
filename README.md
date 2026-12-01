# AniStation Desktop

Windows / Linux desktop app for AniStation — a Tauri v2 (Rust) port of the
AniStation Android app (v3.5.1), rebuilt from the APK analysis, the live
API map in `../anistation/` (`REPORT.md`, `API_MAP.md`) and the user's
screen recording of the real app (`../anistation/VIDEO_ANALYSIS.md`).

**Playback verified in-app on the VM (2026-12-01):** mimi ep 1 resumed at
8:44 and played to 9:03/24:37, server switch to shiro continued at
9:25/24:37, and the downloaded ep 1 (446 MB · 1080p) played offline at
9:50/24:37 — see `screenshots/` and `BUILD.md`.

## Features (v0.2.0)

- **Dedicated app shell, not a web page:** left sidebar (Home / Schedule /
  My List / Downloads / You), search at the top, AniStation logo, black
  `#000` background, `#1C1C1E` cards, white pills, green AIRING, red
  progress. Splash screen while booting. Offline chip when showing saved data.
- **Home feed (real app order):** hero recent[0] → Watch History →
  Trending → hero recent[1] → Popular → remaining recent heroes.
  Genre chips filter the Trending/Popular grids via the search API.
- **Schedule:** day chips for the week + timeline (time, poster, episode,
  AIRING/AIRED/UPCOMING). Data from AniList AiringSchedule; when AniList is
  unreachable it falls back to `nextAiringEpisode` from the details API
  and caches the week locally, so the page works offline.
- **Details:** inline player at the top (YouTube-style), title/meta,
  Add to list, like/dislike, Audio/Server pills, description expand,
  Episodes (rows with progress + kebab menu: Download / Mark watched /
  Copy link), Watch order, More like this, Characters, Relations.
- **Player (AniFam layout, AniStation style):** top bar (back, mini-player,
  CC, settings), centre prev / −10 / play / +10 / next, red seek bar with
  buffer + skip markers, time, volume, PiP, fullscreen. Click toggles
  controls, controls auto-hide after ~3 s, double-click fullscreen
  (left/right half seeks ±10 s), keyboard (Space, ←/→, ↑/↓, F, M, C, N/P),
  hold to fast-forward 2×, mouse wheel volume. Settings bottom sheet:
  Quality, Audio, Server, Download, Playback speed, Auto Skip, Auto Next.
  Mini-player keeps playing in a corner while browsing. Prefs persist
  globally and per anime (server, audio, subtitle, volume, speed).
  Error card + Retry on dead streams.
- **My List:** status filter chips (Watching / Plan to watch / Completed /
  On hold / Dropped / Rewatching), per-item status change. Empty state
  with the real app's copy.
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
  sync is local-only, nothing faked as connected), About (version 0.2.0,
  privacy/terms, Support → Donate page, Bug report page), Experimental
  settings, Appearance (System / Dark / Light — real light theme),
  Check for Updates (update sheet), Player settings, Notification
  settings (new episode / announcements / app updates / test), Subtitle
  settings (font, weight, size, position, outline, background, colours —
  actually styles the player's subtitles, live preview), Download
  settings (real location + real disk numbers), Content settings
  (Adult/Ecchi toggle), Haptics toggle (phone-only), Clear data.

## Auth (v0.2.0)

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
