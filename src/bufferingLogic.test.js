const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("./bufferingLogic.js");

test("hlsBufferConfig: deep VOD buffer, byte cap clears it", () => {
  const c = B.hlsBufferConfig({ startPosition: 42 });
  assert.equal(c.maxBufferLength, 120);
  assert.equal(c.maxMaxBufferLength, 240);
  // 120 s at ~7 Mbps ≈ 105 MB — the byte cap must not undercut it
  assert.ok(c.maxBufferSize >= 120 * 1000 * 1000);
  assert.equal(c.backBufferLength, 90);
  assert.equal(c.startFragPrefetch, true);
  assert.equal(c.startPosition, 42);
  assert.equal(c.fragLoadingTimeOut, 30000);
  assert.equal(c.fragLoadingMaxRetry, 6);
  assert.equal(c.abrBandWidthFactor, 0.9);
  assert.equal(c.abrBandWidthUpFactor, 0.75);
  // no live-only keys leak into VOD config
  assert.equal(c.liveSyncDuration, undefined);
  assert.equal(c.maxLiveSyncPlaybackRate, undefined);
});

test("hlsBufferConfig: offline is shallower, startPosition defaults -1", () => {
  const c = B.hlsBufferConfig({ offline: true });
  assert.equal(c.maxBufferLength, 60);
  assert.equal(c.startPosition, -1);
});

test("bufferAhead finds the containing range, 0 in a gap", () => {
  const ranges = [[0, 30], [60, 90]];
  assert.equal(B.bufferAhead(ranges, 10), 20);
  assert.equal(B.bufferAhead(ranges, 45), 0);
  assert.equal(B.bufferAhead(ranges, 89.5), 0.5);
  assert.equal(B.bufferAhead([], 0), 0);
  assert.equal(B.bufferAhead(null, 0), 0);
});

test("clampRate keeps user speed in 0.25–4, junk becomes 1", () => {
  assert.equal(B.clampRate(1.5), 1.5);
  assert.equal(B.clampRate(10), 4);
  assert.equal(B.clampRate(0.1), 0.25);
  assert.equal(B.clampRate(NaN), 1);
  assert.equal(B.clampRate(undefined), 1);
});

test("nextServerToTry skips tried servers", () => {
  assert.equal(B.nextServerToTry(["mimi", "shiro", "kuro"], ["mimi"]), "shiro");
  assert.equal(B.nextServerToTry(["mimi"], ["mimi"]), null);
  assert.equal(B.nextServerToTry([], []), null);
});

const playing = (t, ahead = 5) => ({
  currentTime: t, bufferAhead: ahead, paused: false, ended: false,
  seeking: false, hasStarted: true,
});

test("stall ladder: cap -> reload -> failover -> error, spaced", () => {
  const st = B.createStallState();
  assert.equal(B.sampleStall(st, playing(100), 0), "none");
  assert.equal(B.sampleStall(st, playing(100), 4000), "none");
  assert.equal(B.sampleStall(st, playing(100), 8000), "cap-level");
  // next rung only after 12 s more frozen
  assert.equal(B.sampleStall(st, playing(100), 16000), "none");
  assert.equal(B.sampleStall(st, playing(100), 20000), "reload");
  assert.equal(B.sampleStall(st, playing(100), 32000), "failover");
  assert.equal(B.sampleStall(st, playing(100), 44000), "error");
});

test("advancing playhead never trips, even with thin buffer", () => {
  const st = B.createStallState();
  for (let i = 0; i <= 30; i++) {
    assert.equal(B.sampleStall(st, playing(100 + i * 2, 1), i * 2000), "none");
  }
  assert.equal(st.trips, 0);
});

test("paused/seeking samples never trip and reset the clock", () => {
  const st = B.createStallState();
  B.sampleStall(st, playing(100), 0);
  assert.equal(B.sampleStall(st, { ...playing(100), paused: true }, 60000), "none");
  assert.equal(B.sampleStall(st, playing(100), 64000), "none");
  assert.equal(B.sampleStall(st, { ...playing(100), seeking: true }, 120000), "none");
});

test("startup: buffer growth is progress, 20 s flat is a trip", () => {
  const st = B.createStallState();
  const boot = (ahead) => ({
    currentTime: 0, bufferAhead: ahead, paused: false, ended: false,
    seeking: false, hasStarted: false,
  });
  assert.equal(B.sampleStall(st, boot(0), 0), "none");
  assert.equal(B.sampleStall(st, boot(8), 10000), "none");
  assert.equal(B.sampleStall(st, boot(16), 20000), "none");
  assert.equal(B.sampleStall(st, boot(16), 38000), "none");
  assert.equal(B.sampleStall(st, boot(16), 40000), "cap-level");
});

test("healthy buffer lifts the cap and resets trips", () => {
  const st = B.createStallState();
  B.sampleStall(st, playing(100), 0);
  assert.equal(B.sampleStall(st, playing(100), 8000), "cap-level");
  st.capped = true;
  // playback recovers with a deep buffer
  let action = "none";
  for (let i = 1; i <= 20; i++) {
    action = B.sampleStall(st, playing(100 + i * 2, 40), 8000 + i * 2000);
    if (action !== "none") break;
  }
  assert.equal(action, "lift-cap");
  assert.equal(st.trips, 0);
  assert.equal(st.capped, false);
});

test("recovery then a new stall starts the ladder from cap again", () => {
  const st = B.createStallState();
  B.sampleStall(st, playing(0), 0);
  assert.equal(B.sampleStall(st, playing(0), 8000), "cap-level");
  for (let i = 1; i <= 20; i++) B.sampleStall(st, playing(i * 2, 40), 8000 + i * 2000);
  const t = 8000 + 21 * 2000;
  B.sampleStall(st, playing(42, 2), t);
  assert.equal(B.sampleStall(st, playing(42, 2), t + 8000), "cap-level");
});
