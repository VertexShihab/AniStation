/* AniStation v0.4.0 — You (Profile) page + all sub-pages.
 * Local profile only: no sign-in, no cloud sync, no fake connected
 * state. AniList/MAL "Connect" opens the username-import flow and says
 * sync is local-only. Backup/Export write real files via Rust
 * (save_text_file); restore reads a real file the user picks. */
(function () {
  /* ---------- sub-page shell ---------- */
  window.openSubPage = function (title, renderFn) {
    if (window.Player) Player.stopIfPlaying();
    showView("view-sub");
    els.appbarTitle.textContent = "";
    els.subTitle.textContent = title;
    els.subBody.innerHTML = "";
    renderFn(els.subBody);
  };
  els.subBack.onclick = () => renderYou();

  function row(ico, label, value, onClick, opts) {
    const b = document.createElement("button");
    b.className = "you-row" + (opts?.danger ? " danger" : "");
    b.innerHTML = `<span class="ico">${ico}</span><span class="lbl">${esc(label)}</span>${value ? `<span class="val">${esc(value)}</span>` : ""}<span class="chev">${ICO.chevronRight}</span>`;
    if (opts?.disabled) b.disabled = true;
    if (onClick) b.onclick = onClick;
    return b;
  }
  function toggleRow(ico, label, sub, get, set) {
    const div = document.createElement("div");
    div.className = "you-row";
    div.style.cursor = "default";
    div.innerHTML = `<span class="ico">${ico}</span><span class="lbl">${esc(label)}${sub ? `<div class="val" style="font-size:12px;margin-top:2px">${esc(sub)}</div>` : ""}</span>`;
    const lab = document.createElement("label");
    lab.className = "switch";
    lab.innerHTML = `<input type="checkbox" ${get() ? "checked" : ""}><span class="sl"></span>`;
    lab.querySelector("input").onchange = (e) => { set(e.target.checked); saveSettings(); };
    div.appendChild(lab);
    return div;
  }
  function section(title) {
    const d = document.createElement("div");
    d.className = "you-sec-title";
    d.textContent = title;
    return d;
  }
  function card() {
    const d = document.createElement("div");
    d.className = "you-card";
    return d;
  }

  /* ---------- You page ---------- */
  window.renderYou = function () {
    if (window.Player) Player.stopIfPlaying();
    showView("view-you");
    els.appbarTitle.textContent = "";
    const body = $("youBody");
    body.innerHTML = "";
    const p = settings.profile;
    const acct = settings.account;
    const acctLabel = !acct ? "Not signed in" : acct.type === "google" ? "Signed in with Google"
      : acct.type === "local" ? "Local account" : "Guest";
    const head = document.createElement("div");
    head.className = "you-head";
    head.innerHTML = `<span class="you-avatar avatar-slot">${window.avatarHtml ? avatarHtml(p.avatar || "") : ""}</span>
      <div><div class="you-name">${esc(p.name || "Guest")}</div>
      <div class="you-handle">${esc(p.handle || "")} · ${esc(acctLabel)}</div>
      ${p.bio ? `<div class="you-bio">${esc(p.bio)}</div>` : ""}
      <div class="you-actions">
        <button class="btn pill white small" id="editProfileBtn">Edit Profile</button>
        ${acct && acct.type !== "guest"
          ? `<button class="btn pill small" id="logoutBtn">Log out</button>`
          : `<button class="btn pill white small" id="signinBtn">Sign in</button>`}
      </div></div>`;
    body.appendChild(head);
    head.querySelector("#editProfileBtn").onclick = () => openEditProfile();
    head.querySelector("#signinBtn")?.addEventListener("click", () => window.Auth?.showAuth(true));
    head.querySelector("#logoutBtn")?.addEventListener("click", async () => {
      if (await confirmDialog("Log out?", "This clears your local account (name, handle, avatar, bio). Your list, history and settings stay on this device.", "Log out")) {
        // Revoke the Google token if one exists (best effort, browser).
        const token = settings.account?.google?.accessToken;
        if (token) {
          invoke("open_url", { url: "https://accounts.google.com/o/oauth2/revoke?token=" + encodeURIComponent(token) }).catch(() => {});
        }
        settings.account = null;
        settings.profile = { name: "Guest", handle: "", avatar: "", bio: "" };
        saveSettings();
        renderYou();
        window.Auth?.showAuth(true);
        toast("Logged out");
      }
    });

    body.appendChild(section("Watch stats"));
    body.appendChild(watchStatsCard());

    body.appendChild(section("App"));
    const appCard = card();
    appCard.appendChild(row(ICO.importExport, "Import / Export list", "", () => openImportExport()));
    appCard.appendChild(row(ICO.save, "Backup & Restore", settings.lastBackup ? "Last backup: " + new Date(settings.lastBackup).toLocaleDateString() : "Never", () => openBackup()));
    appCard.appendChild(row(ICO.link, "Connected apps", "", () => openConnectedApps()));
    appCard.appendChild(row(ICO.info, "About", "v0.5.7", () => openAbout()));
    appCard.appendChild(row(ICO.flask, "Experimental settings", "", () => openExperimental()));
    // Appearance as a row with an inline dropdown
    const appRow = document.createElement("div");
    appRow.className = "you-row";
    appRow.style.cursor = "default";
    appRow.innerHTML = `<span class="ico">${ICO.appearance}</span><span class="lbl">Appearance</span>`;
    const sel = document.createElement("select");
    sel.innerHTML = `<option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option>`;
    sel.value = settings.appearance;
    sel.onchange = () => { settings.appearance = sel.value; saveSettings(); applyAppearance(); };
    appRow.appendChild(sel);
    appCard.appendChild(appRow);
    // Accent preset picker (Seanime port): Seanime theme-bank pairs,
    // JJK red default. Applies live via html[data-accent].
    const accRow = document.createElement("div");
    accRow.className = "accent-row";
    accRow.innerHTML = `<span class="lbl">Accent colour</span>`;
    const dots = document.createElement("span");
    dots.className = "accent-dots";
    [["jjk", "#8c1d1d", "JJK red"], ["rainforest", "#1d975a", "Rainforest"],
     ["desert", "#c08b57", "Desert flower"], ["sun", "#c17e21", "Sun"],
     ["pink", "#c94f7c", "Pink"], ["midnight", "#2f5fb3", "Midnight"]].forEach(([key, color, name]) => {
      const b = document.createElement("button");
      b.className = "accent-dot" + ((settings.accent || "jjk") === key ? " active" : "");
      b.style.background = color;
      b.title = name;
      b.setAttribute("aria-label", `Accent ${name}`);
      b.onclick = () => {
        settings.accent = key; saveSettings(); applyAppearance();
        dots.querySelectorAll(".accent-dot").forEach((x) => x.classList.toggle("active", x === b));
      };
      dots.appendChild(b);
    });
    accRow.appendChild(dots);
    appCard.appendChild(accRow);
    appCard.appendChild(row(ICO.upload, "Check for Updates", window.appVersion ? "v" + window.appVersion : "", () => {
      // Manual check: always reports a result — the update dialog
      // when a newer version exists, "latest version" when not.
      window.checkForUpdates(true);
    }));
    appCard.appendChild(toggleRow(ICO.bell, "Check for updates on launch", "Quietly check GitHub releases when the app starts — nothing shows when you're up to date", () => settings.autoUpdateCheck !== false, (v) => { settings.autoUpdateCheck = v; }));
    body.appendChild(appCard);

    body.appendChild(section("Preferences"));
    const prefCard = card();
    prefCard.appendChild(row(ICO.play, "Player settings", "", () => openPlayerSettings()));
    prefCard.appendChild(row(ICO.bell, "Notification settings", "", () => openNotificationSettings()));
    prefCard.appendChild(row("CC", "Subtitle settings", "", () => openSubtitleSettings()));
    prefCard.appendChild(row(ICO.download, "Download settings", "", () => openDownloadSettings()));
    prefCard.appendChild(row(ICO.shield, "Content settings", settings.adult ? "Adult allowed" : "Family safe", () => openContentSettings()));
    prefCard.appendChild(toggleRow(ICO.activity, "Haptics", "Phone-only — no effect on desktop", () => settings.haptics, (v) => { settings.haptics = v; }));
    prefCard.appendChild(toggleRow(ICO.adult, "Adult (Ecchi)", "Include ecchi-genre results in search and browse", () => settings.adult, (v) => { settings.adult = v; }));
    prefCard.appendChild(row(ICO.trash, "Clear data", "", async () => {
      if (await confirmDialog("Clear all data?", "This wipes My List, watch history, resume progress, cached data and settings. Downloads stay on disk. The app itself is kept.", "Clear data")) {
        Object.keys(localStorage).filter((k) => k.startsWith("as_")).forEach((k) => store.del(k));
        try { await invoke("clear_cache"); } catch { /* ignore */ }
        settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
        saveSettings();
        applyAppearance();
        Subs.applySubtitleStyle(settings.subStyle);
        renderYou();
        toast("All local data cleared");
      }
    }, { danger: true }));
    body.appendChild(prefCard);

    if (window.syncTbAvatar) syncTbAvatar();
    if (settings.experimental.debug) {
      const dbg = document.createElement("div");
      dbg.className = "sub-card";
      dbg.innerHTML = `<h3>Debug info</h3><p>Proxy: ${esc(proxyBase || "not started yet")}<br>
        My List: ${Object.keys(myList()).length} items · History: ${historyList().length} entries<br>
        Appearance: ${esc(settings.appearance)} · Server: ${esc(settings.defaultServer)} · Adult: ${settings.adult ? "on" : "off"}</p>`;
      body.appendChild(dbg);
    }
  };

  /* ---------- Watch stats (v0.5.3) ----------
   * Totals from local data only — see watchStats.js for the sources
   * (as_watched_* / as_prog_* / as_history) and the honest-counting
   * rules. Quiet rows in the same you-card style as the rest of the
   * page; the empty case gets one muted line instead of zeros. */
  function watchStatsCard() {
    const stats = window.readWatchStats
      ? readWatchStats(store, Object.keys(localStorage), historyList())
      : { episodes: 0, seconds: 0 };
    const c = card();
    if (stats.episodes === 0 && stats.seconds === 0) {
      const note = document.createElement("div");
      note.className = "you-stats-note";
      note.textContent = "No episodes watched yet — episodes you watch will show up here.";
      c.appendChild(note);
      return c;
    }
    const mkRow = (ico, label, value) => {
      const r = document.createElement("div");
      r.className = "you-row";
      r.style.cursor = "default";
      r.innerHTML = `<span class="ico">${ico}</span><span class="lbl">${esc(label)}</span><span class="val">${esc(value)}</span>`;
      return r;
    };
    c.appendChild(mkRow(ICO.check, "Episodes watched", String(stats.episodes)));
    c.appendChild(mkRow(ICO.clock, "Time watched", formatWatchHours(stats.seconds)));
    const note = document.createElement("div");
    note.className = "you-stats-note";
    note.textContent = "Counted from saved progress on this device.";
    c.appendChild(note);
    return c;
  }

  /* ---------- Edit Profile ---------- */
  function openEditProfile() {
    openSubPage("Edit Profile", (body) => {
      const p = settings.profile;
      body.innerHTML = `<div class="sub-card">
        <div class="you-head"><span class="you-avatar avatar-slot" id="epAvatar">${window.avatarHtml ? avatarHtml(p.avatar || "") : ""}</span>
        <button class="btn small" id="epAvatarBtn">Change photo</button></div>
        <label class="field"><span>Name</span><input id="epName" value="${esc(p.name)}"></label>
        <label class="field"><span>Handle</span><input id="epHandle" value="${esc(p.handle)}"></label>
        <label class="field"><span>Bio</span><textarea id="epBio" rows="3">${esc(p.bio || "")}</textarea></label>
        <p>Your profile is stored only on this device. There is no account in v0.4.8.</p>
        <button class="btn pill white" id="epSave">Save profile</button></div>`;
      body.querySelector("#epAvatarBtn").onclick = () => els.avatarInput.click();
      els.avatarInput.onchange = () => {
        const f = els.avatarInput.files?.[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          const img = new Image();
          img.onload = () => {
            // downscale to 256px so localStorage stays small
            const c = document.createElement("canvas");
            const s = Math.min(1, 256 / Math.max(img.width, img.height));
            c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            const dataUrl = c.toDataURL("image/jpeg", 0.85);
            body.querySelector("#epAvatar").innerHTML = window.avatarHtml ? avatarHtml(dataUrl) : "";
            body.querySelector("#epAvatar").dataset.newAvatar = dataUrl;
          };
          img.src = r.result;
        };
        r.readAsDataURL(f);
      };
      body.querySelector("#epSave").onclick = () => {
        settings.profile.name = body.querySelector("#epName").value.trim();
        settings.profile.handle = body.querySelector("#epHandle").value.trim();
        settings.profile.bio = body.querySelector("#epBio").value.trim();
        const na = body.querySelector("#epAvatar").dataset.newAvatar;
        if (na) settings.profile.avatar = na;
        saveSettings();
        renderYou();
        toast("Profile saved");
      };
    });
  }

  /* ---------- Import / Export ---------- */
  function openImportExport() {
    openSubPage("Import / Export list", (body) => {
      let mode = "import";
      let cleanImport = false;
      const statuses = { Watching: true, "Plan to watch": true, Completed: true, "On hold": true, Dropped: true, Rewatching: true };
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card">
          <div class="seg-toggle"><button id="segImport" class="active">Import</button><button id="segExport">Export</button></div>
          <div id="ieImport">
            <ul><li>Unmapped anime fields will be skipped automatically.</li>
            <li>This process safely syncs in the background but may take a moment.</li></ul>
            <label class="field"><span>AniList username</span><input id="ieUser" placeholder="e.g. VertexShihab"></label>
            <div class="set-row"><div><div class="s-lbl">Clean import</div><div class="s-sub">Delete your existing anime list before import, otherwise items will merge with your existing list.</div></div>
            <label class="switch"><input type="checkbox" id="ieClean"><span class="sl"></span></label></div>
            <div class="field"><span>Status filter</span><div class="chip-row wrap" id="ieStatuses"></div></div>
            <button class="btn pill white" id="ieImportBtn">Import List</button>
            <p id="ieMsg" class="muted small"></p>
          </div>
          <div id="ieExport" class="hidden">
            <p>Export writes your My List and watch history to a JSON file in Downloads/AniStation.</p>
            <button class="btn pill white" id="ieExportBtn">Export List</button>
            <p id="ieExpMsg" class="muted small"></p>
          </div>
        </div>`;
      body.appendChild(wrap);
      const stRow = wrap.querySelector("#ieStatuses");
      Object.keys(statuses).forEach((s) => {
        const b = document.createElement("button");
        b.className = "chip active"; b.textContent = s;
        b.onclick = () => { statuses[s] = !statuses[s]; b.classList.toggle("active", statuses[s]); };
        stRow.appendChild(b);
      });
      wrap.querySelector("#segImport").onclick = () => {
        mode = "import";
        wrap.querySelector("#segImport").classList.add("active");
        wrap.querySelector("#segExport").classList.remove("active");
        wrap.querySelector("#ieImport").classList.remove("hidden");
        wrap.querySelector("#ieExport").classList.add("hidden");
      };
      wrap.querySelector("#segExport").onclick = () => {
        mode = "export";
        wrap.querySelector("#segExport").classList.add("active");
        wrap.querySelector("#segImport").classList.remove("active");
        wrap.querySelector("#ieExport").classList.remove("hidden");
        wrap.querySelector("#ieImport").classList.add("hidden");
      };
      wrap.querySelector("#ieClean").onchange = (e) => { cleanImport = e.target.checked; };
      wrap.querySelector("#ieExportBtn").onclick = async () => {
        const data = { app: "AniStation", version: "0.5.5", exportedAt: new Date().toISOString(),
          myList: Object.values(myList()), history: historyList() };
        try {
          const res = await invoke("save_text_file", { filename: `anistation-export-${new Date().toISOString().slice(0, 10)}.json`, content: JSON.stringify(data, null, 2), subdir: "" });
          wrap.querySelector("#ieExpMsg").textContent = "Saved to " + (res.path || res);
        } catch (e) {
          wrap.querySelector("#ieExpMsg").textContent = "Export failed. Try again.";
        }
      };
      wrap.querySelector("#ieImportBtn").onclick = async () => {
        const user = wrap.querySelector("#ieUser").value.trim();
        const msg = wrap.querySelector("#ieMsg");
        if (!user) { msg.textContent = "Enter your AniList username first."; return; }
        msg.textContent = "Fetching your AniList list…";
        try {
          const res = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ query: `query ($userName: String) { MediaListCollection(userName: $userName, type: ANIME) { lists { name entries { media { id idMal title { userPreferred romaji english } coverImage { large } format status averageScore } status progress } } } }`, variables: { userName: user } }),
          });
          if (!res.ok) throw new Error("AniList unreachable");
          const json = await res.json();
          const lists = json?.data?.MediaListCollection?.lists || [];
          const map = { CURRENT: "Watching", PLANNING: "Plan to watch", COMPLETED: "Completed", PAUSED: "On hold", DROPPED: "Dropped", REPEATING: "Rewatching" };
          const list = cleanImport ? {} : myList();
          let added = 0, skipped = 0;
          lists.forEach((l) => (l.entries || []).forEach((en) => {
            const st = map[en.status] || "Plan to watch";
            if (!statuses[st]) { skipped++; return; }
            const m = en.media;
            if (!m?.id) { skipped++; return; }
            list[m.id] = { anilistId: m.id, malId: m.idMal || 0, title: m.title?.userPreferred || m.title?.romaji || m.title?.english || "Unknown",
              coverImage: m.coverImage || {}, averageScore: m.averageScore, format: m.format, status: m.status, listStatus: st };
            added++;
          }));
          store.set("as_mylist", list);
          msg.textContent = `Imported ${added} entries${skipped ? ` (${skipped} skipped)` : ""}.`;
          toast("Import finished");
        } catch (e) {
          msg.textContent = "Import failed. AniList may be unreachable on this network — try on your PC.";
        }
      };
    });
  }

  /* ---------- Backup & Restore ---------- */
  function openBackup() {
    openSubPage("Backup & Restore", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card"><h3>Back up your data</h3>
          <p>Last backup: <span id="bkLast">${settings.lastBackup ? new Date(settings.lastBackup).toLocaleString() : "Never"}</span></p>
          <p>Back up your account data to the cloud, with an optional local file. Cloud backup needs an AniStation account — not available in v0.2 — so the local file is the real path.</p>
          <button class="btn pill white" id="bkNow">Back up now</button>
          <p id="bkMsg" class="muted small"></p></div>
        <div class="sub-card"><h3>Auto-backup settings</h3>
          <label class="field"><span>Frequency</span><select id="bkFreq"><option>Never</option><option>Daily</option><option>Weekly</option></select></label>
          <p class="muted small">Scheduled around 9:00 AM, spread over 45 minutes. Runs when a connection is available.</p>
          <div class="set-row"><div><div class="s-lbl">Save local backup file</div></div>
            <label class="switch"><input type="checkbox" id="bkLocal" ${settings.backup.saveLocal ? "checked" : ""}><span class="sl"></span></label></div>
          <div class="set-row"><div><div class="s-lbl">Include Anime List</div></div>
            <label class="switch"><input type="checkbox" id="bkList" ${settings.backup.includeList ? "checked" : ""}><span class="sl"></span></label></div>
          <p class="muted small">Backup location: Downloads/AniStation/Backups (retains latest 7).</p></div>
        <div class="sub-card"><h3>Restore from backup</h3>
          <button class="btn pill white" id="bkCloud" disabled>Restore from cloud</button>
          <p class="muted small">Sign in to restore your cloud backup.</p>
          <p class="muted small">Cloud backup needs an AniStation server account — not available in v0.2, so the local file below is the real path.</p>
          <button class="btn pill" id="bkLocalBtn">Restore from local file</button>
          <p id="bkRestoreMsg" class="muted small"></p></div>`;
      body.appendChild(wrap);
      wrap.querySelector("#bkFreq").value = settings.backup.freq;
      wrap.querySelector("#bkFreq").onchange = (e) => { settings.backup.freq = e.target.value; saveSettings(); };
      wrap.querySelector("#bkLocal").onchange = (e) => { settings.backup.saveLocal = e.target.checked; saveSettings(); };
      wrap.querySelector("#bkList").onchange = (e) => { settings.backup.includeList = e.target.checked; saveSettings(); };
      wrap.querySelector("#bkNow").onclick = async () => {
        const data = { app: "AniStation", version: "0.5.5", backedUpAt: new Date().toISOString(),
          myList: settings.backup.includeList ? Object.values(myList()) : [],
          history: historyList(), settings };
        const name = `AniStation-backup-${new Date().toISOString().slice(0, 10)}.anistationbackup`;
        try {
          const res = await invoke("save_text_file", { filename: name, content: JSON.stringify(data, null, 2), subdir: "Backups" });
          settings.lastBackup = Date.now();
          saveSettings();
          wrap.querySelector("#bkLast").textContent = new Date(settings.lastBackup).toLocaleString();
          wrap.querySelector("#bkMsg").textContent = "Saved to " + (res.path || res);
          toast("Backup saved");
        } catch (e) {
          wrap.querySelector("#bkMsg").textContent = "Backup failed. Try again.";
        }
      };
      wrap.querySelector("#bkLocalBtn").onclick = () => {
        els.fileInput.accept = ".anistationbackup,.json";
        els.fileInput.onchange = () => {
          const f = els.fileInput.files?.[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => {
            try {
              const data = JSON.parse(r.result);
              if (data.myList) {
                const list = {};
                data.myList.forEach((it) => { if (it.anilistId) list[it.anilistId] = it; });
                store.set("as_mylist", list);
              }
              if (data.history) store.set("as_history", data.history);
              if (data.settings) {
                settings = { ...DEFAULT_SETTINGS, ...data.settings,
                  subStyle: Subs.migrateSubStyle({ ...DEFAULT_SETTINGS.subStyle, ...(data.settings.subStyle || {}) }).style };
                saveSettings(); applyAppearance(); Subs.applySubtitleStyle(settings.subStyle);
              }
              wrap.querySelector("#bkRestoreMsg").textContent = "Restore complete.";
              toast("Backup restored");
            } catch (e) {
              wrap.querySelector("#bkRestoreMsg").textContent = "Could not read that backup file.";
            }
          };
          r.readAsText(f);
        };
        els.fileInput.click();
      };
    });
  }

  /* ---------- Connected apps ---------- */
  function openConnectedApps() {
    openSubPage("Connected apps", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card">
          <div class="info-card" style="cursor:default"><div class="ic">${ICO.anilist}</div><div style="flex:1"><div class="t">AniList</div><div class="s">Sync your watch status and completed episodes with AniList.</div></div>
          <button class="btn pill white small" id="connAL">Connect</button></div>
          <div class="info-card" style="cursor:default"><div class="ic">${ICO.myanimelist}</div><div style="flex:1"><div class="t">MyAnimeList</div><div class="s">Sync your watch status and completed episodes with MyAnimeList.</div></div>
          <button class="btn pill white small" id="connMAL">Connect</button></div>
          <button class="btn pill white block" id="connRefresh">Refresh connections</button>
          <p class="muted small">Your connections are encrypted and saved to your AniStation account. List changes, including removals, sync automatically. Existing tracker scores and notes are preserved when updating entries.</p>
          <p class="muted small">Sign-in is required to use this API.</p>
          <p class="muted small"><b>Honest note (v0.4.8):</b> AniList/MAL OAuth needs client credentials the app does not expose, so there is no real connect yet. Connecting opens the username-import flow instead, and sync stays local-only for now. Nothing here is faked as connected.</p>
          <p id="connMsg" class="muted small"></p>
        </div>`;
      body.appendChild(wrap);
      wrap.querySelector("#connAL").onclick = () => openImportExport();
      wrap.querySelector("#connMAL").onclick = () => {
        wrap.querySelector("#connMsg").textContent = "MyAnimeList import is not available in v0.4.8 — AniList username import works from Import / Export list.";
      };
      wrap.querySelector("#connRefresh").onclick = () => {
        wrap.querySelector("#connMsg").textContent = "No connections yet — sync is local-only in v0.4.8.";
      };
    });
  }

  /* ---------- About / Donate / Bug report ---------- */
  function openAbout() {
    openSubPage("About", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card">
          <div class="about-logo"><img class="logo-img-lg" src="assets/icon.png" alt=""><span class="name">AniStation</span></div>
          <p>Built to feel like home with a YouTube-like player, familiar UI, smooth watching, and clean local and optional cloud tracking.</p>
          <p class="muted small">Developer: Couldn't load dev profile.</p>
          <div class="info-card" id="aboutSite"><div class="ic">${ICO.globe}</div><div><div class="t">anistation.top</div><div class="s">The only official website to download AniStation.</div></div></div>
          <div class="info-card" id="aboutDiscord"><div class="ic">${ICO.chat}</div><div><div class="t">AniStation Discord</div><div class="s">Join our Discord server for app updates.</div></div></div>
        </div>
        <div class="sub-card"><h3>Made for anime nights</h3>
          <div class="info-card" style="cursor:default"><div class="ic">${ICO.play}</div><div><div class="t">Familiar anime player</div><div class="s">YouTube-like controls with smooth gestures, mini-player and more.</div></div></div>
          <div class="info-card" style="cursor:default"><div class="ic">${ICO.check}</div><div><div class="t">Watch tracking</div><div class="s">Continue watching, lists, and progress stay on your device, and can sync if you sign in.</div></div></div>
          <div class="info-card" style="cursor:default"><div class="ic">${ICO.link}</div><div><div class="t">Connected apps</div><div class="s">Connect AniList or MyAnimeList for automatic sync, or import and export lists locally.</div></div></div>
        </div>
        <div class="sub-card"><h3>App info</h3>
          <p>App version <span id="aboutVer">${esc(window.appVersion || "…")}</span></p>
          <div class="info-card" id="aboutPrivacy"><div class="ic">${ICO.lock}</div><div><div class="t">Privacy policy</div><div class="s">See how app data is handled.</div></div></div>
          <div class="info-card" id="aboutTerms"><div class="ic">${ICO.file}</div><div><div class="t">Terms of use</div><div class="s">Read the terms for using AniStation.</div></div></div>
        </div>
        <div class="sub-card"><h3>Support</h3>
          <div class="info-card" id="aboutSupport"><div class="ic">${ICO.heart}</div><div><div class="t">Support AniStation</div><div class="s">Help keep the app going.</div></div></div>
          <div class="info-card" id="aboutBug"><div class="ic">${ICO.flag}</div><div><div class="t">Report a bug</div><div class="s">Tell us what went wrong.</div></div></div>
        </div>`;
      body.appendChild(wrap);
      // App version comes from the app itself (Rust package info),
      // via the update check — fill it in when the check returns.
      const verEl = wrap.querySelector("#aboutVer");
      if (window.appVersion) verEl.textContent = window.appVersion;
      else invoke("check_update").then((u) => {
        window.appVersion = u.current;
        verEl.textContent = u.current;
      }).catch(() => { verEl.textContent = ""; });
      wrap.querySelector("#aboutSite").onclick = () => invoke("open_url", { url: "https://anistation.top" });
      wrap.querySelector("#aboutDiscord").onclick = () => invoke("open_url", { url: "https://discord.com/invite/anistation" });
      wrap.querySelector("#aboutPrivacy").onclick = () => openLocalDoc("Privacy policy",
        "AniStation stores everything on your device: your list, watch history, resume positions, downloads and settings live in the app's local data folder and in your Downloads/AniStation folder. No account is created in v0.2 and nothing is uploaded anywhere. The app fetches anime data and streams from open.anistation.top and its CDNs; those servers see your IP address like any website would. Subtitle files come from their subtitle hosts. That is all the network traffic the app makes.");
      wrap.querySelector("#aboutTerms").onclick = () => openLocalDoc("Terms of use",
        "AniStation is an unofficial community port of the AniStation Android app, built for personal use. Streams come from the same sources the Android app uses. Respect the rights of the creators and studios behind the anime you watch. The app is provided as-is, without warranty. Do not redistribute downloaded episodes.");
      wrap.querySelector("#aboutSupport").onclick = () => openDonate();
      wrap.querySelector("#aboutBug").onclick = () => openBugReport();
    });
  }
  function openLocalDoc(title, text) {
    openSubPage(title, (body) => {
      const d = document.createElement("div");
      d.className = "sub-card";
      d.innerHTML = `<p>${esc(text)}</p>`;
      body.appendChild(d);
    });
  }
  function openDonate() {
    openSubPage("Support AniStation", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card"><h3>Support AniStation</h3>
          <p>AniStation is a free app. If it makes your anime nights better, here is how you can help keep it going:</p>
          <ul><li>Share the app with friends who watch anime.</li>
          <li>Report bugs and suggest features from the Bug report page.</li>
          <li>Join the Discord and help other viewers.</li></ul>
          <p class="muted small">There is no payment flow inside this desktop build (v0.2) — donations are handled on the official website and Discord. Nothing here takes your money.</p>
          <button class="btn pill white" id="donSite">Visit anistation.top</button>
          <button class="btn pill" id="donDiscord">Join the Discord</button></div>`;
      body.appendChild(wrap);
      wrap.querySelector("#donSite").onclick = () => invoke("open_url", { url: "https://anistation.top" });
      wrap.querySelector("#donDiscord").onclick = () => invoke("open_url", { url: "https://discord.com/invite/anistation" });
    });
  }
  function openBugReport() {
    openSubPage("Report a bug", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card"><h3>Report a bug</h3>
          <p>Describe what went wrong. The report is composed on your device — send it by mail. There is no bug-report backend in v0.2.</p>
          <label class="field"><span>Title</span><input id="bugTitle" placeholder="e.g. Player freezes on episode 3"></label>
          <label class="field"><span>What happened?</span><textarea id="bugDesc" rows="6" placeholder="Steps to reproduce, what you expected, what happened instead…"></textarea></label>
          <button class="btn pill white" id="bugSend">Send by email</button>
          <p id="bugMsg" class="muted small"></p></div>`;
      body.appendChild(wrap);
      const compose = () => {
        const t = wrap.querySelector("#bugTitle").value.trim() || "(no title)";
        const d = wrap.querySelector("#bugDesc").value.trim() || "(no description)";
        return `AniStation v0.5.7 — Bug report\n\nTitle: ${t}\n\n${d}\n\n---\nApp: AniStation 0.5.7 (Tauri)\nPlatform: ${navigator.platform} — ${navigator.userAgent}`;
      };
      wrap.querySelector("#bugSend").onclick = () => {
        const text = compose();
        const title = wrap.querySelector("#bugTitle").value.trim() || "Bug report";
        invoke("open_url", { url: `mailto:?subject=${encodeURIComponent("[AniStation] " + title)}&body=${encodeURIComponent(text)}` })
          .then(() => { wrap.querySelector("#bugMsg").textContent = "Opened your mail app with the report."; })
          .catch(() => { wrap.querySelector("#bugMsg").textContent = "Could not open a mail app."; });
      };
    });
  }

  /* ---------- Content settings (§14) ---------- */
  function openContentSettings() {
    openSubPage("Content settings", (body) => {
      const wrap = document.createElement("div");
      wrap.className = "sub-card";
      wrap.innerHTML = `<h3>Content</h3><p>Choose what shows up in search and browse. This is the same Adult toggle as in Preferences — they stay in sync.</p>`;
      const t = document.createElement("div");
      t.className = "set-row";
      t.innerHTML = `<div><div class="s-lbl">Adult (Ecchi)</div><div class="s-sub">Include ecchi-genre results in search and browse. Off by default.</div></div>`;
      const lab = document.createElement("label");
      lab.className = "switch";
      lab.innerHTML = `<input type="checkbox" ${settings.adult ? "checked" : ""}><span class="sl"></span>`;
      lab.querySelector("input").onchange = (e) => { settings.adult = e.target.checked; saveSettings(); toast(settings.adult ? "Adult content allowed" : "Adult content hidden"); };
      t.appendChild(lab);
      wrap.appendChild(t);
      body.appendChild(wrap);
    });
  }

  /* ---------- Experimental ---------- */
  function openExperimental() {
    openSubPage("Experimental settings", (body) => {
      const wrap = document.createElement("div");
      wrap.className = "sub-card";
      wrap.innerHTML = `<h3>Experimental</h3><p>These settings may change behaviour. Turn them off if something looks wrong.</p>`;
      const mk = (label, sub, key) => {
        const r = document.createElement("div");
        r.className = "set-row";
        r.innerHTML = `<div><div class="s-lbl">${label}</div><div class="s-sub">${sub}</div></div>`;
        const lab = document.createElement("label");
        lab.className = "switch";
        lab.innerHTML = `<input type="checkbox" ${settings.experimental[key] ? "checked" : ""}><span class="sl"></span>`;
        lab.querySelector("input").onchange = (e) => { settings.experimental[key] = e.target.checked; saveSettings(); if (key === "debug") renderYou(); };
        r.appendChild(lab);
        return r;
      };
      wrap.appendChild(mk("Show debug info", "Show proxy, cache and list counts at the bottom of the You page.", "debug"));
      wrap.appendChild(mk("Prefer mimi server", "Try the mimi server first for every episode.", "preferMimi"));
      wrap.appendChild(mk("Disable cover fallback", "Do not fall back to TMDB thumbnails when AniList covers fail.", "disableCoverFallback"));
      body.appendChild(wrap);
    });
  }

  /* ---------- Player settings ---------- */
  function openPlayerSettings() {
    openSubPage("Player settings", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card"><h3>Language & Server</h3>
          <label class="field"><span>Default audio language</span><select id="psAudio"><option>Japanese</option><option>English</option></select></label>
          <p class="muted small">Audio for new anime. Player choices are saved per anime.</p>
          <label class="field"><span>Default subtitle language</span><select id="psSub"><option>English</option><option>Japanese</option><option>None</option></select></label>
          <label class="field"><span>Default server</span><select id="psServer"><option value="auto">Auto</option><option>mimi</option><option>shiro</option><option>kuro</option><option>punch</option><option>sora</option><option>poko</option></select></label>
          <p class="muted small">Used for new anime. Auto chooses an available source for your audio preference.</p></div>
        <div class="sub-card"><h3>Subtitles</h3><div id="psSubCard"></div>
          <p class="muted small">Size, colour, background and outline — also adjustable while watching, from the player settings sheet.</p></div>
        <div class="sub-card"><h3>Gesture Controls</h3><div id="psGestures"></div></div>
        <div class="sub-card"><h3>Aspect</h3>
          <label class="field"><span>Aspect mode</span><select id="psAspect"><option value="fit">Fit (whole video, no cut)</option><option value="stretch">Stretch (fill screen)</option><option value="crop">Crop (fill screen, edges cut)</option><option value="16:10">16:10</option><option value="16:9">16:9</option><option value="4:3">4:3</option><option value="21:9">21:9</option><option value="1:1">1:1</option><option value="5:4">5:4</option></select></label>
          <p class="muted small">Fit is the default. In fullscreen, the aspect button or the A key cycles Fit, Stretch, Crop and the preset frames.</p></div>
        <div class="sub-card"><h3>Sleep timer</h3>
          <label class="field"><span>Stop playback after</span><select id="psSleep"><option value="0">Off</option><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">60 minutes</option></select></label>
          <p class="muted small">Playback stops automatically when the timer ends. Applies to this session only — it is not saved.</p></div>
        <div class="sub-card"><button type="button" class="sub-keys-head" id="psKeysToggle" aria-expanded="false" aria-controls="psKeysList"><span>Keyboard Shortcuts</span><span class="chev">${ICO.chevronDown}</span></button>
          <div class="sub-keys-list" id="psKeysList"><p class="muted small" style="line-height:1.9">Space / K — Play / pause<br>← → — Seek 10 seconds<br>↑ ↓ — Volume<br>Click video — Fullscreen (never pauses)<br>M — Mute / unmute<br>B — Switch Sub / Dub<br>A — Cycle aspect mode (Fit → Stretch → Crop → 16:10 → 16:9 → 4:3 → 21:9 → 1:1 → 5:4)<br>F — Fullscreen<br>F11 — Window fullscreen (whole app)<br>+ / = — Faster (0.25x steps, max 4x)<br>− — Slower (0.25x steps, min 0.25x)<br>[ / ] — Fine speed (0.1x steps)<br>N / P — Next / previous episode<br>C / V — Cycle subtitles<br>S — Stop playback<br>T — Show time / speed<br>Esc — Close player / back<br>Ctrl+R — Refresh<br>Alt+← — Back</p></div></div>`;
      body.appendChild(wrap);
      // Subtitle style lives on its own full page (preview + font,
      // position, reset); this row is the way in from Player settings.
      wrap.querySelector("#psSubCard").appendChild(
        row("CC", "Subtitle style", Subs.subStyleSummary(settings.subStyle), () => openSubtitleSettings()));
      // Keyboard shortcuts toggle — same collapsed-by-default state as
      // the player sheet, same localStorage key ("playerKeysOpen").
      const psKeysToggle = wrap.querySelector("#psKeysToggle");
      const psKeysList = wrap.querySelector("#psKeysList");
      const syncPsKeys = () => {
        const open = localStorage.getItem("playerKeysOpen") === "1";
        psKeysToggle.setAttribute("aria-expanded", String(open));
        psKeysList.classList.toggle("open", open);
      };
      psKeysToggle.onclick = () => {
        localStorage.setItem("playerKeysOpen", localStorage.getItem("playerKeysOpen") === "1" ? "0" : "1");
        syncPsKeys();
      };
      syncPsKeys();
      wrap.querySelector("#psAudio").value = settings.defaultAudio;
      wrap.querySelector("#psSub").value = settings.defaultSubLang;
      wrap.querySelector("#psServer").value = settings.defaultServer;
      wrap.querySelector("#psAspect").value =
        AspectModes.normalizeAspectMode(settings.aspectMode, settings.aspectRatio);
      wrap.querySelector("#psAspect").onchange = (e) => {
        settings.aspectMode = AspectModes.normalizeAspectMode(e.target.value);
        const m = AspectModes.byId(settings.aspectMode);
        if (m && m.preset) settings.aspectRatio = m.id;
        saveSettings();
      };
      wrap.querySelector("#psAudio").onchange = (e) => { settings.defaultAudio = e.target.value; saveSettings(); };
      wrap.querySelector("#psSub").onchange = (e) => { settings.defaultSubLang = e.target.value; saveSettings(); };
      wrap.querySelector("#psServer").onchange = (e) => { settings.defaultServer = e.target.value; saveSettings(); };
      // Sleep timer (v0.5.3, worker D) — session-only, lives in the
      // player module; the settings page just reads/writes it through
      // the Player API so both places always agree.
      const psSleep = wrap.querySelector("#psSleep");
      psSleep.value = String(window.Player?.getSleepTimer?.() || 0);
      psSleep.onchange = (e) => {
        const m = Number(e.target.value);
        window.Player?.setSleepTimer?.(m);
        if (m > 0) toast(`Sleep timer: ${m} min`);
      };
      const g = wrap.querySelector("#psGestures");
      const mk = (label, sub, key) => {
        const r = document.createElement("div");
        r.className = "set-row";
        r.innerHTML = `<div><div class="s-lbl">${label}</div><div class="s-sub">${sub}</div></div>`;
        const lab = document.createElement("label");
        lab.className = "switch";
        lab.innerHTML = `<input type="checkbox" ${settings[key] ? "checked" : ""}><span class="sl"></span>`;
        lab.querySelector("input").onchange = (e) => { settings[key] = e.target.checked; saveSettings(); };
        r.appendChild(lab);
        return r;
      };
      g.appendChild(mk("Volume / Brightness gestures", "Mouse wheel over the video changes volume.", "volGestures"));
      g.appendChild(mk("Fullscreen swipe gestures", "Desktop: double-click the video for fullscreen.", "fullscreenSwipe"));
      g.appendChild(mk("Hold gesture", "Hold the video to fast-forward while held.", "holdGesture"));
      const holdRow = document.createElement("div");
      holdRow.className = "set-row";
      holdRow.innerHTML = `<div><div class="s-lbl">Hold action</div><div class="s-sub">What holding the video does.</div></div>`;
      const holdSel = document.createElement("select");
      holdSel.innerHTML = `<option value="ff">Fast forward</option>`;
      holdSel.value = settings.holdAction;
      holdSel.onchange = (e) => { settings.holdAction = e.target.value; saveSettings(); };
      holdRow.appendChild(holdSel);
      g.appendChild(holdRow);
      g.appendChild(mk("Double tap to skip", "Double-click the left or right side of the video to seek backward or forward.", "doubleTapSkip"));
      g.appendChild(mk("Show skip button", "Show an on-screen button to skip intro and outro sequences when available.", "showSkipButton"));
    });
  }

  /* ---------- Notification settings ---------- */
  function openNotificationSettings() {
    openSubPage("Notification settings", (body) => {
      const wrap = document.createElement("div");
      wrap.className = "sub-card";
      wrap.innerHTML = `<h3>Notifications</h3><p>Desktop shows these as in-app toasts — there is no OS notification permission flow.</p>`;
      const mk = (label, sub, key) => {
        const r = document.createElement("div");
        r.className = "set-row";
        r.innerHTML = `<div><div class="s-lbl">${label}</div><div class="s-sub">${sub}</div></div>`;
        const lab = document.createElement("label");
        lab.className = "switch";
        lab.innerHTML = `<input type="checkbox" ${settings.notif[key] ? "checked" : ""}><span class="sl"></span>`;
        lab.querySelector("input").onchange = (e) => { settings.notif[key] = e.target.checked; saveSettings(); };
        r.appendChild(lab);
        return r;
      };
      wrap.appendChild(mk("New episode notifications", "Tell me when an anime on my list gets a new episode.", "newEpisode"));
      wrap.appendChild(mk("Announcements", "News and announcements from AniStation.", "announcements"));
      wrap.appendChild(mk("App update notifications", "Tell me when a new version is available.", "appUpdates"));
      wrap.appendChild(mk("Test notifications", "Send yourself a test notification.", "test"));
      const testBtn = document.createElement("button");
      testBtn.className = "btn pill white";
      testBtn.textContent = "Send test notification";
      testBtn.onclick = () => toast("Test notification — this is what an AniStation alert looks like.");
      wrap.appendChild(testBtn);
      body.appendChild(wrap);
    });
  }

  /* ---------- Subtitle settings ---------- */
  function openSubtitleSettings() {
    openSubPage("Subtitle settings", (body) => {
      const st = settings.subStyle;
      const wrap = document.createElement("div");
      const previewCover = (homeData?.trending?.[0] && coverOf(homeData.trending[0])) || "";
      wrap.innerHTML = `
        <div class="sub-preview"><img id="subPrevImg" src="${esc(imgUrl(previewCover))}" data-raw="${esc(previewCover)}" alt="">
        <div class="cue-sample" id="cueSample">I'm going to be the King of the Pirates!</div></div>
        <div class="sub-card"><h3>Style</h3><div id="subControls"></div>
        <button class="btn pill" id="subReset" style="margin-top:12px">Reset subtitle settings</button></div>`;
      body.appendChild(wrap);
      const c = wrap.querySelector("#subControls");
      const paintPreview = () => {
        const s = settings.subStyle;
        const sample = wrap.querySelector("#cueSample");
        sample.style.fontFamily = s.family === "Default" ? "inherit" : `"${s.family}", sans-serif`;
        sample.style.fontWeight = s.weight === "Bold" ? "700" : "400";
        sample.style.fontSize = Math.round(20 * s.size / 100) + "px";
        sample.style.color = s.textColor;
        // Same backdrop as the live cue (Subs.subBgRgba) — Off is
        // transparent here too, Box is the 65% default.
        sample.style.background = Subs.subBgRgba(s);
        sample.style.textShadow = Subs.outlineShadow(s.outlineColor, s.outline);
        sample.style.bottom = (100 - s.position) + "%";
        Subs.applySubtitleStyle(s);
      };
      const selRow = (label, options, get, set) => {
        const r = document.createElement("div");
        r.className = "set-row";
        r.innerHTML = `<div class="s-lbl">${label}</div>`;
        const sel = document.createElement("select");
        options.forEach((o) => { const op = document.createElement("option"); op.textContent = o; sel.appendChild(op); });
        sel.value = get();
        sel.onchange = () => { set(sel.value); saveSettings(); paintPreview(); };
        r.appendChild(sel);
        return r;
      };
      const sliderRow = (label, min, max, get, set, fmt) => {
        const r = document.createElement("div");
        r.className = "set-row";
        const lab = document.createElement("div");
        lab.innerHTML = `<div class="s-lbl">${label}</div><div class="s-sub">${fmt(get())}</div>`;
        const inp = document.createElement("input");
        inp.type = "range"; inp.className = "slider"; inp.min = min; inp.max = max; inp.value = get();
        inp.oninput = () => { set(Number(inp.value)); lab.querySelector(".s-sub").textContent = fmt(Number(inp.value)); saveSettings(); paintPreview(); };
        r.appendChild(lab); r.appendChild(inp);
        return r;
      };
      const swatchRow = (label, colors, get, set) => {
        const r = document.createElement("div");
        r.className = "set-row";
        r.innerHTML = `<div class="s-lbl">${label}</div>`;
        const sw = document.createElement("div");
        sw.className = "swatches";
        colors.forEach(([name, hex]) => {
          const s = document.createElement("div");
          s.className = "swatch" + (get() === hex ? " active" : "");
          s.style.background = hex;
          s.title = name;
          s.onclick = () => { set(hex); saveSettings(); paintPreview(); sw.querySelectorAll(".swatch").forEach((x) => x.classList.remove("active")); s.classList.add("active"); };
          sw.appendChild(s);
        });
        r.appendChild(sw);
        return r;
      };
      c.appendChild(selRow("Font family", ["Default", "Trebuchet", "Inter", "Levenim", "Open Sans"], () => st.family, (v) => { st.family = v; }));
      c.appendChild(selRow("Font weight", ["Normal", "Bold"], () => st.weight, (v) => { st.weight = v; }));
      // The compact panel (v0.5.4) — Size / Colour / Outline /
      // Backdrop, the same markup and state as the player sheet.
      // Font family, weight, vertical position and the background /
      // outline colour swatches below stay: the panel has no row
      // for them.
      const panel = document.createElement("div");
      panel.innerHTML = Subs.subStylePanelHTML(st);
      Subs.bindSubStylePanel(panel, settings.subStyle, () => { saveSettings(); paintPreview(); });
      c.appendChild(panel);
      c.appendChild(sliderRow("Vertical position", 50, 100, () => st.position, (v) => { st.position = v; }, (v) => v + "%"));
      c.appendChild(swatchRow("Background color", [["Black", "#000000"], ["Grey", "#555555"], ["White", "#ffffff"], ["Navy", "#16233f"]], () => st.bgColor || "#000000", (v) => { st.bgColor = v; }));
      c.appendChild(swatchRow("Outline color", [["Black", "#000000"], ["Grey", "#888888"], ["White", "#ffffff"]], () => st.outlineColor, (v) => { st.outlineColor = v; }));
      wrap.querySelector("#subReset").onclick = () => {
        settings.subStyle = { ...DEFAULT_SETTINGS.subStyle };
        saveSettings();
        openSubtitleSettings();
        toast("Subtitle settings reset");
      };
      paintPreview();
    });
  }

  /* ---------- Download settings ---------- */
  function openDownloadSettings() {
    openSubPage("Download settings", (body) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="sub-card"><h3>Location</h3>
          <p>External download location</p>
          <p id="dlLoc" class="muted">Loading…</p>
          <button class="btn pill white" id="dlChange">Change location</button>
          <div class="set-row"><div><div class="s-lbl">Download over Wi-Fi only</div><div class="s-sub">Downloads wait when the current connection is metered, then continue automatically on Wi-Fi.</div></div>
          <label class="switch"><input type="checkbox" id="dlWifi" ${settings.download.wifiOnly ? "checked" : ""}><span class="sl"></span></label></div>
          <p class="muted small">Desktop note: the app cannot detect metered connections — with this on, downloads pause until you turn it off again.</p></div>
        <div class="sub-card"><h3>Available storage</h3>
          <p id="dlStorage">Checking disk…</p>
          <div class="storage-bar"><div class="seg-used" id="segUsed" style="width:0%"></div><div class="seg-free" id="segFree" style="width:0%"></div></div>
          <div class="legend"><span><i style="background:#3b82f6"></i>Internal</span><span><i style="background:#22c55e"></i>Free</span></div></div>`;
      body.appendChild(wrap);
      wrap.querySelector("#dlWifi").onchange = (e) => { settings.download.wifiOnly = e.target.checked; saveSettings(); };
      const loadDir = async () => {
        try {
          const d = await invoke("get_download_dir");
          wrap.querySelector("#dlLoc").textContent = d.dir || d || "";
        } catch (e) { wrap.querySelector("#dlLoc").textContent = "Could not read location."; }
      };
      loadDir();
      wrap.querySelector("#dlChange").onclick = async () => {
        const cur = wrap.querySelector("#dlLoc").textContent;
        const next = prompt("Download folder (full path):", cur.startsWith("/") || cur.includes(":") ? cur : "");
        if (!next) return;
        try {
          const d = await invoke("set_download_dir", { path: next.trim() });
          wrap.querySelector("#dlLoc").textContent = d.dir || d;
          toast("Download location changed");
          loadStorage();
        } catch (e) { toast("Could not change location."); }
      };
      const loadStorage = async () => {
        try {
          const u = await invoke("disk_usage");
          const used = u.usedBytes || 0, free = u.freeBytes || 0, total = u.totalBytes || 0;
          wrap.querySelector("#dlStorage").textContent = `${fmtBytes(used)} used • ${fmtBytes(free)} free`;
          const usedPct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
          const freePct = total > 0 ? Math.min(100 - usedPct, (free / total) * 100) : 0;
          wrap.querySelector("#segUsed").style.width = usedPct + "%";
          wrap.querySelector("#segFree").style.width = freePct + "%";
        } catch (e) {
          wrap.querySelector("#dlStorage").textContent = "Could not read disk usage.";
        }
      };
      loadStorage();
    });
  }
})();
