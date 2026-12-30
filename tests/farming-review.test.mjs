import assert from "node:assert/strict";
import { test } from "node:test";

test("Prime sets count missing copies, search part names, and bind tracking to the displayed account", async t => {
  const nodes = new Map();
  const el = key => { if (!nodes.has(key)) nodes.set(key, { append() {} }); return nodes.get(key); };
  globalThis.document = { querySelector: el, createElement: () => ({ remove() {} }) };
  globalThis.window = { dispatchEvent() {} };
  globalThis.location = { hash: "#primes" };
  globalThis.history = { replaceState() {} };
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  const { default: primes } = await import("../web/js/pages/primes.js");
  const part = { uid: "/part", name: "Receiver", need: 2, have: 1 };
  const row = { uid: "/one", name: "<First Prime>", parts: [part], have: 1, need: 2, complete: false };
  const data = { accountKey: "one", inventoryKnown: true, tracked: [], sets: [row,
    { ...row, uid: "/two", name: "Second Prime", have: 0, parts: [{ ...part, have: 0 }] }] };
  let saved, refreshes = 0;
  globalThis.fetch = async (url, options) => {
    if (options.body) { assert.equal(url, "/api/manual/task"); saved = JSON.parse(options.body); }
    return { ok: true, json: async () => options.body ? { ok: true } : data };
  };
  const app = { state: { account: { key: "one" } }, refresh: () => refreshes++ };
  const view = { querySelector: el, querySelectorAll: () => [] };
  await primes.render(view, {}, app);
  el("[data-progress]").onchange({ target: { value: "near" } });
  el("[data-search]").oninput({ target: { value: "receiver" } });
  const sets = el("[data-sets]");
  assert.match(sets.innerHTML, /&lt;First Prime&gt;/); assert.doesNotMatch(sets.innerHTML, /Second Prime/);
  assert.match(sets.innerHTML, /Receiver - 1 short/);
  assert.match(sets.innerHTML, /Per set.*Receiver <b>&times;2/);
  await sets.onclick({ target: { closest: s => s === "[data-track]" ? { dataset: { track: "/one" } } : null } });
  assert.deepEqual(saved, { accountKey: "one", uid: "/one", onBoard: true });
  assert.match(sets.innerHTML, /View farming goal/);
  data.heldRelics = { "/part": { relic: "Axi T1", refinement: "Radiant", copies: 1, chance: 10 } };
  Object.assign(data.sets[1], { ownershipKnown: true, queued: { "/part": 1 } });
  await primes.render(view, new URLSearchParams("progress=near"), app);
  assert.match(view.innerHTML, /One drop left/);
  assert.match(sets.innerHTML, /Second Prime[^]*One drop left[^]*Receiver - 1 short[^]*1 in Foundry/);
  assert.doesNotMatch(sets.innerHTML, /First Prime|2 short/);
  data.pending = 1;
  await primes.render(view, new URLSearchParams("progress=near"), app);
  assert.match(view.innerHTML, /One part short/);
  assert.match(sets.innerHTML, /First Prime/);
  assert.doesNotMatch(sets.innerHTML, /Second Prime|One drop left|in Foundry/);
  data.pending = 0;
  part.have = 4;
  row.have = 2;
  row.complete = true;
  await primes.render(view, {}, app);
  el("[data-progress]").onchange({ target: { value: "complete" } });
  assert.match(sets.innerHTML, /All parts held/);
  assert.match(sets.innerHTML, /Per set.*Receiver <b>&times;2/);
  assert.doesNotMatch(sets.innerHTML, /prime-missing|short|One drop left/);
  app.state.account.key = "two";
  await primes.render(view, {}, app);
  assert.match(view.innerHTML, /Updating selected account/);
  primes.onState(app.state); assert.equal(refreshes, 1);
  data.accountKey = "two"; data.inventoryKnown = false;
  await primes.render(view, {}, app);
  assert.match(sets.innerHTML, /Per set.*Receiver <b>&times;2/);
  assert.doesNotMatch(sets.innerHTML, /prime-missing|All parts held/);
  assert.match(sets.innerHTML, /Second Prime/); assert.match(sets.innerHTML, /Awaiting inventory/); assert.doesNotMatch(sets.innerHTML, /Still needed|parts held|class="bar/);
});

test("Farming files reached goals without writing, restores depleted goals and resets filters on switch", async t => {
  const controls = new Map();
  function control(key) {
    if (!controls.has(key)) controls.set(key, {});
    return controls.get(key);
  }
  globalThis.document = { querySelector: control, createElement: () => ({ remove() {} }) };
  globalThis.window = { dispatchEvent() {} };
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  const { default: farming } = await import("../web/js/pages/farming.js");
  const board = { accountKey: "example", sig: "board-version", done: 1, inventoryKnown: true, ranksKnown: true, pending: 1,
    tasks: [
      { uid: "a", name: "<Zephyr>", note: "Owned", state: "done" },
      { uid: "b", name: "Cell", note: "One more needed", state: "missing", cave: "current" },
      { uid: "c", name: "Yesterday", note: "Missing", state: "missing", cave: "stale" }
    ] };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([url, options.body]);
    return { ok: true, json: async () => url === "/api/tasks" ? board : { removed: 1 } };
  };
  control("#toasts").append = () => {};
  const view = { querySelector: control };
  globalThis.location = { hash: "#farming" };
  const app = { state: { account: { key: "example" } } };
  await farming.render(view, {}, app);
  assert.match(control("#board").innerHTML, /href="#inventory\?pending=1">Review 1 record awaiting inventory sync/);
  const filter = control("#goalFilter");
  filter.value = "unfinished"; filter.onchange();
  assert.doesNotMatch(control("#board").innerHTML, /data-task="a"/);
  assert.match(control("#board").innerHTML, /data-task="c"/);
  filter.value = "cave"; filter.onchange();
  assert.match(control("#board").innerHTML, /data-task="b"/);
  assert.doesNotMatch(control("#board").innerHTML, /data-task="[ac]"/);
  await farming.render(view, {}, app);
  assert.equal(filter.value, "cave");
  filter.value = "reached"; filter.onchange();
  assert.match(control("#board").innerHTML, /&lt;Zephyr&gt;/);
  assert.doesNotMatch(control("#board").innerHTML, /Cell/);
  assert.doesNotMatch(view.innerHTML, /data-clear/);
  board.tasks[0].state = "missing"; board.done = 0;
  await farming.render(view, {}, app);
  assert.doesNotMatch(control("#board").innerHTML, /data-task="a"/);
  filter.value = "unfinished"; filter.onchange();
  assert.match(control("#board").innerHTML, /data-task="a"/);
  assert.ok(requests.every(([url,body]) => url === "/api/tasks" && !body));
  Object.assign(board.tasks[1], { have: 1, need: 4 });
  Object.assign(board.tasks[2], { have: 999, need: 1000 });
  const sort = control("#goalSort");
  sort.value = "progress"; sort.onchange();
  assert.match(control("#board").innerHTML, /data-task="c".*99%.*data-task="b".*25%.*data-task="a"/s);
  assert.doesNotMatch(control("#board").innerHTML, /100%|NaN/);
  assert.deepEqual(board.tasks.map(t => t.uid), ["a", "b", "c"]);
  board.accountKey = "another";
  app.state.account.key = "another";
  board.inventoryKnown = false;
  board.tasks = [{ uid: "prime", kind: "item", name: "Ash Prime", hasRelics: true, state: "pending", note: "Awaiting confirmation" }];
  await farming.render(view, {}, app);
  assert.equal(filter.value, "unfinished");
  assert.equal(sort.value, "board");
  assert.doesNotMatch(control("#board").innerHTML, /class="bar"/);
  assert.match(control("#board").innerHTML, /Waiting for inventory sync/);
  assert.match(control("#board").innerHTML, /href="#relics\?scope=all&amp;equipment=prime&amp;from=board"/);
  assert.doesNotMatch(control("#board").innerHTML, /Cell|Zephyr/);
});

