const test = require("node:test");
const assert = require("node:assert/strict");
const Nav = require("./episodeNav.js");

const dl = (anilistId, episode, extra = {}) => ({
  id: `${anilistId}-${episode}-${extra.type_ || "sub"}`,
  anilistId, episode, type_: "sub", status: "done",
  title: `Series ${anilistId}`, cover: "", ...extra,
});

test("findDownloaded prefers the watched audio type, falls back to the other", () => {
  const list = [dl(21, 2, { type_: "dub" }), dl(21, 2), dl(21, 3, { status: "downloading" })];
  assert.equal(Nav.findDownloaded(list, 21, 2, "sub").type_, "sub");
  assert.equal(Nav.findDownloaded(list, 21, 2, "dub").type_, "dub");
  assert.equal(Nav.findDownloaded([dl(21, 2, { type_: "dub" })], 21, 2, "sub").type_, "dub");
  assert.equal(Nav.findDownloaded(list, 21, 3, "sub"), null); // not done yet
  assert.equal(Nav.findDownloaded(list, 21, 9, "sub"), null);
});

test("nearestDownloaded finds the closest done episode in the delta direction", () => {
  const list = [dl(21, 1), dl(21, 4), dl(21, 7), dl(20, 2)];
  assert.equal(Nav.nearestDownloaded(list, 21, 1, 1, "sub").episode, 4);
  assert.equal(Nav.nearestDownloaded(list, 21, 7, -1, "sub").episode, 4);
  assert.equal(Nav.nearestDownloaded(list, 21, 7, 1, "sub"), null);
  assert.equal(Nav.nearestDownloaded(list, 21, 1, -1, "sub"), null);
});

test("planEpisodeDelta: exact downloaded adjacent episode plays offline", () => {
  const list = [dl(21, 1), dl(21, 2)];
  assert.deepEqual(
    Nav.planEpisodeDelta({ anilistId: 21, episode: 1, total: 1180, delta: 1, type: "sub", downloads: list }),
    { action: "downloaded", episode: 2, download: list[1] });
  assert.equal(
    Nav.planEpisodeDelta({ anilistId: 21, episode: 2, total: 1180, delta: -1, type: "sub", downloads: list }).action,
    "downloaded");
});

test("planEpisodeDelta: not downloaded -> online with nearest-downloaded gap fallback", () => {
  const list = [dl(21, 1), dl(21, 5)];
  const plan = Nav.planEpisodeDelta({ anilistId: 21, episode: 1, total: 12, delta: 1, type: "sub", downloads: list });
  assert.equal(plan.action, "online");
  assert.equal(plan.episode, 2);
  assert.equal(plan.nearest.episode, 5);
});

test("planEpisodeDelta: boundaries are series-end / series-start", () => {
  assert.equal(Nav.planEpisodeDelta({ anilistId: 21, episode: 12, total: 12, delta: 1 }).action, "boundary");
  assert.equal(Nav.planEpisodeDelta({ anilistId: 21, episode: 1, total: 12, delta: -1 }).action, "boundary");
  // Unknown total (local details): next is an online attempt, never a
  // pretend boundary; previous from episode 1 still is one.
  assert.equal(Nav.planEpisodeDelta({ anilistId: 21, episode: 3, total: 0, delta: 1 }).action, "online");
  assert.equal(Nav.planEpisodeDelta({ anilistId: 21, episode: 1, total: 0, delta: -1 }).action, "boundary");
});

test("firstUnwatchedEpisode skips watched and reports finished series", () => {
  assert.equal(Nav.firstUnwatchedEpisode([], 12), 1);
  assert.equal(Nav.firstUnwatchedEpisode([1, 2, 4], 12), 3);
  assert.equal(Nav.firstUnwatchedEpisode([1, 2, 3], 3), null);
  assert.equal(Nav.firstUnwatchedEpisode([1, 2, 3], 0), 4);
});

test("localDetailsFromDownload builds network-free details from the manifest row", () => {
  const det = Nav.localDetailsFromDownload(dl(21, 1, { title: "ONE PIECE", cover: "c.jpg" }));
  assert.equal(det.anilistId, 21);
  assert.equal(det.title, "ONE PIECE");
  assert.equal(det.coverImage.large, "c.jpg");
  assert.equal(Nav.episodeCountFor(det, "sub"), 0);
});

