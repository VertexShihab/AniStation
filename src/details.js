/* AniStation v0.5.0 — details page.
 * v0.3.0: the player is a POPUP overlay (player.js), not inline here —
 * Watch / episode rows open the popup. Tabs: Episodes / Watch order /
 * More like this. Characters + Relations rows below the tabs (the
 * details API returns them; the video never scrolled that far, the
 * APK data has them). "Add to list" opens the status chooser sheet;
 * "Download" opens the Download All sheet (no ads on desktop).
 * v0.5.0: episode RANGE picker (Option 4, picked by the user) — a
 * dropdown at the far right of the tabs row. Ranges come from
 * episodeRanges.js, derived at render time from the live episode
 * count, so new episodes grow the list on their own.
 * v0.5.1: AniFam-style episodes header row ("Episodes · N episodes"
 * + a Search episode box + the range dropdown, directly above the
 * episode rows). The range picker MOVED here from the tabs row.
 * Search matches the episode number as a substring ("11" finds
 * 11, 110-119, 111...) across ALL episodes of the current Sub/Dub
 * list and ignores the range while a query is active; clearing the
 * search restores the range view. */
(function () {
  let currentDetails = null;
  let currentType = "sub";
  let currentEp = 1;
  let activeTab = "episodes";
  let currentRangeStart = 1;
  let epQuery = "";
  /* v0.5.3: "Newest first" sort for the episode list — a global
   * persisted pref (as_ep_newest_first), oldest first by default.
   * It only reorders what the range picker / search already
   * selected (see visibleEpisodes + episodeSort.js). */
  let epNewestFirst = store.get("as_ep_newest_first", false);

  const elsD = {};
  ["detailsLoading","detailsError","detailsBody","dCover","dTitle","dMeta","dSubMeta","dBannerImg",
   "dDesc","dDescMore","dDescWrap","dGenres","dWatch","dMyList","dBulkDl","dLike","dLikeN",
   "dDislike","dDislikeN","dAudioPill","dServerPill","dNextAiring","dLinks",
   "cardsWatchOrder","woEmpty","tabEpisodes","tabWatchOrder","tabMoreLike",
   "tabBodyEpisodes","tabBodyWatchOrder","tabBodyMoreLike","epSub","epDub",
   "epList","bulkBox","bulkFrom","bulkTo","bulkStart","bulkCancel",
   "epSearch","epCount","epSortBtn",
   "cardsRecs","recsEmpty","cardsRelations","cardsChars","secRelations","secChars",
   "epRangeWrap","epRangeBtn","epRangeLabel","epRangeMenu"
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
      .then((d) => {
        renderDetails(d);
        // Prefetch episode 1 (servers + sources) so Watch opens fast.
        if (window.Player?.prefetch) Player.prefetch(d, 1, "sub");
      })
      .catch((e) => {
        hideLoading(elsD.detailsLoading);
        elsD.detailsError.textContent = "Could not load details. Check your connection and try again.";
        elsD.detailsError.classList.remove("hidden");
      });
  };

  function renderDetails(d) {
    currentDetails = d;
    currentType = "sub";
    currentEp = 1;
    activeTab = "episodes";
    // Restore the last range picked for this anime (1-99 by default).
    currentRangeStart = Number(store.get(`as_ep_range_${d.anilistId}`, 1)) || 1;
    // A fresh anime starts with no episode search.
    epQuery = "";
    if (elsD.epSearch) elsD.epSearch.value = "";
    hideLoading(elsD.detailsLoading);
    elsD.detailsBody.classList.remove("hidden");
    /* The cover img is REUSED across anime: clear the previous
     * anime's image-fallback state first, or a cover whose
     * placeholder failed (step 4 / visibility:hidden in app.js)
     * would leave the next anime's cover invisible even when its
     * own cover loads fine. */
    elsD.dCover.removeAttribute("data-step");
    elsD.dCover.style.visibility = "";
    elsD.dCover.src = imgUrl(coverOf(d));
    elsD.dCover.dataset.raw = coverOf(d);
    elsD.dCover.dataset.fallback = d.thumbnailImage || "";
    /* Seanime banner: banner art when the API provides it, else the
     * cover cropped wide; backdrop follows the same art. */
    if (elsD.dBannerImg) {
      const banner = d.bannerImage || coverOf(d);
      elsD.dBannerImg.removeAttribute("data-step");
      elsD.dBannerImg.style.visibility = "";
      elsD.dBannerImg.src = imgUrl(banner);
      elsD.dBannerImg.dataset.raw = banner;
      elsD.dBannerImg.dataset.fallback = coverOf(d);
    }
    if (window.setBackdropArt) setBackdropArt(d.bannerImage || coverOf(d));
    elsD.dTitle.textContent = titleOf(d);
    const meta = [];
    if (d.format) meta.push(esc(d.format));
    if (d.status) meta.push(esc(d.status));
    if (d.seasonYear) meta.push(esc(`${d.season || ""} ${d.seasonYear}`.trim()));
    if (d.averageScore) meta.push(`<span class="meta-score">${ICO.starFill} ${d.averageScore / 10}</span>`);
    if (d.totalEpisodes) meta.push(esc(`${d.totalEpisodes} episodes`));
    if (d.duration) meta.push(esc(`${d.duration} min/ep`));
    if (d.studios?.length) meta.push(esc(d.studios.map((s) => s.name).join(", ")));
    elsD.dMeta.innerHTML = meta.join("  ·  ");
    const sub = [];
    if (d.popularity) sub.push(esc(`${(d.popularity / 1000).toFixed(1)}K popularity`));
    if (d.trending) sub.push(esc(`#${d.trending} trending`));
    if (d.source) sub.push(esc(`Source: ${d.source}`));
    elsD.dSubMeta.textContent = sub.join("  ·  ");
    elsD.dDesc.innerHTML = d.description || "";
    elsD.dDesc.classList.add("clamped");
    elsD.dDescMore.classList.toggle("hidden", !d.description || d.description.length < 200);
    elsD.dDescMore.textContent = "Show more";
    elsD.dGenres.innerHTML = (d.genres || []).map((g) => `<span class="genre">${esc(g)}</span>`).join("");
    const na = d.nextAiringEpisode;
    elsD.dNextAiring.textContent = na
      ? `Next episode ${na.episodeNumber} airs ${new Date(na.airingAt * 1000).toLocaleString()}`
      : "";
    elsD.dLinks.innerHTML =
      (d.anilistId ? `<a data-url="https://anilist.co/anime/${d.anilistId}">AniList ${ICO.external}</a>` : "") +
      (d.malId ? `<a data-url="https://myanimelist.net/anime/${d.malId}">MyAnimeList ${ICO.external}</a>` : "");
    elsD.dLinks.querySelectorAll("a").forEach((a) =>
      a.addEventListener("click", () => invoke("open_url", { url: a.dataset.url })));
    updateMyListBtn();
    updateLikeButtons();
    renderTabs();
    renderEpisodeList();
    /* Perf: watch order / recommendations / relations / characters
     * sit below the fold — building them synchronously delayed the
     * episode list paint on big series. They fill in on the next
     * frame; a fast tab click still lands on filled content. The
     * identity check stops a stale frame painting over a newer
     * anime if the user navigates again immediately. */
    requestAnimationFrame(() => {
      if (currentDetails !== d) return;
      renderSecondarySections(d);
    });
  }
  function renderSecondarySections(d) {
    // watch order (same row shell as the episodes list, v0.4.9) /
    // recommendations / relations / characters
    renderWatchOrder(d.watchOrder || []);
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
      div.innerHTML = `<img src="${esc(imgUrl(img))}" data-raw="${esc(img)}" alt="" loading="lazy" decoding="async"><div class="t">${esc(name)}</div><div class="s">${esc(c.role || "")}</div>`;
      elsD.cardsChars.appendChild(div);
    });
    elsD.secChars.classList.toggle("hidden", !(d.characters || []).length);
    elsD.bulkBox.classList.add("hidden");
    const counts = epCounts();
    elsD.bulkFrom.value = 1;
    elsD.bulkTo.value = counts.sub || counts.dub || 1;
    elsD.bulkTo.max = counts.sub || counts.dub || 1;
  }

  const LIST_STATUSES = ["Watching", "Plan to watch", "Completed", "On hold", "Dropped", "Rewatching"];
  function updateMyListBtn() {
    if (!currentDetails) return;
    const saved = myList()[currentDetails.anilistId];
    elsD.dMyList.innerHTML = saved ? `${ICO.check} ${esc(saved.listStatus || "In your list")}` : "Add to list";
  }
  /* Add-to-list chooser sheet (v0.3.0): pick which list, like the phone
   * app's status chips — the details page used to have no way to choose. */
  function openListChooser() {
    if (!currentDetails) return;
    const box = window.openSheet();
    const list = myList();
    const id = currentDetails.anilistId;
    const current = list[id]?.listStatus || null;
    box.innerHTML = `<div class="sheet-head"><div class="sheet-title">Save to list</div>
      <button class="sheet-x" id="lcClose" aria-label="Close">${ICO.x}</button></div>
      <div class="sheet-sub">${esc(titleOf(currentDetails))}</div>
      <div class="status-list"></div>
      ${current ? `<button class="btn pill danger block" id="lcRemove">Remove from My List</button>` : ""}`;
    const wrap = box.querySelector(".status-list");
    LIST_STATUSES.forEach((st) => {
      const b = document.createElement("button");
      b.className = "status-row" + (current === st ? " active" : "");
      b.innerHTML = `<span>${esc(st)}</span>${current === st ? `<span class="status-check">${ICO.check}</span>` : ""}`;
      b.onclick = () => {
        const l = myList();
        l[id] = { anilistId: id, malId: currentDetails.malId, title: titleOf(currentDetails),
          coverImage: currentDetails.coverImage, averageScore: currentDetails.averageScore,
          format: currentDetails.format, status: currentDetails.status, listStatus: st };
        store.set("as_mylist", l);
        updateMyListBtn();
        if (window.renderMyListBadge) renderMyListBadge();
        closeSheet();
        toast(`Saved to ${st}`);
      };
      wrap.appendChild(b);
    });
    box.querySelector("#lcClose").onclick = () => closeSheet();
    const rm = box.querySelector("#lcRemove");
    if (rm) rm.onclick = () => {
      const l = myList();
      delete l[id];
      store.set("as_mylist", l);
      updateMyListBtn();
      if (window.renderMyListBadge) renderMyListBadge();
      closeSheet();
      toast("Removed from My List");
    };
  }
  elsD.dWatch.onclick = () => {
    const counts = epCounts();
    const ep = counts[currentType] > 0 ? 1 : (counts.sub > 0 ? 1 : 0);
    if (ep > 0) playEpisode(ep);
    else toast("No episodes available yet.");
  };
  elsD.dMyList.onclick = () => openListChooser();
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
    elsD.dDescMore.textContent = clamped ? "Show more" : "Show less";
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
      toast("Use the settings button in the player to switch server.");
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
    renderRangePicker();
  }
  elsD.tabEpisodes.onclick = () => { activeTab = "episodes"; renderTabs(); };
  elsD.tabWatchOrder.onclick = () => { activeTab = "watchorder"; renderTabs(); };
  elsD.tabMoreLike.onclick = () => { activeTab = "morelike"; renderTabs(); };

  /* episode range picker (v0.5.0, Option 4): a dropdown in the
   * episodes header row, next to the Search episode box (v0.5.1:
   * MOVED here from the far right of the tabs row, to match
   * AniFam's layout). Ranges are derived at render time from
   * the LIVE episode count for the current audio track
   * (episodeRanges.js) — never hardcoded — so when new episodes
   * arrive the new range appears on its own. The picker is shown
   * for EVERY anime, even a 12-episode one (single range "1-12"),
   * and only on the Episodes tab: Watch order / More like this are
   * not filtered by it. The last picked range is remembered per
   * anime (as_ep_range_<anilistId>) and restored on open.
   * Sub/Dub switches keep the range when it still exists; if the
   * new track is shorter, it clamps to the last valid range (the
   * clamp is in-memory only — the stored pick is not overwritten,
   * so switching back restores it). */
  function currentRanges() { return episodeRanges(epCounts()[currentType]); }
  function resolveRange() {
    const ranges = currentRanges();
    if (!ranges.length) return null;
    if (!ranges.some((r) => r.start === currentRangeStart)) {
      currentRangeStart = ranges[ranges.length - 1].start;
    }
    return ranges.find((r) => r.start === currentRangeStart);
  }
  function renderRangePicker() {
    closeRangeMenu();
    const range = resolveRange();
    // Hidden when there are no episodes for this track, and on the
    // Watch order / More like this tabs (it only filters Episodes).
    elsD.epRangeWrap.classList.toggle("hidden", !range || activeTab !== "episodes");
    if (!range) return;
    elsD.epRangeLabel.textContent = range.label;
  }
  function closeRangeMenu() {
    elsD.epRangeMenu.classList.add("hidden");
    elsD.epRangeBtn.setAttribute("aria-expanded", "false");
  }
  function openRangeMenu() {
    const menu = elsD.epRangeMenu;
    menu.innerHTML = "";
    currentRanges().forEach((r) => {
      const b = document.createElement("button");
      b.className = "ep-range-item" + (r.start === currentRangeStart ? " active" : "");
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(r.start === currentRangeStart));
      b.textContent = r.label;
      b.onclick = () => {
        currentRangeStart = r.start;
        store.set(`as_ep_range_${currentDetails.anilistId}`, r.start);
        closeRangeMenu();
        renderEpisodeList();
        elsD.epRangeBtn.focus();
      };
      menu.appendChild(b);
    });
    menu.classList.remove("hidden");
    elsD.epRangeBtn.setAttribute("aria-expanded", "true");
    const current = menu.querySelector(".ep-range-item.active") || menu.querySelector(".ep-range-item");
    if (current) current.focus();
  }
  elsD.epRangeBtn.onclick = () => {
    if (elsD.epRangeMenu.classList.contains("hidden")) openRangeMenu();
    else closeRangeMenu();
  };
  elsD.epRangeBtn.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (elsD.epRangeMenu.classList.contains("hidden")) openRangeMenu();
    }
  };
  elsD.epRangeMenu.onkeydown = (e) => {
    const items = [...elsD.epRangeMenu.querySelectorAll(".ep-range-item")];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
    else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); closeRangeMenu(); elsD.epRangeBtn.focus(); }
  };

  /* episode rows (v0.4.9): the picked design (mockup 3B) — compact
   * two-column rows: a tiny square cover thumb, "Episode N",
   * duration + a play circle. The grid starts LOWER (32px of clear
   * space below the Sub/Dub pills, in styles.css).
   * No episode subtitles: the API gives no episode titles, so the
   * title is only "Episode N". The thumb is the anime cover — the
   * same image for every episode, because the API has no per-episode
   * thumbnails; nothing here fakes distinct stills.
   * Kept from the v0.4.8 cards: watched state, resume progress as a
   * thin red hairline on the row's bottom edge, kebab menu (Download
   * / Mark watched), click to play. Enter/Space plays from the
   * keyboard (role=button + tabindex). */
  /* episode search (v0.5.1, AniFam-style): live substring match on
   * the episode NUMBER ("11" finds 11, 110-119, 111...) across ALL
   * episodes of the current Sub/Dub list. While a query is active
   * the range filter is ignored (the range itself is untouched —
   * picking a range never clears the search, and clearing the
   * search restores the range view).
   * v0.5.3: "Newest first" (epNewestFirst) only REORDERS the list
   * the filters above produced — it never changes which episodes
   * are visible. Search matches reverse as a whole (newest match
   * first); a range slice reverses inside its own range. */
  function visibleEpisodes() {
    const n = epCounts()[currentType];
    let out;
    if (epQuery) {
      out = [];
      for (let ep = 1; ep <= n; ep++) if (String(ep).includes(epQuery)) out.push(ep);
    } else {
      const range = resolveRange();
      if (!range) return [];
      out = [];
      for (let ep = range.start; ep <= range.end; ep++) out.push(ep);
    }
    return sortEpisodes(out, epNewestFirst);
  }
  /* "Newest first" toggle (v0.5.3): a quiet toggle button in the
   * Episodes header row, next to the search box — same pill shape
   * as the range button, active state matches the Sub/Dub chips.
   * Persisted (as_ep_newest_first) so the choice survives a
   * restart; toggling only re-renders the list, it never touches
   * the range pick or the search query. */
  elsD.epSortBtn.onclick = () => {
    epNewestFirst = !epNewestFirst;
    store.set("as_ep_newest_first", epNewestFirst);
    renderEpisodeList();
  };
  elsD.epSearch.addEventListener("input", () => {
    epQuery = elsD.epSearch.value.trim();
    renderEpisodeList();
  });
  elsD.epSearch.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      elsD.epSearch.value = "";
      epQuery = "";
      renderEpisodeList();
    }
  });

  function renderEpisodeList() {
    // The persisted flag is the source of truth: re-read it on
    // EVERY render instead of trusting the module-level cache, so
    // the button state, aria-pressed and the list order can never
    // drift apart (the live failure: the button looked active while
    // the list was ascending, after the flag had changed underneath
    // the cached value). The toggle handler below still flips the
    // same flag and persists it; this read just heals any drift.
    epNewestFirst = store.get("as_ep_newest_first", false) === true;
    const counts = epCounts();
    const n = counts[currentType];
    elsD.epSub.classList.toggle("active", currentType === "sub");
    elsD.epDub.classList.toggle("active", currentType === "dub");
    elsD.epSub.disabled = counts.sub === 0;
    elsD.epDub.disabled = counts.dub === 0;
    elsD.epSortBtn.classList.toggle("active", epNewestFirst);
    elsD.epSortBtn.setAttribute("aria-pressed", String(epNewestFirst));
    renderRangePicker();
    elsD.epList.innerHTML = "";
    if (n === 0) {
      elsD.epCount.textContent = "0 episodes";
      elsD.epList.innerHTML = `<span class="muted">No ${currentType} episodes available.</span>`;
      return;
    }
    const eps = visibleEpisodes();
    elsD.epCount.textContent = epQuery ? `${eps.length} of ${n} episodes` : `${n} episodes`;
    const watched = new Set(store.get(`as_watched_${currentDetails.anilistId}`, []));
    const cover = coverOf(currentDetails);
    const durMin = currentDetails.duration || 0;
    /* Perf: rows are built into a fragment (one DOM insert, not 99)
     * and clicks/keys are delegated to the list (see below) instead
     * of 3 listeners + a querySelector per row. A search matching
     * hundreds of episodes renders the first chunk immediately and
     * the rest in idle batches, so typing stays responsive; the
     * generation counter cancels batches from a stale render. */
    const gen = ++renderEpisodeList._gen;
    /* Rows are built as ONE HTML string per chunk (single parse)
     * instead of createElement + innerHTML per row — with delegated
     * events there are no per-row listeners to attach. */
    const coverUrl = esc(imgUrl(cover));
    const coverRaw = esc(cover);
    const rowHtml = (ep) => {
      const isWatched = watched.has(ep);
      const prog = getProgress(currentDetails.anilistId, ep);
      const dur = durMin * 60;
      const pct = dur > 0 && prog > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : 0;
      const barPct = isWatched ? 100 : pct;
      const left = !isWatched && prog > 0 && dur > 0
        ? `${Math.max(1, Math.ceil((dur - prog) / 60))} min left` : "";
      return `<div class="ep-row${isWatched ? " watched" : ""}" role="button" tabindex="0" data-ep="${ep}" aria-label="Play episode ${ep}${isWatched ? " (watched)" : ""}"><span class="ep-row-thumb"><img src="${coverUrl}" data-raw="${coverRaw}" alt="" loading="lazy" decoding="async"></span><span class="ep-row-main"><span class="ep-row-title">Episode ${ep}</span>${isWatched ? `<span class="ep-row-meta">Watched</span>` : left ? `<span class="ep-row-meta">${left}</span>` : ""}</span>${durMin ? `<span class="ep-row-dur">${durMin} min</span>` : ""}<button class="ep-row-kebab kebab" aria-label="More options">${ICO.more}</button><span class="ep-row-play" aria-hidden="true">${ICO.play}</span>${barPct > 0 ? `<span class="ep-prog"><i style="width:${barPct}%"></i></span>` : ""}</div>`;
    };
    const CHUNK = 120;
    elsD.epList.innerHTML = eps.slice(0, CHUNK).map(rowHtml).join("");
    if (eps.length > CHUNK) {
      let i = CHUNK;
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 16));
      const step = () => {
        if (gen !== renderEpisodeList._gen) return;
        elsD.epList.insertAdjacentHTML("beforeend", eps.slice(i, i + CHUNK).map(rowHtml).join(""));
        i += CHUNK;
        if (i < eps.length) idle(step);
      };
      idle(step);
    }
  }
  renderEpisodeList._gen = 0;
  /* Delegated episode-row events (perf round): one listener pair for
   * the whole list instead of per-row handlers. */
  elsD.epList.addEventListener("click", (e) => {
    const row = e.target.closest(".ep-row");
    if (!row) return;
    const ep = Number(row.dataset.ep);
    if (e.target.closest(".kebab")) { e.stopPropagation(); openKebab(e, ep); return; }
    playEpisode(ep);
  });
  elsD.epList.addEventListener("keydown", (e) => {
    if (e.target.closest(".kebab")) return;
    const row = e.target.closest(".ep-row");
    if (!row) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); playEpisode(Number(row.dataset.ep)); }
  });
  /* Watch order uses the same row shell as the episodes list
   * (v0.4.9): tiny thumb, title, muted meta built from the same
   * data the old anime cards showed (status · score · Ep N), and a
   * chevron that opens the anime's details — the same destination
   * as clicking the old card. No duration: an anime entry has none.
   * No kebab: watch-order entries have no episode actions. */
  function renderWatchOrder(items) {
    const list = (items || []).filter((it) => settings.adult || !it.adult);
    elsD.cardsWatchOrder.innerHTML = "";
    elsD.woEmpty.classList.toggle("hidden", list.length > 0);
    list.forEach((it) => {
      const metaParts = [];
      if (it.status) metaParts.push(esc(it.status));
      if (it.averageScore) metaParts.push(`${ICO.starFill} ${it.averageScore / 10}`);
      if (it.episodeNumber) metaParts.push(`Ep ${esc(String(it.episodeNumber))}`);
      const meta = metaParts.join(" · ");
      const row = document.createElement("div");
      row.className = "ep-row wo-row";
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-label", `Open ${titleOf(it)}`);
      row.innerHTML = `<span class="ep-row-thumb"><img src="${esc(imgUrl(coverOf(it)))}" data-raw="${esc(coverOf(it))}" alt="" loading="lazy" decoding="async"></span>
        <span class="ep-row-main"><span class="ep-row-title">${esc(titleOf(it))}</span>${meta ? `<span class="ep-row-meta">${meta}</span>` : ""}</span>
        <span class="ep-row-open" aria-hidden="true">${ICO.chevronRight}</span>`;
      const open = () => openDetails(it.anilistId);
      row.onclick = open;
      row.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
      elsD.cardsWatchOrder.appendChild(row);
    });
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
    } catch (err) { toast("Download failed to start. Try again."); }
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
    if (!e.target.closest("#epRangeMenu") && !e.target.closest("#epRangeWrap")) closeRangeMenu();
  });

  /* Download All sheet (v0.3.0): mirrors the phone app's sheet —
   * Server / Audio / Subtitle pickers, Internal/External location,
   * quality pills, episode range. Downloads are free on desktop. */
  const DL_PROVIDERS = ["auto", "mimi", "shiro", "kuro", "punch", "sora", "poko"];
  const DL_QUALITIES = ["1080p", "720p", "360p"];
  async function openDownloadAllSheet() {
    const counts = epCounts();
    if ((counts.sub + counts.dub) === 0) { toast("No episodes to download yet."); return; }
    const box = window.openSheet();
    const maxEp = counts.sub || counts.dub || 1;
    let provider = "auto";
    let audio = counts.sub > 0 ? "sub" : "dub";
    let subtitle = "English";
    let quality = "1080p";
    let location = "internal";
    let dirPath = "";
    try { dirPath = (await invoke("get_download_dir")).dir || ""; } catch { /* show blank */ }
    box.innerHTML = `<div class="sheet-head"><div class="sheet-title">Download all</div>
      <button class="sheet-x" id="dlClose" aria-label="Close">${ICO.x}</button></div>
      <div class="sheet-anime"><img src="${esc(imgUrl(coverOf(currentDetails)))}" data-raw="${esc(coverOf(currentDetails))}" alt="">
      <div><div class="sheet-anime-title">${esc(titleOf(currentDetails))}</div>
      <div class="sheet-sub">${maxEp} episode${maxEp > 1 ? "s" : ""} available</div></div></div>
      <div class="sheet-row"><span class="sheet-label">Server</span><span class="pill-row" id="dlServers"></span></div>
      <div class="sheet-row"><span class="sheet-label">Audio</span><span class="pill-row" id="dlAudio"></span></div>
      <div class="sheet-row"><span class="sheet-label">Subtitle</span><span class="pill-row" id="dlSubs"></span></div>
      <div class="sheet-row"><span class="sheet-label">Quality</span><span class="pill-row" id="dlQuality"></span></div>
      <div class="sheet-row"><span class="sheet-label">Location</span><span class="pill-row" id="dlLoc"></span></div>
      <div class="sheet-path" id="dlPath">${esc(dirPath)}</div>
      <div class="sheet-row hidden" id="dlCustomRow"><input id="dlCustomPath" type="text" placeholder="Custom folder path…" value="${esc(dirPath)}" aria-label="Custom folder path"><button class="btn small" id="dlCustomApply">Apply</button></div>
      <div class="sheet-row"><span class="sheet-label">Episodes</span><span class="range-row"><label>Ep <input id="dlFrom" type="number" min="1" max="${maxEp}" value="1"></label>–<label>Ep <input id="dlTo" type="number" min="1" max="${maxEp}" value="${maxEp}"></label></span></div>
      <div class="sheet-note">Free on desktop — no ads, no unlock.</div>
      <div class="sheet-actions"><button class="btn pill block" id="dlCancel">Close</button>
      <button class="btn pill white block" id="dlGo">Download</button></div>`;
    const pillRow = (el, options, current, onPick, disabled) => {
      options.forEach((opt) => {
        const b = document.createElement("button");
        b.className = "mini-pill" + (current === opt ? " active" : "");
        b.textContent = opt === "auto" ? "Auto" : opt;
        b.disabled = !!(disabled && disabled(opt));
        b.onclick = () => {
          el.querySelectorAll(".mini-pill").forEach((x) => x.classList.remove("active"));
          b.classList.add("active");
          onPick(opt);
        };
        el.appendChild(b);
      });
    };
    pillRow(box.querySelector("#dlServers"), DL_PROVIDERS, provider, (v) => { provider = v; });
    pillRow(box.querySelector("#dlAudio"), ["sub", "dub"], audio, (v) => {
      audio = v;
      const n = epCounts()[v];
      box.querySelector("#dlTo").max = n;
      if (Number(box.querySelector("#dlTo").value) > n) box.querySelector("#dlTo").value = n;
    }, (v) => epCounts()[v] === 0);
    pillRow(box.querySelector("#dlSubs"), ["English", "Japanese", "Off"], subtitle, (v) => { subtitle = v; });
    pillRow(box.querySelector("#dlQuality"), DL_QUALITIES, quality, (v) => { quality = v; });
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
    box.querySelector("#dlClose").onclick = () => closeSheet();
    box.querySelector("#dlCancel").onclick = () => closeSheet();
    box.querySelector("#dlGo").onclick = async () => {
      const from = Math.max(1, Number(box.querySelector("#dlFrom").value) || 1);
      const to = Math.max(from, Number(box.querySelector("#dlTo").value) || from);
      const prov = provider === "auto" ? preferredProvider() : provider;
      closeSheet();
      let already = [];
      try {
        const list = await invoke("dl_list");
        already = (list || []).filter((d) => d.anilistId === currentDetails.anilistId && d.type_ === audio && d.status === "done").map((d) => d.episode);
      } catch { /* queue everything */ }
      const queue = [];
      for (let ep = from; ep <= to; ep++) if (!already.includes(ep)) queue.push(ep);
      if (!queue.length) { toast("Those episodes are already downloaded."); return; }
      let started = 0;
      for (const ep of queue) {
        try {
          await invoke("dl_start", {
            anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0,
            episode: ep, type: audio, provider: prov,
            title: titleOf(currentDetails), cover: coverOf(currentDetails),
            quality, subtitleLang: subtitle === "Off" ? null : subtitle,
          });
          started++;
        } catch (err) { console.warn("download-all failed ep", ep, err); }
      }
      showDownloadConfirm({ count: started, total: queue.length, quality, provider: prov, audio });
    };
  }
  elsD.dBulkDl.onclick = () => openDownloadAllSheet();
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

  /* Confirmation animation after Download All starts: a drawn checkmark
   * (SVG stroke animation) + a short summary. No ads, no unlock step. */
  function showDownloadConfirm({ count, total, quality, provider, audio }) {
    const ov = document.createElement("div");
    ov.className = "confirm-overlay";
    ov.innerHTML = `<div class="confirm-card">
      <svg class="confirm-check" viewBox="0 0 52 52" aria-hidden="true">
        <circle cx="26" cy="26" r="24" fill="none"/>
        <path fill="none" d="M14 27l8 8 16-17"/>
      </svg>
      <div class="confirm-title">Download started</div>
      <div class="confirm-sub">${count} of ${total} episode${total > 1 ? "s" : ""} queued · ${esc(quality)} · ${esc(provider)} · ${audio === "sub" ? "Subtitled" : "Dubbed"}</div>
      <div class="confirm-actions"><button class="btn pill white" id="cfView">View downloads</button>
      <button class="btn pill" id="cfDone">Done</button></div></div>`;
    document.body.appendChild(ov);
    requestAnimationFrame(() => ov.classList.add("show"));
    const close = () => ov.remove();
    ov.querySelector("#cfDone").onclick = close;
    ov.querySelector("#cfView").onclick = () => { close(); renderDownloads(); };
    ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
  }

  /* play */
  function playEpisode(ep) {
    currentEp = ep;
    if (!window.Player) return;
    Player.open({ details: currentDetails, episode: ep, type: currentType });
  }
  function showDetails() {
    showView("view-details");
  }

  window.Details = {
    playEpisode,
    /* Watch page (AniFam layout port): same data + actions the
     * details page uses, no second source of truth. */
    openListChooser,
    updateMyListBtn,
    playEpisodeAs(ep, type) {
      if (type && epCounts()[type] >= ep) currentType = type;
      playEpisode(ep);
    },
    get state() {
      return { details: currentDetails, type: currentType, ep: currentEp, counts: epCounts() };
    },
    showDetails,
    /* v0.5.5: series-end navigation fetches the next series' details
     * itself (preflight) and hands them here so the details page
     * behind the player — and the page closing the player returns
     * to — is that series, not the one just finished. */
    adoptDetails(d) { if (d) renderDetails(d); },
    /* v0.5.3: the player calls this on close (player.js closePopup
     * + the mini-player close paths) so Watched / resume progress
     * on the episode rows updates immediately instead of staying
     * stale until the list is re-rendered. Same renderEpisodeList
     * path as Sub/Dub, range and search — no separate refresh. */
    refreshEpisodes: renderEpisodeList,
    epCounts,
    get currentDetails() { return currentDetails; },
    get currentType() { return currentType; },
    get currentEp() { return currentEp; },
  };
})();
