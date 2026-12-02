/* AniStation v0.5.0 — episode range picker.
 * Pure function, no DOM, no app state: given the total episode count
 * for the current audio track, return the range chunks the details
 * page shows in the range dropdown (Option 4, picked by the user).
 *
 * Chunk boundaries are FIXED by the design, not by the data:
 * the first chunk is 1-99, every chunk after that is 100 wide
 * (100-199, 200-299, ...). The last chunk ends at the actual
 * episode count, so when new episodes arrive the ranges grow on
 * their own — nothing here hardcodes a count or a range:
 *   1180 episodes -> 12 ranges, last 1100-1180
 *   1250 episodes -> 13 ranges, last 1200-1250
 *   12 episodes   -> 1 range, 1-12
 *   100 episodes  -> 2 ranges, 1-99 and 100-100
 * A short anime always gets exactly one range; the dropdown is
 * still shown (it is never hidden for short anime).
 * Returns [] for a non-positive count (no episodes at all). */
function episodeRanges(total) {
  const n = Math.floor(Number(total) || 0);
  if (n <= 0) return [];
  const ranges = [];
  let start = 1;
  while (start <= n) {
    const end = start === 1 ? Math.min(99, n) : Math.min(start + 99, n);
    ranges.push({ start, end, label: `${start}-${end}` });
    start = end + 1;
  }
  return ranges;
}

if (typeof module !== "undefined" && module.exports) module.exports = { episodeRanges };
if (typeof window !== "undefined") window.episodeRanges = episodeRanges;
