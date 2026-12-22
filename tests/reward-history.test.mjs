import assert from "node:assert/strict";
import { test } from "node:test";

test("reward history distinguishes quantities while both chips link to the same item", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  globalThis.window = {};
  globalThis.document = { querySelector: () => ({}), querySelectorAll: () => [] };
  const { rewards } = await import("../web/js/pages/home.js");
  const drops = [{ name: "Forma Blueprint", uid: "/Forma" },
    { name: "2X Forma Blueprint", uid: "/Forma", pickKey: "/Forma#2" }];
  const row = { account: "fixture", id: "screen", picked: "/Forma#2", drops };
  const html = rewards({ entries: [row] });
  assert.equal(html.match(/data-part="\/Forma"/g)?.length, 2);
  assert.match(html, /data-pick="\/Forma"[^>]+aria-pressed="false"/);
  assert.match(html, /data-pick="\/Forma#2"[^>]+aria-pressed="true"/);
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
  assert.doesNotMatch(rewards({ entries: [{ drops }] }), /data-pick=/);
});

test("reward history marks tied values per scan and keeps unknown prices and needs distinct", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  globalThis.window = {};
  globalThis.document = { querySelector: () => ({}), querySelectorAll: () => [] };
  const { rewards } = await import("../web/js/pages/home.js");
  const entries = [{ best: "Old pick", drops: [
    { name: "<Part>", uid: "A", price: 10, ducats: 45, needed: true },
    { name: "Part", uid: "B", price: 10, ducats: 100, needed: false },
    { name: "Part", uid: "B", price: null, ducats: 100, needed: null }
  ] }, { drops: [{ name: "Forma", uid: "C", price: 0, ducats: 0 }] }];
  const html = rewards({ entries });
  assert.equal(html.match(/class="top-price"/g)?.length, 2);
  assert.equal(html.match(/class="top-ducats"/g)?.length, 2);
  assert.equal(html.match(/Needed at scan/g)?.length, 1);
  assert.equal(html.match(/No quote/g)?.length, 1);
  assert.match(html, /&lt;Part&gt;/);
  assert.doesNotMatch(html, /<Part>|Old pick/);
});
