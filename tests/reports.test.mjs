import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.window = {};
globalThis.document = { querySelector: () => ({}) };

test("World separates current events from weekly rotations and vendor stock", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/world.js");
  const now = Date.now(), later = new Date(now + 1000).toISOString();
  const response = { accountKey: "a", cycles: [], events: [
    { name: "<Active>", expiry: later, score: 0, goal: 30 },
    { name: "Ended fixture", expiry: new Date(now - 1000).toISOString() }],
    error: "Schedule offline", varzia: { location: "Bazaar", expiry: later } };
  const view = {}, timers = [], app = { state: { account: { key: "a" } }, every: fn => timers.push(fn), refresh() {} };
  globalThis.fetch = async () => ({ ok: true, json: async () => response });
  globalThis.location = { hash: "#world" };
  await page.render(view, new URLSearchParams(), app);
  assert.match(view.innerHTML, /&lt;Active&gt;/); assert.match(view.innerHTML, /0 \/ 30/);
  assert.match(view.innerHTML, /last available schedule/); assert.doesNotMatch(view.innerHTML, /Ended fixture|Bazaar/);
  t.mock.method(Date, "now", () => now + 1500);
  await timers[0](); assert.doesNotMatch(view.innerHTML, /&lt;Active&gt;/);
  await page.render(view, new URLSearchParams("view=vendors"), app);
  assert.match(view.innerHTML, /Bazaar/); assert.doesNotMatch(view.innerHTML, /weekly Circuit rewards/i);
  delete response.cycles;
  await page.render(view, new URLSearchParams("view=weekly"), app);
  assert.match(view.innerHTML, /Weekly Circuit rewards/); assert.match(view.innerHTML, /Schedule offline/);
});

test("World and Standing discard a late initial reply, stale minute refresh and previous navigation", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  for (const name of ["standing", "world"]) {
    const { default: page } = await import(`../web/js/pages/${name}.js`);
    globalThis.location = { hash: "#" + name };
    let reply, timer, refreshes = 0;
    const app = { state: { account: { key: "a" } }, refresh: () => refreshes++, every: fn => { timer = fn; } };
    const view = { querySelectorAll: () => [] }, params = new URLSearchParams();
    globalThis.fetch = () => new Promise(resolve => { reply = key => resolve({ ok: true, json: async () => ({ accountKey: key, account: key, error: key, loaded: false }) }); });
    const first = page.render(view, params, app), old = reply;
    app.state.account.key = "b"; page.onState(app.state); assert.equal(refreshes, 1);
    const second = page.render(view, params, app); reply("b"); await second;
    const expected = view.innerHTML;
    old("a"); await first; assert.equal(view.innerHTML, expected);
    const polling = timer(); reply("a"); await polling;
    assert.match(view.innerHTML, /Loading selected account/);
    page.onState(app.state); assert.equal(refreshes, 2);
    const leaving = page.render(view, params, app); location.hash = "#other"; view.innerHTML = "Other page";
    reply("b"); await leaving; assert.equal(view.innerHTML, "Other page");
  }
});

test("World vendor stock distinguishes unknown, sold out, and an expired listing", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/world.js");
  const now = Date.now() / 1000, deal = { item: "Fixture item", expiry: now + 60, price: 10 };
  const data = { accountKey: "a", cycles: [], darvo: deal, baro: { active: true, location: "Stale relay", expiry: now - 1 } };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  globalThis.location = { hash: "#world?view=vendors" };
  const view = {}, app = { state: { account: { key: "a" } }, every() {}, refresh() {} };
  const draw = () => page.render(view, new URLSearchParams("view=vendors"), app);
  await draw();
  assert.match(view.innerHTML, /Stock unknown/); assert.doesNotMatch(view.innerHTML, /Sold out|Stale relay|-0%/);
  Object.assign(deal, { stock: 2, sold: 2 });
  await draw(); assert.match(view.innerHTML, /Sold out/);
  deal.expiry = now - 1;
  await draw(); assert.match(view.innerHTML, /Waiting for the next deal/); assert.doesNotMatch(view.innerHTML, /Fixture item|Sold out/);
});

test("Settings binds a delayed file choice to the account that opened it and requires a second click to clear", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  const { wireSources } = await import("../web/js/pages/settings.js");
  const controls = new Map();
  const root = { isConnected: true, dataset: {}, querySelector(sel) {
    if (!controls.has(sel)) controls.set(sel, {});
    return controls.get(sel);
  }};
  const get = name => root.querySelector(`[data-act="${name}"]`);
  const picker = { click() {}, files: [{ text: async () => '{"MiscItems":[]}' }] };
  globalThis.document = { querySelector: sel => sel === "#filePick" ? picker : { append() {} }, createElement: () => ({}) };
  globalThis.window = { dispatchEvent() {} };
  globalThis.location = { hash: "#settings" };
  const posts = [];
  globalThis.fetch = async (url, opt) => { posts.push([url, JSON.parse(opt.body)]); return { ok: true, json: async () => ({ ok: true }) }; };
  const state = { account: { key: "a" }, sources: { profile: {}, inventory: { baseline: 4, pendingSig: "", source: "fixture" }, eeLog: {}, market: {} } };
  wireSources(root, state);
  const cancelled = get("inventory").onclick();
  picker.oncancel(); await cancelled; assert.equal(posts.length, 0);
  const choosing = get("inventory").onclick();
  wireSources(root, { ...state, account: { key: "b" } });
  await picker.onchange(); await choosing;
  assert.deepEqual(posts.pop(), ["/api/sources/inventory", { accountKey: "a", file: { MiscItems: [] } }]);
  wireSources(root, state);
  await get("forget").onclick(); assert.match(root.innerHTML, /Confirm clear/); assert.equal(posts.length, 0);
  get("cancelClear").onclick(); assert.doesNotMatch(root.innerHTML, /Confirm clear/);
  await get("forget").onclick(); await get("forget").onclick();
  assert.deepEqual(posts.pop(), ["/api/inventory/clear", { accountKey: "a", baseline: 4, pendingSig: "" }]);
});
