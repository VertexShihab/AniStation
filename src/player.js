/* AniStation v0.5.5 — player (REBUILT v0.4.0, compact sheet v0.4.1).
 * Bottom-bar-only controls: no center overlay controls at all.
 * Gestures (v0.4.1): a mouse LEFT-CLICK on the video surface enters
 * fullscreen (never pauses); in fullscreen a click toggles the
 * controls show/hide only. Pause/resume is Space/K only. Double-click
 * on the left/right third seeks ±10s (when the double-tap setting is
 * on); double-click in the center is the same as a single click.
 * Clicks on control elements never touch the video handlers — they
 * live on the video element itself. The settings sheet is a COMPACT
 * top-right Liquid Glass panel (Android-style rows: icon + label
 * left, current value right); picker rows open a small inline box
 * anchored to the row, the panel itself never grows. Audio track is
 * always present (Japanese = sub, English = dub — same reload as
 * the B key). No native `title` tooltips anywhere in the player:
 * they rendered as solid black boxes, so buttons keep aria-labels
 * only.
 * Subtitles load through the Rust /sub proxy route (same per-playback
 * Referer/Origin headers as the HLS proxy) — the old fetch_text path
 * sent only a User-Agent and hosts like mimi's .vtt host 403'd. On a
 * subtitle failure the player silently tries the next track (same
 * language first, then any) and only toasts a short human message when
 * every track fails — never a URL, never an HTTP code.
 * All player buttons are SVG from the shared ICO set (icons.js); the CC
 * button keeps the standard "CC" text label and the aspect button keeps
 * its text label. No emoji, no console output. Playback still goes
 * through the Rust loopback HLS proxy (see api.rs / hls.rs). Prefs
 * persist globally AND per anime (server, audio, subtitle, volume,
 * aspect ratio) in settings.perAnime. Playback speed does NOT persist
 * across stream starts (v0.4.5, Workstream D): every stream starts at
 * the explicit 1x default and + / - / [ ] change it while watching.
 * v0.5.3 (worker D): Auto Next shows a 5s countdown overlay with
 * Cancel before advancing; sleep timer 15/30/60 min (session-only,
 * player sheet + You → Player settings) stops playback when it ends.
 * Pure timer math lives in playerTimers.js (node-tested). */
