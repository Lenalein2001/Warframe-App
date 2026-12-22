import assert from "node:assert/strict";
import { test } from "node:test";

const empty = () => ({ missions: [], below: 0, mode: "", tier: "" });
const fast = () => ({ ...empty(), missions: ["Capture", "Exterminate"], below: 40 });

async function surface(t, saved = empty()) {
  const nodes = new Map(), ticks = new Map(), writes = [];
  const missions = ["Capture", "Exterminate", "Survival", "Spy"].map(mission => ({
    dataset: { mission }, classList: { toggle() {} }, setAttribute(name, value) { this[name] = value; }
  }));
  const element = s => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: "", querySelector: element, setAttribute() {}, append() {} });
    return nodes.get(s);
  };
  t.mock.method(globalThis, "setInterval", () => 0);
  globalThis.document = { querySelector: element, querySelectorAll: () => [], createElement: () => ({ remove() {} }) };
  globalThis.window = {};
  globalThis.location = { hash: "#fissures" };
  const { default: page } = await import("../web/js/pages/fissures.js");
  const view = { querySelector: element, querySelectorAll: s => s === "[data-mission]" ? missions : [] };
  const app = { state: { account: { key: t.name } }, every: (fn, ms) => ticks.set(ms, fn), refresh() {} };
  const node = (name, mission, maxLevel, tier = "Lith", extra = {}) => ({
    id: name, node: name, mission, maxLevel, minLevel: maxLevel ? maxLevel - 5 : null,
    levelSource: maxLevel ? "mission" : null, expiry: Date.now() / 1000 + 300,
    tier, eras: [tier], watch: `${tier}|${mission}|normal`, ...extra
  });
  let settings = { notify_fissures: false, fissure_filter: saved, fissure_watch: [] };
  let data = { available: true, accountKey: t.name, inventoryKnown: false, filter: saved, watch: [],
    missionTypes: missions.map(m => m.dataset.mission), fissures: [
      node("QuickCapture", "Capture", 39), node("QuickExterminate", "Extermination", 30, "Meso", { levelSource: "node" }),
      node("TooHigh", "Capture", 40), node("Unknown", "Exterminate", null),
      node("OtherMission", "Survival", 20), node("StormCapture", "Capture", 35, "Lith", { storm: true, hard: true })
    ] };
  let reject = false, postpone;
  globalThis.fetch = async (path, opts) => {
    if (opts.method === "POST") {
      const patch = JSON.parse(opts.body);
      writes.push(patch);
      if (reject) { reject = false; return { ok: false, json: async () => ({ error: "Save failed" }) }; }
      Object.assign(settings, patch);
      data.filter = settings.fissure_filter;
      data.watch = settings.fissure_watch;
      return { ok: true, json: async () => ({ ok: true }) };
    }
    const snapshot = structuredClone(path === "/api/fissures" ? data : settings);
    if (postpone) await postpone;
    return { ok: true, json: async () => snapshot };
  };
  const render = () => page.render(view, new URLSearchParams(location.hash.split("?")[1]), app);
  await render();
  return {
    view, app, element, render, ticks, writes, missions,
    get html() { return element("#list").innerHTML; },
    get settings() { return settings; },
    get data() { return data; },
    click: selector => element(selector).onclick(),
    change: (selector, value) => (element(selector).oninput || element(selector).onchange)({ target: { value } }),
    choose: mission => element("[data-missions]").onclick({ target: { closest: () => missions.find(m => m.dataset.mission === mission) } }),
    rejectNext() { reject = true; },
    postponeRefresh() { let resume; postpone = new Promise(resolve => { resume = resolve; }); return () => { postpone = null; resume(); }; }
  };
}

