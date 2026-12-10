import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("identity loads before the phone stylesheet and leaves the player alone", () => {
  const html = read("universal-search/index.html");
  assert.ok(html.indexOf("identity.css") > 0 && html.indexOf("identity.css") < html.indexOf("mobile.css"));
  assert.equal((read("universal-search/identity.css").match(/#lg-player-overlay/g) || []).length, 1);
});
