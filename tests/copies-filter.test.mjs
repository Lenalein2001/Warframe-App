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
    { ...copy, uid: "a", name: "Alloy", required: 1, spare: 0, goals: [{ uid: "frame", name: "Frame", count: 1 }] },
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
  for (const [value, name] of [["crafting", "Alloy"], ["minimum", "Blade"], ["unknown", "Blade"], ["unreserved", "Cell"]]) {
    select.value = value; select.onchange();
    const html = control("tbody").innerHTML;
    assert.match(html, new RegExp(name));
    assert.equal(html.match(/<tr>/g).length, 1);
    if (value === "unknown") assert.match(html, />Unknown</);
  }
  await render(); assert.equal(select.value, "unreserved");
  data.accountKey = "two"; await render(); assert.equal(select.value, "all");
  await inventory.render(view, new URLSearchParams("tab=copies"), { state: { account: { key: "one" } } });
  assert.match(view.innerHTML, /Updating selected account/);
  assert.doesNotMatch(view.innerHTML, /data-copies/);
});
