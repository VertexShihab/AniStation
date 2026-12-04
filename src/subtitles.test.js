/* Unit tests for subtitles.js — the v0.5.3 ASS tag-leak strip.
 * Run with: node --test src/subtitles.test.js
 * Every case is a form of ASS/SRT/VTT markup that used to render
 * literally on screen (or reach the VTT cue text untouched). */
const test = require("node:test");
const assert = require("node:assert/strict");
const { stripAssTags, convertSubtitle, hexToRgba, subStyleSummary, outlineShadow, applySubtitleStyle } = require("./subtitles.js");

const ASS_HEAD = "[Script Info]\nTitle: test\n\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
const dlg = (text, start = "0:00:01.00", end = "0:00:03.00") =>
  `${ASS_HEAD}Dialogue: 0,${start},${end},Default,,0,0,0,,${text}\n`;
const SRT = (text) => `1\n00:00:01,000 --> 00:00:03,000\n${text}\n`;

test("balanced override blocks are stripped (ASS)", () => {
  const vtt = convertSubtitle(dlg("{\\an8}Hello world"), "sub.ass", 90);
  assert.match(vtt, /Hello world/);
  assert.doesNotMatch(vtt, /\{|\}|\\an8/);
});

test("commas inside the tag and in dialogue survive (parse fix)", () => {
  const vtt = convertSubtitle(dlg("{\\fad(200,200)}Hello, world"), "sub.ass", 90);
  assert.match(vtt, /Hello, world/);
  assert.doesNotMatch(vtt, /fad|[{}\\]/);
});

