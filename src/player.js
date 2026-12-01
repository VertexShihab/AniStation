/* AniStation Desktop v0.2.1 — player.
 * AniFam's layout (top bar, centre controls, red seek bar, settings
 * bottom sheet, idle auto-hide, keyboard + hold fast-forward) restyled
 * to AniStation (black, white pills, red seek fill). The player lives
 * inline at the top of the Details page; the mini-player toggle moves
 * the SAME <video> element into a floating corner player so playback
 * continues while browsing. Playback still goes through the Rust
 * loopback HLS proxy (see api.rs / hls.rs) — this file only drives it.
 * Prefs persist globally AND per anime (server, audio, subtitle,
 * volume, speed) in settings.perAnime. */
(function () {
  const IDLE_MS = 3000;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  /* ---- build the player DOM once ---- */
  const wrap = document.createElement("div");
  wrap.id = "playerWrap";
  wrap.innerHTML = `
    <video id="video" playsinline></video>
    <div id="playerLoading" class="player-overlay hidden"><div class="spinner"></div></div>
    <div id="playerError" class="player-overlay error hidden"><div><div id="playerErrorMsg"></div><button id="playerRetry" class="btn pill white" style="margin-top:14px">Retry</button></div></div>
    <div class="p-chrome p-top">
      <button id="btnBack" class="p-btn" title="Back">‹</button>
      <span class="p-title" id="pTitle"></span>
      <button id="btnMini" class="p-btn" title="Mini player">▣</button>
      <button id="btnCC" class="p-btn" title="Subtitles">CC</button>
      <button id="btnGear" class="p-btn" title="Settings">⚙</button>
    </div>
    <div class="p-chrome p-center">
      <button id="btnPrevEp" class="p-btn p-side" title="Previous episode">⏮</button>
      <button id="btnBack10" class="p-btn p-side" title="Back 10s">−10</button>
      <button id="btnPlay" class="p-btn p-big" title="Play / Pause">▶</button>
      <button id="btnFwd10" class="p-btn p-side" title="Forward 10s">+10</button>
      <button id="btnNextEp" class="p-btn p-side" title="Next episode">⏭</button>
    </div>
    <div id="skipBox" class="hidden"><button id="skipBtn">Skip Intro</button></div>
    <div id="pToast" class="p-toast hidden"></div>
    <div class="p-flash p-flash-l" id="flashL"></div>
    <div class="p-flash p-flash-r" id="flashR"></div>
    <div class="p-chrome p-bottom">
      <div class="p-seek-row">
        <span class="p-time" id="timeLabel">0:00 / 0:00</span>
        <div class="p-seek" id="seekTrack"><div class="track"><div class="buf" id="seekBuf"></div><div class="fill" id="seekFill"></div><div class="thumb" id="seekThumb"></div></div><div class="tip" id="seekTip"></div><div id="seekMarks"></div></div>
      </div>
      <div class="p-controls">
        <button id="btnPlay2" class="p-btn" title="Play / Pause">▶</button>
        <button id="btnMute" class="p-btn" title="Mute"></button>
        <input id="volBar" class="p-vol" type="range" min="0" max="100" value="100">
        <span class="spacer"></span>
        <button id="btnDl" class="p-btn" title="Download episode">⬇</button>
        <button id="btnPip" class="p-btn" title="Picture in picture">⧉</button>
        <button id="btnFull" class="p-btn" title="Fullscreen">⛶</button>
      </div>
    </div>
    <div id="pSheet" class="p-sheet hidden">
      <div class="drag"></div><h4>Settings</h4><div id="sheetBody"></div>
    </div>`;
  const video = wrap.querySelector("#video");
  const q = (s) => wrap.querySelector(s);

  let ctx = null;            // {details, episode, type}
  let servers = null;
  let sourcesData = null;
  let hls = null;
  let gen = 0;
  let skipState = { intro: null, outro: null };
  let refreshTries = 0;
  let idleTimer = 0;
  let overChrome = false;
  let scrubbing = false;
  let pendingSeek = null;
  let pendingResume = 0; // resume target (s) — applied on loadedmetadata, when duration is known
  let seekGuard = 0;
  let sheetOpen = false;
  let subTracks = [];        // {label, lang, url, el}
  let subIndex = -1;
  let currentProvider = null;
  let miniMode = false;
  let holdTimer = 0, holding = false, downAt = 0;
  let clickTimer = 0;
  let lastSaved = 0;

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
  function wake(hold) {
    wrap.classList.remove("idle");
    clearTimeout(idleTimer);
    if (hold || overChrome || sheetOpen) return;
    idleTimer = setTimeout(() => {
      if (!video.paused && !sheetOpen && !overChrome) wrap.classList.add("idle");
    }, IDLE_MS);
  }
  function hideChrome() {
    clearTimeout(idleTimer);
    wrap.classList.add("idle");
  }
  wrap.addEventListener("mousemove", (e) => {
    overChrome = !!e.target.closest?.(".p-top, .p-bottom, .p-sheet, #skipBox");
    wake();
  });
  wrap.addEventListener("click", (e) => { if (e.target !== video) wake(); });

  /* ---------- open / close ---------- */
  function open(c) {
    const switched = ctx && (ctx.details.anilistId !== c.details.anilistId || ctx.episode !== c.episode);
    if (switched) saveProgress(true);
    gen++;
    const g = gen;
    ctx = { ...c };
    if (miniMode) exitMini();
    // move the player back into the details slot
    els.playerSlot.appendChild(wrap);
    q("#pTitle").textContent = `${titleOf(ctx.details)} — Episode ${ctx.episode} (${ctx.type})`;
    q("#playerError").classList.add("hidden");
    q("#skipBox").classList.add("hidden");
    closeSheet();
    showLoading(true);
    video.playbackRate = perAnime().speed || settings.speed || 1;
    video.volume = perAnime().volume ?? settings.volume ?? 1;
    video.muted = perAnime().muted ?? settings.muted ?? false;
    paintMute();
    q("#volBar").value = Math.round(video.volume * 100);
    refreshTries = 0;
    pendingResume = 0;
    subTracks = [];
    subIndex = -1;
    video.querySelectorAll("track").forEach((t) => t.remove());
    // servers
    invoke("api_servers", { anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0, episode: ctx.episode })
      .then((s) => { if (g === gen) { servers = s; tryServersInOrder(g); } })
      .catch((e) => { if (g === gen) showError("Could not load servers: " + e); });
    wake(true);
  }
  function stop() {
    gen++;
    saveProgress(true);
    ctx = null;
    if (hls) { try { hls.destroy(); } catch { /* ignore */ } hls = null; }
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.querySelectorAll("track").forEach((t) => t.remove());
    closeSheet();
    clearTimeout(idleTimer);
    wrap.classList.remove("idle");
    if (miniMode) exitMini();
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
        console.warn("server failed:", srv.id, e);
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
      if (g === gen) showError("Server " + providerId + " failed: " + e);
    }
  }
  async function loadSourcesIntoPlayer(data, g) {
    const master = data.sources?.[0]?.url;
    if (!master) { showError("No stream URL returned for this episode."); return; }
    skipState = { intro: data.skips?.intro || null, outro: data.skips?.outro || null };
    await ensureProxyBase();
    hideError();
    showLoading(true);
    refreshTries = 0;
    const resumeAt = getProgress(ctx.details.anilistId, ctx.episode);
    if (window.Hls && Hls.isSupported()) {
      if (hls) { try { hls.destroy(); } catch { /* ignore */ } }
      hls = new Hls({ maxBufferLength: 60 });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (g !== gen) return;
        showLoading(false);
        paintMarks();
        renderSubtitleTracks(data.tracks || []);
        pendingResume = resumeAt;
        video.play().catch(() => { /* gesture needed */ });
        pushHistory();
        if (sheetOpen) renderSheet();
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => { if (sheetOpen) renderSheet(); });
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => { if (sheetOpen) renderSheet(); });
      hls.on(Hls.Events.ERROR, (_e, err) => {
        if (!err.fatal) return;
        if (err.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (!hls._mediaRecovered) {
            hls._mediaRecovered = true;
            try { hls.recoverMediaError(); return; } catch { /* fall through */ }
          }
        }
        if (err.type === Hls.ErrorTypes.NETWORK_ERROR && refreshTries < 1) {
          refreshTries++;
          hls.destroy(); hls = null;
          toast("Stream expired — refreshing…");
          loadFromServer(currentProvider || "shiro", g);
        } else if (err.type === Hls.ErrorTypes.NETWORK_ERROR) {
          showError("Network error loading the stream. Try another server.");
        } else {
          showError("Playback error: " + (err.details || err.type));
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
        if (resumeAt > 10 && resumeAt < video.duration - 30) video.currentTime = resumeAt;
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
    // restore per-anime subtitle choice, else the track flagged default
    const want = perAnime().sub;
    let idx = -1;
    if (want) idx = subTracks.findIndex((t) => t.label === want || t.lang === want);
    if (idx < 0) idx = subTracks.findIndex((t) => t.default);
    if (idx >= 0) selectSubtitle(idx);
  }
  async function selectSubtitle(idx) {
    subIndex = idx;
    video.querySelectorAll("track").forEach((t) => t.remove());
    if (idx < 0) { perAnime().sub = null; savePerAnime(); return; }
    const tr = subTracks[idx];
    perAnime().sub = tr.label || tr.lang; savePerAnime();
    try {
      const raw = await invoke("fetch_text", { url: tr.url });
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
    } catch (e) {
      toast("Subtitle failed: " + e);
    }
  }
  function cycleSubtitle() {
    if (!subTracks.length) { toast("No subtitles available"); return; }
    const next = subIndex >= subTracks.length - 1 ? -1 : subIndex + 1;
    selectSubtitle(next);
    toast(next < 0 ? "Subtitles off" : `Subtitles: ${subTracks[next].label || subTracks[next].lang}`);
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
    const paused = video.paused;
    q("#btnPlay").textContent = paused ? "▶" : "⏸";
    q("#btnPlay2").textContent = paused ? "▶" : "⏸";
  }
  function paintMute() {
    q("#btnMute").innerHTML = video.muted || video.volume === 0 ? ICO.mute : ICO.volume;
  }
  function nudge(delta) {
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
    flash(delta > 0 ? "r" : "l", delta > 0 ? `+${delta}s` : `${delta}s`);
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
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else wrap.requestFullscreen?.();
  }
  q("#btnPlay").onclick = togglePlay;
  q("#btnPlay2").onclick = togglePlay;
  q("#btnPrevEp").onclick = () => playEpisodeDelta(-1);
  q("#btnNextEp").onclick = () => playEpisodeDelta(1);
  q("#btnBack10").onclick = () => nudge(-10);
  q("#btnFwd10").onclick = () => nudge(10);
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
    } catch (e) { toast("Picture-in-picture unavailable: " + e); }
  };
  q("#btnCC").onclick = cycleSubtitle;
  q("#btnGear").onclick = () => (sheetOpen ? closeSheet() : openSheet());
  q("#playerRetry").onclick = () => {
    hideError();
    showLoading(true);
    const g = gen;
    if (currentProvider) loadFromServer(currentProvider, g);
    else tryServersInOrder(g);
  };
  q("#btnDl").onclick = () => downloadCurrent();
  // Back: pointerdown answers on the FIRST press (AniFam lesson — a click
  // can be swallowed while the chrome is waking or the stream is loading).
  const backBtn = q("#btnBack");
  backBtn.addEventListener("pointerdown", (e) => { e.stopPropagation(); goBack(); });
  backBtn.onclick = () => goBack();
  function goBack() {
    stop();
    if (window.Details) Details.showDetails();
  }
  q("#btnMini").onclick = () => (miniMode ? exitMini() : enterMini());
  els.miniClose.onclick = () => { stop(); if (window.Details) Details.showDetails(); };

  /* video events */
  video.addEventListener("play", () => { paintPlay(); wake(); });
  video.addEventListener("pause", () => { paintPlay(); wake(true); saveProgress(true); });
  video.addEventListener("waiting", () => showLoading(true));
  video.addEventListener("playing", () => showLoading(false));
  video.addEventListener("canplay", () => showLoading(false));
  video.addEventListener("loadedmetadata", paintMarks);
  // Resume: duration is only known once metadata loads (MANIFEST_PARSED is too early).
  video.addEventListener("loadedmetadata", () => {
    if (!pendingResume) return;
    const r = pendingResume; pendingResume = null;
    if (r > 10 && video.duration && r < video.duration - 30) {
      video.currentTime = r;
      toast(`Resumed at ${fmtTime(r)}`);
    }
  });
  video.addEventListener("timeupdate", paintTime);
  video.addEventListener("progress", paintBuffer);
  video.addEventListener("ended", () => {
    saveProgress(true);
    if (settings.autoNext) playEpisodeDelta(1, true);
  });
  video.addEventListener("ratechange", () => {
    perAnime().speed = video.playbackRate; savePerAnime();
    settings.speed = video.playbackRate; saveSettings();
  });
  // click = toggle controls (paused: resume), double-click = fullscreen or
  // left/right-half seek; hold (>400ms) = fast-forward while held.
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
    clickTimer = setTimeout(() => {
      if (video.paused) { togglePlay(); wake(true); }
      else if (wrap.classList.contains("idle")) wake(true);
      else hideChrome();
    }, 220);
  });
  video.addEventListener("dblclick", (e) => {
    clearTimeout(clickTimer);
    clearTimeout(holdTimer);
    const r = video.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (settings.doubleTapSkip && x < 0.33) nudge(-10);
    else if (settings.doubleTapSkip && x > 0.66) nudge(10);
    else toggleFullscreen();
  });
  video.addEventListener("wheel", (e) => {
    if (!settings.volGestures) return;
    e.preventDefault();
    volumeBy(e.deltaY < 0 ? 0.05 : -0.05);
  }, { passive: false });

  /* keyboard */
  document.addEventListener("keydown", (e) => {
    if (!ctx || wrap.closest(".hidden")) return;
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.code) {
      case "Space": case "KeyK": e.preventDefault(); togglePlay(); break;
      case "ArrowRight": e.preventDefault(); nudge(10); break;
      case "ArrowLeft": e.preventDefault(); nudge(-10); break;
      case "ArrowUp": e.preventDefault(); volumeBy(0.05); break;
      case "ArrowDown": e.preventDefault(); volumeBy(-0.05); break;
      case "KeyM": video.muted = !video.muted; paintMute(); break;
      case "KeyF": toggleFullscreen(); break;
      case "KeyN": playEpisodeDelta(1); break;
      case "KeyP": playEpisodeDelta(-1); break;
      case "KeyC": cycleSubtitle(); break;
      case "Escape":
        if (sheetOpen) closeSheet();
        else if (!document.fullscreenElement) goBack();
        break;
    }
  });

  function playEpisodeDelta(delta, auto) {
    if (!ctx || !window.Details) return;
    const counts = Details.epCounts();
    const next = ctx.episode + delta;
    if (next < 1 || next > counts[ctx.type]) {
      if (!auto) toast(delta > 0 ? "No next episode." : "This is the first episode.");
      return;
    }
    Details.playEpisode(next);
  }

  /* ---------- mini player ---------- */
  function enterMini() {
    miniMode = true;
    els.miniTitle.textContent = `${titleOf(ctx.details)} — Ep ${ctx.episode}`;
    els.miniSlot.appendChild(wrap);
    els.miniPlayer.classList.remove("hidden");
    if (window.Details) Details.showDetails();
    wake(true);
  }
  function exitMini() {
    miniMode = false;
    els.miniPlayer.classList.add("hidden");
    els.playerSlot.appendChild(wrap);
  }

  /* ---------- settings sheet ---------- */
  function openSheet() {
    sheetOpen = true;
    q("#pSheet").classList.remove("hidden");
    renderSheet();
    wake(true);
  }
  function closeSheet() {
    sheetOpen = false;
    q("#pSheet").classList.add("hidden");
  }
  function sheetRow(label, valueText, optsHtml) {
    return `<div class="p-sheet-row"><div><div class="lbl">${label}</div><div class="val">${valueText || ""}</div></div><div class="opt-row">${optsHtml || ""}</div></div>`;
  }
  function renderSheet() {
    const body = q("#sheetBody");
    const hasStream = !!hls || !!video.src;
    const noStream = `<span style="color:#888">Not available</span>`;
    let html = "";
    // Quality
    let qOpts = noStream;
    if (hls?.levels?.length) {
      qOpts = [`<button class="opt${hls.nextLevel === -1 ? " active" : ""}" data-q="-1">Auto</button>`]
        .concat(hls.levels.map((lv, i) =>
          `<button class="opt${hls.nextLevel === i ? " active" : ""}" data-q="${i}">${lv.height}p</button>`))
        .join("");
    }
    html += sheetRow("Quality", "", qOpts);
    // Audio
    let aOpts = noStream;
    if (hls?.audioTracks?.length) {
      aOpts = hls.audioTracks.map((tr, i) =>
        `<button class="opt${hls.audioTrack === i ? " active" : ""}" data-a="${i}">${esc(tr.name || tr.lang || "Audio " + (i + 1))}</button>`).join("");
    }
    html += sheetRow("Audio track", "", aOpts);
    // Server
    let sOpts = noStream;
    const order = serverOrder();
    if (ctx?.offline) sOpts = `<span style="color:#888">Downloaded copy</span>`;
    else if (order.length) {
      sOpts = order.map((srv) =>
        `<button class="opt${srv.id === currentProvider ? " active" : ""}" data-s="${esc(srv.id)}">${esc(srv.id)}${srv.default ? " ★" : ""}</button>`).join("");
    }
    html += sheetRow("Server", "", sOpts);
    // Download
    if (!ctx?.offline) html += sheetRow("Download", "", `<button class="opt" data-dl="1">Download episode</button>`);
    // Speed
    const spOpts = SPEEDS.map((s) =>
      `<button class="opt${video.playbackRate === s ? " active" : ""}" data-sp="${s}">${s.toFixed(s % 1 ? 2 : 1)}x</button>`).join("");
    html += sheetRow("Playback speed", "", spOpts);
    // Auto Skip / Auto Next
    html += `<div class="p-sheet-row"><div><div class="lbl">Auto Skip</div><div class="val">Skip intro / outro automatically</div></div>
      <label class="switch"><input type="checkbox" id="swAutoSkip" ${settings.autoSkip ? "checked" : ""}><span class="sl"></span></label></div>`;
    html += `<div class="p-sheet-row"><div><div class="lbl">Auto Next</div><div class="val">Play the next episode automatically</div></div>
      <label class="switch"><input type="checkbox" id="swAutoNext" ${settings.autoNext ? "checked" : ""}><span class="sl"></span></label></div>`;
    html += `<div class="p-sheet-row"><div><div class="lbl">Subtitles</div><div class="val">${subIndex >= 0 ? esc(subTracks[subIndex]?.label || "") : "Off"}</div></div>
      <div class="opt-row"><button class="opt" data-cc="1">Change</button></div></div>`;
    body.innerHTML = html;
    body.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => {
      hls.nextLevel = Number(b.dataset.q);
      renderSheet();
    });
    body.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => {
      hls.audioTrack = Number(b.dataset.a);
      renderSheet();
    });
    body.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => {
      closeSheet();
      showLoading(true);
      loadFromServer(b.dataset.s, gen);
    });
    body.querySelectorAll("[data-dl]").forEach((b) => b.onclick = () => { closeSheet(); downloadCurrent(); });
    body.querySelectorAll("[data-sp]").forEach((b) => b.onclick = () => {
      video.playbackRate = Number(b.dataset.sp);
      pToast(`Speed ${video.playbackRate}×`);
      renderSheet();
    });
    body.querySelectorAll("[data-cc]").forEach((b) => b.onclick = () => { cycleSubtitle(); renderSheet(); });
    const swS = body.querySelector("#swAutoSkip");
    if (swS) swS.onchange = () => { settings.autoSkip = swS.checked; saveSettings(); };
    const swN = body.querySelector("#swAutoNext");
    if (swN) swN.onchange = () => { settings.autoNext = swN.checked; saveSettings(); };
    if (!hasStream) {
      body.querySelectorAll(".opt").forEach((b) => { if (!b.dataset.dl) b.disabled = true; });
    }
  }

  /* ---------- downloads ---------- */
  async function downloadCurrent() {
    if (!ctx) return;
    try {
      const res = await invoke("dl_start", {
        anilistId: ctx.details.anilistId, malId: ctx.details.malId || 0,
        episode: ctx.episode, type: ctx.type, provider: currentProvider || "shiro",
        title: titleOf(ctx.details), cover: coverOf(ctx.details),
      });
      toast(`Download queued: Ep ${ctx.episode} — see Downloads`);
      console.log("dl_start", res);
    } catch (e) {
      toast("Download failed to start: " + e);
    }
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
      toast("Download failed to start: " + e);
    }
  }

  /* ---------- offline playback (downloaded episode) ---------- */
  async function playOffline(details, dl, url) {
    gen++;
    const g = gen;
    ctx = { details, episode: dl.episode, type: dl.type_ || "sub", offline: true, dlId: dl.id };
    if (miniMode) exitMini();
    els.playerSlot.appendChild(wrap);
    q("#pTitle").textContent = `${titleOf(details)} — Episode ${dl.episode} (Downloaded)`;
    q("#playerError").classList.add("hidden");
    q("#skipBox").classList.add("hidden");
    closeSheet();
    showLoading(true);
    video.playbackRate = perAnime().speed || settings.speed || 1;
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
    video.querySelectorAll("track").forEach((t) => t.remove());
    await ensureProxyBase();
    const resumeAt = getProgress(details.anilistId, dl.episode);
    if (window.Hls && Hls.isSupported()) {
      if (hls) { try { hls.destroy(); } catch { /* ignore */ } }
      hls = new Hls({ maxBufferLength: 60 });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (g !== gen) return;
        showLoading(false);
        pendingResume = resumeAt;
        video.play().catch(() => {});
        pushHistory();
      });
      hls.on(Hls.Events.ERROR, (_e, err) => {
        if (!err.fatal) return;
        showError("Offline playback error: " + (err.details || err.type));
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url;
      video.addEventListener("loadedmetadata", () => {
        if (g !== gen) return;
        showLoading(false);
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
    open, stop,
    stopIfPlaying() {
      // Mini-player keeps playing while browsing — only stop inline playback.
      if (ctx && !miniMode) stop();
    },
    isPlaying: () => !!ctx,
    get ctx() { return ctx; },
    downloadEpisode,
    downloadCurrent,
    playOffline,
    mount() { els.playerSlot.appendChild(wrap); },
  };
  // mount the player into the details slot on load
  els.playerSlot.appendChild(wrap);
})();
