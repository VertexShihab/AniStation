/* AniStation Desktop — frontend.
 * All API traffic goes through Rust commands (api_*) so the AniStation
 * headers are attached there. Playback goes through the Rust loopback
 * HLS proxy: hls.js loads `<proxy>/hls?url=<master.m3u8>` and the proxy
 * decrypts the base64-XOR playlists and rewrites every URL back to
 * itself (see src-tauri/src/hls.rs). Segments/key.bin pass through
 * untouched; hls.js does the AES-128 decryption natively.
 * MyList / history / resume progress live in localStorage (v1, no sync).
 */
const invoke = window.__TAURI__.core.invoke;

const $ = (id) => document.getElementById(id);
const els = {};
["searchInput","suggestBox","view-home","view-search","view-details","view-player","view-mylist",
 "homeLoading","homeError","cardsRecent","cardsTrending","cardsPopular","cardsTop10",
 "rowRecent","rowTrending","rowPopular","rowTop10","continueRow","continueCards",
 "searchTitle","searchLoading","searchError","cardsSearch","prevPage","nextPage","pageInfo",
 "detailsLoading","detailsError","detailsBody","dBanner","dCover","dTitle","dMeta","dGenres",
 "dDesc","dWatch","dMyList","dNextAiring","dLinks","cardsWatchOrder","epGrid","epSub","epDub",
 "secWatchOrder","secEpisodes","secRelations","secRecs","secChars","cardsRelations","cardsRecs","cardsChars",
 "backBtn","pTitle","video","playerWrap","playerLoading","playerError","skipBox","skipBtn",
 "controls","btnPlay","btnPrevEp","btnNextEp","timeLabel","seekBar","btnMute","volBar","btnFull",
 "serverList","qualityList","audioList","subList","sideTitle","sideSub","sideDub","sideEpGrid",
 "cardsMyList","mylistEmpty","toast","navHome","navMyList","brand"
].forEach((id) => { els[id] = $(id); });

let proxyBase = null;          // e.g. http://127.0.0.1:51234
let homeData = null;
let currentDetails = null;     // full details object of the open anime
let currentType = "sub";       // "sub" | "dub"
let servers = null;            // {sub:[], dub:[]}
let sourcesData = null;        // last /v2/anime/sources response
let currentEp = 1;
let hls = null;
let refreshTries = 0; // re-fetch sources at most once per load on network errors
let searchState = { query: "", page: 1, hasNext: false };
let skipState = { intro: null, outro: null };
let progressTimer = 0;

// ---------- small utils ----------
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}
// Images go through the Rust loopback proxy too (`/img?url=…`): the
// webview's direct fetches can be blocked (s4.anilist.co 403s some
// datacenter/proxy IPs, seen on the dev VM), while the Rust client loads
// them fine. Falls back to the raw URL before the proxy is known.
function imgUrl(u) {
  if (!u) return "";
  return proxyBase ? `${proxyBase}/img?url=${encodeURIComponent(u)}` : u;
}
function titleOf(item) {
  const t = item.title || {};
  return t.userPreferred || t.romaji || t.english || t.native || "Unknown";
}
function coverOf(item) {
  return (item.coverImage && (item.coverImage.large || item.coverImage.extraLarge)) || "";
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function fmtTime(sec) {
  if (!isFinite(sec) || sec == null) return "0:00";
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
// If an image fails, walk a fallback chain: proxied cover -> raw cover ->
// proxied thumbnail (TMDB, when the item has one) -> raw thumbnail ->
// hide the broken-image glyph. (s4.anilist.co 403s some datacenter/proxy
// IPs, so the TMDB thumbnail is a real fallback on such networks.)
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t.tagName !== "IMG") return;
  const step = Number(t.dataset.step || 0);
  const raw = t.dataset.raw || "";
  const fb = t.dataset.fallback || "";
  if (step === 0 && raw && t.src !== raw) { t.dataset.step = 1; t.src = raw; }
  else if (step <= 1 && fb) { t.dataset.step = 2; t.src = imgUrl(fb); }
  else if (step === 2 && fb) { t.dataset.step = 3; t.src = fb; }
  else { t.style.visibility = "hidden"; }
}, true);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full/blocked */ } },
};
const progKey = (id, ep) => `as_prog_${id}_${ep}`;
const myList = () => store.get("as_mylist", {});
const historyList = () => store.get("as_history", []);

