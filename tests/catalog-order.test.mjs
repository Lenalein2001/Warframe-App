import test from "node:test";
import assert from "node:assert/strict";
import { catalogOrder, stackValue } from "../web/js/catalog-order.mjs";

const names = (items, mode) => [...items].sort(catalogOrder(mode)).map(item => item.name);

test("Inventory separates unit price, stack platinum and stack ducats", () => {
  const items = [
    { name: "A", price: null, count: 40 },
    { name: "B", price: 5, count: 4, ducats: 15 },
    { name: "C", price: 12, count: 1, ducats: 100 }
  ];
  assert.deepEqual(names(items, "price"), ["C","B","A"]);
  assert.deepEqual(names(items, "value"), ["B","C","A"]);
  assert.deepEqual(names(items, "ducats"), ["C","B","A"]);
  assert.deepEqual(names(items, "count"), ["A","B","C"]);
  assert.equal(stackValue(items[0], "value"), null);
  assert.equal(stackValue(items[1], "ducats"), 60);
});

test("Ranks, XP and requirements sort missing data last and break ties naturally", () => {
  const items = [
    { name: "Unknown", status: "unknown", points: 0, maxPoints: 3000, need: 0, have: 0 },
    { name: "A10", masteryReq: 0, maxPoints: 3000, points: 1000, need: 4, have: 3 },
    { name: "A2", masteryReq: 0, maxPoints: 6000, points: 4000, need: 3, have: 2 },
    { name: "Z", masteryReq: 8, maxPoints: 3000, points: 2500, need: 3, have: 3 }
  ];
  assert.deepEqual(names(items, "name"), ["A2","A10","Unknown","Z"]);
  assert.deepEqual(names(items, "mr"), ["A2","A10","Z","Unknown"]);
  for (const mode of ["xp", "progress"]) {
    assert.deepEqual(names(items, mode), ["Z","A2","A10","Unknown"]);
    assert.deepEqual(names([...items].reverse(), mode), names(items, mode));
  }
});

test("Names that collate equally have a stable order across input permutations", () => {
  const items = [{ name: "A2" }, { name: "A02" }, { name: "a2" }];
  for (const mode of ["name", "count", "price", "value"]) {
    assert.deepEqual(names(items, mode), ["A02", "A2", "a2"]);
    assert.deepEqual(names([...items].reverse(), mode), names(items, mode));
  }
});
