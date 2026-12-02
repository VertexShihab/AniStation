/* AniStation v0.4.5 — Auth screen (Route$Auth).
 * Three ways in, one by one, exactly as the real app offers them:
 *   1. Sign in with Google — the REAL server flow, recovered from the
 *      APK (v0.4.3): the app asks AniStation's server to start the
 *      sign-in (POST /oauth/google/start), the server builds the
 *      Google sign-in page, and the browser hands the result back as
 *      a com.anistation.android:// link (deep link) or the user pastes
 *      that link here. NEVER a faked Google signed-in state — a bad
 *      or expired link fails with the server's own words.
 *   2. Create account — a REAL local account (DevProfile model: display
 *      name, username/handle, avatar, bio), stored on this device.
 *   3. Continue as guest — local profile, no account.
 * The local account is the real account when Google is unavailable;
 * cloud backup/sync need the app's server account endpoints, which
 * were not recoverable. */
(function () {
  const screen = $("authScreen");
  const panels = ["authMain", "authCreateForm", "authGoogleWait", "authGoogleFail"];
  let googlePoll = 0;
  let googlePollStarted = 0;

  function showPanel(id) {
    panels.forEach((p) => $(p).classList.toggle("hidden", p !== id));
  }
  function showAuth(fromYou) {
    // Full-screen auth (v0.4.0): no titlebar, no sidebar, no shell —
    // just the auth card on a full-window surface (inset: 0).
    $("authClose").classList.toggle("hidden", !settings.account);
    showPanel("authMain");
    screen.classList.remove("hidden");
    els.titlebar.classList.add("hidden");
    els.shell.classList.add("hidden");
    // The create-account avatar starts as the neutral guest avatar.
    const acAv = $("acAvatar");
    if (acAv && !acAv.dataset.chosen) acAv.innerHTML = window.avatarHtml ? avatarHtml("") : "";
  }
  function hideAuth() {
    clearInterval(googlePoll);
    screen.classList.add("hidden");
    els.titlebar.classList.remove("hidden");
    els.shell.classList.remove("hidden");
  }
  function enterApp() {
    hideAuth();
    loadHome();
  }
  $("authClose").onclick = () => hideAuth();

  /* ---------- window drag (v0.4.2) ----------
   * The auth screen is full-screen with NO titlebar, so there was
   * nothing to grab — the window could not be moved at all from here.
   * Dragging is done ONLY by the pointerdown handler below, which
   * calls startDragging() for clicks on empty space and returns early
   * for buttons / inputs / textareas, so they keep working. The
   * native data-tauri-drag-region attribute is deliberately NOT on
   * this screen: it swallowed mousedowns on the buttons inside it
   * (the "Create my account" button never got its click), and the
   * handler below is the precise mechanism. */
  screen.querySelectorAll("button, input, textarea, a, select").forEach((el) => {
    el.setAttribute("data-tauri-drag-region", "false");
  });
  screen.addEventListener("pointerdown", async (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("button, input, textarea, a, select, [data-tauri-drag-region='false']")) return;
    try { await window.__TAURI__?.window?.getCurrentWindow?.()?.startDragging(); } catch { /* no window api */ }
  });

  /* ---------- Continue as guest ---------- */
  $("authGuest").onclick = () => {
    settings.account = { type: "guest", createdAt: Date.now() };
    settings.profile = { name: "Guest", handle: "", avatar: "", bio: "" };
    saveSettings();
    enterApp();
    toast("Continuing as guest — your list and progress stay on this device");
  };

  /* ---------- Create account (local, real) ---------- */
  $("authCreate").onclick = () => showPanel("authCreateForm");
  $("acBack").onclick = () => showPanel("authMain");
  let newAvatar = null;
  $("acAvatarBtn").onclick = () => {
    // (Re)assign here, not at load: Edit Profile uses the same hidden
    // file input and assigns its own handler when it opens.
    els.avatarInput.onchange = () => {
      const f = els.avatarInput.files?.[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          const s = Math.min(1, 256 / Math.max(img.width, img.height));
          c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          newAvatar = c.toDataURL("image/jpeg", 0.85);
          $("acAvatar").innerHTML = window.avatarHtml ? avatarHtml(newAvatar) : "";
          $("acAvatar").dataset.chosen = "1";
        };
        img.src = r.result;
      };
      r.readAsDataURL(f);
    };
    els.avatarInput.click();
  };
  $("acSave").onclick = () => {
    const name = $("acName").value.trim();
    let handle = $("acHandle").value.trim();
    const bio = $("acBio").value.trim();
    const msg = $("acMsg");
    if (!name) { msg.textContent = "Enter a display name."; return; }
    if (!handle) { msg.textContent = "Enter a username / handle."; return; }
    if (!handle.startsWith("@")) handle = "@" + handle;
    settings.account = { type: "local", createdAt: Date.now() };
    settings.profile = { name, handle, avatar: newAvatar || "", bio };
    saveSettings();
    enterApp();
    toast(`Welcome, ${name}!`);
  };

  /* ---------- Sign in with Google (server browser flow, v0.4.3) ----------
   * The real app's flow, recovered from the APK and proven live: the
   * app asks AniStation's server to start the sign-in, the server
   * builds the Google sign-in page (its own registered redirect URI,
   * so Google shows the normal sign-in page), and after sign-in the
   * browser lands on the server's "Return to AniStation" page with an
   * "Open AniStation" link (com.anistation.android://oauth/google#…).
   * v0.4.5: that page NEVER opens the app by itself (fetched and
   * read — its only script unhides the link; no auto-navigation),
   * so the user MUST click "Open AniStation" there; the wait screen
   * says so now. Chrome may ask once — "Always allow" is the fix,
   * and it is Chrome's prompt, not the app's.
   * The flow completes when that link reaches the app — either the OS
   * hands it back (deep link, picked up by the status poll) or the
   * user copies the link from the browser and pastes it below. Both
   * paths call auth_google_exchange with the same link. A failed
   * attempt is cleared server-side by the ticket expiring, so a retry
   * always starts fresh — nothing is ever faked as signed in. */
  async function cancelGoogleFlow() {
    // v0.4.2: abort the Rust flow + clear the pending attempt, so a
    // retry can start (before this, a browser error left the flow
    // "already in progress" forever and retry was a dead end).
    try { await invoke("auth_google_cancel"); } catch { /* already idle */ }
  }

  // Paste box (built here — index.html has no slot for it): the user
  // copies the "Open AniStation" link from the browser's Return page
  // (right-click → Copy link address) and pastes it here when the OS
  // did not hand the link back to the app itself.
  let googlePasteBox = null;
  let googleStartUrl = "";
  function ensureGooglePasteBox() {
    if (googlePasteBox) return googlePasteBox;
    const wait = $("authGoogleWait");
    const box = document.createElement("div");
    box.style.cssText = "margin: 12px 0; text-align: left;";
    box.innerHTML =
      '<p class="muted small" style="margin: 0 0 6px;">Back in the browser, after signing in, the page says "Return to AniStation" — click its "Open AniStation" link there (the page never opens the app by itself; if Chrome asks, tick "Always allow"). If the app still did not open, right-click the link, copy it, and paste it here:</p>';
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "com.anistation.android://oauth/google#…";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("data-tauri-drag-region", "false");
    input.style.cssText = "width: 100%; box-sizing: border-box;";
    const row = document.createElement("div");
    row.style.cssText = "display: flex; gap: 8px; margin-top: 8px;";
    const completeBtn = document.createElement("button");
    completeBtn.className = "btn pill white block";
    completeBtn.textContent = "Complete sign-in";
    completeBtn.setAttribute("data-tauri-drag-region", "false");
    const reopenBtn = document.createElement("button");
    reopenBtn.className = "btn pill block";
    reopenBtn.textContent = "Reopen browser page";
    reopenBtn.setAttribute("data-tauri-drag-region", "false");
    row.appendChild(completeBtn);
    row.appendChild(reopenBtn);
    box.appendChild(input);
    box.appendChild(row);
    const err = document.createElement("p");
    err.className = "muted small";
    err.style.cssText = "margin: 8px 0 0; min-height: 1em;";
    box.appendChild(err);
    // Insert above the Cancel button.
    wait.insertBefore(box, $("authGoogleCancel"));
    completeBtn.onclick = async () => {
      const link = input.value.trim();
      if (!link) { err.textContent = "Paste the link from the browser first."; return; }
      err.textContent = "";
      completeBtn.disabled = true;
      await completeGoogleSignIn(link);
      completeBtn.disabled = false;
    };
    reopenBtn.onclick = async () => {
      if (!googleStartUrl) return;
      try { await invoke("open_url", { url: googleStartUrl }); }
      catch { err.textContent = "Could not reopen the browser — copy the address from the earlier tab."; }
    };
    googlePasteBox = { box, input, err };
    return googlePasteBox;
  }

  async function completeGoogleSignIn(link) {
    $("authGoogleMsg").textContent = "Finishing sign-in…";
    try {
      const res = await invoke("auth_google_exchange", { code: link });
      if (res.ok && res.profile) {
        const p = res.profile;
        const handle = "@" + (p.username || (p.email || "user").split("@")[0]);
        settings.account = { type: "google", createdAt: Date.now(),
          google: { email: p.email || "", name: p.name || "", picture: p.picture || "",
            username: p.username || "", accessToken: res.accessToken || "",
            refreshToken: res.refreshToken || "", userId: res.userId || "" } };
        settings.profile = { name: p.name || p.email || "Google user", handle, avatar: p.picture || "", bio: "" };
        saveSettings();
        enterApp();
        toast(`Signed in with Google as ${p.name || p.email}`);
      } else {
        // The attempt is spent (the server rejects a used/expired
        // ticket), so the user starts fresh — never a half-signed-in state.
        showGoogleFail(
          "Google sign-in could not be completed: " +
          (res.error || "AniStation's server refused the request.") +
          " Nothing was signed in. Start Google sign-in again for a fresh link, or use a local account instead.");
      }
    } catch (e) {
      showGoogleFail("Google sign-in could not be completed. Nothing was signed in — use a local account instead.");
    }
  }

  $("authGoogle").onclick = async () => {
    showPanel("authGoogleWait");
    $("authGoogleMsg").textContent = "Opening your browser…";
    let started;
    try {
      started = await invoke("auth_google_start");
    } catch (e) {
      showGoogleFail("Could not start Google sign-in (" + (e || "no answer from the server") + "). Nothing was signed in — try again, or use a local account instead.");
      return;
    }
    googleStartUrl = (started && started.url) || "";
    ensureGooglePasteBox();
    $("authGoogleMsg").textContent = "A browser window opened — sign in with Google there. On the \"Return to AniStation\" page, click \"Open AniStation\" to come back here (Chrome may ask once — tick \"Always allow\"). If the app still does not open, paste that link below.";
    googlePollStarted = Date.now();
    clearInterval(googlePoll);
    googlePoll = setInterval(async () => {
      if (Date.now() - googlePollStarted > 120000) {
        clearInterval(googlePoll);
        await cancelGoogleFlow();
        showGoogleFail("Google sign-in timed out. No account was created — try again, or use a local account instead.");
        return;
      }
      let st;
      try { st = await invoke("auth_google_status"); }
      catch { return; }
      if (st.status === "code" && st.code) {
        // The OS handed the callback link back (deep link).
        clearInterval(googlePoll);
        await completeGoogleSignIn(st.code);
      }
    }, 1500);
  };
  $("authGoogleCancel").onclick = async () => {
    clearInterval(googlePoll);
    await cancelGoogleFlow();
    showPanel("authMain");
  };
  function showGoogleFail(text) {
    $("authGoogleFailText").textContent = text;
    showPanel("authGoogleFail");
  }
  $("authFailCreate").onclick = () => showPanel("authCreateForm");
  $("authFailGuest").onclick = () => $("authGuest").click();

  /* ---------- boot hook: first launch shows Auth ---------- */
  window.Auth = { showAuth, hideAuth };
  if (!settings.account) {
    // app.js hides the splash at ~500ms; show Auth right after.
    setTimeout(() => {
      if (!settings.account) showAuth(false);
      // Deep-link launch: the OS started this instance with the
      // browser callback link (com.anistation.android://oauth/google#…).
      // If so, run the completion straight away.
      (async () => {
        try {
          const st = await invoke("auth_google_status");
          if (st.status === "code" && st.code) {
            showPanel("authGoogleWait");
            ensureGooglePasteBox();
            await completeGoogleSignIn(st.code);
          }
        } catch { /* no deep link — normal boot */ }
      })();
    }, 550);
  }
})();