// ---------- views ----------
const VIEWS = ["view-home", "view-search", "view-details", "view-player", "view-mylist"];
function showView(name) {
  VIEWS.forEach((v) => els[v].classList.toggle("hidden", v !== name));
  els.navHome.classList.toggle("active", name === "view-home");
  els.navMyList.classList.toggle("active", name === "view-mylist");
  window.scrollTo(0, 0);
}
function stopPlayback() {
  if (hls) { try { hls.destroy(); } catch { /* ignore */ } hls = null; }
  const v = els.video;
  v.removeAttribute("src");
  v.load();
  saveProgress();
}

// ---------- cards ----------
function cardEl(item, extra) {
  const d = document.createElement("div");
  d.className = "card";
  const score = item.averageScore ? `<span class="score">★ ${item.averageScore / 10}</span>` : "";
  const ep = item.episodeNumber ? `<span class="ep-badge"> · Ep ${item.episodeNumber}</span>` : "";
  const sub = [item.format, item.status, score, ep].filter(Boolean).join(" ");
  d.innerHTML = `<img src="${esc(imgUrl(coverOf(item)))}" data-raw="${esc(coverOf(item))}" data-fallback="${esc(item.thumbnailImage || "")}" alt="" loading="lazy"><div class="t">${esc(titleOf(item))}</div><div class="s">${sub}</div>${extra || ""}`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
function fillCards(el, items) {
  el.innerHTML = "";
  (items || []).forEach((it) => el.appendChild(cardEl(it)));
}

// ---------- home ----------
async function loadHome() {
  showView("view-home");
  renderContinue();
  if (homeData) return;
  els.homeLoading.classList.remove("hidden");
  els.homeError.classList.add("hidden");
  try {
    homeData = await invoke("api_home");
    els.homeLoading.classList.add("hidden");
    fillCards(els.cardsRecent, homeData.recent);
    fillCards(els.cardsTrending, homeData.trending);
    fillCards(els.cardsPopular, homeData.popular);
    fillCards(els.cardsTop10, homeData.top10);
    els.rowRecent.classList.toggle("hidden", !homeData.recent?.length);
    els.rowTrending.classList.toggle("hidden", !homeData.trending?.length);
    els.rowPopular.classList.toggle("hidden", !homeData.popular?.length);
    els.rowTop10.classList.toggle("hidden", !homeData.top10?.length);
  } catch (e) {
    els.homeLoading.classList.add("hidden");
    els.homeError.textContent = "Could not load home: " + e;
    els.homeError.classList.remove("hidden");
  }
}
function renderContinue() {
  const h = historyList();
  els.continueRow.classList.toggle("hidden", !h.length);
  els.continueCards.innerHTML = "";
  h.forEach((it) => {
    const d = document.createElement("div");
    d.className = "card";
    d.innerHTML = `<img src="${esc(imgUrl(it.cover || ""))}" data-raw="${esc(it.cover || "")}" alt="" loading="lazy"><div class="t">${esc(it.title)}</div><div class="s">Ep ${it.episode} · ${esc(it.type || "sub")}</div>`;
    d.onclick = () => openDetails(it.anilistId);
    els.continueCards.appendChild(d);
  });
}

// ---------- search ----------
let suggestTimer = 0;
els.searchInput.addEventListener("input", () => {
  const q = els.searchInput.value.trim();
  clearTimeout(suggestTimer);
  if (q.length < 2) { els.suggestBox.classList.add("hidden"); return; }
  suggestTimer = setTimeout(async () => {
    try {
      const items = await invoke("api_suggestions", { query: q });
      els.suggestBox.innerHTML = "";
      (items || []).slice(0, 6).forEach((s) => {
        const d = document.createElement("div");
        d.className = "suggest-item";
        d.innerHTML = `<img src="${esc(imgUrl(s.thumbnailImage || ""))}" data-raw="${esc(s.thumbnailImage || "")}" alt=""><span>${esc((s.title && (s.title.userPreferred || s.title.romaji || s.title.english)) || s.id)}</span>`;
        d.onclick = () => {
          els.suggestBox.classList.add("hidden");
          els.searchInput.value = "";
          openDetails(s.id);
        };
        els.suggestBox.appendChild(d);
      });
      els.suggestBox.classList.toggle("hidden", !els.suggestBox.children.length);
    } catch { els.suggestBox.classList.add("hidden"); }
  }, 300);
});
els.searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    els.suggestBox.classList.add("hidden");
    doSearch(els.searchInput.value.trim(), 1);
  }
  if (e.key === "Escape") els.suggestBox.classList.add("hidden");
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-wrap")) els.suggestBox.classList.add("hidden");
});
async function doSearch(query, page) {
  if (!query) return;
  searchState = { query, page, hasNext: false };
  showView("view-search");
  els.searchTitle.textContent = `Results for “${query}”`;
  els.cardsSearch.innerHTML = "";
  els.searchLoading.classList.remove("hidden");
  els.searchError.classList.add("hidden");
  try {
    const res = await invoke("api_search", { query, page });
    els.searchLoading.classList.add("hidden");
    fillCards(els.cardsSearch, res.results);
    if (!res.results?.length) {
      els.searchError.textContent = "No results found.";
      els.searchError.classList.remove("hidden");
    }
    searchState.hasNext = !!res.hasNextPage;
    els.pageInfo.textContent = `Page ${res.currentPage || page}`;
    els.prevPage.disabled = page <= 1;
    els.nextPage.disabled = !res.hasNextPage;
  } catch (e) {
    els.searchLoading.classList.add("hidden");
    els.searchError.textContent = "Search failed: " + e;
    els.searchError.classList.remove("hidden");
  }
}
els.prevPage.onclick = () => { if (searchState.page > 1) doSearch(searchState.query, searchState.page - 1); };
els.nextPage.onclick = () => { if (searchState.hasNext) doSearch(searchState.query, searchState.page + 1); };

