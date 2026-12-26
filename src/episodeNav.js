/* AniStation v0.5.5 — next/previous + series-end navigation (pure).
 *
 * The player used to navigate by episode number alone, through the
 * details page: Next from a DOWNLOADED episode went online (and died
 * with the API), and the last episode just toasted "No next episode."
 * This module holds the decision logic, free of DOM / invoke /
 * localStorage so node --test can cover it; player.js gathers the
 * inputs (download manifest, history, My List, home cache, watched
 * lists) and executes the plan:
 *
 *   1. The exact adjacent episode is downloaded -> play it offline.
 *   2. It exists online -> play it online (player.js preflights when
 *      the current copy is downloaded, so an API outage falls back
 *      instead of breaking playback).
 *   3. Adjacent episode unavailable -> the nearest downloaded episode
 *      of the same series in that direction.
 *   4. Series boundary (past the last / before the first episode, or
 *      the downloaded run ends and online is unreachable) -> another
 *      series, chosen from the context the user came from.
 *
 * "Another series" candidates are ordered by origin: Downloads /
 * offline playback prefers other downloaded series (guaranteed to
 * play with no network), otherwise recommendations of the current
 * series come first, then Continue Watching, downloads, My List and
 * the cached home lists. The current series, Completed / Dropped
 * list entries and fully-watched series are never offered. */
