/* AniStation v0.5.3 (worker D) — player timers, pure logic.
 * Auto Next countdown (5s) + sleep timer (15/30/60 min). Kept free of
 * any DOM / video / settings access so node --test can cover it:
 * player.js owns the timers themselves and calls these helpers for
 * the numbers and labels. The UI offers ONLY 15/30/60 (plus Off);
 * any other positive minute value is a dev-only test path (see
 * Player.setSleepTimer / the as_sleep_test_minutes hook in player.js).
 * No emoji anywhere; labels are plain text. */
const AUTO_NEXT_SECONDS = 5;
const SLEEP_OPTIONS = [15, 30, 60];

function sleepRemainingMin(minutes, endsAt, now) {
  if (!minutes || !endsAt) return 0;
  return Math.max(0, Math.ceil((endsAt - now) / 60000));
}

/* Sheet row value: "Off" with no timer, "15 min" when just set,
 * "14 min left" once time has passed, "Off" again once it expired. */
function sleepLabel(minutes, endsAt, now) {
  if (!minutes) return "Off";
  const left = sleepRemainingMin(minutes, endsAt, now);
  if (left <= 0) return "Off";
  return left >= minutes ? `${minutes} min` : `${left} min left`;
}

/* One countdown tick: the seconds left after the tick, or 0 when the
 * countdown has run out and the next episode should start. */
function tickCountdown(left) {
  return Math.max(0, left - 1);
}

/* Hidden test hook (v0.5.3 fix round): localStorage key
 * "as_autonext_test_seconds" lengthens the countdown so automation
 * can click Cancel mid-countdown — the shipped UI always counts down
 * from AUTO_NEXT_SECONDS (5s). A test value only applies when it is
 * a whole number of seconds LONGER than the shipped countdown and
 * at most 300s; anything else (missing, garbage, <= 5, > 300) is
 * ignored and the countdown stays 5s. player.js reads and consumes
 * the key, then passes the raw value here. */
function autoNextSeconds(testValue) {
  const n = Math.floor(Number(testValue) || 0);
  if (n > AUTO_NEXT_SECONDS && n <= 300) return n;
  return AUTO_NEXT_SECONDS;
}

/* Next-episode check shared by the countdown and the N key path:
 * there is a next episode only when episode + 1 is within the count
 * for the current audio type. */
function hasNextEpisode(episode, total) {
  return Number.isFinite(episode) && Number.isFinite(total) && episode + 1 <= total;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { AUTO_NEXT_SECONDS, SLEEP_OPTIONS, sleepRemainingMin, sleepLabel, tickCountdown, hasNextEpisode, autoNextSeconds };
}
if (typeof window !== "undefined") {
  window.PlayerTimers = { AUTO_NEXT_SECONDS, SLEEP_OPTIONS, sleepRemainingMin, sleepLabel, tickCountdown, hasNextEpisode, autoNextSeconds };
}