test("the reported leak: {\\fad(0...} at line start is stripped", () => {
  const vtt = convertSubtitle(dlg("{\\fad(200,200)}I'm going to be the King of the Pirates!"), "sub.ass", 90);
  assert.match(vtt, /I'm going to be the King of the Pirates!/);
  assert.doesNotMatch(vtt, /fad|[{}\\]/);
});

test("unclosed override block is dropped to end of line", () => {
  assert.equal(stripAssTags("{\\fad(200,200"), "");
  assert.equal(stripAssTags("Hello {\\an8"), "Hello ");
  const vtt = convertSubtitle(dlg("Hello {\\pos(400,570"), "sub.ass", 90);
  assert.match(vtt, /Hello/);
  assert.doesNotMatch(vtt, /pos|[{}\\]/);
});

test("nested braces are stripped by the repeated pass", () => {
  assert.equal(stripAssTags("{\\a{\\b}}Hello"), "Hello");
  assert.equal(stripAssTags("A {\\i1}B{\\i0} C"), "A B C");
});

test("stray closing braces left over from a broken tag are removed", () => {
  assert.equal(stripAssTags("Hello} world"), "Hello world");
  assert.equal(stripAssTags("Hello {world"), "Hello ");
});

test("backslash commands outside braces are stripped, \\N stays a break", () => {
  assert.equal(stripAssTags("\\pos(400,570)Hello"), "Hello");
  assert.equal(stripAssTags("Hello\\an8 world"), "Hello world");
  assert.equal(stripAssTags("Line one\\NLine two"), "Line one\nLine two");
  assert.equal(stripAssTags("A\\hB"), "A B");
  assert.equal(stripAssTags("{\\k100}Ka{\\k50}ra"), "Kara");
  assert.equal(stripAssTags("\\move(10,20,30,40,0,500)Hi"), "Hi");
  assert.equal(stripAssTags("\\t(0,500,\\fscx120)Hi"), "Hi");
});

test("drawing runs (\\p1 ... \\p0) are removed, not shown as text", () => {
  assert.equal(stripAssTags("{\\p1}m 0 0 l 100 0 l 100 100{\\p0}"), "");
  assert.equal(stripAssTags("\\p1m 0 0 l 10 10\\p0Hello"), "Hello");
});

test("font tags are stripped; <i> stays (valid VTT formatting)", () => {
  assert.equal(stripAssTags('<font color="#ff0000">Hello</font>'), "Hello");
  assert.equal(stripAssTags("<i>Hello</i>"), "<i>Hello</i>");
});

test("SRT cue text is stripped too (was passed through raw)", () => {
  const vtt = convertSubtitle(SRT("{\\an8}Hello world"), "sub.srt", 90);
  assert.match(vtt, /Hello world/);
  assert.doesNotMatch(vtt, /\{|\}/);
  const vtt2 = convertSubtitle(SRT('<font color="red">Hi</font>'), "sub.srt", 90);
  assert.match(vtt2, /Hi/);
  assert.doesNotMatch(vtt2, /font/);
});

test("SRT cues that are only markup are dropped, plain cues kept", () => {
  const vtt = convertSubtitle(
    `1\n00:00:01,000 --> 00:00:02,000\n{\\an8}\n\n2\n00:00:03,000 --> 00:00:04,000\nReal line\n`,
    "sub.srt", 90);
  assert.match(vtt, /Real line/);
  assert.equal((vtt.match(/-->/g) || []).length, 1);
});

test("VTT pass-through strips ASS markup from cue text only", () => {
  const src = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n{\\an8}Hello world\n";
  const vtt = convertSubtitle(src, "sub.vtt", 90);
  assert.match(vtt, /Hello world/);
  assert.doesNotMatch(vtt, /an8|[{}\\]/);
  assert.match(vtt, /line:80%/); // capped above the player bar
});

test("VTT STYLE blocks are left alone (their braces are CSS, not ASS)", () => {
  const src = "WEBVTT\n\nSTYLE\n::cue { color: lime; }\n\n00:00:01.000 --> 00:00:03.000\nHello\n";
  const vtt = convertSubtitle(src, "sub.vtt", 90);
  assert.match(vtt, /::cue \{ color: lime; \}/);
  assert.match(vtt, /Hello/);
});

test("VTT cue identifiers and existing line: settings survive", () => {
  const src = "WEBVTT\n\ncue-1\n00:00:01.000 --> 00:00:03.000 line:20%\nHello\n";
  const vtt = convertSubtitle(src, "sub.vtt", 90);
  assert.match(vtt, /cue-1/);
  assert.match(vtt, /line:20%/);
  assert.doesNotMatch(vtt, /line:80%/);
});

test("VTT <v> voice tags are kept (real VTT, not leakage)", () => {
  const src = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Luffy>I'm going to be King!</v>\n";
  const vtt = convertSubtitle(src, "sub.vtt", 90);
  assert.match(vtt, /<v Luffy>/);
});

test("subtitle URL with ?query after the extension still converts as ASS", () => {
  const vtt = convertSubtitle(dlg("{\\an8}Hello"), "sub.ass?token=abc", 90);
  assert.match(vtt, /Hello/);
  assert.doesNotMatch(vtt, /an8/);
});

test("empty / markup-only input yields no cues, never throws", () => {
  assert.equal(stripAssTags(null), "");
  assert.equal(stripAssTags(""), "");
  assert.equal(convertSubtitle("", "sub.ass", 90), "WEBVTT\n\n");
  assert.equal(convertSubtitle(dlg("{\\an8}"), "sub.ass", 90), "WEBVTT\n\n");
});

test("hexToRgba handles 3/6-digit hex and falls back to black", () => {
  assert.equal(hexToRgba("#ff0000", "0.50"), "rgba(255,0,0,0.50)");
  assert.equal(hexToRgba("#fff", "1"), "rgba(255,255,255,1)");
  assert.equal(hexToRgba("not-a-color", "0.65"), "rgba(0,0,0,0.65)");
  assert.equal(hexToRgba(undefined, "0.65"), "rgba(0,0,0,0.65)");
});

test("subStyleSummary reads '100% · White' for defaults", () => {
  assert.equal(subStyleSummary({ size: 100, textColor: "#ffffff" }), "100% · White");
  assert.equal(subStyleSummary({ size: 125, textColor: "#ffe14d" }), "125% · Yellow");
  assert.equal(subStyleSummary({ size: 75, textColor: "#123456" }), "75% · #123456");
  assert.equal(subStyleSummary({}), "100% · White");
});

test("live cue rule uses background-color, not the background shorthand", () => {
  // WebKitGTK drops `background:` in a ::cue rule (live: no box at
  // 50% Navy / 80% Black) while the settings preview div renders the
  // same value fine — preview and live disagreed. The live rule must
  // use background-color with the same rgba value.
  const el = { textContent: "" };
  global.document = { getElementById: (id) => (id === "cueStyle" ? el : null) };
  try {
    applySubtitleStyle({ size: 100, textColor: "#ffffff", bgColor: "#16233f", bgOpacity: 50, outline: 2, outlineColor: "#000000" });
    assert.match(el.textContent, /#video::cue \{[^}]*background-color: rgba\(22,35,63,0\.50\)/);
    assert.doesNotMatch(el.textContent, /background:/);
  } finally { delete global.document; }
});

test("outlineShadow: None / Thin / Normal are unchanged (locked)", () => {
  assert.equal(outlineShadow("#000000", 0), "none");
  assert.equal(outlineShadow("#000000", 1),
    "-0.060em -0.060em 0 #000000, 0.060em -0.060em 0 #000000, " +
    "-0.060em 0.060em 0 #000000, 0.060em 0.060em 0 #000000, 0 0 0.090em rgba(0,0,0,.8)");
  assert.equal(outlineShadow("#000000", 2),
    "-0.120em -0.120em 0 #000000, 0.120em -0.120em 0 #000000, " +
    "-0.120em 0.120em 0 #000000, 0.120em 0.120em 0 #000000, " +
    "-0.240em -0.240em 0 #000000, 0.240em -0.240em 0 #000000, " +
    "-0.240em 0.240em 0 #000000, 0.240em 0.240em 0 #000000, 0 0 0.180em rgba(0,0,0,.8)");
});

test("outlineShadow: Thick (4dp) has no ghost offsets — max 0.12em", () => {
  // The old 4dp rings reached 0.96em offsets: readable duplicate
  // lines of the same cue on screen. A bold outline needs only a
  // small displacement, so no offset here may exceed 0.12em.
  const s = outlineShadow("#000000", 4);
  const nums = [...s.matchAll(/(-?[\d.]+)em/g)].map((m) => Math.abs(Number(m[1])));
  assert.ok(nums.length > 0);
  assert.ok(Math.max(...nums) <= 0.12, `max offset ${Math.max(...nums)}em in: ${s}`);
  // 8-direction ring present at the outer radius (cardinals included).
  assert.match(s, /-0\.120em 0 0 #000000/);
  assert.match(s, /0 -0\.120em 0 #000000/);
  // Still a real (bolder) outline: more layers than Normal.
  assert.ok(s.split(",").length > outlineShadow("#000000", 2).split(",").length);
});

test("outlineShadow: 3dp caps at 0.09em", () => {
  const s = outlineShadow("#000000", 3);
  const nums = [...s.matchAll(/(-?[\d.]+)em/g)].map((m) => Math.abs(Number(m[1])));
  assert.equal(Math.max(...nums), 0.09);
});
