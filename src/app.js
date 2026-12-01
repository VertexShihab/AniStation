/* AniStation Desktop v0.2.1 — core: shell, settings, home, search, schedule.
 * All API traffic goes through Rust commands (api_*) so the AniStation
 * headers are attached there. Playback goes through the Rust loopback
 * HLS proxy (see player.js). MyList / history / progress / settings live
 * in localStorage; downloads + schedule cache live in Rust (app data dir).
 * No sign-in, no cloud sync — local profile only (see settings.js). */
const invoke = window.__TAURI__.core.invoke;

const $ = (id) => document.getElementById(id);
const els = {};
["splash","shell","brand","searchInput","suggestBox","refreshBtn","offlineChip","appbarTitle",
 "view-home","view-search","view-schedule","view-details","view-mylist","view-history",
 "view-downloads","view-you","view-sub",
 "homeGenres","homeLoading","homeError","homeFeed",
 "searchTitle","recentSearches","fltGenres","fltFormat","fltStatus","fltSeason","fltYear","fltSort","fltClear",
 "searchLoading","searchError","cardsSearch","prevPage","nextPage","pageInfo",
 "schedDays","schedSource","schedLoading","schedError","schedList",
 "subBack","subTitle","subBody","toast","confirmDialog","confirmTitle","confirmText","confirmYes","confirmNo",
 "updateSheet","updVersion","updNotes","updMore","updNow","updSkip",
 "miniPlayer","miniTitle","miniClose","miniSlot","playerSlot","kebabMenu","fileInput","avatarInput"
].forEach((id) => { els[id] = $(id); });

/* ---------------- utils ---------------- */
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.add("hidden"), 2800);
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
function relTime(ms) {
  if (!ms) return "";
  const diff = Date.now() - ms;
  if (diff < 0) return "just now";
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min${min === 1 ? "" : "s"} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? "" : "s"} ago`;
  return `${Math.floor(mo / 12)} year${Math.floor(mo / 12) === 1 ? "" : "s"} ago`;
}
function titleOf(item) {
  if (!item) return "Unknown";
  // Stored entries (My List / history) keep the title as a plain string,
  // while API items carry a {userPreferred, romaji, english, native} object.
  if (typeof item.title === "string") return item.title || "Unknown";
  const t = item.title || {};
  return t.userPreferred || t.romaji || t.english || t.native || "Unknown";
}
function coverOf(item) {
  return (item.coverImage && (item.coverImage.large || item.coverImage.extraLarge)) || "";
}
function bannerOf(item) {
  return item.thumbnailImage || coverOf(item);
}
function fmtBytes(n) {
  if (n == null || !isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n, i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 2)} ${u[i]}`;
}
/* Dancing chibi mascot placeholder (CSS/SVG drawn — NOT the app's asset). */
const MASCOT_SVG = `<svg class="mascot" width="92" height="92" viewBox="0 0 100 100" aria-hidden="true">
  <circle cx="50" cy="52" r="30" fill="#ffd9c2"/>
  <path d="M20 52 Q18 16 50 14 Q82 16 80 52 Q78 30 62 26 Q66 40 60 44 Q58 28 50 28 Q42 28 40 44 Q34 40 38 26 Q22 30 20 52Z" fill="#3a2a24"/>
  <circle cx="38" cy="52" r="4.5" fill="#222"/><circle cx="62" cy="52" r="4.5" fill="#222"/>
  <circle cx="39.5" cy="50.5" r="1.5" fill="#fff"/><circle cx="63.5" cy="50.5" r="1.5" fill="#fff"/>
  <path d="M44 66 Q50 71 56 66" stroke="#b0563c" stroke-width="2.5" fill="none" stroke-linecap="round"/>
  <circle cx="30" cy="62" r="4" fill="#ff9db0" opacity=".55"/><circle cx="70" cy="62" r="4" fill="#ff9db0" opacity=".55"/>
  <path d="M50 84 Q38 92 30 86 M50 84 Q62 92 70 86" stroke="#7c3aed" stroke-width="3" fill="none" stroke-linecap="round"/>
</svg>`;
function mascotHtml(text) {
  return `${MASCOT_SVG}<div>${esc(text || "Loading…")}</div>`;
}
function showLoading(el, text) { el.innerHTML = mascotHtml(text); el.classList.remove("hidden"); }
function hideLoading(el) { el.classList.add("hidden"); el.innerHTML = ""; }