// ---------- details ----------
function epCounts() {
  const a = currentDetails?.availability || {};
  return { sub: a.sub || 0, dub: a.dub || 0 };
}
function openDetails(anilistId) {
  stopPlayback();
  showView("view-details");
  els.detailsBody.classList.add("hidden");
  els.detailsError.classList.add("hidden");
  els.detailsLoading.classList.remove("hidden");
  invoke("api_details", { id: String(anilistId) })
    .then((d) => renderDetails(d))
    .catch((e) => {
      els.detailsLoading.classList.add("hidden");
      els.detailsError.textContent = "Could not load details: " + e;
      els.detailsError.classList.remove("hidden");
    });
}
function renderDetails(d) {
  currentDetails = d;
  currentType = "sub";
  els.detailsLoading.classList.add("hidden");
  els.detailsBody.classList.remove("hidden");
  els.dBanner.src = imgUrl(d.bannerImage || coverOf(d));
  els.dBanner.dataset.raw = d.bannerImage || coverOf(d);
  els.dBanner.dataset.fallback = d.thumbnailImage || "";
  els.dCover.src = imgUrl(coverOf(d));
  els.dCover.dataset.raw = coverOf(d);
  els.dCover.dataset.fallback = d.thumbnailImage || "";
  els.dTitle.textContent = titleOf(d);
  const meta = [];
  if (d.format) meta.push(d.format);
  if (d.status) meta.push(d.status);
  if (d.seasonYear) meta.push(`${d.season || ""} ${d.seasonYear}`.trim());
  if (d.averageScore) meta.push(`★ ${d.averageScore / 10}`);
  if (d.totalEpisodes) meta.push(`${d.totalEpisodes} episodes`);
  if (d.duration) meta.push(`${d.duration} min/ep`);
  if (d.studios?.length) meta.push(d.studios.map((s) => s.name).join(", "));
  els.dMeta.textContent = meta.join("  ·  ");
  els.dGenres.innerHTML = (d.genres || []).map((g) => `<span class="genre">${esc(g)}</span>`).join("");
  els.dDesc.innerHTML = d.description || "";
  const na = d.nextAiringEpisode;
  els.dNextAiring.textContent = na
    ? `Next episode ${na.episodeNumber} airs ${new Date(na.airingAt * 1000).toLocaleString()}`
    : "";
  els.dLinks.innerHTML =
    (d.anilistId ? `<a data-url="https://anilist.co/anime/${d.anilistId}">AniList ↗</a>` : "") +
    (d.malId ? `<a data-url="https://myanimelist.net/anime/${d.malId}">MyAnimeList ↗</a>` : "");
  els.dLinks.querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", () => invoke("open_url", { url: a.dataset.url })));
  updateMyListBtn();
  // watch order
  fillCards(els.cardsWatchOrder, d.watchOrder || []);
  els.secWatchOrder.classList.toggle("hidden", !(d.watchOrder || []).length);
  // relations / recommendations / characters
  fillCards(els.cardsRelations, (d.relations || []).map((r) => r.anime || r));
  els.secRelations.classList.toggle("hidden", !(d.relations || []).length);
  fillCards(els.cardsRecs, (d.recommendations || []).map((r) => r.anime || r));
  els.secRecs.classList.toggle("hidden", !(d.recommendations || []).length);
  els.cardsChars.innerHTML = "";
  (d.characters || []).forEach((c) => {
    // Character shape (verified): {name: "Luffy Monkey" (plain string),
    // image: "https://…" (plain string URL), role: "MAIN", …}
    const name = typeof c.name === "string" ? c.name : ((c.name && (c.name.full || c.name.first)) || "—");
    const img = typeof c.image === "string" ? c.image : ((c.image && (c.image.large || c.image.medium)) || "");
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = `<img src="${esc(imgUrl(img))}" data-raw="${esc(img)}" alt="" loading="lazy"><div class="t">${esc(name)}</div><div class="s">${esc(c.role || "")}</div>`;
    els.cardsChars.appendChild(div);
  });
  els.secChars.classList.toggle("hidden", !(d.characters || []).length);
  renderEpisodeGrid();
  els.dWatch.onclick = () => {
    const counts = epCounts();
    const ep = counts[currentType] > 0 ? 1 : (counts.sub > 0 ? 1 : 0);
    if (ep > 0) playEpisode(ep);
    else toast("No episodes available yet.");
  };
}
function updateMyListBtn() {
  if (!currentDetails) return;
  const saved = !!myList()[currentDetails.anilistId];
  els.dMyList.textContent = saved ? "✓ In My List" : "+ My List";
}
els.dMyList.onclick = () => {
  if (!currentDetails) return;
  const list = myList();
  const id = currentDetails.anilistId;
  if (list[id]) { delete list[id]; toast("Removed from My List"); }
  else {
    list[id] = { anilistId: id, malId: currentDetails.malId, title: titleOf(currentDetails), coverImage: currentDetails.coverImage, averageScore: currentDetails.averageScore, format: currentDetails.format, status: currentDetails.status };
    toast("Added to My List");
  }
  store.set("as_mylist", list);
  updateMyListBtn();
};
function renderEpisodeGrid() {
  const counts = epCounts();
  const n = counts[currentType];
  els.epSub.classList.toggle("active", currentType === "sub");
  els.epDub.classList.toggle("active", currentType === "dub");
  els.epSub.disabled = counts.sub === 0;
  els.epDub.disabled = counts.dub === 0;
  els.epGrid.innerHTML = "";
  if (n === 0) {
    els.epGrid.innerHTML = `<span class="muted">No ${currentType} episodes available.</span>`;
    return;
  }
  const watched = store.get(`as_watched_${currentDetails.anilistId}`, []);
  for (let ep = 1; ep <= n; ep++) {
    const b = document.createElement("button");
    b.textContent = ep;
    if (watched.includes(ep)) b.classList.add("watched");
    b.onclick = () => playEpisode(ep);
    els.epGrid.appendChild(b);
  }
  renderSideEpisodes();
}
els.epSub.onclick = () => { currentType = "sub"; renderEpisodeGrid(); };
els.epDub.onclick = () => { currentType = "dub"; renderEpisodeGrid(); };
els.sideSub.onclick = () => { currentType = "sub"; renderEpisodeGrid(); };
els.sideDub.onclick = () => { currentType = "dub"; renderEpisodeGrid(); };

