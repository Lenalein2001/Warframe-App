import assert from "node:assert/strict";
import { test } from "node:test";

test("World groups current activities and keeps alert identifiers readable", async t => {
  globalThis.window = {};
  globalThis.document = { querySelector: () => ({}) };
  globalThis.location = { hash: "#world" };
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/world.js");
  const response = {
    accountKey: "a", cycles: [],
    alerts: [
      { type: "Defense", node: "TauNode151", faction: "FC_DAZNANAH", reward: "H M Syndicate Medallion F" },
      { type: "Capture", node: "<Earth>", faction: "Corpus",
        rewards: [{ name: "Forma", count: 2 }, { name: "10000 credits" }, { name: "<unsafe>" }] }
    ]
  };
  globalThis.fetch = async () => ({ ok: true, json: async () => response });
  const view = {};
  await page.render(view, new URLSearchParams(), { state: { account: { key: "a" } }, every() {}, refresh() {} });
  const html = view.innerHTML;
  assert.match(html, /world-active[\s\S]*World events[\s\S]*Bounties[\s\S]*Alerts[\s\S]*Invasions[\s\S]*world-missions[\s\S]*Sortie[\s\S]*Arbitration/);
  assert.match(html, /Defense &middot; Tau node 151/);
  assert.match(html, /Daznanah/);
  assert.match(html, /Syndicate Medallion \(F\)/);
  assert.match(html, /Capture &middot; &lt;Earth&gt;/);
  assert.match(html, /2&times; Forma/);
  assert.ok(html.includes((10000).toLocaleString() + " credits"));
  assert.match(html, /&lt;unsafe&gt;/);
});
