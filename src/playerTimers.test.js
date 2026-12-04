/* Unit tests for playerTimers (src/playerTimers.js).
 * Run: node --test src/playerTimers.test.js
 * Covers the v0.5.3 Auto Next countdown + sleep timer numbers and
 * labels: the countdown ticks 5 -> 0, the sleep label counts down,
 * and the next-episode check stays silent on the last episode. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AUTO_NEXT_SECONDS, SLEEP_OPTIONS, sleepRemainingMin, sleepLabel, tickCountdown, hasNextEpisode, autoNextSeconds } = require("./playerTimers.js");

test("countdown starts at 5s and ticks down to 0", () => {
  assert.equal(AUTO_NEXT_SECONDS, 5);
  let left = AUTO_NEXT_SECONDS;
  const seen = [];
  while (left > 0) { left = tickCountdown(left); seen.push(left); }
  assert.deepEqual(seen, [4, 3, 2, 1, 0]);
});

test("countdown never goes below 0", () => {
  assert.equal(tickCountdown(0), 0);
  assert.equal(tickCountdown(-3), 0);
});

test("sleep options shipped in the UI are only 15/30/60", () => {
  assert.deepEqual(SLEEP_OPTIONS, [15, 30, 60]);
});

test("sleep label: no timer -> Off", () => {
  assert.equal(sleepLabel(0, 0, Date.now()), "Off");
});

test("sleep label: just set -> the full minutes", () => {
  const now = 1_000_000;
  assert.equal(sleepLabel(15, now + 15 * 60000, now), "15 min");
  assert.equal(sleepLabel(60, now + 60 * 60000, now), "60 min");
});

test("sleep label: time passed -> minutes left", () => {
  const now = 1_000_000;
  // 90s into a 15 min timer: 13.5 min left, shown as 14.
  assert.equal(sleepLabel(15, now + 15 * 60000, now + 90 * 1000), "14 min left");
  assert.equal(sleepRemainingMin(15, now + 15 * 60000, now + 90 * 1000), 14);
});

test("sleep label: expired -> Off", () => {
  const now = 1_000_000;
  assert.equal(sleepLabel(15, now + 15 * 60000, now + 15 * 60000), "Off");
  assert.equal(sleepLabel(15, now + 15 * 60000, now + 16 * 60000), "Off");
  assert.equal(sleepRemainingMin(15, now + 15 * 60000, now + 16 * 60000), 0);
});

test("next episode exists except on the last episode", () => {
  assert.equal(hasNextEpisode(3, 12), true);
  assert.equal(hasNextEpisode(11, 12), true);
  assert.equal(hasNextEpisode(12, 12), false);
  assert.equal(hasNextEpisode(1, 1), false);
  assert.equal(hasNextEpisode(5, undefined), false);
});

test("autoNext test hook: longer countdown only for valid values", () => {
  // Hidden hook (as_autonext_test_seconds): automation sets it to
  // e.g. 30 so Cancel can be clicked mid-countdown. The shipped UI
  // always counts down from 5s — anything invalid falls back to 5.
  assert.equal(autoNextSeconds(30), 30);
  assert.equal(autoNextSeconds("30"), 30);
  assert.equal(autoNextSeconds(300), 300);
  assert.equal(autoNextSeconds(5), 5); // not longer than shipped
  assert.equal(autoNextSeconds(2), 5);
  assert.equal(autoNextSeconds(301), 5);
  assert.equal(autoNextSeconds(0), 5);
  assert.equal(autoNextSeconds(undefined), 5);
  assert.equal(autoNextSeconds("garbage"), 5);
  assert.equal(AUTO_NEXT_SECONDS, 5); // shipped UI unchanged
});
