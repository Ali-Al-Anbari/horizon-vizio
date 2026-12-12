import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const window = {};
runInNewContext(readFileSync(new URL("../video-lab/episode-catalog.js", import.meta.url), "utf8"), { window });
const rows = numbers => numbers.map(number => ({ number, title: "E" + number }));
function setup(data, fail = () => false) {
  const requested = [];
  const clock = { setTimeout, clearTimeout, fetch: async url => {
    const path = url.split("/api/")[1];
    requested.push(path);
    if (fail(path)) return { ok: false };
    return { ok: true, json: async () => data[path] };
  } };
  const fallback = { resolve: async () => ({ kind: "unknown", reason: "fallback" }), current: async () => null };
  return { requested, catalog: window.HorizonEpisodes.createWatchCatalog(clock, 7, fallback) };
}
const data = {
  "title/tv/7": { seasons: [{ number: 3 }, { number: 1 }, { number: 2 }] },
  "season/tv/7/1": { episodes: rows([1, 2]) },
  "season/tv/7/2": { episodes: [] },
  "season/tv/7/3": { episodes: rows([1, 2]) },
};
const at = (season, episode) => ({ showId: 7, season, episode });
const step = async (catalog, current, direction) => {
  const result = await catalog.resolve(current, direction);
  return result.target ? [result.target.season, result.target.episode] : result.kind;
};

test("Watch catalog steps within and across seasons and stops at both ends", async () => {
  const { catalog, requested } = setup(data);
  assert.deepEqual(await step(catalog, at(1, 1), 1), [1, 2]);
  assert.deepEqual(await step(catalog, at(1, 2), 1), [3, 1]); // skips a season with nothing aired
  assert.deepEqual(await step(catalog, at(3, 1), -1), [1, 2]);
  assert.equal(await step(catalog, at(1, 1), -1), "none_known");
  assert.equal(await step(catalog, at(3, 2), 1), "none_known");
  assert.equal(requested.filter(path => path === "season/tv/7/1").length, 1);
});

test("Watch catalog falls back when it cannot answer, and retries after a failure", async () => {
  let down = true;
  const { catalog } = setup(data, () => down);
  assert.equal(await step(catalog, at(1, 1), 1), "unknown");
  down = false;
  assert.deepEqual(await step(catalog, at(1, 1), 1), [1, 2]);
  assert.equal(await step(catalog, at(1, 9), 1), "unknown");
});