/* image fallback chain: proxied cover -> raw cover -> proxied thumbnail
 * (TMDB) -> raw thumbnail -> hide. s4.anilist.co 403s some datacenter IPs. */
let proxyBase = null;
function imgUrl(u) {
  if (!u) return "";
  return proxyBase ? `${proxyBase}/img?url=${encodeURIComponent(u)}` : u;
}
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

/* ---------------- store + settings ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full/blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const DEFAULT_SETTINGS = {
  appearance: "system",
  defaultAudio: "Japanese", defaultSubLang: "English", defaultServer: "auto",
  volGestures: true, fullscreenSwipe: false, holdGesture: true, holdAction: "ff",
  doubleTapSkip: true, showSkipButton: true, autoSkip: false, autoNext: true,
  speed: 1, volume: 1, muted: false,
  subStyle: { family: "Default", weight: "Normal", size: 100, position: 90, outline: 2,
    bgOpacity: 0, textColor: "#ffffff", outlineColor: "#000000" },
  notif: { newEpisode: true, announcements: true, appUpdates: true, test: false },
  download: { wifiOnly: false },
  haptics: false, adult: false,
  experimental: { debug: false, preferMimi: false, disableCoverFallback: false },
  profile: { name: "Md Asaduzzaman Shihab", handle: "@VertexShihab", avatar: "assets/profile.jpg", bio: "" },
  // Local account: { type: "local"|"guest"|"google", createdAt, google?: {email,name,picture,accessToken} }
  // No server account exists in v0.2 — the local account IS the account.
  account: null,
  backup: { freq: "Never", saveLocal: true, includeList: true },
  skippedVersion: null, lastBackup: null,
  perAnime: {},
};
let settings = (() => {
  const s = store.get("as_settings", {});
  const merged = { ...DEFAULT_SETTINGS, ...s,
    subStyle: { ...DEFAULT_SETTINGS.subStyle, ...(s.subStyle || {}) },
    notif: { ...DEFAULT_SETTINGS.notif, ...(s.notif || {}) },
    download: { ...DEFAULT_SETTINGS.download, ...(s.download || {}) },
    experimental: { ...DEFAULT_SETTINGS.experimental, ...(s.experimental || {}) },
    profile: { ...DEFAULT_SETTINGS.profile, ...(s.profile || {}) },
    account: s.account || null,
    backup: { ...DEFAULT_SETTINGS.backup, ...(s.backup || {}) },
    perAnime: s.perAnime || {},
  };
  return merged;
})();
function saveSettings() { store.set("as_settings", settings); }
function applyAppearance() {
  const mode = settings.appearance;
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
    || (mode === "system" && !window.matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyAppearance);

const progKey = (id, ep) => `as_prog_${id}_${ep}`;
const myList = () => store.get("as_mylist", {});
const historyList = () => store.get("as_history", []);
function saveProgressFor(id, ep, seconds, duration) {
  if (!isFinite(seconds) || seconds < 5) return;
  if (duration && seconds > duration - 20) store.set(progKey(id, ep), 0);
  else store.set(progKey(id, ep), Math.floor(seconds));
}
function getProgress(id, ep) { return store.get(progKey(id, ep), 0); }

/* confirm dialog helper */
function confirmDialog(title, text, yesLabel) {
  return new Promise((resolve) => {
    els.confirmTitle.textContent = title;
    els.confirmText.textContent = text;
    els.confirmYes.textContent = yesLabel || "Delete";
    els.confirmDialog.classList.remove("hidden");
    const done = (v) => {
      els.confirmDialog.classList.add("hidden");
      els.confirmYes.onclick = els.confirmNo.onclick = null;
      resolve(v);
    };
    els.confirmYes.onclick = () => done(true);
    els.confirmNo.onclick = () => done(false);
  });
}

