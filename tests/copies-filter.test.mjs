import assert from "node:assert/strict";
import { test } from "node:test";

test("copies filters distinguish reservations, minimums and unknown balances across profiles", async () => {
  const controls = new Map();
  function control(selector) {
    if (!controls.has(selector)) controls.set(selector, { querySelector: control, addEventListener() {} });
    return controls.get(selector);
  }
  globalThis.document = { querySelector: control };
  globalThis.window = {};
  globalThis.location = { hash: "#inventory?tab=copies" };
  const interval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  const { default: inventory } = await import("../web/js/pages/inventory.js");
  globalThis.setInterval = interval;
  const copy = { minimum: 0, required: 0, owned: 1, spare: 1, goals: [] };
  const data = { accountKey: "one", complete: true, hasInventory: true, pending: 0, copies: [
    { ...copy, uid: "a", name: "Alloy", required: 3, spare: 0, detailKey: "lookup:/alloy", goals: [{ uid: "frame", name: "Frame", count: 3 }] },
    { ...copy, uid: "b", name: "Blade", minimum: 1, owned: null, spare: null, masteredWeapon: true },
    { ...copy, uid: "c", name: "Cell" }
  ] };
  globalThis.fetch = async url => {
    assert.equal(url, "/api/inventory/copies");
    return { ok: true, json: async () => data };
  };
  const view = { querySelector: control };
  const render = () => inventory.render(view, new URLSearchParams("tab=copies"), { state: { account: { key: data.accountKey } } });
  await render();
  const select = control("[data-balance]");
  for (const [value, name] of [["crafting", "Alloy"], ["shortage", "Alloy"], ["minimum", "Blade"], ["unknown", "Blade"], ["unreserved", "Cell"]]) {
    select.value = value; select.onchange();
    const html = control("tbody").innerHTML;
    assert.match(html, new RegExp(name));
    assert.equal(html.match(/<tr>/g).length, 1);
    if (value === "unknown") assert.match(html, />Unknown</);
    if (value === "shortage") assert.match(html, /Need 2 more.*data-copy-source="lookup:\/alloy"/);
  }
  await render(); assert.equal(select.value, "unreserved");
  data.copies[0].spare = null; data.pending = 1;
  select.value = "shortage"; select.onchange();
  assert.equal(control("tbody").innerHTML, "");
  data.accountKey = "two"; await render(); assert.equal(select.value, "all");
  await inventory.render(view, new URLSearchParams("tab=copies"), { state: { account: { key: "one" } } });
  assert.match(view.innerHTML, /Updating selected account/);
  assert.doesNotMatch(view.innerHTML, /data-copies/);
});

test("pending review follows corrected picks and suppresses stale account responses", async t => {
  globalThis.document = { querySelector: () => null };
  globalThis.location = { hash: "#inventory?pending=1" };
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: inventory } = await import("../web/js/pages/inventory.js");
  const data = { accountKey: "one", pending: 3, pendingGroups: [
    { uid: "/A&B", name: "<Goal>", kind: "pick", records: 2, onBoard: true },
    { uid: "/Other", name: "<Other>", kind: "claim", records: 1, onBoard: false }
  ] };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const view = { querySelector: () => null };
  let refreshes = 0;
  const state = { account: { key: "one" }, sources: { inventory: { pendingSig: "first", baseline: 0 } } };
  const app = { state, refresh: () => refreshes++ };
  const params = new URLSearchParams("pending=1");
  await inventory.render(view, params, app);
  assert.match(view.innerHTML, /class="pending-records" open/);
  assert.match(view.innerHTML, /3 records awaiting inventory sync/);
  assert.match(view.innerHTML, /task%3A%2FA%26B">&lt;Goal&gt;<\/a> - Relic pick\s+\(2 records\)/);
  assert.match(view.innerHTML, /&lt;Other&gt; - Foundry collection/);
  inventory.onState(state);
  assert.equal(refreshes, 0);
  state.sources.inventory.pendingSig = "corrected";
  inventory.onState(state);
  assert.equal(refreshes, 1);
  view.querySelector = () => ({ open: false });
  await inventory.render(view, params, app);
  assert.doesNotMatch(view.innerHTML, /class="pending-records" open/);
  inventory.onState(state);
  assert.equal(refreshes, 1);
  state.account.key = "two";
  for (const tab of ["items", "changes"]) {
    await inventory.render(view, new URLSearchParams({ tab }), app);
    assert.match(view.innerHTML, /Updating selected account/);
    assert.doesNotMatch(view.innerHTML, /Goal|Other/);
  }
});
