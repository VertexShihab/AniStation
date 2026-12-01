/* AniStation Desktop v0.2.0 — details page.
 * Player sits at the TOP of this page (inline, YouTube-style) — the
 * episode plays above the tabs, not on a separate screen. Tabs:
 * Episodes / Watch order / More like this. Characters + Relations rows
 * below the tabs (the details API returns them; the video never
 * scrolled that far, the APK data has them). */
(function () {
  let currentDetails = null;
  let currentType = "sub";
  let currentEp = 1;
  let activeTab = "episodes";

  const elsD = {};
  ["detailsLoading","detailsError","detailsBody","dCover","dTitle","dMeta","dSubMeta",
   "dDesc","dDescMore","dDescWrap","dGenres","dWatch","dMyList","dBulkDl","dLike","dLikeN",
   "dDislike","dDislikeN","dAudioPill","dServerPill","dNextAiring","dLinks",
   "cardsWatchOrder","woEmpty","tabEpisodes","tabWatchOrder","tabMoreLike",
   "tabBodyEpisodes","tabBodyWatchOrder","tabBodyMoreLike","epSub","epDub",
   "epList","bulkBox","bulkFrom","bulkTo","bulkStart","bulkCancel",
   "cardsRecs","recsEmpty","cardsRelations","cardsChars","secRelations","secChars"
  ].forEach((id) => { elsD[id] = $(id); });

  function epCounts() {
    const a = currentDetails?.availability || {};
    return { sub: a.sub || 0, dub: a.dub || 0 };
  }
  function preferredProvider() {
    const pa = settings.perAnime[currentDetails?.anilistId] || {};
    if (pa.server) return pa.server;
    if (settings.defaultServer && settings.defaultServer !== "auto") return settings.defaultServer;
    return "shiro";
  }

  window.openDetails = function (anilistId) {
    // Stop inline playback (mini-player keeps playing — that is its job).
    if (window.Player) Player.stopIfPlaying();
    showView("view-details");
    els.appbarTitle.textContent = "";
    elsD.detailsBody.classList.add("hidden");
    elsD.detailsError.classList.add("hidden");
    showLoading(elsD.detailsLoading, "Loading…");
    invoke("api_details", { id: String(anilistId) })
      .then((d) => renderDetails(d))
      .catch((e) => {
        hideLoading(elsD.detailsLoading);
        elsD.detailsError.textContent = "Could not load details: " + e;
        elsD.detailsError.classList.remove("hidden");
      });
  };

  function renderDetails(d) {
    currentDetails = d;
    currentType = "sub";
    currentEp = 1;
    activeTab = "episodes";
    hideLoading(elsD.detailsLoading);
    elsD.detailsBody.classList.remove("hidden");
    elsD.dCover.src = imgUrl(coverOf(d));
    elsD.dCover.dataset.raw = coverOf(d);
    elsD.dCover.dataset.fallback = d.thumbnailImage || "";
    elsD.dTitle.textContent = titleOf(d);
    const meta = [];
    if (d.format) meta.push(d.format);
    if (d.status) meta.push(d.status);
    if (d.seasonYear) meta.push(`${d.season || ""} ${d.seasonYear}`.trim());
    if (d.averageScore) meta.push(`★ ${d.averageScore / 10}`);
    if (d.totalEpisodes) meta.push(`${d.totalEpisodes} episodes`);
    if (d.duration) meta.push(`${d.duration} min/ep`);
    if (d.studios?.length) meta.push(d.studios.map((s) => s.name).join(", "));
    elsD.dMeta.textContent = meta.join("  ·  ");
    const sub = [];
    if (d.popularity) sub.push(`${(d.popularity / 1000).toFixed(1)}K popularity`);
    if (d.trending) sub.push(`#${d.trending} trending`);
    if (d.source) sub.push(`Source: ${d.source}`);
    elsD.dSubMeta.textContent = sub.join("  ·  ");
    elsD.dDesc.innerHTML = d.description || "";
    elsD.dDesc.classList.add("clamped");
    elsD.dDescMore.classList.toggle("hidden", !d.description || d.description.length < 200);
    elsD.dDescMore.textContent = "…more";
    elsD.dGenres.innerHTML = (d.genres || []).map((g) => `<span class="genre">${esc(g)}</span>`).join("");
    const na = d.nextAiringEpisode;
    elsD.dNextAiring.textContent = na
      ? `Next episode ${na.episodeNumber} airs ${new Date(na.airingAt * 1000).toLocaleString()}`
      : "";
    elsD.dLinks.innerHTML =
      (d.anilistId ? `<a data-url="https://anilist.co/anime/${d.anilistId}">AniList ↗</a>` : "") +
      (d.malId ? `<a data-url="https://myanimelist.net/anime/${d.malId}">MyAnimeList ↗</a>` : "");
    elsD.dLinks.querySelectorAll("a").forEach((a) =>
      a.addEventListener("click", () => invoke("open_url", { url: a.dataset.url })));
    updateMyListBtn();
    updateLikeButtons();
    renderTabs();
    renderEpisodeList();
    // watch order / recommendations / relations / characters
    fillCards(elsD.cardsWatchOrder, d.watchOrder || []);
    elsD.woEmpty.classList.toggle("hidden", (d.watchOrder || []).length > 0);
    fillCards(elsD.cardsRecs, (d.recommendations || []).map((r) => r.anime || r));
    elsD.recsEmpty.classList.toggle("hidden", (d.recommendations || []).length > 0);
    fillCards(elsD.cardsRelations, (d.relations || []).map((r) => r.anime || r));
    elsD.secRelations.classList.toggle("hidden", !(d.relations || []).length);
    elsD.cardsChars.innerHTML = "";
    (d.characters || []).forEach((c) => {
      const name = typeof c.name === "string" ? c.name : ((c.name && (c.name.full || c.name.first)) || "—");
      const img = typeof c.image === "string" ? c.image : ((c.image && (c.image.large || c.image.medium)) || "");
      const div = document.createElement("div");
      div.className = "card";
      div.innerHTML = `<img src="${esc(imgUrl(img))}" data-raw="${esc(img)}" alt="" loading="lazy"><div class="t">${esc(name)}</div><div class="s">${esc(c.role || "")}</div>`;
      elsD.cardsChars.appendChild(div);
    });
    elsD.secChars.classList.toggle("hidden", !(d.characters || []).length);
    elsD.bulkBox.classList.add("hidden");
    const counts = epCounts();
    elsD.bulkFrom.value = 1;
    elsD.bulkTo.value = counts.sub || counts.dub || 1;
    elsD.bulkTo.max = counts.sub || counts.dub || 1;
  }

  function updateMyListBtn() {
    if (!currentDetails) return;
    const saved = !!myList()[currentDetails.anilistId];
    elsD.dMyList.textContent = saved ? "✓ In your list" : "Add to list";
  }
  elsD.dWatch.onclick = () => {
    const counts = epCounts();
    const ep = counts[currentType] > 0 ? 1 : (counts.sub > 0 ? 1 : 0);
    if (ep > 0) playEpisode(ep);
    else toast("No episodes available yet.");
  };
  elsD.dMyList.onclick = () => {
    if (!currentDetails) return;
    const list = myList();
    const id = currentDetails.anilistId;
    if (list[id]) { delete list[id]; toast("Removed from My List"); }
    else {
      list[id] = { anilistId: id, malId: currentDetails.malId, title: titleOf(currentDetails),
        coverImage: currentDetails.coverImage, averageScore: currentDetails.averageScore,
        format: currentDetails.format, status: currentDetails.status, listStatus: "Plan to watch" };
      toast("Added to My List");
    }
    store.set("as_mylist", list);
    updateMyListBtn();
  };
  function likeState() {
    return store.get(`as_likes_${currentDetails?.anilistId}`, { like: false, dislike: false });
  }
  function updateLikeButtons() {
    const s = likeState();
    elsD.dLikeN.textContent = s.like ? 1 : 0;
    elsD.dDislikeN.textContent = s.dislike ? 1 : 0;
  }
  elsD.dLike.onclick = () => {
    const s = likeState();
    s.like = !s.like;
    if (s.like) s.dislike = false;
    store.set(`as_likes_${currentDetails.anilistId}`, s);
    updateLikeButtons();
  };
  elsD.dDislike.onclick = () => {
    const s = likeState();
    s.dislike = !s.dislike;
    if (s.dislike) s.like = false;
    store.set(`as_likes_${currentDetails.anilistId}`, s);
    updateLikeButtons();
  };
  elsD.dDescMore.onclick = () => {
    const clamped = elsD.dDesc.classList.toggle("clamped");
    elsD.dDescMore.textContent = clamped ? "…more" : "Show less";
  };
  elsD.dAudioPill.onclick = () => {
    const counts = epCounts();
    const next = currentType === "sub" ? "dub" : "sub";
    if (counts[next] === 0) { toast(`No ${next} episodes for this anime.`); return; }
    currentType = next;
    renderEpisodeList();
    toast(`Audio: ${next === "sub" ? "Subtitled" : "Dubbed"}`);
  };
  elsD.dServerPill.onclick = () => {
    if (window.Player?.isPlaying()) {
      toast("Use the ⚙ button in the player to switch server.");
    } else {
      toast("Play an episode first, then switch server from the player settings.");
    }
  };

  /* tabs */
  function renderTabs() {
    elsD.tabEpisodes.classList.toggle("active", activeTab === "episodes");
    elsD.tabWatchOrder.classList.toggle("active", activeTab === "watchorder");
    elsD.tabMoreLike.classList.toggle("active", activeTab === "morelike");
    elsD.tabBodyEpisodes.classList.toggle("hidden", activeTab !== "episodes");
    elsD.tabBodyWatchOrder.classList.toggle("hidden", activeTab !== "watchorder");
    elsD.tabBodyMoreLike.classList.toggle("hidden", activeTab !== "morelike");
  }
  elsD.tabEpisodes.onclick = () => { activeTab = "episodes"; renderTabs(); };
  elsD.tabWatchOrder.onclick = () => { activeTab = "watchorder"; renderTabs(); };
  elsD.tabMoreLike.onclick = () => { activeTab = "morelike"; renderTabs(); };

  /* episode list */
  function renderEpisodeList() {
    const counts = epCounts();
    const n = counts[currentType];
    elsD.epSub.classList.toggle("active", currentType === "sub");
    elsD.epDub.classList.toggle("active", currentType === "dub");
    elsD.epSub.disabled = counts.sub === 0;
    elsD.epDub.disabled = counts.dub === 0;
    elsD.epList.innerHTML = "";
    if (n === 0) {
      elsD.epList.innerHTML = `<span class="muted">No ${currentType} episodes available.</span>`;
      return;
    }
    const watched = store.get(`as_watched_${currentDetails.anilistId}`, []);
    for (let ep = 1; ep <= n; ep++) {
      const row = document.createElement("div");
      row.className = "ep-row" + (watched.includes(ep) ? " watched" : "");
      const prog = getProgress(currentDetails.anilistId, ep);
      const dur = (currentDetails.duration || 0) * 60;
      const pct = dur > 0 && prog > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : 0;
      row.innerHTML = `<div class="ep-thumb"><img src="${esc(imgUrl(coverOf(currentDetails)))}" data-raw="${esc(coverOf(currentDetails))}" alt="" loading="lazy"><span class="ep-badge">EP ${ep}</span></div>
        <div class="ep-info"><div class="ep-title">Episode ${ep}</div>
        <div class="ep-sub">${currentDetails.duration ? currentDetails.duration + " min" : ""}${watched.includes(ep) ? " · Watched" : ""}</div>
        ${pct > 0 ? `<div class="ep-prog"><i style="width:${pct}%"></i></div>` : ""}</div>
        <button class="kebab" title="More">⋮</button>`;
      row.onclick = () => playEpisode(ep);
      row.querySelector(".kebab").onclick = (e) => { e.stopPropagation(); openKebab(e, ep); };
      elsD.epList.appendChild(row);
    }
  }
  elsD.epSub.onclick = () => { currentType = "sub"; renderEpisodeList(); };
  elsD.epDub.onclick = () => { currentType = "dub"; renderEpisodeList(); };

  /* single-episode download from the kebab menu: uses the details page's
     own context (currentDetails), NOT the player — the player may be
     stopped when the user opens the menu, and downloadEpisode() silently
     no-ops when its ctx is null. */
  async function downloadOne(ep) {
    try {
      await invoke("dl_start", {
        anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0,
        episode: ep, type: currentType, provider: preferredProvider(),
        title: titleOf(currentDetails), cover: coverOf(currentDetails),
      });
      toast(`Download queued: Ep ${ep}`);
    } catch (err) { toast("Download failed to start: " + err); }
  }
  function openKebab(e, ep) {
    const menu = els.kebabMenu;
    menu.innerHTML = "";
    const watched = store.get(`as_watched_${currentDetails.anilistId}`, []);
    const isWatched = watched.includes(ep);
    const items = [
      ["Download episode", () => downloadOne(ep)],
      [isWatched ? "Mark as unwatched" : "Mark watched", () => {
        const w = store.get(`as_watched_${currentDetails.anilistId}`, []);
        if (isWatched) store.set(`as_watched_${currentDetails.anilistId}`, w.filter((x) => x !== ep));
        else { w.push(ep); store.set(`as_watched_${currentDetails.anilistId}`, w); }
        renderEpisodeList();
      }],
      ["Copy link", () => {
        const url = `https://anilist.co/anime/${currentDetails.anilistId}`;
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast("Link copied")).catch(() => toast(url));
        else toast(url);
      }],
    ];
    items.forEach(([label, fn]) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = () => { menu.classList.add("hidden"); fn(); };
      menu.appendChild(b);
    });
    menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + "px";
    menu.style.top = e.clientY + "px";
    menu.classList.remove("hidden");
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#kebabMenu") && !e.target.closest(".kebab")) els.kebabMenu.classList.add("hidden");
  });

  /* bulk download: episode-range picker + queue, skips already-downloaded */
  elsD.dBulkDl.onclick = () => {
    const counts = epCounts();
    if ((counts.sub + counts.dub) === 0) { toast("No episodes to download yet."); return; }
    elsD.bulkBox.classList.toggle("hidden");
    elsD.bulkTo.max = counts[currentType];
    if (Number(elsD.bulkTo.value) > counts[currentType]) elsD.bulkTo.value = counts[currentType];
  };
  elsD.bulkCancel.onclick = () => elsD.bulkBox.classList.add("hidden");
  elsD.bulkStart.onclick = async () => {
    const from = Math.max(1, Number(elsD.bulkFrom.value) || 1);
    const to = Math.max(from, Number(elsD.bulkTo.value) || from);
    elsD.bulkBox.classList.add("hidden");
    let already = [];
    try {
      const list = await invoke("dl_list");
      already = (list || []).filter((d) => d.anilistId === currentDetails.anilistId && d.type_ === currentType && d.status === "done").map((d) => d.episode);
    } catch { /* downloads unavailable: queue everything */ }
    const queue = [];
    for (let ep = from; ep <= to; ep++) if (!already.includes(ep)) queue.push(ep);
    if (!queue.length) { toast("Those episodes are already downloaded."); return; }
    toast(`Queueing Ep ${queue[0]}–${queue[queue.length - 1]} (${queue.length} episode${queue.length > 1 ? "s" : ""})…`);
    for (const ep of queue) {
      try {
        await invoke("dl_start", {
          anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0,
          episode: ep, type: currentType, provider: preferredProvider(),
          title: titleOf(currentDetails), cover: coverOf(currentDetails),
        });
      } catch (err) { console.warn("bulk dl failed ep", ep, err); }
    }
    toast(`Bulk download queued — track progress in Downloads`);
  };

  /* play */
  function playEpisode(ep) {
    currentEp = ep;
    if (!window.Player) return;
    Player.open({ details: currentDetails, episode: ep, type: currentType });
    // scroll the player into view
    els.playerSlot.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function showDetails() {
    showView("view-details");
  }

  window.Details = {
    playEpisode,
    showDetails,
    epCounts,
    get currentDetails() { return currentDetails; },
    get currentType() { return currentType; },
    get currentEp() { return currentEp; },
  };
})();