/* ---------------- views / nav ---------------- */
const VIEWS = ["view-home", "view-search", "view-schedule", "view-details", "view-mylist",
  "view-history", "view-downloads", "view-you", "view-sub"];
let currentView = "view-home";
function showView(name) {
  currentView = name;
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== name));
  document.querySelectorAll(".side-nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.nav === navForView(name)));
  window.scrollTo(0, 0);
  $("main").scrollTop = 0;
}
function navForView(name) {
  return { "view-home": "home", "view-schedule": "schedule", "view-mylist": "mylist",
    "view-downloads": "downloads", "view-you": "you", "view-sub": "you" }[name] || "";
}
document.querySelectorAll(".side-nav-btn").forEach((b) => {
  b.onclick = () => {
    if (window.Player) Player.stopIfPlaying();
    ({ home: () => loadHome(), schedule: () => loadSchedule(), mylist: () => renderMyList(),
       downloads: () => renderDownloads(), you: () => renderYou() })[b.dataset.nav]?.();
  };
});
els.brand.onclick = () => { if (window.Player) Player.stopIfPlaying(); loadHome(); };
els.refreshBtn.onclick = () => {
  homeData = null;
  if (currentView === "view-schedule") loadSchedule(true);
  else if (currentView === "view-downloads") renderDownloads();
  else if (currentView === "view-mylist") renderMyList();
  else if (currentView === "view-you") renderYou();
  else loadHome(true);
};

