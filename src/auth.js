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
      if (Date.now() - googlePollStarted > 180000) {
        clearInterval(googlePoll);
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
              " The Google client secret lives on AniStation's server, which this app cannot reach — so the app's own Google sign-in needs the server. " +
              "Nothing was signed in. Your local account is ready instead.");
          }
        } catch (e) {
          showGoogleFail("Google sign-in could not be completed. Nothing was signed in — use a local account instead.");
        }
      } else if (st.status === "error") {
        clearInterval(googlePoll);
        showGoogleFail("Google sign-in failed in the browser. Nothing was signed in.");
      }
    }, 1500);
  };
  $("authGoogleCancel").onclick = () => {
    clearInterval(googlePoll);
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
