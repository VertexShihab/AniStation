/* AniStation v0.5.5 — buffering logic (pure functions, no DOM).
 * Sportzfy/VertexTV buffering findings applied to VOD (see
 * football/krira-tv/krira-desktop/BUFFERING-DIAGNOSIS.md):
 *  - upstream per-connection throttling/jitter is the top cause, so
 *    the forward buffer is deep (VOD has no live edge to chase);
 *  - a stall must never be "recovered" by discarding in-flight
 *    fragments (the v0.3.2 lesson: startLoad/re-sync kicks aborted
 *    92%-downloaded fragments and made stalls worse) — the ladder
 *    below caps quality first, reloads only after ~20 s frozen,
 *    then fails over to the next server;
 *  - playback speed is the user's (VLC keys 0.25–4x): the VertexTV
 *    1x lock is live-only (never speed up to chase the live edge),
 *    so here the equivalent guarantee is that the chosen rate
 *    survives seeks, stall reloads and server failover. */
function hlsBufferConfig(opts) {
  const o = opts || {};
  const offline = !!o.offline;
  return {
    // Deep forward buffer absorbs per-connection jitter dips: a dip
    // segment arriving at 1/3 speed drains ~2/3 of its duration from
    // the cushion instead of rebuffering. 120 s at ~7 Mbps is
    // ~105 MB, so maxBufferSize must clear it or the byte cap (hls.js
    // default 60 MB) silently limits the buffer to ~70 s.
    maxBufferLength: offline ? 60 : 120,
    maxMaxBufferLength: offline ? 120 : 240,
    maxBufferSize: (offline ? 90 : 150) * 1000 * 1000,
    // Keep 90 s behind the playhead so a short seek back replays from
    // memory instead of refetching segments.
    backBufferLength: 90,
    startFragPrefetch: true,
    startPosition: o.startPosition == null ? -1 : o.startPosition,
    // ABR headroom factors from VertexTV: only climb when measured
    // throughput clears the next level with margin, so jitter does
    // not bounce quality (and stall) at the top rendition.
    abrBandWidthFactor: 0.9,
    abrBandWidthUpFactor: 0.75,
    // Fragment timeout: AniStation segments are ~8 s / ~6 MB, so a
    // fragment dripping through a jitter dip can legitimately take
    // >20 s (hls.js default) — aborting it discards nearly-complete
    // work (BUFFERING-DIAGNOSIS addendum). 30 s lets it finish; a
    // truly hung fetch still fails and retries (6 tries, backoff).
    fragLoadingTimeOut: 30000,
    fragLoadingMaxRetry: 6,
    fragLoadingRetryDelay: 1000,
    fragLoadingMaxRetryTimeout: 64000,
    manifestLoadingTimeOut: 15000,
    manifestLoadingMaxRetry: 4,
    levelLoadingTimeOut: 15000,
    levelLoadingMaxRetry: 4,
  };
}

/* Seconds of buffered media ahead of time t (0 when t is in a gap). */
function bufferAhead(ranges, t) {
  for (const [s, e] of ranges || []) {
    if (t >= s - 0.5 && t < e) return Math.max(0, e - t);
  }
  return 0;
}

function clampRate(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 1;
  return Math.min(4, Math.max(0.25, r));
}

/* First server id in `orderIds` that has not been tried yet. */
function nextServerToTry(orderIds, triedIds) {
  const tried = new Set(triedIds || []);
  for (const id of orderIds || []) {
    if (!tried.has(id)) return id;
  }
  return null;
}

/* Stall watchdog state machine. The player ticks every ~2 s with a
 * sample {currentTime, bufferAhead, paused, ended, seeking,
 * hasStarted} and acts on the returned action:
 *   "none"     — healthy or not applicable
 *   "cap-level"— trip 1: cap ABR one level (no seek, no loader
 *                restart: in-flight fragments keep downloading)
 *   "reload"   — trip 2 (~20 s frozen): reload same server at the
 *                saved position
 *   "failover" — trip 3: next untried server at the saved position
 *   "error"    — trip 4: give up, error overlay
 *   "lift-cap" — buffer healthy again: release the ABR cap
 * Progress is currentTime advancing once playback has started;
 * before the first frame it is the buffer growing (a slow first
 * fragment is loading, not stalling — but 20 s with no growth is).
 * State is mutated in place; createStallState() per episode open,
 * and reset lastAdvanceAt on each (re)load so a recovery gets a
 * grace window while trips are remembered across reloads. */
function createStallState() {
  return {
    lastMetric: null,
    lastAdvanceAt: null,
    lastTripAt: 0,
    trips: 0,
    capped: false,
    healthySince: null,
  };
}

const STALL_TRIP1_MS = 8000; // started, playhead frozen
const STALL_STARTUP_MS = 20000; // no first frame, buffer not growing
const STALL_NEXT_TRIP_MS = 12000; // between ladder rungs
const STALL_HEALTHY_BUFFER_S = 20;
const STALL_HEALTHY_MS = 30000;

function sampleStall(state, sample, now) {
  const s = sample || {};
  if (s.paused || s.ended || s.seeking) {
    state.lastMetric = null;
    state.lastAdvanceAt = now;
    state.healthySince = null;
    return "none";
  }
  const metric = s.hasStarted ? s.currentTime : s.bufferAhead;
  if (state.lastMetric === null || state.lastAdvanceAt === null) {
    state.lastMetric = metric;
    state.lastAdvanceAt = now;
    return "none";
  }
  if (metric > state.lastMetric + 0.25) {
    state.lastMetric = metric;
    state.lastAdvanceAt = now;
    if (s.bufferAhead >= STALL_HEALTHY_BUFFER_S) {
      if (state.healthySince === null) state.healthySince = now;
      if (now - state.healthySince >= STALL_HEALTHY_MS) {
        state.healthySince = null;
        state.trips = 0;
        if (state.capped) {
          state.capped = false;
          return "lift-cap";
        }
      }
    } else {
      state.healthySince = null;
    }
    return "none";
  }
  // Metric may legitimately move backwards on a seek the sample
  // flags missed; never let a stale high metric mask a stall.
  if (metric < state.lastMetric) state.lastMetric = metric;
  state.healthySince = null;
  const frozenFor = now - state.lastAdvanceAt;
  const firstThreshold = s.hasStarted ? STALL_TRIP1_MS : STALL_STARTUP_MS;
  const due =
    state.trips === 0
      ? frozenFor >= firstThreshold
      : now - state.lastTripAt >= STALL_NEXT_TRIP_MS &&
        frozenFor >= STALL_TRIP1_MS;
  if (!due) return "none";
  state.trips += 1;
  state.lastTripAt = now;
  if (state.trips === 1) return "cap-level";
  if (state.trips === 2) return "reload";
  if (state.trips === 3) return "failover";
  return "error";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    hlsBufferConfig,
    bufferAhead,
    clampRate,
    nextServerToTry,
    createStallState,
    sampleStall,
  };
}
if (typeof window !== "undefined") {
  window.BufferingLogic = {
    hlsBufferConfig,
    bufferAhead,
    clampRate,
    nextServerToTry,
    createStallState,
    sampleStall,
  };
}