/* ---------------- cards ---------------- */
function cardEl(item, extra) {
  const d = document.createElement("div");
  d.className = "card";
  const airing = item.status === "RELEASING" ? `<span class="pill-airing">Airing</span>` : "";
  const fmt = item.format ? `<span class="pill-format">${esc(item.format === "TV_SHORT" ? "TV Short" : item.format)}</span>` : "";
  const yr = item.seasonYear ? `<span class="pill-year">${esc(item.seasonYear)}</span>` : "";
  const score = item.averageScore ? `<span class="score">★ ${item.averageScore / 10}</span>` : "";
  const ep = item.episodeNumber ? `<span class="ep-badge"> · Ep ${item.episodeNumber}</span>` : "";
  const sub = [item.status, score, ep].filter(Boolean).join(" ");
  d.innerHTML = `<img src="${esc(imgUrl(coverOf(item)))}" data-raw="${esc(coverOf(item))}" data-fallback="${esc(item.thumbnailImage || "")}" alt="" loading="lazy">${airing}${fmt}${yr}<div class="t">${esc(titleOf(item))}</div><div class="s">${sub}</div>${extra || ""}`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
function fillCards(el, items) {
  el.innerHTML = "";
  (items || []).forEach((it) => { if (!settings.adult && it.adult) return; el.appendChild(cardEl(it)); });
}
function heroEl(item) {
  const d = document.createElement("div");
  d.className = "hero";
  const shortTitle = (item.title?.english || item.title?.romaji || titleOf(item));
  d.innerHTML = `<img class="hero-bg" src="${esc(imgUrl(bannerOf(item)))}" data-raw="${esc(bannerOf(item))}" data-fallback="${esc(coverOf(item))}" alt="" loading="lazy">
    <div class="hero-fade"></div>
    <span class="hero-ep">EP ${item.episodeNumber || "?"}</span>
    <div class="hero-info"><img class="hero-thumb" src="${esc(imgUrl(coverOf(item)))}" data-raw="${esc(coverOf(item))}" alt="">
    <div><div class="hero-title">${esc(titleOf(item))}</div>
    <div class="hero-sub">${esc(shortTitle)} <span class="check">✓</span> • ${esc(relTime(item.airedAt))}</div></div></div>`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
function sectionHead(icon, iconClass, label, onChevron) {
  const h = document.createElement("div");
  h.className = "sec-head";
  h.innerHTML = `<span class="${iconClass || ""}">${icon}</span><span>${esc(label)}</span>`;
  if (onChevron) {
    const c = document.createElement("button");
    c.className = "chev"; c.textContent = "›";
    c.onclick = onChevron;
    h.appendChild(c);
  }
  return h;
}

/* ---------------- home ---------------- */
let homeData = null;
const GENRES = ["Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror",
  "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological", "Romance", "Sci-Fi",
  "Slice of Life", "Sports", "Supernatural", "Thriller"];
let homeGenreFilter = "All";
function renderGenreChips() {
  els.homeGenres.innerHTML = "";
  const all = ["All", ...GENRES.filter((g) => settings.adult || g !== "Ecchi")];
  all.forEach((g) => {
    const b = document.createElement("button");
    b.className = "chip" + (homeGenreFilter === g ? " active" : "");
    b.textContent = g;
    b.onclick = () => { homeGenreFilter = g; renderGenreChips(); renderHomeFeed(); };
    els.homeGenres.appendChild(b);
  });
}
async function loadHome(force) {
  if (window.Player) Player.stopIfPlaying();
  showView("view-home");
  els.appbarTitle.textContent = "";
  renderGenreChips();
  renderContinueSection();
  if (homeData && !force) { renderHomeFeed(); return; }
  showLoading(els.homeLoading, "Loading home…");
  els.homeError.classList.add("hidden");
  try {
    homeData = await invoke("api_home");
    store.set("as_cache_home", { at: Date.now(), data: homeData });
    els.offlineChip.classList.add("hidden");
    hideLoading(els.homeLoading);
    renderHomeFeed();
  } catch (e) {
    hideLoading(els.homeLoading);
    const cached = store.get("as_cache_home", null);
    if (cached?.data) {
      homeData = cached.data;
      els.offlineChip.classList.remove("hidden");
      renderHomeFeed();
      toast("Offline — showing saved home");
    } else {
      els.homeError.textContent = "Could not load home: " + e;
      els.homeError.classList.remove("hidden");
    }
  }
}
function renderContinueSection() {
  // rendered inside the feed (spec order: hero, history, trending…)
}
function historyCard(it) {
  const d = document.createElement("div");
  d.className = "card hist-card";
  const prog = store.get(progKey(it.anilistId, it.episode), 0);
  const dur = it.duration ? it.duration * 60 : 0;
  const pct = dur > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : 0;
  const left = dur > 0 && prog > 0 ? `Episode ${it.episode} • ${Math.max(0, Math.round((dur - prog) / 60))}m left` : `Episode ${it.episode}`;
  d.innerHTML = `<img src="${esc(imgUrl(it.cover || ""))}" data-raw="${esc(it.cover || "")}" alt="" loading="lazy">
    <span class="dur-badge">${fmtTime(dur)}</span><span class="prog"><i style="width:${pct}%"></i></span>
    <div class="t">${esc(it.title)}</div><div class="s">${esc(left)}</div>`;
  d.onclick = () => openDetails(it.anilistId);
  return d;
}
async function renderHomeFeed() {
  const feed = els.homeFeed;
  feed.innerHTML = "";
  if (!homeData) return;
  const recent = (homeData.recent || []).filter((i) => settings.adult || !i.adult);
  const trending = (homeData.trending || []).filter((i) => settings.adult || !i.adult);
  const popular = (homeData.popular || []).filter((i) => settings.adult || !i.adult);
  // 1. Hero = recent[0]
  if (recent[0]) feed.appendChild(heroEl(recent[0]));
  // 2. Watch History
  const h = historyList();
  if (h.length) {
    feed.appendChild(sectionHead("◉", "", "Watch History", () => renderHistory()));
    const row = document.createElement("div");
    row.className = "cards";
    h.slice(0, 10).forEach((it) => row.appendChild(historyCard(it)));
    feed.appendChild(row);
  }
  // Genre filter: only the grids filter (heroes stay put)
  if (homeGenreFilter !== "All") {
    feed.appendChild(sectionHead(ICO.flame, "flame", homeGenreFilter));
    const row = document.createElement("div");
    row.className = "cards";
    row.innerHTML = `<div class="loading">Filtering…</div>`;
    feed.appendChild(row);
    try {
      const res = await invoke("api_search_adv", { query: "", page: 1, filters: { genres: [homeGenreFilter] } });
      row.innerHTML = "";
      (res.results || []).forEach((it) => row.appendChild(cardEl(it)));
      if (!res.results?.length) row.innerHTML = `<span class="muted">No results for ${esc(homeGenreFilter)}.</span>`;
    } catch {
      row.innerHTML = `<span class="muted">Could not filter by genre.</span>`;
    }
    if (recent[1]) feed.appendChild(heroEl(recent[1]));
    return;
  }
  // 3. Trending
  if (trending.length) {
    feed.appendChild(sectionHead(ICO.flame, "flame", "Trending"));
    const row = document.createElement("div");
    row.className = "cards";
    trending.forEach((it) => row.appendChild(cardEl(it)));
    feed.appendChild(row);
  }
  // 4. Hero = recent[1]
  if (recent[1]) feed.appendChild(heroEl(recent[1]));
  // 5. Popular
  if (popular.length) {
    feed.appendChild(sectionHead(ICO.heart, "heart", "Popular"));
    const row = document.createElement("div");
    row.className = "cards";
    popular.forEach((it) => row.appendChild(cardEl(it)));
    feed.appendChild(row);
  }
  // 6. Remaining recent[] as hero cards
  recent.slice(2).forEach((it) => feed.appendChild(heroEl(it)));
}

/* ---------------- search ---------------- */
let suggestTimer = 0;
let searchState = { query: "", page: 1, hasNext: false, filters: {} };
let recentSearches = store.get("as_recent_searches", []);
function renderRecentSearches() {
  els.recentSearches.innerHTML = "";
  recentSearches.slice(0, 8).forEach((q) => {
    const b = document.createElement("button");
    b.className = "chip"; b.textContent = q;
    b.onclick = () => { els.searchInput.value = q; doSearch(q, 1); };
    els.recentSearches.appendChild(b);
  });
}
function renderSearchGenreChips() {
  els.fltGenres.innerHTML = "";
  GENRES.filter((g) => settings.adult || g !== "Ecchi").forEach((g) => {
    const b = document.createElement("button");
    b.className = "chip" + ((searchState.filters.genres || []).includes(g) ? " active" : "");
    b.textContent = g;
    b.onclick = () => {
      const f = searchState.filters.genres || [];
      const i = f.indexOf(g);
      if (i >= 0) f.splice(i, 1); else f.push(g);
      searchState.filters.genres = f;
      renderSearchGenreChips();
    };
    els.fltGenres.appendChild(b);
  });
}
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
  if (!e.target.closest(".side-search")) els.suggestBox.classList.add("hidden");
});
function currentFilters() {
  const f = { ...(searchState.filters || {}) };
  if (els.fltFormat.value) f.format = els.fltFormat.value;
  if (els.fltStatus.value) f.status = els.fltStatus.value;
  if (els.fltSeason.value) f.season = els.fltSeason.value;
  if (els.fltYear.value) f.seasonYear = Number(els.fltYear.value);
  if (els.fltSort.value) f.sort = els.fltSort.value;
  if (!settings.adult) f.adult = false;
  return f;
}
async function doSearch(query, page) {
  if (!query && !Object.keys(currentFilters()).length) return;
  if (window.Player) Player.stopIfPlaying();
  searchState = { query, page, hasNext: false, filters: searchState.filters || {} };
  if (query) {
    recentSearches = [query, ...recentSearches.filter((q) => q !== query)].slice(0, 10);
    store.set("as_recent_searches", recentSearches);
  }
  renderRecentSearches();
  showView("view-search");
  els.appbarTitle.textContent = "";
  els.searchTitle.textContent = query ? `Results for “${query}”` : "Browse";
  els.cardsSearch.innerHTML = "";
  showLoading(els.searchLoading, "Searching…");
  els.searchError.classList.add("hidden");
  const filters = currentFilters();
  try {
    let res;
    try {
      res = await invoke("api_search_adv", { query: query || "", page, filters });
    } catch {
      res = await invoke("api_search", { query: query || "", page });
    }
    hideLoading(els.searchLoading);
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
    hideLoading(els.searchLoading);
    els.searchError.textContent = "Search failed: " + e;
    els.searchError.classList.remove("hidden");
  }
}
els.prevPage.onclick = () => { if (searchState.page > 1) doSearch(searchState.query, searchState.page - 1); };
els.nextPage.onclick = () => { if (searchState.hasNext) doSearch(searchState.query, searchState.page + 1); };
els.fltClear.onclick = () => {
  searchState.filters = {};
  els.fltFormat.value = ""; els.fltStatus.value = ""; els.fltSeason.value = "";
  els.fltYear.value = ""; els.fltSort.value = "";
  renderSearchGenreChips();
  doSearch(searchState.query, 1);
};
["fltFormat", "fltStatus", "fltSeason", "fltYear", "fltSort"].forEach((id) => {
  $(id).addEventListener("change", () => doSearch(searchState.query, 1));
});

