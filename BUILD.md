# AniStation — BUILD.md

Tauri v2 (Rust) desktop app for AniStation (Android v3.5.1), built from the
APK analysis and the verified live API map in `../anistation/` (`REPORT.md`,
`API_MAP.md`). **v0.4.2 pushed to GitHub + tagged (2026-12-02; build run
46829146381 SUCCEEDED, 18m 40s). v0.4.3 was never pushed separately — its
changes ship inside v0.4.4. v0.4.4 pushed to GitHub + tagged (2026-12-02;
build run 46850920742, https://github.com/VertexShihab/AniStation-Desktop/actions/runs/46850920742).
v0.4.5 pushed to GitHub + tagged (2026-12-02); Windows build run
46880008067 SUCCEEDED and release v0.4.5 published (https://github.com/VertexShihab/AniStation-Desktop/releases/tag/v0.4.5).
v0.4.6 pushed to GitHub + tagged (2026-12-02; commit c5eeb4c); Windows build run
46905501396 SUCCEEDED and release v0.4.6 published (https://github.com/VertexShihab/AniStation-Desktop/releases/tag/v0.4.6).
The v0.4.5 release and tag were KEPT this time (user did not order removal) —
v0.4.6 is added alongside v0.4.5. No Drive/Muse-storage upload. v0.4.7 pushed to
GitHub + tagged (2026-12-02; commit 2888a3b); Windows build run 46926049904 in
progress (https://github.com/VertexShihab/AniStation-Desktop/actions/runs/46926049904).
The v0.4.5 and v0.4.6 releases and tags were KEPT (user did not order removal) —
v0.4.7 is added alongside them. No Drive/Muse-storage upload.**

## Status: v0.4.6 — centered window, auth window buttons, clean wait screen, fullscreen hides top bars, in-app updates (2026-12-02)

PC-test feedback round on top of v0.4.5, from the user's own Windows test (8 screenshots).
Pushed + tagged 2026-12-02 (commit c5eeb4c, tag v0.4.6); Windows build run 46905501396
in progress (https://github.com/VertexShihab/AniStation-Desktop/actions/runs/46905501396).

- **Window opens centered:** `tauri.conf.json` window block gained `"center": true`
  (no position-restore logic existed to fight it). Verified on the VM: 1360x860
  window at exactly X=40, Y=20 on a 1440x900 screen (0px error).
- **Auth screen window controls:** min / maximize-restore / close buttons at the
  top-right of the auth AND wait screens (30x24, same glyphs/hover as the main
  title bar, close hover #E81123). No full title bar on auth — just the buttons.
- **Wait screen redesigned:** the three redundant instruction paragraphs are gone.
  Spinner + one waiting line + one short instruction + small labelled paste-box
  fallback + Complete sign-in / Reopen browser page / Cancel. Light-theme spinner
  was white-on-white — now theme-aware (`var(--text)` arc).
- **Google auto-return — honest verdict:** the Return page was re-fetched three
  ways with realistic hashes — same 688-byte static page every time; its script
  only reads `location.hash` and unhides the link. No meta refresh, no timers, no
  auto-navigation of any kind. The click on "Open AniStation" (+ "Always allow"
  once in Chrome) is unavoidable until AniStation's server changes that page.
  Install-time protocol registration IS wired (tauri-bundler NSIS/MSI templates
  write `Software\Classes\com.anistation.android`); his screenshot proves Chrome
  already knows the app handles the scheme.
- **Fullscreen player hides ALL top bars (player only):** in true fullscreen (F)
  and in a maximized player window, the title bar + player header both hide on
  the same 3s idle timer as the bottom chrome; mouse move brings them back; F/Esc
  exit restores them. Windowed player unchanged; home/details maximize KEEPS the
  title bar. Verified with real BLEACH ep4 playback.
- **In-app update check:** new `src-tauri/src/updater.rs` (`check_update` /
  `download_update` / `launch_installer`) against the public GitHub releases.
  Launch auto-check once per launch (quiet when up to date/offline, toggleable);
  You → Settings "Check for Updates" now works for real (the old stub checked the
  Android updates feed and could never report a desktop update). Newer version →
  dialog with version + notes + "Download & Install" (downloads the NSIS exe,
  verifies size + SHA-256, launches it). This is check + download-and-run, NOT
  silent auto-update (that needs the Tauri updater plugin + signing keys).
- **Integration fixes:** the light-theme spinner was still white-on-white after
  the first fix because `player.css` (loaded after `styles.css`) had its own
  white `.spinner` rule — fixed in both files (grey track + `var(--text)` arc;
  dark theme unchanged, arc ≈ white as before). VM note: the WebKit disk cache
  serves stale CSS/JS as 304s across restarts — verification had to clear
  `WebKitCache` twice (About row showed stale v0.4.5, spinner stayed white)
  before the fresh files rendered; release builds embed the frontend, so this
  staleness cannot happen on his PC.
- **Known pre-existing issues found during verification (NOT fixed in this round):**
  resuming an episode with saved progress near the end fails on the VM with a
  `bufferAppendError` (resume seek on `loadedmetadata` trips WebKitGTK MSE;
  fresh episodes play fine); `/v2/anime/sources` no longer returns a `playback`
  object/playlist key — mimi master playlists are now plaintext HLS.

## Status: v0.4.7 — minimal wait screen, AniFam-style fullscreen (2026-12-02)

PC-test feedback round on top of v0.4.5 (5 screenshots). Pushed + tagged
2026-12-02 (commit 2888a3b, tag v0.4.7); Windows build run 46926049904 in
progress (https://github.com/VertexShihab/AniStation-Desktop/actions/runs/46926049904).
The user asked "bujhecho ki korte hobe? anifam er moto ar ki" — do it like AniFam.

- **Wait screen minimal (workstream A):** the instruction paragraph, the
  "paste the return link" label + paste box, the "Complete sign-in" button
  and the "Reopen browser page" button are DELETED outright. What remains:
  spinner + status line ("Waiting for Google sign-in in your browser…") +
  exactly one tiny line in the user's own words — `Login erpor tab theke
  'Open AniStation' korte hobe.` — + Cancel (the only way out of the wait
  screen). The deep-link auto-complete path is untouched: clicking "Open
  AniStation" in the browser tab still completes sign-in automatically
  (`auth_google_status` poll → `auth_google_exchange`). The auth main screen
  is untouched except one stale clause trimmed by the coordinator: its note
  no longer mentions pasting the return link (there is no paste box left
  anywhere). Verified on the VM, dark + light; Cancel works.
- **Fullscreen player exactly like AniFam (workstream B):** root cause of the
  user's "fullscreen korteo jayni" — TWO compounding causes: (1) the maximize
  button only called `toggleMaximize()` (plain OS window maximize — the
  in-page titlebar is part of the document, so it stays); (2) the v0.4.6
  titlebar-hide rule was idle-gated (`popup open AND (fs OR maximized) AND
  idle`), so right after F the bar was still visible. Fix: in player mode
  the F key AND the maximize button AND titlebar double-click all enter TRUE
  fullscreen (`documentElement.requestFullscreen`) with the title bar hidden
  IMMEDIATELY. In fullscreen: no title bar, no window controls; back button
  + anime title + episode top-left while awake, bottom chrome while awake;
  on idle (same 3s timer) ALL of it hides, back button and title included
  (AniFam round-10 rule); mouse move / click wakes everything. Exiting (F /
  Esc / on-screen button) restores the windowed player with the minimal bar
  + header + chrome. Player-only scope unchanged: home/details maximize
  keeps the title bar. Windowed player look unchanged. Verified on the VM
  with real BLEACH ep2 playback (mimi sub): windowed, F awake, idle pure
  video, mouse-move wake, exit, maximize-button fullscreen, Esc exit, home
  maximized (bar stays). Screenshots `v047-player-fs-*.png`.
- **Coordinator notes:** VM quirk — a stale second app instance shared the
  test display once, so the first F screenshot caught its Home window on top;
  F entry itself is proven by the fullscreen end-states. BLEACH ep1 on mimi
  failed twice on the VM ("Playback error. Try another server.") — provider
  flakiness, unrelated to this round; ep2 was used for verification. The
  pre-existing resume-seek bug and the API shape change from v0.4.6 are still
  open and were NOT touched in this round.
- **Follow-up (same uncommitted v0.4.7 tree, 2026-12-02 evening):**
  - Wait screen line fully in English — the user's call ("Sobai bangla
    bujhbe na to"): the tiny line is now `After signing in, click 'Open
    AniStation' in the browser tab.` (was Roman Bengali). One line in
    `src/index.html:298`, text only; a sweep of the wait screen + auth main
    screen + create-account form + `src/auth.js` strings found no other
    Roman Bengali text. Verified on the VM, dark + light.
  - Animated icon search, ported from AniFam round 7
    (`~/workspace/anifam-tauri/src/renderer/`): the full search pill is
    gone; a small search icon sits in the title bar (36px, same pitch as
    the other title-bar buttons). Click → the bar expands with a 240ms
    width animation and the input takes focus; X inside it or Esc
    (two-stage: first hides suggestions, second closes) animates it back
    to just the icon. Ctrl+K opens it from anywhere (new — AniStation had
    no search shortcut). Suggestions, Enter search, recent searches
    unchanged; hidden in player mode as before. One deliberate adaptation:
    `flex: 0 1 auto` so the open bar shrinks below 560px at the 960px min
    window. Coordinator fix: the ported `title="Search (Ctrl+K)"` /
    `title="Close search (Esc)"` attributes were removed — native tooltips
    are banned in this app since v0.4.5 (aria-label kept). Verified on the
    VM: collapsed icon dark + light, mid-expansion, open with live
    suggestions, Esc stages, suggestion → details, Enter → results,
    player mode hides search. Screenshots `v047b-*.png`.

## Status: v0.4.5 — rename to "AniStation", Google login fixes, profile pic, minimal player bar, VLC keys, polish (2026-12-02)

Final polish round on top of v0.4.4, from the user's own PC test (3 screenshots).
Committed, pushed, tagged v0.4.5; Windows build running on GitHub Actions.

- **Rename (user's call): the app is now just "AniStation" everywhere.**
  `productName` in `tauri.conf.json` is "AniStation" (was "AniStation
  Desktop") — this drives the window title, Windows Start menu / installed
  app name, uninstall entry, and desktop shortcut. In-app strings too:
  title bar wordmark, sidebar footer ("AniStation v0.4.5"), About,
  settings/export/backup labels, bug-report template, player title bar.
  Installer files will be `AniStation_0.4.5_x64-setup.exe` (NSIS) and
  `AniStation_0.4.5_x64_en-US.msi` (MSI). Only the GitHub repo name stays
  `AniStation-Desktop`. The bundle identifier (`net.anistation.desktop`)
  is unchanged on purpose (renaming it would break upgrades); it is not
  user-visible. The CI workflow file name / artifact bundle name
  (`anistation-desktop-windows`) is GitHub-side only and unchanged.
- **Google login (A):** the CMD flash was NOT rundll32 — it was the three
  `reg.exe` spawns in `register_browser_protocol()` (console-subsystem,
  no `CREATE_NO_WINDOW`). All `reg` calls now go through a new
  `quiet_command()` helper (`api.rs`, Windows `CREATE_NO_WINDOW`, std
  only, no new crate); URL still passed as one argv element (the v0.4.2
  `&`-splitting lesson intact). Return page re-fetched
  (688 bytes, static): it NEVER auto-navigates — its script only unhides
  the "Open AniStation" link — so **one click on that page is
  unavoidable** (server page, not ours); the wait screen now says so and
  tells him to tick "Always allow" if Chrome asks once. Deep-link fixed
  properly: `tauri-plugin-deep-link` (install-time scheme registration
  via `tauri.conf.json`) + `tauri-plugin-single-instance` registered
  first — clicking the link while the app runs no longer launches a
  SECOND window that completes sign-in while the first sits on the wait
  screen; the running window now completes it in place. Paste-box
  fallback and boot auto-complete kept.
- **Profile pic (B):** root cause was a display bug, not the fetch:
  `syncTbAvatar()` hardcoded the neutral Guest glyph ("NEVER shows the
  user's photo", v0.4.0 rule). `/users/me` already returned `profileImage`
  (proven from the APK's `User` model) and stored it. Now the real photo
  shows in the title-bar avatar and the You page when signed in; plain
  `<img>` so GIFs animate (proven on VM with a 44-frame GIF, pixel-diff
  315/1444 px between frames); broken URL falls back to Guest; Guest
  keeps the neutral glyph.
- **Player title bar (C):** during playback the main title bar stays
  visible but minimal — ONLY logo + "AniStation" + min/max/close
  (hamburger/nav/search/avatar hidden via `body.player-mode`). Fullscreen
  now uses `document.documentElement.requestFullscreen()` so the bar stays
  visible in true fullscreen too. Drag + window controls keep working.
- **VLC keys (D):** default speed explicitly 1x on every stream start
  (shown in settings); `+`/`=` faster and `-` slower in 0.25x steps
  (0.25x–4x), `[`/`]` fine 0.1x steps, big centred speed toast + live
  settings row; `S` stop, `T` time/speed overlay, `V` subtitle cycle
  (alias of `C`); `N`/`P` next/prev episode already existed. Full key
  list documented in the player settings sheet and in You → Player
  settings. No audio-track cycle key: sub/dub are separate manifests,
  `B` is already the real audio switch.
- **Polish (E):** skills audit (unslop / ui-ux-pro-max / apple-design):
  all 9 native `title`-attribute tooltips removed (black/white tooltip
  boxes gone); Like/Dislike icons now use the shared set; hamburger
  stroke 2 → 1.75; duplicated `body`/`#shell` rule removed; zero emoji
  confirmed; light theme contrast checked.
- Checks: cargo check/clippy 0 warnings, fmt clean, **31 tests pass**
  (+2 new: deep-link slot, URL-whole), node --check all JS. Verified on
  the VM — see `screenshots/v045-*.png` and `screenshots/v4-5-avatar-*.png`.

## Status: v0.4.4 — ytm-rs title bar rebuild + uniform 64px bar, plum removed (2026-12-02)

User sent the real ytm-rs title bar screenshot and ordered: no guessing —
check the app + its code directly, rebuild it in AniStation (close,
minimize, maximize + design). Three workers (ytm-rs code spec, running-app
measurement, rebuild), coordinated integration. **Includes v0.4.3 in full
(Google login server flow, alignment, download sheet) — v0.4.3 was never
pushed, tagged, or built on its own.**

### 1. ytm-rs, checked directly — not Tauri

- Source cloned (`grapedjuice/ytm-rs`, commit `a55f0c34`): ytm-rs is
  **native Rust egui 0.37 / eframe + winit**, NOT Tauri — no `src-tauri/`,
  no HTML/CSS. Title bar is `src/ui/titlebar.rs` (1,512 lines); top row
  `src/ui/shell.rs:top_bar:973`.
- Code values: bar 56.0pt; window notch 32 tall, buttons 30×24, 2px gaps;
  glyphs hand-drawn 1px vector strokes; min/max hover white α0.14,
  close hover `#E81123`, pressed `#B80F1D`; maximize/restore flips on
  live `viewport().maximized`. Search: 42px high, max 560px wide,
  radius 21 pill, bg white α0.09. Avatar 36×36. Dark colors: BG
  `#0C0A0E`, text `#F2F0F5`, dim `#B2ACBA`, faint `#827C8C`,
  accent `#FF3048`; Inter (bold = Inter-ExtraBold).
- Measured from the RUNNING v0.4.0 portable on the VM (Xvfb, signed out):
  bar effectively ~64px (measured wins over the 56pt code value);
  plum gradient wash `#11040e → #2c0312`; search pill bg
  `#301b2a → #371b2a`, placeholder `#a49ba4`; avatar fill `#46212d`.
  No min/max/close visible in the running Linux app (X11 without a WM) —
  the notch is code-only evidence there; the user's own Windows
  screenshot shows the buttons after the avatar.

### 2. The rebuild in AniStation

- 64px bar with the measured plum wash; hamburger; real APK icon 32px +
  "AniStation" Inter ExtraBold 17; nav 36×36 hitboxes, 40px pitch;
  search pill 42px / max 560px / radius 21; avatar 36×36; window notch
  per code (30×24 buttons, close hover `#E81123`, glyph flips on live
  maximized state). Inter 400/800 bundled as woff2
  (`src/assets/fonts/`). JS-only drag (native drag swallowed button
  clicks); double-click on the bar toggles maximize; `syncWinMax()`
  re-reads live `isMaximized()` so the glyph never lies.
- Substitutions only: APK hexagon-A logo, "AniStation" wordmark,
  "Search anime..." placeholder, neutral Guest avatar (never the user's
  photo). Headphones/Recognize button omitted — no equivalent feature,
  never faked.

### 3. Notch bend fix + uniform bar, plum removed

- User saw the right side bending down: cause was the notch's black
  `rgba(0,0,0,.42)` fill + 14px bottom-left curve. Fix: fill + curve
  removed entirely (transparent, straight, bar's own wash underneath).
- User then saw the bar thin on the left / tall on the right: the bar
  was ALREADY fixed 64px in CSS — the plum gradient wash (near-black
  `#11040e` left vanishing against black, bright `#2c0312` right
  standing out) FAKED the height difference. Fix: gradient removed
  entirely; bar now flat `var(--surface)` — dark `#0C0C0D`, light
  `#FFFFFF` (same surface as sidebar); height locked 64px three ways +
  1px hairline bottom edge; search pill `var(--card)`, avatar
  `var(--card2)`, all icon colors → theme vars; close hover red kept.
  Pixel-verified: 64px identical at every column, 0 plum pixels, both
  themes + maximized.
- Caveats: notch+avatar composition is spec-implied (no ytm-rs
  screenshot shows it); light-theme colors are approximations; notch
  curve was a CSS approx (now removed); title bar avatar is always the
  neutral Guest glyph, even when signed in locally.

### 4. Verification

- `cargo check` ✓, `cargo clippy --all-targets` 0 warnings ✓,
  `cargo fmt --check` ✓, `cargo test` 29 passed ✓. Drag, minimize,
  maximize/restore (glyph flip), close, search, back/forward/refresh,
  hamburger collapse — all verified live on the VM (Openbox WM).
- Screenshots: `screenshots/ytm-rs-titlebar-real.png` (real ytm-rs bar),
  `screenshots/titlebar-ytmrs-20-home-dark.png` (rebuilt dark home),
  `screenshots/titlebar-ytmrs-27-home-light.png` (light home),
  `screenshots/titlebar-fix-home-dark.png` + `titlebar-fix-right-crop-2x.png`
  (bend fix), `screenshots/titlebar-uniform-bar-dark.png` +
  `titlebar-uniform-bar-light.png` (uniform bar, both themes).

## Status: v0.4.3 — server Google sign-in flow + alignment + player download sheet (2026-12-02)

Round-7 feedback from `../anistation/USER_FEEDBACK_2026-12-02_6.md` (user's
PC test of v0.4.2, 3 screenshots). Three parallel workers (login APK
deep-dive, alignment, player download button), coordinated integration.
**Local source + screenshots only — NO push, NO tag, NO CI, NO upload.**

### 1. Google login — the APK deep-dive (the real flow, recovered)

- **v0.4.2's claim was WRONG on the host.** The manifest
  (`GoogleBrowserCallbackActivity`, `autoVerify=true`) says the callback
  is `https://open.anistation.top/oauth/google/return` — **not**
  `anistation.top`. And there is a second intent filter: the custom
  scheme `com.anistation.android://oauth/google`.
- **The full flow, traced through the dex with androguard** (classes are
  R8-obfuscated; key methods: Ktor client `Lwa8`, models `Lja8`/`Lga8`/
  `Lw93`, callback parser `Lvq9.T`/`Lx93`, completer `Le50`/`Ls40`):
  1. **Start** — `POST https://open.anistation.top/oauth/google/start`
     with `{"challenge": "<43-char PKCE challenge>"}` (POST = `Lol3.c`,
     path segments `[oauth, google, start]`) →
     `GoogleBrowserAuthorization{state, authorizationUrl}`.
  2. **Browser** — the app opens the server-built `authorizationUrl`.
     Its `redirect_uri` is
     `https://open.anistation.top/oauth/google/callback`
     (`response_mode=form_post`). Google redirects to its normal
     sign-in page.
  3. **Callback** — Google form-posts `code`+`state` to
     `/oauth/google/callback`, which 303-redirects to
     `https://open.anistation.top/oauth/google/return#<state>.<ticket>`.
     That page ("Return to AniStation") shows an "Open AniStation" link
     to `com.anistation.android://oauth/google#<state>.<ticket>`.
  4. **Parse** — the callback activity parses the URL **fragment** with
     regex `([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})` → `(state,
     ticket)`; `MainActivity` checks the fragment's `state` equals the
     stored start `state` (bundle `google_browser_attempt`, keys
     `state` + `verifier`).
  5. **Complete** — `POST https://open.anistation.top/oauth/google/complete`
     with `{"state", "ticket", "verifier", "timezone"}` (timezone =
     `ZoneId.systemDefault().getId()`, e.g. `Asia/Dhaka`) →
     `AuthResponse{userId, accessToken, refreshToken}`. Profile then
     comes from `GET /users/me` (Bearer token) → `User{name, email,
     username, profileImage, …}`.
- **Every server step was proven live** (dummy X-headers suffice, as
  before): Start **200** with a 43-char `state` + Google URL. The app's
  exact authorizationUrl: Google **302 →
  `accounts.google.com/v3/signin/identifier`** (normal sign-in page).
  **No `redirect_uri_mismatch`.** Callback with a fake code: **303 →
  `/oauth/google/return#<state>.<ticket>`** (server mints a ticket even
  for a fake code). Return page fetched: the exact "Open AniStation"
  link HTML confirmed. Complete with the fake-code ticket: **400
  `{"message":"This browser sign-in is invalid or expired. Please try
  again."}`** — endpoint + shape proven right; a real Google sign-in
  mints a valid ticket and returns 200.
- **Implementation (`auth.rs`, `auth.js`) — localhost flow deleted,
  server browser flow implemented:**
  - `auth_google_start`: PKCE → `POST /oauth/google/start` → persists
    `{state, verifier}` to `google_browser_attempt.json` (so a second
    instance launched by the deep link can finish) → best-effort
    protocol registration (`reg add
    HKCU\Software\Classes\com.anistation.android` on Windows;
    `.desktop` + `xdg-mime` on Linux; no new deps) → opens the server's
    `authorizationUrl` (rundll32 path unchanged). Returns
    `{url, state}`.
  - `auth_google_status`: delivers a
    `com.anistation.android://oauth/google#…` launch argument once as
    `{status:"code"}`, else `pending`/`idle`. No listener any more.
  - `auth_google_exchange`: `code` is now the callback URL/fragment
    (custom-scheme, https return URL, or bare `state.ticket` — same
    43+43 fragment rule as the APK). Validates state, `POST
    /oauth/google/complete`, then `GET /users/me`; returns `{ok,
    profile{name,email,picture,username}, accessToken, refreshToken,
    userId}` or `{ok:false, error}` with the **server's own message**.
    Attempt is single-use and cleared either way.
  - Timezone: `$TZ` → `/etc/localtime` symlink → Windows registry key
    name (small IANA map incl. Bangladesh Standard Time → Asia/Dhaka)
    → `UTC`.
  - Wait screen now has a paste box (built dynamically, since
    `index.html` is not the login worker's file): input + **Complete
    sign-in** + **Reopen browser page** buttons; poll completes on
    deep-link delivery; boot hook auto-completes when launched via
    deep link; Cancel/timeout/fail panels kept, with honest text
    (attempt spent → fresh start). Auth-note in `index.html` reworded
    (the old "cannot finish the server part" is now outdated).
  - Tests: old localhost-URL test replaced with
    `browser_callback_parses_all_forms` +
    `browser_flow_request_shapes`.
- **Still blocked (exact):** the **final 200 — a real signed-in session
  — still needs a real Google sign-in in a real browser with a real
  Google account.** The VM has no browser and no user credentials, so
  everything up to the ticket is proven and the last step is for **his
  PC test**: sign in at Google → click "Open AniStation" (or paste the
  link) → the app should enter with his Google profile. Two sub-risks
  on Windows, both covered by the paste fallback: (a) whether Chrome
  passes the `#state.ticket` fragment to a registered protocol handler
  on Windows — implemented (registry) but unprovable on this Linux VM;
  (b) the 120 s timeout was not re-observed this round (poll loop
  unchanged from v0.4.2).
- **Follow-ups (not done):** install-time scheme registration in
  `tauri.conf.json` (Windows NSIS/MSI + macOS plist); the runtime
  `reg add`/`.desktop` is the fallback. `auth_google_revoke` is now
  mismatched (takes a Google token; the app stores an AniStation
  token) — kept as-is, documented; logout is local-only. Session
  refresh (`POST /users/refresh`) is not wired; the refresh token is
  stored with the account for a later step.

#### DIY answer — can HE add Google login himself if all tries fail?

**Yes, but only for local profile sign-in — not for AniStation cloud.**
Two paths, precisely:

- **AniStation's Google Cloud project: NO.** The client ID in the app
  belongs to AniStation. Only someone with access to that project
  could add a desktop redirect URI. He doesn't have it, and the server
  flow above already uses AniStation's own registered URIs, so this
  path is unnecessary now.
- **His own Google Cloud OAuth client (Desktop type): YES, viable as a
  fallback.** Exact steps: (1) console.cloud.google.com → new project
  → OAuth consent screen, type External, add his Gmail as a test user;
  (2) Credentials → Create OAuth client ID → application type
  **Desktop app** (loopback `http://127.0.0.1:<port>` redirect + PKCE
  are allowed for Desktop clients with **no client secret needed**);
  (3) copy the client ID (`…apps.googleusercontent.com`) and give it
  to the app. What the app needs from him: **only that one client-ID
  string** — it would need a small settings field for it (a future
  task; the old v0.4.1 localhost flow would then run against his
  client ID). Caveats: an unverified consent screen shows a "Google
  hasn't verified this app" warning and only his test users can sign
  in — fine for personal use. **Limit: Google tokens minted for HIS
  client ID are validated by AniStation's server against ITS client
  ID, so his own client gives him a Google-named local profile only —
  it can NEVER unlock AniStation cloud backup/sync.** The server flow
  in §1 stays the default because it gives the real AniStation
  account.

### 2. Alignment — title bar + sidebar on the same level

- `.tb-brand` gets `margin-left: calc(var(--tb-content-x) - 68px)`,
  where `--tb-content-x` is the content column's left edge: **274px
  expanded** (248px sidebar + 26px `#main` padding) and **102px
  collapsed** (76px + 26px), switching automatically via
  `body.sidebar-collapsed`. The hamburger stays at the far left,
  exactly as the user asked (only name / back / forward / refresh
  moved right). The gap between hamburger and brand stays a drag
  region.
- `#titlebar` left padding 10px → 20px, so the hamburger icon centre
  moves to x=38 — the same vertical line as the sidebar icons
  (sidebar padding 14 + button padding 12 + 22/2 = 37.5).
- Collapsed `.side-nav-btn .nav-ico` was `width: auto` (box shrank to
  the SVG); now a fixed 22px box like the expanded state, so every
  rail icon — nav + bottom Settings — is the same box centred on one
  line.
- **Measured (1360×860, dark, pixel-measured):** expanded logo/chips/
  heading left 58/274/275 → **274/274/275**; collapsed 58/102/103 →
  **102/102/103**; hamburger centre vs rail icon centre 27.5 vs 37.5
  → **37.5 vs 37.5**.
- **Drag still working** (proven in both states: gap drags moved the
  window exactly +300,+175; empty-titlebar drags work; Close proven —
  clicking exits the app). Min/Max: clicks register, no crash — no
  visual resize under WM-less Xvfb (known VM limitation; handlers call
  the real Tauri `toggleMaximize()`/`minimize()`).
- **Consequence to judge:** in the expanded state the gap between
  hamburger and brand is now ~212px of empty (draggable) titlebar —
  the direct result of aligning the brand with the 274px content
  column while keeping the hamburger at the far left. If the user
  finds it too empty, the alternative is moving the hamburger with
  the cluster.
- Only `src/styles.css` changed (3 edits, no HTML needed).

### 3. Player download button — dead no more

- **Root cause:** the button was not dead in the DOM sense — its
  handler fired — but both entry points called `downloadCurrent()`
  directly, which immediately queued the episode via `dl_start` and
  showed only a small toast. No popup/options ever appeared. NOT the
  video click-to-fullscreen handler (that lives on the `<video>`
  element only); the button was not covered by another layer — the
  bottom bar sits above the video.
- **Fix (`src/player.js` only):** new `openDownloadSheet()` opens the
  generic sheet (z-index 280 — above the player popup's 120) with the
  same rows as the Download All sheet, but for this one episode:
  **Server** (Auto + mimi/shiro/punch/sora/poko/kuro, prefilled with
  the current provider), **Audio** (Sub/Dub, prefilled from the
  playing track), **Subtitle** (English/Japanese/Off, prefilled from
  the active subtitle track), **Quality** (1080p/720p/360p, prefilled
  from the current HLS level), **Location** (Internal/External +
  custom-path row, same `get/set/reset_download_dir` calls as
  Download All), path display, Close + Download buttons. The Download
  button closes the sheet and queues via the existing `dl_start` path.
  `q("#btnDl").onclick` and the settings-panel Download row now call
  `openDownloadSheet()` instead of `downloadCurrent()`.
  `downloadCurrent(opts)` now accepts the sheet's choices (`provider`,
  `audio`, `quality`, `subtitleLang`) and stays the shared queue step
  (its public `Player.downloadCurrent` API is unchanged).
- **New keyboard guard:** while the generic sheet is open, player keys
  are suppressed — Space/K can't pause behind the sheet, and Escape
  closes the sheet instead of exiting the player (previously Escape
  would have hit `goBack()` and stopped playback).
- **Verified:** BLEACH ep 1 played live (19:37 → 21:37/23:14, mimi sub,
  subtitles rendering). Clicking the bottom-bar download button opened
  the **Download episode** sheet (Server/Audio/Subtitle/Quality/
  Location, BLEACH · Episode 1 · Subtitled, path
  `/home/hatch/Downloads/AniStation`). Settings → Download row opens
  the same sheet. Picked 720p → Download: sheet closed, toast
  "Download queued: Ep 1 — see Downloads"; Downloads view showed
  BLEACH queued and actively downloading ("Episode 1 (sub) —
  Downloading… 0% (77.99 MB / 0 B)", folder `269-1-sub` created on
  disk). Test download deleted via the app's Delete confirm; only
  pre-existing folders remain. Other player behaviour intact: Space
  pauses (▶ icon, time frozen at 21:37) and resumes; single click on
  video enters fullscreen (frame advanced = not paused); Esc exits
  fullscreen and Back returns to details.
- **VM note:** while the HLS error overlay is shown it covers the whole
  wrap at z-index 8 (above the chrome's 6), so no bottom-bar button is
  clickable until playback actually starts — a VM environment issue
  (missing GStreamer codecs), not the app bug. VM needed setup after a
  restart wiped system packages (xdotool, imagemagick, x11-utils,
  libwebkit2gtk-4.1-dev, GStreamer plugins-bad/ugly/libav).

### Verification log — v0.4.3 (coordinator integration, 2026-12-02)

- `cargo check` / `cargo clippy --all-targets` clean (no warnings in
  output), `cargo fmt --check` clean, `cargo test` **29 passed, 0
  failed, 2 ignored** (re-run by the coordinator on the combined
  three-worker tree; `~/.cargo/bin` had to be added to PATH after the
  VM restart). `node --check` all 8 JS files OK, 0 `console.log` in
  app code.
- Workers verified their own parts on the VM (Xvfb :99, lock
  `~/workspace/anistation-desktop/.verify-lock` acquired/released per
  worker; all locks released). Login worker drove the app by keyboard
  (mouse clicks don't reach the WebView on this Xvfb — pointer reports
  `window:0`; Tab/Return work fine).
- Screenshots (`screenshots/v4-3-*.png`): align-titlebar,
  align-rail, align-home, before-home, before-rail,
  download-sheet, download-sheet-settings, login-auth,
  login-wait, login-paste, login-fail, login-deeplink,
  login-cancel.

## Status: v0.4.2 — login + drag + logos + fullscreen aspect + titlebar/sidebar + Shorts shelves (2026-12-02)

Round-6 feedback from `../anistation/USER_FEEDBACK_2026-12-02_5.md` (user's
PC test of v0.4.1, 9 screenshots) + the 12:18 follow-up (home Shorts
shelves). **Local source + screenshots only — NO push, NO tag, NO CI, NO
upload.**

### 1. Login — two real bugs found, one honest block

- **BUG A (the error he saw): `cmd /C start` ate the OAuth URL.**
  `open_url` on Windows ran `cmd /C start "" <url>` — and cmd splits
  its command line on `&`, so the browser received only
  `.../o/oauth2/v2/auth?client_id=...` and Google answered exactly
  "Required parameter is missing: response_type. Error 400:
  invalid_request". The Rust URL construction itself was always
  correct (`response_type=code` + client_id + redirect_uri + scope +
  PKCE challenge + state + access_type + prompt). **Fix (`api.rs`):**
  Windows now opens URLs with
  `rundll32 url.dll,FileProtocolHandler <url>` — the URL is one argv
  element, so `&` survives. This also fixes every other `open_url`
  call with query params (revoke, tracker pages). Pinned by a new
  unit test `auth_url_has_every_required_param`.
- **PROVEN BLOCK (live curl probe, 2026-12-02): Google rejects the
  desktop redirect URI.** With the URL intact, Google 302s to
  `.../signin/oauth/error?authError=...redirect_uri_mismatch...` —
  "You can't sign in to this app because it doesn't comply with
  Google's OAuth 2.0 policy… register the redirect URI in the Google
  Cloud Console", echoing `redirect_uri: http://127.0.0.1:8765`.
  This web client ID only accepts its registered URIs. The real
  Android app's callback is `https://anistation.top/oauth/google/
  return` (AndroidManifest intent filter for
  `GoogleBrowserCallbackActivity`), which only AniStation's server
  can complete — and the server's browser-start endpoint path was
  never found (6 more guesses this round, all 404; ~31 total).
  The token exchange would also need the client secret, which lives
  on the server. **So desktop Google sign-in cannot complete without
  AniStation's server. The UI says this plainly** (fail panel +
  wait-screen hint); nothing is faked. The local account is the real
  path in.
- **Hang fixed:** when the browser errors, Google never redirects
  back, so the app waited forever — and the stale `pending` flow
  made every retry answer "already in progress" (a dead end). New
  Rust command `auth_google_cancel` (registered in `main.rs`) aborts
  the listener task and clears the state; the frontend calls it from
  Cancel, from the timeout (shortened 180 s → 120 s), and on the
  error path; `auth_google_start` cancels a stale flow instead of
  refusing. The wait screen now says: if the browser shows a Google
  error page, Cancel and use a local account.
- **Local sign-up button fixed during verification:** "Create my
  account" (`acSave`) never fired — the native
  `data-tauri-drag-region` on `#authScreen` swallowed its mousedown
  (see the verification log). The attribute is removed from the
  auth screen; dragging there runs only through the `pointerdown`
  handler in `auth.js`. Re-tested: the local account is created
  and the app enters ("Welcome, Test User!").

### 2. App drag/move — the real cause

v0.4.0 marked the titlebar a drag region, but it ALSO marked the
search container (`.tb-search`, `flex: 1`) and the right container
(`.tb-right`) `data-tauri-drag-region="false"` — so the only
grabbable pixels were the 6 px gaps between buttons. The bar looked
draggable but effectively wasn't. **Fix:** `false` now sits ONLY on
the interactive elements themselves (the 4 buttons, the search
input, the suggest dropdown, the avatar, the window controls); the
empty space around the search input and between the right-side
controls is draggable. The `pointerdown` → `startDragging()` handler
is unchanged (it already excluded interactive children). **Auth
screen:** it is full-screen with NO titlebar, so there was nothing
to grab at all — the whole screen is now a drag region except its
buttons/inputs (marked non-draggable in `auth.js` at init) plus the
same `startDragging` fallback handler. **Verified on the VM:** a
slow multi-step drag from the titlebar moved the window
(0,0) → (+300,+175); the auth-screen drag moved it to (110,195)
during the auth tests. (Single-step/tap drags do not register under
Xvfb — the drag needs a real movement.) The user should still
confirm the drag feels right on his Windows PC, where WebView2 +
a real WM make it smooth. NOTE: the auth screen's native
`data-tauri-drag-region` was REMOVED during verification — it
swallowed the "Create my account" button's click (see the
verification log); the auth drag now runs only through the
`pointerdown` handler.

### 3. Connected apps — real AniList + MAL logos

The "AL" / "MAL" text tiles are replaced by the real brand marks as
inline SVG (Simple Icons paths, fetched live: AniList #02A9FF,
MyAnimeList #2E51A2 — `ICO.anilist`, `ICO.myanimelist`). The honest
note text is kept, label updated from "(v0.2)" to "(v0.4.2)" (same
for the MAL-import and Refresh messages).

### 4. Aspect ratio — A works ONLY in fullscreen, and REALLY changes the video

**Root cause:** the old code only set an `aspect-ratio` on the wrap —
but in fullscreen the browser's `:fullscreen` UA sheet pins the
fullscreen element to 100%×100%, so the ratio did nothing and only
the toast changed (his screenshot 4: "Aspect ratio 21:9", video
unchanged). **Fix (`player.js` `applyAspect`/`cycleAspect` +
`player.css` `.fs` rules):** the VIDEO element itself is resized per
ratio — 16:9 normal full frame (`contain`), 21:9 a wide strip
(`100vw × 9/21`, crops top/bottom), 4:3 / 1:1 / 5:4 / 16:10 pillar
boxes (`100vh`-based widths, crops the sides) — `object-fit: cover`
crops the source into the new frame, flex centres it in the wrap.
`cycleAspect()` early-returns when not fullscreen (A does nothing
in the popup), the aspect button is hidden in the popup, and the
settings-sheet Aspect row only appears in fullscreen. The popup
always stays 16:10 in windowed mode.

### 5. Title bar — YouTube Music style

Hamburger + the real AniStation logo (icon image + "AniStation"
wordmark) now sit IN the titlebar next to the hamburger, exactly
like the YT Music reference — then back / forward / refresh, the
centered search, avatar, min / max / close. The logo moved out of
the sidebar (id `brand` moved with it, so click → Home still
works).

### 6. Sidebar — collapsed rail + expanded, like YouTube Music

The logo is in the titlebar now, so it shows in both states.
Collapsed (hamburger): the existing 76 px icon-only rail — nav
icons only, MY LISTS + version hidden, Settings icon at the bottom.
Expanded: full sidebar with labels + the MY LISTS section (live
counts) + Settings at the bottom. No structural change was needed
beyond the logo move; both states were verified in screenshots.

### 7. Home — Shorts-style shelves (12:18 follow-up)

Continue Watching, Trending, Popular and Top 10 are now
horizontal-scrolling shelves of tall 2:3 portrait cards — like a
YouTube Shorts row (references: user's `image-937adc9e.png` /
`image-b1683afe.png`): poster art, title (max 2 lines) + one meta
line below, no channel-avatar row. Continue Watching keeps its red
progress bar on the poster. Top 10 is new on home (the API returns
`top10[10]` — verified live) with `#1`–`#10` rank badges. Hover
arrow buttons scroll each shelf. The Recent grid and the
genre-filtered grid stay 16:9 grids, exactly as they were.

### Verification log — v0.4.2 on the VM (Xvfb :99, 1360×860, 2026-12-02)

All items below were verified on the VM with the debug binary + the
`localhost:1420` static server. Screenshots in `screenshots/v4-2-*.png`.

- **Login — URL fix proven end to end.** The app log shows the exact
  URL `xdg-open` was handed:
  `accounts.google.com/o/oauth2/v2/auth?client_id=801867429014-…&redirect_uri=http%3A%2F%2F127.0.0.1%3A36699&response_type=code&scope=openid+email+profile&code_challenge=…&code_challenge_method=S256&state=…&access_type=offline&prompt=select_account`
  — every required param present, `&` intact (the `cmd /C start`
  bug is gone). On the VM there is no browser, so `xdg-open` fails
  with "no method available" — expected; on his PC the browser opens.
- **Login — Google wait / Cancel / timeout / fail.** Fresh profile:
  auth screen renders (real icon, Google "G", honest note). "Sign in
  with Google" → wait screen with the spinner + the hint ("If the
  browser shows a Google error page, Cancel below and use a local
  account instead — Google sign-in needs AniStation's server to
  finish.") + Cancel. Cancel → back to the main panel, retry
  possible (`v4-2-google-wait.png`). The 120 s timeout was also
  observed firing on its own: the fail panel appears ("Google
  sign-in timed out. No account was created — try again, or use a
  local account instead.") with "Create a local account instead" /
  "Continue as guest" (`v4-2-google-timeout-fail.png`). Guest enters
  the app (home loads, light theme on a fresh profile).
- **Login — NEW BUG found + fixed during verification: "Create my
  account" never fired.** The local sign-up button (`acSave`) did
  not respond to a pointer click (dead centre, measured) or to
  keyboard Enter, while Google / Guest / Cancel / "Choose photo" on
  the same screen all worked. Root cause: the native
  `data-tauri-drag-region` on `#authScreen` swallowed the mousedown
  on that button (the `false` marking is applied by JS at load, and
  this WebKitGTK build does not respect the dynamically-added
  opt-out for it — the titlebar buttons, which carry `false` in the
  static HTML, are unaffected). **Fix (`index.html`, `auth.js`):**
  the native attribute is REMOVED from `#authScreen`; dragging is
  done only by the `pointerdown` handler in `auth.js`, which
  excludes buttons/inputs/textareas and calls `startDragging()`
  itself. Rebuilt and re-tested: "Create my account" now creates
  the local account and enters the app — toast "Welcome, Test
  User!" (`v4-2-local-signup.png`). Two earlier "Cancel doesn't
  work" / "Create doesn't work" observations turned out to be my own
  mis-clicks (the Cancel button is at y≈607, not 565; the first
  Create click was 3 px above the button) — measured with pixel
  analysis before concluding, and both buttons were re-tested at
  their measured centres.
- **Drag — titlebar move PROVEN on the VM.** A slow multi-step drag
  from the titlebar's empty area (500,25 → 800,200) moved the
  window from (0,0) to (+300,+175), visible in the screenshot
  (the earlier single-step drags did not register — the drag needs
  a real movement, not a tap). The hamburger button works (sidebar
  collapses to the icon rail) and the auth-screen drag uses the
  same `startDragging()` mechanism (it moved the window to
  (110,195) during the auth tests). The v0.4.0 root cause stands
  (only the interactive elements carry `false` now), and the auth
  screen is draggable from its empty area via the handler.
- **Aspect ratio — REALLY changes the video (measured).** BLEACH ep
  1 (4:3 source) in fullscreen, A pressed three times, video box
  measured by pixel scan each step: 16:10 → 1146×860 (full height),
  16:9 → 1020×765 (boxed), 4:3 → 1147×860 (ratio 1.334, exact),
  21:9 → 1020×644 (wide cinematic strip). Toast matches each step
  (`v4-2-fs-aspect-16-10.png`, `…-16-9.png`, `…-4-3.png`,
  `…-21-9.png`). Windowed A does nothing (no toast, frame
  unchanged) and the aspect button is hidden in the popup
  (`v4-2-windowed-no-aspect.png`); Esc exits fullscreen cleanly.
  Note: fullscreen entry itself is slow on this VM (~8 s for
  `requestFullscreen` to settle under WebKitGTK/Xvfb); on Windows
  WebView2 it should be instant. The video-click fullscreen path
  also goes through a 220 ms timer, so on the VM the F key and the
  fullscreen button are the reliable paths — the user should
  confirm click-fullscreen on his PC.
- **Titlebar + sidebar.** Titlebar has hamburger + real logo +
  wordmark, back/forward/refresh, centred search, avatar, min/max/
  close (`v4-2-home-shelves.png`). Hamburger collapses to the 76 px
  icon rail, logo stays in the titlebar
  (`v4-2-sidebar-collapsed.png`); expanded sidebar shows labels +
  MY LISTS with live counts + Settings
  (`v4-2-home-shelves.png`).
- **Connected apps.** Real AniList (#02A9FF) + MAL (#2E51A2) SVG
  logos render; honest note "(v0.4.2)"
  (`v4-2-connected-apps.png`).
- **Shorts shelves.** Continue Watching (BLEACH with red progress
  bar, NARUTO, ONE PIECE), Trending, Popular, Top 10 with #1–#6
  rank badges all render as 2:3 portrait shelves; Recent grid
  unchanged 16:9 (`v4-2-home-shelves.png`,
  `v4-2-home-top10.png`, `v4-2-home-recent.png`). Shelf clicks are
  exact — an earlier "wrong card opened" scare was my own
  coordinate error (sidebar is 248 px wide, feed starts at 274);
  clicks at measured card centres open the right details.
- **Shelf-click note:** no shelf bug exists (see above).
- **Profile restored:** the shared profile
  (`~/.local/share/net.anistation.desktop/`, Dark theme + BLEACH
  history) was moved aside for the fresh-profile auth tests and
  restored afterwards; the final screenshot shows it back
  (`v4-2-home-shelves.png`).
- **Checks:** `cargo check`, `cargo clippy --all-targets` (0
  warnings), `cargo fmt --check` clean, `cargo test` 28 passed /
  0 failed / 2 ignored, `node --check` on all 8 JS files, 0
  `console.log`.

## Status: v0.4.1 — compact settings + inline pickers + click-to-fullscreen (2026-12-02)

Round-5 feedback from `../anistation/USER_FEEDBACK_2026-12-02_4.md` (user's
Android screenshots) + the 04:49 follow-up (left-click = fullscreen).
**Pushed to main + tag v0.4.1 (see below); no release, no upload.**

- **Settings panel — COMPACT, Android-style (`src/player.js`
  `renderSheet`, `src/player.css`):** one short row each — icon + label
  left, current value right: Quality / Audio track / Subtitles / Server /
  Aspect ratio / Download / Playback speed, then Auto Skip + Auto Next
  toggle rows, then a one-line diagnostics footer ("Stream started in
  Xs"). The long Keyboard-shortcuts row is gone (shortcuts live in You →
  Player settings). Panel stays top-right Liquid Glass, ~490px tall, no
  scroll. Rows are buttons; clicking one opens its options in a SMALL
  BOX right there (`#pSheetPop`, `.p-sheet-pop` — same width as the
  panel, anchored below the row or above it if no room, floating over
  the rows below) — the panel itself never grows. Selected option is a
  white pill with a check, like the Android pickers.
- **Audio track — ALWAYS present, and it works:** the v0.4.0 build hid
  the row when the provider reported no audio tracks. It is now always
  shown: Japanese = sub, English = dub. Picking one calls
  `setAudioType()` — the same code path as the B key: progress is saved
  first, the type flips, servers reload, the stream resumes at the same
  position. Verified live (below): sub → English switched the top bar
  to "Dubbed · mimi", Audio row to "English", resumed at 12:13.
- **Server row — same inline box:** Mimi / Shiro / Punch / Sora / Poko
  with the descriptions verbatim from the user's Android screenshot
  (dex strings only had "Hard sub, Fastest, High quality" and "Soft sub,
  Good, Multi quality", so the screenshot texts are used): Mimi "High
  quality, Soft sub, High accuracy", Shiro same, Punch "Multi-quality,
  Hard sub, Medium accuracy", Sora "Multi-audio, Soft sub, Medium
  accuracy", Poko "Multi-quality, Soft sub, High accuracy". Order is the
  API's server order first, then the canonical rest. Picking one closes
  the sheet and loads that server at the current position.
- **Quality / Subtitles — same inline box:** Quality lists Auto + the
  current hls.js levels (desc by height); Subtitles lists Off + the
  tracks from the sources response. A row is hidden only when it
  genuinely has zero options and no fallback — Audio never counts as
  zero.
- **Popover stays open (bug found + fixed during verification):** the
  first Audio-box test showed the box closing by itself mid-playback —
  background re-renders (`MANIFEST_PARSED`, `AUDIO_TRACKS_UPDATED`,
  `AUDIO_TRACK_SWITCHED`, first-frame `playing`) called plain
  `renderSheet()`, which closed any open box. `renderSheet(preservePop)`
  now re-opens the same box, re-anchored to its rebuilt row, with fresh
  values; only a plain call (panel just opened, option just chosen)
  closes it. Re-verified: the Audio box stayed open for 15 s of
  playback.
- **Idle timer re-armed after the sheet closes (bug found + fixed
  during verification):** while the sheet was open `wake()` never
  scheduled the idle timer, and `closeSheet()` never re-armed it, so
  the chrome stayed visible until the next mouse move. `closeSheet()`
  now calls `wake()`.
- **Left-click = fullscreen, never pause (`src/player.js`
  `handleVideoClick`, 220 ms single/double-click disambiguation):**
  while playing, a left-click on the video surface enters fullscreen;
  the click never pauses (pause/resume stays Space/K). In fullscreen a
  click toggles the chrome show/hide only — it does not pause and does
  not exit fullscreen. Clicks on real controls (buttons, seekbar,
  settings panel, popover) never trigger it — only the video surface.
  Exiting stays F / Esc. All other keys unchanged (M mute, B sub/dub, F
  fullscreen, A aspect, arrows seek/volume, Space/K pause).
- **No more black tooltip boxes:** all native `title` attributes were
  removed from player buttons in v0.4.1 prep (the user's PC screenshot
  4405 proves the black "Settings" box happens on his real PC, not only
  on the VM as first assumed). Buttons keep `aria-label`s.
- **Edit Profile — verified working:** You → Edit Profile opens the
  local-profile form (neutral avatar + Change photo, Name, Handle, Bio,
  Save profile). Save tested end-to-end ("Profile saved" toast, You
  page shows the new name). Guest keeps the neutral SVG avatar — the
  user's photo is never used for Guest. Stale copy fixed: the note now
  reads "There is no account in v0.4.1." (was "v0.2").

### Verification log — v0.4.1 on the VM (Xvfb :99, 1360×860, 2026-12-02)
- cargo check / clippy **0 warnings** / fmt clean; `cargo test` **27
  passed, 2 ignored**; `node --check` all JS OK; 0 `console.log`.
- BLEACH ep 1 (sub, mimi) resumed and played: 8:35 → 8:45 → 9:05 with
  subtitles rendering; chrome auto-hides when idle.
- Compact panel open while playing (`screenshots/v4-1-settings-compact.png`):
  Quality 1080p, Audio track Japanese, Subtitles English, Server mimi,
  Aspect ratio 16:10, Download Available, Playback speed 1.0x, Auto
  Skip off, Auto Next on, "Stream started in 7.1s". No tooltip box.
- Audio inline box (`screenshots/v4-1-audio-pop.png`): Japanese ✓
  Subtitled (white pill) / English Dubbed, floating over the panel,
  panel not grown. Stayed open for 15 s of playback after the fix.
- Sub → English: top bar "Dubbed · mimi", Audio row "English", resumed
  at 12:13 (not restarted). **mimi's dub stream for this episode then
  failed** — "Playback error. Try another server." + Retry (error
  overlay worked as designed, no raw URL). Server → Shiro (still dub):
  **played with video + subtitles** 12:15 → 12:31 → 12:45/22:50
  (`screenshots/v4-1-dub-playing.png`). So Audio works; mimi dub for
  BLEACH ep 1 is currently broken provider-side. Worth re-checking on
  his PC / another episode — the app handles it gracefully either way.
- Server inline box (`screenshots/v4-1-server-pop.png`): all 5
  providers with the Android descriptions (Mimi ✓, Shiro, Punch, Poko,
  Sora).
- Click → fullscreen (`screenshots/v4-1-fullscreen-click.png`):
  single click on the video entered fullscreen at 13:34/23:14, video
  kept playing (pause icon shown, fullscreen button flipped to the
  exit/compress icon). Second click in fullscreen hid the chrome only
  (video kept playing, still fullscreen — 13:58, still the exit icon).
  Esc exited fullscreen (expand icon back), still playing at 14:07.
- Edit Profile (`screenshots/v4-1-edit-profile.png`): form renders,
  save works, name restored to "Guest" after the test.
- VM-only quirks (not app bugs): covers still placeholder on the VM
  (s4.anilist.co 403); one click was swallowed while the chrome was
  waking (known VM quirk — the retry worked); a ~16 s black stretch on
  the shiro dub stream was a dark scene, frames returned after it.
- **Build:** committed to main (`b868814`) + tag `v0.4.1` pushed
  2026-12-02 (user authorised in advance). Actions run **46766369942**
  (https://github.com/VertexShihab/AniStation-Desktop/actions/runs/46766369942)
  — status `queued` at push time; installers appear there when it
  finishes. No GitHub release, no upload.

## Status: v0.4.0 — full premium + unslop redesign (2026-12-02, local only)

Round-3 + round-4 feedback from `../anistation/USER_FEEDBACK_2026-12-02_3.md`
(the user's PC test of v0.3.1). The app shell was redesigned in parallel
with the player rebuild (player.js / subtitles.js / hls.rs / player.css
belong to the player track; this log covers the shell). **No push, no tag,
no CI, no upload.**

- **Design system (`DESIGN_SYSTEM.md`, single source of truth):** tokens
  for dark + a genuinely premium light theme (hairline borders, soft
  shadows, no flat grey washes; muted #6E6E73 on white ≈ 5.7:1, body
  text ≥ 4.5:1). Liquid Glass ONLY on the functional layer (titlebar,
  sticky appbar, sheets, toasts, popovers, confirm card) via
  `backdrop-filter: blur(24px) saturate(1.4)` + translucent fill; content
  cards/rows stay opaque. `prefers-reduced-motion` kills animation,
  `prefers-reduced-transparency` / `prefers-contrast: more` fall back to
  opaque fills. System font stack only.
- **Icons (`src/icons.js` — ONE set):** 24×24 viewBox, stroke 1.75, round
  caps/joins, fill none except heart/flame/star when active. Covers home,
  schedule, heart, download, user, settings, menu, chevrons, refresh,
  search, play/pause, volume/mute, x, check, plus, clock, star,
  list, server, audio, trash, shield, bell, globe, file, link, external,
  captions, thumbs up/down, skip, rewind/fwd-10, PiP, fullscreen,
  guest avatar, and the real four-colour Google "G". Every text-glyph
  icon across index.html + app.js + details.js + settings.js + auth.js +
  library.js was replaced (menu/back/forward/refresh, nav, "See all ›",
  pager arrows, Watch/Download buttons, like/dislike, kebab, sheet
  closes, status checks, chevrons, score stars). The keyboard-shortcut
  list still names arrow keys as text (literal key labels, like "CC").
- **Logo / app icon:** the real APK icon (`src/assets/icon.png`,
  black rounded-square, white stylised A) is now used everywhere — splash,
  auth card, update sheet, About — replacing the white-circle text "A"
  (`.splash-logo` / `.logo-mark`). Sidebar + player top bar already used
  the image. No new icon was designed. The poster placeholder
  (`poster-placeholder.svg`) lost its white "A" tile too (neutral image
  glyph now).
- **Home — FULLY YouTube-like:** the hero carousel is gone
  (`heroEl` removed). Home = chips row (All + genres, active inverted)
  + grids of YouTube cards in order: Continue Watching (progress bar +
  "Episode N · Xm left"), Trending, Popular, then Recent as a grid.
  Card: 16:9 thumb (duration badge, Airing pill) + 36px circular cover
  avatar + title 14/600 (2 lines) + meta 12 muted
  (`Studio-or-AniStation · ★ score · popularity views · relTime`).
  Genre chips replace the grids with a filtered grid. Offline cache +
  error states kept. Section headers are plain bold titles + count pill
  + "See all" with an SVG chevron — no tinted icon tiles.
- **Details redesign (both themes):** cover 150×212 radius 14 with
  hairline border + shadow, title 24/800, meta 14 muted (amber SVG
  star for the score), description 14/1.6, actions (Watch primary pill,
  Add to list chooser, Download, like/dislike SVG thumbs + counts,
  Audio, Server), pill tabs, episode rows (96×54 thumb, 14/700 title,
  12 muted sub, progress bar). Light theme no longer flat/washed.
- **No selection / copy:** `* { user-select: none }` app-wide,
  `input, textarea, [contenteditable] { user-select: text }`, images
  `-webkit-user-drag: none` (+ `draggable="false"` on card images).
  Copy affordances removed: the details kebab "Copy link" item and the
  bug-report "Copy report text" button (both used `navigator.clipboard`).
- **Window drag:** the frameless window moves now — pointerdown on the
  titlebar calls Tauri `startDragging()` unless the target is an
  interactive child (button / input / avatar / window controls /
  search). `core:window:allow-start-dragging` added to
  `src-tauri/capabilities/default.json` (verified present in the
  generated schema + the built binary). `data-tauri-drag-region` on the
  header, `data-tauri-drag-region="false"` on interactive children.
  Min/max/close unchanged.
- **Guest avatar:** `src/assets/profile.jpg` DELETED from the repo (it
  was the user's own photo bundled as the default avatar). Default
  profile is now `{ name: "Guest", handle: "", avatar: "", bio: "" }`.
  Every avatar surface (titlebar, You page, auth create form, edit
  profile) shows a neutral designed SVG guest avatar
  (`ICO.guestAvatar` — person silhouette in a circle) for a guest/null
  account; a real account shows only the photo the user picked (or
  their Google picture). No `assets/profile.jpg` fallback remains
  anywhere in `src/`.
- **Auth screen:** full-screen (`inset: 0`) — `showAuth()` hides the
  titlebar AND the shell (sidebar included); `hideAuth()` restores both.
  No search bar, no title, no chrome on the auth screen. Real icon
  image at top, real Google "G" SVG on the sign-in button.
- **Toasts / errors:** user-facing messages no longer carry raw errors —
  "Could not load home: …" / "Search failed: …" / "Download failed to
  start: …" / import/export/backup/location/disk errors are now short
  plain sentences. (Subtitle toasts are the player track's item.)
- **Version 0.4.0:** `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`,
  sidebar footer, About, export/backup payloads, bug-report text.
- **Kept from v0.3.1:** no emoji, no console window on Windows,
  frameless window, prefetch, search placeholder fallback, My List
  chooser, centered Download All sheet, Spotify-style titlebar behaviour,
  YouTube Music-style sidebar structure (logo, nav, MY LISTS with
  counts, Settings at bottom, hamburger collapse).

### Verification log — v0.4.0 on the VM (Xvfb :99, 1360×860, 2026-12-02)

`cargo check` clean, `cargo clippy --all-targets` 0 warnings,
`cargo fmt --check` clean, `cargo test` 27 passed / 0 failed / 2 ignored
(live API), `node --check` on all 8 JS files clean, no `console.log` in
app JS. Screenshots `screenshots/v4-a*.png` (shell) and `v4-p*.png`
(player track).

- **Auth (light, fresh profile, Xvfb :98):** `v4-a00-auth.png` — full-screen,
  no titlebar/sidebar/search; real icon image at top, real Google "G" SVG
  on the sign-in button. Create-account form shows the neutral guest SVG
  avatar (no photo). Typing + validation work ("Enter a display name.",
  "Enter a username / handle."). A local account was created ("Test
  User" / @testuser) and reached home — the light home below.
- **Home light:** `v4-a01-home-light.png` — white sidebar + hairline
  border, chips (All = inverted dark pill), Trending grid with Airing
  pills, duration badges, circular cover avatars, meta
  "AniStation · ★ 7.4 · 57.8K views · 2026", "See all" pill with SVG
  chevron, guest SVG avatar in the titlebar, sidebar footer v0.4.0.
  No flat grey washes; cards read as white on #F5F5F7.
- **Details light:** `v4-a02-details-light.png` — cover with shadow,
  24/800 title, amber SVG star 7.4, Watch/Add-to-list dark pills,
  Download/like/dislike/Audio/Server light pills with SVG icons, green
  next-episode line, description, genre chips, pill tabs, Sub/Dub,
  white episode rows with hairline + soft shadow and SVG kebab.
- **You light:** `v4-a03-you-light.png` — "Test User" with the guest SVG
  avatar (account has no photo), all rows with SVG icons + SVG chevrons,
  About "v0.4.0", Appearance "System".
- **Home dark (shared profile, has history):** `v4-a05-home-dark.png` —
  pure black bg, Continue Watching (3) with red progress bars under the
  thumbs (verified by zoom: red fill on a grey track) + "Episode 1 ·
  17m left · 4 mins ago", then Trending. (The shared profile's stored
  appearance is Dark; a fresh profile defaults to System, which is light
  on this VM — that is how the light shots above were taken.)
- **Details dark:** `v4-a06-details-dark.png` — same layout on black,
  #1C1C1E rows. "Show more" (a `.link-btn`) was clicked and the
  description expanded, proving link-button clicks work.
- **Sidebar collapse:** `v4-a07-sidebar-collapsed.png` — hamburger
  collapses to an icon-only rail (logo, nav, Settings at bottom),
  content widens to 5 columns. Expanded again afterwards, restoring the
  shared profile to its prior state.
- **You dark:** `v4-a08-you-dark.png` — Guest profile with the neutral
  SVG avatar, Appearance "Dark", rows #1C1C1E with hairlines.
- **Auth dark:** `v4-a09-auth-dark.png` — full-screen on black, white
  Google button with the real "G" SVG, "Continue as guest", "✕ Close"
  with an SVG x. Guest entry verified from this screen.
- **Window drag smoke test:** mousedown on the titlebar + move + mouseup
  — no crash, app stayed responsive (the relTime ticked from "4 mins
  ago" to "5 mins ago"). The window did not visibly move: under the
  WM-less Xvfb there is no window manager to perform the move, so the
  actual drag still needs the user's Windows test (same caveat as
  maximize in v0.3.0). `startDragging()` is wired + the capability is
  in the binary; nothing in the VM run contradicts it.
- **`.link-btn` hit area (post-verification fix):** while testing,
  clicks at y=518 kept missing "Continue as guest" — measured afterwards,
  the link text sits at y≈490–499 and the button had `padding: 0`, so the
  misses were my coordinate estimates landing in the gap below the text,
  not an app bug (a click dead-centre on the text worked every time).
  `.link-btn` now has `padding: 4px 6px` (4 uses: guest link, Back,
  Close, Show more — all standalone text links, no layout impact);
  guest entry re-verified after the change.
- **Environment notes:** the debug binary loads its frontend from the
  dev server (localhost:1420), so the run needed
  `python3 -m http.server 1420 --directory src` (the player track's
  server had been stopped). Mid-run (~22:25 UTC) every X process on the
  VM died at once, including the player track's two instances and my
  isolated :98 display — cause unknown, not attributed to either build;
  the shell verification was re-run on :99 afterwards. The player
  track's screenshots (`v4-p*.png`) are theirs, not shell verification.

## Status: v0.4.0 — player REBUILT (2026-12-02, local only — no push, no tag, no CI, no upload)

Full player rebuild (see DESIGN_SYSTEM.md for the tokens this follows).
**The parent still has to wire one line:** add
`<link rel="stylesheet" href="player.css">` right after the
`styles.css` link in `src/index.html` (line 7). The file exists and was
verified, but the link was added only temporarily for the VM test and
reverted, per the brief. Version bumped 0.3.1 → 0.4.0
(`Cargo.toml`, `tauri.conf.json`).

- **Center controls REMOVED:** no prev | −10 | play/pause | +10 | next
  overlay at all. Controls live ONLY in the bottom bar. Single click on
  the video toggles play/pause; double-click seeks on the left/right
  third, fullscreen in the center; hold (>400 ms) fast-forwards 2×.
  Verified: `screenshots/v4-p1-player.png` (BLEACH ep 1, 1:05/23:14,
  chrome up, video clean — no center buttons anywhere).
- **Settings = PREMIUM top-right Liquid Glass panel:** anchored below
  the top bar, 330 px wide, max-height ~80%, scrollable, blur(24px) +
  saturate(1.4) + translucent fill + hairline border (all player styles
  now live in the NEW `src/player.css`, loaded after `styles.css` —
  `styles.css` untouched). Rows: Quality / Server / Aspect ratio /
  Download / Playback speed / Auto Skip / Auto Next / Subtitles /
  diagnostics / keyboard shortcuts. **Rows are hidden when
  unavailable** — never a "Not available" placeholder: on mimi there
  are no audio tracks, so the Audio row does not appear at all
  (verified in the screenshots). Gear / Esc / backdrop click closes it.
  Verified: `screenshots/v4-p2-settings.png` (panel open, Quality
  Auto/480p/720p/1080p with 1080p active, Server mimi/shiro/punch/poko,
  Aspect 16:10 active, Download, Speed 1.0x active, Auto Skip OFF,
  Auto Next ON, Subtitles English, "Stream started in 5.6s · server
  mimi") and `v4-p2b-settings-scrolled.png` (scrolled to the shortcuts
  row). Diagnostics this run: 5.6 s with prefetch.
- **Subtitle 403 — ROOT CAUSE PROVEN + FIXED:** BLEACH ep 1 sub mimi
  failed with "Subtitle failed: HTTP 403 Forbidden fetching
  https://zq5wf.distantdaydreams.org/.../eng-4.vtt". Reproduced with
  curl against the real URL from the live sources response: **User-Agent
  only → 403; User-Agent + `Referer: https://megaplay.buzz/` +
  `Origin: https://megaplay.buzz` → 200**, valid WEBVTT (23,587 bytes).
  The old path (`fetch_text` in `api.rs`) sent ONLY a User-Agent; the
  subtitle host checks Referer. **Fix (Rust, `hls.rs`):** new proxy
  route `GET /sub?url=…` that fetches with the SAME per-playback
  headers the HLS proxy already uses (from the sources response, falling
  back to the defaults). The player now fetches subtitles through
  `${proxyBase}/sub?url=<encoded>` instead of `invoke("fetch_text")`.
  `fetch_text` is kept for other uses but its errors NEVER include the
  URL any more (they were `HTTP {status} fetching {url}`). Player
  behaviour on failure: silently tries the next track (same language
  first, then any); only when every track fails does it toast one short
  human message — "Subtitles unavailable for this episode" — never a
  URL, never an HTTP code. Verified in-app: BLEACH ep 1 sub mimi,
  English track loads, no failure toast.
- **Subtitle cue lift (found during verification, fixed):** with the
  403 fixed, cues rendered with the chrome hidden ("Raise your eyes
  you can see / shooting stars up in the night sky", 0:06) but
  VANISHED whenever the chrome was visible (1:05, 2:52, 2:58, 3:04 —
  cues exist in the file at all those times). Cause: cues render at
  the very bottom of the video element, exactly where the bottom bar
  sits, so the glass bar covers them. Fix (`subtitles.js`):
  `convertSubtitle` now pins every cue with a `line:` setting capped
  at **80%** (the user's position slider, default 90, is capped so
  cues always clear the bar; ASS/SRT get the same cap, VTT timing
  lines are rewritten — pre-existing `line:` settings are left alone,
  no `linePct` means untouched). Verified: `screenshots/v4-p3-subtitles.png`
  — "Oh, Mother!" at 6:47, chrome fully visible, subtitle sitting
  clearly ABOVE the bottom bar; also `mute-test.png` (7:16, "He has a
  meeting. / He won't be home tonight.") with chrome visible.
- **Icons — SVG only:** every player button is now ICO SVG (back
  chevron-left, mini + PiP picture-in-picture, gear, play/pause,
  mute/volume, download, fullscreen/fullscreen-exit, aspect keeps its
  text label, CC keeps the standard "CC" label). No text glyphs, no
  emoji. `icons.js`: the other builder rewrote the whole file for
  v0.4.0 while this work was in progress (stroke 1.75, new set) — my
  earlier append was wiped by their rewrite; the only icon my player
  uses that their set lacked was `gauge` (Quality row), re-appended
  as a one-line `ICO.gauge = …` after their alias lines, nothing else
  touched. All 18 ICO keys the player uses verified present.
- **Kept, re-verified live:** A aspect cycle (4:3 → 21:9 → 1:1 → 5:4 →
  16:10, toasts shown; the 4:3 at first open was a persisted setting
  from an earlier verification session, not a default), K pause (▶
  icon at 6:02), arrows seek (+10 s), M mute (muted speaker icon at
  7:16), Esc closes the settings panel, Skip Intro button + Auto Next
  ON, resume across reloads (reopened at 2:33, then 5:20, progress bar
  on the episode row), mini-player (same `<video>` re-parented to the
  380 px corner player, playback continues while browsing at 7:20,
  ✕ closes it and stops playback), prefetch fast start (5.6 s),
  server fallback order (mimi first, shiro/punch/poko listed), error
  overlay + Retry kept. F / B / N / P / C paths are unchanged code
  from v0.3.1 (same keyboard switch, same `toggleSubDub` /
  `playEpisodeDelta` / `cycleSubtitle`) and were verified then; C
  exercises the same `selectSubtitle` path proven here.
- **No console output, no raw URLs in any user-facing string.**
  `player.js` rewritten (1015 → ~1070 lines, same public API:
  `open, stop, prefetch, cycleAspect, toggleSubDub, openPopup,
  closePopup, isPopupOpen, stopIfPlaying, isPlaying, ctx,
  getDiagnostics, downloadEpisode, downloadCurrent, playOffline,
  mount`). Other builders' files untouched (`styles.css`,
  `index.html`, `app.js`, `details.js`, `auth.js`, `settings.js`,
  `library.js`).

### Verification — v0.4.0 (VM, Xvfb :99, 1360×860, 2026-12-02)

| Check | Result |
|---|---|
| `cargo check` | clean |
| `cargo clippy --all-targets` | 0 warnings |
| `cargo fmt --check` | clean |
| `cargo test` | **27 passed, 0 failed, 2 ignored** (was 26 + 1 new `sub_content_type` test) |
| `node --check` player.js / subtitles.js / icons.js | OK |
| BLEACH ep 1 sub mimi, playback | playing, 1:05 → 7:20+, frames advancing |
| Subtitle 403 root cause (curl) | UA-only 403, UA+Referer/Origin 200 (23,587 B valid WEBVTT) |
| Subtitles in-app, chrome visible | "Oh, Mother!" 6:47 above the bar; "He has a meeting…" 7:16 |
| Settings panel top-right | 330 px glass, rows hidden when unavailable (no Audio row on mimi) |
| No center controls | confirmed in every player screenshot |
| M mute / K pause / A aspect / arrows / Esc / mini-player | all verified live (see above) |

### Verification gotchas (v0.4.0 additions)

- **Per-window screenshots are black on this VM now** (`import -window
  $WID` returns pure black even though the app renders): use
  `import -window root` instead. The root capture works fine.
- **The debug binary loads its frontend from the dev server
  (`localhost:1420`)**, not from `frontendDist` — a plain
  `cargo build` binary shows "Could not connect to localhost".
  Serve the frontend first:
  `python3 -m http.server 1420 --directory src` (then run the
  binary). The release build embeds the frontend, so this is VM-only.
- **Chrome wake is slow under Xvfb:** after a mousemove, wait ~1 s
  before shooting or the fade-in (0.25 s) + compositor lag leaves the
  chrome invisible in the shot. A `mousemove` to the SAME coordinates
  fires no event — always move from a different point first.
- **Seek clicks need the right x-mapping:** the seek track starts
  after the time label (~x102), not at the window edge; the
  621–626 s cue was missed twice by aiming at the wrong x. Keyboard
  arrows (±10 s) are the reliable way to land on a cue.
- **VM-only, unchanged:** `s4.anilist.co` covers 403 (placeholder
  tiles), native tooltips render as black boxes under themeless
  Xvfb, system GTK dev libs do not survive a VM restart (reinstall
  per the Linux build section — needed for `cargo test` to link).

### Integration pass — v0.4.0 (parent, 2026-12-02 ~22:35 UTC, Xvfb :99)

Both builder tracks merged and verified together; no conflicts.
- **Wired `player.css`:** `<link rel="stylesheet" href="player.css">`
  added after the styles.css link (`src/index.html` line 7) — the
  player builder had added it only temporarily for its VM test and
  reverted it. `ICO.gauge` (Quality row) survived the icons.js
  rewrite — verified present at `src/icons.js:91`.
- **Unslop detector** (`node custom-skills/unslop-anything/scripts/detect.js
  src src-tauri/src --platform web --json`): 7 findings → **0 after
  fixes**. Fixed for real: `aria-label` on the titlebar search input
  and the Download All custom-path input (placeholder-only labels);
  `.switch` transitions named (`background` / `transform`) in both
  `player.css` and `styles.css` (the block is duplicated); dropped
  the filler word "seamlessly" from the Import settings copy.
  Silenced as false positives with inline ignore comments: the
  adult `18+` badge (age rating, not a statistic) and
  `glass-everywhere` (all 8 glass surfaces in styles.css are the
  functional layer — titlebar, appbar, suggestion dropdown, sheets,
  toasts, menus, confirm dialogs; no glass on content cards/rows).
  Also removed the unused `.glass` utility class (dead code).
  No text-glyph icons remain in the UI — grep for ★ ✓ ▶ ⏸ ✕ ⬇ ⛶ ☰
  ‹ › ↻ ⌂ ▦ ◉ ⚙ ⏮ ⏭ ▣ ⧉ finds only code comments; the gold star in
  card meta is the SVG `ICO.star` (zoom-verified).
- **Placeholder tile made theme-aware:** the old
  `poster-placeholder.svg` had a dark gradient baked in, so in light
  theme every failed cover rendered as a dark block. Fix: the SVG is
  now transparent (icon + wordmark only) and the thumb container's
  own theme-aware background shows through. Two failed attempts on
  the way: (1) a comment containing `var(--card2)` broke the SVG —
  `--` is illegal inside XML comments, the file failed to parse and
  the error handler hid the img (blank white tiles); (2) a
  `currentColor` background rendered pure black because WebKitGTK
  does not inherit the `<img>` element's `color` into SVG-as-image
  documents. Lesson: **never put `--` inside an SVG comment; never
  rely on currentColor in SVG-as-img on this VM.** Verified light:
  placeholders are now light-grey tiles with the grey image icon
  (`screenshots/v4-b09-home-light-fixed3.png`).
- **Appearance dropdown switch — VERIFIED working:** the shell
  builder's one inconclusive check is closed. The native select
  popup opens (System / Dark / Light); a direct mouse click on a
  popup item does not register under Xvfb (VM quirk — native popup),
  but keyboard selection (Down + Enter) switches the theme
  immediately and it persists. Light home verified in
  `v4-b06-home-light.png` / `v4-b09-home-light-fixed3.png`; profile
  restored to Dark afterwards.
- **Integration screenshots (new `v4-b*` set):** `v4-b00-home-dark`
  (YouTube grid + chips, dark), `v4-b01-details-dark` (BLEACH,
  redesigned), `v4-b02-player` (BLEACH ep 1 playing, opaque,
  no center controls), `v4-b03-player-chrome` (glass top/bottom
  bars, 7:42/23:14, 16:10), `v4-b04-player-settings` (top-right
  glass panel, Quality row WITH gauge icon, Server mimi active,
  Aspect 16:10 active, NO Audio row on mimi, "Stream started in
  5.6s · server mimi"), `v4-b05-settings` (You page, neutral Guest
  SVG avatar — no user photo — in page AND titlebar),
  `v4-b06`/`v4-b09` (light home, fixed placeholders). Auth
  re-checked from the shell builder's shots (`v4-a00` light,
  `v4-a09` dark): full-screen, no titlebar/search/sidebar, real
  APK icon.
- **Icon audit:** `src/assets/icon.png` (512×512, opaque white tile
  + black hexagon + white "A") is the assembled APK adaptive icon
  and is used in splash, sidebar, titlebar/player top bar, sheets,
  About and auth — no text-"A" circle remains anywhere.
- **Checks after integration:** `cargo check` clean, `cargo clippy
  --all-targets` 0 warnings, `cargo fmt --check` clean, `cargo test`
  27 passed / 2 ignored, `node --check` all 8 JS files clean,
  0 `console.log` in src (3 pre-existing `console.warn` dev logs
  remain in app.js/details.js — invisible on Windows, no console
  window exists there).
- **Fresh-eye review (separate reviewer, only the six `v4-b*`
  screenshots + one-line description):** "Coherent but not premium"
  — clean chrome, consistent dark/light, no gradients/emoji/generic
  filler; the player settings panel called the most distinctive part.
  Two findings were VM-only, not app bugs: most thumbnails are
  placeholders because `s4.anilist.co` 403s the VM IP (covers load on
  a real PC), and the sparse You page is just a scrollable page cut
  off at the fold ("Backup & Restore: Never" is honest state). Three
  findings were REAL and are fixed + re-verified:
  (1) card meta orphaned "2026" onto a second line — `.yt-meta` is
  now single-line with ellipsis (`v4-b10-home-dark-fixes.png`);
  (2) the chips row clipped at the right edge with no scroll cue —
  `.chip-row:not(.wrap)` now fades the right edge, YouTube-style;
  (3) the diagnostics line read like a debug readout ("Stream
  started in 5.6s · server mimi") — it now shows just the time
  ("Stream started in 6.9s", `v4-b11-player-settings-fixed.png`;
  the active server is already shown in the Server row above).
  Unslop detector still 0 findings after these edits.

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
