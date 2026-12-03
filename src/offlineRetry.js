/* AniStation v0.5.2 — offline auto-retry backoff.
 * Pure functions, no DOM, no app state: given how many retries have
 * already failed, how long to wait before the next attempt.
 *
 * Delays (AniFam round 14 port): 5s, 10s, 15s, 20s, then 30s forever
 * (capped — the loop never backs off past 30s and never stops on its
 * own; it ends when a fetch succeeds or the page reloads).
 * `attempt` is 0-based (0 = the wait after the first failure).
 * formatCountdown renders the remaining wait for the "Retrying in
 * Ns…" line (whole seconds, rounded up so it never shows 0s while
 * a retry is still pending). */
const OFFLINE_RETRY_DELAYS_MS = [5000, 10000, 15000, 20000, 30000];

function retryDelayMs(attempt) {
  const a = Math.max(0, Math.floor(Number(attempt) || 0));
  return OFFLINE_RETRY_DELAYS_MS[Math.min(a, OFFLINE_RETRY_DELAYS_MS.length - 1)];
}

function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${s}s`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { retryDelayMs, formatCountdown, OFFLINE_RETRY_DELAYS_MS };
}
if (typeof window !== "undefined") {
  window.OfflineRetry = { retryDelayMs, formatCountdown, OFFLINE_RETRY_DELAYS_MS };
}
