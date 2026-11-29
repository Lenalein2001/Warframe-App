import assert from "node:assert/strict";
import { test } from "node:test";

test("Countdowns distinguish missing schedules and update visible text only when it changes", async t => {
  globalThis.window = {};
  let tick, queries = 0, writes = 0, value = "1h 00m";
  const timer = {
    dataset: { until: "3600", done: "Ready" },
    get textContent() { return value; },
    set textContent(next) { value = next; writes++; }
  };
  globalThis.document = { hidden: false, querySelectorAll() { queries++; return [timer]; } };
  t.mock.method(globalThis, "setInterval", fn => { tick = fn; });
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const { countdown } = await import("../web/js/lib.js");
  for (const time of [null, "", "invalid"]) {
    assert.match(countdown(time), /Unknown/);
    assert.doesNotMatch(countdown(time), /data-until/);
  }
  assert.match(countdown(0, "Ready"), />Ready</);
  tick(); assert.equal(writes, 0);
  now = 3600000;
  document.hidden = true; tick(); assert.equal(queries, 1);
  document.hidden = false; tick(); tick();
  assert.equal(writes, 1); assert.equal(value, "Ready");
});
