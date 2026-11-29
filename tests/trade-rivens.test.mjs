import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

globalThis.window = {};
globalThis.document = { querySelector: () => ({}) };
const response = value => ({ ok: true, json: async () => value });

test("A late price reply cannot replace a newer query, and zero, no orders and unavailable stay distinct", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/market.js");
  let debounce, resolveOld;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => { if (ms === 250) debounce = fn; return 0; });
  const input = { isConnected: true, value: "" }, body = {};
  const view = { querySelector: sel => sel === "tbody" ? body : input };
  globalThis.fetch = url => url.endsWith("old") ? new Promise(resolve => { resolveOld = resolve; })
    : Promise.resolve(response([{ name: "Current", slug: "current", sell: 0, quoted: 123 },
      { name: "Unpriced", slug: "unpriced", quoted: null, pending: false }]));
  page.render(view, new URLSearchParams("view=prices"), {});
  input.value = "old"; input.oninput(); const old = debounce();
  input.value = "new"; input.oninput(); await debounce();
  const expected = body.innerHTML;
  assert.match(expected, /Current/); assert.match(expected, /class="plat">0/);
  assert.match(expected, /No orders/); assert.match(expected, /Unavailable/);
  resolveOld(response([{ name: "Old", slug: "old", sell: 45 }])); await old;
  assert.equal(body.innerHTML, expected);
});

test("Last scan ignores overlapping polls and clears a mismatched account response", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/rivens.js");
  let reply, poll;
  globalThis.fetch = () => new Promise(resolve => { reply = value => resolve(response(value)); });
  globalThis.location = { hash: "#rivens?view=scan" };
  const panel = {}, view = { querySelector: () => panel };
  const first = page.render(view, new URLSearchParams("view=scan"), { state: { account: { key: "a" } }, every(fn) { poll = fn; } });
  reply({ accountKey: "a" }); await first;
  assert.match(panel.innerHTML, /No riven read yet/);
  const previous = poll(), late = reply;
  const current = poll(); reply({ accountKey: "a", error: "Newer result" }); await current;
  late({ accountKey: "a", error: "Obsolete" }); await previous;
  assert.match(panel.innerHTML, /Newer result/);
  const switched = poll(); reply({ accountKey: "b", error: "Private" }); await switched;
  assert.match(panel.textContent, /selected account/);
});

test("Riven overlay preserves a recoil buff's signed value and flags uncertain grades", () => {
  const html = readFileSync(new URL("../web/overlay.html", import.meta.url), "utf8");
  const root = {}, window = { ipc: { postMessage() {} } };
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],
    { window, document: { getElementById: () => root, documentElement: { style: { setProperty() {} } } } });
  window.render("riven", { weapon: "Fixture", stats: [
    { stat: "Recoil", value: -42, grade: "B", deviation: 0, negative: false },
    { stat: "Reach", value: 2, unit: "m", grade: "A", deviation: 12, outOfRange: true }
  ], positives: 2, negatives: 0 }, 1, []);
  assert.match(root.innerHTML, /-<b>42%/); assert.match(root.innerHTML, /\+<b>2m/);
  assert.match(root.innerHTML, />Check<\/span>/);
});

test("Search keeps the keyboard selection when catalog hits arrive and Escape restores the opener", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  let debounce, resolveFind, focused;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => { if (ms === 120) debounce = fn; return 0; });
  const elements = new Map();
  function element(key) {
    if (!elements.has(key)) elements.set(key, {
      hidden: true, value: "", isConnected: true, handlers: {},
      addEventListener(name, fn) { this.handlers[name] = fn; },
      setAttribute(name, value) { this[name] = value; },
      removeAttribute(name) { delete this[name]; },
      focus() { focused = this; }, querySelectorAll() { return []; }
    });
    return elements.get(key);
  }
  const opener = element("opener");
  globalThis.document = { activeElement: opener, querySelector: sel => sel.endsWith("li.sel") ? null : element(sel), querySelectorAll: () => [] };
  globalThis.fetch = () => new Promise(resolve => { resolveFind = resolve; });
  const palette = await import("../web/js/palette.js");
  palette.setPages([{ id: "market", title: "Trade", icon: "market" }, { id: "history", title: "Trade history", icon: "market" }]);
  palette.open();
  const input = element("#paletteInput");
  input.value = "trade";
  input.handlers.input({ target: input }); const lookup = debounce();
  input.handlers.keydown({ key: "ArrowDown", preventDefault() {} });
  resolveFind(response([{ kind: "part", key: "/A", name: "Trade part" }])); await lookup;
  assert.equal(input["aria-activedescendant"], "palette-hit-2");
  const hits = element("#paletteResults").innerHTML;
  assert.ok(hits.indexOf(">Trade</div>") < hits.indexOf(">Trade part</div>"));
  assert.match(hits, /aria-selected="true"[^]*?Trade history/);
  palette.close();
  assert.equal(focused, opener);
});
