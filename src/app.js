/* AniStation v0.4.0 — core: shell, settings, home, search, schedule.
 * All API traffic goes through Rust commands (api_*) so the AniStation
 * headers are attached there. Playback goes through the Rust loopback
 * HLS proxy (see player.js). MyList / history / progress / settings live
 * in localStorage; downloads + schedule cache live in Rust (app data dir).
 * No sign-in, no cloud sync — local profile only (see settings.js). */
const invoke = window.__TAURI__.core.invoke;

const $ = (id) => document.getElementById(id);
const els = {};
["splash","shell","themeBtn","main","searchForm","searchToggle","searchClose","searchInput","suggestBox","offlineChip","appbarTitle",
 "titlebar","backBtn","fwdBtn","refreshBtn","tbAvatarBtn","tbAvatar",
 "sideSettingsBtn","sideBrand","sideCollapseBtn","myListBadge","bgArtImg","winMin","winMax","winClose",
 "playerPopup","playerPopupCard","sheetOverlay","sheetBox",
 "view-home","view-search","view-schedule","view-details","view-mylist","view-history",
 "view-downloads","view-you","view-sub","view-watch",
 "homeGenres","homeLoading","homeError","homeFeed",
 "searchTitle","recentSearches","fltGenres","fltFormat","fltStatus","fltSeason","fltYear","fltSort","fltClear",
 "searchLoading","searchError","cardsSearch","prevPage","nextPage","pageInfo",
 "schedDays","schedSource","schedLoading","schedError","schedList",
 "subBack","subTitle","subBody","toast","confirmDialog","confirmTitle","confirmText","confirmYes","confirmNo",
 "updateSheet","updVersion","updNotes","updMore","updNow","updSkip","updBar","updFill","updStatus","updError","updRelease",
 "miniPlayer","miniTitle","miniClose","miniSlot","playerSlot","kebabMenu","fileInput","avatarInput"
].forEach((id) => { els[id] = $(id); });