(function () {
  const IDLE_MS = 3000;
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  // VLC-style speed (v0.4.5, Workstream D): + / = and - step 0.25x,
  // [ / ] fine-step 0.1x, clamped to 0.25x–4x.

  /* ---- build the player DOM once ---- */
  const wrap = document.createElement("div");
  wrap.id = "playerWrap";
  wrap.innerHTML = `
    <video id="video" playsinline></video>
    <div id="playerLoading" class="player-overlay hidden"><div class="spinner"></div></div>
    <div id="playerError" class="player-overlay error hidden"><div><div id="playerErrorMsg"></div><button id="playerRetry" class="btn pill white" style="margin-top:14px">Retry</button></div></div>
    <div class="p-chrome p-top">
      <button id="btnBack" class="p-btn" aria-label="Back"></button>
      <div class="p-title-block"><div class="p-title" id="pTitle"></div><div class="p-sub" id="pSub"></div></div>
      <button id="btnMini" class="p-btn" aria-label="Mini player"></button>
      <button id="btnCC" class="p-btn p-cc" aria-label="Subtitles">CC</button>
      <button id="btnGear" class="p-btn" aria-label="Settings"></button>
    </div>
    <div id="skipBox" class="hidden"><button id="skipBtn">Skip Intro</button></div>
    <div id="autoNextBox" class="hidden"><span><span id="autoNextLabel">Next episode</span> in <span id="autoNextCount">5</span>s</span><button id="autoNextCancel" type="button">Cancel</button></div>
    <div id="pToast" class="p-toast hidden"></div>
    <div class="p-flash p-flash-l" id="flashL"></div>
    <div class="p-flash p-flash-r" id="flashR"></div>
    <div class="p-chrome p-bottom">
      <div class="p-seek-row">
        <span class="p-time" id="timeLabel">0:00 / 0:00</span>
        <div class="p-seek" id="seekTrack"><div class="track"><div class="buf" id="seekBuf"></div><div class="fill" id="seekFill"></div><div class="thumb" id="seekThumb"></div></div><div class="tip" id="seekTip"></div><div id="seekMarks"></div></div>
      </div>
      <div class="p-controls">
        <button id="btnPlay" class="p-btn" aria-label="Play or pause"></button>
        <button id="btnPrevEp" class="p-btn" aria-label="Previous episode"></button>
        <button id="btnNextEp" class="p-btn" aria-label="Next episode"></button>
        <button id="btnMute" class="p-btn" aria-label="Mute"></button>
        <input id="volBar" class="p-vol" type="range" min="0" max="100" value="100" aria-label="Volume">
        <span class="spacer"></span>
        <button id="btnDl" class="p-btn" aria-label="Download episode"></button>
        <button id="btnPip" class="p-btn" aria-label="Picture in picture"></button>
        <button id="btnAspect" class="p-btn p-aspect" aria-label="Aspect mode">Fit</button>
        <button id="btnFull" class="p-btn" aria-label="Fullscreen"></button>
      </div>
    </div>
    <div id="pSheetBackdrop" class="p-sheet-backdrop hidden"></div>
    <div id="pSheet" class="p-sheet hidden" role="dialog" aria-label="Player settings">
      <div class="p-sheet-head"><h4>Settings</h4><button id="sheetClose" class="sheet-x" aria-label="Close settings"></button></div>
      <div id="sheetBody"></div>
    </div>
    <div id="pSheetPop" class="p-sheet-pop hidden" role="menu"></div>`;
  const video = wrap.querySelector("#video");
  const q = (s) => wrap.querySelector(s);

  // SVG icons (shared ICO set) — painted once at build, swapped by state.
  q("#btnBack").innerHTML = ICO.chevronLeft;
  q("#btnMini").innerHTML = ICO.pip;
  q("#btnGear").innerHTML = ICO.settings;
  q("#btnPlay").innerHTML = ICO.play;
  q("#btnPrevEp").innerHTML = ICO.skipBack;
  q("#btnNextEp").innerHTML = ICO.skipFwd;
  q("#btnMute").innerHTML = ICO.volume;
  q("#btnDl").innerHTML = ICO.download;
  q("#btnPip").innerHTML = ICO.pip;
  q("#btnFull").innerHTML = ICO.fullscreen;
  q("#sheetClose").innerHTML = ICO.x;

  const ASPECTS = AspectModes.MODES; // Fit/Stretch/Crop + presets (v0.5.5)
  let ctx = null;            // {details, episode, type}
  let servers = null;
  let sourcesData = null;
  // Prefetch cache: details.js warms servers+sources for episode 1 while
  // the user reads the details page, so Watch starts fast. The sources
  // token lives 240s — entries older than 200s are ignored.
  let prefetchCache = null;  // {key, at, servers, sources, provider}
  // Diagnostics: time-to-first-frame, for the slow-start work (v0.3.0).
  let diag = { tOpen: 0, tManifest: 0, tFirstFrame: 0, provider: null };
  let hls = null;
  let gen = 0;
  let skipState = { intro: null, outro: null };
  let refreshTries = 0;
  let idleTimer = 0;
  let overChrome = false;
  let scrubbing = false;
  let pendingSeek = null;
  // Seek-storm guard (v0.5.3 fix round): nudges that arrive while a
  // seek is still in flight are coalesced here and land as one seek
  // when it completes (see nudge / flushPendingNudge).
  let pendingNudge = 0;
  let nudgeFlushTimer = 0;
  // Resume state (v0.5.3 — see maybeResumeSeek below for the root
  // cause): resumeTarget is the saved position for the current load
  // (0 = none); resumeReloadTries counts the full-reload recoveries
  // after a bufferAppendError, capped at one per stream start so a
  // deterministically failing stream can never reload in a loop.
  let resumeTarget = 0;
  let resumeReloadTries = 0;
  let seekGuard = 0;
  // Buffering round (Sportzfy/VertexTV findings, VOD-applied): stall
  // watchdog state + providers already tried this open (failover
  // ladder) + the user's chosen speed to restore after a stall
  // reload / server failover. Speed is never locked here — the
  // VertexTV 1x lock is live-only; the VOD guarantee is that the
  // chosen rate survives recovery. See bufferingLogic.js.
  let stallState = BufferingLogic.createStallState();
  let triedProviders = [];
  let preserveRate = 0;
  let sheetOpen = false;
  let autoNextTimer = 0;   // interval id for the 5s Auto Next countdown
  let autoNextLeft = 0;    // seconds left in the countdown
  let autoNextGen = 0;     // gen captured when the countdown started
  let sleepTimer = { minutes: 0, endsAt: 0, timeoutId: 0 }; // session-only, never persisted
  let subTracks = [];        // {label, lang, url, el}
  let subIndex = -1;
  let lastSubIndex = -1;     // last subtitle track that was showing — CC toggle restores it
  let currentProvider = null;
  let miniMode = false;
  let holdTimer = 0, holding = false, downAt = 0;
  let clickTimer = 0;
  let lastSaved = 0;
  let fsOn = false; // our own fullscreen state. Toggle-authoritative:
  // this VM's WebKitGTK consumes the F key in fullscreen (the page
  // never sees its keydown OR keyup — proven by instrumentation), so
  // the browser itself exits fullscreen on F; the toggle must branch
  // on this flag, never on document.fullscreenElement, which can read
  // null while fullscreen is active. The fullscreenchange event keeps
  // it in sync (entry fs=true, exit fs=false — both observed).

  function perAnime() {
    if (!ctx) return {};
    settings.perAnime[ctx.details.anilistId] = settings.perAnime[ctx.details.anilistId] || {};
    return settings.perAnime[ctx.details.anilistId];
  }
  function savePerAnime() { saveSettings(); }
  function pToast(msg, ms) {
    const t = q("#pToast");
    t.textContent = msg;
    t.classList.remove("hidden");
    t.classList.remove("speed"); // a plain toast never inherits the big speed style
    clearTimeout(pToast._t);
    pToast._t = setTimeout(() => t.classList.add("hidden"), ms || 2200);
  }
  function showLoading(on) { q("#playerLoading").classList.toggle("hidden", !on); }
  function showError(msg) {
    showLoading(false);
    q("#playerErrorMsg").textContent = msg;
    q("#playerError").classList.remove("hidden");
  }
  function hideError() { q("#playerError").classList.add("hidden"); }

  /* ---------- idle chrome ---------- */
  /* Top-bar hide in fullscreen / maximized player (v0.4.6, Workstream E,
   * reworked v0.4.7, Workstream B): in TRUE fullscreen the app
   * titlebar hides IMMEDIATELY on entry — NOT after the idle timer.
   * The v0.4.6 rule (hide only once idle) was the user's v0.4.5 bug:
   * he pressed F / maximize, looked at the still-awake player
   * (0:02, chrome up) and the titlebar was still there —
   * "fullscreen korteo jayni". (Fullscreen only removes the OS
   * chrome; the in-page titlebar is part of the fullscreen element,
   * so it stays until we hide it.) A MAXIMIZED-but-not-fullscreen
   * player window keeps the old idle-gated hide: the bar stays while
   * the chrome is awake and hides with it after 3s idle.
   * The titlebar lives OUTSIDE #playerWrap, so its hide is a body
   * class (player-top-hidden) that player.css turns into
   * `#titlebar { display: none }` + `.player-popup { top: 0 }`; the
   * .p-top header is a .p-chrome inside the wrap, so the existing
   * `#playerWrap.idle .p-chrome` rule already hides it on idle.
   * The class is derived, never set directly. A windowed,
   * non-maximized player never hides (shot-6 look untouched); home /
   * details never hide — syncTopBars only ever hides while the popup
   * is open. */
  let winMaximized = false;
  function syncTopBars() {
    const hide = isPopupOpen() && (fsOn || (winMaximized && wrap.classList.contains("idle")));
    document.body.classList.toggle("player-top-hidden", hide);
  }
  async function syncMaximized() {
    try {
      const w = window.__TAURI__?.window?.getCurrentWindow?.();
      if (!w) return;
      // F11 native fullscreen (v0.5.5) counts like maximized here:
      // the titlebar idle-hides over the player the same way. It
      // does NOT enable the aspect button/A key — those stay tied
      // to the player F fullscreen layer only (v0.4.2 rule).
      winMaximized = (window.isWindowFullscreen && window.isWindowFullscreen())
        || await w.isMaximized();
    } catch { winMaximized = false; }
    syncTopBars();
  }
  function wake(hold) {
    wrap.classList.remove("idle");
    clearTimeout(idleTimer);
    syncTopBars(); // bars return with the chrome (wake = mouse move)
    if (hold || overChrome || sheetOpen) return;
    idleTimer = setTimeout(() => {
      if (!video.paused && !sheetOpen && !overChrome) wrap.classList.add("idle");
      syncTopBars(); // the same timer hides the top bars too
    }, IDLE_MS);
  }
  function hideChrome() {
    clearTimeout(idleTimer);
    wrap.classList.add("idle");
    syncTopBars();
  }
  wrap.addEventListener("mousemove", (e) => {
    overChrome = !!e.target.closest?.(".p-top, .p-bottom, .p-sheet, .p-sheet-pop, #skipBox");
    wake();
  });
  wrap.addEventListener("click", (e) => { if (e.target !== video) wake(); });

  /* ---------- open / close ---------- */
  /* Full-window mode (v0.3.1): the player is a dedicated opaque surface
   * filling the whole window. The wrap is moved into #playerPopupCard on
   * open and back to the details slot on close; the SAME video element
   * keeps playing. There is no backdrop — nothing of the app shows
   * behind the player. */
  function paintTitle() {
    if (!ctx) return;
    q("#pTitle").textContent = titleOf(ctx.details);
    q("#pSub").textContent = ctx.offline
      ? `Episode ${ctx.episode} · Downloaded`
      : `Episode ${ctx.episode} · ${ctx.type === "sub" ? "Subtitled" : "Dubbed"}${currentProvider ? " · " + currentProvider : ""}`;
  }
  /* Watch page (AniFam layout port, 2026-12-26): Watch lands on the
   * watch layout — player card in #watchSlot, title/pills/episodes
   * below, recommendations rail right — instead of the full-window
   * popup. The popup remains only as a fallback if watch.js failed
   * to load. isPopupOpen() keeps its old meaning for every caller
   * (Back closes, F fullscreen, aspect): playback surface open. */
  let watchOpen = false;
  function openPopup() {
    if (window.WatchPage && ctx) {
      watchOpen = true;
      els.playerPopup.classList.add("hidden");
      WatchPage.show(ctx);
      document.getElementById("watchSlot")?.appendChild(wrap);
    } else {
      watchOpen = false;
      els.playerPopupCard.appendChild(wrap);
      els.playerPopup.classList.remove("hidden");
    }
    syncPlayerTitlebar();
    applyAspect();
    if (window.updateBackBtn) updateBackBtn();
  }
  function isPopupOpen() {
    return watchOpen || !els.playerPopup.classList.contains("hidden");
  }
  /* Minimal main titlebar in player mode (v0.4.5): while the popup
   * player is open the app titlebar stays visible but trimmed to
   * logo + name + window controls (styles.css body.player-mode
   * rules hide hamburger / nav / search / avatar), and the popup
   * starts below the 64px bar instead of covering it (player.css).
   * The class is derived from the popup's own hidden state — the
   * same state isPopupOpen() reads — so there is no second source
   * of truth, and the mini player (popup hidden) restores the full
   * bar. Called after every popup / mini transition. */
  function syncPlayerTitlebar() {
    /* player-mode (trimmed titlebar) is popup-fallback only: the
     * watch page keeps the full AniFam top row. */
    document.body.classList.toggle("player-mode",
      !els.playerPopup.classList.contains("hidden"));
    syncTopBars(); // popup open/close/mini re-derives the top-bar hide
  }
  /* v0.5.3: after the player closes, the details episode list
   * would stay stale (Watched / resume progress from the episode
   * just played only shows after a re-render). Re-render the list
   * — but only when the episode just closed belongs to the anime
   * the details page is currently showing; the player can also be
   * opened from Downloads / History for another anime, and
   * re-rendering that list would be wrong. stop() already saved
   * progress (and pushHistory marked the episode watched at
   * playback start), so the re-render reads fresh store values.
   * `played` is the ctx captured BEFORE stop() nulls it. */
  function refreshDetailsIfPlayed(played) {
    if (!played || !window.Details?.currentDetails) return;
    if (window.Details.currentDetails.anilistId !== played.details.anilistId) return;
    if (window.Details.refreshEpisodes) Details.refreshEpisodes();
  }
  function closePopup() {
    const played = ctx;
    stop();
    watchOpen = false;
    if (window.WatchPage) WatchPage.hide();
    els.playerPopup.classList.add("hidden");
    els.playerSlot.appendChild(wrap);
    if (window.updateBackBtn) updateBackBtn();
    // A downloaded episode lives in Downloads, not on a details page
    // (which may never have loaded — offline playback no longer calls
    // api_details first), so closing one returns there.
    if (played?.offline && window.renderDownloads) renderDownloads();
    else if (window.Details) Details.showDetails();
    refreshDetailsIfPlayed(played);
    syncPlayerTitlebar(); // v0.4.5: full titlebar returns
  }
  /* Outgoing-episode progress save shared by open() and playOffline()
   * (the offline path never saved it, so Next from a downloaded
   * episode lost the resume point). A finished episode keeps
   * progress 0: if the outgoing video had ended, reset it outright
   * instead of saving currentTime — that save re-stored a stale
   * mid-episode position at the auto-advance transition (live:
   * as_prog_21_200 read 48 after Auto Next 200 -> 201). */
  function saveOutgoing(nextId, nextEpisode) {
    if (!ctx) return;
    if (ctx.details.anilistId === nextId && ctx.episode === nextEpisode) return;
    if (video.ended) resetProgressFor(ctx.details.anilistId, ctx.episode);
    else saveProgress(true);
  }
  function open(c) {
    saveOutgoing(c.details.anilistId, c.episode);
    gen++;
    const g = gen;
    ctx = { origin: "details", ...c };
    diag = { tOpen: performance.now(), tManifest: 0, tFirstFrame: 0, provider: null };
    if (miniMode) exitMini();
    openPopup();
    syncMaximized(); // maximized window? re-derive the top-bar hide
    // (async — lands well before the 3s idle that can hide the bars)
    currentProvider = null;
    paintTitle();
    q("#playerError").classList.add("hidden");
    q("#skipBox").classList.add("hidden");
    closeSheet();
    cancelAutoNext(); // a countdown from the previous episode never survives a new open
    armSleepTestHook(); // hidden dev hook: as_sleep_test_minutes (see sleep timer)
    showLoading(true);
    // v0.4.5 (Workstream D): every stream starts at the explicit 1x
    // default — a previous episode's speed never carries over. The
    // saved value is reset too, so the hold-to-fast-forward restore
    // (which reads the saved speed) also lands back on 1x.
    video.playbackRate = 1;
    perAnime().speed = 1;
    settings.speed = 1;
    savePerAnime();
    video.volume = perAnime().volume ?? settings.volume ?? 1;
    video.muted = perAnime().muted ?? settings.muted ?? false;
    paintMute();
    q("#volBar").value = Math.round(video.volume * 100);
    refreshTries = 0;
    resumeTarget = 0;
    resumeReloadTries = 0;
    stallState = BufferingLogic.createStallState();
    triedProviders = [];
    preserveRate = 0;
    subTracks = [];
    subIndex = -1;
    lastSubIndex = -1;
    video.querySelectorAll("track").forEach((t) => t.remove());
    // Prefetched servers/sources (details page warmed them) — use them
    // when fresh, otherwise fetch normally.
    const key = `${ctx.details.anilistId}-${ctx.episode}-${ctx.type}`;
    if (prefetchCache && prefetchCache.key === key && Date.now() - prefetchCache.at < 200000) {
      servers = prefetchCache.servers;
      if (prefetchCache.sources && prefetchCache.provider) {
        sourcesData = prefetchCache.sources;
        currentProvider = prefetchCache.provider;
        perAnime().server = currentProvider; savePerAnime();
        loadSourcesIntoPlayer(prefetchCache.sources, g);
        wake(true);
        return;
      }
      tryServersInOrder(g);
      wake(true);
      return;
    }
    invoke("api_servers", { anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0, episode: ctx.episode })
      .then((s) => { if (g === gen) { servers = s; tryServersInOrder(g); } })
      .catch(() => { if (g === gen) showError("Could not load servers. Please try again."); });
    wake(true);
  }
  function stop() {
    // Leaving fullscreen first: hiding the popup while the wrap is the
    // fullscreen element would strand the window in a black fullscreen.
    // Uses fsOn, not document.fullscreenElement (WebKitGTK quirk, see
    // toggleFullscreen).
    if (fsOn) { fsOn = false; document.exitFullscreen(); }
    gen++;
    // Same finished-episode rule as open(): closing during the Auto
    // Next countdown must not re-save a stale position for an
    // episode that already ended — its progress is 0.
    if (video.ended && ctx) resetProgressFor(ctx.details.anilistId, ctx.episode);
    else saveProgress(true);
    ctx = null;
    resumeTarget = 0;
    cancelAutoNext(); // never leave a countdown running past a close
    if (hls) { try { hls.destroy(); } catch { /* ignore */ } hls = null; }
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.querySelectorAll("track").forEach((t) => t.remove());
    closeSheet();
    clearTimeout(idleTimer);
    wrap.classList.remove("idle");
    if (miniMode) exitMini();
    watchOpen = false;
    if (window.WatchPage) WatchPage.hide();
    els.playerPopup.classList.add("hidden");
    syncPlayerTitlebar(); // v0.4.5: full titlebar returns
  }
  function saveProgress(force) {
    if (!ctx || !isFinite(video.currentTime)) return;
    if (Date.now() - lastSaved < 5000 && !force) return;
    lastSaved = Date.now();
    saveProgressFor(ctx.details.anilistId, ctx.episode, video.currentTime, video.duration);
  }
  function pushHistory() {
    if (!ctx) return;
    const h = historyList().filter((x) => x.anilistId !== ctx.details.anilistId);
    h.unshift({
      anilistId: ctx.details.anilistId, malId: ctx.details.malId,
      title: titleOf(ctx.details), cover: coverOf(ctx.details),
      episode: ctx.episode, type: ctx.type, at: Date.now(),
      duration: ctx.details.duration || 0,
    });
    store.set("as_history", h.slice(0, 20));
    const watched = store.get(`as_watched_${ctx.details.anilistId}`, []);
    if (!watched.includes(ctx.episode)) {
      watched.push(ctx.episode);
      store.set(`as_watched_${ctx.details.anilistId}`, watched);
    }
  }

  /* ---------- servers / sources ---------- */
  function serverOrder() {
    const list = (servers && servers[ctx.type]) || [];
    const pref = perAnime().server || (settings.defaultServer !== "auto" ? settings.defaultServer : null);
    let order = [...list];
    if (settings.experimental.preferMimi) {
      order.sort((a, b) => (a.id === "mimi" ? -1 : b.id === "mimi" ? 1 : 0));
    }
    if (pref) {
      const p = order.find((s) => s.id === pref);
      if (p) order = [p, ...order.filter((s) => s !== p)];
    } else {
      const def = order.find((s) => s.default);
      if (def) order = [def, ...order.filter((s) => s !== def)];
    }
    return order;
  }
  async function tryServersInOrder(g) {
    const order = serverOrder();
    if (!order.length) {
      showError("No servers available for this episode yet.");
      toast("No servers available for this episode yet.");
      return;
    }
    for (const srv of order) {
      try {
        const data = await invoke("api_sources", {
          anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0,
          episode: ctx.episode, type: ctx.type, provider: srv.id,
        });
        if (g !== gen) return;
        sourcesData = data;
        currentProvider = srv.id;
        perAnime().server = srv.id; savePerAnime();
        await loadSourcesIntoPlayer(data, g);
        return;
      } catch (e) {
        // Next server in the order — failures are silent by design.
      }
    }
    if (g === gen) showError("All servers failed for this episode. Try another server or episode.");
  }
  async function loadFromServer(providerId, g) {
    try {
      const data = await invoke("api_sources", {
        anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0,
        episode: ctx.episode, type: ctx.type, provider: providerId,
      });
      if (g !== gen) return;
      sourcesData = data;
      currentProvider = providerId;
      perAnime().server = providerId; savePerAnime();
      await loadSourcesIntoPlayer(data, g);
    } catch (e) {
      if (g === gen) showError("Server " + providerId + " failed. Try another server.");
    }
  }
  async function loadSourcesIntoPlayer(data, g) {
    const master = data.sources?.[0]?.url;
    if (!master) { showError("No stream URL returned for this episode."); return; }
    paintTitle(); // provider is known by now — show it in the subtitle line
    skipState = { intro: data.skips?.intro || null, outro: data.skips?.outro || null };
    await ensureProxyBase();
    await window.ensureHls(); // lazy-loaded since the perf round
    if (g !== gen) return;
    hideError();
    showLoading(true);
    refreshTries = 0;
    // resumeReloadTries is NOT reset here: it is per stream start
    // (reset in open()/playOffline()), so a reload after a
    // bufferAppendError cannot chain into another reload forever.
    const resumeAt = getProgress(ctx.details.anilistId, ctx.episode);
    resumeTarget = resumeAt > 10 ? resumeAt : 0;
    // Stall ladder bookkeeping: remember this provider as tried
    // (failover picks the next untried one) and give the (re)load a
    // grace window — trips are remembered across reloads so a
    // deterministically stalling stream escalates instead of looping.
    if (currentProvider && !triedProviders.includes(currentProvider)) {
      triedProviders.push(currentProvider);
    }
    stallState.lastMetric = null;
    stallState.lastAdvanceAt = null;
    if (window.Hls && Hls.isSupported()) {
      if (hls) { try { hls.destroy(); } catch { /* ignore */ } }
      // Buffer tuning (bufferingLogic.js): deep VOD forward buffer
      // against per-connection jitter, startFragPrefetch fetches the
      // first fragment while the manifest parses, startPosition
      // (v0.5.3) starts AT the resume position — no mid-stream seek.
      hls = new Hls(BufferingLogic.hlsBufferConfig({
        startPosition: PlaybackHelpers.resumeStartPosition(resumeAt),
      }));
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (g !== gen) return;
        diag.tManifest = performance.now();
        diag.provider = currentProvider;
        // A stall reload / failover keeps the user's chosen speed.
        if (preserveRate) {
          video.playbackRate = BufferingLogic.clampRate(preserveRate);
          preserveRate = 0;
        }
        showLoading(false);
        paintMarks();
        renderSubtitleTracks(data.tracks || []);
        // No pendingResume set here any more (v0.5.3): hls.js already
        // starts at the resume position via startPosition above, and
        // the loadedmetadata handler confirms it with maybeResumeSeek.
        video.play().catch(() => { /* gesture needed */ });
        pushHistory();
        if (sheetOpen) renderSheet(true);
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => { if (sheetOpen) renderSheet(true); });
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => { if (sheetOpen) renderSheet(true); });
      hls.on(Hls.Events.ERROR, (_e, err) => {
        if (!err.fatal) return;
        if (err.type === Hls.ErrorTypes.MEDIA_ERROR) {
          // bufferAppendError (v0.5.3): the WebKitGTK MSE failure
          // behind the near-end resume bug. recoverMediaError cannot
          // fix a failed append — reload the same server AT the
          // resume position (startPosition, no mid-stream seek),
          // once per stream start. The reload re-reads the saved
          // progress, so it resumes where playback left off.
          if (PlaybackHelpers.isBufferAppendError(err.details) && resumeReloadTries < 1 && g === gen) {
            resumeReloadTries++;
            preserveRate = video.playbackRate;
            saveProgress(true);
            try { hls.destroy(); } catch { /* ignore */ }
            hls = null;
            toast("Playback hiccup — resuming where you left off…");
            loadFromServer(currentProvider || "shiro", g);
            return;
          }
          if (!hls._mediaRecovered) {
            hls._mediaRecovered = true;
            try { hls.recoverMediaError(); return; } catch { /* fall through */ }
          }
        }
        if (err.type === Hls.ErrorTypes.NETWORK_ERROR && refreshTries < 1) {
          refreshTries++;
          preserveRate = video.playbackRate;
          saveProgress(true);
          hls.destroy(); hls = null;
          toast("Stream expired — refreshing…");
          loadFromServer(currentProvider || "shiro", g);
        } else if (err.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // Same server already refreshed once: fail over to the
          // next untried server at the saved position instead of
          // dead-ending on the error overlay (buffering ladder).
          const next = BufferingLogic.nextServerToTry(
            serverOrder().map((s) => s.id), triedProviders);
          if (next && g === gen) {
            preserveRate = video.playbackRate;
            saveProgress(true);
            hls.destroy(); hls = null;
            toast("Connection problem — switching server…");
            loadFromServer(next, g);
          } else {
            showError("Network error loading the stream. Try another server.");
          }
        } else {
          showError("Playback error. Try another server.");
        }
      });
      hls.loadSource(`${proxyBase}/hls?url=${encodeURIComponent(master)}`);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = `${proxyBase}/hls?url=${encodeURIComponent(master)}`;
      video.addEventListener("loadedmetadata", () => {
        if (g !== gen) return;
        showLoading(false);
        renderSubtitleTracks(data.tracks || []);
        // Native HLS has no startPosition — the resume seek goes
        // through maybeResumeSeek, which waits for buffered data.
        maybeResumeSeek();
        video.play().catch(() => {});
        pushHistory();
      }, { once: true });
    } else {
      showError("This system cannot play HLS streams (hls.js unavailable).");
    }
  }

  /* ---------- subtitles ---------- */
  function renderSubtitleTracks(tracks) {
    subTracks = tracks.map((tr) => ({ ...tr, el: null }));
    subIndex = -1;
    lastSubIndex = -1;
    // restore per-anime subtitle choice, else the track flagged default
    const want = perAnime().sub;
    let idx = -1;
    if (want) idx = subTracks.findIndex((t) => t.label === want || t.lang === want);
    if (idx < 0) idx = subTracks.findIndex((t) => t.default);
    if (idx >= 0) selectSubtitle(idx);
  }
  /* Load one subtitle track through the Rust /sub proxy (same
   * per-playback headers as the stream proxy — the host checks Referer).
   * Returns the index that actually ended up playing, or -1. On failure
   * the next untried track is tried silently — same language first, then
   * any language. Only when every track fails does the user hear about
   * it, with one short human message and no URL or error code. */
  async function selectSubtitle(idx, tried) {
    tried = tried || new Set();
    subIndex = idx;
    if (idx >= 0) lastSubIndex = idx; // remember the track CC restores
    video.querySelectorAll("track").forEach((t) => t.remove());
    if (idx < 0) {
      perAnime().sub = null; savePerAnime();
      if (sheetOpen) renderSheet();
      return -1;
    }
    const tr = subTracks[idx];
    tried.add(idx);
    try {
      await ensureProxyBase();
      const resp = await fetch(`${proxyBase}/sub?url=${encodeURIComponent(tr.url)}`);
      if (!resp.ok) throw new Error("subtitle fetch failed");
      const raw = await resp.text();
      const vtt = Subs.convertSubtitle(raw, tr.url, settings.subStyle.position);
      const blob = new Blob([vtt], { type: "text/vtt" });
      const trackEl = document.createElement("track");
      trackEl.kind = "subtitles";
      trackEl.label = tr.label || tr.lang || "English";
      trackEl.srclang = tr.lang || "en";
      trackEl.src = URL.createObjectURL(blob);
      video.appendChild(trackEl);
      trackEl.addEventListener("load", () => { trackEl.track.mode = "showing"; });
      setTimeout(() => { if (trackEl.track) trackEl.track.mode = "showing"; }, 300);
      perAnime().sub = tr.label || tr.lang; savePerAnime();
      if (sheetOpen) renderSheet();
      return idx;
    } catch (e) {
      const sameLang = subTracks.findIndex((t, i) => !tried.has(i) && (t.lang || "") === (tr.lang || ""));
      const anyOther = subTracks.findIndex((t, i) => !tried.has(i));
      const next = sameLang >= 0 ? sameLang : anyOther;
      if (next >= 0) return selectSubtitle(next, tried);
      subIndex = -1;
      perAnime().sub = null; savePerAnime();
      toast("Subtitles unavailable for this episode");
      if (sheetOpen) renderSheet();
      return -1;
    }
  }
  async function cycleSubtitle() {
    if (!subTracks.length) { toast("No subtitles available"); return -1; }
    const next = subIndex >= subTracks.length - 1 ? -1 : subIndex + 1;
    const got = await selectSubtitle(next);
    if (next < 0) toast("Subtitles off");
    else if (got >= 0) toast(`Subtitles: ${subTracks[got].label || subTracks[got].lang}`);
    // got < 0 with next >= 0: selectSubtitle already toasted the
    // "unavailable" message — do not toast twice.
    return got;
  }
  /* CC button (v0.5.1): toggles subtitles OFF/ON only — it never
   * changes the track. Turning back on restores the last track that
   * was showing (lastSubIndex, kept up to date by selectSubtitle),
   * else the default track. Track selection stays in the settings
   * Subtitles picker and on the C/V keys (cycleSubtitle above). */
  async function toggleSubtitles() {
    if (!subTracks.length) { toast("No subtitles available"); return -1; }
    if (subIndex >= 0) {
      const got = await selectSubtitle(-1);
      toast("Subtitles off");
      return got;
    }
    const idx = lastSubIndex >= 0 && lastSubIndex < subTracks.length
      ? lastSubIndex
      : subTracks.findIndex((t) => t.default);
    const pick = idx >= 0 ? idx : 0;
    const got = await selectSubtitle(pick);
    if (got >= 0) toast(`Subtitles: ${subTracks[got].label || subTracks[got].lang}`);
    return got;
  }

  /* ---------- seek bar ---------- */
  const seekTrack = q("#seekTrack");
  function seekRatio(e) {
    const r = seekTrack.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  }
  function paintTime() {
    if (pendingSeek != null) {
      if (Math.abs(video.currentTime - pendingSeek) >= 1.5) return;
      clearTimeout(seekGuard);
      pendingSeek = null;
    }
    if (scrubbing) return;
    const ratio = video.duration ? video.currentTime / video.duration : 0;
    q("#timeLabel").textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
    q("#seekFill").style.width = ratio * 100 + "%";
    q("#seekThumb").style.left = ratio * 100 + "%";
    updateSkip();
    saveProgress(false);
  }
  function paintBuffer() {
    if (!video.duration || !video.buffered.length) return;
    const end = video.buffered.end(video.buffered.length - 1) / video.duration;
    q("#seekBuf").style.width = Math.min(100, end * 100) + "%";
  }
  function paintMarks() {
    const box = q("#seekMarks");
    box.innerHTML = "";
    if (!video.duration) return;
    [skipState.intro, skipState.outro].forEach((sk) => {
      if (!sk) return;
      const m = document.createElement("div");
      m.className = "mark";
      m.style.left = (sk.start / video.duration) * 100 + "%";
      box.appendChild(m);
    });
  }
  function updateSkip() {
    const t = video.currentTime;
    let label = null, end = null;
    if (skipState.intro && t >= skipState.intro.start && t < skipState.intro.end) { label = "Skip Intro"; end = skipState.intro.end; }
    else if (skipState.outro && t >= skipState.outro.start && t < skipState.outro.end) { label = "Skip Outro"; end = skipState.outro.end; }
    if (label && settings.showSkipButton) {
      q("#skipBtn").textContent = label;
      q("#skipBtn").onclick = () => { video.currentTime = end; };
      q("#skipBox").classList.remove("hidden");
      if (settings.autoSkip) { video.currentTime = end; q("#skipBox").classList.add("hidden"); }
    } else q("#skipBox").classList.add("hidden");
  }
  seekTrack.addEventListener("mousemove", (e) => {
    if (scrubbing) return;
    const r = seekRatio(e);
    const tip = q("#seekTip");
    tip.textContent = fmtTime(r * (video.duration || 0));
    tip.style.left = r * 100 + "%";
    tip.classList.add("on");
  });
  seekTrack.addEventListener("mouseleave", () => { if (!scrubbing) q("#seekTip").classList.remove("on"); });
  seekTrack.addEventListener("pointerdown", (e) => {
    scrubbing = true;
    pendingSeek = null;
    const r = seekRatio(e);
    q("#seekFill").style.width = r * 100 + "%";
    q("#seekThumb").style.left = r * 100 + "%";
    q("#timeLabel").textContent = `${fmtTime(r * (video.duration || 0))} / ${fmtTime(video.duration)}`;
    const move = (ev) => {
      const rr = seekRatio(ev);
      q("#seekFill").style.width = rr * 100 + "%";
      q("#seekThumb").style.left = rr * 100 + "%";
      q("#seekTip").textContent = fmtTime(rr * (video.duration || 0));
      q("#seekTip").style.left = rr * 100 + "%";
    };
    const up = (ev) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      scrubbing = false;
      q("#seekTip").classList.remove("on");
      if (!video.duration) return;
      const t = seekRatio(ev) * video.duration;
      resumeTarget = 0; // the user took control — never yank back to the resume point
      pendingSeek = t;
      video.currentTime = Math.max(0, Math.min(video.duration, t));
      clearTimeout(seekGuard);
      seekGuard = setTimeout(() => { pendingSeek = null; paintTime(); }, 5000);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  });

  /* ---------- controls ---------- */
  function togglePlay() { if (video.paused) video.play().catch(() => {}); else video.pause(); }
  function paintPlay() {
    q("#btnPlay").innerHTML = video.paused ? ICO.play : ICO.pause;
  }
  function paintMute() {
    q("#btnMute").innerHTML = video.muted || video.volume === 0 ? ICO.mute : ICO.volume;
  }
  function paintFullscreen() {
    q("#btnFull").innerHTML = fsOn ? ICO.fullscreenExit : ICO.fullscreen;
  }
  /* Aspect modes (v0.5.5, RVX-style): Fit (default, whole video,
   * no cut) -> Stretch (fill, shape changes) -> Crop (fill, edges
   * cut, always labelled) -> preset frames (16:10/16:9/4:3/21:9/
   * 1:1/5:4, cover into the frame). FULLSCREEN ONLY (v0.4.2 rule
   * kept): in the windowed popup A does nothing, the button is
   * hidden, and the popup keeps its 16:10 box. The VIDEO element
   * itself is sized by the player.css .fs rules and always stays
   * inside the fullscreen bounds (preset widths are min()-capped).
   * Button click and the A key share cycleAspect(): one toast
   * naming the mode, settings sheet never opens from the button. */
  function aspectMode() {
    return AspectModes.normalizeAspectMode(settings.aspectMode, settings.aspectRatio);
  }
  function applyAspect() {
    const mode = fsOn ? aspectMode() : "fit";
    wrap.dataset.aspect = mode;
    wrap.classList.toggle("fs", fsOn);
    q("#btnAspect").textContent = AspectModes.aspectModeLabel(mode);
    q("#btnAspect").classList.toggle("hidden", !fsOn);
  }
  function setAspectMode(id, toastIt) {
    settings.aspectMode = AspectModes.normalizeAspectMode(id);
    const m = AspectModes.byId(settings.aspectMode);
    if (m && m.preset) settings.aspectRatio = m.id; // old saves stay readable
    saveSettings();
    applyAspect();
    if (toastIt) pToast(AspectModes.aspectModeToast(settings.aspectMode));
    if (sheetOpen) renderSheet(true);
  }
  function cycleAspect() {
    if (!fsOn) return; // windowed popup: A does nothing (v0.4.2)
    setAspectMode(AspectModes.nextAspectMode(aspectMode()), true);
  }
  /* Sub/dub switch (v0.3.0, B key; v0.4.1 also the Audio track row):
   * flip the audio type and reload the episode from the servers list
   * for the other type, resuming at the saved position (progress is
   * saved first, loadSourcesIntoPlayer resumes from it). */
  function setAudioType(type) {
    if (!ctx || !window.Details) return;
    if (ctx.type === type) return;
    const counts = Details.epCounts();
    if (!counts[type]) { pToast(`No ${type} episodes for this anime.`); return; }
    saveProgress(true);
    ctx = { ...ctx, type };
    paintTitle();
    pToast(type === "sub" ? "Subtitled" : "Dubbed");
    const g = ++gen;
    showLoading(true);
    invoke("api_servers", { anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0, episode: ctx.episode })
      .then((sv) => { if (g === gen) { servers = sv; tryServersInOrder(g); } })
      .catch(() => { if (g === gen) showError("Could not load servers. Please try again."); });
  }
  function toggleSubDub() {
    if (!ctx) return;
    setAudioType(ctx.type === "sub" ? "dub" : "sub");
  }
  /* Prefetch (v0.3.0): warm servers + the preferred server's sources in
   * the background; open() consumes the cache when it matches.
   * v0.5.3: the warmed server used to be the API-flagged default,
   * ignoring the server the user already picked for this anime — so
   * Watch opened on the wrong server and had to switch. The pick now
   * mirrors serverOrder(): saved per-anime server first (read from
   * settings.perAnime — there is no player ctx on the details page),
   * then the global default, then the API default, then the first
   * server. A saved server not in this episode's list is skipped. */
  function prefetch(details, episode, type) {
    const key = `${details.anilistId}-${episode}-${type}`;
    const at = Date.now();
    invoke("api_servers", { anilistId: details.anilistId, malId: details.malId || 0, episode })
      .then((sv) => {
        const list = (sv && sv[type]) || [];
        const pick = PlaybackHelpers.pickPrefetchServer(list, {
          savedServer: settings.perAnime?.[details.anilistId]?.server || null,
          defaultServer: settings.defaultServer,
          preferMimi: !!settings.experimental?.preferMimi,
        });
        const def = pick ? list.find((x) => x.id === pick) : null;
        if (!def) { prefetchCache = { key, at, servers: sv, sources: null, provider: null }; return; }
        return invoke("api_sources", {
          anilistId: details.anilistId, malId: details.malId || 0,
          episode, type, provider: def.id,
        }).then((data) => {
          prefetchCache = { key, at, servers: sv, sources: data, provider: def.id };
        }).catch(() => {
          prefetchCache = { key, at, servers: sv, sources: null, provider: null };
        });
      })
      .catch(() => { /* prefetch is best-effort; open() falls back */ });
  }
  /* Seek-storm guard (v0.5.3 fix round): rapid ArrowRight/Left
   * nudges used to fire one video.currentTime seek each — 10 seeks
   * 0.3s apart killed the stream in WebKitGTK (black screen
   * 0:00/0:00, no recovery until reopen). A seek into an in-flight
   * MSE append is what dies, so while video.seeking is true further
   * nudges are coalesced into pendingNudge and land as ONE seek
   * when the in-flight seek completes (seeked) — or after 1s at the
   * latest, so a lost seeked event can never swallow the nudge. A
   * single nudge still seeks immediately, exactly as before. */
  function nudge(delta) {
    resumeTarget = 0; // a manual seek cancels any pending resume
    if (video.seeking) {
      pendingNudge += delta;
      flash(delta > 0 ? "r" : "l", delta > 0 ? `+${delta}s` : `${delta}s`);
      clearTimeout(nudgeFlushTimer);
      nudgeFlushTimer = setTimeout(flushPendingNudge, 1000);
      return;
    }
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
    flash(delta > 0 ? "r" : "l", delta > 0 ? `+${delta}s` : `${delta}s`);
  }
  function flushPendingNudge() {
    clearTimeout(nudgeFlushTimer);
    if (!pendingNudge || !ctx) { pendingNudge = 0; return; }
    const d = pendingNudge;
    pendingNudge = 0;
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + d));
  }
  function flash(side, text) {
    const node = q(side === "r" ? "#flashR" : "#flashL");
    node.textContent = text;
    node.classList.remove("go");
    void node.offsetWidth;
    node.classList.add("go");
  }
  function volumeBy(delta) {
    video.volume = Math.max(0, Math.min(1, video.volume + delta));
    video.muted = video.volume === 0;
    q("#volBar").value = Math.round(video.volume * 100);
    paintMute();
    perAnime().volume = video.volume; perAnime().muted = video.muted; savePerAnime();
    settings.volume = video.volume; settings.muted = video.muted; saveSettings();
    pToast(`${Math.round(video.volume * 100)}%`);
  }
  /* ---------- playback speed (v0.4.5, Workstream D, VLC-style) ----------
   * + / = steps 0.25x, - steps down 0.25x, [ / ] fine-step 0.1x, all
   * clamped to 0.25x–4x. Every change shows a big centred speed toast
   * ("1.5x") and refreshes the settings panel, whose Playback speed
   * row always shows the current rate. The ratechange listener below
   * persists the rate; open()/playOffline() reset it to the 1x
   * default on every stream start. */
  const SPEED_MIN = 0.25, SPEED_MAX = 4, SPEED_STEP = 0.25, SPEED_FINE = 0.1;
  function fmtSpeed(r) {
    return String(Math.round(r * 100) / 100) + "x";
  }
  function speedToast(rate, limit) {
    const t = q("#pToast");
    t.textContent = limit ? `${fmtSpeed(rate)} (${limit})` : fmtSpeed(rate);
    t.classList.remove("hidden");
    t.classList.add("speed");
    clearTimeout(pToast._t);
    pToast._t = setTimeout(() => { t.classList.add("hidden"); t.classList.remove("speed"); }, 1400);
  }
  function setSpeed(rate) {
    const want = Math.round(rate * 100) / 100;
    const next = Math.max(SPEED_MIN, Math.min(SPEED_MAX, want));
    video.playbackRate = next;
    if (next !== want) speedToast(next, next >= SPEED_MAX ? "fastest" : "slowest");
    else speedToast(next);
    if (sheetOpen) renderSheet(true); // keep an open picker box open
  }
  function changeSpeed(delta) { setSpeed(video.playbackRate + delta); }
  function showTimeOverlay() {
    pToast(`${fmtTime(video.currentTime)} / ${fmtTime(video.duration)} · ${fmtSpeed(video.playbackRate)}`);
  }
  function toggleFullscreen() {
    // TRUE fullscreen (v0.3.1, v0.4.5): the fullscreen element is the
    // WHOLE DOCUMENT, not just the player wrap. v0.4.7 (Workstream B):
    // the minimal main titlebar hides IMMEDIATELY on entry
    // (syncTopBars: fsOn alone hides it — the v0.4.6 idle-gated hide
    // was the user's bug, the bar stayed visible while the chrome
    // was awake); the player header row (.p-top) hides on idle with
    // the bottom chrome and returns on mouse move. The maximize
    // window button routes here too (app.js, player mode only), so
    // F, the button and the on-screen fullscreen button all take
    // this same path. F again (or Esc, or the button) returns to
    // the previous state.
    // Branches on our own fsOn flag, NOT document.fullscreenElement
    // (see above). Note: in this WebKitGTK the browser exits fullscreen
    // on F by itself, so this exit branch mainly serves the button.
    // v0.4.2: a failed requestFullscreen MUST reset fsOn — the old code
    // set fsOn=true optimistically and a rejected request (WebKitGTK
    // requires the call inside the user-gesture handler, so the
    // click path's 220ms timer breaks it; the F key works) left a
    // stale fsOn=true: the aspect button showed in the windowed
    // popup and F then "exited" a fullscreen that never existed.
    if (fsOn) { fsOn = false; document.exitFullscreen(); }
    else {
      let p = null;
      try { p = document.documentElement.requestFullscreen?.(); } catch { p = null; }
      if (p && typeof p.catch === "function") {
        fsOn = true;
        p.catch(() => { fsOn = false; paintFullscreen(); applyAspect(); syncTopBars(); });
      } else if (p) {
        fsOn = true; // no promise to watch; fullscreenchange is the sync
      } else {
        fsOn = false; // no fullscreen API — stay windowed, stay honest
      }
    }
    paintFullscreen();
    applyAspect(); // re-size the video for the new state (v0.4.2)
    syncTopBars(); // optimistic fsOn; fullscreenchange re-syncs for real
  }
  // Keep the fullscreen button in step with the real state. No
  // "Press Esc again" hint here: the exit event cannot tell an
  // F-exit from an Esc-exit in this WebKitGTK (F never reaches the
  // page), so the hint fired wrongly after every F-exit. The Esc flow
  // itself still works — Esc exits fullscreen, Esc again closes the
  // player — and the fullscreen exit is visible feedback on its own.
  document.addEventListener("fullscreenchange", () => {
    const fs = !!document.fullscreenElement;
    fsOn = fs;
    paintFullscreen();
    applyAspect(); // video sizing + aspect button follow the real state
    syncTopBars(); // entering/leaving fullscreen re-derives the hide
    if (sheetOpen) renderSheet(true); // aspect row only in fullscreen
  });
  // Maximized-window detection (v0.4.6, Workstream E): the titlebar
  // also hides when the player is open in a MAXIMIZED window (the
  // user's own words: a maximize click hides the title bar too).
  // app.js already listens to onResized for its own maximize glyph;
  // this second listener is independent and only feeds syncTopBars.
  try {
    const w = window.__TAURI__?.window?.getCurrentWindow?.();
    if (w && typeof w.onResized === "function") w.onResized(() => { syncMaximized(); });
  } catch { /* no window api */ }
  // F11 toggles may not surface as a resize on every platform.
  window.addEventListener("as-window-fullscreen", () => { syncMaximized(); });
  syncMaximized();
  q("#btnPlay").onclick = togglePlay;
  q("#btnPrevEp").onclick = () => navigateEpisode(-1);
  q("#btnNextEp").onclick = () => navigateEpisode(1);
  q("#btnMute").onclick = () => {
    video.muted = !video.muted;
    paintMute();
    perAnime().muted = video.muted; savePerAnime();
    settings.muted = video.muted; saveSettings();
  };
  q("#volBar").addEventListener("input", (e) => {
    video.volume = e.target.value / 100;
    video.muted = false;
    paintMute();
    perAnime().volume = video.volume; savePerAnime();
    settings.volume = video.volume; saveSettings();
  });
  q("#btnFull").onclick = toggleFullscreen;
  q("#btnPip").onclick = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch (e) { toast("Picture-in-picture unavailable"); }
  };
  q("#btnCC").onclick = () => { toggleSubtitles().then(() => { if (sheetOpen) renderSheet(true); }); };
  q("#btnGear").onclick = () => (sheetOpen ? closeSheet() : openSheet());
  q("#playerRetry").onclick = () => {
    hideError();
    showLoading(true);
    const g = gen;
    if (currentProvider) loadFromServer(currentProvider, g);
    else tryServersInOrder(g);
  };
  q("#btnDl").onclick = () => openDownloadSheet();
  q("#autoNextCancel").onclick = () => { cancelAutoNext(); toast("Auto Next cancelled"); };
  // Back: pointerdown answers on the FIRST press (AniFam lesson — a click
  // can be swallowed while the chrome is waking or the stream is loading).
  const backBtn = q("#btnBack");
  backBtn.addEventListener("pointerdown", (e) => { e.stopPropagation(); goBack(); });
  backBtn.onclick = () => goBack();
  function goBack() {
    if (isPopupOpen()) closePopup();
    else { const played = ctx; stop(); if (window.Details) Details.showDetails(); refreshDetailsIfPlayed(played); }
  }
  q("#btnAspect").onclick = () => cycleAspect();
  q("#btnMini").onclick = () => (miniMode ? exitMini() : enterMini());
  els.miniClose.onclick = () => { const played = ctx; stop(); if (window.Details) Details.showDetails(); refreshDetailsIfPlayed(played); };

  /* video events */
  video.addEventListener("play", () => { cancelAutoNext(); paintPlay(); wake(); });
  video.addEventListener("playing", () => {
    if (diag.tOpen && !diag.tFirstFrame) {
      diag.tFirstFrame = performance.now();
      if (sheetOpen) renderSheet(true);
    }
    // First frame means data is buffered — a deferred resume seek is safe now.
    maybeResumeSeek();
  });
  video.addEventListener("pause", () => { paintPlay(); wake(true); saveProgress(true); });
  video.addEventListener("waiting", () => showLoading(true));
  video.addEventListener("playing", () => showLoading(false));
  /* ---------- stall watchdog (buffering round) ----------
   * Before this, a mid-play stall spun forever: `waiting` showed
   * the spinner and nothing ever recovered or failed over (the
   * VertexTV P0 finding). Tick every 2 s; the pure ladder in
   * bufferingLogic.js decides: cap ABR one level (never a
   * startLoad kick — that aborts in-flight fragments, v0.3.2
   * lesson), then reload the same server at the saved position,
   * then fail over to the next untried server, then error.
   * Position and chosen speed survive every rung. */
  function stallTick() {
    if (!ctx || !hls || ctx.offline) return;
    const action = BufferingLogic.sampleStall(stallState, {
      currentTime: video.currentTime,
      bufferAhead: BufferingLogic.bufferAhead(
        PlaybackHelpers.timeRangesToArray(video.buffered), video.currentTime),
      paused: video.paused,
      ended: video.ended,
      seeking: video.seeking || scrubbing,
      hasStarted: !!diag.tFirstFrame,
    }, performance.now());
    if (action === "none") return;
    const g = gen;
    if (action === "lift-cap") {
      try { hls.autoLevelCapping = -1; } catch { /* ignore */ }
      return;
    }
    if (action === "cap-level") {
      // Auto quality only: a user-locked level is theirs to keep.
      if (hls.levels && hls.levels.length > 1 && hls.nextLevel === -1 && hls.currentLevel > 0) {
        hls.autoLevelCapping = hls.currentLevel - 1;
        stallState.capped = true;
        toast("Slow connection — quality lowered to keep playing");
      } else {
        toast("Buffering…");
      }
      showLoading(true);
      return;
    }
    if (action === "reload") {
      preserveRate = video.playbackRate;
      saveProgress(true);
      toast("Stream stalled — reconnecting…");
      loadFromServer(currentProvider || "shiro", g);
      return;
    }
    if (action === "failover") {
      const next = BufferingLogic.nextServerToTry(
        serverOrder().map((s) => s.id), triedProviders);
      if (!next) {
        showError("Stream keeps stalling. Try another server or episode.");
        return;
      }
      preserveRate = video.playbackRate;
      saveProgress(true);
      toast("Stream stalled — switching server…");
      loadFromServer(next, g);
      return;
    }
    showError("Stream keeps stalling. Try another server or episode.");
  }
  setInterval(stallTick, 2000);
  video.addEventListener("canplay", () => { showLoading(false); maybeResumeSeek(); });
  /* ---------- resume (v0.5.3) ----------
   * ROOT CAUSE (systematic debugging): the old code set
   * video.currentTime = r on loadedmetadata, right after
   * MANIFEST_PARSED had called video.play() at position 0. At that
   * moment hls.js is still appending its FIRST fragments at position
   * 0, so the seek lands before any data is buffered and while an
   * append is in flight — WebKitGTK's MSE answers bufferAppendError.
   * Evidence in code: a fresh episode (resume 0, no seek) plays
   * fine; the same stream plays fine in MiniBrowser (native HLS, no
   * MSE seek race); the failure recurs on near-end resumes (BLEACH
   * ep1 ~95%, ep 200) — every case with a real resume target.
   * FIX: hls.js starts AT the target (startPosition in
   * loadSourcesIntoPlayer), so normally no seek happens at all.
   * maybeResumeSeek is the fallback for the paths that cannot use
   * startPosition (native HLS) or where hls.js ignored it: it
   * confirms the start position, or seeks only once buffered data
   * exists, and re-runs on progress / canplay / playing until it can.
   * It runs on every one of those events but is cheap and clears
   * resumeTarget the moment the resume is confirmed or applied, so
   * it never re-seeks after the user has taken control. A manual
   * seek (scrub, nudge) clears resumeTarget first (see below). */
  function maybeResumeSeek() {
    if (!resumeTarget || !ctx) return;
    const r = resumeTarget;
    // Already there: startPosition put playback at the resume point.
    // Confirm it, toast once, and clear the target.
    if (Math.abs(video.currentTime - r) <= 2) {
      resumeTarget = 0;
      toast(`Resumed at ${fmtTime(r)}`);
      return;
    }
    // Duration is known now: refuse a target past the end instead of
    // seeking into the credits (a stale save whose duration was
    // unknown when it was stored). Playback continues from wherever
    // hls.js started it; nothing is lost that a fresh start would keep.
    if (video.duration && !PlaybackHelpers.isValidResume(r, video.duration)) {
      resumeTarget = 0;
      return;
    }
    // No fragment appended yet — the SourceBuffer is not ready and a
    // seek now is exactly what trips bufferAppendError in WebKitGTK.
    // Leave resumeTarget set: progress / canplay / playing re-run
    // this once data exists.
    if (!PlaybackHelpers.hasBufferedData(PlaybackHelpers.timeRangesToArray(video.buffered))) return;
    video.currentTime = r;
    resumeTarget = 0;
    toast(`Resumed at ${fmtTime(r)}`);
  }
  video.addEventListener("loadedmetadata", paintMarks);
  video.addEventListener("loadedmetadata", () => { maybeResumeSeek(); });
  video.addEventListener("timeupdate", paintTime);
  // Fragments appending is the retry signal for a deferred resume
  // seek (loadedmetadata fired before any data was buffered).
  video.addEventListener("progress", paintBuffer);
  video.addEventListener("progress", () => { maybeResumeSeek(); });
  video.addEventListener("ended", () => {
    saveProgress(true);
    // The episode finished: its saved progress is 0, whatever
    // currentTime / duration read as at this moment (a stale value
    // here used to survive into the next episode's transition).
    if (ctx) resetProgressFor(ctx.details.anilistId, ctx.episode);
    if (settings.autoNext) startAutoNextCountdown();
  });
  // Seeking mid-countdown means "stay here" — the countdown stops
  // instead of yanking the user to the next episode.
  video.addEventListener("seeking", () => { cancelAutoNext(); });
  // Seek-storm guard: land a coalesced nudge once the in-flight
  // seek completes (see nudge / flushPendingNudge).
  video.addEventListener("seeked", () => { flushPendingNudge(); });
  video.addEventListener("ratechange", () => {
    perAnime().speed = video.playbackRate; savePerAnime();
    settings.speed = video.playbackRate; saveSettings();
  });
  // Video click (v0.4.1): a LEFT-CLICK on the video surface enters
  // fullscreen — it NEVER pauses. In fullscreen the same click only
  // toggles the controls show/hide (wake() re-arms the 3s auto-hide).
  // Pause/resume is Space/K only. Single vs double click is separated
  // by the 220ms timer below, so a double-click never also fires the
  // single-click action.
  function handleVideoClick() {
    if (fsOn) {
      if (wrap.classList.contains("idle")) wake();
      else hideChrome();
    } else {
      toggleFullscreen();
    }
  }
  // click = fullscreen / controls toggle; double-click = left/right
  // third seek (when enabled) or the same as a single click in the
  // center; hold (>400ms) = fast-forward while held.
  video.addEventListener("pointerdown", (e) => {
    downAt = Date.now();
    holding = false;
    clearTimeout(holdTimer);
    if (settings.holdGesture) {
      holdTimer = setTimeout(() => {
        holding = true;
        video.playbackRate = 2;
        pToast("Fast-forward 2× — release to resume");
      }, 400);
    }
  });
  video.addEventListener("pointerup", (e) => {
    clearTimeout(holdTimer);
    if (holding) { holding = false; video.playbackRate = perAnime().speed || settings.speed || 1; return; }
    if (Date.now() - downAt > 400) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(handleVideoClick, 220);
  });
  video.addEventListener("dblclick", (e) => {
    clearTimeout(clickTimer);
    clearTimeout(holdTimer);
    const r = video.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (settings.doubleTapSkip && x < 0.33) nudge(-10);
    else if (settings.doubleTapSkip && x > 0.66) nudge(10);
    else handleVideoClick();
  });
  video.addEventListener("wheel", (e) => {
    if (!settings.volGestures) return;
    e.preventDefault();
    volumeBy(e.deltaY < 0 ? 0.05 : -0.05);
  }, { passive: false });

  /* keyboard */
  document.addEventListener("keydown", (e) => {
    if (!ctx || wrap.closest(".hidden")) return;
    // While the generic sheet is open (e.g. the player Download sheet),
    // player keys stay out of the way: Space/K must not pause behind it
    // and Escape must close the sheet, NOT exit the player (goBack).
    const sheetOv = document.getElementById("sheetOverlay");
    if (sheetOv && !sheetOv.classList.contains("hidden")) {
      if (e.key === "Escape") { e.preventDefault(); window.closeSheet(); }
      return;
    }
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.code) {
      case "Space": case "KeyK": e.preventDefault(); togglePlay(); break;
      case "ArrowRight": e.preventDefault(); nudge(10); break;
      case "ArrowLeft": e.preventDefault(); nudge(-10); break;
      case "ArrowUp": e.preventDefault(); volumeBy(0.05); break;
      case "ArrowDown": e.preventDefault(); volumeBy(-0.05); break;
      case "KeyM": video.muted = !video.muted; paintMute(); break;
      case "KeyB": toggleSubDub(); break;
      case "KeyA": cycleAspect(); break;
      /* F is player-only (v0.5.5 rule): it toggles the video
       * fullscreen layer and does NOTHING outside the player.
       * The handler guard above already covers no-player/stopped
       * (ctx null), but the mini player keeps ctx set and the wrap
       * visible while browsing — F there would fullscreen the
       * whole app from a browse page, so require the popup. */
      case "KeyF": if (isPopupOpen()) toggleFullscreen(); break;
      case "KeyN": navigateEpisode(1); break;
      case "KeyP": navigateEpisode(-1); break;
      case "KeyC": cycleSubtitle(); break;
      case "KeyV": cycleSubtitle(); break; // VLC alias of C — same real subtitle cycle
      // VLC-style speed (v0.4.5, Workstream D): Equal is the physical
      // + / = key (Shift makes no difference to e.code); Minus is -.
      case "Equal": case "NumpadAdd": e.preventDefault(); changeSpeed(SPEED_STEP); break;
      case "Minus": case "NumpadSubtract": e.preventDefault(); changeSpeed(-SPEED_STEP); break;
      case "BracketLeft": e.preventDefault(); changeSpeed(-SPEED_FINE); break;
      case "BracketRight": e.preventDefault(); changeSpeed(SPEED_FINE); break;
      case "KeyS": stop(); break; // VLC stop: ends playback, back to details
      case "KeyT": showTimeOverlay(); break; // VLC time: position / duration · speed
      case "Escape":
        if (sheetOpen) closeSheet();
        else if (!fsOn) goBack(); // in fullscreen the browser exits it;
        break;                    // (fsOn, not fullscreenElement — quirk)
    }
  });

  /* ---------- next / previous + series-end navigation (v0.5.5) ----------
   * N / P keys and the new bottom-bar buttons share navigateEpisode.
   * The old path navigated by episode number through the details
   * page, so Next from a downloaded episode went online (dead during
   * the upstream API break) and the last episode just toasted. Now
   * episodeNav.js plans the step and this code executes it:
   * downloaded adjacent episode offline first; online when reachable
   * (preflighted when leaving a downloaded copy, so an outage falls
   * back to the nearest downloaded episode or another downloaded
   * series instead of an error screen); at a series boundary — or
   * when the downloaded run ends and online is unreachable — another
   * series starts, chosen from the context the user came from
   * (Downloads -> other downloads, otherwise recommendations /
   * Continue Watching / downloads / My List / cached home). The
   * current series and Completed / Dropped / fully-watched series
   * are never offered. Auto Next resolves its target BEFORE the
   * countdown so the overlay can name the next series. */
  let navBusy = false;
  let autoNextTarget = null;
  let autoNextResolveGen = 0; // invalidates a pending Auto Next resolution
  function sameCtx(from) {
    return !!ctx && !!from
      && ctx.details.anilistId === from.details.anilistId
      && ctx.episode === from.episode
      && !!ctx.offline === !!from.offline;
  }
  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
    ]);
  }
  async function fetchDownloads() {
    try { return (await invoke("dl_list")) || []; } catch { return []; }
  }
  function currentTotal(from) {
    const own = EpisodeNav.episodeCountFor(from.details, from.type);
    if (own) return own;
    // Rich details may live on the details page even when the player
    // holds local (manifest) details — only trust them for THIS series.
    if (window.Details?.currentDetails?.anilistId === from.details.anilistId) {
      return Details.epCounts()[from.type] || 0;
    }
    return 0;
  }
  async function playDownloaded(dl, details, origin) {
    await ensureProxyBase();
    const url = `${proxyBase}/dl/${encodeURIComponent(dl.id)}/master.m3u8`;
    return playOffline(details || EpisodeNav.localDetailsFromDownload(dl), dl, url, false, origin);
  }
  async function onlineEpisodeReachable(from, episode) {
    try {
      const sv = await withTimeout(invoke("api_servers", {
        anilistId: from.details.anilistId, malId: from.details.malId || 0, episode,
      }), 6000);
      return !!((sv && sv[from.type]) || []).length;
    } catch { return false; }
  }
  async function resolveAnotherSeries(delta, from, downloads) {
    const candidates = EpisodeNav.seriesCandidates({
      currentId: from.details.anilistId, delta, type: from.type,
      origin: from.origin || "details", offline: !!from.offline, downloads,
      history: historyList(),
      recommendations: from.details.recommendations || [],
      myList: myList(),
      home: store.get("as_cache_home", null)?.data || null,
      watchedFor: (id) => store.get(`as_watched_${id}`, []),
      progressFor: (id, ep) => getProgress(id, ep),
      adultAllowed: !!settings.adult,
    });
    let onlineFailures = 0;
    for (const cand of candidates) {
      if (!sameCtx(from)) return null;
      const label = `${cand.title} \u00b7 Episode ${cand.episode}`;
      if (cand.download) {
        return { kind: "downloaded", dl: cand.download, episode: cand.episode,
          details: EpisodeNav.localDetailsFromDownload(cand.download),
          crossSeries: true, label };
      }
      // Online candidate: preflight its details. Two failures in a
      // row read as "API unreachable" — stop burning time on online
      // candidates and let a downloaded one further down win.
      if (onlineFailures >= 2) continue;
      try {
        const det = await withTimeout(invoke("api_details", { id: String(cand.anilistId) }), 6000);
        if (!sameCtx(from)) return null;
        let type = cand.type;
        let count = EpisodeNav.episodeCountFor(det, type);
        const other = type === "sub" ? "dub" : "sub";
        if (!count && EpisodeNav.episodeCountFor(det, other)) {
          type = other;
          count = EpisodeNav.episodeCountFor(det, type);
        }
        if (count && cand.episode > count) continue; // already finished it
        if (count && EpisodeNav.firstUnwatchedEpisode(store.get(`as_watched_${cand.anilistId}`, []), count) == null) continue;
        return { kind: "online", details: det, episode: cand.episode, type,
          crossSeries: true, label };
      } catch { onlineFailures++; }
    }
    return { kind: "none", delta };
  }
  async function resolveDelta(delta) {
    const from = ctx;
    if (!from) return null;
    const downloads = await fetchDownloads();
    if (!sameCtx(from)) return null;
    const total = currentTotal(from);
    const plan = EpisodeNav.planEpisodeDelta({
      anilistId: from.details.anilistId, episode: from.episode,
      total, delta, type: from.type, downloads,
    });
    if (plan.action === "downloaded") {
      return { kind: "downloaded", dl: plan.download, details: from.details,
        episode: plan.episode, label: `Episode ${plan.episode}` };
    }
    if (plan.action === "online") {
      // Leaving a downloaded copy (or an unknown total): preflight,
      // so an API outage falls back instead of erroring. A plain
      // online -> online step keeps the old direct path.
      const reachable = (!from.offline && total > 0)
        || await onlineEpisodeReachable(from, plan.episode);
      if (!sameCtx(from)) return null;
      if (reachable) {
        return { kind: "online", details: from.details, episode: plan.episode,
          type: from.type, label: `Episode ${plan.episode}` };
      }
      if (plan.nearest) {
        return { kind: "downloaded", dl: plan.nearest, details: from.details,
          episode: plan.nearest.episode, label: `Episode ${plan.nearest.episode}`,
          note: `Episode ${plan.episode} isn't downloaded and can't be loaded right now \u2014 playing downloaded Episode ${plan.nearest.episode}.` };
      }
      // Downloaded run ended and online is unreachable: another series.
    }
    return resolveAnotherSeries(delta, from, downloads);
  }
  function executeNavTarget(target) {
    if (!target || !ctx) return;
    if (target.kind === "none") {
      pToast(target.delta > 0
        ? "Series finished \u2014 no other series available right now."
        : "This is the first episode \u2014 no other series available right now.", 3400);
      return;
    }
    const origin = ctx.origin || "details";
    if (target.kind === "downloaded") {
      playDownloaded(target.dl, target.details, origin)
        .catch(() => showError("Offline playback error. Try another episode."));
    } else {
      if (target.crossSeries && window.Details?.adoptDetails) Details.adoptDetails(target.details);
      open({ details: target.details, episode: target.episode, type: target.type, origin });
    }
    if (target.note) pToast(target.note, 4200);
    else if (target.crossSeries) pToast(`Starting ${target.label}`, 3400);
  }
  async function navigateEpisode(delta) {
    if (!ctx || navBusy) return;
    cancelAutoNext(); // a manual step supersedes a pending countdown
    navBusy = true;
    try {
      const target = await resolveDelta(delta);
      if (target) executeNavTarget(target);
    } finally { navBusy = false; }
  }

  /* ---------- Auto Next countdown (v0.5.3, worker D; v0.5.5 target
   * resolution) ----------
   * When an episode ends with Auto Next on, the next episode does NOT
   * start at once: a quiet 5s countdown overlay ("Next episode in 5s"
   * + Cancel) appears first. Cancel stops the auto-advance — nothing
   * plays. The countdown is guarded by the generation counter: any
   * open()/stop() (new episode, Back, close, S key) bumps gen, and
   * the tick aborts. It is also cancelled outright on stop/open/
   * playOffline/enterMini and when the user seeks or presses play
   * mid-countdown (they chose to stay). The overlay is NOT .p-chrome,
   * so the idle auto-hide never takes it away mid-countdown.
   * v0.5.5: the target is resolved BEFORE the countdown starts —
   * the next downloaded/online episode, or at a series boundary
   * another series, which the overlay names ("Next: Title \u00b7
   * Episode N in 5s") so the jump is never a surprise. When nothing
   * can follow, a toast says so instead of the old silence. */
  function cancelAutoNext() {
    clearInterval(autoNextTimer);
    autoNextTimer = 0;
    autoNextLeft = 0;
    autoNextTarget = null;
    autoNextResolveGen++;
    q("#autoNextBox").classList.add("hidden");
  }
  async function startAutoNextCountdown() {
    if (!ctx || navBusy) return;
    const from = ctx;
    const token = ++autoNextResolveGen;
    const target = await resolveDelta(1);
    if (token !== autoNextResolveGen || !sameCtx(from) || !video.ended) return;
    if (!target) return;
    if (target.kind === "none") {
      pToast("Series finished \u2014 no other series available right now.", 3400);
      return;
    }
    autoNextTarget = target;
    clearInterval(autoNextTimer);
    autoNextLeft = PlayerTimers.autoNextSeconds(readAutoNextTestSeconds());
    autoNextGen = gen;
    q("#autoNextLabel").textContent = target.crossSeries ? `Next: ${target.label}` : "Next episode";
    q("#autoNextCount").textContent = String(autoNextLeft);
    q("#autoNextBox").classList.remove("hidden");
    wake(true);
    autoNextTimer = setInterval(() => {
      if (autoNextGen !== gen || !ctx) { cancelAutoNext(); return; }
      autoNextLeft = PlayerTimers.tickCountdown(autoNextLeft);
      if (autoNextLeft <= 0) {
        const next = autoNextTarget;
        cancelAutoNext();
        // Final guarantee for the finished episode: reset its saved
        // progress AFTER the advance returns, so no write from the
        // transition itself (open()'s outgoing-episode save, a late
        // pause/timeupdate) can leave a stale mid-episode value
        // behind. open() already resets on video.ended; this covers
        // any other ordering of the same writes.
        const finished = { id: ctx.details.anilistId, ep: ctx.episode };
        executeNavTarget(next);
        resetProgressFor(finished.id, finished.ep);
        return;
      }
      q("#autoNextCount").textContent = String(autoNextLeft);
    }, 1000);
  }

  /* HIDDEN TEST HOOK (not in any UI): localStorage key
   * "as_autonext_test_seconds" = N arms a one-off N-second countdown
   * (5 < N <= 300, see PlayerTimers.autoNextSeconds) for the NEXT
   * Auto Next countdown only, then the key is consumed (removed) —
   * the same one-off pattern as as_sleep_test_minutes. Set it to
   * "30" in DevTools before the episode ends and automation has 30s
   * to click Cancel mid-countdown; the shipped UI always counts
   * down from 5s. */
  function readAutoNextTestSeconds() {
    let raw = null;
    try { raw = localStorage.getItem("as_autonext_test_seconds"); } catch { /* ignore */ }
    if (raw == null) return 0;
    try { localStorage.removeItem("as_autonext_test_seconds"); } catch { /* ignore */ }
    return raw;
  }

  /* ---------- sleep timer (v0.5.3, worker D) ----------
   * Session-only: the choice lives in memory, never in settings, so a
   * timer set while watching never survives an app restart. The UI
   * offers ONLY Off / 15 / 30 / 60 min (player sheet + You → Player
   * settings). When the timer ends, playback pauses and a toast says
   * so; if nothing is playing (or it is already paused) it just
   * clears. Re-picking replaces the running timer; Off cancels it.
   * HIDDEN TEST HOOK (not in any UI): localStorage key
   * "as_sleep_test_minutes" = N arms a one-off N-minute timer when
   * playback starts, then the key is consumed (removed). Set it to "1"
   * in DevTools, reload, play an episode, and playback stops after
   * one minute. The same path is reachable from the console as
   * Player.setSleepTimer(1) — it accepts any positive minute value,
   * the UI just never offers one. */
  const SLEEP_OPTIONS = PlayerTimers.SLEEP_OPTIONS;
  function sleepLabel() {
    return PlayerTimers.sleepLabel(sleepTimer.minutes, sleepTimer.endsAt, Date.now());
  }
  function setSleepTimer(minutes) {
    clearTimeout(sleepTimer.timeoutId);
    minutes = Math.floor(Number(minutes) || 0);
    if (minutes <= 0) {
      sleepTimer = { minutes: 0, endsAt: 0, timeoutId: 0 };
      if (sheetOpen) renderSheet();
      return 0;
    }
    sleepTimer = {
      minutes,
      endsAt: Date.now() + minutes * 60000,
      timeoutId: setTimeout(fireSleepTimer, minutes * 60000),
    };
    if (sheetOpen) renderSheet();
    return minutes;
  }
  function fireSleepTimer() {
    sleepTimer = { minutes: 0, endsAt: 0, timeoutId: 0 };
    if (ctx && !video.paused) {
      video.pause();
      toast("Sleep timer ended — playback stopped");
    }
    if (sheetOpen) renderSheet();
  }
  function armSleepTestHook() {
    // One-off dev hook: consumed on first playback start (see above).
    let testMin = 0;
    try { testMin = Number(localStorage.getItem("as_sleep_test_minutes") || 0); } catch { /* ignore */ }
    if (testMin > 0) {
      try { localStorage.removeItem("as_sleep_test_minutes"); } catch { /* ignore */ }
      setSleepTimer(testMin);
    }
  }

  /* ---------- mini player ---------- */
  function enterMini() {
    miniMode = true;
    cancelAutoNext(); // browsing in mini: no auto-advance from the ended frame
    els.miniTitle.textContent = `${titleOf(ctx.details)} — Ep ${ctx.episode}`;
    els.miniSlot.appendChild(wrap);
    els.miniPlayer.classList.remove("hidden");
    els.playerPopup.classList.add("hidden");
    /* AniFam: the watch slot shows the mini placeholder; the watch
     * page stays (browsing away keeps the corner card playing). */
    if (watchOpen && window.WatchPage) WatchPage.setMini(true);
    else if (window.Details) Details.showDetails();
    wake(true);
    syncPlayerTitlebar(); // v0.4.5: popup hidden → full titlebar returns
  }
  function exitMini() {
    miniMode = false;
    els.miniPlayer.classList.add("hidden");
    if (ctx && watchOpen && window.WatchPage) { // back to the watch slot
      WatchPage.setMini(false);
      WatchPage.show(ctx);
      document.getElementById("watchSlot")?.appendChild(wrap);
      applyAspect();
    } else if (ctx) { // back to the popup, not the details slot
      els.playerPopupCard.appendChild(wrap);
      els.playerPopup.classList.remove("hidden");
      applyAspect();
    } else {
      els.playerSlot.appendChild(wrap);
    }
    syncPlayerTitlebar(); // v0.4.5: popup shown again → minimal bar
  }

  /* ---------- settings panel (v0.4.1: COMPACT Android-style) ----------
   * One line per row: icon + label left, current value right (like the
   * Android bottom sheet). Picker rows open a SMALL inline box right
   * there, anchored to the row and floating over the panel — the panel
   * itself never grows. Audio track is ALWAYS present: Japanese = sub,
   * English = dub; switching reloads the stream at the same position,
   * exactly like the B key. Keyboard shortcuts are listed at the bottom
   * of this panel (v0.4.5) and in You → Player settings. */
  const PROVIDER_INFO = {
    mimi: "High quality, Soft sub, High accuracy",
    shiro: "High quality, Soft sub, High accuracy",
    punch: "Multi-quality, Hard sub, Medium accuracy",
    sora: "Multi-audio, Soft sub, Medium accuracy",
    poko: "Multi-quality, Soft sub, High accuracy",
  };
  const PROVIDER_ORDER = ["mimi", "shiro", "punch", "sora", "poko"];
  let popKind = null; // which inline picker box is open, if any
  function closePop() {
    popKind = null;
    q("#pSheetPop").classList.add("hidden");
  }
  function openSheet() {
    sheetOpen = true;
    q("#pSheetBackdrop").classList.remove("hidden");
    q("#pSheet").classList.remove("hidden");
    renderSheet();
    wake(true);
  }
  function closeSheet() {
    sheetOpen = false;
    closePop();
    q("#pSheet").classList.add("hidden");
    q("#pSheetBackdrop").classList.add("hidden");
    wake(); // re-arm the idle auto-hide timer (v0.4.1 fix: while the
    // sheet was open wake() never scheduled it, so the chrome would
    // otherwise stay visible until the next mouse move)
  }
  q("#sheetClose").onclick = () => closeSheet();
  q("#pSheetBackdrop").onclick = () => closeSheet();
  function setRow(icon, label, value, kind) {
    return `<button type="button" class="p-set-row" data-pop="${kind}" aria-haspopup="true" aria-expanded="false">
      <span class="row-ico">${icon || ""}</span><span class="lbl">${label}</span>
      <span class="row-val">${esc(value)}</span><span class="row-chev">${ICO.chevronRight}</span></button>`;
  }
  function tglRow(icon, label, sub, checked, id) {
    return `<div class="p-sheet-row"><div class="row-head"><span class="row-ico">${icon}</span><div><div class="lbl">${label}</div><div class="val">${sub}</div></div></div>
      <label class="switch"><input type="checkbox" id="${id}" ${checked ? "checked" : ""} aria-label="${label}"><span class="sl"></span></label></div>`;
  }
  /* Full player key list (v0.4.5, Workstream D) — shown at the bottom
   * of this panel. Every entry maps to a real handler in the keydown
   * listener above (or a real mouse gesture); nothing here is fake.
   * N / P and C already existed; V is VLC's alias of C; + / - / [ / ]
   * / S / T are new. No separate hls.audioTrack cycle key: sub/dub
   * are separate source manifests, so B is the real audio switch. */
  const KEY_HELP = [
    ["Space / K", "Play / pause"],
    ["← / →", "Seek 10 seconds"],
    ["↑ / ↓", "Volume"],
    ["Click video", "Fullscreen (never pauses)"],
    ["Double-click sides", "Seek 10 seconds"],
    ["M", "Mute / unmute"],
    ["B", "Switch Sub / Dub"],
    ["A", "Cycle aspect mode: Fit / Stretch / Crop / presets (fullscreen only)"],
    ["F", "Fullscreen"],
    ["F11", "Window fullscreen (whole app)"],
    ["+ / =", "Faster, 0.25x steps (max 4x)"],
    ["−", "Slower, 0.25x steps (min 0.25x)"],
    ["[ / ]", "Fine speed, 0.1x steps"],
    ["N / P", "Next / previous episode"],
    ["C / V", "Cycle subtitles"],
    ["S", "Stop playback"],
    ["T", "Show time / speed"],
    ["Esc", "Close settings, then player"],
  ];
  function keyRow(key, action) {
    return `<div class="p-sheet-row"><div class="row-head"><div><div class="lbl">${esc(key)}</div></div></div><div class="val">${esc(action)}</div></div>`;
  }
  function renderSheet(preservePop) {
    const body = q("#sheetBody");
    /* Background re-renders (HLS events: manifest parsed, audio track
     * switched, first frame) must NOT close an open picker box — the
     * user may be reading it. Keep the same box open, re-anchored to
     * its (rebuilt) row, with fresh option values. A plain call
     * (panel just opened, or a picker option was just chosen) closes
     * any open box as before. */
    const wasPop = preservePop ? popKind : null;
    if (!wasPop) closePop();
    const hasStream = !!hls || !!video.src;
    let html = "";
    // Quality — current level as the value.
    const qVal = hls?.levels?.length
      ? (hls.nextLevel === -1 ? "Auto" : ((hls.levels[hls.nextLevel]?.height || "?") + "p"))
      : "Auto";
    html += setRow(ICO.gauge, "Quality", qVal, "quality");
    // Audio track — ALWAYS present (v0.4.1): Japanese = sub, English = dub.
    html += setRow(ICO.audio, "Audio track", ctx?.type === "dub" ? "English" : "Japanese", "audio");
    // Subtitles — only when the episode actually has subtitle tracks.
    if (subTracks.length) {
      html += setRow(`<span class="cc-mark">CC</span>`, "Subtitles",
        subIndex >= 0 ? (subTracks[subIndex]?.label || subTracks[subIndex]?.lang || "") : "Off", "sub");
      // Subtitle style (v0.5.3): size / colour / background / outline,
      // same settings.subStyle as You → Subtitle settings — picking
      // here applies live through Subs.applySubtitleStyle (#cueStyle).
      html += setRow(ICO.captions, "Subtitle style", Subs.subStyleSummary(settings.subStyle), "substyle");
    }
    // Server
    if (!ctx?.offline) html += setRow(ICO.server, "Server", currentProvider || "Auto", "server");
    // Aspect mode — fullscreen ONLY (v0.4.2): in the windowed popup
    // A does nothing and the row is hidden, like the button. The row
    // value is the same state the button/A key cycle (v0.5.5).
    if (fsOn) html += setRow(ICO.fullscreen, "Aspect", AspectModes.aspectModeLabel(aspectMode()), "aspect");
    // Download — not for downloaded copies.
    if (!ctx?.offline) html += setRow(ICO.download, "Download", "Available", "download");
    // Playback speed — always the live rate; 1x on every stream start.
    const sp = video.playbackRate;
    html += setRow(ICO.clock, "Playback speed", fmtSpeed(sp), "speed");
    // Auto Skip / Auto Next
    html += tglRow(ICO.skipFwd, "Auto Skip", "Skip intro / outro automatically", settings.autoSkip, "swAutoSkip");
    html += tglRow(ICO.play, "Auto Next", "Play the next episode automatically; at the series end, start another series", settings.autoNext, "swAutoNext");
    // Sleep timer (v0.5.3, worker D) — session-only, UI offers 15/30/60 only.
    html += setRow(ICO.moon, "Sleep timer", sleepLabel(), "sleep");
    // Keyboard shortcuts — collapsed by DEFAULT (the list is long);
    // the header toggles it open/closed. State persists in
    // localStorage ("playerKeysOpen", shared with the You → Player
    // settings page). renderSheet re-reads it on every re-render, so
    // background HLS re-renders never reset the user's choice.
    const keysOpen = localStorage.getItem("playerKeysOpen") === "1";
    html += `<button type="button" class="p-keys-head" id="keysToggle" aria-expanded="${keysOpen}" aria-controls="keysList"><span>Keyboard shortcuts</span><span class="row-chev">${ICO.chevronDown}</span></button>`;
    html += `<div class="p-keys-list${keysOpen ? " open" : ""}" id="keysList">${KEY_HELP.map(([k, a]) => keyRow(k, a)).join("")}</div>`;
    // Diagnostics footer — one muted line, not a row.
    const ttf = diag.tFirstFrame ? ((diag.tFirstFrame - diag.tOpen) / 1000).toFixed(1) + "s" : "—";
    html += `<div class="p-sheet-foot">Stream started in ${ttf}</div>`;
    body.innerHTML = html;
    // Keyboard shortcuts toggle — flips the persisted state and the
    // list in place (no full re-render: that would close pickers).
    // <button> gives Enter/Space for free; aria-expanded tracks it.
    const keysToggle = body.querySelector("#keysToggle");
    if (keysToggle) keysToggle.onclick = () => {
      const open = localStorage.getItem("playerKeysOpen") !== "1";
      localStorage.setItem("playerKeysOpen", open ? "1" : "0");
      keysToggle.setAttribute("aria-expanded", String(open));
      body.querySelector("#keysList")?.classList.toggle("open", open);
    };
    body.querySelectorAll("[data-pop]").forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      const kind = b.dataset.pop;
      if (kind === "download") { closeSheet(); openDownloadSheet(); return; }
      if (popKind === kind) { closePop(); return; }
      openPop(kind, b);
    });
    const swS = body.querySelector("#swAutoSkip");
    if (swS) swS.onchange = () => { settings.autoSkip = swS.checked; saveSettings(); };
    const swN = body.querySelector("#swAutoNext");
    if (swN) swN.onchange = () => { settings.autoNext = swN.checked; saveSettings(); };
    if (!hasStream) {
      body.querySelectorAll("[data-pop]").forEach((b) => { if (b.dataset.pop !== "download") b.disabled = true; });
    }
    if (wasPop) {
      const anchor = body.querySelector(`[data-pop="${wasPop}"]`);
      if (anchor && !anchor.disabled) openPop(wasPop, anchor);
    }
  }
  /* Inline picker box: one small box anchored to the clicked row, the
   * same width as the panel, floating over the rows below it (never
   * pushing the panel taller). Positioned against #playerWrap so it
   * works in the popup and in fullscreen alike. */
  function popOpt(name, desc, active, attrs) {
    return `<button type="button" class="p-pop-opt${active ? " active" : ""}" ${attrs}>
      <span class="opt-txt"><span class="opt-name">${esc(name)}</span>${desc ? `<span class="opt-desc">${esc(desc)}</span>` : ""}</span>
      ${active ? `<span class="opt-check">${ICO.check}</span>` : ""}</button>`;
  }
  function openPop(kind, anchor) {
    const pop = q("#pSheetPop");
    let html = "";
    if (kind === "quality") {
      const lvls = (hls?.levels || []).map((lv, i) => ({ i, h: lv.height || 0 }))
        .sort((a, b) => b.h - a.h);
      html = popOpt("Auto", "", hls?.nextLevel === -1, `data-q="-1"`)
        + lvls.map((l) => popOpt(l.h + "p", "", hls?.nextLevel === l.i, `data-q="${l.i}"`)).join("");
    } else if (kind === "audio") {
      html = popOpt("Japanese", "Subtitled", ctx?.type === "sub", `data-a="sub"`)
        + popOpt("English", "Dubbed", ctx?.type === "dub", `data-a="dub"`);
    } else if (kind === "sub") {
      html = popOpt("Off", "", subIndex < 0, `data-cc="-1"`)
        + subTracks.map((t, i) => popOpt(t.label || t.lang || ("Track " + (i + 1)), "", subIndex === i, `data-cc="${i}"`)).join("");
    } else if (kind === "substyle") {
      // Compact panel (v0.5.4) — the same markup and state as the
      // Subtitle settings page: Size S/M/L/XL, colour circles,
      // Outline None/Shadow/Outline, Backdrop Off/Box/Solid.
      // Picks apply live and keep the panel open, so several rows
      // can be tweaked without reopening it. Font family, weight
      // and vertical position stay on the full settings page —
      // position is baked into the VTT at load, so it cannot
      // change live mid-episode.
      html = Subs.subStylePanelHTML(settings.subStyle);
    } else if (kind === "server") {
      const order = serverOrder().map((s) => s.id);
      const ids = [...order, ...PROVIDER_ORDER.filter((id) => !order.includes(id))];
      html = ids.map((id) => popOpt(id[0].toUpperCase() + id.slice(1), PROVIDER_INFO[id] || "",
        currentProvider === id, `data-s="${esc(id)}"`)).join("");
    } else if (kind === "aspect") {
      html = ASPECTS.map((m) => popOpt(m.label, m.desc, aspectMode() === m.id, `data-ar="${m.id}"`)).join("");
    } else if (kind === "speed") {
      html = SPEEDS.map((s) => popOpt(fmtSpeed(s), "",
        video.playbackRate === s, `data-sp="${s}"`)).join("");
    } else if (kind === "sleep") {
      html = popOpt("Off", "No timer", sleepTimer.minutes === 0, `data-st="0"`)
        + SLEEP_OPTIONS.map((m) => popOpt(m + " min", "Stop playback after " + m + " minutes",
          sleepTimer.minutes === m, `data-st="${m}"`)).join("");
    }
    pop.innerHTML = html;
    pop.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => {
      if (hls) hls.nextLevel = Number(b.dataset.q);
      closePop(); renderSheet();
    });
    pop.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => {
      closePop();
      setAudioType(b.dataset.a);
    });
    pop.querySelectorAll("[data-cc]").forEach((b) => b.onclick = () => {
      const idx = Number(b.dataset.cc);
      closePop();
      selectSubtitle(idx).then(() => { if (sheetOpen) renderSheet(); });
    });
    // Subtitle style picks apply live (same store as the full page).
    // renderSheet(true) keeps this panel open and refreshes the
    // row's summary value ("125% · Yellow") with the new choice.
    Subs.bindSubStylePanel(pop, settings.subStyle, () => {
      saveSettings();
      Subs.applySubtitleStyle(settings.subStyle);
      renderSheet(true);
    });
    pop.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => {
      closePop(); closeSheet(); showLoading(true); loadFromServer(b.dataset.s, gen);
    });
    pop.querySelectorAll("[data-ar]").forEach((b) => b.onclick = () => {
      closePop(); setAspectMode(b.dataset.ar, false); renderSheet();
    });
    pop.querySelectorAll("[data-sp]").forEach((b) => b.onclick = () => {
      closePop();
      setSpeed(Number(b.dataset.sp)); // toasts + re-renders the sheet
    });
    pop.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => {
      closePop();
      const m = Number(b.dataset.st);
      setSleepTimer(m); // re-renders the sheet with the new value
      if (m > 0) toast(`Sleep timer: ${m} min`);
    });
    popKind = kind;
    pop.classList.remove("hidden");
    pop.style.visibility = "hidden";
    const wr = wrap.getBoundingClientRect();
    const sr = q("#pSheet").getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const ph = pop.offsetHeight;
    let top = ar.bottom - wr.top + 4;
    if (top + ph > wr.height - 8) top = Math.max(8, ar.top - wr.top - ph - 4);
    pop.style.left = (sr.left - wr.left) + "px";
    pop.style.top = top + "px";
    pop.style.width = sr.width + "px";
    pop.style.visibility = "";
    q("#sheetBody").querySelectorAll("[data-pop]").forEach((b) => b.setAttribute("aria-expanded", b.dataset.pop === kind ? "true" : "false"));
  }

  /* ---------- downloads ---------- */
  /* ROOT CAUSE (v0.4.3, round-7): the player download button was NOT
   * dead in the DOM sense — its handler fired — but it called
   * downloadCurrent() directly, which queues the episode via dl_start
   * and shows only a small toast. No popup/options ever appeared, so
   * the user (rightly) reported "click dile download pop up ba option
   * asteche na". The button and the settings Download row now open a
   * real Download sheet instead — Server / Audio / Subtitle / Quality /
   * Location, same rows as the Download All sheet in details.js, but
   * for this one episode (no episode range). It reuses the generic
   * sheet (window.openSheet, z-index 280 — above the player popup's
   * 120, so it renders on top of the player). The click-to-fullscreen
   * handler lives on the <video> element only, so sheet clicks never
   * reach it. downloadCurrent() keeps working as the queue step and
   * now takes the sheet's choices as opts. */
  async function downloadCurrent(opts = {}) {
    if (!ctx) return;
    try {
      await invoke("dl_start", {
        anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0,
        episode: ctx.episode, type: opts.audio || ctx.type,
        provider: opts.provider || currentProvider || "shiro",
        title: titleOf(ctx.details), cover: coverOf(ctx.details),
        quality: opts.quality, subtitleLang: opts.subtitleLang ?? null,
      });
      toast(`Download queued: Ep ${ctx.episode} — see Downloads`);
    } catch (e) {
      toast("Download failed to start");
    }
  }
  async function openDownloadSheet() {
    if (!ctx || ctx.offline) return;
    const box = window.openSheet();
    const ep = ctx.episode;
    let provider = currentProvider || "auto";
    let audio = ctx.type;
    const curSub = subIndex >= 0 ? (subTracks[subIndex]?.label || subTracks[subIndex]?.lang || "") : "";
    let subtitle = /jpn|japanese/i.test(curSub) ? "Japanese" : "English";
    let quality = "1080p";
    if (hls?.levels?.length && hls.nextLevel >= 0) {
      const h = hls.levels[hls.nextLevel]?.height;
      if (h) quality = ["1080p", "720p", "360p"].includes(h + "p") ? h + "p" : "1080p";
    }
    let location = "internal";
    let dirPath = "";
    try { dirPath = (await invoke("get_download_dir")).dir || ""; } catch { /* show blank */ }
    box.innerHTML = `<div class="sheet-head"><div class="sheet-title">Download episode</div>
      <button class="sheet-x" id="dlClose" aria-label="Close">${ICO.x}</button></div>
      <div class="sheet-anime"><img src="${esc(imgUrl(coverOf(ctx.details)))}" data-raw="${esc(coverOf(ctx.details))}" alt="">
      <div><div class="sheet-anime-title">${esc(titleOf(ctx.details))}</div>
      <div class="sheet-sub">Episode ${ep} · ${audio === "dub" ? "Dubbed" : "Subtitled"}</div></div></div>
      <div class="sheet-row"><span class="sheet-label">Server</span><span class="pill-row" id="dlServers"></span></div>
      <div class="sheet-row"><span class="sheet-label">Audio</span><span class="pill-row" id="dlAudio"></span></div>
      <div class="sheet-row"><span class="sheet-label">Subtitle</span><span class="pill-row" id="dlSubs"></span></div>
      <div class="sheet-row"><span class="sheet-label">Quality</span><span class="pill-row" id="dlQuality"></span></div>
      <div class="sheet-row"><span class="sheet-label">Location</span><span class="pill-row" id="dlLoc"></span></div>
      <div class="sheet-path" id="dlPath">${esc(dirPath)}</div>
      <div class="sheet-row hidden" id="dlCustomRow"><input id="dlCustomPath" type="text" placeholder="Custom folder path…" value="${esc(dirPath)}" aria-label="Custom folder path"><button class="btn small" id="dlCustomApply">Apply</button></div>
      <div class="sheet-note">Free on desktop — no ads, no unlock.</div>
      <div class="sheet-actions"><button class="btn pill block" id="dlCancel">Close</button>
      <button class="btn pill white block" id="dlGo">Download</button></div>`;
    const pillRow = (el, options, current, onPick) => {
      options.forEach((opt) => {
        const b = document.createElement("button");
        b.className = "mini-pill" + (current === opt ? " active" : "");
        b.textContent = opt === "auto" ? "Auto" : opt;
        b.onclick = () => {
          el.querySelectorAll(".mini-pill").forEach((x) => x.classList.remove("active"));
          b.classList.add("active");
          onPick(opt);
        };
        el.appendChild(b);
      });
    };
    const DL_PROVIDERS = ["auto", ...PROVIDER_ORDER, "kuro"];
    pillRow(box.querySelector("#dlServers"), DL_PROVIDERS, provider, (v) => { provider = v; });
    pillRow(box.querySelector("#dlAudio"), ["sub", "dub"], audio, (v) => { audio = v; });
    pillRow(box.querySelector("#dlSubs"), ["English", "Japanese", "Off"], subtitle, (v) => { subtitle = v; });
    pillRow(box.querySelector("#dlQuality"), ["1080p", "720p", "360p"], quality, (v) => { quality = v; });
    pillRow(box.querySelector("#dlLoc"), ["internal", "external"], location, async (v) => {
      location = v;
      const row = box.querySelector("#dlCustomRow");
      if (v === "internal") {
        row.classList.add("hidden");
        try { const r = await invoke("reset_download_dir"); box.querySelector("#dlPath").textContent = r.dir; } catch { /* keep */ }
      } else {
        row.classList.remove("hidden");
      }
    });
    box.querySelector("#dlCustomApply").onclick = async () => {
      const next = box.querySelector("#dlCustomPath").value.trim();
      if (!next) { toast("Enter a folder path first."); return; }
      try {
        const r = await invoke("set_download_dir", { path: next });
        box.querySelector("#dlPath").textContent = r.dir;
        toast("Download folder updated");
      } catch (e) { toast("Could not use that folder."); }
    };
    box.querySelector("#dlClose").onclick = () => window.closeSheet();
    box.querySelector("#dlCancel").onclick = () => window.closeSheet();
    box.querySelector("#dlGo").onclick = async () => {
      const prov = provider === "auto" ? (currentProvider || "shiro") : provider;
      window.closeSheet();
      await downloadCurrent({
        provider: prov, audio, quality,
        subtitleLang: subtitle === "Off" ? null : subtitle,
      });
    };
  }
  async function downloadEpisode(ep, type, provider) {
    if (!ctx) { toast("Open the episode first, then download."); return; }
    try {
      await invoke("dl_start", {
        anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0,
        episode: ep, type: type || ctx.type, provider: provider || currentProvider || "shiro",
        title: titleOf(ctx.details), cover: coverOf(ctx.details),
      });
      toast(`Download queued: Ep ${ep}`);
    } catch (e) {
      toast("Download failed to start");
    }
  }

  /* ---------- offline playback (downloaded episode) ---------- */
  async function playOffline(details, dl, url, isRetry, origin) {
    if (!isRetry) saveOutgoing(details.anilistId, dl.episode);
    const prevOrigin = ctx?.origin;
    gen++;
    const g = gen;
    ctx = { details, episode: dl.episode, type: dl.type_ || "sub", offline: true, dlId: dl.id,
      origin: origin || prevOrigin || "downloads" };
    diag = { tOpen: performance.now(), tManifest: 0, tFirstFrame: 0, provider: null };
    if (miniMode) exitMini();
    openPopup();
    paintTitle();
    q("#playerError").classList.add("hidden");
    q("#skipBox").classList.add("hidden");
    closeSheet();
    cancelAutoNext(); // a countdown from the previous episode never survives a new open
    armSleepTestHook(); // hidden dev hook: as_sleep_test_minutes (see sleep timer)
    showLoading(true);
    // v0.4.5 (Workstream D): offline streams start at 1x too (see
    // open()) — but a stall-recovery retry keeps the chosen speed.
    if (!isRetry) {
      video.playbackRate = 1;
      perAnime().speed = 1;
      settings.speed = 1;
      savePerAnime();
    }
    video.volume = perAnime().volume ?? settings.volume ?? 1;
    video.muted = perAnime().muted ?? settings.muted ?? false;
    paintMute();
    q("#volBar").value = Math.round(video.volume * 100);
    servers = null;
    sourcesData = null;
    currentProvider = null;
    skipState = { intro: null, outro: null };
    subTracks = [];
    subIndex = -1;
    // One bufferAppendError reload per offline stream start — a retry
    // re-enters playOffline, so the counter resets only on a fresh
    // open, never on the retry itself (else the reload could loop).
    if (!isRetry) {
      resumeReloadTries = 0;
      stallState = BufferingLogic.createStallState();
      triedProviders = [];
      preserveRate = 0;
    }
    video.querySelectorAll("track").forEach((t) => t.remove());
    await ensureProxyBase();
    await window.ensureHls(); // lazy-loaded since the perf round
    const resumeAt = getProgress(details.anilistId, dl.episode);
    resumeTarget = resumeAt > 10 ? resumeAt : 0;
    if (window.Hls && Hls.isSupported()) {
      if (hls) { try { hls.destroy(); } catch { /* ignore */ } }
      // Same buffer tuning + v0.5.3 resume fix as the online path.
      hls = new Hls(BufferingLogic.hlsBufferConfig({
        offline: true,
        startPosition: PlaybackHelpers.resumeStartPosition(resumeAt),
      }));
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (g !== gen) return;
        if (preserveRate) {
          video.playbackRate = BufferingLogic.clampRate(preserveRate);
          preserveRate = 0;
        }
        showLoading(false);
        video.play().catch(() => {});
        pushHistory();
      });
      hls.on(Hls.Events.ERROR, (_e, err) => {
        if (!err.fatal) return;
        // Same bufferAppendError recovery as online (v0.5.3): reload
        // the downloaded file AT the resume position, once.
        if (PlaybackHelpers.isBufferAppendError(err.details) && resumeReloadTries < 1 && g === gen) {
          resumeReloadTries++;
          preserveRate = video.playbackRate;
          saveProgress(true);
          try { hls.destroy(); } catch { /* ignore */ }
          hls = null;
          toast("Playback hiccup — resuming where you left off…");
          playOffline(details, dl, url, true).catch(() => showError("Offline playback error. Try another episode."));
          return;
        }
        showError("Offline playback error. Try another episode.");
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url;
      video.addEventListener("loadedmetadata", () => {
        if (g !== gen) return;
        showLoading(false);
        // The native offline path never resumed at all before
        // (v0.5.3): same deferred seek as the online native path.
        maybeResumeSeek();
        video.play().catch(() => {});
        pushHistory();
      }, { once: true });
    } else {
      showError("This system cannot play HLS streams (hls.js unavailable).");
    }
    wake(true);
  }

  /* ---------- public API ---------- */
  window.Player = {
    open, stop, prefetch, cycleAspect, toggleSubDub, toggleFullscreen,
    isFullscreen: () => fsOn,
    openPopup, closePopup, isPopupOpen, exitMini, enterMini,
    stopIfPlaying() {
      // Mini-player keeps playing while browsing — only stop popup playback.
      if (ctx && !miniMode) stop();
    },
    isPlaying: () => !!ctx,
    get ctx() { return ctx; },
    getDiagnostics() {
      return {
        provider: diag.provider,
        secondsToManifest: diag.tManifest ? +((diag.tManifest - diag.tOpen) / 1000).toFixed(2) : null,
        secondsToFirstFrame: diag.tFirstFrame ? +((diag.tFirstFrame - diag.tOpen) / 1000).toFixed(2) : null,
      };
    },
    downloadEpisode,
    downloadCurrent,
    playOffline,
    // Next/previous episode (N/P keys + bottom-bar buttons share
    // this path; exposed for the console / automation).
    nextEpisode: () => navigateEpisode(1),
    prevEpisode: () => navigateEpisode(-1),
    // Sleep timer (v0.5.3, worker D) — session-only. The UI offers
    // 15/30/60; setSleepTimer accepts any positive minute value so the
    // coordinator can prove the stop live with Player.setSleepTimer(1).
    setSleepTimer,
    getSleepTimer: () => sleepTimer.minutes,
    mount() { els.playerSlot.appendChild(wrap); },
  };
  // mount the player into the details slot on load
  applyAspect();
  els.playerSlot.appendChild(wrap);
})();
