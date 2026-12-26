/* AniStation v0.5.5 — RVX-style aspect modes (pure, no DOM).
 * Fit (default, whole video, no cut) -> Stretch (fill, shape
 * changes) -> Crop (fill, edges cut — always labelled) -> the
 * existing preset frames. The player button and the A key cycle
 * this one list; the settings sheet and You -> Player settings
 * pick from it too, so every surface stays in sync. */
(function () {
  const MODES = [
    { id: "fit", label: "Fit", desc: "Whole video, no cut", preset: false },
    { id: "stretch", label: "Stretch", desc: "Fill screen, shape changes", preset: false },
    { id: "crop", label: "Crop", desc: "Fill screen, edges cut", preset: false },
    { id: "16:10", label: "16:10", desc: "Preset frame", preset: true },
    { id: "16:9", label: "16:9", desc: "Preset frame", preset: true },
    { id: "4:3", label: "4:3", desc: "Preset frame", preset: true },
    { id: "21:9", label: "21:9", desc: "Preset frame", preset: true },
    { id: "1:1", label: "1:1", desc: "Preset frame", preset: true },
    { id: "5:4", label: "5:4", desc: "Preset frame", preset: true },
  ];
  const byId = (id) => MODES.find((m) => m.id === id) || null;
  /* Migration: a valid saved mode wins. Otherwise a deliberately
   * picked old preset (anything but the old 16:10 default) is kept;
   * the old default and anything unknown become Fit (no cut). */
  function normalizeAspectMode(value, legacyRatio) {
    if (byId(value)) return value;
    if (legacyRatio && legacyRatio !== "16:10" && byId(legacyRatio)) return legacyRatio;
    return "fit";
  }
  function nextAspectMode(current) {
    const i = MODES.findIndex((m) => m.id === normalizeAspectMode(current));
    return MODES[(i + 1) % MODES.length].id;
  }
  function aspectModeLabel(id) {
    const m = byId(normalizeAspectMode(id));
    return m.label;
  }
  function aspectModeToast(id) {
    const m = byId(normalizeAspectMode(id));
    return m.id === "crop" ? "Aspect: Crop (edges cut)" : `Aspect: ${m.label}`;
  }
  const api = { MODES, byId, normalizeAspectMode, nextAspectMode, aspectModeLabel, aspectModeToast };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.AspectModes = api;
})();