// ---------- my list ----------
function renderMyList() {
  showView("view-mylist");
  const list = Object.values(myList());
  els.cardsMyList.innerHTML = "";
  list.forEach((it) => els.cardsMyList.appendChild(cardEl(it)));
  els.mylistEmpty.classList.toggle("hidden", list.length > 0);
}

// ---------- subtitles: ASS/SRT -> WebVTT ----------
function assTimeToVtt(t) {
  // h:mm:ss.cc -> hh:mm:ss.mmm
  const m = t.trim().match(/^(?:(\d+):)?(\d+):(\d+)[.,](\d+)$/);
  if (!m) return null;
  const h = m[1] || "0";
  const cs = (m[4] + "00").slice(0, 3);
  return `${String(h).padStart(2, "0")}:${m[2].padStart(2, "0")}:${m[3].padStart(2, "0")}.${cs}`;
}
function assToVtt(text) {
  const cues = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("Dialogue:")) continue;
    const body = line.slice("Dialogue:".length);
    // Dialogue: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    const parts = body.split(",", 10);
    if (parts.length < 10) continue;
    const start = assTimeToVtt(parts[1]);
    const end = assTimeToVtt(parts[2]);
    if (!start || !end) continue;
    const txt = parts[9]
      .replace(/\{[^}]*\}/g, "")   // override tags {\pos(...)} etc.
      .replace(/\\N/g, "\n").replace(/\\n/g, "\n").replace(/\\h/g, " ")
      .trim();
    if (txt) cues.push(`${start} --> ${end}\n${txt}`);
  }
  return "WEBVTT\n\n" + cues.join("\n\n");
}
function srtTimeToVtt(t) { return t.trim().replace(",", "."); }
function srtToVtt(text) {
  const cues = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.trim().split(/\r?\n/);
    if (lines.length < 3) continue;
    const m = lines[1].match(/^([\d:,]+)\s*-->\s*([\d:,]+)/);
    if (!m) continue;
    cues.push(`${srtTimeToVtt(m[1])} --> ${srtTimeToVtt(m[2])}\n${lines.slice(2).join("\n")}`);
  }
  return "WEBVTT\n\n" + cues.join("\n\n");
}
function convertSubtitle(text, url) {
  return url.toLowerCase().endsWith(".ass") ? assToVtt(text) : srtToVtt(text);
}