test("Fissure order respects levels, expiry, tier and tracking without editing alerts", async t => {
  const f = await surface(t);
  f.data.fissures[1].expiry = Date.now() / 1000 + 60;
  await f.render();
  assert.ok(f.html.indexOf("QuickExterminate") < f.html.indexOf("QuickCapture"));
  f.change("[data-order]", "level");
  assert.match(f.html, /OtherMission[\s\S]*QuickExterminate[\s\S]*TooHigh[\s\S]*Unknown/);
  f.change("[data-order]", "tier");
  assert.ok(f.html.indexOf("QuickCapture") < f.html.indexOf("QuickExterminate"));
  f.change("[data-order]", "mission");
  assert.match(f.html, /QuickCapture[\s\S]*QuickExterminate[\s\S]*OtherMission/);
  f.click("[data-fast-filter]");
  assert.doesNotMatch(f.html, /TooHigh|Unknown|OtherMission/);
  assert.deepEqual(f.writes, []);
});

test("Overview shows up to three live tracked nodes without relying on inventory", async t => {
  const f = await surface(t, fast());
  const { crackNow } = await import("../web/js/pages/home.js");
  const mission = { ...f.data.fissures[0], tracked: true };
  const data = { ...f.data, fissures: [{ ...mission, node: "Expired", expiry: 1 }, f.data.fissures[4],
    ...["<One>", "Two", "Three", "Four"].map(node => ({ ...mission, node }))] };
  const html = crackNow(data);
  assert.match(html, /Tracked fissures \(4\)/);
  assert.match(html, /&lt;One&gt;[\s\S]*Two[\s\S]*Three/);
  assert.match(html, /An inventory sync is needed/);
  assert.doesNotMatch(html, /Expired|Four|OtherMission|<One>/);
  assert.doesNotMatch(crackNow({ ...data, available: false }), /Tracked fissures/);
});

test("mission chips preview an OR filter and the exclusive level maximum without writes", async t => {
  const f = await surface(t);
  assert.match(f.html, /TooHigh|Unknown|OtherMission/);
  assert.match(f.html, /Level unknown/);
  assert.match(f.view.innerHTML, /data-mission="Spy"/);
  f.choose("Capture");
  f.choose("Exterminate");
  f.change("[data-below]", "40");
  assert.match(f.html, /QuickCapture/);
  assert.match(f.html, /QuickExterminate/);
  assert.match(f.html, /Est\. Lv\. 25-30/);
  assert.doesNotMatch(f.html, /TooHigh|Unknown|OtherMission/);
  assert.equal(f.element("#cnt").textContent, "3 matching");
  assert.match(f.element("[data-feed]").textContent, /1 mission hidden because its level is unknown/);
  assert.equal(f.missions[0]["aria-pressed"], "true");
  assert.equal(f.element("#notify").disabled, true, "Don't enable alerts using an unsaved filter");
  assert.deepEqual(f.writes, []);
  f.change("[data-track-mode]", "normal");
  assert.doesNotMatch(f.html, /StormCapture/);
  f.change("[data-track-tier]", "Meso");
  assert.equal(f.element("[data-feed]").hidden, true);
  assert.match(f.html, /QuickExterminate/);
  assert.doesNotMatch(f.html, /QuickCapture/);
  f.change("[data-below]", "1.5");
  assert.equal(f.element("[data-save-tracking]").disabled, true);
  assert.match(f.html, /Enter a valid level limit/);
  f.click("[data-discard-tracking]");
  assert.match(f.html, /OtherMission/);
  assert.equal(f.element("#kind").hidden, false);
  assert.deepEqual(f.writes, []);
});