test("drawer controls submit the account from the detail response and reject invalid targets", async t => {
  const controls = new Map();
  function control(selector) {
    if (!controls.has(selector)) controls.set(selector, {
      dataset: {}, focus() {}, append() {}, querySelector: control,
      querySelectorAll: () => []
    });
    return controls.get(selector);
  }
  globalThis.document = { querySelector: control, createElement: () => ({ remove() {} }) };
  globalThis.window = {};
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", () => 0);
  const drawer = await import("../web/js/drawer.js");
  const writes = [];
  globalThis.fetch = async (url, options) => {
    if (options.body) {
      writes.push([url, JSON.parse(options.body)]);
      return { ok: false, json: async () => ({ error: "The selected account changed." }) };
    }
    const task = url.startsWith("/api/task?");
    return { ok: true, json: async () => task
      ? { accountKey: "original", uid: "/Ore", name: "Ore", kind: "resource", onBoard: true, held: { count: 1 }, target: 3 }
      : { accountKey: "original", uid: "/Gear", key: "/Gear", name: "Gear", kind: "item", manual: true, parts: [], resources: [], requires: [], task: { uid: "/Gear" } } };
  };
  drawer.setAccount("original");
  await drawer.open("task:/Ore");
  const target = control("[data-target]");
  Object.assign(target, { value: "-2", valueAsNumber: -2, reportValidity: () => false });
  await target.onchange();
  assert.equal(writes.length, 0);
  Object.assign(target, { value: "4", valueAsNumber: 4, reportValidity: () => true });
  await target.onchange();
  assert.doesNotMatch(control("#drawer").innerHTML, /data-count|One fewer|One more/);
  const board = control("[data-board]");
  board.dataset = { uid: "/Ore", board: "0" };
  await board.onclick();
  await drawer.open("/Gear");
  assert.doesNotMatch(control("#drawer").innerHTML, /Mark as mastered|data-count/);
  await board.onclick();
  await control("[data-pin]").onclick();
  assert.doesNotMatch(control("#drawer").innerHTML, /data-clear-mastery/);
  assert.deepEqual(writes.map(([url]) => url), ["/api/manual/task", "/api/manual/task",
    "/api/manual/task", "/api/manual/pin"]);
  assert.ok(writes.every(([, body]) => body.accountKey === "original"));
  assert.equal(writes[0][1].target, 4);
});

