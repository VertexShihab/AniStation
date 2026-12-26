/* AniStation v0.5.5 — playback helpers (pure functions, no DOM, no app state).
 * Split out of player.js so the resume + prefetch rules are unit-testable.
 * Loaded in index.html before player.js; also require()-able from node tests.
 *
 * RESUME — why these exist (systematic debugging, v0.5.3 round):
 * The old resume applied the saved position as a mid-stream seek on
 * `loadedmetadata` (video.currentTime = r), right after MANIFEST_PARSED
 * had called video.play() at position 0. At that moment hls.js is still
 * appending its FIRST fragments at position 0 (startFragPrefetch even
 * fetches fragment 0 while the manifest parses), so the seek lands
 * before any data is buffered and while an append is in flight — and
 * WebKitGTK's MSE answers with bufferAppendError. A fresh episode
 * (resume 0, no seek) plays fine, and the same stream plays fine in
 * MiniBrowser (native HLS, no MSE seek race): the seek timing, not the
 * stream, is the fault. The fix is twofold:
 *   1. Start AT the resume position — hls.js `startPosition` — so no
 *      mid-stream seek is needed at all.
 *   2. Any fallback seek (native HLS path, or hls.js ignoring the
 *      start position) waits until at least one fragment is buffered
 *      (hasBufferedData), and a bufferAppendError reloads the same
 *      server AT the resume position instead of trusting
 *      recoverMediaError, which cannot fix a failed append.
 * A saved position is already upper-bounded at save time:
 * saveProgressFor() stores 0 once the position passes duration - 20,
 * so any stored resume is < duration - 20 by construction. */
function isValidResume(resumeAt, duration) {
  if (!Number.isFinite(resumeAt) || resumeAt <= 10) return false;
  if (!Number.isFinite(duration) || duration <= 0) return false;
  // Same gate the old loadedmetadata seek used: never resume into the
  // last 30s (credits / about-to-end). Matches saveProgressFor's
  // "finished" bound (duration - 20) with room to spare.
  return resumeAt < duration - 30;
}

/* hls.js startPosition for a load: the saved position when there is
 * one worth resuming to, else -1 (hls.js default: start at the
 * beginning). Duration is not known yet at Hls construction time,
 * so this uses only the >10s floor — the upper bound is the save-time
 * guarantee above, and maybeResumeSeek in player.js re-validates
 * against the real duration before any explicit seek. */
function resumeStartPosition(resumeAt) {
  return resumeAt > 10 ? resumeAt : -1;
}

/* TimeRanges -> plain [[start, end], ...] so the helpers below stay
 * testable with fake ranges in node (no video element needed). */
function timeRangesToArray(buffered) {
  const out = [];
  if (!buffered) return out;
  const n = buffered.length || 0;
  for (let i = 0; i < n; i++) {
    try {
      out.push([buffered.start(i), buffered.end(i)]);
    } catch {
      /* a broken range entry must not kill the resume check */
    }
  }
  return out;
}

/* True once at least one fragment has actually been appended: a
 * non-trivial buffered range exists. This is the gate for any
 * fallback resume seek — seeking with zero buffered data is what
 * trips bufferAppendError in WebKitGTK MSE. */
function hasBufferedData(ranges) {
  return (ranges || []).some(([s, e]) => Number.isFinite(e) && Number.isFinite(s) && e - s > 0.25);
}

/* True when the buffered ranges cover time t (within `margin` s).
 * Kept for callers that need "is the target itself buffered", not
 * just "is anything buffered". */
function bufferedContains(ranges, t, margin) {
  const m = margin == null ? 2 : margin;
  return (ranges || []).some(([s, e]) => s <= t + m && e >= t - m);
}

/* hls.js ErrorDetails.BUFFER_APPEND_ERROR, compared as a plain
 * string so this stays dependency-free (and testable without Hls).
 * Only this detail gets the full-reload recovery: other media
 * errors keep the recoverMediaError path in player.js. */
function isBufferAppendError(details) {
  return details === "bufferAppendError";
}

/* Prefetch server pick (v0.5.3): which server the details page warms.
 * Precedence mirrors serverOrder() in player.js exactly — the saved
 * per-anime server first, then the global default server, then the
 * API-flagged default, then (only when nothing else picked) the
 * prefer-Mimi experiment, then the first server in the list. A saved
 * server that is not in this episode's list is skipped, never forced.
 * Returns a server id, or null when the list is empty. */
function pickPrefetchServer(list, opts) {
  const servers = Array.isArray(list) ? list : [];
  if (!servers.length) return null;
  const o = opts || {};
  const ids = servers.map((s) => s.id);
  if (o.savedServer && ids.includes(o.savedServer)) return o.savedServer;
  if (o.defaultServer && o.defaultServer !== "auto" && ids.includes(o.defaultServer)) {
    return o.defaultServer;
  }
  const apiDefault = servers.find((s) => s.default);
  if (apiDefault) return apiDefault.id;
  if (o.preferMimi && ids.includes("mimi")) return "mimi";
  return servers[0].id;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    isValidResume,
    resumeStartPosition,
    timeRangesToArray,
    hasBufferedData,
    bufferedContains,
    isBufferAppendError,
    pickPrefetchServer,
  };
}
if (typeof window !== "undefined") {
  window.PlaybackHelpers = {
    isValidResume,
    resumeStartPosition,
    timeRangesToArray,
    hasBufferedData,
    bufferedContains,
    isBufferAppendError,
    pickPrefetchServer,
  };
}