test("save, browse all, undo, remove and rejected mutations keep alert scope explicit", async t => {
  const f = await surface(t);
  assert.match(f.view.innerHTML, /<details data-track-editor >/);
  f.change("[data-track-mode]", "steel");
  f.change("[data-track-tier]", "Meso");
  f.click("[data-fast-filter]");
  assert.equal(f.element("[data-track-mode]").value, "");
  assert.equal(f.element("[data-track-tier]").value, "");
  assert.equal(f.element("[data-track-editor]").open, true);
  assert.deepEqual(f.writes, []);
  f.rejectNext();
  await f.click("[data-save-tracking]");
  assert.equal(f.element("[data-saved-filter]").textContent, "None");
  assert.equal(f.element("[data-save-tracking]").disabled, false);
  await f.click("[data-save-tracking]");
  assert.deepEqual(f.writes, [{ fissure_filter: fast() }, { fissure_filter: fast() }]);
  assert.equal(f.element("[data-track-editor]").open, false);
  assert.match(f.element("[data-saved-filter]").textContent, /Capture or Exterminate.*Below level 40/);
  assert.match(f.element("[data-alert-scope]").textContent, /saved filter/);
  assert.match(f.html, /Tracked/);
  f.click("[data-browse-fissures]");
  assert.match(f.html, /OtherMission/);
  assert.equal(f.element("#kind").hidden, false);
  assert.equal(f.element("[data-browse-fissures]").textContent, "Show matches");
  f.click("[data-browse-fissures]");
  assert.doesNotMatch(f.html, /OtherMission/);
  await f.element("#notify").onchange({ target: { checked: true } });
  assert.deepEqual(f.writes.at(-1), { notify_fissures: true });
  const watch = { dataset: { watch: "Lith|Capture|normal" } };
  await f.element("#list").onclick({ target: { closest: s => s === "[data-watch]" ? watch : null } });
  assert.deepEqual(f.writes.at(-1), { fissure_watch: ["Lith|Capture|normal"] });
  assert.match(f.element("[data-alert-scope]").textContent, /saved filter/);
  f.rejectNext();
  await f.element("#notify").onchange({ target: { checked: false } });
  assert.equal(f.element("#notify").checked, true);
  assert.equal(f.element("#notify").disabled, false);
  f.click("[data-reset-tracking]");
  assert.equal(f.element("[data-save-tracking]").textContent, "Remove saved filter");
  assert.match(f.element("[data-tracking-status]").textContent, /bell-based alerts/);
  assert.deepEqual(f.settings.fissure_filter, fast());
  f.click("[data-discard-tracking]");
  assert.doesNotMatch(f.html, /OtherMission/);
  f.click("[data-reset-tracking]");
  await f.click("[data-save-tracking]");
  assert.deepEqual(f.writes.at(-1), { fissure_filter: empty() });
  assert.match(f.element("[data-alert-scope]").textContent, /bells below/);
  assert.deepEqual(f.settings.fissure_watch, ["Lith|Capture|normal"]);
});

test("refresh ignores stale saved filters, preserves draft edits and resets on account or era changes", async t => {
  const f = await surface(t, fast());
  assert.doesNotMatch(f.html, /OtherMission/);
  const resume = f.postponeRefresh();
  const refresh = f.ticks.get(60000)();
  f.change("[data-below]", "35");
  await f.click("[data-save-tracking]");
  resume();
  await refresh;
  assert.match(f.element("[data-saved-filter]").textContent, /Below level 35/);
  assert.doesNotMatch(f.html, /QuickCapture|StormCapture/);
  f.choose("Spy");
  await f.ticks.get(60000)();
  assert.equal(f.missions[3]["aria-pressed"], "true");
  assert.match(f.element("[data-tracking-status]").textContent, /Unsaved/);
  f.app.state.account.key = "switched";
  f.data.accountKey = "switched";
  f.data.filter = empty();
  await f.render();
  assert.match(f.html, /OtherMission/);
  assert.equal(f.missions[3]["aria-pressed"], "false");
  f.data.filter = fast();
  location.hash = "#fissures?era=Lith";
  await f.render();
  assert.match(f.html, /OtherMission/);
  assert.doesNotMatch(f.html, /QuickExterminate/);
  f.click("[data-browse-fissures]");
  assert.doesNotMatch(f.html, /OtherMission|QuickExterminate/);
  assert.match(f.html, /QuickCapture/);
});