test("episodeCountFor reads availability, then totalEpisodes", () => {
  assert.equal(Nav.episodeCountFor({ availability: { sub: 12, dub: 10 } }, "dub"), 10);
  assert.equal(Nav.episodeCountFor({ totalEpisodes: 24 }, "sub"), 24);
  assert.equal(Nav.episodeCountFor(null, "sub"), 0);
});

test("seriesCandidates from downloads: next downloaded series, first unwatched episode", () => {
  const downloads = [dl(21, 1), dl(20, 1), dl(20, 2), dl(30, 1)];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: 1, origin: "downloads", offline: true, downloads,
    watchedFor: (id) => (id === 20 ? [1] : []),
  });
  assert.equal(cands[0].anilistId, 20);
  assert.equal(cands[0].episode, 2); // ep 1 already watched
  assert.equal(cands[0].source, "downloads");
  assert.ok(cands[0].download);
  assert.equal(cands[1].anilistId, 30);
});

test("seriesCandidates: previous wraps to the preceding downloaded series", () => {
  const downloads = [dl(21, 1), dl(20, 1), dl(30, 1)];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: -1, origin: "downloads", offline: true, downloads,
  });
  assert.equal(cands[0].anilistId, 30); // wrap: nothing before 21
  const cands2 = Nav.seriesCandidates({
    currentId: 30, delta: -1, origin: "downloads", offline: true, downloads,
  });
  assert.equal(cands2[0].anilistId, 20);
});

test("seriesCandidates never offers the current, completed, dropped or fully-watched series", () => {
  const downloads = [dl(21, 1), dl(20, 1), dl(30, 1), dl(40, 1)];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: 1, origin: "downloads", offline: true, downloads,
    myList: { 30: { listStatus: "Completed" }, 40: { listStatus: "Dropped" } },
    watchedFor: (id) => (id === 20 ? [1] : []), // 20's only download watched
  });
  assert.deepEqual(cands, []);
});

test("seriesCandidates online origin: recommendations first, finished ones skipped", () => {
  const recommendations = [
    { anilistId: 50, title: { userPreferred: "Done Show" }, availability: { sub: 2 } },
    { anilistId: 51, title: { userPreferred: "Next Show" }, availability: { sub: 12 } },
  ];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: 1, origin: "details", recommendations,
    watchedFor: (id) => (id === 50 ? [1, 2] : [1, 2, 3]),
  });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].anilistId, 51);
  assert.equal(cands[0].episode, 4); // first unwatched
  assert.equal(cands[0].download, null);
});

test("seriesCandidates history: finished history episode continues at the next one", () => {
  const history = [
    { anilistId: 21, title: "Current", episode: 12, type: "sub" },
    { anilistId: 60, title: "Resume Me", episode: 5, type: "sub" },
    { anilistId: 61, title: "Mid Episode", episode: 3, type: "sub" },
  ];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: 1, origin: "details", history,
    watchedFor: () => [3, 5],
    progressFor: (id, ep) => (id === 61 && ep === 3 ? 400 : 0),
  });
  const byId = Object.fromEntries(cands.map((c) => [c.anilistId, c]));
  assert.equal(byId[60].episode, 6); // ep 5 watched, no resume -> ep 6
  assert.equal(byId[61].episode, 3); // resume point kept
});

test("seriesCandidates falls back to cached home lists and dedupes", () => {
  const home = {
    trending: [{ anilistId: 70, title: { userPreferred: "Trending One" }, availability: { sub: 12 } }],
    popular: [{ anilistId: 70, title: { userPreferred: "Trending One" } },
              { anilistId: 71, title: { userPreferred: "Popular One" }, adult: true }],
  };
  const cands = Nav.seriesCandidates({ currentId: 21, delta: 1, origin: "details", home });
  assert.deepEqual(cands.map((c) => c.anilistId), [70]); // 71 adult-blocked
  const adult = Nav.seriesCandidates({ currentId: 21, delta: 1, origin: "details", home, adultAllowed: true });
  assert.deepEqual(adult.map((c) => c.anilistId), [70, 71]);
});

test("seriesCandidates prefers a downloaded copy of an online candidate's episode", () => {
  const recommendations = [{ anilistId: 51, title: { userPreferred: "Next Show" }, availability: { sub: 12 } }];
  const cands = Nav.seriesCandidates({
    currentId: 21, delta: 1, origin: "details", recommendations,
    downloads: [dl(51, 1)],
  });
  assert.equal(cands[0].source, "recommendations");
  assert.ok(cands[0].download); // plays offline even though found online-first
});