test("farming search discards results for a different account and binds Add to the displayed result", async t => {
  const controls = new Map();
  function control(selector) {
    if (!controls.has(selector)) controls.set(selector, { append() {} });
    return controls.get(selector);
  }
  globalThis.document = { querySelector: control, createElement: () => ({ remove() {} }) };
  globalThis.window = { dispatchEvent() {} };
  let search;
  t.mock.method(globalThis, "setInterval", () => 0);
  t.mock.method(globalThis, "setTimeout", (fn, ms) => { if (ms === 150) search = fn; return 0; });
  const { default: farming } = await import("../web/js/pages/farming.js");
  let resultOwner = "other", saved;
  globalThis.fetch = async (url, options) => {
    if (options.body) saved = JSON.parse(options.body);
    const data = url === "/api/tasks" ? { accountKey: "shown", tasks: [], sig: "1" }
      : url.startsWith("/api/find-task?") ? [{ key: "/Gun", accountKey: resultOwner, kind: "item", name: "Gun" }] : {};
    return { ok: true, json: async () => data };
  };
  globalThis.location = { hash: "#farming" };
  await farming.render({ querySelector: control }, {}, { state: { account: { key: "shown" } } });
  const input = control("#taskSearch");
  input.value = "Gun"; input.oninput({ target: input });
  await search();
  assert.equal(control("#taskResults").innerHTML, "");
  resultOwner = "shown";
  await search();
  const match = control("#taskResults").innerHTML.match(/data-add="([^"]+)" data-account="([^"]+)" data-kind="([^"]+)"/);
  assert.ok(match);
  const button = { dataset: { add: match[1], account: match[2], kind: match[3] } };
  await control(".page").onclick({ target: { closest: key => key === "[data-add]" ? button : null } });
  assert.deepEqual(saved, { accountKey: "shown", uid: "/Gun", onBoard: true });
});

