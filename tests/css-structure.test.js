import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// A stray declaration block silently swallows the next rule in every browser, so catch it before it ships.
function problems(css) {
  const found = [];
  let depth = 0, line = 1, topLevel = "", atRule = [];
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") { const end = css.indexOf("*/", i + 2); const skipped = css.slice(i, end < 0 ? css.length : end + 2); line += skipped.split("\n").length - 1; i = end < 0 ? css.length : end + 1; continue; }
    if (ch === '"' || ch === "'") { let j = i + 1; while (j < css.length && css[j] !== ch) j += css[j] === "\\" ? 2 : 1; i = j; continue; }
    if (ch === "\n") line += 1;
    if (ch === "{") { depth += 1; if (depth === 1) topLevel = ""; continue; }
    if (ch === "}") { depth -= 1; if (depth < 0) { found.push("unmatched } at line " + line); depth = 0; } topLevel = ""; continue; }
    if (depth === 0) {
      topLevel += ch;
      if (ch === ";" && !/^\s*@/.test(topLevel)) found.push("declaration outside a rule at line " + line);
      if (ch === ";") topLevel = "";
    }
  }
  if (depth !== 0) found.push("unclosed { at end of file");
  return found;
}

for (const dir of ["universal-search", "video-lab"]) {
  const base = path.join(here, "..", dir);
  for (const file of fs.readdirSync(base).filter(name => name.endsWith(".css"))) {
    test(dir + "/" + file + " has balanced rules and no stray declarations", () => {
      assert.deepEqual(problems(fs.readFileSync(path.join(base, file), "utf8")), []);
    });
  }
}

test("the checker finds the orphaned declaration block that used to sit in search.css", () => {
  assert.ok(problems("a { color: red; }\n  border: 1px solid;\n  padding: 0;\n}\nb { color: blue; }").length > 0);
});

const read = file => fs.readFileSync(path.join(here, "..", file), "utf8");

test("focus transitions animate paint properties only, never layout (no transition: all)", () => {
  for (const file of ["universal-search/search.css", "universal-search/identity.css", "universal-search/mobile.css"]) {
    assert.doesNotMatch(read(file), /transition:\s*all\b/, file);
  }
});

test("a result badge carries no backdrop blur on TV and desktop, and the control masks hold no permanent layer", () => {
  assert.match(read("universal-search/identity.css"), /html:not\(\.hz-mobile\) \.search-badge \{[^}]*backdrop-filter: none/);
  assert.doesNotMatch(read("video-lab/player-overlay.css"), /will-change/);
});
