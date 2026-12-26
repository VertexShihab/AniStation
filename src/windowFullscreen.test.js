/* Unit tests for windowFullscreen (src/windowFullscreen.js) —
 * v0.5.5 F11 window fullscreen toggle. Run:
 * node --test src/windowFullscreen.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const { isTypingTarget, isF11Event, createWindowFullscreen } =
  require("./windowFullscreen.js");

function fakeWindow(over) {
  const w = {
    fs: false, maximized: false,
    size: { width: 1360, height: 860 },
    position: { x: 120, y: 80 },
    calls: [],
    failSetFullscreen: false,
    async isFullscreen() { return w.fs; },
    async isMaximized() { return w.maximized; },
    async innerSize() { return { ...w.size }; },
    async outerPosition() { return { ...w.position }; },
    async setFullscreen(v) {
      w.calls.push(["setFullscreen", v]);
      if (w.failSetFullscreen) throw new Error("denied");
      w.fs = v;
      if (v) { w.size = { width: 1920, height: 1080 }; w.position = { x: 0, y: 0 }; }
    },
    async maximize() { w.calls.push(["maximize"]); w.maximized = true; },
    async unmaximize() { w.calls.push(["unmaximize"]); w.maximized = false; },
    async setSize(s) { w.calls.push(["setSize", s]); w.size = { ...s }; },
    async setPosition(p) { w.calls.push(["setPosition", p]); w.position = { ...p }; },
    ...(over || {}),
  };
  return w;
}

test("F11 guard: plain F11 only, never while typing, no repeat", () => {
  assert.equal(isF11Event({ code: "F11", key: "F11", target: { tagName: "BODY" } }), true);
  assert.equal(isF11Event({ code: "F11", key: "F11", target: { tagName: "INPUT" } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", target: { tagName: "TEXTAREA" } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", target: { tagName: "SELECT" } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", target: { tagName: "DIV", isContentEditable: true } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", ctrlKey: true, target: { tagName: "BODY" } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", altKey: true, target: { tagName: "BODY" } }), false);
  assert.equal(isF11Event({ code: "F11", key: "F11", repeat: true, target: { tagName: "BODY" } }), false);
  assert.equal(isF11Event({ code: "KeyF", key: "f", target: { tagName: "BODY" } }), false);
  assert.equal(isTypingTarget(null), false);
});

test("enter saves state; exit restores exact size and position", async () => {
  const w = fakeWindow();
  const ctl = createWindowFullscreen(w);
  assert.deepEqual(await ctl.toggle(), { changed: true, on: true });
  assert.equal(w.fs, true);
  assert.deepEqual(ctl.savedSnapshot(),
    { maximized: false, size: { width: 1360, height: 860 }, position: { x: 120, y: 80 } });
  /* The OS moved/resized the window while fullscreen. */
  w.position = { x: 300, y: 200 };
  assert.deepEqual(await ctl.toggle(), { changed: true, on: false });
  assert.equal(w.fs, false);
  assert.deepEqual(w.size, { width: 1360, height: 860 });
  assert.deepEqual(w.position, { x: 120, y: 80 });
  assert.equal(ctl.savedSnapshot(), null);
  assert.deepEqual(w.calls, [
    ["setFullscreen", true],
    ["setFullscreen", false],
    ["setPosition", { x: 120, y: 80 }],
    ["setSize", { width: 1360, height: 860 }],
    ["setPosition", { x: 120, y: 80 }],
  ]);
});

test("entered from maximized: exit re-maximizes, never applies the maximized size", async () => {
  const w = fakeWindow({ maximized: true, size: { width: 1920, height: 1040 }, position: { x: 0, y: 0 } });
  const ctl = createWindowFullscreen(w);
  await ctl.toggle();
  w.maximized = false; // fullscreen exit drops the maximized flag
  await ctl.toggle();
  assert.equal(w.maximized, true);
  assert.equal(w.calls.some((c) => c[0] === "setSize"), false);
  assert.equal(w.calls.some((c) => c[0] === "setPosition"), false);
});

test("exit un-maximizes first if the window came back maximized", async () => {
  const w = fakeWindow();
  const ctl = createWindowFullscreen(w);
  await ctl.toggle();
  w.maximized = true;
  await ctl.toggle();
  assert.equal(w.maximized, false);
  assert.deepEqual(w.size, { width: 1360, height: 860 });
  assert.deepEqual(w.position, { x: 120, y: 80 });
});

test("fullscreen entered outside F11: F11 just leaves, no restore writes", async () => {
  const w = fakeWindow({ fs: true });
  const ctl = createWindowFullscreen(w);
  assert.deepEqual(await ctl.toggle(), { changed: true, on: false });
  assert.deepEqual(w.calls, [["setFullscreen", false]]);
});

test("fullscreen left externally: stale snapshot dropped, entry re-saves fresh", async () => {
  const w = fakeWindow();
  const ctl = createWindowFullscreen(w);
  await ctl.toggle(); // enter, saved 1360x860 @120,80
  w.fs = false;       // OS/user left fullscreen behind our back
  w.size = { width: 1100, height: 700 };
  w.position = { x: 40, y: 40 };
  await ctl.toggle(); // enter again with the fresh geometry
  assert.deepEqual(ctl.savedSnapshot(),
    { maximized: false, size: { width: 1100, height: 700 }, position: { x: 40, y: 40 } });
  await ctl.toggle();
  assert.deepEqual(w.size, { width: 1100, height: 700 });
  assert.deepEqual(w.position, { x: 40, y: 40 });
});

test("a second toggle during a transition is dropped, not queued", async () => {
  const w = fakeWindow();
  let release;
  w.setFullscreen = (v) => new Promise((res) => { release = () => { w.fs = v; res(); }; });
  const ctl = createWindowFullscreen(w);
  const first = ctl.toggle();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await ctl.toggle(), { changed: false, on: false });
  release();
  assert.deepEqual(await first, { changed: true, on: true });
});

test("failed entry rolls back: no snapshot, next F11 retries entry", async () => {
  const w = fakeWindow({ failSetFullscreen: true });
  const ctl = createWindowFullscreen(w);
  await assert.rejects(ctl.toggle(), /denied/);
  assert.equal(ctl.isOn(), false);
  assert.equal(ctl.savedSnapshot(), null);
  w.failSetFullscreen = false;
  assert.deepEqual(await ctl.toggle(), { changed: true, on: true });
});

test("failed exit keeps the snapshot so the retry still restores", async () => {
  const w = fakeWindow();
  const ctl = createWindowFullscreen(w);
  await ctl.toggle();
  w.failSetFullscreen = true;
  await assert.rejects(ctl.toggle(), /denied/);
  assert.equal(ctl.isOn(), true);
  assert.deepEqual(ctl.savedSnapshot().size, { width: 1360, height: 860 });
  w.failSetFullscreen = false;
  assert.deepEqual(await ctl.toggle(), { changed: true, on: false });
  assert.deepEqual(w.size, { width: 1360, height: 860 });
  assert.deepEqual(w.position, { x: 120, y: 80 });
});
