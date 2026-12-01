/* Subtitle conversion (ASS/SRT -> WebVTT) + live subtitle styling.
 * Settings (font family/weight/size/position/outline/background/text &
 * outline colour) are stored in AS.settings.subStyle and applied through
 * the #cueStyle sheet (video::cue) plus a `line:<pct>%` on converted cues
 * for vertical position. */
(function () {
  function assTimeToVtt(t) {
    const m = t.trim().match(/^(?:(\d+):)?(\d+):(\d+)[.,](\d+)$/);
    if (!m) return null;
    const h = m[1] || "0";
    const cs = (m[4] + "00").slice(0, 3);
    return `${String(h).padStart(2, "0")}:${m[2].padStart(2, "0")}:${m[3].padStart(2, "0")}.${cs}`;
  }
  function assToVtt(text, linePct) {
    const cues = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("Dialogue:")) continue;
      const body = line.slice("Dialogue:".length);
      const parts = body.split(",", 10);
      if (parts.length < 10) continue;
      const start = assTimeToVtt(parts[1]);
      const end = assTimeToVtt(parts[2]);
      if (!start || !end) continue;
      const txt = parts[9]
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\N/g, "\n").replace(/\\n/g, "\n").replace(/\\h/g, " ")
        .trim();
      if (txt) cues.push(`${start} --> ${end}${linePct ? ` line:${linePct}%` : ""}\n${txt}`);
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
      cues.push(`${srtTimeToVtt(m[1])} --> ${srtTimeToVtt(m[2])}${linePct ? ` line:${linePct}%` : ""}\n${lines.slice(2).join("\n")}`);
    }
    return "WEBVTT\n\n" + cues.join("\n\n");
  }
  function convertSubtitle(text, url, linePct) {
    if (/\.ass$/i.test(url)) return assToVtt(text, linePct);
    if (/\.srt$/i.test(url)) return srtToVtt(text, linePct);
    // .vtt or unknown: pass through (mimi's .vtt tracks load as-is)
    return text;
  }

  /* Apply the subtitle style settings to the video's ::cue rendering.
   * outline thickness is in "dp" (0-4): each dp adds one ring of shadows. */
  function outlineShadow(color, dp) {
    if (!dp || dp <= 0) return "none";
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
  function applySubtitleStyle(st) {
    const el = document.getElementById("cueStyle");
    if (!el) return;
    const s = st || {};
    const size = Math.round(20 * (s.size || 100) / 100);
    const bg = s.bgOpacity > 0
      ? `rgba(0,0,0,${(s.bgOpacity / 100).toFixed(2)})` : "rgba(0,0,0,.65)";
    const fam = s.family && s.family !== "Default"
      ? `"${s.family}", sans-serif` : "inherit";
    el.textContent =
      `#video::cue { color: ${s.textColor || "#ffffff"}; background: ${bg}; ` +
      `font-size: ${size}px; font-weight: ${s.weight === "Bold" ? "700" : "400"}; ` +
      `font-family: ${fam}; text-shadow: ${outlineShadow(s.outlineColor || "#000000", s.outline || 2)}; }`;
  }

  window.Subs = { convertSubtitle, applySubtitleStyle, outlineShadow };
})();
