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

test("Tau shows hand-ins, Bits and reserves without inventing missing balances or offers", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/standing.js");
  const { syndicate } = await import("../web/js/drawer.js");
  const fornax = { tag: "TauFornaxSyndicate", region: "Tau", kind: "other", name: "Fornax Alliance", known: true,
    title: 1, rankName: "Curiosity", guide: "Visit Garvon.", pool: "f", progress: 10, size: 22000,
    next: { name: "Feature", credits: 25000, items: [{ name: "Jack Card", count: 2, have: 4 }] },
    medallions: { standing: 4000, items: [{ count: 4, name: "Jack Card" }], capped: true } };
  const data = { accountKey: "a", account: "First", loaded: true, reset: new Date(Date.now() + 100000).toISOString(),
    pools: [{ key: "f", name: "Fornax Alliance", read: true, left: 0 }],
    syndicates: [fornax, { tag: "HighMoonSyndicate", region: "Tau", kind: "other", name: "Cleaving Glaive", guide: "Visit Catulast." },
      { tag: "HexSyndicate", kind: "other", name: "The Hex" }] };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  globalThis.location = { hash: "#standing?show=tau" };
  const app = { state: { account: { key: "a" } }, every() {}, refresh() {} };
  const view = { querySelectorAll: () => [] };
  const draw = show => page.render(view, new URLSearchParams({ show }), app);
  await draw("tau");
  assert.match(view.innerHTML, /Fornax Alliance/); assert.match(view.innerHTML, /Cleaving Glaive/);
  assert.match(view.innerHTML, /25,000 Bits/); assert.match(view.innerHTML, /4 \/ 2 Jack Card/);
  assert.match(view.innerHTML, /Standing unknown/); assert.match(view.innerHTML, /capped today/);
  assert.match(view.innerHTML, /The Hex/);
  assert.doesNotMatch(view.innerHTML, /href="#standing\?show=tau"|credits.png/);
  assert.ok(view.innerHTML.indexOf('data-syn="TauFornaxSyndicate"') < view.innerHTML.indexOf('data-syn="HexSyndicate"'));
  await draw("all");
  assert.equal(view.innerHTML.match(/data-syn="TauFornaxSyndicate"/g)?.length, 1);
  assert.match(view.innerHTML, /The Hex/);
  assert.doesNotMatch(view.innerHTML, /Tau first|tau-grid|tau-title/);
  assert.equal(view.innerHTML.match(/class="syn-grid"/g)?.length, 1);
  await draw("review");
  assert.match(view.innerHTML, /Fornax Alliance/); assert.doesNotMatch(view.innerHTML, /Cleaving Glaive/);
  const detail = syndicate({ ...fornax, pools: data.pools, exchanges: [
    { name: "Jack Card", each: 1000, have: 4, keep: 2 }, { name: "<Ace>", each: 3000, have: null, keep: 5 }] });
  assert.match(detail, /2 spare/); assert.match(detail, /&lt;Ace&gt;/);
  assert.match(detail, /Held unknown/); assert.doesNotMatch(detail, /0 spare|Nothing this syndicate offers/);
  const offers = syndicate({ ...fornax, offers: [{ name: "Cosmetic", standing: 1000, level: 1 }] });
  assert.match(offers, /1 more that cannot be traded[\s\S]*Cosmetic/);
  const hostile = syndicate({ ...fornax, title: -1, progress: -375, pools: [{ key: "f", read: false, left: 570 }] });
  assert.match(hostile, /To next rank<\/span><b>375/);
  assert.match(hostile, /Left today<\/span><b>Unknown/);
  assert.doesNotMatch(syndicate({ ...fornax, known: false, exchanges: [
    { name: "Jack Card", each: 1000, have: 3, keep: null }] }), /3 spare/);
});

test("Standing sorts known daily balances, real rank gaps and hand-ins without changing pool order", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: page } = await import("../web/js/pages/standing.js");
  const pool = (key, left, read) => ({ key, name: key, left, read });
  const data = { accountKey: "a", account: "A", loaded: true, inventoryKnown: true,
    reset: new Date(Date.now() + 60000).toISOString(),
    pools: [pool("a", 900, false), pool("b", 0, true), pool("c", 530, true)],
    syndicates: ["a", "b", "c"].map((tag, i) => ({ tag, name: tag, kind: "other", known: i > 0,
      title: 1, topRank: 5, pool: tag, size: 100, progress: i === 1 ? 99 : 1,
      medallions: { standing: i === 2 ? 300 : 0, items: [] } })) };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  globalThis.location = { hash: "#standing" };
  const sort = {}, grid = {};
  const view = { querySelectorAll: () => [], querySelector: key => key === "[data-syn-sort]" ? sort : key === ".syn-grid" ? grid : null };
  await page.render(view, new URLSearchParams(), { state: { account: { key: "a" } }, every() {} });
  const order = value => {
    sort.value = value;
    sort.onchange();
    return [...grid.innerHTML.matchAll(/data-syn="(.)"/g)].map(m => m[1]).join("");
  };
  assert.equal(order("daily"), "cba");
  assert.doesNotMatch(grid.innerHTML, /900 left/);
  assert.equal(order("rank"), "bca");
  assert.equal(order("handins"), "cab");
  assert.equal(order("name"), "abc");
  assert.deepEqual(data.pools.map(p => p.key), ["a", "b", "c"]);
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
