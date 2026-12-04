/* Unit tests for playbackHelpers (src/playbackHelpers.js) — the v0.5.3
 * resume + prefetch-server rules. Run: node --test src/playbackHelpers.test.js
 * The BLEACH ep1 repro case: ~95% through a 24-min episode
 * (resume 1368s, duration 1440s) must count as a valid resume. */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isValidResume,
  resumeStartPosition,
  timeRangesToArray,
  hasBufferedData,
  bufferedContains,
  isBufferAppendError,
  pickPrefetchServer,
} = require("./playbackHelpers.js");

/* Fake TimeRanges for timeRangesToArray (same shape video.buffered has). */
function fakeRanges(pairs) {
  return {
    length: pairs.length,
    start: (i) => pairs[i][0],
    end: (i) => pairs[i][1],
  };
}

test("isValidResume: BLEACH ep1 repro — 1368s of 1440s (~95%) is valid", () => {
  assert.equal(isValidResume(1368, 1440), true);
});

test("isValidResume: rejects <=10s, 0, NaN, and the last 30s", () => {
  assert.equal(isValidResume(0, 1440), false);
  assert.equal(isValidResume(10, 1440), false);
  assert.equal(isValidResume(11, 1440), true);
  assert.equal(isValidResume(NaN, 1440), false);
  assert.equal(isValidResume(1368, NaN), false);
  assert.equal(isValidResume(1368, 0), false);
  assert.equal(isValidResume(1410, 1440), false); // exactly duration - 30
  assert.equal(isValidResume(1409, 1440), true);
  assert.equal(isValidResume(1439, 1440), false);
});

test("resumeStartPosition: resume position, else hls.js default -1", () => {
  assert.equal(resumeStartPosition(1368), 1368);
  assert.equal(resumeStartPosition(11), 11);
  assert.equal(resumeStartPosition(10), -1);
  assert.equal(resumeStartPosition(0), -1);
  assert.equal(resumeStartPosition(-5), -1);
});

test("timeRangesToArray: converts TimeRanges, empty stays empty", () => {
  assert.deepEqual(timeRangesToArray(fakeRanges([[0, 5], [100, 120]])), [[0, 5], [100, 120]]);
  assert.deepEqual(timeRangesToArray(fakeRanges([])), []);
  assert.deepEqual(timeRangesToArray(null), []);
  assert.deepEqual(timeRangesToArray(undefined), []);
});

test("hasBufferedData: false until a real fragment is buffered", () => {
  assert.equal(hasBufferedData([]), false);
  assert.equal(hasBufferedData([[0, 0]]), false);
  assert.equal(hasBufferedData([[0, 0.1]]), false); // sliver, not a fragment
  assert.equal(hasBufferedData([[0, 1]]), true);
  assert.equal(hasBufferedData([[0, 0], [100, 106]]), true);
});

test("bufferedContains: target inside a range, with margin", () => {
  const ranges = [[0, 5], [100, 120]];
  assert.equal(bufferedContains(ranges, 3), true);
  assert.equal(bufferedContains(ranges, 100), true);
  assert.equal(bufferedContains(ranges, 50), false);
  assert.equal(bufferedContains(ranges, 122, 2), true); // 120 end + 2s margin
  assert.equal(bufferedContains(ranges, 122, 0), false);
  assert.equal(bufferedContains([], 3), false);
});

test("isBufferAppendError: only the append detail triggers a reload", () => {
  assert.equal(isBufferAppendError("bufferAppendError"), true);
  assert.equal(isBufferAppendError("bufferStalledError"), false);
  assert.equal(isBufferAppendError("fragLoadError"), false);
  assert.equal(isBufferAppendError(undefined), false);
  assert.equal(isBufferAppendError(null), false);
});

const LIST = [
  { id: "mimi", default: true },
  { id: "shiro" },
  { id: "punch" },
];

test("pickPrefetchServer: saved per-anime server wins over API default", () => {
  assert.equal(
    pickPrefetchServer(LIST, { savedServer: "shiro", defaultServer: "auto" }),
    "shiro",
  );
});

test("pickPrefetchServer: saved server not in the list is skipped, not forced", () => {
  assert.equal(
    pickPrefetchServer(LIST, { savedServer: "kuro", defaultServer: "auto" }),
    "mimi", // falls through to the API-flagged default
  );
  assert.equal(pickPrefetchServer([{ id: "shiro" }], { savedServer: "kuro" }), "shiro");
});

test("pickPrefetchServer: global default beats the API default, loses to saved", () => {
  assert.equal(
    pickPrefetchServer(LIST, { savedServer: null, defaultServer: "punch" }),
    "punch",
  );
  assert.equal(
    pickPrefetchServer(LIST, { savedServer: "shiro", defaultServer: "punch" }),
    "shiro",
  );
  assert.equal(
    pickPrefetchServer(LIST, { savedServer: null, defaultServer: "auto" }),
    "mimi",
  );
});

test("pickPrefetchServer: no flags -> API default, then first, then null", () => {
  assert.equal(pickPrefetchServer([{ id: "shiro" }, { id: "punch" }], {}), "shiro");
  assert.equal(
    pickPrefetchServer([{ id: "shiro" }, { id: "punch" }], { preferMimi: true }),
    "shiro", // no mimi in the list — preferMimi cannot invent one
  );
  assert.equal(
    pickPrefetchServer([{ id: "shiro" }, { id: "mimi" }], { preferMimi: true }),
    "mimi", // nothing else picked, experiment puts mimi first
  );
  assert.equal(pickPrefetchServer([], {}), null);
  assert.equal(pickPrefetchServer(null, {}), null);
});
