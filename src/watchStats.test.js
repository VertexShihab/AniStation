/* Unit tests for watchStats (src/watchStats.js).
 * Run: node --test src/watchStats.test.js
 * The stats are computed from local data the app already stores:
 * as_watched_<id> (episode numbers), as_prog_<id>_<ep> (resume
 * seconds, reset to 0 on finish) and as_history durations (minutes
 * per episode). No new tracking store exists. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { computeWatchStats, formatWatchHours, readWatchStats } = require("./watchStats.js");

test("empty data -> 0 episodes, 0 seconds", () => {
  assert.deepEqual(computeWatchStats({}), { episodes: 0, seconds: 0 });
  assert.deepEqual(computeWatchStats({ watched: {}, progress: {}, durations: {} }), { episodes: 0, seconds: 0 });
});

test("watched episodes with known length, no progress -> full length each", () => {
  const s = computeWatchStats({
    watched: { 1: [1, 2], 2: [1] },
    progress: {},
    durations: { 1: 24, 2: 23 },
  });
  assert.equal(s.episodes, 3);
  assert.equal(s.seconds, 24 * 60 * 2 + 23 * 60);
});

test("partial progress counts seconds only, never full length on top", () => {
  const s = computeWatchStats({
    watched: { 1: [1] },
    progress: { "1_1": 600 },
    durations: { 1: 24 },
  });
  assert.equal(s.episodes, 1);
  assert.equal(s.seconds, 600);
});

test("finished episode (progress reset to 0) -> full length", () => {
  const s = computeWatchStats({
    watched: { 1: [1, 2] },
    progress: { "1_1": 0, "1_2": 0 },
    durations: { 1: 24 },
  });
  assert.equal(s.episodes, 2);
  assert.equal(s.seconds, 24 * 60 * 2);
});

test("progress for an episode not in the watched list still counts", () => {
  const s = computeWatchStats({
    watched: {},
    progress: { "7_3": 900 },
    durations: {},
  });
  assert.equal(s.episodes, 0);
  assert.equal(s.seconds, 900);
});

test("watched episode with unknown length counts as an episode, 0 hours", () => {
  const s = computeWatchStats({
    watched: { 9: [1, 2, 3] },
    progress: {},
    durations: {},
  });
  assert.equal(s.episodes, 3);
  assert.equal(s.seconds, 0);
});

test("duplicate episode numbers in one watched list count once", () => {
  const s = computeWatchStats({
    watched: { 1: [1, 1, 2] },
    progress: {},
    durations: { 1: 24 },
  });
  assert.equal(s.episodes, 2);
  assert.equal(s.seconds, 24 * 60 * 2);
});

test("malformed values are ignored, never crash or inflate", () => {
  const s = computeWatchStats({
    watched: { 1: "not-an-array", 2: [1] },
    progress: { "2_1": "junk", "2_2": -50, "2_3": null },
    durations: { 2: "junk" },
  });
  assert.equal(s.episodes, 1);
  assert.equal(s.seconds, 0);
});

test("readWatchStats parses real localStorage keys", () => {
  const raw = {
    as_watched_101: JSON.stringify([1, 2]),
    as_watched_202: JSON.stringify([1]),
    as_prog_101_1: JSON.stringify(0),
    as_prog_101_2: JSON.stringify(300),
    as_prog_303_1: JSON.stringify(1200),
    as_settings: JSON.stringify({ appearance: "dark" }),
    as_prog_bogus: JSON.stringify(5),
  };
  const fakeStore = { get(k, d) { try { const v = raw[k]; return v ? JSON.parse(v) : d; } catch { return d; } } };
  const s = readWatchStats(fakeStore, Object.keys(raw), [
    { anilistId: 101, duration: 24 },
    { anilistId: 202, duration: 12 },
  ]);
  // ep 101_1 finished (progress 0) -> 24 min; ep 101_2 partial -> 300s;
  // ep 202_1 finished -> 12 min; ep 303_1 progress only -> 1200s.
  assert.equal(s.episodes, 3);
  assert.equal(s.seconds, 24 * 60 + 300 + 12 * 60 + 1200);
});

test("formatWatchHours", () => {
  assert.equal(formatWatchHours(0), "0 min");
  assert.equal(formatWatchHours(30), "Less than a minute");
  assert.equal(formatWatchHours(90), "2 min");
  assert.equal(formatWatchHours(2700), "45 min");
  assert.equal(formatWatchHours(3600), "1 hour");
  assert.equal(formatWatchHours(5400), "1.5 hours");
  assert.equal(formatWatchHours(7200), "2 hours");
  assert.equal(formatWatchHours(90061), "25 hours");
});