/* ---------------- schedule ---------------- */
let scheduleData = null;
let schedDay = 0;
async function loadSchedule(force) {
  if (window.Player) Player.stopIfPlaying();
  showView("view-schedule");
  els.appbarTitle.textContent = "";
  if (scheduleData && !force) { renderSchedule(); return; }
  showLoading(els.schedLoading, "Loading schedule…");
  els.schedError.classList.add("hidden");
  els.schedList.innerHTML = "";
  try {
    scheduleData = await invoke("api_schedule");
    store.set("as_cache_schedule", { at: Date.now(), data: scheduleData });
    els.offlineChip.classList.add("hidden");
  } catch (e) {
    const cached = store.get("as_cache_schedule", null);
    if (cached?.data) {
      scheduleData = cached.data;
      els.offlineChip.classList.remove("hidden");
      toast("Offline — showing saved schedule");
    } else {
      scheduleData = await scheduleFallback();
    }
  }
  hideLoading(els.schedLoading);
  // default to today
  const today = new Date().toISOString().slice(0, 10);
  const idx = (scheduleData.days || []).findIndex((d) => d.date === today);
  schedDay = idx >= 0 ? idx : 0;
  renderSchedule();
}
/* Fallback when the Rust schedule command is unavailable: build the week
 * from nextAiringEpisode of home trending/popular items. */
