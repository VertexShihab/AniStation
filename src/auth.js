/* AniStation Desktop v0.4.0 — Auth screen (Route$Auth).
 * Three ways in, one by one, exactly as the real app offers them:
 *   1. Sign in with Google — system browser + PKCE via the web client ID
 *      found in the APK. The code exchange needs the client secret, which
 *      lives on the app's server — so it will almost certainly fail, and
 *      when it does the UI says so honestly and falls back to a local
 *      account. NEVER a faked Google signed-in state.
 *   2. Create account — a REAL local account (DevProfile model: display
 *      name, username/handle, avatar, bio), stored on this device.
 *   3. Continue as guest — local profile, no account.
 * The local account is the real account in v0.2; cloud backup/sync need
 * the app's server account endpoints, which were not recoverable. */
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

  /* ---------- Sign in with Google (browser + PKCE) ---------- */
  async function cancelGoogleFlow() {
    // v0.4.2: abort the Rust listener + clear the pending flow, so a
    // retry can start (before this, a browser error left the flow
    // "already in progress" forever and retry was a dead end).
    try { await invoke("auth_google_cancel"); } catch { /* already idle */ }
  }
  $("authGoogle").onclick = async () => {
    showPanel("authGoogleWait");
    $("authGoogleMsg").textContent = "Opening your browser…";
    try {
      await invoke("auth_google_start");
    } catch (e) {
      showGoogleFail("Could not start Google sign-in. Try again.");
      return;
    }
    $("authGoogleMsg").textContent = "A browser window opened — sign in with Google there, then come back here.";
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
        clearInterval(googlePoll);
        $("authGoogleMsg").textContent = "Got the sign-in code — finishing…";
        try {
          const res = await invoke("auth_google_exchange", { code: st.code });
          if (res.ok && res.profile) {
            const p = res.profile;
            const handle = "@" + (p.email || "user").split("@")[0];
            settings.account = { type: "google", createdAt: Date.now(),
              google: { email: p.email || "", name: p.name || "", picture: p.picture || "", accessToken: res.accessToken || "" } };
            settings.profile = { name: p.name || p.email || "Google user", handle, avatar: p.picture || "", bio: "" };
            saveSettings();
            enterApp();
            toast(`Signed in with Google as ${p.name || p.email}`);
          } else {
            showGoogleFail(
              "Google sign-in could not be completed on this desktop app: " +
              (res.error || "the sign-in server refused the request.") +
              " Google does not accept this app's sign-in address, and the sign-in secret lives on AniStation's server — so desktop Google sign-in can't finish. " +
              "Nothing was signed in. Your local account is the real way in.");
          }
        } catch (e) {
          showGoogleFail("Google sign-in could not be completed. Nothing was signed in — use a local account instead.");
        }
      } else if (st.status === "error") {
        clearInterval(googlePoll);
        await cancelGoogleFlow();
        showGoogleFail("Google sign-in failed in the browser (" + (st.error || "no details") + "). Nothing was signed in — use a local account instead.");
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
    }, 550);
  }
})();
