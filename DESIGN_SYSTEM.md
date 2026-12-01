# AniStation Desktop v0.4.0 — Design System (single source of truth)

Product: AniStation Desktop (Tauri v2). Audience: anime watchers on Windows.
Brand (from the real APK, do not invent another): black / white, one red
(#FF2D55, progress + primary accents), one green (#22C55E, AIRING status).
NO purple/indigo gradients, NO blue accent, NO tinted icon tiles, NO
"welcome back" copy, NO stat rows, NO tracked-caps section headers.
The design must pass the cover-the-logo test: it should read as
AniStation, not as a generic template (unslop tells §6).

## Tokens — dark (default)
```
--bg: #000000        --surface: #0C0C0D   --card: #1C1C1E   --card-2: #2C2C2E
--text: #F5F5F7      --muted: #9A9AA0     --line: rgba(255,255,255,.09)
--red: #FF2D55       --green: #22C55E     --amber: #FFD60A
--pill: #FFFFFF  --pill-text: #000000     --danger: #FF453A
--shadow: rgba(0,0,0,.55)
```
## Tokens — light (must be premium, not flat)
```
--bg: #F5F5F7        --surface: #FFFFFF   --card: #FFFFFF   --card-2: #E8E8ED
--text: #1D1D1F      --muted: #6E6E73     --line: rgba(0,0,0,.09)
--red: #FF2D55       --green: #1F9D4D     --amber: #B8860B
--pill: #1D1D1F  --pill-text: #FFFFFF     --danger: #D70015
--shadow: rgba(0,0,0,.14)
```
Contrast floor: body text ≥ 4.5:1, large/bold ≥ 3:1. Muted #6E6E73 on white ≈ 5.7:1.
Light theme: hairline borders + soft shadows on cards; never flat grey washes.

## Type
System stack only: `"Segoe UI", system-ui, -apple-system, Roboto, sans-serif`.
Scale: 12 meta · 13 secondary · 14 body · 15 controls · 17 titles · 19 section ·
22 page · 24 details title. Weights 400 / 600 / 700 / 800. Line-height 1.35–1.6.
Headings use `text-wrap: balance`. No custom webfont.

## Shape & spacing
Radius: 10 control · 12 thumb · 14 card · 16 sheet · 20 panel · full pill.
Spacing scale 4 / 8 / 12 / 16 / 20 / 24. Grid gap 16. Section gap 26.
Content max rhythm: sidebar 248px, main padding 0 26px 60px.

## Liquid Glass (Apple HIG — functional layer ONLY)
Glass lives ONLY on: titlebar, player top/bottom chrome, settings panel,
sheets, toasts, mini-player. NEVER on content cards, rows, or backgrounds.
```
glass: backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter same;
dark fill: rgba(20,20,22,.72); light fill: rgba(255,255,255,.72);
border: 1px solid var(--line); hairline highlight via border.
```
`@media (prefers-reduced-transparency), (prefers-contrast: more)` → opaque fills.
`@media (prefers-reduced-motion)` → no morph/animation, transitions ≤ 0ms.
One tinted primary action per view at most. Labels on glass stay monochrome.

## Icons — ONE set, src/icons.js (ICO)
24×24 viewBox, stroke 1.75, round caps + joins, `stroke="currentColor"`,
`fill="none"` except: heart + flame + star filled when active/selected.
Sizes: nav 20 · buttons 20 · player 20 · small 16. Every icon `aria-hidden="true"`;
every icon-only button gets `aria-label`. NO text glyphs anywhere — replace
ALL of: ☰ ‹ › ↻ ⌂ ▦ ↓ ◉ ⚙ ★ ✓ ⬇ ✕ ⛶ ⬆ ▶ ⏸ ⏮ ⏭ ▣ ⧉ and the "G" text mark.
Required icons: home, schedule(grid), heart, download, user, settings(gear),
menu, chevron-left, chevron-right, refresh, search, play, pause, volume,
volume-x, x(close), check, plus, skip-back, skip-fwd, rewind-10, fwd-10,
picture-in-picture, fullscreen, fullscreen-exit, minimize, maximize, close,
captions(CC as text is OK — it is a standard label, not a glyph), server,
audio, list, clock, star, external, trash, shield, bell, globe, file, link.
Logo mark: the real APK icon IMAGE (assets/icon.png) — never a text "A".

## Motion
150–250ms ease; transform/opacity only; never `transition: all`.
Hover: background shift only (no card grow/scale on content).
Loading: skeleton shimmer or the APK mascot webp; never a bare spinner
for known-shape content.

## Home — fully YouTube-like
- Chips row under the titlebar: All + genre chips (pill, active = inverted).
- Grid: `repeat(auto-fill, minmax(220px, 1fr))`, gap 18×14.
- Card: 16:9 thumb (radius 12, duration badge bottom-right, Airing pill
  top-left), then a row: 36px circular avatar (the show's cover thumb) +
  title 14/600 2-line + meta 12 muted: `Studio-or-AniStation · ★ score ·
  popularity views · relTime`. No hero carousel (removed in v0.4.0 by user
  direction — whole home is the grid; sections are Trending / Popular /
  Continue Watching grids with the same card).
- Continue Watching cards keep progress bar + "Episode N · Xm left".

## Details
Cover 150×212 radius 14 · title 24/800 · meta 14 muted · description 14/1.6.
Actions row: Watch (primary white/black pill), Add to list, Download,
like/dislike (SVG thumbs + count), Audio, Server. Tabs: Episodes / Watch
order / More like this (pills). Episode rows: card radius 12, 96×54 thumb,
title 14/700, sub 12 muted, progress bar.

## Player (see player brief — rebuilt)
Bottom bar only. No center overlay controls. Settings = top-right glass
panel (320–340px), rows hidden when unavailable. Top bar: back, icon,
title/sub, mini, CC, gear — all SVG.

## Sheets / toasts
Centered sheets (equal space top/bottom), glass, radius 20.
Toasts: short human messages only — NEVER a raw URL, HTTP code, or stack
text. Errors: what happened + what to try, in plain words.

## Selection / copy
`* { user-select: none; -webkit-user-select: none; }` app-wide.
`input, textarea, [contenteditable] { user-select: text; }`.
Images: `draggable="false"` / `-webkit-user-drag: none`. No copy buttons
or copy affordances anywhere.

## Window
Frameless. Titlebar drags the window (pointerdown → Tauri startDragging,
skipping interactive children; keep data-tauri-drag-region + mark children
data-tauri-drag-region="false"). Circular min/max/close (CSS glyphs, close
hovers red). Ctrl+R reloads. Alt+Left back.

## Auth
Full-screen auth (inset 0): titlebar + sidebar + shell hidden while shown.
Real icon image at top. Guest = neutral SVG avatar, never a photo.

## Accessibility floor (Vercel WIG + Apple Lens 1)
Semantic `<button>`/`<a>`; icon buttons have aria-label; visible
:focus-visible ring; toasts aria-live polite; keyboard operable; no
`outline: none` without replacement; images have alt or alt="".
