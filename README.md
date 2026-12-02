# AniStation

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

**v0.4.7 (2026-12-02, local only — not built yet):** Google login wait screen is now minimal — the instruction paragraph, the paste-box fallback and the Complete/Reopen buttons are deleted; only the spinner, one waiting line, the tiny line (now fully English: "After signing in, click 'Open AniStation' in the browser tab.") and Cancel remain (deep-link auto-complete untouched). Fullscreen player now works exactly like AniFam: F and the maximize button both enter TRUE fullscreen with the title bar hidden immediately (the v0.4.6 idle-gated hide and the plain window maximize were the bug — "fullscreen korteo jayni"); in fullscreen the back button + title + episode show top-left while awake and everything hides on idle; home/details maximize keeps the title bar. Search is now AniFam's animated icon search: a small icon in the title bar expands into the search bar on click (Ctrl+K too) and animates shut on X/Esc. See `BUILD.md` ("Status: v0.4.7") and `screenshots/v047-*.png` + `v047b-*.png`.

**v0.4.6 (2026-12-02, local only — not built yet):** window opens centered;
auth + wait screens gain min/max/close buttons (no full title bar); wait screen
redesigned (three redundant paragraphs deleted); fullscreen player hides the
title bar + header on the idle timer (player only — home/details keep the bar);
in-app update check against GitHub releases (launch auto-check + You → Settings,
Download & Install runs the NSIS exe). Google auto-return: the server's Return
page has no auto-open code at all (re-verified byte-by-byte), so the one click
on "Open AniStation" stays. See `BUILD.md` ("Status: v0.4.6") and
`screenshots/v046-*.png`.

