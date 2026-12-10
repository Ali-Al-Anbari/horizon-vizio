import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../universal-search/lg-webos-adapter.js", import.meta.url), "utf8");

// A stand-in that accepts any DOM use the adapter makes while mounting.
function stub() {
  const store = {};
  return new Proxy(function () {}, {
    get(_, prop) {
      if (prop in store) return store[prop];
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === "then") return undefined;
      if (prop === "length") return 0;
      return (store[prop] = stub());
    },
    set(_, prop, value) { store[prop] = value; return true; },
    apply: () => stub()
  });
}

function mount(lgMode) {
  const handlers = [], sent = [];
  const document = stub();
  document.readyState = "complete";
  const root = { document, __HORIZON_LG_MODE__: lgMode, navigator: { userAgent: "" }, setTimeout, clearTimeout,
    HorizonSearchCore: stub(), HorizonArabicCatalog: stub(),
    MutationObserver: function () { return { observe() {}, disconnect() {} }; },
    HorizonUniversalSearch: { app: Object.assign(stub(), { onKey: event => sent.push(event) }) },
    addEventListener: (type, handler) => { if (type === "keydown") handlers.push(handler); } };
  root.window = root; root.globalThis = root;
  vm.runInNewContext(source, root);
  assert.equal(handlers.length, 1, "the adapter registers one key handler");
  const press = (keyCode, key) => handlers[0]({ keyCode, which: keyCode, key, repeat: false,
    preventDefault() {}, stopImmediatePropagation() {} });
  return { press, sent };
}

test("LG remote Back (461) reaches the app as Back", () => {
  const { press, sent } = mount(true);
  press(461, "Unidentified");
  assert.deepEqual(sent.map(event => [event.key, event.keyCode]), [["Escape", 27]]);
});

test("other keys pass through without errors on LG and elsewhere", () => {
  for (const lgMode of [true, false]) {
    const { press, sent } = mount(lgMode);
    for (const [code, key] of [[37, "ArrowLeft"], [38, "ArrowUp"], [39, "ArrowRight"], [40, "ArrowDown"], [13, "Enter"], [8, "Backspace"]]) press(code, key);
    assert.equal(sent.length, 0, "the app's own listener handles these");
  }
  const { press, sent } = mount(false);
  press(461, "Unidentified");
  assert.equal(sent.length, 0, "translation is LG only");
});
