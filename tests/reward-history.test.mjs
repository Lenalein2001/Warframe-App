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
