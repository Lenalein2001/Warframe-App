import assert from "node:assert/strict";
import { test } from "node:test";

function surface(t) {
  const nodes = new Map();
  const element = s => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: "", querySelector: element });
    return nodes.get(s);
  };
  globalThis.document = { querySelector: element, querySelectorAll: () => [] };
  globalThis.window = {};
  globalThis.location = { hash: "#relics" };
  t.mock.method(globalThis, "setInterval", () => 0);
  return { view: { querySelector: element, querySelectorAll: () => [] }, element };
}

test("relic guide pairs sources with compatible nodes, expires missions, and masks stale inventory", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const mission = { id: "one", node: "<Lua>", tier: "Omnia", mission: "Survival", eras: ["Lith","Meso","Neo","Axi"], expiry: 110 };
  const row = { name: "Lith T1", era: "Lith", ev: {}, counts: {}, rewards: [], needsCount: 0, source: { location: "Void / Hepit", mode: "Capture", rotation: "A" } };
  const data = { accountKey: "one", inventoryKnown: false, relics: [row, { ...row, era: "Requiem", name: "Requiem I" }], rotation: { available: true, fissures: [mission] } };
  const ticks = new Map();
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const app = { state: { account: { key: "one" } }, every: (f, ms) => ticks.set(ms,f), refresh() {} };
  await relics.render(view, new URLSearchParams("fit=Omnia&scope=all"), app);
  const list = element("[data-list]");
  assert.match(list.innerHTML, /Hepit \/ Capture \/ Rotation A/);
  assert.match(list.innerHTML, /&lt;Lua&gt; - Survival/);
  assert.doesNotMatch(list.innerHTML, /Requiem I/);
  assert.match(view.innerHTML, /Browsing the catalog/);
  assert.doesNotMatch(list.innerHTML, /None held|0 held/);
  assert.match(list.innerHTML, /href="#fissures\?era=Lith"/);
  const cell = {dataset:{opening:"Lith"}};
  view.querySelectorAll = s => s === "[data-opening]" ? [cell] : [];
  now = 111000; ticks.get(1000)();
  assert.match(cell.innerHTML, /No matching mission/);
  app.state.account.key = "two";
  await relics.render(view, new URLSearchParams(), app);
  assert.match(view.innerHTML, /Updating selected account/);
});

test("fissures link to the full compatible catalog across modes, including Void Storms", async t => {
  const { view, element } = surface(t);
  globalThis.location.hash = "#fissures?era=Lith";
  const { default: fissures } = await import("../web/js/pages/fissures.js");
  const base = { tier: "Lith", mission: "Skirmish", node: "Proxima", expiry: Date.now()/1000+100, eras: ["Lith"] };
  const data = { accountKey: "one", available: true, inventoryKnown: false, fissures: [
    { ...base, storm: true, hard: true }, { ...base, node: "Lua", tier: "Omnia", hard: true }, { ...base, tier: "Requiem", eras: ["Requiem"], node: "Kuva" }
  ] };
  const modes = ["normal","steel","storm"].map(v => ({ dataset: { v }, classList: { toggle() {} }, setAttribute() {} }));
  view.querySelectorAll = s => s === "#kind button" ? modes : [];
  globalThis.fetch = async url => ({ ok: true, json: async () => url === "/api/fissures" ? data : {} });
  await fissures.render(view, new URLSearchParams("era=Lith"), { state: { account: { key: "one" } }, every() {}, refresh() {} });
  const html = element("#list").innerHTML;
  assert.match(html, /Proxima/); assert.match(html, /Void Storm/); assert.match(html, /Lua/); assert.doesNotMatch(html, /Kuva/);
  assert.match(html, /Inventory unknown/); assert.match(html, /fit=Omnia&amp;scope=all/);
  modes[1].onclick();
  assert.match(element("#list").innerHTML, /Proxima/);
  modes[2].onclick();
  assert.match(element("#list").innerHTML, /Proxima/);
  assert.doesNotMatch(element("#list").innerHTML, /Lua/);
  modes[0].onclick();
  assert.doesNotMatch(element("#list").innerHTML, /Proxima/);
});
