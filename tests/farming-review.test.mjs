import assert from "node:assert/strict";
import { test } from "node:test";

test("finished-goal preview lists the reviewed goals and submits their account and signature", async () => {
  const controls = new Map();
  function control(key) {
    if (!controls.has(key)) controls.set(key, {});
    return controls.get(key);
  }
  globalThis.document = { querySelector: control, createElement: () => ({ remove() {} }) };
  globalThis.window = { dispatchEvent() {} };
  const interval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  const { default: farming } = await import("../web/js/pages/farming.js");
  globalThis.setInterval = interval;
  const board = { accountKey: "example", sig: "board-version", done: 1, inventoryKnown: true, ranksKnown: true,
    tasks: [
      { uid: "a", name: "<Zephyr>", note: "Owned", state: "done" },
      { uid: "b", name: "Cell", note: "One more needed", state: "missing" }
    ] };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([url, options.body]);
    return { ok: true, json: async () => url === "/api/tasks" ? board : { removed: 1 } };
  };
  control("#toasts").append = () => {};
  const view = { querySelector: control };
  await farming.render(view, {}, {});
  const preview = view.innerHTML.match(/<details class="finished-goals">([\s\S]*?)<\/details>/)[1];
  assert.match(preview, /&lt;Zephyr&gt; - Owned/);
  assert.doesNotMatch(preview, /Cell|<Zephyr>/);
  const [, account, sig] = preview.match(/data-account="([^"]+)" data-sig="([^"]+)"/);
  const click = control(".page").onclick;
  await click({ target: { closest: () => null } }); // Opening the disclosure performs no mutation.
  assert.equal(requests.length, 1);
  const button = { dataset: { account, sig } };
  await click({ target: { closest: selector => selector === "[data-clear]" ? button : null } });
  assert.equal(button.disabled, true);
  assert.deepEqual(requests[1], ["/api/tasks/clear", JSON.stringify({ accountKey: "example", sig: "board-version" })]);
});