test("Foundry and Farming discard replies after navigation and retry a mismatched account", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  for (const id of ["foundry", "farming"]) {
    const { default: page } = await import(`../web/js/pages/${id}.js`);
    globalThis.location = { hash: "#" + id };
    let reply, refreshes = 0;
    const app = { state: { account: { key: "before" }, tasks: { sig: "test" } }, refresh: () => refreshes++ };
    const view = { innerHTML: "" };
    globalThis.fetch = () => new Promise(resolve => { reply = () => resolve({ ok: true, json: async () => ({ accountKey: "before" }) }); });
    const old = page.render(view, {}, app);
    const finishFirst = reply;
    app.state.account.key = "after";
    const newer = page.render(view, {}, app);
    // The second request also sees old server state while the account is switching.
    reply();
    await newer;
    assert.match(view.innerHTML, /Updating selected account/);
    page.onState(app.state);
    assert.equal(refreshes, 1);
    location.hash = "#world";
    view.innerHTML = "World";
    finishFirst();
    await old;
    assert.equal(view.innerHTML, "World");
  }
});

test("relic planner re-ranks actual refinements for a target and distinguishes unowned vaulted sources", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { relicPlan } = await import("../web/js/farming-relics.js");
  const part = { uid: "/A&B", name: "<A>", need: 2, goals: ["Goal 1", "<Goal 2>"] };
  const second = { uid: "/B", name: "B", need: 1, goals: ["Goal 1"] };
  const parts = [part, second];
  const drops = (a, b) => [{ ...part, chance: a }, { ...second, chance: b }];
  const runs = [
    { name: "Lith A1", refinement: "Intact", owned: 2, chance: 31, parts: drops(1, 30) },
    { name: "Axi X2", refinement: "Radiant", owned: 1, chance: 12, parts: drops(10, 2) },
    { name: "<Neo N3>", refinement: "Intact", owned: 0, vaulted: true, chance: null, parts: drops(null, 2) }
  ];
  const data = { status: "ready", parts, runs, foundryKnown: false, skipped: ["<Weapon>"] };
  let rows = "";
  const body = { insertAdjacentHTML: (_, html) => { rows += html; } };
  const more = {}, select = {}, squad = {};
  const view = { querySelector: q => ({ ".relic-runs": body, "[data-more]": more, "[data-part]": select, "[data-squad]": squad })[q] };
  relicPlan(view, data, false, part.uid);
  assert.match(view.innerHTML, /Unknown|unknown/);
  assert.match(view.innerHTML, /&lt;Weapon&gt;.*excluded/);
  assert.match(view.innerHTML, /&lt;Goal 2&gt;/);
  assert.match(view.innerHTML, /show=sources&amp;part=%2FA%26B/);
  assert.ok(rows.indexOf("Axi X2") < rows.indexOf("Lith A1"));
  assert.match(rows, /Radiant \/ 1 owned/);
  assert.match(rows, /<b>10%<\/b>/);
  assert.match(rows, /href="#fissures\?era=Axi"/);
  assert.match(rows, /href="#relics\?scope=all&amp;reward=%2FA%26B"/);
  assert.match(view.innerHTML, /href="#relics\?scope=all&amp;reward=%2FA%26B">Browse relic catalog/);
  assert.doesNotMatch(rows, /Neo N3|31%/);
  assert.equal(more.hidden, true);
  rows = "";
  relicPlan(view, data, true, part.uid);
  assert.match(rows, /&lt;Neo N3&gt;/); assert.match(rows, /Vaulted/); assert.match(rows, /Unknown/);
  globalThis.location = { hash: "" };
  select.onchange({ target: { value: second.uid } });
  assert.equal(location.hash, "#farming?plan=relics&show=sources&part=%2FB");
  rows = "";
  relicPlan(view, { ...data, runs: Array(41).fill(runs[0]) }, false, "");
  assert.equal(rows.match(/<li>/g).length, 40); assert.equal(more.hidden, false);
  more.onclick(); assert.equal(rows.match(/<li>/g).length, 41); assert.equal(more.hidden, true);
  rows = "";
  relicPlan(view, data, false, part.uid, "4");
  assert.match(rows, /34\.39%/);
  assert.match(rows, /3\.94%/);
  assert.match(view.innerHTML, /show=sources&amp;part=%2FA%26B&amp;squad=4/);
  assert.match(view.innerHTML, /scope=all&amp;reward=%2FA%26B&amp;squad=4/);
  squad.onchange({ target: { value: "2" } });
  assert.equal(location.hash, "#farming?plan=relics&part=%2FA%26B&squad=2");
  for (const [chance, label] of [[null,"Unknown"],[-5,"Unknown"],[101,"Unknown"],[0,"0%"],[100,"100%"],[99.999,"&gt;99.99%"],[0.00001,"&lt;0.01%"]]) {
    rows = "";
    relicPlan(view, { ...data, runs: [{ ...runs[0], chance }] }, false, "", "4");
    assert.ok(rows.includes("<b>" + label + "</b>"));
  }
});