/* ---------------- utils ---------------- */
function toast(msg, ms) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.add("hidden"), ms || 2800);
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
function fmtBytes(n) {
  if (n == null || !isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n, i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 2)} ${u[i]}`;
}
/* Loading mascot — the REAL dancing chibi from the APK (res/CP.webp,
 * extracted to src/assets/mascot-dance.webp; a second dance variant is
 * mascot-dance-b.webp). The black loading screen is the app's own. */
const MASCOT_IMG = `<img class="mascot-webp" src="assets/mascot-dance.webp" alt="" onerror="this.style.display='none'">`;
function mascotHtml(text) {
  return `${MASCOT_IMG}<div>${esc(text || "Loading…")}</div>`;
}
function showLoading(el, text) { el.innerHTML = mascotHtml(text); el.classList.remove("hidden"); }
function hideLoading(el) { el.classList.add("hidden"); el.innerHTML = ""; }

/* image fallback chain: proxied cover -> raw cover -> proxied thumbnail
 * (TMDB) -> raw thumbnail -> local placeholder tile (never a black hole:
 * a failed cover must still read as a poster, v0.3.0 search fix) ->
 * hide only if even the placeholder fails. s4.anilist.co 403s some
 * datacenter IPs, and search results carry no thumbnailImage at all. */
const POSTER_PLACEHOLDER = "assets/poster-placeholder.svg";
let proxyBase = null;
function imgUrl(u) {
  /* No cover at all: go straight to the placeholder tile instead of
   * emitting src="" — an empty src leaves the <img> in the browser's
   * broken state, and WebKit does not reliably fire the error event
   * the fallback chain below depends on, so the tile would keep the
   * broken-image glyph (clearly visible on the light theme's pale
   * tile; the dark tile only camouflaged it). */
  if (!u) return POSTER_PLACEHOLDER;
  return proxyBase ? `${proxyBase}/img?url=${encodeURIComponent(u)}` : u;
}
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t.tagName !== "IMG") return;
  const step = Number(t.dataset.step || 0);
  const raw = t.dataset.raw || "";
  const fb = t.dataset.fallback || "";
  if (t.src.includes("poster-placeholder.svg")) { t.style.visibility = "hidden"; return; }
  if (step === 0 && raw && t.src !== raw) { t.dataset.step = 1; t.src = raw; }
  else if (step <= 1 && fb && t.src !== imgUrl(fb)) { t.dataset.step = 2; t.src = imgUrl(fb); }
  else if (step <= 2 && fb && t.src !== fb) { t.dataset.step = 3; t.src = fb; }
  else { t.dataset.step = 4; t.src = POSTER_PLACEHOLDER; }
}, true);

/* ---------------- store + settings ---------------- */
/* Parsed-value cache (perf round): myList()/historyList() re-parsed
 * the whole JSON on every call — renderMyList alone parsed a
 * 200-item list 3x per open. Cache keyed by the raw string, so any
 * write (ours or another window's) invalidates naturally. Callers
 * that mutate the returned object always store.set() it right after
 * (the established pattern), which refreshes the cache entry. */
const storeCache = new Map();
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      if (!v) return d;
      const hit = storeCache.get(k);
      if (hit && hit.raw === v) return hit.val;
      const val = JSON.parse(v);
      storeCache.set(k, { raw: v, val });
      return val;
    } catch { return d; }
  },
  set(k, v) {
    try {
      const raw = JSON.stringify(v);
      localStorage.setItem(k, raw);
      storeCache.set(k, { raw, val: v });
    } catch { /* full/blocked */ }
  },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } storeCache.delete(k); },
};
/* hls.js (528 KB) used to load synchronously in <head>, blocking
 * first paint + splash on every launch even when the user never
 * plays anything. It now loads on first playback (player.js awaits
 * ensureHls()) and is idle-preloaded after boot so Watch stays
 * instant. Failure resolves false — the native-HLS fallback in
 * player.js then applies, same as before when Hls was absent. */
let hlsLoadPromise = null;
window.ensureHls = function () {
  if (window.Hls) return Promise.resolve(true);
  if (!hlsLoadPromise) {
    hlsLoadPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "vendor/hls.min.js";
      s.onload = () => resolve(!!window.Hls);
      s.onerror = () => { hlsLoadPromise = null; resolve(false); };
      document.head.appendChild(s);
    });
  }
  return hlsLoadPromise;
};
const DEFAULT_SETTINGS = {
  appearance: "system", accent: "jjk", // Seanime port accent preset
  defaultAudio: "Japanese", defaultSubLang: "English", defaultServer: "auto",
  volGestures: true, fullscreenSwipe: false, holdGesture: true, holdAction: "ff",
  doubleTapSkip: true, showSkipButton: true, autoSkip: false, autoNext: true,
  speed: 1, volume: 1, muted: false, aspectMode: "fit", aspectRatio: "16:10", // RVX modes (v0.5.5); aspectRatio kept for old saves
  subStyle: { family: "Default", weight: "Normal", size: 100, position: 90, outline: 2,
    bgOpacity: 0, bgColor: "#000000", textColor: "#ffffff", outlineColor: "#000000" },
  notif: { newEpisode: true, announcements: true, appUpdates: true, test: false },
  download: { wifiOnly: false },
  haptics: false, adult: false,
  experimental: { debug: false, preferMimi: false, disableCoverFallback: false },
  profile: { name: "Guest", handle: "", avatar: "", bio: "" },
  // Local account: { type: "local"|"guest"|"google", createdAt, google?: {email,name,picture,accessToken} }
  // No server account exists in v0.2 — the local account IS the account.
  account: null,
  backup: { freq: "Never", saveLocal: true, includeList: true },
  skippedVersion: null, lastBackup: null,
  autoUpdateCheck: true, // v0.4.6: check GitHub releases once per launch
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
  /* v0.5.4: one-time migration of saved subtitle style values onto
   * the new panel's steps (size 90 -> 100, outline 1 -> Shadow,
   * bgOpacity 50 -> Box, ...). Canonical values pass through
   * untouched; when anything snaps, persist it at once so the
   * migration runs exactly once. */
  /* v0.5.5: RVX aspect modes — a saved mode wins, a deliberately
   * picked old preset is kept, the old 16:10 default becomes Fit. */
  if (typeof AspectModes !== "undefined") {
    const mode = AspectModes.normalizeAspectMode(s.aspectMode, s.aspectRatio);
    if (mode !== merged.aspectMode) { merged.aspectMode = mode; store.set("as_settings", merged); }
  }
  if (typeof Subs !== "undefined" && Subs.migrateSubStyle) {
    const mig = Subs.migrateSubStyle(merged.subStyle);
    merged.subStyle = mig.style;
    if (mig.changed) store.set("as_settings", merged);
  }
  return merged;
})();
function saveSettings() { store.set("as_settings", settings); }
function applyAppearance() {
  const mode = settings.appearance;
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
    || (mode === "system" && !window.matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.accent = settings.accent || "jjk";
  if (window.paintThemeBtn) paintThemeBtn();
}
/* Seanime port: AniFam blurred-poster backdrop art (whole window).
 * Set from the home hero / details cover; idle plum gradient shows
 * until art arrives. Crossfades via the CSS opacity transition. */
window.setBackdropArt = function (url) {
  const img = els.bgArtImg;
  if (!img || !url) return;
  const src = imgUrl(url);
  if (img.dataset.src === src) return;
  img.dataset.src = src;
  const pre = new Image();
  pre.onload = () => { img.src = src; img.classList.add("on"); };
  pre.src = src;
};
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyAppearance);

const progKey = (id, ep) => `as_prog_${id}_${ep}`;
const myList = () => store.get("as_mylist", {});
const historyList = () => store.get("as_history", []);
function saveProgressFor(id, ep, seconds, duration) {
  if (!isFinite(seconds) || seconds < 5) return;
  if (duration && seconds > duration - 20) store.set(progKey(id, ep), 0);
  else store.set(progKey(id, ep), Math.floor(seconds));
}
/* Reset a finished episode's saved progress to 0, unconditionally.
 * saveProgressFor() above can only store 0 when it is handed a
 * position past duration - 20 — a stale currentTime / unknown
 * duration at the ended -> auto-advance transition used to re-store
 * a mid-episode position instead (live: as_prog_21_200 read 48
 * after Auto Next 200 -> 201). A direct reset has no such
 * dependency, so every finished-episode path uses this. */
function resetProgressFor(id, ep) { store.set(progKey(id, ep), 0); }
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
  "view-history", "view-downloads", "view-you", "view-sub", "view-watch"];
let currentView = "view-home";
function showView(name) {
  currentView = name;
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== name));
  document.querySelectorAll(".side-nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.nav === navForView(name)));
  window.scrollTo(0, 0);
  $("main").scrollTop = 0;
  pushNav(name);
  setTitleView(name);
}
function navForView(name) {
  return { "view-home": "home", "view-search": "discover", "view-schedule": "schedule",
    "view-mylist": "mylist", "view-history": "history",
    "view-downloads": "downloads", "view-you": "you", "view-sub": "you" }[name] || "";
}
document.querySelectorAll(".side-nav-btn").forEach((b) => {
  b.onclick = () => {
    if (window.Player) Player.stopIfPlaying();
    ({ home: () => loadHome(), discover: () => { els.fltSort.value = "TRENDING_DESC"; doSearch("", 1); },
       schedule: () => loadSchedule(), mylist: () => renderMyList(),
       history: () => renderHistory(),
       downloads: () => renderDownloads(), you: () => renderYou() })[b.dataset.nav]?.();
  };
});
/* One brand only (AniFam top row port): the sidebar brand row is the
 * single brand presence; a press that became a window drag must not
 * also fire the home click (AniFam brand drag guard). */
if (els.sideBrand) els.sideBrand.onclick = () => {
  if (Date.now() - (window.__brandDragAt || 0) < 350) return;
  if (window.Player) Player.stopIfPlaying(); loadHome();
};
/* ---------------- nav history (v0.3.0: titlebar Back, no refresh button) --- */
const navStack = [];
const fwdStack = []; // forward history (v0.3.1: titlebar Forward › button)
function pushNav(name) {
  if (navStack[navStack.length - 1] !== name) navStack.push(name);
  fwdStack.length = 0; // a new navigation clears the forward trail
  updateBackBtn();
}
function updateBackBtn() {
  // The Back button always stays visible in the titlebar (Spotify-style);
  // it is only dimmed when there is nowhere to go back to.
  els.backBtn.classList.toggle("disabled", navStack.length <= 1 && !window.Player?.isPopupOpen?.());
  els.fwdBtn.classList.toggle("disabled", fwdStack.length === 0);
}
function goBack() {
  // The popup player closes first (Back = close player).
  if (window.Player?.isPopupOpen?.()) { window.Player.closePopup(); return; }
  if (navStack.length > 1) {
    fwdStack.push(navStack.pop());
    const prev = navStack[navStack.length - 1];
    showViewSilent(prev);
    updateBackBtn();
  }
}
function goForward() {
  if (window.Player?.isPopupOpen?.()) return;
  if (!fwdStack.length) return;
  const next = fwdStack.pop();
  navStack.push(next);
  showViewSilent(next);
  updateBackBtn();
}
function showViewSilent(name) {
  currentView = name;
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== name));
  document.querySelectorAll(".side-nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.nav === navForView(name)));
  $("main").scrollTop = 0;
  setTitleView(name);
}
function setTitleView(name) {
  // v0.3.1: the titlebar no longer shows a view label (ytm-rs bar:
  // hamburger, brand, nav, search, avatar, window controls) — kept as a
  // no-op so showView/showViewSilent keep working unchanged.
}
els.backBtn.onclick = goBack;
els.fwdBtn.onclick = goForward;
/* Refresh (v0.5.2): when the home page is sitting in its offline
 * retry loop, refresh retries the home load RIGHT NOW instead of
 * reloading the whole page (a reload just lands back on the same
 * offline screen and restarts the backoff). Otherwise it is the
 * same full reload as before. onRefresh is defined with the home
 * retry loop below; the click only ever runs after the whole
 * script has evaluated. */
els.refreshBtn.onclick = () => onRefresh();
els.tbAvatarBtn.onclick = () => { if (window.Player) Player.stopIfPlaying(); renderYou(); };
els.sideSettingsBtn.onclick = () => { if (window.Player) Player.stopIfPlaying(); renderYou(); };
/* Hamburger (v0.3.1): collapse the sidebar to icon-only, like the
 * collapsed YouTube Music sidebar — expand again on the next press. */
function applySidebarCollapsed() {
  document.body.classList.toggle("sidebar-collapsed", !!store.get("as_sidebar_collapsed", false));
}
function toggleSidebarCollapsed() {
  store.set("as_sidebar_collapsed", !store.get("as_sidebar_collapsed", false));
  applySidebarCollapsed();
}
if (els.sideCollapseBtn) els.sideCollapseBtn.onclick = toggleSidebarCollapsed;
/* Avatar (v0.4.5): a signed-in account shows its real photo — the
 * URL captured from GET /users/me (profileImage) into
 * settings.profile.avatar at sign-in — in the titlebar AND on the
 * You page / edit profile, which use avatarHtml() directly. Guest
 * (signed out, or no photo) keeps the neutral guest glyph; a photo
 * is never taken from disk and a signed-in photo is never shown
 * for Guest. The photo loads as a plain <img> straight from its
 * remote URL (e.g. lh3.googleusercontent.com), so an animated GIF
 * profile picture keeps animating — nothing downloads, re-encodes
 * or downscales it. If the photo fails to load, the onerror
 * fallback swaps it back to the neutral guest glyph. */
window.avatarHtml = function (src) {
  if (src) return `<img class="avatar-img" src="${esc(src)}" alt="" onerror="window.__avatarImgFallback(this)">`;
  return `<span class="avatar-guest">${ICO.guestAvatar}</span>`;
};
/* onerror fallback for avatar <img>s: swap the broken image for the
 * neutral guest glyph (no retry loop — the span has no onerror). */
window.__avatarImgFallback = function (img) {
  if (!img || !img.parentNode) return;
  const s = document.createElement("span");
  s.className = "avatar-guest";
  s.innerHTML = ICO.guestAvatar;
  img.replaceWith(s);
};
window.syncTbAvatar = function () {
  const wrap = els.tbAvatar;
  if (!wrap) return;
  const signedIn = settings.account && settings.account.type !== "guest";
  wrap.innerHTML = window.avatarHtml ? avatarHtml(signedIn ? (settings.profile?.avatar || "") : "") : "";
  /* AniFam notch account button: signed-in state + honest title. */
  if (els.tbAvatarBtn) {
    els.tbAvatarBtn.classList.toggle("on", !!signedIn);
    const name = settings.profile?.name || settings.account?.name || "";
    els.tbAvatarBtn.title = signedIn ? (name ? `${name} — Account` : "Account") : "Account";
    els.tbAvatarBtn.setAttribute("aria-label", els.tbAvatarBtn.title);
  }
};
/* AniFam theme toggle (top row, flush top): sun in dark, moon in
 * light; click flips the RESOLVED theme and persists it as an
 * explicit dark/light appearance (Settings keeps system/dark/light). */
window.paintThemeBtn = function () {
  if (!els.themeBtn) return;
  const dark = document.documentElement.dataset.theme !== "light";
  els.themeBtn.innerHTML = dark ? ICO.sun : ICO.moon;
  els.themeBtn.title = dark ? "Switch to light theme" : "Switch to dark theme";
  els.themeBtn.setAttribute("aria-label", els.themeBtn.title);
};
if (els.themeBtn) els.themeBtn.onclick = () => {
  const dark = document.documentElement.dataset.theme !== "light";
  settings.appearance = dark ? "light" : "dark";
  saveSettings();
  applyAppearance();
};
/* AniFam scroll frost: top row lifts once content scrolls under it. */
if (els.main) els.main.addEventListener("scroll", () => {
  els.titlebar?.classList.toggle("lifted", els.main.scrollTop > 6);
}, { passive: true });
/* My List nav badge: live total count on the sidebar My List row. */
window.renderMyListBadge = function () {
  const badge = els.myListBadge;
  if (!badge) return;
  const total = Object.keys(myList()).length;
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("hidden", total === 0);
};
document.addEventListener("keydown", (e) => {
  // F11 window fullscreen (v0.5.5): app-wide, every page. Plain
  // F11 only and never while typing (windowFullscreen.js guards);
  // preventDefault stops the WebView's own fullscreen handling.
  if (typeof WindowFullscreen !== "undefined" && WindowFullscreen.isF11Event(e)) {
    e.preventDefault();
    toggleWindowFullscreen();
    return;
  }
  if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
    e.preventDefault(); onRefresh(); // refresh lives on Ctrl+R now (v0.5.2: offline-aware)
  }
  // Ctrl+B collapses the AniFam sidebar (Seanime port); never while typing.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b"
      && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) {
    e.preventDefault(); toggleSidebarCollapsed();
  }
  // Ctrl/Cmd+K opens the search from anywhere, the way every other app
  // does it (AniFam animated icon search). Escape first dismisses the
  // suggestions, then closes the bar. The preventDefault matters: a
  // text input clears itself natively on Esc, which would eat the
  // query the bar is supposed to keep.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openSearch();
  } else if (e.key === "Escape" && document.activeElement === els.searchInput) {
    e.preventDefault();
    if (!els.suggestBox.classList.contains("hidden")) els.suggestBox.classList.add("hidden");
    else closeSearch();
  }
});

/* Frameless window controls (v0.3.0): real Tauri window APIs. */
function currentWindow() {
  return window.__TAURI__?.window?.getCurrentWindow?.() || null;
}
/* Keep the maximize / restore glyph honest: the window can also be
 * maximized by the OS, the taskbar, or a double-click on the bar, so
 * the button re-reads the live state instead of trusting its own
 * last click (ytm-rs flips the glyph on live maximized state). */
async function syncWinMax() {
  const w = currentWindow();
  if (!w) return;
  // F11 fullscreen also shows the restore glyph: clicking it exits
  // fullscreen back to the saved size/position (see winMax below).
  try {
    const max = winFsCtl.isOn() || await w.isMaximized();
    els.winMax.classList.toggle("maximized", max);
    els.winMax.title = max ? "Restore" : "Maximise";
    els.winMax.setAttribute("aria-label", els.winMax.title);
  } catch { /* no window api */ }
}
/* F11 window fullscreen (v0.5.5): the NATIVE window layer, app-wide.
 * The player's F key is a separate DOM fullscreen layer on top and
 * keeps its exact behaviour; the layers unwind last-in-first-out —
 * F11 while player fullscreen is up exits the player layer only,
 * F while F11 is up toggles the player layer over it, Esc keeps its
 * existing meanings (browser exits the player layer; F11 itself is
 * exited with F11, the restore glyph, or a titlebar double-click).
 * Entry saves size/position/maximized; exit restores them exactly
 * (windowFullscreen.js, unit-tested with a fake window). */
const winFsCtl = (typeof WindowFullscreen !== "undefined")
  ? WindowFullscreen.createWindowFullscreen({
      isFullscreen: () => currentWindow().isFullscreen(),
      isMaximized: () => currentWindow().isMaximized(),
      innerSize: () => currentWindow().innerSize(),
      outerPosition: () => currentWindow().outerPosition(),
      setFullscreen: (v) => currentWindow().setFullscreen(v),
      maximize: () => currentWindow().maximize(),
      unmaximize: () => currentWindow().unmaximize(),
      setSize: (s) => {
        const PS = window.__TAURI__?.window?.PhysicalSize;
        return currentWindow().setSize(PS ? new PS(s.width, s.height) : { type: "Physical", ...s });
      },
      setPosition: (p) => {
        const PP = window.__TAURI__?.window?.PhysicalPosition;
        return currentWindow().setPosition(PP ? new PP(p.x, p.y) : { type: "Physical", ...p });
      },
    })
  : { toggle: async () => ({ changed: false, on: false }), isOn: () => false };
async function toggleWindowFullscreen() {
  if (!currentWindow()) return;
  // Player DOM fullscreen is the top layer: F11 unwinds it first
  // and does not also flip the native layer underneath.
  if (window.Player && typeof window.Player.isFullscreen === "function"
      && window.Player.isFullscreen()) {
    window.Player.toggleFullscreen();
    return;
  }
  try {
    await winFsCtl.toggle();
  } catch { toast("Fullscreen unavailable"); }
  syncWinMax();
  window.dispatchEvent(new CustomEvent("as-window-fullscreen",
    { detail: { on: winFsCtl.isOn() } }));
}
window.toggleWindowFullscreen = toggleWindowFullscreen;
window.isWindowFullscreen = () => winFsCtl.isOn();
els.winMin.onclick = async () => { try { await currentWindow()?.minimize(); } catch { /* no window api */ } };
els.winMax.onclick = async () => {
  // Player mode (v0.4.7, Workstream B): the maximize button enters
  // TRUE fullscreen, exactly like F — a plain window maximize leaves
  // the in-page titlebar visible (the user's v0.4.5 bug: "fullscreen
  // korteo jayni"). The button is hidden while fullscreen (no
  // titlebar), so this path only ever ENTERS fullscreen; exiting is
  // F / Esc / the on-screen fullscreen button. Outside the player
  // it stays a plain window maximize.
  if (document.body.classList.contains("player-mode")
      && window.Player && typeof window.Player.toggleFullscreen === "function") {
    window.Player.toggleFullscreen();
    return;
  }
  const w = currentWindow();
  if (!w) return;
  // F11 fullscreen: the restore glyph exits fullscreen and puts
  // the window back at its saved size/position — a plain
  // toggleMaximize under native fullscreen would fight it.
  if (winFsCtl.isOn()) { toggleWindowFullscreen(); return; }
  try {
    await w.toggleMaximize();
    await syncWinMax();
  } catch { /* no window api */ }
};
els.winClose.onclick = async () => { try { await currentWindow()?.close(); } catch { window.close(); } };
try {
  const w = currentWindow();
  if (w && typeof w.onResized === "function") w.onResized(() => { syncWinMax(); });
} catch { /* no window api */ }
syncWinMax();

/* Frameless window drag (v0.4.0, fixed v0.4.2, JS-only since the
 * ytm-rs rebuild): the drag starts on pointer MOVE, not on
 * pointerdown (ytm-rs drag_strip: StartDrag only once the pointer
 * is decidedly dragging). Starting it on pointerdown swallowed the
 * click — the browser never fired dblclick after a press that began
 * a drag, so double-click to maximize/restore did nothing (proven
 * on the VM with a probe toast: the dblclick handler never ran).
 * A press without movement is a plain click; a press that moves
 * >4px starts the drag through Tauri's startDragging(). Interactive
 * children (buttons, the search input, the avatar, the window
 * controls) are excluded, so they keep working. No
 * data-tauri-drag-region on the header: the native attribute raced
 * the window buttons and the double-click toggle. */
let barPress = null, barDragging = false;
const barPressDown = (e) => {
  if (e.button !== 0) return;
  if (e.target.closest("button, input, textarea, a, select, [data-tauri-drag-region='false']")) return;
  barPress = { x: e.clientX, y: e.clientY, brand: !!e.target.closest("#sideBrand") };
  barDragging = false;
};
els.titlebar.addEventListener("pointerdown", barPressDown);
/* AniFam: the sidebar brand row is a drag region too. */
if (els.sideBrand) els.sideBrand.addEventListener("pointerdown", barPressDown);
window.addEventListener("pointermove", async (e) => {
  if (!barPress || barDragging) return;
  if (Math.hypot(e.clientX - barPress.x, e.clientY - barPress.y) < 4) return;
  barDragging = true;
  if (barPress.brand) window.__brandDragAt = Date.now();
  barPress = null;
  try { await currentWindow()?.startDragging(); } catch { /* no window api */ }
  barDragging = false;
});
const clearBarPress = () => { barPress = null; };
window.addEventListener("pointerup", clearBarPress);
window.addEventListener("pointercancel", clearBarPress);

/* Double-click on the bar toggles maximize / restore (ytm-rs
 * drag_area), like a native title bar. Interactive children are
 * excluded, same as the drag handler above. */
els.titlebar.addEventListener("dblclick", async (e) => {
  if (e.target.closest("button, input, textarea, a, select, [data-tauri-drag-region='false']")) return;
  // Player mode (v0.4.7, coordinator): same as the maximize button —
  // double-click enters TRUE fullscreen, not a plain window maximize
  // (which leaves the in-page titlebar visible — the same bug class
  // as the button). Outside the player it stays a plain maximize.
  if (document.body.classList.contains("player-mode")
      && window.Player && typeof window.Player.toggleFullscreen === "function") {
    window.Player.toggleFullscreen();
    return;
  }
  const w = currentWindow();
  if (!w) return;
  if (winFsCtl.isOn()) { toggleWindowFullscreen(); return; } // F11: restore, as the glyph
  try { await w.toggleMaximize(); await syncWinMax(); } catch { /* no window api */ }
});

/* Splash drag (v0.5.2): the splash is a full-screen overlay
 * (z-index 200) over the titlebar for the first 500ms of boot, so
 * the titlebar drag handler above cannot see the pointer at all
 * during that window — the app could not be moved while loading.
 * Same pattern as the auth screen (auth.js): a press that moves
 * >4px starts a native drag; a press without movement is nothing
 * (the splash has no buttons to protect, so nothing is excluded). */
const splashEl = els.splash;
let splashPress = null;
splashEl.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  splashPress = { x: e.clientX, y: e.clientY };
});
window.addEventListener("pointermove", async (e) => {
  if (!splashPress) return;
  if (Math.hypot(e.clientX - splashPress.x, e.clientY - splashPress.y) < 4) return;
  splashPress = null;
  try { await currentWindow()?.startDragging(); } catch { /* no window api */ }
});
window.addEventListener("pointerup", () => { splashPress = null; });
window.addEventListener("pointercancel", () => { splashPress = null; });

/* ---------------- cards ---------------- */
function cardEl(item, extra) {
  const d = document.createElement("div");
  d.className = "card";
  const airing = item.status === "RELEASING" ? `<span class="pill-airing">Airing</span>` : "";
  const fmt = item.format ? `<span class="pill-format">${esc(item.format === "TV_SHORT" ? "TV Short" : item.format)}</span>` : "";
  const yr = item.seasonYear ? `<span class="pill-year">${esc(item.seasonYear)}</span>` : "";
  const score = item.averageScore ? `<span class="score">${ICO.starFill} ${item.averageScore / 10}</span>` : "";
  const ep = item.episodeNumber ? `<span class="ep-badge"> · Ep ${item.episodeNumber}</span>` : "";
  const sub = [item.status, score, ep].filter(Boolean).join(" ");
  const fb = item.thumbnailImage || item.coverImage?.extraLarge || "";
  d.innerHTML = `<img src="${esc(imgUrl(coverOf(item)))}" data-raw="${esc(coverOf(item))}" data-fallback="${esc(fb)}" alt="" loading="lazy" decoding="async">${airing}${fmt}${yr}<button class="hover-watch" type="button">${ICO.play} Watch</button><div class="t">${esc(titleOf(item))}</div><div class="s">${sub}</div>${extra || ""}`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
function fillCards(el, items) {
  el.innerHTML = "";
  const frag = document.createDocumentFragment();
  (items || []).forEach((it) => { if (!settings.adult && it.adult) return; frag.appendChild(cardEl(it)); });
  el.appendChild(frag);
}
/* Section header, v0.4.0: plain bold title + count pill + a "See all"
 * affordance with an SVG chevron. No tinted icon tile, no emoji, no
 * tracked-caps label — the title speaks for itself. */
function sectionHead(label, onSeeAll, count) {
  const h = document.createElement("div");
  h.className = "sec-head";
  h.innerHTML = `<span class="sec-left"><span class="sec-title">${esc(label)}</span>${count ? `<span class="sec-count">${count}</span>` : ""}</span>`;
  if (onSeeAll) {
    const c = document.createElement("button");
    c.className = "sec-more";
    c.innerHTML = `See all ${ICO.chevronRight}`;
    c.setAttribute("aria-label", `See all ${label}`);
    c.onclick = onSeeAll;
    h.appendChild(c);
  }
  return h;
}

/* YouTube-style card (v0.4.0): 16:9 thumbnail with duration badge +
 * Airing pill, then a row with the show's 36px circular cover avatar,
 * a 2-line title, and a meta line:
 *   Studio-or-AniStation · score · popularity views · relTime */
function studioOf(item) {
  const st = item.studios;
  if (Array.isArray(st) && st.length) {
    const first = st[0];
    const name = typeof first === "string" ? first : first?.name;
    if (name) return name;
  }
  return "AniStation";
}
function fmtViews(n) {
  if (!n || !isFinite(n)) return "";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M views`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K views`;
  return `${n} views`;
}
function ytMetaHtml(item) {
  const score = item.averageScore ? `<span class="yt-score">${ICO.starFill} ${item.averageScore / 10}</span>` : "";
  const views = fmtViews(item.popularity);
  const when = item.airedAt ? relTime(item.airedAt) : (item.seasonYear ? String(item.seasonYear) : "");
  return [esc(studioOf(item)), score, views, when].filter(Boolean).join(" · ");
}
function ytCardEl(item) {
  const d = document.createElement("div");
  d.className = "yt-card";
  const meta = ytMetaHtml(item);
  const dur = item.duration ? fmtTime(item.duration * 60) : "";
  const fb = item.thumbnailImage || item.coverImage?.extraLarge || "";
  const cover = coverOf(item);
  d.innerHTML = `<div class="yt-thumb"><img src="${esc(imgUrl(cover))}" data-raw="${esc(cover)}" data-fallback="${esc(fb)}" alt="" loading="lazy" decoding="async" draggable="false">${dur ? `<span class="yt-dur">${dur}</span>` : ""}${item.status === "RELEASING" ? `<span class="yt-air">Airing</span>` : ""}</div>
    <div class="yt-row"><img class="yt-avatar" src="${esc(imgUrl(cover))}" data-raw="${esc(cover)}" data-fallback="${esc(fb)}" alt="" loading="lazy" decoding="async" draggable="false">
    <div class="yt-info"><div class="yt-title">${esc(titleOf(item))}</div>
    <div class="yt-meta">${meta}</div></div></div>`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
/* Shorts-style shelf card (v0.4.2): a tall 2:3 portrait poster (the
 * anime cover art is 2:3), title (max 2 lines) + one meta line below.
 * No channel-avatar row — like a YouTube Shorts card. `rank` adds a
 * "#N" badge (Top 10). */
function shortCardEl(item, rank) {
  const d = document.createElement("div");
  d.className = "yt-short";
  const fb = item.thumbnailImage || item.coverImage?.extraLarge || "";
  const cover = coverOf(item);
  d.innerHTML = `<div class="yt-short-thumb"><img src="${esc(imgUrl(cover))}" data-raw="${esc(cover)}" data-fallback="${esc(fb)}" alt="" loading="lazy" decoding="async" draggable="false">${item.status === "RELEASING" ? `<span class="yt-air">Airing</span>` : ""}${rank ? `<span class="yt-rank">#${rank}</span>` : ""}<button class="hover-watch" type="button">${ICO.play} Watch</button></div>
    <div class="yt-title">${esc(titleOf(item))}</div>
    <div class="yt-meta">${ytMetaHtml(item)}</div>`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
/* Shorts-style shelf (v0.4.2): a horizontal-scrolling row of tall
 * portrait cards, with hover arrow buttons that scroll it. `makeCard`
 * gets (item, index) — the index counts only shown cards, so Top 10
 * ranks stay 1..10 even if an adult item is skipped. */
function ytShelf(items, makeCard) {
  const wrap = document.createElement("div");
  wrap.className = "yt-shelf-wrap";
  const row = document.createElement("div");
  row.className = "yt-shelf";
  let n = 0;
  const frag = document.createDocumentFragment();
  (items || []).forEach((it) => { if (!settings.adult && it.adult) return; frag.appendChild(makeCard(it, n++)); });
  row.appendChild(frag);
  const prev = document.createElement("button");
  prev.className = "yt-shelf-btn left";
  prev.innerHTML = ICO.chevronLeft;
  prev.setAttribute("aria-label", "Scroll shelf left");
  prev.onclick = () => row.scrollBy({ left: -520, behavior: "smooth" });
  const next = document.createElement("button");
  next.className = "yt-shelf-btn right";
  next.innerHTML = ICO.chevronRight;
  next.setAttribute("aria-label", "Scroll shelf right");
  next.onclick = () => row.scrollBy({ left: 520, behavior: "smooth" });
  wrap.appendChild(row);
  wrap.appendChild(prev);
  wrap.appendChild(next);
  return wrap;
}
function ytGrid(items) {
  const row = document.createElement("div");
  row.className = "yt-grid";
  const frag = document.createDocumentFragment();
  (items || []).forEach((it) => { if (!settings.adult && it.adult) return; frag.appendChild(ytCardEl(it)); });
  row.appendChild(frag);
  return row;
}

/* Generic bottom sheet (v0.3.0): Download All, Add-to-list chooser.
 * Returns the sheet element; callers fill it and call closeSheet(). */
function openSheet() {
  els.sheetBox.innerHTML = "";
  els.sheetOverlay.classList.remove("hidden");
  requestAnimationFrame(() => els.sheetOverlay.classList.add("open"));
  return els.sheetBox;
}
function closeSheet() {
  els.sheetOverlay.classList.remove("open");
  setTimeout(() => els.sheetOverlay.classList.add("hidden"), 180);
}
els.sheetOverlay.addEventListener("click", (e) => { if (e.target === els.sheetOverlay) closeSheet(); });
window.closeSheet = closeSheet;
window.openSheet = openSheet;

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
/* Fetch the home feed from the API and cache it. Throws on failure.
 * Split out of loadHome() so the offline retry loop can re-attempt
 * the fetch WITHOUT showView() — a background retry must never yank
 * the user back to Home from wherever they navigated to. */
async function fetchHomeData() {
  const data = await invoke("api_home");
  store.set("as_cache_home", { at: Date.now(), data });
  return data;
}

/* Offline auto-retry (v0.5.2, AniFam round 14 port): when the home
 * load fails, keep retrying on a backoff (5/10/15/20/30s, capped at
 * 30s — see offlineRetry.js) until the network comes back. Two modes:
 * - cold start (no saved home): the home view shows the offline box
 *   with a live "Retrying in Ns…" countdown + a Retry now button.
 * - warm cache: the saved home stays on screen with the Offline chip
 *   and the loop retries silently in the background; when it succeeds
 *   the chip disappears and the feed refreshes.
 * The loop never touches the view: it only re-renders the feed when
 * the user is actually looking at Home. It stops on success, on a
 * manual loadHome() (which starts its own attempt), or on reload. */
const homeRetry = { active: false, attempt: 0, busy: false, timer: 0, countdown: 0, silent: false };
function stopHomeRetry() {
  homeRetry.active = false;
  homeRetry.busy = false;
  clearTimeout(homeRetry.timer);
  clearInterval(homeRetry.countdown);
  homeRetry.timer = 0;
  homeRetry.countdown = 0;
}
function showHomeOffline() {
  const box = els.homeError;
  box.innerHTML = `<div class="offline-box"><div class="offline-title">You're offline</div>
    <div class="offline-sub">Check your connection. AniStation keeps trying on its own — no need to keep tapping refresh.</div>
    <div class="offline-count">Retrying in <span id="homeRetryCount">5s</span>…</div>
    <button class="btn pill white offline-retry-btn" id="homeRetryNow" type="button">Retry now</button></div>`;
  box.classList.remove("hidden");
  const btn = $("homeRetryNow");
  if (btn) btn.onclick = () => retryHomeNow();
}
function hideHomeOffline() {
  els.homeError.classList.add("hidden");
  els.homeError.innerHTML = "";
}
function startHomeRetry(silent) {
  stopHomeRetry();
  homeRetry.active = true;
  homeRetry.silent = !!silent;
  homeRetry.attempt = 0;
  scheduleHomeRetry();
}
function scheduleHomeRetry() {
  if (!homeRetry.active) return;
  const delay = window.OfflineRetry.retryDelayMs(homeRetry.attempt);
  const deadline = Date.now() + delay;
  if (!homeRetry.silent) {
    const countEl = $("homeRetryCount");
    if (countEl) countEl.textContent = window.OfflineRetry.formatCountdown(delay);
    clearInterval(homeRetry.countdown);
    homeRetry.countdown = setInterval(() => {
      const el = $("homeRetryCount");
      if (!el || !homeRetry.active) { clearInterval(homeRetry.countdown); return; }
      el.textContent = window.OfflineRetry.formatCountdown(deadline - Date.now());
    }, 1000);
  }
  clearTimeout(homeRetry.timer);
  homeRetry.timer = setTimeout(() => attemptHomeRetry(), delay);
}
async function attemptHomeRetry() {
  if (!homeRetry.active || homeRetry.busy) return;
  homeRetry.busy = true;
  try {
    homeData = await fetchHomeData();
    stopHomeRetry();
    els.offlineChip.classList.add("hidden");
    hideHomeOffline();
    hideLoading(els.homeLoading);
    if (currentView === "view-home") renderHomeFeed();
    else toast("Back online — home refreshed");
  } catch {
    homeRetry.busy = false;
    homeRetry.attempt += 1;
    scheduleHomeRetry();
  }
}
function retryHomeNow() {
  if (!homeRetry.active || homeRetry.busy) return;
  clearTimeout(homeRetry.timer);
  clearInterval(homeRetry.countdown);
  attemptHomeRetry();
}
/* The refresh button / Ctrl+R entry point (v0.5.2): while the retry
 * loop is running, refresh means "try right now", not a page reload. */
function onRefresh() {
  if (homeRetry.active) { retryHomeNow(); return; }
  location.reload();
}
async function loadHome(force) {
  if (window.Player) Player.stopIfPlaying();
  // Refresh the titlebar avatar on every home load — this is also the
  // first view shown after sign-in, so the photo appears immediately
  // instead of waiting for the user to open the You page.
  if (window.syncTbAvatar) syncTbAvatar();
  showView("view-home");
  els.appbarTitle.textContent = "";
  renderGenreChips();
  if (homeData && !force) { renderHomeFeed(); return; }
  // A manual home load replaces any retry loop in flight with its
  // own attempt (the loop restarts below if this one also fails).
  stopHomeRetry();
  showLoading(els.homeLoading, "Loading home…");
  hideHomeOffline();
  try {
    homeData = await fetchHomeData();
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
      startHomeRetry(true); // silent background retry (v0.5.2)
    } else {
      showHomeOffline();
      startHomeRetry(false); // visible countdown + Retry now (v0.5.2)
    }
  }
}
/* Continue Watching card — Shorts-style shelf card (v0.4.2), with the
 * red progress bar under the poster and "Episode N · Xm left" in the
 * meta line. Same bar as the v0.4.0 grid card, now on the tall poster.
 * v0.5.3: a kebab on the poster (same shared menu as My List /
 * episode rows) with "Remove from Continue Watching" — until now
 * the only way to remove an item was History → Clear history, which
 * wipes everything. Removing one item drops its history entry and
 * its resume position for that episode; the Watched mark stays. */
function continueCard(it) {
  const d = document.createElement("div");
  d.className = "cw-card";
  const prog = store.get(progKey(it.anilistId, it.episode), 0);
  const dur = it.duration ? it.duration * 60 : 0;
  const pct = dur > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : 0;
  const left = dur > 0 && prog > 0
    ? `Episode ${it.episode} · ${Math.max(0, Math.round((dur - prog) / 60))}m left`
    : `Episode ${it.episode}`;
  const cover = it.cover || "";
  d.innerHTML = `<div class="cw-thumb"><img src="${esc(imgUrl(cover))}" data-raw="${esc(cover)}" alt="" loading="lazy" decoding="async" draggable="false"><span class="yt-prog"><i style="width:${pct}%"></i></span><button class="hover-watch" type="button">${ICO.play} Continue</button><button class="cw-kebab kebab" aria-label="More options">${ICO.more}</button></div>
    <div class="yt-title">${esc(it.title)}</div>
    <div class="yt-meta">${esc(left)}${it.at ? ` · ${esc(relTime(it.at))}` : ""}</div>`;
  d.onclick = () => openDetails(it.anilistId);
  d.querySelector(".cw-kebab").onclick = (e) => { e.stopPropagation(); openContinueKebab(e, it); };
  return d;
}
function openContinueKebab(e, it) {
  const menu = els.kebabMenu;
  menu.innerHTML = "";
  const b = document.createElement("button");
  b.textContent = "Remove from Continue Watching";
  b.onclick = () => {
    menu.classList.add("hidden");
    store.set("as_history", historyList().filter((x) => x.anilistId !== it.anilistId));
    store.del(progKey(it.anilistId, it.episode));
    renderHomeFeed();
    toast("Removed from Continue Watching");
  };
  menu.appendChild(b);
  menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + "px";
  menu.style.top = e.clientY + "px";
  menu.classList.remove("hidden");
}
/* Home, v0.4.0 + v0.4.2 shelves — the WHOLE page is YouTube-like:
 * chips row on top, then Shorts-style horizontal shelves (tall 2:3
 * portrait cards) for Continue Watching, Trending, Popular and Top 10,
 * then the Recent grid (16:9 cards, unchanged). No hero carousel.
 * A genre chip replaces everything with a filtered grid. */
function homeHeroEl(item) {
  const d = document.createElement("div");
  d.className = "home-hero";
  const cover = coverOf(item);
  const score = item.averageScore ? `<span class="score">${ICO.starFill} ${item.averageScore / 10}</span>` : "";
  const meta = [score, item.format ? esc(item.format) : "", item.seasonYear ? esc(item.seasonYear) : "",
    item.totalEpisodes ? `${item.totalEpisodes} episodes` : ""].filter(Boolean).join("<span>·</span>");
  d.innerHTML = `<img class="hero-art" src="${esc(imgUrl(cover))}" data-raw="${esc(cover)}" alt="" decoding="async" draggable="false">
    <div class="hero-body"><div class="hero-kicker">#1 Trending</div>
    <div class="hero-title">${esc(titleOf(item))}</div>
    <div class="hero-meta">${meta}</div>
    <div class="hero-actions"><button class="btn pill white" type="button">${ICO.play} Watch</button>
    <button class="btn ghost" type="button">Details</button></div></div>`;
  d.onclick = () => openDetails(item.anilistId);
  return d;
}
let homeFeedSig = null;
async function renderHomeFeed() {
  const feed = els.homeFeed;
  if (!homeData) { feed.innerHTML = ""; homeFeedSig = null; return; }
  /* Perf: returning to Home used to rebuild every shelf + re-decode
   * every cover even when nothing changed. Skip the rebuild when
   * the data, genre filter, adult setting and Continue Watching
   * state (history + resume positions) are all unchanged. Any real
   * change — new fetch, genre chip, watched/progress update —
   * changes the signature and re-renders as before. */
  if (homeGenreFilter === "All" && feed.children.length && renderHomeFeed._data === homeData) {
    const sig = [settings.adult,
      historyList().map((it) => `${it.anilistId}:${it.episode}:${it.at}:${getProgress(it.anilistId, it.episode)}`).join(","),
    ].join("|");
    if (sig === homeFeedSig) return;
    homeFeedSig = sig;
  } else {
    homeFeedSig = null;
    renderHomeFeed._data = homeData;
    if (homeGenreFilter === "All") {
      homeFeedSig = [settings.adult,
        historyList().map((it) => `${it.anilistId}:${it.episode}:${it.at}:${getProgress(it.anilistId, it.episode)}`).join(","),
      ].join("|");
    }
  }
  feed.innerHTML = "";
  const recent = (homeData.recent || []).filter((i) => settings.adult || !i.adult);
  const trending = (homeData.trending || []).filter((i) => settings.adult || !i.adult);
  const popular = (homeData.popular || []).filter((i) => settings.adult || !i.adult);
  const top10 = (homeData.top10 || []).filter((i) => settings.adult || !i.adult);
  // Genre filter replaces the grids with one filtered grid.
  if (homeGenreFilter !== "All") {
    feed.appendChild(sectionHead(homeGenreFilter, null, null));
    const row = document.createElement("div");
    row.className = "yt-grid";
    row.innerHTML = `<div class="loading">Filtering…</div>`;
    feed.appendChild(row);
    try {
      const res = await invoke("api_search_adv", { query: "", page: 1, filters: { genres: [homeGenreFilter] } });
      row.innerHTML = "";
      (res.results || []).forEach((it) => { if (!settings.adult && it.adult) return; row.appendChild(ytCardEl(it)); });
      if (!res.results?.length) row.innerHTML = `<span class="muted">No results for ${esc(homeGenreFilter)}.</span>`;
    } catch {
      row.innerHTML = `<span class="muted">Could not filter by genre.</span>`;
    }
    return;
  }
  // 0. Hero (Seanime port): top trending title, banner art + Watch.
  const heroItem = trending[0] || popular[0] || recent[0];
  if (heroItem) {
    feed.appendChild(homeHeroEl(heroItem));
    window.setBackdropArt(coverOf(heroItem));
  }
  // 1. Continue Watching — landscape shelf (Seanime port)
  const h = historyList();
  if (h.length) {
    feed.appendChild(sectionHead("Continue Watching", () => renderHistory(), h.length));
    feed.appendChild(ytShelf(h.slice(0, 10), (it) => continueCard(it)));
  }
  // 2. Trending — Shorts shelf (v0.4.2)
  if (trending.length) {
    feed.appendChild(sectionHead("Trending", () => { els.fltSort.value = "TRENDING_DESC"; doSearch("", 1); }, trending.length));
    feed.appendChild(ytShelf(trending, (it) => shortCardEl(it)));
  }
  // 3. Popular — Shorts shelf (v0.4.2)
  if (popular.length) {
    feed.appendChild(sectionHead("Popular", () => { els.fltSort.value = "POPULARITY_DESC"; doSearch("", 1); }, popular.length));
    feed.appendChild(ytShelf(popular, (it) => shortCardEl(it)));
  }
  // 4. Top 10 — Shorts shelf with rank badges (v0.4.2)
  if (top10.length) {
    feed.appendChild(sectionHead("Top 10", null, top10.length));
    feed.appendChild(ytShelf(top10, (it, i) => shortCardEl(it, i + 1)));
  }
  // 5. Recent — a grid, not a shelf (unchanged)
  if (recent.length) {
    feed.appendChild(sectionHead("Recent", null, recent.length));
    feed.appendChild(ytGrid(recent));
  }
}

/* ---------------- search ---------------- */
// Animated icon search (AniFam round 7, ported): the search is an
// icon until opened — the bar expands from the magnifier to 320px
// (v0.4.8, down from 560px) with a 340ms ease-out-expo width
// transition and collapses back in 280ms the same way. Esc, the X,
// and clicking the magnifier again all close it; the query is kept,
// so reopening restores what was typed.
function openSearch() {
  if (els.searchForm.classList.contains("open")) {
    // Already open, but the input may have lost focus (e.g. after
    // clicking a suggestion, which blurs it) — Ctrl+K must still land
    // the cursor there, or the shortcut silently does nothing. AniFam
    // returns here without focusing; refocusing costs nothing and
    // keeps the shortcut reliable.
    els.searchInput.focus();
    els.searchInput.select();
    return;
  }
  els.searchForm.classList.add("open");
  els.searchInput.focus();
  els.searchInput.select();
}
function closeSearch() {
  if (!els.searchForm.classList.contains("open")) return;
  els.searchForm.classList.remove("open");
  els.suggestBox.classList.add("hidden");
  els.searchInput.blur();
}
els.searchToggle.addEventListener("click", () => {
  if (els.searchForm.classList.contains("open")) closeSearch();
  else openSearch();
});
els.searchClose.addEventListener("click", closeSearch);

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
      // The fetch is debounced: by the time it lands the bar may have
      // been closed. Never re-show the dropdown over a closed bar — it
      // would render as a narrow strip the width of the collapsed icon.
      if (!els.searchForm.classList.contains("open")) {
        els.suggestBox.classList.add("hidden");
        return;
      }
      els.suggestBox.innerHTML = "";
      (items || []).slice(0, 6).forEach((s) => {
        const d = document.createElement("div");
        d.className = "suggest-item";
        d.innerHTML = `<img src="${esc(imgUrl(s.thumbnailImage || ""))}" data-raw="${esc(s.thumbnailImage || "")}" alt="" decoding="async"><span>${esc((typeof s.title === "string" ? s.title : (s.title && (s.title.userPreferred || s.title.romaji || s.title.english))) || s.id)}</span>`;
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
    // Cancel the pending suggestion fetch, or it re-opens the dropdown
    // after the search view loads (v0.3.0 search fix).
    clearTimeout(suggestTimer);
    els.suggestBox.classList.add("hidden");
    doSearch(els.searchInput.value.trim(), 1);
  }
  // Esc lives on the document keydown handler above (two-stage: first
  // dismisses the suggestions, then closes the bar) — handling it
  // here too would hide the dropdown before that handler runs and
  // skip straight to closing the bar on the first press.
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
    els.searchError.textContent = "Search failed. Check your connection and try again.";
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
let scheduleSig = null;
function renderSchedule() {
  const days = scheduleData?.days || [];
  const sig = scheduleData ? `${schedDay}` : null;
  if (scheduleData && sig === scheduleSig && els.schedList.children.length
      && renderSchedule._data === scheduleData) return;
  scheduleSig = sig;
  renderSchedule._data = scheduleData;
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
  const frag = document.createDocumentFragment();
  entries.forEach((en) => {
    const airing = Math.abs(en.airingAt - now) < 3600 && en.airingAt <= now;
    const aired = en.airingAt < now && !airing;
    const item = document.createElement("div");
    item.className = "tl-item" + (airing ? " now" : "");
    item.innerHTML = `<div class="tl-time">${esc(fmtClock(en.airingAt))}</div>
      <div class="tl-card">
        <img src="${esc(imgUrl(en.cover || ""))}" data-raw="${esc(en.cover || "")}" alt="" loading="lazy" decoding="async">
        <div style="min-width:0"><div class="tl-title">${esc(en.title)}</div>
        <div class="tl-sub">Episode ${en.episode}</div>
        <div class="tl-pills">${en.format ? `<span class="pill-f">${esc(en.format === "TV_SHORT" ? "TV Short" : en.format)}</span>` : ""}${en.year ? `<span class="pill-y">${esc(en.year)}</span>` : ""}</div></div>
        <div class="tl-right"><div class="tl-big">${esc(fmtClock(en.airingAt).replace(" ", ""))}</div>
        <div class="tl-status ${airing ? "airing" : aired ? "aired" : "upcoming"}">${airing ? "AIRING" : aired ? "AIRED" : "UPCOMING"}</div></div>
      </div>`;
    item.querySelector(".tl-card").onclick = () => openDetails(en.anilistId);
    frag.appendChild(item);
  });
  els.schedList.appendChild(frag);
}

/* ---------------- update system (AniFam port) ---------------- */
/* In-app update system brought from AniFam (2026-12-26): Rust checks
 * the rate-limit-free releases/latest redirect first, retries
 * transient failures, falls back to the API, and reports a
 * classified error kind; here the last result is cached (auto-check
 * at most every 6 hours, failures back off exponentially), one
 * in-flight check is shared between startup and manual paths, and
 * each failure kind gets its own truthful message. The dialog
 * downloads with progress + Cancel + resuming Retry, then launches
 * the installer and closes the app. NOT silent auto-update. */
const UPD_CACHE_KEY = "anistation.update-check.v1";
const UPD_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const UPD_FAIL_BACKOFF_MS = 60 * 60 * 1000;
const UPD_FAIL_BACKOFF_MAX_MS = 12 * 60 * 60 * 1000;
let updateDismissedFor = null; // session-only "Later" for this version
let updAutoChecked = false;
let updInFlight = null;
let pendingUpdate = null;
let updDownloading = false;

function updReadCache() {
  try { const raw = localStorage.getItem(UPD_CACHE_KEY); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}
function updWriteCache(patch) {
  try { localStorage.setItem(UPD_CACHE_KEY, JSON.stringify({ ...(updReadCache() || {}), ...patch })); }
  catch { /* storage unavailable: checks run uncached */ }
}
function updRecordOutcome(res) {
  if (res && !res.error) {
    updWriteCache({ at: Date.now(), failCount: 0, nextAutoAt: 0, rateLimitedUntil: 0, result: res });
  } else {
    const prev = updReadCache() || {};
    const failCount = (prev.failCount || 0) + 1;
    const backoff = Math.min(UPD_FAIL_BACKOFF_MS * 2 ** (failCount - 1), UPD_FAIL_BACKOFF_MAX_MS);
    const patch = { failCount, nextAutoAt: Date.now() + backoff };
    if (res?.error_kind === "rate_limited" && res.retry_after_secs) {
      patch.rateLimitedUntil = Date.now() + res.retry_after_secs * 1000;
      patch.nextAutoAt = Math.max(patch.nextAutoAt, patch.rateLimitedUntil);
    }
    updWriteCache(patch);
  }
}
/* One shared check: startup and manual paths await the same request. */
function updRunCheck() {
  if (!updInFlight) {
    updInFlight = (async () => {
      try {
        const res = await invoke("check_update");
        if (!res) return null;
        window.appVersion = res.current;
        updRecordOutcome(res);
        return res;
      } catch (e) {
        console.warn("update check unavailable:", e);
        return null;
      } finally { updInFlight = null; }
    })();
  }
  return updInFlight;
}
function updMaybeShowDialog(res) {
  if (!res || res.error || !res.update_available) return false;
  if (updateDismissedFor === res.latest) return false;
  if (settings.skippedVersion === res.latest) return false;
  if (!els.updateSheet.classList.contains("hidden")) return false;
  showUpdateSheet(res);
  return true;
}
/* One background check per launch, 4s in, only when the cached
 * result is stale; a fresh cached "update available" shows the
 * dialog with no network, up-to-date/backoff skips entirely. */
function autoCheckForUpdates() {
  if (updAutoChecked) return;
  updAutoChecked = true;
  setTimeout(async () => {
    const cache = updReadCache();
    const now = Date.now();
    if (cache?.result && now - (cache.at || 0) < UPD_CACHE_TTL_MS) {
      if (window.appVersion && cache.result.current === window.appVersion) {
        updMaybeShowDialog(cache.result);
        return;
      }
      if (!window.appVersion) {
        // Version unknown yet: one check also fills About/Settings.
      } else return;
    }
    if (cache?.nextAutoAt && now < cache.nextAutoAt) return;
    updMaybeShowDialog(await updRunCheck());
  }, 4000);
}
function updErrorMessage(res) {
  switch (res?.error_kind) {
    case "offline":
      return res.error || "Could not reach GitHub — check your connection and try again.";
    case "rate_limited": {
      const secs = res.retry_after_secs;
      if (secs) {
        const mins = Math.max(1, Math.ceil(secs / 60));
        return `GitHub is rate-limiting update checks — please try again in about ${mins} minute${mins === 1 ? "" : "s"}.`;
      }
      return "GitHub is rate-limiting update checks — please try again later.";
    }
    case "server":
      return res.error || "GitHub is having problems right now — please try again later.";
    case "not_found":
      return "No AniStation release was found on GitHub.";
    default:
      return res?.error || "The update check failed — please try again later.";
  }
}
/* Manual check from Settings: always fresh, truthful per kind. */
async function checkForUpdates(manual) {
  if (!manual) { autoCheckForUpdates(); return null; }
  const cache = updReadCache();
  if (cache?.rateLimitedUntil && Date.now() < cache.rateLimitedUntil && !updInFlight) {
    const mins = Math.max(1, Math.ceil((cache.rateLimitedUntil - Date.now()) / 60000));
    toast(`GitHub is rate-limiting update checks — please try again in about ${mins} minute${mins === 1 ? "" : "s"}.`);
    return null;
  }
  if (!updInFlight) toast("Checking for updates…");
  const res = await updRunCheck();
  if (!res) { toast("Update check is not available in this build."); return null; }
  if (res.error) {
    console.warn("update check failed:", res.error_kind, res.error);
    toast(updErrorMessage(res), 5200);
    return res;
  }
  if (!res.update_available) {
    toast(`You're up to date — AniStation ${res.current}`);
    return res;
  }
  showUpdateSheet(res);
  return res;
}
window.checkForUpdates = checkForUpdates;
function showUpdateSheet(u) {
  pendingUpdate = u;
  els.updVersion.textContent = "v" + (u.latest || "");
  els.updNotes.innerHTML = "";
  const lines = (u.notes || "").split("\n").map((l) => l.trim()).filter(Boolean);
  lines.slice(0, 3).forEach((n) => {
    const li = document.createElement("li");
    li.textContent = n;
    els.updNotes.appendChild(li);
  });
  if (lines.length > 3) {
    els.updMore.textContent = `+ ${lines.length - 3} more`;
    els.updMore.classList.remove("hidden");
  } else els.updMore.classList.add("hidden");
  els.updBar.classList.add("hidden");
  els.updFill.style.width = "0%";
  els.updStatus.classList.add("hidden");
  els.updError.classList.add("hidden");
  els.updRelease.classList.add("hidden");
  els.updNow.textContent = (u.os === "windows" && u.download_url) ? "Update Now" : "View Release";
  els.updNow.disabled = false;
  els.updSkip.textContent = "Later";
  els.updSkip.disabled = false;
  els.updateSheet.classList.remove("hidden");
}
window.showUpdateSheet = showUpdateSheet;
function updCloseSheet() {
  // Closing mid-download cancels it instead of letting it finish in
  // the background and suddenly launch the installer.
  if (updDownloading) invoke("cancel_update_download").catch(() => {});
  els.updateSheet.classList.add("hidden");
}
els.updateSheet.addEventListener("click", (e) => {
  if (e.target === els.updateSheet) updCloseSheet();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.updateSheet.classList.contains("hidden")) updCloseSheet();
});
els.updRelease.onclick = () => {
  const u = pendingUpdate;
  invoke("open_url", { url: u?.release_url || "https://github.com/VertexShihab/AniStation/releases" })
    .catch(() => toast("Open github.com/VertexShihab/AniStation/releases"));
  if (u?.latest) updateDismissedFor = u.latest;
  els.updateSheet.classList.add("hidden");
};
els.updNow.onclick = async () => {
  const u = pendingUpdate;
  if (!u) return;
  if (!(u.os === "windows" && u.download_url)) { els.updRelease.onclick(); return; }
  if (updDownloading) return;
  updDownloading = true;
  els.updNow.disabled = true;
  els.updNow.textContent = "Update Now";
  els.updSkip.disabled = false;
  els.updSkip.textContent = "Cancel";
  els.updError.classList.add("hidden");
  els.updBar.classList.remove("hidden");
  els.updFill.style.width = "0%";
  els.updStatus.classList.remove("hidden");
  els.updStatus.textContent = "Downloading installer…";
  let unlisten = null;
  try {
    unlisten = await window.__TAURI__?.event?.listen?.("update:progress", (ev) => {
      const p = ev.payload || {};
      const total = p.total;
      const done = p.downloaded || 0;
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
      els.updFill.style.width = `${pct}%`;
      els.updStatus.textContent = total
        ? `Downloading installer… ${pct}%`
        : `Downloading installer… ${(done / 1048576).toFixed(1)} MB`;
      if (pct >= 100) els.updStatus.textContent = "Launching installer…";
    });
  } catch { /* progress events unavailable: status text still updates at end */ }
  try {
    await invoke("download_update", {
      url: u.download_url,
      filename: (u.download_url || "").split("/").pop() || "",
      expectedSize: u.download_size || null,
      expectedDigest: u.download_digest || null,
    });
    els.updStatus.textContent = "Launching installer…";
  } catch (e) {
    els.updBar.classList.add("hidden");
    const message = typeof e === "string" ? e : e?.message;
    if (message === "cancelled") {
      els.updError.classList.add("hidden");
      els.updStatus.classList.remove("hidden");
      els.updStatus.textContent = "Download cancelled.";
      els.updNow.textContent = "Update Now";
    } else {
      els.updStatus.classList.add("hidden");
      console.warn("update download failed:", e);
      els.updError.textContent = message || "The download failed. Please try again.";
      els.updError.classList.remove("hidden");
      els.updNow.textContent = "Retry";
      if (u.release_url) els.updRelease.classList.remove("hidden");
    }
    els.updNow.disabled = false;
    els.updSkip.disabled = false;
    els.updSkip.textContent = "Later";
  } finally {
    updDownloading = false;
    try { unlisten?.(); } catch { /* ignore */ }
  }
};
els.updSkip.onclick = () => {
  if (updDownloading) {
    invoke("cancel_update_download").catch(() => {});
    return;
  }
  els.updateSheet.classList.add("hidden");
  if (pendingUpdate?.latest) updateDismissedFor = pendingUpdate.latest;
};

/* ---------------- boot ---------------- */
async function ensureProxyBase() {
  if (!proxyBase) proxyBase = await invoke("proxy_base");
  return proxyBase;
}
(async function boot() {
  applyAppearance();
  applySidebarCollapsed();
  renderMyListBadge();
  syncTbAvatar();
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
  // Update check on launch (once per launch, background, quiet
  // when up to date or offline) — off when the user turned it off
  // in You → Settings. No silent auto-update: a newer version only
  // ever shows the dialog; installing always runs the installer.
  if (settings.autoUpdateCheck !== false) autoCheckForUpdates();
  // Idle-preload hls.js so the first Watch is still instant, without
  // paying its 528 KB parse during boot (see ensureHls above).
  setTimeout(() => {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2000));
    idle(() => { window.ensureHls(); });
  }, 6000);
})();
