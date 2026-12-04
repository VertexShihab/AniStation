/* Unit tests for sortEpisodes (src/episodeSort.js).
 * Run: node --test src/episodeSort.test.js
 * These are the cases the v0.5.3 "Newest first" toggle was specified
 * against: the sort only reorders what the range picker / episode
 * search already selected — it never changes which episodes are
 * visible, and it never mutates the caller's array. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { sortEpisodes } = require("./episodeSort.js");

test("One Piece range 1-99, newest first -> 99 down to 1", () => {
  const asc = [];
  for (let ep = 1; ep <= 99; ep++) asc.push(ep);
  const out = sortEpisodes(asc, true);
  assert.equal(out.length, 99);
  assert.equal(out[0], 99);
  assert.equal(out[98], 1);
  // the input is untouched: a re-render must never flip stored order
  assert.equal(asc[0], 1);
  assert.equal(asc[98], 99);
});

test("oldest first returns the input order (a copy)", () => {
  const asc = [1, 2, 3];
  const out = sortEpisodes(asc, false);
  assert.deepEqual(out, [1, 2, 3]);
  assert.notEqual(out, asc);
});

test("search matches reverse too: '11' across 1180 eps, newest first", () => {
  const matches = [];
  for (let ep = 1; ep <= 1180; ep++) if (String(ep).includes("11")) matches.push(ep);
  const out = sortEpisodes(matches, true);
  // 1180 itself contains "11", so it is the newest match — then
  // 1179, 1178 ... down to 11, the oldest match.
  assert.equal(out[0], 1180);
  assert.equal(out[out.length - 1], 11);
  assert.equal(out.length, matches.length);
});

test("a later range reverses inside the range, never across ranges", () => {
  const range = [];
  for (let ep = 1100; ep <= 1180; ep++) range.push(ep);
  const out = sortEpisodes(range, true);
  assert.equal(out[0], 1180);
  assert.equal(out[out.length - 1], 1100);
});

test("empty input -> empty list, either order", () => {
  assert.deepEqual(sortEpisodes([], true), []);
  assert.deepEqual(sortEpisodes([], false), []);
  assert.deepEqual(sortEpisodes(null, true), []);
});
