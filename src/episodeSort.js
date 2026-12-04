/* AniStation v0.5.4 — episode sort order.
 * Pure function, no DOM, no app state: given the episode numbers the
 * details page is about to show (already filtered by the range picker
 * and/or the episode search), return them in the picked order.
 *
 * The filter and the order are separate steps on purpose: the range
 * picker and the search decide WHICH episodes are visible, the sort
 * only decides their ORDER — so "Newest first" keeps working with
 * both. Search matches across all episodes, then the matches are
 * reversed; a range slice is reversed inside the range, never across
 * ranges:
 *   range 1-99, newest first -> 99, 98, ..., 1
 *   search "11" (1180 eps), newest first -> 1119, 1118, ..., 11
 * Oldest first returns the input unchanged (a copy — never mutates
 * the caller's array, so re-rendering never flips the stored order).
 * Returns [] for an empty input. */
function sortEpisodes(eps, newestFirst) {
  const list = Array.isArray(eps) ? [...eps] : [];
  if (!newestFirst) return list;
  return list.reverse();
}

if (typeof module !== "undefined" && module.exports) module.exports = { sortEpisodes };
if (typeof window !== "undefined") window.sortEpisodes = sortEpisodes;
