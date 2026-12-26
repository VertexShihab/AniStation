/* AniStation v0.5.5 — F11 window fullscreen (pure state machine,
 * no DOM). F11 is the NATIVE window fullscreen layer, app-wide;
 * the player's F key is a separate DOM fullscreen layer on top of
 * it (player.js). The two never share state: F keeps its exact
 * behaviour, F11 saves the window's size / position / maximized
 * state on entry and restores it exactly on exit. The adapter is
 * injected (app.js wraps the Tauri window) so the toggle logic is
 * unit-testable with a fake window. */
(function () {
  /* Typing guard, same shape as the player keys: F11 must not fire
   * while the user is typing in search or any field. */
  function isTypingTarget(t) {
    if (!t) return false;
    if (t.isContentEditable) return true;
    const tag = t.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  }
  /* Plain F11 only: no modifiers (Ctrl+F11 etc. stay free), and a
   * held key must not machine-gun the toggle via key repeat. */
  function isF11Event(e) {
    if (!e || e.repeat) return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    if (e.code !== "F11" && e.key !== "F11") return false;
    return !isTypingTarget(e.target);
  }

  /* adapter: { isFullscreen, isMaximized, innerSize, outerPosition,
   *   setFullscreen, maximize, unmaximize, setSize, setPosition }
   * Sizes/positions are physical pixels ({width,height} / {x,y}),
   * so restore is exact across monitors and DPI scales. */
  function createWindowFullscreen(adapter) {
    let saved = null; // { maximized, size, position } from entry
    let on = false;   // last known native fullscreen state
    let busy = false; // a transition is in flight; extra F11s drop

    async function enter() {
      const [maximized, size, position] = await Promise.all([
        adapter.isMaximized(), adapter.innerSize(), adapter.outerPosition(),
      ]);
      saved = { maximized: !!maximized, size, position };
      try {
        await adapter.setFullscreen(true);
      } catch (err) {
        saved = null; // entry never happened; nothing to restore
        throw err;
      }
      on = true;
    }

    async function exit() {
      await adapter.setFullscreen(false); // on failure saved is kept
      on = false;
      const s = saved;
      saved = null;
      if (!s) return; // fullscreen was entered outside F11: just leave
      if (s.maximized) {
        /* Back to maximized; the OS keeps the pre-maximize restore
         * bounds, so a later un-maximize lands where it should.
         * Setting the saved (maximized) size here would poison
         * those bounds, so it is deliberately not applied. */
        await adapter.maximize();
        return;
      }
      if (await adapter.isMaximized()) await adapter.unmaximize();
      /* Position, then size, then position again: a resize can be
       * clamped by the monitor edge and nudge the window, so the
       * final position write is the one that must stick. */
      if (s.position) await adapter.setPosition(s.position);
      if (s.size) await adapter.setSize(s.size);
      if (s.position) await adapter.setPosition(s.position);
    }

    /* Resolves { changed, on }. Rejects if the window API does;
     * state is rolled back so the next F11 retries cleanly. */
    async function toggle() {
      if (busy) return { changed: false, on };
      busy = true;
      try {
        /* Branch on the REAL window state, not our flag: if the OS
         * or another path changed fullscreen behind our back, F11
         * still does the opposite of what is on screen. A stale
         * saved snapshot (fullscreen left externally) is dropped
         * and re-saved fresh on entry. */
        const real = await adapter.isFullscreen();
        on = !!real;
        if (real) await exit();
        else { saved = null; await enter(); }
        return { changed: true, on };
      } finally {
        busy = false;
      }
    }

    return {
      toggle,
      isOn: () => on,
      isBusy: () => busy,
      savedSnapshot: () => saved,
    };
  }

  const api = { isTypingTarget, isF11Event, createWindowFullscreen };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WindowFullscreen = api;
})();