**v0.4.5 (2026-12-02):** the app
is now just **AniStation** everywhere — `productName` is "AniStation"
(window title, Start menu, uninstall entry, shortcut) and the installers
will be `AniStation_0.4.5_x64-setup.exe` / `AniStation_0.4.5_x64_en-US.msi`
(only the GitHub repo name stays `AniStation-Desktop`). Google login: the
CMD flash is gone (`reg.exe` calls now run with `CREATE_NO_WINDOW`), and
clicking "Open AniStation" no longer opens a second window — the running
app completes sign-in in place (single-instance + deep-link plugins; the
server's Return page never auto-navigates, so that one click stays).
Profile picture now shows after Google login (GIFs animate) in the title
bar and You page. Player keeps a minimal title bar (logo + name +
min/max/close only), and VLC keys arrive: `+`/`-` speed in 0.25x steps
(0.25x–4x, default 1x), `[`/`]` fine steps, `S` stop, `T` time overlay,
`V` subtitle cycle. All native tooltip boxes removed. Verified on the VM
— see `BUILD.md` ("Status: v0.4.5") and `screenshots/v045-*.png`.

**v0.4.4 (2026-12-02):** title bar rebuilt from the REAL ytm-rs app — source
cloned (`grapedjuice/ytm-rs`) and the running v0.4.0 portable measured on
the VM (ytm-rs is native Rust egui, not Tauri; its title bar lives in
`src/ui/titlebar.rs`). 64px bar, hamburger, APK icon + "AniStation",
Back/Forward/refresh, search pill, Guest avatar, min/max/close with the
close hover and maximize-glyph flip taken from the real app. The plum
wash is GONE — the bar is now flat and theme-matched (dark `#0C0C0D`,
light `#FFFFFF`), exactly 64px everywhere (the old gradient faked a
taller right side), and the window-controls notch bend is fixed (no fill,
no curve). Includes v0.4.3's server Google sign-in flow and the Download
episode sheet — v0.4.3 was never pushed separately. Verified on the VM —
see `BUILD.md` ("Status: v0.4.4") and `screenshots/titlebar-ytmrs-*.png`,
`screenshots/titlebar-uniform-*.png`.

**Round-7 (2026-12-02, v0.4.3, local only — screenshots first):** Google
login re-investigated from the APK from scratch — v0.4.2's callback host
was WRONG: the manifest says `open.anistation.top/oauth/google/return`
(not `anistation.top`), plus a `com.anistation.android://oauth/google`
custom scheme. The real server flow is now implemented
(`POST /oauth/google/start` → server-built auth URL → Google →
`/oauth/google/callback` → `return#state.ticket` → `POST
/oauth/google/complete` → `GET /users/me`); every server step proven
live, Google answers 302 to the normal sign-in page (no more
`redirect_uri_mismatch`). A real Google sign-in on his PC is the last
unproven step; the wait screen has a paste box + deep-link auto-complete
as fallback. DIY answer: his own Desktop-type Google Cloud client ID
could give a Google-named local profile only — never AniStation cloud.
Title bar left cluster now aligns with the content column (274px
expanded / 102px collapsed, pixel-measured) and every sidebar rail icon
sits on one vertical line. The player download button now opens a real
Download episode sheet (Server/Audio/Subtitle/Quality/Location).
Verified on the VM — see `BUILD.md` ("Status: v0.4.4") and
`screenshots/v4-3-*.png`.

**Round-6 (2026-12-02, v0.4.2, local only — screenshots first):** login
root-caused — Windows `cmd /C start` ate every OAuth param after the
first `&` (Google's "response_type missing"), fixed with rundll32; then
proven that Google rejects the desktop redirect URI
(`redirect_uri_mismatch` — only AniStation's server can complete
Google sign-in, so the UI says so honestly and the local account is
the real path); the wait screen no longer hangs (Cancel/timeout now
aborts the flow, retry works). Verification also caught + fixed the
local sign-up button ("Create my account" never fired — the native
drag-region attribute on the auth screen swallowed its click; it
is removed, dragging there runs only through the pointerdown
handler). Window drag really fixed (the v0.4.0
drag region was only the 6px gaps — the search/right containers were
marked non-draggable) + a drag region on the full-screen auth screen.
Real AniList + MyAnimeList logos on Connected apps. Aspect ratio now
really changes the video — fullscreen only (A does nothing in the
windowed popup). Titlebar with the logo next to the hamburger, like
YouTube Music; collapsed icon rail / expanded sidebar with MY LISTS.
Home sections (Continue Watching, Trending, Popular, Top 10) are now
YouTube Shorts-style horizontal shelves of tall 2:3 portrait cards.
Verified on the VM — see `BUILD.md` ("Status: v0.4.2") and
`screenshots/v4-2-*.png`.

**Round-5 (2026-12-02, v0.4.1, pushed + tagged):** compact Android-style
settings panel (one row per option: Quality / Audio track / Subtitles /
Server / Aspect ratio / Download / Playback speed / Auto Skip / Auto
Next) with each picker opening a small inline box right at its row;
Audio track always present and working (Japanese = sub, English = dub,
switch reloads at the same position); server box with all 5 providers +
their Android descriptions; left-click on the video enters fullscreen
(never pauses — Space/K still pause; in fullscreen a click only toggles
the chrome). Verified on the VM — see `BUILD.md` ("Status: v0.4.1") and
`screenshots/v4-1-*.png`.

**Round-3/4 redesign (2026-12-02, v0.4.0, local only):** full premium +
unslop redesign — one consistent SVG icon set (24×24, 1.75 stroke, no
text-glyph symbols anywhere), Liquid Glass only on the functional layer
(titlebar, sheets, toasts, popovers), a genuinely premium light theme
(hairline borders + soft shadows, no flat grey washes), the whole home
page YouTube-like (chips row + grids of cards with channel-style avatar
+ title + meta: studio, score, views, time), redesigned details page,
real APK icon everywhere (no text "A" marks), neutral SVG guest avatar
(the user's photo is no longer bundled), full-screen auth (no titlebar
or sidebar), no text selection or copy affordances anywhere, and a
working frameless window drag (titlebar pointerdown → Tauri
startDragging). The player was rebuilt in the same round (bottom-bar
controls only, top-right glass settings, unavailable options hidden).
Verified on the VM — see `BUILD.md` ("Status: v0.4.0") and
`screenshots/v4-a*.png` (app shell) / `screenshots/v4-p*.png` (player).

## Features (v0.4.5)

- **Dedicated app shell, not a web page:** frameless window with a custom
  64px in-app titlebar rebuilt from the real ytm-rs app's measured spec
  (hamburger that collapses the sidebar, APK icon + "AniStation" on the
  left, Back, Forward, refresh, search pill, Guest avatar, min / max /
  close notch; dragging the titlebar moves the window; uniform 64px
  everywhere, flat theme-matched surface — dark `#0C0C0D`, light
  `#FFFFFF`, no plum wash), left
  sidebar (Home / Schedule / My List / Downloads / You, MY LISTS rows
  with live counts, Settings at the bottom), real APK icon everywhere,
  black `#000` background, `#1C1C1E` cards, white pills, green AIRING,
  red progress. Splash screen (black + real APK icon) while booting,
  the APK's dancing mascot on loading states. Offline chip when showing
  saved data. No console window on Windows; no emoji and no text-glyph
  symbols anywhere (one SVG icon set only); no text selection or copy
  affordances anywhere.
- **Home feed (whole page YouTube-like):** chips row (All + genres, active
  chip inverted) → Continue Watching (progress bar + "Episode N · Xm
  left") → Trending → Popular → Recent, all as grids of YouTube cards
  (16:9 thumb with duration badge + Airing pill, 36px circular cover
  avatar, 2-line title, meta: studio · score · views · time). A genre
  chip replaces the grids with a filtered grid. No hero carousel.
- **Schedule:** day chips for the week + timeline (time, poster, episode,
  AIRING/AIRED/UPCOMING). Data from AniList AiringSchedule; when AniList is
  unreachable it falls back to `nextAiringEpisode` from the details API
  and caches the week locally, so the page works offline.
- **Details:** popup player (opens over the app, not inline), cover
  150×212, title 24/800, meta, description expand, Watch (primary pill),
  Add to list (opens a status chooser: Watching / Plan to watch /
  Completed / On hold / Dropped / Rewatching), Download, like/dislike
  (SVG thumbs + counts), Audio/Server pills, Episodes (rows with
  progress + kebab menu: Download / Mark watched), Watch order, More
  like this, Characters, Relations. Download opens the Download All
  sheet (Server / Audio / Subtitle / Quality 1080p-720p-360p / Location /
  episode range, vertically centered) with an animated confirmation
  after starting — free on desktop, no ads. Premium in both dark and
  light themes.
- **Player (AniFam layout, AniStation style, full-window):** the player
  fills the whole window, opaque black — no app visible behind it. Top
  bar (back, APK logo, title + episode, mini-player, CC, settings),
  controls only in the bottom bar (no center overlay), red
  seek bar with buffer + skip markers, time, volume, PiP, aspect-ratio
  button, fullscreen. Click toggles controls, controls auto-hide after
  ~3 s, double-click fullscreen (left/right half seeks ±10 s), keyboard
  (Space/K play-pause, ←/→ seek 10 s, ↑/↓ volume, **M** mute, **B**
  sub/dub, **A** cycle aspect ratio 16:10 → 16:9 → 4:3 → 21:9 → 1:1 →
  5:4, **F** true fullscreen, **C** subtitles, **N/P** next/prev episode,
  Esc back), hold to fast-forward 2×, mouse wheel volume. Settings
  top-right glass panel (Quality, Audio, Server, Download, Playback
  speed, Auto Skip, Auto Next, Subtitles — options that are unavailable
  are hidden, not shown as "Not available"), plus a "Stream started in
  Xs · server Y" diagnostics row and the shortcuts list. Mini-player
  keeps playing in a corner while browsing. Prefs persist globally and
  per anime (server, audio, subtitle, volume, speed, aspect). Error
  card + Retry on dead streams. Details-page prefetch (servers+sources,
  200 s cache) + HLS fragment prefetch keep the start fast. Subtitle
  failures never show a raw URL — silent fallback or a short clean
  message.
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
  Log out clears it). Guest accounts show a neutral designed SVG avatar
  — never a photo. Auth screen on first launch is full-screen (no
  titlebar, no sidebar, no search): Sign in with Google (system browser
  + PKCE — see honest limits), Create account (real local account),
  Continue as guest. Import/Export list (AniList
  username import with status filter + clean import; JSON export),
  Backup & Restore (real `.anistationbackup` files, auto-backup settings,
  restore from local file; cloud restore honestly disabled),
  Connected apps (AniList/MAL — Connect opens the username-import flow,
  sync is local-only, nothing faked as connected), About (version 0.4.5,
  privacy/terms, Support → Donate page, Bug report page), Experimental
  settings, Appearance (System / Dark / Light — real premium light
  theme), Check for Updates (update sheet), Player settings,
  Notification settings (new episode / announcements / app updates /
  test), Subtitle settings (font, weight, size, position, outline,
  background, colours — actually styles the player's subtitles, live
  preview), Download settings (real location + real disk numbers),
  Content settings (Adult/Ecchi toggle), Haptics toggle (phone-only),
  Clear data.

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
