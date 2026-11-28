import assert from "node:assert/strict";
import { test } from "node:test";

// The shared UI module registers a countdown timer and image callbacks on import.
globalThis.window = {};
const interval = globalThis.setInterval;
globalThis.setInterval = () => 0;
const { changesPanel, defaultChangeFilters } = await import("../web/js/inventory-changes.js");
globalThis.setInterval = interval;

function panel() {
  const controls = new Map();
  return {
    innerHTML: "",
    querySelector(selector) {
      const marker = selector.replace(/^[.\[]|\]$/g, "");
      assert.ok(this.innerHTML.includes(marker), `Missing control: ${selector}`);
      if (!controls.has(selector)) controls.set(selector, { focus() { this.focused = true; } });
      return controls.get(selector);
    }
  };
}

const snapshot = { from: 100, to: 200, items: [], currencies: [], goals: [] };
test("missing baseline, complete comparison, and limited coverage have distinct messages", () => {
  for (const [data, message] of [
    [{ ...snapshot, from: null }, "two consecutive confirmed inventories"],
    [snapshot, "No item or currency changes recorded"],
    [{ ...snapshot, limited: true }, "No changes found in the comparable quantities"]
  ]) {
    const view = panel();
    changesPanel(view, data, defaultChangeFilters());
    assert.ok(view.innerHTML.includes(message));
    assert.ok(!view.innerHTML.includes("data-direction"));
  }
});

test("increases, decreases, and goal filters compose without changing either snapshot", () => {
  const data = { ...snapshot, limited: true,
    currencies: [{ name: "Credits", before: 4, after: 0, delta: -4 }],
    items: Object.freeze([
      { name: "Zephyr", before: 1, after: 3, delta: 2, goals: [] },
      { name: "<Cell>", before: 0, after: 1, delta: 1, goals: [{ name: "<Goal>", uid: "/A&B" }] }
    ])
  };
  const view = panel();
  changesPanel(view, data, defaultChangeFilters());
  const get = s => view.querySelector(s);
  const table = get("tbody"), direction = get("[data-direction]"), goals = get("[data-goals]");
  assert.match(table.innerHTML, /Credits[\s\S]*&lt;Cell&gt;[\s\S]*Zephyr/);
  assert.match(table.innerHTML, /task%3A%2FA%26B/);
  assert.match(table.innerHTML, /&lt;Goal&gt;/);
  assert.match(view.innerHTML, /Some quantities could not be compared/);
  direction.value = "down"; direction.onchange();
  assert.match(table.innerHTML, /Credits/);
  assert.doesNotMatch(table.innerHTML, /Zephyr/);
  goals.checked = true; goals.onchange();
  assert.equal(table.innerHTML, "");
  assert.equal(get("[data-empty]").hidden, false);
  direction.value = "up"; direction.onchange();
  assert.equal(get("[data-count]").textContent, "1 change");
  assert.match(table.innerHTML, /&lt;Cell&gt;/);
  get("[data-reset]").onclick();
  assert.equal(direction.focused, true);
  assert.equal(get("[data-count]").textContent, "3 changes");
});

test("large syncs start with 80 rows, load more on request, and reset paging on filter changes", () => {
  const view = panel(), filters = defaultChangeFilters();
  const data = { ...snapshot, items: Array.from({ length: 180 }, (_, i) => ({ name: String(i), delta: 1, before: 0, after: 1 })) };
  changesPanel(view, data, filters);
  const count = view.querySelector("[data-count]"), more = view.querySelector("[data-more]");
  assert.equal(count.textContent, "80 of 180 changes");
  assert.equal((view.querySelector("tbody").innerHTML.match(/<tr>/g) || []).length, 80);
  more.onclick(); more.onclick();
  assert.equal(more.hidden, true);
  assert.equal(count.textContent, "180 changes");
  const direction = view.querySelector("[data-direction]");
  direction.value = "up"; direction.onchange();
  assert.equal(count.textContent, "80 of 180 changes");
  changesPanel(view, data, filters);
  assert.equal(direction.value, "up");
});
