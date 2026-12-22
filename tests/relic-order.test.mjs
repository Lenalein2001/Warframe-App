import assert from "node:assert/strict";
import { test } from "node:test";
import { filterRelics } from "../web/js/relic-filters.js";

test("relics use numeric name order when selected ranking ties", () => {
  const rows = [
    { name: "Lith A10", era: "Lith", needsCount: 2, total: 4, rewards: [] },
    { name: "Lith A2", era: "Lith", needsCount: 2, total: 4, rewards: [] },
    { name: "Lith A1", era: "Lith", needsCount: 3, total: 1, rewards: [] },
    { name: "Meso B1", era: "Meso", needsCount: 2, total: 4, rewards: [] }
  ];
  const rank = filters => filterRelics(rows, [], { q: "", ...filters }, new Map()).map(r => r.relic.name);
  assert.deepEqual(rank({ sort: "name", era: "Lith" }), ["Lith A1", "Lith A2", "Lith A10"]);
  assert.deepEqual(rank({ sort: "need" }), ["Lith A1", "Lith A2", "Lith A10", "Meso B1"]);
  assert.deepEqual(rank({ sort: "copies" }), ["Lith A2", "Lith A10", "Meso B1", "Lith A1"]);
  assert.deepEqual(rows.map(r => r.name), ["Lith A10", "Lith A2", "Lith A1", "Meso B1"]);
});

test("farming ranks by chance first and uses numeric relic names for ties", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  globalThis.window = {};
  globalThis.document = { querySelector: () => ({}) };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const { relicPlan } = await import("../web/js/farming-relics.js");
  const part = { uid: "/part", name: "Part", need: 1, goals: [] };
  const runs = [["Lith A10", 10], ["Lith A2", 10], ["Lith A1", 2], ["Axi X1", 20]]
    .map(([name, chance]) => ({ name, chance, refinement: "Intact", owned: 1, parts: [{ ...part, chance }] }));
  for (const target of ["", part.uid]) {
    let rows = "";
    const body = { insertAdjacentHTML: (_, html) => { rows += html; } };
    const controls = { ".relic-runs": body, "[data-more]": {}, "[data-part]": {}, "[data-squad]": {} };
    relicPlan({ querySelector: key => controls[key] }, { status: "ready", foundryKnown: true, parts: [part], runs }, false, target);
    const order = ["Axi X1", "Lith A2", "Lith A10", "Lith A1"].map(name => rows.indexOf(`data-relic="${name}"`));
    assert.ok(order.every(i => i >= 0));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  }
  assert.equal(runs[0].name, "Lith A10");
});