async function scheduleFallback() {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() + i * 86400e3);
    days.push({ date: d.toISOString().slice(0, 10), label: dayLabel(d), entries: [] });
  }
  try {
    if (!homeData) homeData = await invoke("api_home");
    const items = [...(homeData.trending || []), ...(homeData.popular || [])].slice(0, 12);
    for (const it of items) {
      try {
        const det = await invoke("api_details", { id: String(it.anilistId) });
        const na = det.nextAiringEpisode;
        if (!na) continue;
        const day = days.find((d) => d.date === new Date(na.airingAt * 1000).toISOString().slice(0, 10));
        if (day) day.entries.push({
          anilistId: det.anilistId, title: titleOf(det), cover: coverOf(det),
          episode: na.episodeNumber, airingAt: na.airingAt,
          format: det.format || "", year: det.seasonYear || null, status: det.status || "",
        });
      } catch { /* one bad details call must not kill the week */ }
    }
  } catch { /* offline with no cache: empty week */ }
  return { days, source: "fallback", cachedAt: null };
}
function dayLabel(d) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[d.getDay()]} ${months[d.getMonth()]} ${String(d.getDate()).padStart(2, "0")}`;
}
function fmtClock(epochSec) {
  const d = new Date(epochSec * 1000);
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
function renderSchedule() {
  const days = scheduleData?.days || [];
  els.schedDays.innerHTML = "";
  days.forEach((d, i) => {
    const b = document.createElement("button");
    b.className = "chip" + (i === schedDay ? " active" : "");
    b.textContent = d.label;
    b.onclick = () => { schedDay = i; renderSchedule(); };
    els.schedDays.appendChild(b);
  });
  const src = scheduleData?.source;
  els.schedSource.textContent = src === "anilist" ? "Live from AniList"
    : src === "fallback" ? "AniList unreachable here — built from upcoming episodes (works fully on your PC)"
    : src === "cache" ? "Showing saved schedule (offline)"
    : "";
  const day = days[schedDay];
  els.schedList.innerHTML = "";
  const entries = [...(day?.entries || [])].sort((a, b) => a.airingAt - b.airingAt);
  if (!entries.length) {
    els.schedList.innerHTML = `<p class="muted">No episodes scheduled for ${esc(day?.label || "")}.</p>`;
    return;
  }
  const now = Date.now() / 1000;
  entries.forEach((en) => {
    const airing = Math.abs(en.airingAt - now) < 3600 && en.airingAt <= now;
    const aired = en.airingAt < now && !airing;
    const item = document.createElement("div");
    item.className = "tl-item" + (airing ? " now" : "");
    item.innerHTML = `<div class="tl-time">${esc(fmtClock(en.airingAt))}</div>
      <div class="tl-card">
        <img src="${esc(imgUrl(en.cover || ""))}" data-raw="${esc(en.cover || "")}" alt="" loading="lazy">
        <div style="min-width:0"><div class="tl-title">${esc(en.title)}</div>
        <div class="tl-sub">Episode ${en.episode}</div>
        <div class="tl-pills">${en.format ? `<span class="pill-f">${esc(en.format === "TV_SHORT" ? "TV Short" : en.format)}</span>` : ""}${en.year ? `<span class="pill-y">${esc(en.year)}</span>` : ""}</div></div>
        <div class="tl-right"><div class="tl-big">${esc(fmtClock(en.airingAt).replace(" ", ""))}</div>
        <div class="tl-status ${airing ? "airing" : aired ? "aired" : "upcoming"}">${airing ? "AIRING" : aired ? "AIRED" : "UPCOMING"}</div></div>
      </div>`;
    item.querySelector(".tl-card").onclick = () => openDetails(en.anilistId);
    els.schedList.appendChild(item);
  });
}

/* ---------------- update check ---------------- */
async function checkUpdates(showSheetIfNew) {
  try {
    const u = await invoke("api_updates");
    if (!u) return null;
    const latest = u.latestVersionCode || 0;
    if (latest > 8 && u.updateAvailable !== false) {
      if (settings.skippedVersion === u.latestVersionName) return u;
      if (showSheetIfNew) showUpdateSheet(u);
      return u;
    }
    return u;
  } catch { return null; }
}
function showUpdateSheet(u) {
  els.updVersion.textContent = "v" + (u.latestVersionName || "");
  els.updNotes.innerHTML = "";
  const notes = u.releaseNotes || [];
  notes.slice(0, 3).forEach((n) => {
    const li = document.createElement("li");
    li.textContent = n;
    els.updNotes.appendChild(li);
  });
  if (notes.length > 3) {
    els.updMore.textContent = `+ ${notes.length - 3} more`;
    els.updMore.classList.remove("hidden");
  } else els.updMore.classList.add("hidden");
  els.updateSheet.classList.remove("hidden");
}
els.updNow.onclick = () => {
  els.updateSheet.classList.add("hidden");
  // Desktop builds are published on GitHub (the updates feed is the
  // Android app's); open the releases page in the system browser.
  invoke("open_url", { url: "https://github.com/VertexShihab/AniStation-Desktop/releases" })
    .catch(() => toast("Open github.com/VertexShihab/AniStation-Desktop/releases"));
};
els.updSkip.onclick = () => {
  els.updateSheet.classList.add("hidden");
  checkUpdates(false).then((u) => {
    if (u?.latestVersionName) { settings.skippedVersion = u.latestVersionName; saveSettings(); }
  });
};

/* ---------------- boot ---------------- */
async function ensureProxyBase() {
  if (!proxyBase) proxyBase = await invoke("proxy_base");
  return proxyBase;
}
(async function boot() {
  applyAppearance();
  Subs.applySubtitleStyle(settings.subStyle);
  renderSearchGenreChips();
  renderRecentSearches();
  try { await ensureProxyBase(); } catch (e) { console.warn("HLS proxy not ready yet:", e); }
  loadHome();
  setTimeout(() => {
    els.splash.classList.add("hidden");
    // No account yet: the Auth screen (auth.js) takes over; the shell
    // stays hidden until the user picks sign-in / create / guest.
    if (settings.account) els.shell.classList.remove("hidden");
  }, 500);
  // update check on launch (sheet is skippable, "Skip Version" remembered)
  setTimeout(() => checkUpdates(true), 2500);
})();
