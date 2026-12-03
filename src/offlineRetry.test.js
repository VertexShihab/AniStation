/* Tests for offlineRetry.js — the v0.5.2 offline auto-retry backoff.
 * Run with: node --test src/offlineRetry.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const { retryDelayMs, formatCountdown, OFFLINE_RETRY_DELAYS_MS } = require("./offlineRetry.js");

test("backoff steps 5/10/15/20/30 seconds, then caps at 30s", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 10, 100].map(retryDelayMs),
    [5000, 10000, 15000, 20000, 30000, 30000, 30000, 30000, 30000],
  );
  assert.equal(OFFLINE_RETRY_DELAYS_MS.length, 5);
});

test("negative and non-numeric attempts fall back to the first delay", () => {
  assert.equal(retryDelayMs(-1), 5000);
  assert.equal(retryDelayMs("nope"), 5000);
  assert.equal(retryDelayMs(undefined), 5000);
});

test("countdown rounds up and never shows 0s while waiting", () => {
  assert.equal(formatCountdown(5000), "5s");
  assert.equal(formatCountdown(4999), "5s");
  assert.equal(formatCountdown(1001), "2s");
  assert.equal(formatCountdown(0), "0s");
  assert.equal(formatCountdown(-50), "0s");
});