test("planner catalog fallback keeps the selected reward when the account inventory is missing or pending", async t => {
  const { relicPlan } = await import("../web/js/farming-relics.js");
  const view = {};
  for (const status of ["inventory", "pending", "goals", "catalog"]) {
    relicPlan(view, { status }, true, "/Blade&A", "4");
    assert.match(view.innerHTML, /href="#relics\?scope=all&amp;reward=%2FBlade%26A&amp;squad=4&amp;show=sources">Browse relic catalog/);
    assert.doesNotMatch(view.innerHTML, /Ranked relic runs|in squad|owned/);
  }
  const controls = new Map();
  const surface = { querySelector: key => { if (!controls.has(key)) controls.set(key, {}); return controls.get(key); } };
  relicPlan(surface, { status: "ready", parts: [{ uid: "other", name: "Other", need: 1, goals: ["Goal"] }], runs: [] }, false, "/Blade&A");
  assert.match(surface.innerHTML, /This reward is not among your listed missing parts/);
  assert.match(surface.innerHTML, /reward=%2FBlade%26A/);
});

test("relic planner drops stale replies during account switches and refreshes after a covering sync", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: farming } = await import("../web/js/pages/farming.js");
  globalThis.location = { hash: "#farming?plan=relics" };
  const params = new URLSearchParams("plan=relics");
  const state = { account: { key: "one" }, sources: { inventory: { baseline: 1, pendingSig: "pick" } }, tasks: { sig: "board" } };
  let refreshes = 0, reply;
  const app = { state, refresh: () => refreshes++ }, view = {};
  globalThis.fetch = url => {
    assert.equal(url, "/api/tasks/relics");
    return new Promise(resolve => { reply = data => resolve({ ok: true, json: async () => data }); });
  };
  const previous = farming.render(view, params, app);
  const oldReply = reply;
  state.account.key = "two";
  const current = farming.render(view, params, app);
  reply({ accountKey: "two", status: "pending" });
  await current;
  oldReply({ accountKey: "one", status: "ready", parts: [] });
  await previous;
  assert.match(view.innerHTML, /Review pending records/);
  farming.onState(state); assert.equal(refreshes, 0);
  state.sources.inventory = { baseline: 2, pendingSig: "" };
  farming.onState(state); assert.equal(refreshes, 1);
  const mismatch = farming.render(view, params, app);
  assert.doesNotMatch(view.innerHTML, /Review pending records/);
  reply({ accountKey: "one", status: "goals" }); await mismatch;
  assert.match(view.innerHTML, /Updating selected account/);
  farming.onState(state); assert.equal(refreshes, 2);
  const duringSync = farming.render(view, params, app);
  state.sources.inventory.pendingSig = "new reward";
  reply({ accountKey: "two", status: "ready", parts: [] });
  await duringSync;
  assert.match(view.innerHTML, /Updating selected account/);
});