// ---------- player ----------
function proxyUrl(upstream) {
  return `${proxyBase}/hls?url=${encodeURIComponent(upstream)}`;
}
async function ensureProxyBase() {
  if (!proxyBase) proxyBase = await invoke("proxy_base");
  return proxyBase;
}
function playEpisode(ep) {
  currentEp = ep;
  stopPlayback();
  showView("view-player");
  els.pTitle.textContent = `${titleOf(currentDetails)} — Episode ${ep} (${currentType})`;
  els.playerLoading.classList.remove("hidden");
  els.playerError.classList.add("hidden");
  els.skipBox.classList.add("hidden");
  els.serverList.innerHTML = "";
  els.qualityList.innerHTML = "";
  els.audioList.innerHTML = "";
  els.subList.innerHTML = "";
  renderSideEpisodes();
  invoke("api_servers", { anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0, episode: ep })
    .then((s) => { servers = s; tryServersInOrder(); })
    .catch((e) => showPlayerError("Could not load servers: " + e));
}
function serverOrder() {
  const list = (servers && servers[currentType]) || [];
  const def = list.find((s) => s.default);
  const rest = list.filter((s) => s !== def);
  return def ? [def, ...rest] : list;
}
async function tryServersInOrder() {
  const order = serverOrder();
  if (!order.length) { showPlayerError(`No ${currentType} servers for this episode.`); return; }
  renderServerChips(order);
  for (const srv of order) {
    try {
      const data = await invoke("api_sources", {
        anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0,
        episode: currentEp, type: currentType, provider: srv.id,
      });
      sourcesData = data;
      markServerActive(srv.id);
      await loadSourcesIntoPlayer(data);
      return; // success
    } catch (e) {
      console.warn("server failed:", srv.id, e);
    }
  }
  showPlayerError("All servers failed for this episode. Try another server or episode.");
}
function renderServerChips(order) {
  els.serverList.innerHTML = "";
  order.forEach((srv) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = srv.id + (srv.default ? " ★" : "");
    b.title = srv.tip || "";
    b.dataset.provider = srv.id;
    b.onclick = () => loadFromServer(srv.id);
    els.serverList.appendChild(b);
  });
}
function markServerActive(providerId) {
  els.serverList.querySelectorAll(".chip").forEach((c) =>
    c.classList.toggle("active", c.dataset.provider === providerId));
}
async function loadFromServer(providerId) {
  try {
    const data = await invoke("api_sources", {
      anilistId: currentDetails.anilistId, malId: currentDetails.malId || 0,
      episode: currentEp, type: currentType, provider: providerId,
    });
    sourcesData = data;
    markServerActive(providerId);
    await loadSourcesIntoPlayer(data);
  } catch (e) {
    showPlayerError("Server " + providerId + " failed: " + e);
  }
}
async function loadSourcesIntoPlayer(data) {
  const master = data.sources?.[0]?.url;
  if (!master) { showPlayerError("No stream URL returned for this episode."); return; }
  skipState = {
    intro: data.skips?.intro || null,
    outro: data.skips?.outro || null,
  };
  await ensureProxyBase();
  const video = els.video;
  refreshTries = 0;
  // remove old subtitle tracks
  video.querySelectorAll("track").forEach((t) => t.remove());
  els.playerError.classList.add("hidden");
  els.playerLoading.classList.remove("hidden");
  const resumeAt = store.get(progKey(currentDetails.anilistId, currentEp), 0);
  if (window.Hls && Hls.isSupported()) {
    hls = new Hls({ maxBufferLength: 60 });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      els.playerLoading.classList.add("hidden");
      renderQualityChips();
      renderAudioChips();
      renderSubtitleChips(data.tracks || []);
      if (resumeAt > 10 && video.duration && resumeAt < video.duration - 30) {
        video.currentTime = resumeAt;
        toast(`Resumed at ${fmtTime(resumeAt)}`);
      }
      video.play().catch(() => { /* user gesture needed */ });
      pushHistory();
    });
    // Audio tracks arrive after the audio playlist loads, sometimes
    // after MANIFEST_PARSED — re-render the picker when they do.
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, renderAudioChips);
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, renderAudioChips);

    hls.on(Hls.Events.ERROR, (_e, err) => {
      if (!err.fatal) return;
      // Media errors (e.g. bufferAppendError — an MSE/SourceBuffer
      // hiccup, seen intermittently under WebKitGTK) are usually
      // recoverable: hls.js flushes the buffer and resumes. Try once
      // per load; if it happens again, show the error overlay.
      if (err.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (!hls._mediaRecovered) {
          hls._mediaRecovered = true;
          try {
            hls.recoverMediaError();
            return;
          } catch {}
        }
      }
      if (err.type === Hls.ErrorTypes.NETWORK_ERROR && refreshTries < 1) {
        // Token expired (sources live ~240s) or CDN hiccup: re-fetch once.
        refreshTries++;
        hls.destroy(); hls = null;
        toast("Stream expired — refreshing…");
        loadFromServer(currentProviderId());
      } else if (err.type === Hls.ErrorTypes.NETWORK_ERROR) {
        showPlayerError("Network error loading the stream. Try another server.");
      } else {
        showPlayerError("Playback error: " + (err.details || err.type));
      }
    });
    hls.loadSource(proxyUrl(master));
    hls.attachMedia(video);
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = proxyUrl(master);
    video.addEventListener("loadedmetadata", () => {
      els.playerLoading.classList.add("hidden");
      renderSubtitleChips(data.tracks || []);
      if (resumeAt > 10 && resumeAt < video.duration - 30) video.currentTime = resumeAt;
      video.play().catch(() => {});
      pushHistory();
    }, { once: true });
  } else {
    showPlayerError("This system cannot play HLS streams (hls.js unavailable).");
  }
}
function currentProviderId() {
  const active = els.serverList.querySelector(".chip.active");
  return active ? active.dataset.provider : (serverOrder()[0]?.id || "shiro");
}
function showPlayerError(msg) {
  els.playerLoading.classList.add("hidden");
  els.playerError.textContent = msg;
  els.playerError.classList.remove("hidden");
}
function renderQualityChips() {
  els.qualityList.innerHTML = "";
  if (!hls || !hls.levels?.length) return;
  const mk = (label, idx) => {
    const b = document.createElement("button");
    b.className = "chip" + (idx === -1 && hls.nextLevel === -1 ? " active" : "") + (idx >= 0 && hls.nextLevel === idx ? " active" : "");
    b.textContent = label;
    b.onclick = () => {
      hls.nextLevel = idx;
      els.qualityList.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
      b.classList.add("active");
    };
    els.qualityList.appendChild(b);
  };
  mk("Auto", -1);
  hls.levels.forEach((lv, i) => mk(`${lv.height}p`, i));
}
function renderAudioChips() {
  els.audioList.innerHTML = "";
  if (!hls || !hls.audioTracks?.length) return;
  hls.audioTracks.forEach((tr, i) => {
    const b = document.createElement("button");
    b.className = "chip" + (hls.audioTrack === i ? " active" : "");
    b.textContent = tr.name || tr.lang || `Audio ${i + 1}`;
    b.onclick = () => {
      hls.audioTrack = i;
      els.audioList.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
      b.classList.add("active");
    };
    els.audioList.appendChild(b);
  });
}
function renderSubtitleChips(tracks) {
  els.subList.innerHTML = "";
  const off = document.createElement("button");
  off.className = "chip active";
  off.textContent = "Off";
  off.onclick = () => {
    els.video.querySelectorAll("track").forEach((t) => { t.track.mode = "disabled"; });
    els.subList.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    off.classList.add("active");
  };
  els.subList.appendChild(off);
  tracks.forEach((tr) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = tr.label || tr.lang || "Subtitle";
    b.onclick = async () => {
      try {
        const raw = await invoke("fetch_text", { url: tr.url });
        const vtt = convertSubtitle(raw, tr.url);
        const blob = new Blob([vtt], { type: "text/vtt" });
        els.video.querySelectorAll("track").forEach((t) => t.remove());
        const trackEl = document.createElement("track");
        trackEl.kind = "subtitles";
        trackEl.label = tr.label || tr.lang || "English";
        trackEl.srclang = tr.lang || "en";
        trackEl.src = URL.createObjectURL(blob);
        els.video.appendChild(trackEl);
        trackEl.addEventListener("load", () => { trackEl.track.mode = "showing"; });
        // some webviews need the mode set after a tick
        setTimeout(() => { if (trackEl.track) trackEl.track.mode = "showing"; }, 300);
        els.subList.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
        b.classList.add("active");
      } catch (e) {
        toast("Subtitle failed: " + e);
      }
    };
    els.subList.appendChild(b);
    if (tr.default) setTimeout(() => b.click(), 400);
  });
}
function renderSideEpisodes() {
  if (!currentDetails) return;
  els.sideTitle.textContent = `${titleOf(currentDetails)} — Episodes`;
  els.sideSub.classList.toggle("active", currentType === "sub");
  els.sideDub.classList.toggle("active", currentType === "dub");
  const counts = epCounts();
  const n = counts[currentType];
  els.sideEpGrid.innerHTML = "";
  for (let ep = 1; ep <= n; ep++) {
    const b = document.createElement("button");
    b.textContent = ep;
    if (ep === currentEp && !els["view-player"].classList.contains("hidden")) b.classList.add("current");
    b.onclick = () => playEpisode(ep);
    els.sideEpGrid.appendChild(b);
  }
}
function pushHistory() {
  if (!currentDetails) return;
  const h = historyList().filter((x) => x.anilistId !== currentDetails.anilistId);
  h.unshift({
    anilistId: currentDetails.anilistId, malId: currentDetails.malId,
    title: titleOf(currentDetails), cover: coverOf(currentDetails),
    episode: currentEp, type: currentType, at: Date.now(),
  });
  store.set("as_history", h.slice(0, 20));
  const watched = store.get(`as_watched_${currentDetails.anilistId}`, []);
  if (!watched.includes(currentEp)) {
    watched.push(currentEp);
    store.set(`as_watched_${currentDetails.anilistId}`, watched);
  }
}
function saveProgress() {
  const v = els.video;
  if (!currentDetails || !v || !isFinite(v.currentTime) || v.currentTime < 5) return;
  if (v.duration && v.currentTime > v.duration - 20) {
    store.set(progKey(currentDetails.anilistId, currentEp), 0); // finished
  } else {
    store.set(progKey(currentDetails.anilistId, currentEp), Math.floor(v.currentTime));
  }
}

