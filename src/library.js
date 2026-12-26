/* AniStation v0.4.0 — My List, Watch History, Downloads.
 * My List: poster grid + status filter chips (Watching / Plan to watch /
 * Completed / On hold / Dropped / Rewatching); each item keeps its status
 * (change it from the card's status menu). Watch History: full list,
 * newest first, Clear history. Downloads: real offline episodes —
 * grouped by anime; tapping an anime opens its per-anime DownloadList
 * (episode state: downloaded / queued / progress / size + delete).
 * Offline playback goes through the Rust loopback proxy:
 * <proxy>/dl/<id>/master.m3u8 (see downloads.rs / hls.rs). */
(function () {
  const LIST_STATUSES = ["All", "Watching", "Plan to watch", "Completed", "On hold", "Dropped", "Rewatching"];
  let myListFilter = "All";

  /* ---------- My List ---------- */
  window.renderMyList = function () {
    if (window.Player) Player.stopIfPlaying();
    showView("view-mylist");
    els.appbarTitle.textContent = "";
    const filters = $("mylistFilters");
    filters.innerHTML = "";
    LIST_STATUSES.forEach((s) => {
      const b = document.createElement("button");
      b.className = "chip" + (myListFilter === s ? " active" : "");
      b.textContent = s;
      b.onclick = () => { myListFilter = s; renderMyList(); };
      filters.appendChild(b);
    });
    const grid = $("cardsMyList");
    grid.innerHTML = "";
    const all = myList();
    let list = Object.values(all);
    if (myListFilter !== "All") list = list.filter((it) => (it.listStatus || "Plan to watch") === myListFilter);
    /* Perf: a big list (200+) rendered synchronously froze the page
     * change. First chunk paints immediately, the rest fills in
     * idle batches; the generation counter cancels stale batches
     * when the filter changes or the page is re-opened. */
    const gen = ++renderMyList._gen;
    const buildCard = (it) => {
      const card = cardEl(it);
      const badge = document.createElement("div");
      badge.className = "s";
      badge.textContent = it.listStatus || "Plan to watch";
      badge.style.cssText = "cursor:pointer;color:var(--muted)";
      badge.title = "Change status";
      badge.onclick = (e) => {
        e.stopPropagation();
        openStatusMenu(e, it);
      };
      card.appendChild(badge);
      return card;
    };
    const CHUNK = 60;
    const first = document.createDocumentFragment();
    list.slice(0, CHUNK).forEach((it) => first.appendChild(buildCard(it)));
    grid.appendChild(first);
    if (list.length > CHUNK) {
      let i = CHUNK;
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 16));
      const step = () => {
        if (gen !== renderMyList._gen) return;
        const frag = document.createDocumentFragment();
        list.slice(i, i + CHUNK).forEach((it) => frag.appendChild(buildCard(it)));
        grid.appendChild(frag);
        i += CHUNK;
        if (i < list.length) idle(step);
      };
      idle(step);
    }
    $("mylistEmpty").classList.toggle("hidden", list.length > 0 || Object.keys(all).length > 0);
    if (Object.keys(all).length === 0) $("mylistEmpty").classList.remove("hidden");
    if (window.renderMyListBadge) renderMyListBadge();
  };
  renderMyList._gen = 0;
  function openStatusMenu(e, item) {
    const menu = els.kebabMenu;
    menu.innerHTML = "";
    ["Watching", "Plan to watch", "Completed", "On hold", "Dropped", "Rewatching"].forEach((s) => {
      const b = document.createElement("button");
      b.innerHTML = (item.listStatus === s ? `${ICO.check} ` : "") + esc(s);
      b.onclick = () => {
        menu.classList.add("hidden");
        const list = myList();
        if (list[item.anilistId]) {
          list[item.anilistId].listStatus = s;
          store.set("as_mylist", list);
          renderMyList();
          toast(`Marked as ${s}`);
        }
      };
      menu.appendChild(b);
    });
    const rm = document.createElement("button");
    rm.textContent = "Remove from list";
    rm.onclick = () => {
      menu.classList.add("hidden");
      const list = myList();
      delete list[item.anilistId];
      store.set("as_mylist", list);
      renderMyList();
    };
    menu.appendChild(rm);
    menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + "px";
    menu.style.top = e.clientY + "px";
    menu.classList.remove("hidden");
  }

  /* ---------- Watch History ---------- */
  window.renderHistory = function () {
    if (window.Player) Player.stopIfPlaying();
    showView("view-history");
    els.appbarTitle.textContent = "";
    const list = $("historyList");
    list.innerHTML = "";
    const h = historyList();
    h.forEach((it) => {
      const prog = getProgress(it.anilistId, it.episode);
      const dur = (it.duration || 0) * 60;
      const pct = dur > 0 && prog > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : 0;
      const left = dur > 0 && prog > 0 ? `Episode ${it.episode} • ${Math.max(0, Math.round((dur - prog) / 60))}m left` : `Episode ${it.episode} • ${it.type || "sub"}`;
      const row = document.createElement("div");
      row.className = "history-row";
      row.innerHTML = `<img src="${esc(imgUrl(it.cover || ""))}" data-raw="${esc(it.cover || "")}" alt="" loading="lazy" decoding="async">
        <div class="h-info"><div class="h-title">${esc(it.title)}</div>
        <div class="h-sub">${esc(left)} · ${esc(relTime(it.at))}</div>
        ${pct > 0 ? `<div class="h-prog"><i style="width:${pct}%"></i></div>` : ""}</div>`;
      row.onclick = () => openDetails(it.anilistId);
      list.appendChild(row);
    });
    $("historyEmpty").classList.toggle("hidden", h.length > 0);
  };
  $("clearHistoryBtn").onclick = async () => {
    if (await confirmDialog("Clear history?", "This removes all watch history and resume positions.", "Clear")) {
      store.set("as_history", []);
      Object.keys(localStorage).filter((k) => k.startsWith("as_prog_") || k.startsWith("as_watched_"))
        .forEach((k) => store.del(k));
      renderHistory();
      toast("History cleared");
    }
  };

  /* ---------- Downloads ---------- */
  let dlPoll = 0;
  let dlItems = [];
  // The anime whose per-episode download sub-page is open, so the 2 s
  // poller can live-update it too — the sub-page used to be a frozen
  // snapshot, which is why its byte count never moved.
  let dlOpenGroup = null;
  let dlOpenTitle = "";
  let dlOpenCover = "";
  window.renderDownloads = async function () {
    if (window.Player) Player.stopIfPlaying();
    dlOpenGroup = null;
    showView("view-downloads");
    els.appbarTitle.textContent = "";
    try {
      const d = await invoke("get_download_dir");
      $("dlDirLine").textContent = "Location: " + (d.dir || d || "");
    } catch { $("dlDirLine").textContent = ""; }
    await refreshDownloads();
    clearInterval(dlPoll);
    dlPoll = setInterval(async () => {
      // Poll on the Downloads list AND on an open per-anime download
      // sub-page (view-sub); skip everywhere else.
      const onList = currentView === "view-downloads" && !document.querySelector("#view-downloads").classList.contains("hidden");
      const onDlSub = currentView === "view-sub" && dlOpenGroup != null;
      if (!onList && !onDlSub) return;
      const before = JSON.stringify(dlItems);
      await refreshDownloads(true);
      if (JSON.stringify(dlItems) !== before) {
        renderDownloadList();
        if (onDlSub) {
          const eps = dlItems.filter((x) => x.anilistId === dlOpenGroup);
          if (eps.length) openDownloadList({ anilistId: dlOpenGroup, title: dlOpenTitle, cover: dlOpenCover, eps });
        }
      }
    }, 2000);
  };
  async function refreshDownloads(quiet) {
    try {
      dlItems = await invoke("dl_list");
    } catch (e) {
      if (!quiet) toast("Downloads unavailable right now.");
      dlItems = [];
    }
    renderDownloadList();
  }
  function renderDownloadList() {
    const listEl = $("dlList");
    listEl.innerHTML = "";
    $("dlEmpty").classList.toggle("hidden", dlItems.length > 0);
    // group by anime
    const groups = {};
    dlItems.forEach((d) => {
      const k = d.anilistId;
      groups[k] = groups[k] || { anilistId: d.anilistId, title: d.title, cover: d.cover, eps: [] };
      groups[k].eps.push(d);
    });
    Object.values(groups).forEach((g) => {
      g.eps.sort((a, b) => a.episode - b.episode);
      const done = g.eps.filter((e) => e.status === "done").length;
      const row = document.createElement("div");
      row.className = "dl-row";
      row.style.cursor = "pointer";
      row.innerHTML = `<img src="${esc(imgUrl(g.cover || ""))}" data-raw="${esc(g.cover || "")}" alt="" loading="lazy" decoding="async">
        <div class="dl-info"><div class="dl-title">${esc(g.title)}</div>
        <div class="dl-sub">${g.eps.length} episode${g.eps.length > 1 ? "s" : ""} · ${done} downloaded</div></div>
        <span class="chev" style="color:var(--muted)">${ICO.chevronRight}</span>`;
      row.onclick = () => openDownloadList(g);
      listEl.appendChild(row);
    });
  }
  /* Per-anime DownloadList: per-episode state + delete + play offline. */
  function openDownloadList(group) {
    dlOpenGroup = group.anilistId;
    dlOpenTitle = group.title;
    dlOpenCover = group.cover || "";
    openSubPage(`${group.title} — Downloads`, (body) => {
      body.innerHTML = "";
      group.eps.forEach((d) => {
        const row = document.createElement("div");
        row.className = "dl-row";
        const pct = d.sizeBytes > 0 ? Math.round((d.downloadedBytes / d.sizeBytes) * 100) : 0;
        const segs = d.totalSegments > 0 ? ` · ${d.downloadedSegments || 0}/${d.totalSegments} segs` : "";
        // The old line always showed "0% (X / 0 B)" because the total
        // was unknown until the download finished. Now the total is a
        // live estimate, so the percentage is real; before the first
        // segment lands the segment count is shown instead of "0 B".
        const prog = d.sizeBytes > 0
          ? `${pct}% (${fmtBytes(d.downloadedBytes)} / ${fmtBytes(d.sizeBytes)}${segs})`
          : d.totalSegments > 0
            ? `${d.downloadedSegments || 0}/${d.totalSegments} segs (${fmtBytes(d.downloadedBytes)} so far)`
            : `${fmtBytes(d.downloadedBytes)} so far`;
        const state = d.status === "done" ? `Downloaded · ${fmtBytes(d.sizeBytes)}${d.quality ? " · " + esc(d.quality) : ""}`
          : d.status === "error" ? `Failed: ${esc(d.error || "unknown error")}`
          : d.status === "paused" ? `Paused — ${prog}`
          : `Downloading… ${prog}`;
        row.innerHTML = `<img src="${esc(imgUrl(group.cover || ""))}" data-raw="${esc(group.cover || "")}" alt="" loading="lazy" decoding="async">
          <div class="dl-info"><div class="dl-title">Episode ${d.episode} (${esc(d.type_ || "sub")})</div>
          <div class="dl-sub">${state}</div>
          ${d.status === "downloading" || d.status === "paused" ? `<div class="dl-prog"><i style="width:${pct}%"></i></div>` : ""}</div>
          ${d.status === "done" ? `<button class="btn small" data-play="1">${ICO.play} Play</button>` : ""}
          ${d.status === "downloading" ? `<button class="btn small" data-pause="1">${ICO.pause} Pause</button>` : ""}
          ${d.status === "paused" ? `<button class="btn small" data-resume="1">${ICO.play} Resume</button>` : ""}
          <button class="btn small" data-del="1">Delete</button>`;
        row.querySelector("[data-del]").onclick = async () => {
          if (await confirmDialog("Delete download?", `Delete Episode ${d.episode} of ${group.title} from this device?`, "Delete")) {
            await invoke("dl_delete", { id: d.id });
            await refreshDownloads();
            openDownloadList({ ...group, eps: dlItems.filter((x) => x.anilistId === group.anilistId) });
            toast("Download deleted");
          }
        };
        const playBtn = row.querySelector("[data-play]");
        if (playBtn) playBtn.onclick = () => playOffline(d);
        const pauseBtn = row.querySelector("[data-pause]");
        if (pauseBtn) pauseBtn.onclick = async () => {
          await invoke("dl_pause", { id: d.id });
          await refreshDownloads();
          openDownloadList({ ...group, eps: dlItems.filter((x) => x.anilistId === group.anilistId) });
        };
        const resumeBtn = row.querySelector("[data-resume]");
        if (resumeBtn) resumeBtn.onclick = async () => {
          const r = await invoke("dl_resume", { id: d.id });
          if (r && r.resumed === false) {
            toast("Download isn't running anymore — queue the episode again to restart it.");
            return;
          }
          await refreshDownloads();
          openDownloadList({ ...group, eps: dlItems.filter((x) => x.anilistId === group.anilistId) });
        };
        body.appendChild(row);
      });
      if (!group.eps.length) body.innerHTML = `<p class="muted">No episodes downloaded for this anime.</p>`;
      const back = document.createElement("button");
      back.className = "btn small";
      back.innerHTML = `${ICO.chevronLeft} All downloads`;
      back.style.marginTop = "14px";
      back.onclick = () => renderDownloads();
      body.appendChild(back);
    });
  }
  /* Offline playback: the Rust proxy serves the saved playlist +
   * segments. v0.5.5: a downloaded episode no longer depends on
   * api_details — during the upstream API break that call 401s and
   * downloaded Play was dead even though every byte was on disk.
   * Rich details are still used when the API answers quickly (the
   * online path is unchanged); otherwise the manifest row itself
   * (title / cover / episode) is enough to play and to navigate
   * next/previous between downloaded episodes. */
  async function playOffline(d) {
    try {
      await ensureProxyBase();
      const url = `${proxyBase}/dl/${encodeURIComponent(d.id)}/master.m3u8`;
      const det = await Promise.race([
        invoke("api_details", { id: String(d.anilistId) }).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
      ]);
      const details = det || EpisodeNav.localDetailsFromDownload(d);
      if (window.Player?.playOffline) Player.playOffline(details, d, url, false, "downloads");
      else toast("Offline player not ready — try again.");
    } catch (e) {
      toast("Offline playback failed. Try again.");
    }
  }
})();