test("Foundry orders finished jobs first and keeps their original claim slots", async () => {
  const { orderedJobs } = await import("../web/js/foundry-queue.js");
  const jobs = [{ done: 20 }, { done: null }, { done: 10 }, { done: 10 }, { done: 25 }];
  const before = orderedJobs(jobs, 10);
  assert.deepEqual(before.map(x => [x.index, x.state]), [[2,"ready"], [3,"ready"], [0,"building"], [4,"building"], [1,"untimed"]]);
  assert.deepEqual(orderedJobs(jobs, 25).map(x => x.state), ["ready","ready","ready","ready","untimed"]);
  assert.equal(jobs[before[0].index], jobs[2]);
});

test("Overview, Mastery and Foundry discard delayed replies after an account switch or navigation", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  for (const name of ["home", "mastery", "foundry"]) {
    const { default: page } = await import(`../web/js/pages/${name}.js`);
    globalThis.location = { hash: "#" + name };
    const app = { state: { account: { key: "one" } }, refresh() {} }, view = {};
    let reply;
    globalThis.fetch = () => new Promise(resolve => { reply = key => resolve({ ok: true, json: async () => ({ accountKey: key }) }); });
    const params = new URLSearchParams();
    const old = page.render(view, params, app), oldReply = reply;
    app.state = { account: { key: "two" } };
    const newer = page.render(view, params, app);
    reply("one");
    await newer;
    assert.match(view.innerHTML, /selected account/);
    view.innerHTML = "second account";
    oldReply("one");
    await old;
    assert.equal(view.innerHTML, "second account");
    const leaving = page.render(view, params, app);
    location.hash = "#other";
    view.innerHTML = "other page";
    reply("two");
    await leaving;
    assert.equal(view.innerHTML, "other page");
  }
});

test("Owned-to-level shortcut clears old search filters, excludes mastered gear and preserves unknown ownership", async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  const { default: mastery } = await import("../web/js/pages/mastery.js");
  const nodes = new Map();
  const element = key => { if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key); };
  globalThis.document = { querySelector: element };
  globalThis.location = { hash: "#mastery" };
  globalThis.history = { replaceState: (_, __, hash) => { location.hash = hash; } };
  const row = { uid: "/a", name: "Held", owned: 1, status: "leveling", category: "Primary", rank: 5, maxRank: 30, points: 500, maxPoints: 3000 };
  const response = { accountKey: "gear", inventoryKnown: true, masteryKnown: true, items: [row,
    { ...row, name: "Nearly finished", rank: 29, points: 2900 },
    { ...row, name: "Dual weapon", status: "missing", owned: 0, parts: [{ need: 2, have: 1 }, { need: 1, have: 4 }] },
    { ...row, name: "Uncovered", owned: 0, ownershipKnown: false },
    { ...row, name: "Sold", owned: 0, ownershipKnown: true },
    { ...row, name: "Finished", status: "mastered" }] };
  globalThis.fetch = async () => ({ ok: true, json: async () => response });
  const app = { state: { account: { key: "gear" } }, refresh() {} }, view = { querySelectorAll: () => [] };
  await mastery.render(view, new URLSearchParams(), app);
  assert.match(element("#tb").innerHTML, /ownership unknown/);
  assert.match(element("#tb").innerHTML, /reacquire/);
  assert.match(element("#tb").innerHTML, /2\/3 parts or blueprints/);
  element("#q").oninput({ target: { value: "Sold" } });
  location.hash = "#mastery?show=owned";
  await mastery.render(view, new URLSearchParams("show=owned"), app);
  assert.equal(element("#cnt").textContent, "2 items");
  assert.match(element("#tb").innerHTML, /Nearly finished[\s\S]*Held/);
  assert.match(element("#tb").innerHTML, /2,500 mastery XP/);
  assert.doesNotMatch(element("#tb").innerHTML, /Uncovered|Sold|Finished/);
});
