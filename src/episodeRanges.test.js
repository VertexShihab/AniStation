/* Unit tests for episodeRanges (src/episodeRanges.js).
 * Run: node --test src/episodeRanges.test.js
 * These are the cases the v0.5.0 range picker was specified against:
 * chunk boundaries are fixed (first 1-99, then 100-wide), the last
 * chunk ends at the real episode count, so new episodes grow the
 * list automatically. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { episodeRanges } = require("./episodeRanges.js");

test("One Piece: 1180 episodes -> 12 ranges, last 1100-1180", () => {
  const r = episodeRanges(1180);
  assert.equal(r.length, 12);
  assert.deepEqual(r[0], { start: 1, end: 99, label: "1-99" });
  assert.deepEqual(r[1], { start: 100, end: 199, label: "100-199" });
  assert.deepEqual(r[11], { start: 1100, end: 1180, label: "1100-1180" });
});

test("short anime: 12 episodes -> one range 1-12", () => {
  assert.deepEqual(episodeRanges(12), [{ start: 1, end: 12, label: "1-12" }]);
});

test("new episodes grow the list: 1250 -> last range 1200-1250", () => {
  const r = episodeRanges(1250);
  assert.equal(r.length, 13);
  assert.deepEqual(r[12], { start: 1200, end: 1250, label: "1200-1250" });
});

test("boundary: 100 episodes -> 1-99 and 100-100", () => {
  assert.deepEqual(episodeRanges(100), [
    { start: 1, end: 99, label: "1-99" },
    { start: 100, end: 100, label: "100-100" },
  ]);
});

test("boundaries: 99 -> one range, 199 -> two ranges, 1 -> 1-1", () => {
  assert.deepEqual(episodeRanges(99), [{ start: 1, end: 99, label: "1-99" }]);
  assert.deepEqual(episodeRanges(199), [
    { start: 1, end: 99, label: "1-99" },
    { start: 100, end: 199, label: "100-199" },
  ]);
  assert.deepEqual(episodeRanges(1), [{ start: 1, end: 1, label: "1-1" }]);
});

test("no episodes -> empty list", () => {
  assert.deepEqual(episodeRanges(0), []);
  assert.deepEqual(episodeRanges(-5), []);
});
