/* Subtitle conversion (ASS/SRT -> WebVTT) + live subtitle styling.
 * Settings (font family/weight/size/position/outline/background/text &
 * outline colour) are stored in AS.settings.subStyle and applied through
 * the #cueStyle sheet (video::cue) plus a `line:<pct>%` on converted cues
 * for vertical position.
 *
 * ASS tag leak (v0.5.3): ASS override tags sometimes rendered literally
 * on screen. The old code only stripped balanced `{...}` blocks in ASS
 * text. It missed: unclosed `{...` blocks, stray braces, backslash
 * commands outside braces (\pos, \an8, \fad, ...), drawing runs
 * (\p1 ... \p0), <font> tags — and it stripped nothing at all from SRT
 * or pass-through VTT cue text, where the same markup shows up. The
 * single stripAssTags() helper below covers every path: ASS, SRT and
 * VTT cue text all go through it (VTT STYLE/NOTE/REGION blocks and
 * VTT's own <v>/<c>/<i>/<b>/<u> tags are left alone — they are real
 * VTT, not leakage). */
(function () {
  function assTimeToVtt(t) {
    const m = t.trim().match(/^(?:(\d+):)?(\d+):(\d+)[.,](\d+)$/);
    if (!m) return null;
    const h = m[1] || "0";
    const cs = (m[4] + "00").slice(0, 3);
    return `${String(h).padStart(2, "0")}:${m[2].padStart(2, "0")}:${m[3].padStart(2, "0")}.${cs}`;
  }
  /* The player bottom bar covers the lowest ~11-16% of the video, so a
   * cue placed at the very bottom hides behind it whenever the chrome
   * is visible (proven on the VM: BLEACH cues rendered with the chrome
   * hidden, vanished under the bar when it was shown). Cap the cue
   * line at 80% so cues always clear the bar; the settings slider's
   * 80-100 range maps to the same lowest position. */
  function cappedLine(linePct) {
    if (!linePct) return null;
    return Math.min(linePct, 80);
  }
  function lineSuffix(linePct) {
    const line = cappedLine(linePct);
    return line != null ? ` line:${line}%` : "";
  }
  /* Strip every ASS override / markup form that can leak onto the
   * screen as literal text. Order matters:
   *  1. Drawing runs (\p1 ... \p0) first: the \p commands usually sit
   *     inside braces, so a plain brace-strip would leave the vector
   *     coordinates ("m 0 0 l 100 0 ...") behind as dialogue.
   *  2. Balanced {...} blocks, repeated until stable (handles nesting
   *     such as {\a{\b}} — one pass leaves "{\b}" behind).
   *  3. Unclosed "{..." to end of line, then any stray "}"/"{" left.
   *  4. Backslash commands outside braces: \pos(x,y), \fad(a,b),
   *     \move(...), \clip(...), \t(...) — one level of nested parens
   *     allowed — then bare commands (\an8, \i1, \b0, \k100, \rName).
   *     \N, \n and \h are NOT stripped here: they are real content
   *     (line break / hard space) and are converted in step 5.
   *  5. \N / \n -> newline, \h -> space.
   *  6. <font ...> tags: not valid VTT, so they would render literally.
   *     <i>/<b>/<u>/<s> are left alone — they are valid VTT formatting
   *     and render as intended italics/bold, not as leakage. */
  function stripAssTags(text) {
    if (text == null) return "";
    let s = String(text);
    // 1. Drawing runs: \p1 ... \p0 (braces around the commands optional).
    s = s.replace(/(?:\{)?\\p[1-9](?:\})?[\s\S]*?(?:\{)?\\p0(?:\})?/g, "");
    s = s.replace(/(?:\{)?\\p[1-9](?:\})?[^\n]*/g, "");
    // 2. Balanced {...} blocks, repeated for nesting.
    let prev;
    do { prev = s; s = s.replace(/\{[^{}]*\}/g, ""); } while (s !== prev);
    // 3. Unclosed override to end of line, then stray braces.
    s = s.replace(/\{[^\n]*$/gm, "");
    s = s.replace(/[{}]/g, "");
    // 4. Backslash commands outside braces.
    s = s.replace(/\\[a-zA-Z]+\((?:[^()]|\([^()]*\))*\)/g, "");
    s = s.replace(/\\(?![Nnh])[a-zA-Z]+[0-9]*/g, "");
    // 5. Line breaks / hard spaces.
    s = s.replace(/\\N/g, "\n").replace(/\\n/g, "\n").replace(/\\h/g, " ");
    // 6. <font> tags (not valid VTT).
    s = s.replace(/<\/?font[^>]*>/gi, "");
    return s;
  }
  function assToVtt(text, linePct) {
    const cues = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("Dialogue:")) continue;
      const body = line.slice("Dialogue:".length);
      // The Text field is the 10th field, but it may itself contain
      // commas — including inside override tags such as {\fad(200,200)}.
      // split(",", 10) cuts the text at its first comma, which both
      // truncated dialogue ("Hello, world" lost ", world") and split
      // tags in half, leaving an unclosed "{\fad(200" that the old
      // strip could not remove — the literal-tag leak. Find the 9th
      // comma instead and take everything after it as the text.
      let cut = -1;
      for (let i = 0; i < 9; i++) {
        cut = body.indexOf(",", cut + 1);
        if (cut < 0) break;
      }
      if (cut < 0) continue;
      const fields = body.slice(0, cut).split(",");
      const start = assTimeToVtt(fields[1]);
      const end = assTimeToVtt(fields[2]);
      if (!start || !end) continue;
      const txt = stripAssTags(body.slice(cut + 1)).trim();
      if (txt) cues.push(`${start} --> ${end}${lineSuffix(linePct)}\n${txt}`);
    }
    return "WEBVTT\n\n" + cues.join("\n\n");
  }
  function srtTimeToVtt(t) { return t.trim().replace(",", "."); }
  function srtToVtt(text, linePct) {
    const cues = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const lines = block.trim().split(/\r?\n/);
      if (lines.length < 3) continue;
      const m = lines[1].match(/^([\d:,]+)\s*-->\s*([\d:,]+)/);
      if (!m) continue;
      const txt = lines.slice(2).map((l) => stripAssTags(l)).join("\n").trim();
      if (!txt) continue;
      cues.push(`${srtTimeToVtt(m[1])} --> ${srtTimeToVtt(m[2])}${lineSuffix(linePct)}\n${txt}`);
    }
    return "WEBVTT\n\n" + cues.join("\n\n");
  }
  /* Lift VTT cue lines above the player bottom bar (same rule as
   * ASS/SRT). Timing lines that already carry a line: setting are
   * left alone. Block-aware: only cue-text lines are stripped of ASS
   * markup — the WEBVTT header and STYLE / NOTE / REGION blocks are
   * left untouched (a STYLE block's CSS braces are not ASS tags). */
  function vttLiftCues(text, linePct) {
    const line = cappedLine(linePct);
    return String(text || "").split(/\r?\n\r?\n/).map((block) => {
      const lines = block.split(/\r?\n/);
      const ti = lines.findIndex((l) => /-->/.test(l));
      if (ti < 0) return block;
      const out = lines.map((l, i) => {
        if (i === ti) {
          if (line == null || /line:/.test(l)) return l;
          return `${l} line:${line}%`;
        }
        if (i > ti) return stripAssTags(l);
        return l; // cue identifier line above the timing line
      });
      return out.join("\n");
    }).join("\n\n");
  }
  function convertSubtitle(text, url, linePct) {
    // Ignore any ?query / #fragment after the extension (subtitle hosts
    // sometimes serve ".../sub.ass?token=...").
    const clean = String(url || "").split(/[?#]/)[0];
    if (/\.ass$/i.test(clean)) return assToVtt(text, linePct);
    if (/\.srt$/i.test(clean)) return srtToVtt(text, linePct);
    // .vtt or unknown: pass through, but pin cues above the bottom bar
    // and strip any ASS markup hiding in the cue text.
    return vttLiftCues(text, linePct);
  }

  /* Apply the subtitle style settings to the video's ::cue rendering.
   * outline thickness is in "dp" (0-4): each dp adds one ring of shadows.
   * WebKitGTK quirk (v0.5.3 fix round, proven live on the VM): the
   * `background` SHORTHAND in a ::cue rule is dropped entirely — the
   * cue shows no box even at 50% Navy / 80% Black — while color,
   * font-size and text-shadow in the same rule DO apply. The settings
   * preview div uses a plain element style, so `background` works
   * there and preview/live disagreed. The live rule below therefore
   * uses `background-color` (same rgba value); the two static
   * #video::cue fallbacks in player.css / styles.css use it too. */
  function outlineShadow(color, dp) {
    if (!dp || dp <= 0) return "none";
    if (dp <= 2) {
      // Thin (1dp) / Normal (2dp): unchanged — the offsets below are
      // small enough to read as an outline, never as a second line.
      const d = dp * 0.06; // em units
      const parts = [];
      for (let i = 1; i <= Math.min(4, Math.round(dp)); i++) {
        const o = (d * i).toFixed(3);
        parts.push(`-${o}em -${o}em 0 ${color}`, `${o}em -${o}em 0 ${color}`,
          `-${o}em ${o}em 0 ${color}`, `${o}em ${o}em 0 ${color}`);
      }
      parts.push(`0 0 ${(d * 1.5).toFixed(3)}em rgba(0,0,0,.8)`);
      return parts.join(", ");
    }
    // Thick (3-4dp): the old rings reached 0.54em (3dp) / 0.96em (4dp)
    // offsets, which WebKitGTK renders as readable duplicate lines of
    // the same cue — the ghosting in the live screenshots. A real
    // outline needs only a small displacement, so Thick is now two
    // tight 8-direction rings (cardinal + diagonal) whose largest
    // offset is 0.09em (3dp) / 0.12em (4dp): a clean bold edge, never
    // a second copy of the glyphs. Same soft drop shadow as before.
    const max = 0.03 * dp;
    const parts = [];
    for (const o of [max / 2, max]) {
      const v = o.toFixed(3);
      parts.push(`-${v}em 0 0 ${color}`, `${v}em 0 0 ${color}`,
        `0 -${v}em 0 ${color}`, `0 ${v}em 0 ${color}`,
        `-${v}em -${v}em 0 ${color}`, `${v}em -${v}em 0 ${color}`,
        `-${v}em ${v}em 0 ${color}`, `${v}em ${v}em 0 ${color}`);
    }
    parts.push("0 0 0.080em rgba(0,0,0,.8)");
    return parts.join(", ");
  }
  function hexToRgba(hex, alpha) {
    const m = String(hex || "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return `rgba(0,0,0,${alpha})`;
    let h = m[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const n = parseInt(h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }
  /* Backdrop alpha for one subStyle (v0.5.4): the single source of
   * truth for the cue box, used by the live ::cue rule AND the
   * settings preview so the two can never disagree again.
   * bgOpacity is the stored number: -1 = Off (transparent — new in
   * v0.5.4, no old value maps to it), 0 = the old readable default
   * (a 65% box), >0 = that percent opaque. */
  function subBgRgba(st) {
    const s = st || {};
    const a = s.bgOpacity == null ? 0 : Number(s.bgOpacity);
    if (Number.isNaN(a) || a === 0) return hexToRgba(s.bgColor || "#000000", "0.65");
    if (a < 0) return hexToRgba(s.bgColor || "#000000", "0");
    return hexToRgba(s.bgColor || "#000000", (a / 100).toFixed(2));
  }
  function applySubtitleStyle(st) {
    const el = document.getElementById("cueStyle");
    if (!el) return;
    const s = st || {};
    const size = Math.round(20 * (s.size || 100) / 100);
    const bg = subBgRgba(s);
    const fam = s.family && s.family !== "Default"
      ? `"${s.family}", sans-serif` : "inherit";
    el.textContent =
      `#video::cue { color: ${s.textColor || "#ffffff"}; background-color: ${bg}; ` +
      `font-size: ${size}px; font-weight: ${s.weight === "Bold" ? "700" : "400"}; ` +
      // v0.5.4: `??` not `||` — outline 0 ("None") used to fall
      // through to 2dp here while the settings preview passed 0
      // straight to outlineShadow, so "None" showed no outline in
      // the preview but a Normal shadow on the live cue. Every other
      // value (1/2/3/4/undefined) renders exactly as before.
      `font-family: ${fam}; text-shadow: ${outlineShadow(s.outlineColor || "#000000", s.outline ?? 2)}; }`;
  }
  /* Short summary for settings rows ("100% · White"): size percent +
   * text-colour name. Unknown hex values are shown as-is. */
  const SUB_COLOR_NAMES = {
    "#ffffff": "White", "#000000": "Black", "#ffe14d": "Yellow",
    "#a6f28f": "Green", "#ff9db0": "Pink", "#888888": "Grey", "#4da3ff": "Blue",
    "#555555": "Dark grey", "#16233f": "Navy",
  };
  function subStyleSummary(st) {
    const s = st || {};
    const name = SUB_COLOR_NAMES[String(s.textColor || "#ffffff").toLowerCase()] ||
      (s.textColor || "#ffffff");
    return `${s.size || 100}% · ${name}`;
  }

  /* ---- Subtitle style panel (v0.5.4) ----
   * The compact panel from the user's reference replaces the old
   * list-style picker (player sheet) and the sliders/swatches
   * (Subtitle settings page). Both places render the SAME markup
   * from subStylePanelHTML() and wire it with bindSubStylePanel(),
   * so they can never drift apart. Values stored in
   * settings.subStyle are UNCHANGED — size stays a percent,
   * outline stays dp, bgOpacity stays a percent — only the control
   * offers fewer, named steps:
   *  Size     S 75 / M 100 / L 125 / XL 150 (the old list's values)
   *  Colour   six circles — the five the old UI offered, plus Blue
   *           (#4da3ff) from the user's reference image, in its order
   *           (White / Yellow / Blue / Green, then Pink / Black)
   *  Outline  None 0dp / Shadow 2dp (the default) / Outline 4dp (old Thick)
   *  Backdrop Off -1 (transparent; new) / Box 0 (the 65% default box)
   *           / Solid 80 (the old Strong) */
  const SUB_SIZE_STEPS = [
    { label: "S", value: 75 }, { label: "M", value: 100 },
    { label: "L", value: 125 }, { label: "XL", value: 150 },
  ];
  const SUB_TEXT_COLORS = [
    { name: "White", hex: "#ffffff" }, { name: "Yellow", hex: "#ffe14d" },
    { name: "Blue", hex: "#4da3ff" }, { name: "Green", hex: "#a6f28f" },
    { name: "Pink", hex: "#ff9db0" }, { name: "Black", hex: "#000000" },
  ];
  const SUB_OUTLINE_STEPS = [
    { label: "None", value: 0 }, { label: "Shadow", value: 2 }, { label: "Outline", value: 4 },
  ];
  const SUB_BACKDROP_STEPS = [
    { label: "Off", value: -1 }, { label: "Box", value: 0 }, { label: "Solid", value: 80 },
  ];
  function nearestStep(value, steps) {
    let best = steps[0];
    for (const s of steps) if (Math.abs(value - s.value) < Math.abs(value - best.value)) best = s;
    return best.value;
  }
  /* One-time migration (v0.5.4): snap an old-format subStyle onto
   * the panel's steps so a saved choice survives the redesign.
   * Canonical values are exact (75/100/125/150, 0/2/4, 0/80);
   * anything else snaps to the nearest step: size at the midpoints
   * 87.5 / 112.5 / 137.5; outline 1 -> Shadow (2 — the 1dp ring
   * already carries a drop shadow) and 3 -> Outline (4 — the same
   * 8-direction ring family); bgOpacity 1-72 -> Box (effective
   * 65%) and 73-100 -> Solid (80%, the midpoint between the two
   * effective opacities). Colours are stored values, never
   * invented: an unknown hex is kept as-is (it still renders) and
   * simply matches no circle. Pure: returns { style, changed };
   * never mutates its input. */
  function migrateSubStyle(st) {
    const s = st || {};
    const out = { ...s };
    let changed = false;
    const size = Number(s.size);
    const snappedSize = Number.isFinite(size) ? nearestStep(size, SUB_SIZE_STEPS) : 100;
    if (out.size !== snappedSize) { out.size = snappedSize; changed = true; }
    const outline = Number(s.outline);
    const snappedOutline = !Number.isFinite(outline) ? 2
      : outline <= 0 ? 0 : outline < 3 ? 2 : 4;
    if (out.outline !== snappedOutline) { out.outline = snappedOutline; changed = true; }
    const bg = Number(s.bgOpacity);
    let snappedBg;
    if (!Number.isFinite(bg)) snappedBg = 0;
    else if (bg < 0) snappedBg = bg; // Off (-1) already
    else if (bg <= 72) snappedBg = 0;
    else snappedBg = 80;
    if (out.bgOpacity !== snappedBg) { out.bgOpacity = snappedBg; changed = true; }
    return { style: out, changed };
  }
  /* The panel markup: four rows, labels left, controls right —
   * Size / Colour / Outline / Backdrop, like the reference.
   * `on` marks the current choice; data-* attributes are the same
   * ones the old player picker used (data-ssize / data-scolor /
   * data-sbg / data-soutline), so existing handlers keep working. */
  function subStylePanelHTML(st) {
    const s = st || {};
    const eqHex = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
    const seg = (steps, attr, cur) => steps.map((o) =>
      `<button type="button" class="ss-seg-btn${cur === o.value ? " on" : ""}" data-${attr}="${o.value}" aria-pressed="${cur === o.value}">${o.label}</button>`).join("");
    const dots = SUB_TEXT_COLORS.map((c) => {
      const on = eqHex(s.textColor, c.hex);
      return `<button type="button" class="ss-dot${on ? " on" : ""}" data-scolor="${c.hex}" style="--dot:${c.hex}" title="${c.name}" aria-label="${c.name}" aria-pressed="${on}"></button>`;
    }).join("");
    return `<div class="ss-panel">` +
      `<div class="ss-row"><span class="ss-lbl">Size</span><div class="ss-seg" role="group" aria-label="Subtitle size">${seg(SUB_SIZE_STEPS, "ssize", Number(s.size) || 100)}</div></div>` +
      `<div class="ss-row"><span class="ss-lbl">Colour</span><div class="ss-dots" role="group" aria-label="Subtitle colour">${dots}</div></div>` +
      `<div class="ss-row"><span class="ss-lbl">Outline</span><div class="ss-seg" role="group" aria-label="Subtitle outline">${seg(SUB_OUTLINE_STEPS, "soutline", Number(s.outline ?? 2))}</div></div>` +
      `<div class="ss-row"><span class="ss-lbl">Backdrop</span><div class="ss-seg" role="group" aria-label="Subtitle backdrop">${seg(SUB_BACKDROP_STEPS, "sbg", Number(s.bgOpacity ?? 0))}</div></div>` +
      `</div>`;
  }
  /* Wire one rendered panel to a live subStyle object. onPick(field)
   * runs after every tap (save + repaint is the caller's job).
   * Selection classes refresh in place, so the settings page —
   * which does not re-render — stays correct without a reload. */
  function bindSubStylePanel(root, st, onPick) {
    if (!root || !root.querySelectorAll) return;
    const refreshGroup = (sel, isOn) => {
      root.querySelectorAll(sel).forEach((b) => {
        const on = isOn(b);
        b.classList.toggle("on", on);
        if (b.setAttribute) b.setAttribute("aria-pressed", String(on));
      });
    };
    const refreshAll = () => {
      refreshGroup("[data-ssize]", (b) => Number(b.dataset.ssize) === Number(st.size));
      refreshGroup("[data-scolor]", (b) => String(b.dataset.scolor || "").toLowerCase() === String(st.textColor || "").toLowerCase());
      refreshGroup("[data-soutline]", (b) => Number(b.dataset.soutline) === Number(st.outline));
      refreshGroup("[data-sbg]", (b) => Number(b.dataset.sbg) === Number(st.bgOpacity));
    };
    root.querySelectorAll("[data-ssize]").forEach((b) => b.onclick = () => { st.size = Number(b.dataset.ssize); refreshAll(); if (onPick) onPick("size"); });
    root.querySelectorAll("[data-scolor]").forEach((b) => b.onclick = () => { st.textColor = b.dataset.scolor; refreshAll(); if (onPick) onPick("textColor"); });
    root.querySelectorAll("[data-soutline]").forEach((b) => b.onclick = () => { st.outline = Number(b.dataset.soutline); refreshAll(); if (onPick) onPick("outline"); });
    root.querySelectorAll("[data-sbg]").forEach((b) => b.onclick = () => { st.bgOpacity = Number(b.dataset.sbg); refreshAll(); if (onPick) onPick("bgOpacity"); });
  }

  const api = { convertSubtitle, applySubtitleStyle, outlineShadow, stripAssTags, hexToRgba, subStyleSummary,
    subBgRgba, migrateSubStyle, subStylePanelHTML, bindSubStylePanel,
    SUB_SIZE_STEPS, SUB_TEXT_COLORS, SUB_OUTLINE_STEPS, SUB_BACKDROP_STEPS };
  if (typeof window !== "undefined") window.Subs = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