(function () {
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  function doneDownloads(list) {
    return (Array.isArray(list) ? list : []).filter(
      (d) => d && d.status === "done" && num(d.anilistId) > 0 && num(d.episode) > 0
    );
  }

  /* Exact downloaded episode, preferring the audio type being watched
   * and falling back to the other type's copy. */
  function findDownloaded(list, anilistId, episode, type) {
    const eps = doneDownloads(list).filter(
      (d) => num(d.anilistId) === num(anilistId) && num(d.episode) === num(episode)
    );
    return eps.find((d) => (d.type_ || "sub") === type) || eps[0] || null;
  }

  /* Closest downloaded episode of the same series strictly beyond
   * `fromEpisode` in the delta direction (the gap fallback). */
  function nearestDownloaded(list, anilistId, fromEpisode, delta, type) {
    const eps = doneDownloads(list).filter((d) => {
      if (num(d.anilistId) !== num(anilistId)) return false;
      return delta > 0 ? num(d.episode) > num(fromEpisode) : num(d.episode) < num(fromEpisode);
    });
    if (!eps.length) return null;
    eps.sort((a, b) => {
      const byDist = Math.abs(num(a.episode) - num(fromEpisode)) - Math.abs(num(b.episode) - num(fromEpisode));
      if (byDist) return byDist;
      const at = (a.type_ || "sub") === type ? 0 : 1;
      const bt = (b.type_ || "sub") === type ? 0 : 1;
      return at - bt;
    });
    return eps[0];
  }

  /* Downloaded series in manifest order (first appearance), each with
   * its done episodes sorted by episode number. */
  function downloadedSeriesGroups(list) {
    const groups = [];
    const byId = new Map();
    for (const d of doneDownloads(list)) {
      const id = num(d.anilistId);
      if (!byId.has(id)) {
        const g = { anilistId: id, title: d.title || "Unknown", cover: d.cover || "", eps: [] };
        byId.set(id, g);
        groups.push(g);
      }
      byId.get(id).eps.push(d);
    }
    groups.forEach((g) => g.eps.sort((a, b) => num(a.episode) - num(b.episode)));
    return groups;
  }

  function episodeCountFor(details, type) {
    if (!details) return 0;
    const avail = details.availability || {};
    return num(avail[type]) || num(details.totalEpisodes) || 0;
  }

  /* First episode number not in the watched list, or null when a
   * known total says the series is finished. */
  function firstUnwatchedEpisode(watched, total) {
    const seen = new Set((Array.isArray(watched) ? watched : []).map(num));
    let ep = 1;
    while (seen.has(ep)) ep++;
    if (total > 0 && ep > total) return null;
    return ep;
  }

  /* Minimal details object built from a download manifest row, so a
   * downloaded episode plays with zero network. availability stays
   * empty (unknown total) — navigation treats the downloaded run as
   * its own boundary instead of pretending the series ends there. */
  function localDetailsFromDownload(dl) {
    return {
      anilistId: num(dl?.anilistId),
      malId: 0,
      title: dl?.title || "Unknown",
      coverImage: { large: dl?.cover || "", extraLarge: dl?.cover || "" },
      availability: {},
      totalEpisodes: 0,
      duration: 0,
      localOnly: true,
    };
  }

  function titleText(item) {
    if (!item) return "Unknown";
    if (typeof item.title === "string") return item.title || "Unknown";
    const t = item.title || {};
    return t.userPreferred || t.romaji || t.english || t.native || "Unknown";
  }
  function coverText(item) {
    return item?.cover || item?.coverImage?.large || item?.coverImage?.extraLarge || "";
  }

  /* Rotate a source list so navigation continues from where the
   * current series sits in it: Next takes the following entries
   * (wrapping to the start), Previous the preceding ones (wrapping
   * to the end). When the current series is not in the list, Next
   * starts at the top and Previous at the bottom. */
  function rotateFromCurrent(items, currentId, delta) {
    const idx = items.findIndex((it) => num(it.anilistId) === num(currentId));
    if (idx < 0) return delta > 0 ? items.slice() : items.slice().reverse();
    if (delta > 0) return [...items.slice(idx + 1), ...items.slice(0, idx)];
    return [...items.slice(0, idx).reverse(), ...items.slice(idx + 1).reverse()];
  }

  /* Ordered "another series" candidates. Inputs are plain data plus
   * two lookups the caller backs with localStorage:
   *   watchedFor(anilistId) -> [episodeNumbers]
   *   progressFor(anilistId, episode) -> seconds (0 = none/finished)
   * Each candidate: {anilistId, title, cover, episode, type, source,
   * download} where download is the manifest row when the episode is
   * on disk (playable offline), else null (online candidate). */
  function seriesCandidates(opts) {
    const {
      currentId, delta = 1, type = "sub", origin = "details", offline = false,
      downloads = [], history = [], recommendations = [], myList = {},
      home = null, watchedFor = () => [], progressFor = () => 0,
      adultAllowed = false,
    } = opts || {};
    const cur = num(currentId);
    const listById = myList && typeof myList === "object" ? myList : {};
    const excluded = (id) => {
      if (!id || id === cur) return true;
      const st = listById[id]?.listStatus;
      return st === "Completed" || st === "Dropped";
    };
    const adultBlocked = (item) => !adultAllowed && !!(item && item.adult);

    const fromDownloads = () => rotateFromCurrent(downloadedSeriesGroups(downloads), cur, delta)
      .filter((g) => !excluded(g.anilistId))
      .map((g) => {
        const watched = new Set((watchedFor(g.anilistId) || []).map(num));
        const unwatched = g.eps.filter((d) => !watched.has(num(d.episode)));
        if (!unwatched.length) return null; // downloaded run fully watched
        const dl = unwatched.find((d) => (d.type_ || "sub") === type) || unwatched[0];
        return {
          anilistId: g.anilistId, title: g.title, cover: g.cover,
          episode: num(dl.episode), type: dl.type_ || "sub",
          source: "downloads", download: dl,
        };
      })
      .filter(Boolean);

    const fromHistory = () => rotateFromCurrent(
      (Array.isArray(history) ? history : []).filter((h) => h && num(h.anilistId) > 0), cur, delta)
      .filter((h) => !excluded(num(h.anilistId)))
      .map((h) => {
        const id = num(h.anilistId);
        let ep = Math.max(1, num(h.episode) || 1);
        const watched = (watchedFor(id) || []).map(num);
        // History episode already finished (watched, no resume point)
        // -> continue at the following episode.
        if (watched.includes(ep) && !(progressFor(id, ep) > 0)) ep += 1;
        return {
          anilistId: id, title: titleText(h), cover: coverText(h),
          episode: ep, type: h.type || type, source: "history",
          download: findDownloaded(downloads, id, ep, h.type || type),
        };
      });

    const onlineItem = (item, source) => {
      const it = item?.anime || item;
      const id = num(it?.anilistId);
      if (excluded(id) || adultBlocked(it)) return null;
      const total = episodeCountFor(it, type);
      const ep = firstUnwatchedEpisode(watchedFor(id), total);
      if (ep == null) return null; // finished
      return {
        anilistId: id, title: titleText(it), cover: coverText(it),
        episode: ep, type, source,
        download: findDownloaded(downloads, id, ep, type),
      };
    };
    const fromRecommendations = () => rotateFromCurrent(
      (Array.isArray(recommendations) ? recommendations : []).map((r) => r?.anime || r)
        .filter((r) => r && num(r.anilistId) > 0), cur, delta)
      .map((it) => onlineItem(it, "recommendations")).filter(Boolean);
    const fromMyList = () => rotateFromCurrent(
      Object.values(listById).filter((it) => it && num(it.anilistId) > 0
        && ["Watching", "Plan to watch", "On hold", "Rewatching"].includes(it.listStatus || "Plan to watch")),
      cur, delta)
      .map((it) => onlineItem(it, "mylist")).filter(Boolean);
    const fromHome = () => {
      const seen = new Set();
      const items = [];
      for (const key of ["trending", "popular", "top10", "recent"]) {
        for (const it of (home?.[key] || [])) {
          const id = num(it?.anilistId);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          items.push(it);
        }
      }
      return rotateFromCurrent(items, cur, delta)
        .map((it) => onlineItem(it, "home")).filter(Boolean);
    };

    const order = (origin === "downloads" || offline)
      ? [fromDownloads, fromHistory, fromRecommendations, fromMyList, fromHome]
      : [fromRecommendations, fromHistory, fromDownloads, fromMyList, fromHome];
    const out = [];
    const seen = new Set();
    for (const make of order) {
      for (const cand of make()) {
        if (seen.has(cand.anilistId)) continue;
        seen.add(cand.anilistId);
        out.push(cand);
      }
    }
    return out;
  }

  /* Plan one Next/Previous step inside the current series.
   * total = known episode count for the audio type (0 = unknown,
   * e.g. synthetic local details). Returns one of:
   *   {action:"downloaded", episode, download}
   *   {action:"online", episode, nearest}   nearest = gap fallback
   *   {action:"boundary", episode}          past last / before first
   */
  function planEpisodeDelta(opts) {
    const { anilistId, episode, total = 0, delta = 1, type = "sub", downloads = [] } = opts || {};
    const target = num(episode) + (delta > 0 ? 1 : -1);
    if (target < 1 || (total > 0 && target > total)) {
      return { action: "boundary", episode: target };
    }
    const exact = findDownloaded(downloads, anilistId, target, type);
    if (exact) return { action: "downloaded", episode: target, download: exact };
    return {
      action: "online",
      episode: target,
      nearest: nearestDownloaded(downloads, anilistId, episode, delta, type),
    };
  }

  const api = {
    doneDownloads, findDownloaded, nearestDownloaded, downloadedSeriesGroups,
    episodeCountFor, firstUnwatchedEpisode, localDetailsFromDownload,
    rotateFromCurrent, seriesCandidates, planEpisodeDelta,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.EpisodeNav = api;
})();
