/* Unit tests for aspectModes (src/aspectModes.js) — v0.5.5 RVX
 * aspect modes. Run: node --test src/aspectModes.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const { MODES, normalizeAspectMode, nextAspectMode, aspectModeLabel, aspectModeToast } =
  require("./aspectModes.js");

test("cycle order: Fit -> Stretch -> Crop -> presets -> Fit", () => {
  assert.deepEqual(MODES.map((m) => m.id),
    ["fit", "stretch", "crop", "16:10", "16:9", "4:3", "21:9", "1:1", "5:4"]);
  assert.equal(nextAspectMode("fit"), "stretch");
  assert.equal(nextAspectMode("stretch"), "crop");
  assert.equal(nextAspectMode("crop"), "16:10");
  assert.equal(nextAspectMode("5:4"), "fit");
  assert.equal(nextAspectMode("bogus"), "stretch"); // bogus normalizes to Fit first
});

test("normalize: saved mode wins, old non-default preset kept, else Fit", () => {
  assert.equal(normalizeAspectMode("crop", "21:9"), "crop");
  assert.equal(normalizeAspectMode(undefined, "21:9"), "21:9");
  assert.equal(normalizeAspectMode(undefined, "16:10"), "fit"); // old default -> Fit
  assert.equal(normalizeAspectMode(undefined, undefined), "fit");
  assert.equal(normalizeAspectMode("nope", "nope"), "fit");
});

test("labels: Crop is always labelled as cutting edges", () => {
  assert.equal(aspectModeLabel("fit"), "Fit");
  assert.equal(aspectModeLabel("crop"), "Crop");
  assert.equal(aspectModeToast("crop"), "Aspect: Crop (edges cut)");
  assert.equal(aspectModeToast("fit"), "Aspect: Fit");
  assert.equal(aspectModeToast("21:9"), "Aspect: 21:9");
  const crop = MODES.find((m) => m.id === "crop");
  assert.match(crop.desc, /edges cut/);
});
