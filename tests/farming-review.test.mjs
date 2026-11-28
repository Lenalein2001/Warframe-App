import assert from "node:assert/strict";
import { test } from "node:test";

test("finished-goal preview lists the reviewed goals and submits their account and signature", async t => {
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
  const preview = view.innerHTML.match(/<details class="finished-goals">([\s\S]*?)<\/details>/)[1];
  assert.match(preview, /&lt;Zephyr&gt; - Owned/);
  assert.doesNotMatch(preview, /Cell|<Zephyr>/);
  const [, account, sig] = preview.match(/data-account="([^"]+)" data-sig="([^"]+)"/);
  const click = control(".page").onclick;
  await click({ target: { closest: () => null } }); // Opening the disclosure performs no mutation.
  assert.ok(requests.every(([url]) => url === "/api/tasks"));
  const button = { dataset: { account, sig } };
  await click({ target: { closest: selector => selector === "[data-clear]" ? button : null } });
  assert.equal(button.disabled, true);
  assert.deepEqual(requests.at(-1), ["/api/tasks/clear", JSON.stringify({ accountKey: "example", sig: "board-version" })]);
  board.accountKey = "another";
  app.state.account.key = "another";
  await farming.render(view, {}, app);
  assert.equal(filter.value, "all");
});

test("drawer controls submit the account from the detail response and reject invalid targets", async t => {
  const controls = new Map();
  function control(selector) {
    if (!controls.has(selector)) controls.set(selector, {
      dataset: {}, focus() {}, append() {}, querySelector: control,
      querySelectorAll: key => key === "[data-count]" ? [control(key)] : []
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
      : { accountKey: "original", uid: "/Ore", key: "/Ore", name: "Ore", kind: "drop", task: { uid: "/Ore" } } };
  };
  await drawer.open("task:/Ore");
  const target = control("[data-target]");
  Object.assign(target, { value: "-2", valueAsNumber: -2, reportValidity: () => false });
  await target.onchange();
  assert.equal(writes.length, 0);
  Object.assign(target, { value: "4", valueAsNumber: 4, reportValidity: () => true });
  await target.onchange();
  const quantity = control("[data-count]");
  quantity.dataset = { count: "/Ore", c: "2" };
  await quantity.onclick({ stopPropagation() {} });
  const board = control("[data-board]");
  board.dataset = { uid: "/Ore", board: "0" };
  await board.onclick();
  await drawer.open("/Ore");
  await board.onclick();
  await control("[data-pin]").onclick();
  control("[data-mastered]").dataset.mastered = "1";
  await control("[data-mastered]").onclick();
  assert.deepEqual(writes.map(([url]) => url), ["/api/manual/task", "/api/manual/count", "/api/manual/task",
    "/api/manual/task", "/api/manual/pin", "/api/manual/mastered"]);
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
