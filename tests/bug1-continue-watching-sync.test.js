import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const sectionsSource = readFileSync(new URL("../universal-search/history-sections.js", import.meta.url), "utf8");
const coreSource = readFileSync(new URL("../universal-search/core.js", import.meta.url), "utf8");

function loadCore() {
  const win = { HorizonHistorySections: null, HorizonSearchCore: null };
  runInNewContext(sectionsSource, { window: win });
  runInNewContext(coreSource, { window: win, URL, URLSearchParams });
  return win.HorizonSearchCore;
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

function prog(position, duration, updatedAt, completed = false, provider = "vidbolt") {
  return { position, duration, updatedAt, provider, completed };
}

test("Bug 1 Repro 1: completed episode with missing episodeCatalog stays in Continue Watching (never wrongly marked Finished)", () => {
  const core = loadCore();
  const store = makeStorage();
  core.writeHistory(store, core.item("tv", 1396, "Breaking Bad", 1, 1, "off", 1000, {
    episodeTitle: "Pilot",
    progress: prog(2850, 3000, 1000, true),
  }));
  core.writeActiveEpisode(store, 1396, { season: 1, episode: 1, at: 900 });

  // No episodeCatalog cached yet (e.g., fresh homepage load or checkpoint sync before Details opened)
  const target = core.canonicalEpisodeTarget(core.readHistory(store), 1396, store);
  assert.equal(target.isFinished, false, "unknown catalog must NOT hide show as Finished");
  assert.equal(target.hasCatalog, false);
  const candidates = core.homepageContinueCandidates(core.readHistory(store), store);
  assert.equal(candidates.length, 1, "show remains visible in Continue Watching while catalog loads");
});

test("Bug 1 Repro 2: advancing from completed S1E1 to unwatched S1E2 must NOT copy S1E1 episodeTitle onto S1E2", () => {
  const core = loadCore();
  const store = makeStorage();
  core.writeEpisodeCatalog(store, 1396, [{ number: 1, count: 7 }, { number: 2, count: 13 }]);
  core.writeHistory(store, core.item("tv", 1396, "Breaking Bad", 1, 1, "off", 1000, {
    episodeTitle: "Pilot",
    progress: prog(2900, 3000, 1000, true),
  }));
  core.writeActiveEpisode(store, 1396, { season: 1, episode: 1, at: 900 });

  const target = core.canonicalEpisodeTarget(core.readHistory(store), 1396, store);
  assert.equal(target.season, 1);
  assert.equal(target.episode, 2);
  assert.equal(target.isNextUnwatched, true);
  assert.equal(target.episodeTitle, "", "S1E2 must not inherit S1E1 title 'Pilot'");

  const candidates = core.homepageContinueCandidates(core.readHistory(store), store);
  assert.equal(candidates[0].season, 1);
  assert.equal(candidates[0].episode, 2);
  assert.equal(candidates[0].episodeTitle, "", "Continue Watching card must not display previous episode title");
});

test("Bug 1 Repro 3: marking active episode manually watched advances Continue Watching and Details to next episode", () => {
  const core = loadCore();
  const store = makeStorage();
  core.writeEpisodeCatalog(store, 1396, [{ number: 1, count: 7 }]);
  const tLaunch = 5000;
  core.writeHistory(store, core.item("tv", 1396, "Breaking Bad", 1, 1, "off", tLaunch - 4000, {
    episodeTitle: "Pilot",
    progress: prog(600, 3000, tLaunch - 4000, false),
  }));
  core.writeActiveEpisode(store, 1396, { season: 1, episode: 1, at: tLaunch });

  // User marks S1E1 as watched manually
  assert.equal(core.setHistoryWatched(store, "tv", 1396, 1, 1, true), true);

  const rows = core.readHistory(store);
  const detailsTarget = core.canonicalEpisodeTarget(rows, 1396, { seasons: [{ number: 1, count: 7 }] }, store);
  const continueRow = core.homepageContinueCandidates(rows, store)[0];
  assert.equal(detailsTarget.season, 1);
  assert.equal(detailsTarget.episode, 2, "Details advances to S1E2 after manual watched");
  assert.equal(continueRow.season, 1);
  assert.equal(continueRow.episode, 2, "Continue Watching advances to S1E2 after manual watched");
});

test("Bug 1 Repro 4: completed episode followed by delayed return (>2s after completion checkpoint) still advances to next episode", () => {
  const core = loadCore();
  const store = makeStorage();
  core.writeEpisodeCatalog(store, 1396, [{ number: 1, count: 7 }]);
  // S1E1 completed at T=10000
  core.writeHistory(store, core.item("tv", 1396, "Breaking Bad", 1, 1, "off", 10000, {
    episodeTitle: "Pilot",
    progress: prog(2900, 3000, 10000, true),
  }));
  // Active pointer stamped at launch (T=5000), then user returned 8s after completion (T=18000)
  // without a newer progress sample; return handler must preserve activePointer at <= progress.updatedAt
  // AND canonicalEpisodeTarget must advance to S1E2.
  core.writeActiveEpisode(store, 1396, { season: 1, episode: 1, at: 10000 });
  const target = core.canonicalEpisodeTarget(core.readHistory(store), 1396, store);
  assert.equal(target.season, 1);
  assert.equal(target.episode, 2);
  assert.equal(target.isNextUnwatched, true);
  assert.equal(target.episodeTitle, "");
});

test("Bug 1 Edge Cases: comprehensive Continue Watching and Details parity matrix", () => {
  const core = loadCore();

  // 1. Partially watched episode
  {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 101, [{ number: 1, count: 8 }]);
    core.writeHistory(store, core.item("tv", 101, "Show A", 1, 3, "off", 1000, {
      episodeTitle: "Ep Three",
      progress: prog(1200, 3000, 1000, false),
    }));
    core.writeActiveEpisode(store, 101, { season: 1, episode: 3, at: 950 });
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 101, { seasons: [{ number: 1, count: 8 }] }, store);
    assert.equal(cw.season, 1); assert.equal(cw.episode, 3);
    assert.equal(det.season, 1); assert.equal(det.episode, 3);
    assert.equal(cw.episodeTitle, "Ep Three");
    assert.equal(core.episodeProgressFraction(cw), 0.4);
  }

  // 2. Completed episode followed by unwatched episode (both completed:true and >=95% ratio)
  for (const explicitCompleted of [true, false]) {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 102, [{ number: 1, count: 8 }]);
    core.writeHistory(store, core.item("tv", 102, "Show B", 1, 3, "off", 2000, {
      episodeTitle: "Ep Three",
      progress: prog(2880, 3000, 2000, explicitCompleted),
    }));
    core.writeActiveEpisode(store, 102, { season: 1, episode: 3, at: 1500 });
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 102, { seasons: [{ number: 1, count: 8 }] }, store);
    assert.equal(cw.season, 1); assert.equal(cw.episode, 4);
    assert.equal(det.season, 1); assert.equal(det.episode, 4);
    assert.equal(cw.episodeTitle, "");
    assert.equal(cw.isNextUnwatched, true);
    assert.equal(core.episodeProgressFraction(cw), 0);
  }

  // 3. Starting next episode and exiting shortly afterward (no checkpoint on S1E4 yet)
  {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 103, [{ number: 1, count: 8 }]);
    core.writeHistory(store, core.item("tv", 103, "Show C", 1, 3, "off", 2000, {
      episodeTitle: "Ep Three",
      progress: prog(2950, 3000, 2000, true),
    }));
    core.writeHistory(store, core.item("tv", 103, "Show C", 1, 4, "off", 2500, {
      episodeTitle: "Ep Four",
      progress: null,
    }));
    core.writeActiveEpisode(store, 103, { season: 1, episode: 4, at: 2500 });
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 103, { seasons: [{ number: 1, count: 8 }] }, store);
    assert.equal(cw.season, 1); assert.equal(cw.episode, 4);
    assert.equal(det.season, 1); assert.equal(det.episode, 4);
    assert.equal(cw.episodeTitle, "Ep Four");
    assert.equal(core.episodeProgressFraction(cw), 0);
  }

  // 4. Completing multiple consecutive episodes
  {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 104, [{ number: 1, count: 8 }]);
    core.writeActiveEpisode(store, 104, { season: 1, episode: 1, at: 1000 });
    for (const [ep, ts] of [[1, 2000], [2, 3000], [3, 4000]]) {
      core.writeHistory(store, core.item("tv", 104, "Show D", 1, ep, "off", ts, {
        episodeTitle: "Ep " + ep,
        progress: prog(2950, 3000, ts, true),
      }));
    }
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 104, { seasons: [{ number: 1, count: 8 }] }, store);
    assert.equal(cw.season, 1); assert.equal(cw.episode, 4);
    assert.equal(det.season, 1); assert.equal(det.episode, 4);
    assert.equal(cw.episodeTitle, "");
  }

  // 5 & 6. Final episode of season -> transition to next season S2E1
  {
    const store = makeStorage();
    const seasons = [{ number: 1, count: 10 }, { number: 2, count: 10 }];
    core.writeEpisodeCatalog(store, 105, seasons);
    core.writeHistory(store, core.item("tv", 105, "Show E", 1, 10, "off", 5000, {
      episodeTitle: "Season 1 Finale",
      progress: prog(2950, 3000, 5000, true),
    }));
    core.writeActiveEpisode(store, 105, { season: 1, episode: 10, at: 4500 });
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 105, { seasons }, store);
    assert.equal(cw.season, 2); assert.equal(cw.episode, 1);
    assert.equal(det.season, 2); assert.equal(det.episode, 1);
    assert.equal(cw.episodeTitle, "");
    assert.equal(cw.isNextUnwatched, true);
  }

  // 7. Final available episode of a series -> Finished
  {
    const store = makeStorage();
    const seasons = [{ number: 1, count: 10 }, { number: 2, count: 10 }];
    core.writeEpisodeCatalog(store, 106, seasons);
    core.writeHistory(store, core.item("tv", 106, "Show F", 2, 10, "off", 6000, {
      episodeTitle: "Series Finale",
      progress: prog(2990, 3000, 6000, true),
    }));
    core.writeActiveEpisode(store, 106, { season: 2, episode: 10, at: 5500 });
    const rows = core.readHistory(store);
    assert.equal(core.homepageContinueCandidates(rows, store).length, 0);
    assert.equal(core.homepageFinished(rows, store).length, 1);
    const det = core.canonicalEpisodeTarget(rows, 106, { seasons }, store);
    assert.equal(det.isFinished, true);
  }

  // 8. Out-of-order checkpoints (older checkpoint arrives after newer episode progress)
  {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 107, [{ number: 1, count: 8 }]);
    core.writeHistory(store, core.item("tv", 107, "Show G", 1, 1, "off", 1000, {
      progress: prog(2900, 3000, 1000, true),
    }));
    const launch = { asset: "tv:107", at: 1000, token: "a".repeat(32) };
    // Newer S1E2 checkpoint arrives first
    assert.equal(core.mergeEnglishCheckpoint(store, launch, {
      identity: "tv:107:1:2", position: 1500, duration: 3000, updatedAt: 4000, provider: "vidbolt", completed: false,
    }), true);
    // Older S1E1 checkpoint arrives later
    assert.equal(core.mergeEnglishCheckpoint(store, launch, {
      identity: "tv:107:1:1", position: 2950, duration: 3000, updatedAt: 2000, provider: "vidbolt", completed: true,
    }), true);
    const rows = core.readHistory(store);
    const cw = core.homepageContinueCandidates(rows, store)[0];
    const det = core.canonicalEpisodeTarget(rows, 107, { seasons: [{ number: 1, count: 8 }] }, store);
    assert.equal(cw.season, 1); assert.equal(cw.episode, 2);
    assert.equal(det.season, 1); assert.equal(det.episode, 2);
    assert.equal(cw.progress.position, 1500);
  }

  // 9. Multiple shows with independent progress + Movie Continue Watching unaffected
  {
    const store = makeStorage();
    core.writeEpisodeCatalog(store, 201, [{ number: 1, count: 10 }]);
    core.writeEpisodeCatalog(store, 202, [{ number: 1, count: 5 }, { number: 2, count: 5 }]);
    core.writeHistory(store, core.item("tv", 201, "Alpha", 1, 2, "off", 3000, {
      episodeTitle: "Alpha 2", progress: prog(900, 3000, 3000, false),
    }));
    core.writeHistory(store, core.item("tv", 202, "Beta", 1, 5, "off", 4000, {
      episodeTitle: "Beta 5", progress: prog(2950, 3000, 4000, true),
    }));
    core.writeHistory(store, core.item("movie", 550, "Fight Club", null, null, "off", 5000, {
      progress: prog(3600, 7200, 5000, false),
    }));
    core.writeHistory(store, core.item("movie", 155, "The Dark Knight", null, null, "off", 6000, {
      progress: prog(7100, 7200, 6000, true),
    }));
    const candidates = core.homepageContinueCandidates(core.readHistory(store), store);
    assert.deepEqual(Array.from(candidates, c => `${c.type}:${c.id}:${c.season || 0}:${c.episode || 0}`), [
      "movie:550:0:0",
      "tv:202:2:1",
      "tv:201:1:2",
    ]);
    assert.equal(candidates[1].episodeTitle, "");
    assert.equal(candidates[2].episodeTitle, "Alpha 2");
  }
});
