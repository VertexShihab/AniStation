/* AniStation watch page — AniFam watch layout port (2026-12-26).
 * Layout/geometry from AniFam watch.js + styles-watch.css (measured
 * in ANIFAM-TITLEBAR-SEKBAR.md): player card top-left, title/meta/
 * pills below, episodes panel, All / Related / More like this rail.
 * The player itself is player.js (wrap moves into #watchSlot) with
 * AniStation's Seanime seekbar untouched. Data is the details
 * record already loaded (genres/format/availability/recommendations/
 * relations) — nothing invented: no episode titles/thumbs the API
 * does not carry (cover thumb, same as details rows). */
(function () {
  const $w = (id) => document.getElementById(id);
  let ctx = null;
  let recFilter = "all"; // all | related | more
  let epQuery = "";
  let epNewest = false;
  let rangeStart = 1;

  function details() {
    // Player ctx carries the record; Details state is the same anime
    // when opened from details/home. Prefer ctx (series-end nav and
    // downloads can play an anime details never loaded).
    return ctx?.details || window.Details?.state?.details || null;
  }
  function counts() {
    const d = details();
    const a = d?.availability || {};
    if (a.sub || a.dub) return { sub: a.sub || 0, dub: a.dub || 0 };
    return window.Details?.state?.counts || { sub: 0, dub: 0 };
  }

  function paintHead() {
    const d = details();
    if (!d || !ctx) return;
    $w("wpTitle").textContent = `${titleOf(d)} — Episode ${ctx.episode}`;
    const c = counts();
    const tracks = [c.sub ? "SUB" : null, c.dub ? "DUB" : null].filter(Boolean).join(" / ");
    const meta = [
      ...(d.genres || []).slice(0, 3),
      d.format || null,
      ctx.offline ? "Downloaded" : (tracks || (ctx.type === "dub" ? "DUB" : "SUB")),
    ].filter(Boolean);
    $w("wpMeta").textContent = meta.join(" · ");
    const saved = myList()[d.anilistId];
    const ml = $w("wpMyList");
    ml.innerHTML = `<span class="wp-pill-ico">${ICO.heart}</span>${saved ? esc(saved.listStatus || "In your list") : "My List"}`;
    ml.classList.toggle("on", !!saved);
    $w("wpDownload").innerHTML = `<span class="wp-pill-ico">${ICO.download}</span>Download`;
    $w("wpDownload").classList.toggle("hidden", !!ctx.offline);
    $w("wpDetails").innerHTML = `<span class="wp-pill-ico">${ICO.film}</span>Details`;
  }

  function visibleEps(total) {
    let out = [];
    if (epQuery) {
      for (let ep = 1; ep <= total; ep++) if (String(ep).includes(epQuery)) out.push(ep);
    } else {
      const ranges = episodeRanges(total);
      const range = ranges.find((r) => r.start === rangeStart) || ranges[ranges.length - 1];
      if (!range) return [];
      rangeStart = range.start;
      for (let ep = range.start; ep <= range.end; ep++) out.push(ep);
    }
    return sortEpisodes(out, epNewest);
  }

  function paintEpisodes() {
    const host = $w("wpEpisodes");
    const d = details();
    if (!d || !ctx) { host.innerHTML = ""; return; }
    const c = counts();
    const total = Math.max(c.sub, c.dub);
    const ranges = episodeRanges(total);
    const range = ranges.find((r) => r.start === rangeStart) || ranges[ranges.length - 1];
    const cover = esc(imgUrl(coverOf(d)));
    const coverRaw = esc(coverOf(d));
    const watched = new Set(store.get(`as_watched_${d.anilistId}`, []));
    const eps = total ? visibleEps(total) : [];
    const cards = eps.map((ep) => {
      const current = ep === ctx.episode;
      const chips = [
        ep <= c.sub ? `<span class="eb">SUB</span>` : "",
        ep <= c.dub ? `<span class="eb">DUB</span>` : "",
        current ? `<span class="eb now">NOW PLAYING</span>` : "",
        !current && watched.has(ep) ? `<span class="eb watched">Watched</span>` : "",
      ].join("");
      return `<div class="wp-ep${current ? " current" : ""}" role="button" tabindex="0" data-ep="${ep}" aria-label="Play episode ${ep}">
        <span class="wp-ep-thumb"><img src="${cover}" data-raw="${coverRaw}" alt="" loading="lazy" decoding="async"></span>
        <span class="wp-ep-body"><span class="wp-ep-title">Episode ${ep}</span>
        <span class="wp-ep-badges">${chips}</span></span>
        <button class="wp-ep-kebab" data-kebab="${ep}" aria-label="Download episode ${ep}" title="Download episode">${ICO.more}</button>
        <span class="wp-ep-play" aria-hidden="true">${ICO.play}</span>
      </div>`;
    }).join("");
    host.innerHTML = `<section class="wp-panel wp-ep-panel">
      <div class="wp-ep-head">
        <h2>Episodes</h2><span class="wp-ep-count">${total} episodes</span>
        <span class="wp-ep-tools">
          <span class="wp-ep-search">${ICO.search}<input id="wpEpSearch" type="text" placeholder="Search episode" aria-label="Search episode" autocomplete="off" value="${esc(epQuery)}"></span>
          <button class="wp-icon-btn${epNewest ? " on" : ""}" id="wpEpSort" aria-pressed="${epNewest}" title="Newest first" aria-label="Newest first">${ICO.sort}</button>
          <span class="wp-range-wrap">
            <button class="wp-range-btn" id="wpRangeBtn" aria-haspopup="menu" aria-expanded="false">${range ? range.label.replace("-", "–") : "—"} ${ICO.chevronDown}</button>
            <span class="wp-range-menu hidden" id="wpRangeMenu" role="menu"></span>
          </span>
        </span>
      </div>
      ${total ? `<div class="wp-eps">${cards || `<p class="muted">No episodes match.</p>`}</div>`
              : `<p class="muted">No episodes are listed yet.</p>`}
    </section>`;
    const search = $w("wpEpSearch");
    search.addEventListener("input", () => {
      epQuery = search.value.trim();
      const pos = search.selectionStart;
      paintEpisodes();
      const s2 = $w("wpEpSearch");
      s2.focus(); s2.setSelectionRange(pos, pos);
    });
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); epQuery = ""; paintEpisodes(); }
    });
    $w("wpEpSort").onclick = () => { epNewest = !epNewest; paintEpisodes(); };
    const menu = $w("wpRangeMenu");
    $w("wpRangeBtn").onclick = () => {
      if (!menu.classList.contains("hidden")) { menu.classList.add("hidden"); return; }
      menu.innerHTML = ranges.map((r) =>
        `<button role="menuitemradio" aria-checked="${r.start === rangeStart}" class="${r.start === rangeStart ? "active" : ""}" data-start="${r.start}">${r.label.replace("-", "–")}</button>`).join("");
      menu.classList.remove("hidden");
      menu.querySelectorAll("button").forEach((b) => b.onclick = () => {
        rangeStart = Number(b.dataset.start);
        paintEpisodes();
      });
    };
    host.querySelectorAll(".wp-ep").forEach((row) => {
      const play = () => {
        const ep = Number(row.dataset.ep);
        if (ep === ctx.episode) {
          $w("watchSlot").scrollIntoView({ block: "start", behavior: "smooth" });
          return;
        }
        const type = ep <= c[ctx.type] ? ctx.type : (ctx.type === "sub" ? "dub" : "sub");
        if (window.Details?.state?.details?.anilistId === d.anilistId) {
          Details.playEpisodeAs(ep, type);
        } else {
          Player.open({ details: d, episode: ep, type });
        }
      };
      row.addEventListener("click", (e) => {
        const kebab = e.target.closest("[data-kebab]");
        if (kebab) {
          e.stopPropagation();
          Player.downloadEpisode(Number(kebab.dataset.kebab), ctx.type);
          return;
        }
        play();
      });
      row.addEventListener("keydown", (e) => {
        if (e.target.closest("[data-kebab]")) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); play(); }
      });
    });
  }

  function recItems() {
    const d = details();
    const related = (d?.relations || []).map((r) => r.anime || r);
    const more = (d?.recommendations || []).map((r) => r.anime || r);
    const pool = recFilter === "related" ? related : recFilter === "more" ? more : [...related, ...more];
    const seen = new Set();
    return pool.filter((it) => {
      const id = it?.anilistId ?? it?.id;
      if (id == null || seen.has(String(id))) return false;
      seen.add(String(id));
      return String(id) !== String(d?.anilistId);
    }).slice(0, 18);
  }

  function paintRecs() {
    const host = $w("wpRecs");
    const d = details();
    const chips = [["all", "All"], ["related", "Related"], ["more", "More like this"]]
      .map(([v, label]) => `<button class="wp-chip${recFilter === v ? " on" : ""}" role="tab" aria-selected="${recFilter === v}" data-filter="${v}">${label}</button>`).join("");
    const items = d ? recItems() : [];
    const rows = items.map((it) => {
      const id = it.anilistId ?? it.id;
      const meta = [it.format, it.status,
        it.averageScore ? `★ ${it.averageScore / 10}` : null].filter(Boolean).join(" · ");
      const genres = (it.genres || []).slice(0, 2).join(" · ");
      return `<button class="wp-rec" type="button" data-id="${esc(String(id))}" title="${esc(titleOf(it))}">
        <span class="wp-rec-thumb"><img src="${esc(imgUrl(coverOf(it)))}" data-raw="${esc(coverOf(it))}" alt="" loading="lazy" decoding="async"></span>
        <span class="wp-rec-body"><span class="wp-rec-title">${esc(titleOf(it))}</span>
        ${meta ? `<span class="wp-rec-meta">${esc(meta)}</span>` : ""}
        ${genres ? `<span class="wp-rec-meta">${esc(genres)}</span>` : ""}</span>
      </button>`;
    }).join("");
    host.innerHTML = `<section class="wp-panel wp-rec-panel">
      <div class="wp-chips" role="tablist" aria-label="Recommended filter">${chips}</div>
      ${rows || `<p class="muted">${recFilter === "related" ? "No related titles for this anime." : "Nothing similar was found for this title."}</p>`}
    </section>`;
    host.querySelectorAll("[data-filter]").forEach((b) => b.onclick = () => {
      recFilter = b.dataset.filter;
      paintRecs();
    });
    host.querySelectorAll(".wp-rec").forEach((b) => b.onclick = () => {
      if (window.openDetails) openDetails(b.dataset.id);
    });
  }

  function paint() { paintHead(); paintEpisodes(); paintRecs(); }

  $w("wpMyList").onclick = () => {
    if (window.Details?.state?.details?.anilistId === details()?.anilistId) Details.openListChooser();
    else toast("Open Details to save this anime to your list.");
    setTimeout(paintHead, 400);
  };
  $w("wpDownload").onclick = () => { if (window.Player) Player.downloadCurrent(); };
  $w("wpDetails").onclick = () => { if (window.Player) Player.closePopup(); };
  $w("wpMiniBack").onclick = () => { if (window.Player) Player.exitMini?.(); };

  window.WatchPage = {
    show(c) {
      const changed = !ctx || ctx.details.anilistId !== c.details.anilistId;
      ctx = c;
      if (changed) { recFilter = "all"; epQuery = ""; rangeStart = 1; }
      /* Range opens on the chunk holding the playing episode. */
      const ranges = episodeRanges(Math.max(counts().sub, counts().dub));
      const r = ranges.find((x) => c.episode >= x.start && c.episode <= x.end);
      if (r && !epQuery) rangeStart = r.start;
      showView("view-watch");
      paint();
    },
    hide() { ctx = null; this.setMini(false); },
    setMini(on) {
      $w("wpMiniPh").classList.toggle("hidden", !on);
      if (on) {
        const d = details();
        const art = d?.bannerImage || (d ? coverOf(d) : "");
        $w("wpMiniPoster").style.backgroundImage = art ? `url("${imgUrl(art)}")` : "";
      }
    },
    refresh(c) { if (c) ctx = c; paint(); },
  };
})();