// ---------- player controls ----------
const video = els.video;
els.btnPlay.onclick = () => { if (video.paused) video.play(); else video.pause(); };
video.addEventListener("play", () => { els.btnPlay.textContent = "⏸"; });
video.addEventListener("pause", () => { els.btnPlay.textContent = "▶"; saveProgress(); });
video.addEventListener("click", () => { if (video.paused) video.play(); else video.pause(); });
video.addEventListener("dblclick", () => toggleFullscreen());
video.addEventListener("timeupdate", () => {
  if (video.duration) {
    els.seekBar.value = Math.floor((video.currentTime / video.duration) * 1000);
    els.timeLabel.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
  }
  // skip intro / outro
  const t = video.currentTime;
  let label = null, end = null;
  if (skipState.intro && t >= skipState.intro.start && t < skipState.intro.end) { label = "Skip Intro"; end = skipState.intro.end; }
  else if (skipState.outro && t >= skipState.outro.start && t < skipState.outro.end) { label = "Skip Outro"; end = skipState.outro.end; }
  if (label) {
    els.skipBtn.textContent = label;
    els.skipBtn.onclick = () => { video.currentTime = end; };
    els.skipBox.classList.remove("hidden");
  } else els.skipBox.classList.add("hidden");
  if (Date.now() - progressTimer > 5000) { progressTimer = Date.now(); saveProgress(); }
});
video.addEventListener("ended", () => {
  saveProgress();
  const counts = epCounts();
  if (currentEp < counts[currentType]) playEpisode(currentEp + 1);
});
els.seekBar.addEventListener("input", () => {
  if (video.duration) video.currentTime = (els.seekBar.value / 1000) * video.duration;
});
els.btnMute.onclick = () => { video.muted = !video.muted; els.btnMute.textContent = video.muted ? "🔇" : "🔊"; };
els.volBar.addEventListener("input", () => { video.volume = els.volBar.value / 100; video.muted = false; els.btnMute.textContent = "🔊"; });
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else els.playerWrap.requestFullscreen?.();
}
els.btnFull.onclick = toggleFullscreen;
els.btnPrevEp.onclick = () => { if (currentEp > 1) playEpisode(currentEp - 1); };
els.btnNextEp.onclick = () => {
  const counts = epCounts();
  if (currentEp < counts[currentType]) playEpisode(currentEp + 1);
  else toast("No next episode.");
};
els.backBtn.onclick = () => { stopPlayback(); openDetails(currentDetails.anilistId); };
window.addEventListener("beforeunload", saveProgress);

// ---------- nav ----------
els.navHome.onclick = () => { stopPlayback(); loadHome(); };
els.brand.onclick = () => { stopPlayback(); loadHome(); };
els.navMyList.onclick = () => { stopPlayback(); renderMyList(); };

// ---------- boot ----------
(async function boot() {
  try { await ensureProxyBase(); } catch (e) { console.warn("HLS proxy not ready yet:", e); }
  loadHome();
})();
