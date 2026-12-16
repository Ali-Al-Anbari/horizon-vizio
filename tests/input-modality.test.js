import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";

// The Watch page and the player each carry this block (they deploy separately); keep them identical.
const block = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8")
  .match(/var parkedFocus = null[\s\S]*?\n {6}}, true\);/)[0];

test("mouse movement parks keyboard focus and the next navigation key restores it", () => {
  const code = block("universal-search/search.js");
  assert.strictEqual(block("video-lab/player-overlay.js"), code);

  const on = {}, attrs = {}, body = {};
  const doc = { body, activeElement: body,
    documentElement: { lang: "en", setAttribute: (name, value) => { attrs[name] = value; } },
    addEventListener: (type, handler) => { on[type] = handler; } };
  const button = { matches: () => true, getClientRects: () => [1],
    blur: () => { doc.activeElement = body; }, focus: () => { doc.activeElement = button; } };
  new Function("doc", code)(doc);
  const move = (x, buttons = 0) => on.pointermove({ pointerType: "mouse", clientX: x, clientY: 0, buttons });

  button.focus(); move(1);
  assert.deepStrictEqual([attrs["data-input"], doc.activeElement], ["mouse", body]);
  on.keydown({ key: "a" });
  assert.strictEqual(doc.activeElement, body);
  on.keydown({ key: "ArrowRight" });
  assert.deepStrictEqual([attrs["data-input"], doc.activeElement], ["keys", button]);
  move(1); // same position: the page scrolled under a resting mouse
  assert.strictEqual(doc.activeElement, button);
  move(2, 1); // dragging
  assert.strictEqual(doc.activeElement, button);
  doc.documentElement.lang = "ar"; move(3);
  assert.strictEqual(doc.activeElement, button);
});
