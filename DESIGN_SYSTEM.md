# AniStation Desktop — Design System

> **Seanime port (2026-12-26, local v0.5.5, unbuilt):** sidebar from AniFam
> (208px glass / 68px collapsed, Ctrl+B, blurred-poster backdrop whole
> window), everything else from Seanime measured values (bg #070707,
> paper #0b0b0b, radius 8/12/4, Inter, 3:4 cards, 480px details banner,
> white knob-less seekbar) + designed light theme (Seanime has none).
> Both light and dark stay. One red family: JJK #8c1d1d default, accent
> presets in Settings. Implementation: port layer at the end of
> `src/styles.css` + `src/player.css`. The v0.4.0 tokens below are
> superseded where the port layer overrides them.

Single source of truth for the app's look (see `src/styles.css`).
Brand (from the real APK): black / white, one red (`#FF2D55`, progress +
primary accents), one green (`#22C55E`, AIRING). No purple/indigo
gradients, no blue accent, no tinted icon tiles, no "welcome back" copy.

## Tokens

Dark (default): `--bg #000000`, `--surface #0C0C0D`, `--card #1C1C1E`,
`--card-2 #2C2C2E`, `--text #F5F5F7`, `--muted #9A9AA0`,
`--line rgba(255,255,255,.09)`, `--red #FF2D55`, `--green #22C55E`,
`--amber #FFD60A`, `--pill #FFFFFF`, `--pill-text #000000`,
`--danger #FF453A`, `--shadow rgba(0,0,0,.55)`.

Light: `--bg #F5F5F7`, `--surface #FFFFFF`, `--card #FFFFFF`,
`--card-2 #E8E8ED`, `--text #1D1D1F`, `--muted #6E6E73`,
`--line rgba(0,0,0,.09)`, `--red #FF2D55`, `--green #1F9D4D`,
`--amber #B8860B`, `--pill #1D1D1F`, `--pill-text #FFFFFF`,
`--danger #D70015`, `--shadow rgba(0,0,0,.14)`.

Contrast floor: body text ≥ 4.5:1, large/bold ≥ 3:1. Light theme uses
hairline borders + soft shadows, never flat grey washes.

## Type, shape, spacing

System stack only: `"Segoe UI", system-ui, -apple-system, Roboto, sans-serif`.
Scale: 12 meta · 13 secondary · 14 body · 15 controls · 17 titles ·
19 section · 22 page · 24 details title. Weights 400 / 600 / 700 / 800.
Line-height 1.35–1.6. Headings use `text-wrap: balance`. No custom webfont.

Radius: 10 control · 12 thumb · 14 card · 16 sheet · 20 panel · full pill.
Spacing 4 / 8 / 12 / 16 / 20 / 24. Grid gap 16, section gap 26.
Sidebar 248px, main padding `0 26px 60px`.

## Liquid Glass (functional layer only)

Glass lives ONLY on: titlebar, player chrome, settings panel, sheets,
toasts, mini-player — never on content cards, rows, or backgrounds.
`backdrop-filter: blur(24px) saturate(1.4)`; dark fill
`rgba(20,20,22,.72)`, light fill `rgba(255,255,255,.72)`, `1px solid
var(--line)` border. `prefers-reduced-transparency` / `prefers-contrast:
more` → opaque fills; `prefers-reduced-motion` → no animation.

## Icons — one set, `src/icons.js`

24×24 viewBox, stroke 1.75, round caps/joins, `stroke="currentColor"`,
`fill="none"` (heart/flame/star filled when active). Sizes: nav 20 ·
buttons 20 · player 20 · small 16. Every icon `aria-hidden="true"`;
every icon-only button gets `aria-label`. NO text glyphs anywhere.
Logo mark: the real APK icon image (`assets/icon.png`), never a text "A".

## Motion, selection, window, auth

- Motion 150–250ms ease, transform/opacity only, never `transition: all`.
  Hover: background shift only (no card grow/scale). Loading: skeleton
  shimmer or the APK mascot webp, never a bare spinner for known shapes.
- `user-select: none` app-wide (text in inputs only); images
  `draggable="false"`; no copy affordances anywhere.
- Frameless window; titlebar drags via pointerdown → Tauri
  `startDragging`. Circular min/max/close (close hovers red).
  Ctrl+R reloads, Alt+Left goes back.
- Full-screen auth (shell hidden); real icon image at top; guest = neutral
  SVG avatar, never a photo.
- Toasts: short human messages only — never a raw URL, HTTP code, or
  stack text. Errors say what happened + what to try.
- Accessibility floor: semantic `<button>`/`<a>`, visible `:focus-visible`
  ring, toasts `aria-live="polite"`, keyboard operable, images have alt.
