/* AniStation v0.5.5 — Watch stats (You page).
 * Local-only totals computed from data the app already stores:
 *  - as_watched_<anilistId>: JSON array of watched episode numbers
 *    (set when an episode starts playing, or marked by hand on the
 *    details page).
 *  - as_prog_<anilistId>_<episode>: resume position in seconds
 *    (reset to 0 when an episode is finished — see saveProgressFor
 *    in app.js).
 *  - as_history entries: per-anime episode length in minutes
 *    (details.duration), used only to credit finished episodes whose
 *    resume position was already reset to 0.
 * No new tracking store is created. Hours are the sum of saved resume
 * positions plus full lengths for finished episodes with a known
 * length. An episode marked watched by hand with no known length
 * counts as one episode and zero hours — its length is unknown, not
 * invented. History keeps at most 20 anime, so finished episodes of
 * anime outside history cannot be credited with a length. */
(function () {
  "use strict";

  function asPositiveNumber(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /* Pure computation over already-collected local data, so it is
   * unit-testable without localStorage:
   *  watched:   { anilistId: [episode, ...], ... }
   *  progress:  { "anilistId_episode": seconds, ... }
   *  durations: { anilistId: minutesPerEpisode, ... }
   * Returns { episodes, seconds }. */
  function computeWatchStats(data) {
    const watched = data.watched || {};
    const progress = data.progress || {};
    const durations = data.durations || {};
    const seen = new Set();
    let episodes = 0;
    let seconds = 0;
    // Saved resume positions are real watched time, whatever the
    // episode's watched flag says (an episode un-marked by hand keeps
    // its progress key).
    Object.keys(progress).forEach((k) => { seconds += asPositiveNumber(progress[k]); });
    Object.keys(watched).forEach((id) => {
      const eps = Array.isArray(watched[id]) ? watched[id] : [];
      const lenMin = asPositiveNumber(durations[id]);
      eps.forEach((ep) => {
        const key = id + "_" + ep;
        if (seen.has(key)) return;
        seen.add(key);
        episodes += 1;
        // Finished episodes have their resume position reset to 0, so
        // credit the full episode length when it is known. Episodes
        // with a saved position already contributed those seconds
        // above — never add the full length on top of them.
        if (asPositiveNumber(progress[key]) === 0 && lenMin > 0) seconds += lenMin * 60;
      });
    });
    return { episodes, seconds: Math.round(seconds) };
  }

  /* "3.5 hours" / "1 hour" / "45 min" / "Less than a minute" / "0 min". */
  function formatWatchHours(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    if (s === 0) return "0 min";
    if (s < 60) return "Less than a minute";
    if (s < 3600) return Math.round(s / 60) + " min";
    const hours = Math.round((s / 3600) * 10) / 10;
    const num = hours % 1 === 0 ? String(hours) : hours.toFixed(1);
    return num + (hours === 1 ? " hour" : " hours");
  }

  /* Read the three local stores through the app's `store` (JSON-parsed
   * get) plus the raw localStorage key list, and compute the stats.
   * `history` is the as_history list (historyList() in app.js). */
  function readWatchStats(storeObj, keys, history) {
    const watched = {};
    const progress = {};
    (keys || []).forEach((k) => {
      if (k.indexOf("as_watched_") === 0) {
        const id = k.slice("as_watched_".length);
        if (/^\d+$/.test(id)) watched[id] = storeObj.get(k, []);
      } else if (k.indexOf("as_prog_") === 0) {
        const rest = k.slice("as_prog_".length);
        const cut = rest.lastIndexOf("_");
        if (cut > 0) {
          const id = rest.slice(0, cut);
          const ep = rest.slice(cut + 1);
          if (/^\d+$/.test(id) && /^\d+$/.test(ep)) progress[id + "_" + ep] = storeObj.get(k, 0);
        }
      }
    });
    const durations = {};
    (history || []).forEach((it) => {
      if (it && it.anilistId != null && asPositiveNumber(it.duration) > 0 && durations[it.anilistId] == null) {
        durations[it.anilistId] = it.duration;
      }
    });
    return computeWatchStats({ watched, progress, durations });
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { computeWatchStats, formatWatchHours, readWatchStats };
  if (typeof window !== "undefined") {
    window.computeWatchStats = computeWatchStats;
    window.formatWatchHours = formatWatchHours;
    window.readWatchStats = readWatchStats;
  }
})();
