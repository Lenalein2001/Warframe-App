import test from "node:test";
import assert from "node:assert/strict";
import { orderSets, planSet } from "../web/js/prime-plan.mjs";

const data = { inventoryKnown: true, heldRelics: {
  barrel: { relic: "Axi X1", chance: 10, copies: 4, refinement: "Radiant" },
  bp: { relic: "Lith A1", chance: 25.33, copies: 1, refinement: "Intact" }
} };
const base = { name: "Example", ownershipKnown: true, owned: 0, need: 3, have: 1, parts: [
  { uid: "barrel", name: "Barrel", need: 2, have: 1, price: 5 },
  { uid: "bp", name: "Blueprint", need: 1, have: 0, price: 13 }
] };

test("Suggested favors a finishable new set, then the best remaining chance per opening", () => {
  const rows = [
    { ...base, name: "Owned", owned: 1 },
    { ...base, name: "Unknown", ownershipKnown: false },
    { ...base, name: "Missing two", setPrice: 75 },
    { ...base, name: "Missing one", queued: { bp: 1 } },
    { ...base, name: "Mastered", status: "mastered" },
    { ...base, name: "Missing one common", queued: { barrel: 1 } }
  ].map(set => planSet(set, data));
  const first = mode => [...rows].sort(orderSets(mode, true))[0];
  assert.equal(first("suggested").set.name, "Missing one common");
  assert.equal(first("odds").best.chance, 25.33);
  assert.equal(first("cost").cost, 5);
  assert.equal(first("value").set.name, "Missing two");
  assert.equal(first("name").set.name, "Mastered");
  assert.equal(rows[2].cost, 18);
  assert.equal(rows[3].best.refinement, "Radiant");
  assert.equal(rows[3].parts[1].held, null);
  assert.equal(rows.filter(row => row.target).length, 3);
});

test("Part costs require full quotes and the actual quantity still missing", () => {
  const parts = [{ ...base.parts[0], need: 4 }, { ...base.parts[1], price: null }];
  assert.equal(planSet({ ...base, parts }, data).cost, null);
  const row = planSet({ ...base, parts, queued: { barrel: 1, bp: 1 } }, data);
  assert.equal(row.cost, 10);
  assert.equal(row.remaining, 2);
  assert.equal(row.parts[0].gap, 3);
});

test("No personal recommendation or shopping estimate survives pending, partial or unverified data", () => {
  for (const patch of [{ pending: 1 }, { inventoryKnown: false }, { heldRelics: null }]) {
    const row = planSet(base, { ...data, ...patch });
    assert.ok(!row.target && !row.best);
    assert.equal(row.cost, null);
    assert.ok(row.parts.every(p => !p.held));
  }
});

test("One drop left needs an eligible set and counts only confirmed work in progress", () => {
  const set = { ...base, queued: { barrel: 1 } };
  assert.equal(planSet(set, data).oneLeft, true);
  for (const patch of [{ owned: 1 }, { building: true }, { status: "mastered" },
    { ownershipKnown: false }, { queued: { barrel: 1, bp: 1 } }])
    assert.equal(planSet({ ...set, ...patch }, data).oneLeft, false);
  for (const patch of [{ pending: 1 }, { heldRelics: null }]) {
    const row = planSet(set, { ...data, ...patch });
    assert.equal(row.remaining, 2);
    assert.equal(row.oneLeft, false);
  }
});

test("Duplicate display names use IDs to break set and part ties", () => {
  const parts = [
    { uid: "z", name: "Part", need: 1, have: 0 },
    { uid: "a", name: "Part", need: 1, have: 0 }
  ];
  assert.deepEqual(planSet({ ...base, parts }, data).parts.map(p => p.part.uid), ["a", "z"]);
  const rows = ["z", "a"].map(uid => planSet({ ...base, uid }, data));
  assert.deepEqual(rows.sort(orderSets("name", true)).map(r => r.set.uid), ["a", "z"]);
});
