import assert from "node:assert/strict";
import { test } from "node:test";
import { filterRelics } from "../web/js/relic-filters.js";
import { chanceText, logMiss, stockOdds } from "../web/js/relic-odds.js";

const frames = [
  { name: "Ash Prime", parts: [{ uid: "ash-bp", missing: 1 }, { uid: "ash-sys", missing: 0 }] },
  { name: "Nova Prime", parts: [{ uid: "nova", missing: null }] }
];
const reward = (uid, name, rarity) => ({ uid, name, rarity });
const rows = [
  ["Lith A10", reward("ash-sys", "Ash Prime Systems Blueprint", "Common"), reward("nova", "Nova Prime Blueprint", "Rare")],
  ["Lith A2", reward("ash-bp", "Ash Prime Blueprint", "Rare")],
  ["Meso B1", reward("weapon", "Ash Prime Blade", "Rare")],
  ["Axi C1", reward("nova", "Nova Prime Blueprint", "Uncommon")],
  ["Neo D1", reward("ash-sys", "Ash Prime Systems Blueprint", "Uncommon"), reward("weapon", "Ash Prime Blade", "Rare")],
  ["Requiem I"]
].map(([name, ...rewards]) => ({ name, era: name.split(" ")[0], rewards, ev: {}, vaulted: name === "Lith A2" }));
const select = filters => filterRelics(rows, frames, { q: "", sort: "name", ...filters }, new Map([["Lith", [{}]]]));
const names = filters => select(filters).map(row => row.relic.name);

test("shared drops use total demand unless a specific recipe is selected", () => {
  const shared = { ...reward("part", "Shared", "Rare"), needed: 2, have: 1 };
  const recipes = ["Nova", "Ash"].map(name => ({ name, parts: [{ uid: "part", missing: 0 }] }));
  const find = filters => filterRelics([{ name: "Lith A1", rewards: [shared] }], recipes,
    { q: "", sort: "name", missing: true, ...filters }, new Map());
  for (const frame of ["*", ""]) {
    assert.equal(find({ frame })[0].hits[0].missing, 1);
    assert.equal(find({ frame })[0].hits[0].frame, "Ash");
    recipes.reverse();
  }
  assert.deepEqual(find({ frame: "Nova" }), []);
  assert.deepEqual(find({ equipmentParts: new Map([["part", 0]]) }), []);
  shared.needed = null;
  recipes[0].parts[0].missing = 1;
  assert.deepEqual(find({ frame: "*" }), []);
});

test("frame and rarity must refer to the same reward, even on multi-frame relics", () => {
  assert.deepEqual(names({ frame: "Ash Prime", rarity: "Rare" }), ["Lith A2"]);
  assert.deepEqual(names({ frame: "*", rarity: "Rare" }), ["Lith A2", "Lith A10"]);
  assert.deepEqual(names({ frame: "Ash Prime", q: "nova" }), []);
  assert.deepEqual(names({ frame: "Nova Prime", q: "lith" }), ["Lith A10"]);
  assert.deepEqual(names({ rarity: "Rare", q: "blade" }), ["Meso B1", "Neo D1"]);
  assert.deepEqual(names({ frame: "*", open: true, unvaulted: true, era: "Omnia" }), ["Lith A10"]);
  assert.deepEqual(names({ missing: true }), ["Lith A2"]);
  assert.deepEqual(names({ missing: true, frame: "Nova Prime" }), []);
});

test("rarity order follows the selected frame and preserves one row per relic", () => {
  assert.deepEqual(names({ frame: "Ash Prime", sort: "rare" }), ["Lith A2", "Neo D1", "Lith A10"]);
  assert.deepEqual(names({ frame: "Ash Prime", sort: "common" }), ["Lith A10", "Neo D1", "Lith A2"]);
  assert.deepEqual(names({ sort: "frame" }), ["Lith A2", "Lith A10", "Neo D1", "Axi C1", "Meso B1", "Requiem I"]);
  assert.deepEqual(names({ frame: "*", sort: "rare" }), ["Lith A2", "Lith A10", "Neo D1", "Axi C1"]);
  assert.deepEqual(names({ frame: "*", sort: "need" })[0], "Lith A2");
  assert.equal(select({ frame: "*", q: "A10" })[0].spotlight.length, 2);
  assert.equal(select({ frame: "*", sort: "rare", q: "A10" })[0].spotlight[0].frame, "Nova Prime");
});

test("needed-drop ranking uses only the matching rewards and retains the unrestricted relic count", () => {
  const blade = reward("weapon", "Prime Blade", "Rare");
  const catalog = [
    { ...rows[0], needsCount: 3, rewards: [{ ...blade, needed: 2, have: 2 }, ...rows[0].rewards] },
    { ...rows[1], needsCount: 1, rewards: [{ ...blade, needed: 2, have: 1 }, ...rows[1].rewards] },
    { ...rows[2], needsCount: null, rewards: [{ ...blade, needed: null, have: 0 }] }
  ];
  const rank = filters => filterRelics(catalog, frames, { q: "", sort: "need", ...filters }, new Map());
  assert.deepEqual(rank({}).map(r => r.needed), [3, 1, null]);
  const search = rank({ q: "blade" });
  assert.deepEqual(search.map(r => [r.relic.name, r.needed]), [["Lith A2", 1], ["Lith A10", 0], ["Meso B1", null]]);
  assert.equal(search[0].hits[0].missing, 1);
  assert.equal(search.at(-1).hits[0].missing, null);
  assert.equal(rank({ q: "Lith A10" })[0].needed, 3);
  assert.equal(rank({ frame: "Ash Prime", rarity: "Rare" })[0].needed, 1);
});

test("owned refinement and stack size combine with reward and fissure filters", () => {
  const catalog = rows.map((row, i) => ({ ...row, counts: [
    { Radiant: 2, Intact: 25 }, { Radiant: 5 }, { Radiant: 7 },
    { Intact: 30 }, { Radiant: null }, { Radiant: 0 }
  ][i], total: [27, 5, 7, 30, null, 0][i] }));
  const rank = filters => filterRelics(catalog, frames, { q: "", sort: "copies", ...filters }, new Map([["Lith", [{}]]])).map(row => row.relic.name);
  assert.deepEqual(rank({}), ["Axi C1", "Lith A10", "Meso B1", "Lith A2", "Requiem I", "Neo D1"]);
  assert.deepEqual(rank({ refinement: "Radiant" }), ["Meso B1", "Lith A2", "Lith A10"]);
  assert.deepEqual(rank({ refinement: "Radiant", frame: "Ash Prime", open: true }), ["Lith A2", "Lith A10"]);
  assert.deepEqual(rank({ refinement: "Radiant", q: "nova", open: true }), ["Lith A10"]);
  assert.deepEqual(rank({ refinement: "Flawless" }), []);
});

test("owned odds compare one opening of the same matching rewards at each held refinement", () => {
  const common = { ...reward("ash-sys", "Ash Prime Systems", "Common"), chance: { Intact: 25.33, Exceptional: 23.33, Flawless: 20, Radiant: 16.67 } };
  const rare = { ...reward("ash-bp", "Ash Prime Blueprint", "Rare"), chance: { Intact: 2, Exceptional: 4, Flawless: 6, Radiant: 10 } };
  const weapon = { ...rare, uid: "blade", name: "Prime Blade" };
  const catalog = [
    { name: "Lith A1", counts: { Intact: 18, Radiant: 1 }, rewards: [common, rare, weapon] },
    { name: "Lith A2", counts: { Exceptional: 1, Flawless: 5, Radiant: 0 }, rewards: [rare, weapon] },
    { name: "Lith A3", counts: {}, rewards: [rare] },
    { name: "Lith A4", counts: { Intact: 999 }, rewards: [rare] }
  ];
  const rank = filters => filterRelics(catalog, frames, { q: "", sort: "chance", ...filters }, new Map());
  const top = rank({})[0];
  assert.equal(top.spotlight.length, 2);
  assert.deepEqual(top.odds, [{ tier: "Intact", chance: 27.33 }, { tier: "Radiant", chance: 26.67 }]);
  assert.deepEqual(rank({ frame: "Ash Prime", rarity: "Rare" }).map(r => r.chance), [10, 6, 2, null]);
  assert.deepEqual(rank({ missing: true }).map(r => r.chance), [10, 6, 2, null]);
  assert.deepEqual(rank({ q: "blade" }).map(r => r.chance), [10, 6]);
  assert.equal(rank({ q: "lith a1" })[0].chance, 27.33);
  assert.equal(rank({ q: "systems" })[0].chance, 25.33);
  assert.equal(rank({ rarity: "Rare" })[1].odds[1].chance, 8);
});

test("stock odds rank mixed refinements for exactly one part, preserving ties and very large stacks", () => {
  const blueprint = { ...reward("ash-bp", "Ash Prime Blueprint", "Rare"), chance: { Intact: 2, Exceptional: 4, Flawless: 6, Radiant: 10 } };
  const systems = { ...reward("ash-sys", "Ash Prime Systems Blueprint", "Common"), chance: { Intact: 25.33, Exceptional: 23.33, Flawless: 20, Radiant: 16.67 } };
  const relic = (name, counts) => ({ name, counts, rewards: [blueprint, systems] });
  const catalog = [relic("Lith A1", { Radiant: 1 }), relic("Lith A2", { Exceptional: 3, Flawless: 1 }),
    relic("Lith A3", { Intact: 10 }), relic("Lith A4", {}), relic("Lith A5", { Radiant: 500 }), relic("Lith A6", { Radiant: 600 })];
  const rank = filters => filterRelics(catalog, frames, { q: "", frame: "Ash Prime", part: "ash-bp", sort: "stock", ...filters }, new Map());
  const ranked = rank({});
  assert.deepEqual(ranked.map(r => r.relic.name), ["Lith A6", "Lith A5", "Lith A3", "Lith A2", "Lith A1", "Lith A4"]);
  assert.equal(chanceText(ranked[0].stock.miss), ">99.99%");
  assert.equal(chanceText(ranked[2].stock.miss), "18.29%");
  assert.equal(chanceText(ranked[3].stock.miss), "16.83%");
  assert.equal(ranked[3].stock.copies, 4);
  assert.equal(ranked.at(-1).stock, null);
  assert.equal(rank({ sort: "chance" })[0].relic.name, "Lith A1");
  assert.equal(rank({ rarity: "Common" }).length, 0);
  assert.equal(rank({ q: "systems" }).length, 0);
  assert.equal(rank({ frame: "Nova Prime" }).length, 0);
  assert.equal(rank({ part: "ash-sys", missing: true }).length, 0);
  assert.equal(rank({ part: "ash-sys", sort: "name" })[0].spotlight[0].reward.uid, "ash-sys");
});

test("refinement selection scopes all odds and ignores unrelated incomplete tiers", () => {
  const relic = (name, counts, chance) => ({ name, counts, rewards: [
    { ...reward("ash-bp", "Ash Prime Blueprint", "Rare"), chance }
  ] });
  const catalog = [
    relic("Lith A1", { Intact: 20, Radiant: 1 }, { Intact: 25.33, Radiant: 16.67 }),
    relic("Lith A2", { Intact: null, Radiant: 5 }, { Intact: null, Radiant: 10 }),
    relic("Lith A3", { Intact: 20, Radiant: 1 }, { Intact: 25.33, Radiant: null })
  ];
  const rank = (sort, refinement) => filterRelics(catalog, frames, { q: "", frame: "Ash Prime", sort, refinement }, new Map());
  const chance = rank("chance", "Radiant");
  assert.deepEqual(chance.map(row => row.chance), [16.67, 10, null]);
  assert.deepEqual(chance.map(row => row.odds), [16.67, 10, null].map(rate => [{ tier: "Radiant", chance: rate }]));
  const stock = rank("stock", "Radiant");
  assert.deepEqual(stock.map(row => row.relic.name), ["Lith A2", "Lith A1", "Lith A3"]);
  assert.equal(stock[0].stock.copies, 5);
  assert.equal(chanceText(stock[0].stock.miss), "40.95%");
  assert.equal(stock[1].stock.copies, 1);
  assert.equal(chanceText(stock[1].stock.miss), "16.67%");
  assert.equal(stock[2].stock, null);
  assert.equal(rank("stock", "")[0].stock.copies, 21);
  assert.equal(rank("stock", "Intact").length, 2);
});

test("stock odds require complete counts and drop rates, never rounding a near certainty to 100%", () => {
  const chances = [{ tier: "Intact", chance: 2 }];
  for (const counts of [{ Intact: null }, { Intact: 1, Other: 2 }, { Intact: -2 }, { Intact: 1.5 }, { Intact: 1, Exceptional: null }])
    assert.equal(stockOdds(counts, chances), null);
  assert.equal(stockOdds({ Intact: 2 }, [{ tier: "Intact", chance: null }]), null);
  assert.equal(chanceText(logMiss(100, 1)), "100%");
  assert.equal(chanceText(logMiss(0, 3)), "0%");
  assert.equal(chanceText(logMiss(0.001, 2)), "<0.01%");
  assert.equal(chanceText(logMiss(10, 100000)), ">99.99%");
});

test("incomplete odds cannot outrank confirmed drops, even when a partial sum is high", () => {
  const relic = (name, a, b) => ({ name, counts: { Radiant: 1, Flawless: 2 }, rewards: [
    { ...reward("ash-bp", "Ash Prime Blueprint", "Rare"), chance: { Radiant: a, Flawless: 6 } },
    { ...reward("ash-sys", "Ash Prime Systems", "Common"), chance: { Radiant: b, Flawless: 20 } }
  ] });
  const catalog = [relic("Lith A1", 99, null), relic("Lith A2", 99, 2), relic("Lith A3", -2, 20),
    relic("Lith A4", 10, 16), relic("Lith A5", 75, 25.01), relic("Lith A6", 10, undefined)];
  const ranked = filterRelics(catalog, frames, { q: "", sort: "chance" }, new Map());
  assert.deepEqual(ranked.map(r => r.chance), [100, 26, null, null, null, null]);
  assert.deepEqual(ranked[1].odds.map(o => o.tier), ["Flawless", "Radiant"]);
});

function surface(t) {
  const nodes = new Map();
  const element = s => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: "", querySelector: element });
    return nodes.get(s);
  };
  globalThis.document = { querySelector: element, querySelectorAll: () => [] };
  globalThis.window = {};
  globalThis.location = { hash: "#relics" };
  globalThis.history = { replaceState: (_, __, hash) => { location.hash = hash; } };
  t.mock.method(globalThis, "setInterval", () => 0);
  return { view: { querySelector: element, querySelectorAll: () => [] }, element };
}

test("relic guide pairs sources with compatible nodes, expires missions, and masks stale inventory", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const mission = { id: "one", node: "<Lua>", tier: "Omnia", mission: "Survival", eras: ["Lith","Meso","Neo","Axi"], expiry: 110 };
  const row = { name: "Lith T1", era: "Lith", ev: {}, counts: {}, rewards: [], needsCount: 0, source: { item: "Lith T1 Relic (Radiant)", location: "Void / Hepit", mode: "Capture", rotation: "A" } };
  const data = { accountKey: "one", inventoryKnown: false, relics: [row, { ...row, era: "Requiem", name: "Requiem I" }], rotation: { available: true, fissures: [mission] } };
  const ticks = new Map();
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const app = { state: { account: { key: "one" } }, every: (f, ms) => ticks.set(ms,f), refresh() {} };
  await relics.render(view, new URLSearchParams("fit=Omnia&scope=all"), app);
  const list = element("[data-list]");
  assert.match(list.innerHTML, /Hepit \/ Capture \/ Rotation A \/ Radiant/);
  assert.match(list.innerHTML, /&lt;Lua&gt; - Survival/);
  assert.doesNotMatch(list.innerHTML, /Requiem I/);
  assert.match(view.innerHTML, /Browsing the catalog/);
  assert.doesNotMatch(list.innerHTML, /None held|0 held/);
  assert.match(list.innerHTML, /href="#fissures\?era=Lith"/);
  const cell = {dataset:{opening:"Lith"}};
  view.querySelectorAll = s => s === "[data-opening]" ? [cell] : [];
  now = 111000; ticks.get(1000)();
  assert.match(cell.innerHTML, /No matching mission/);
  app.state.account.key = "two";
  await relics.render(view, new URLSearchParams(), app);
  assert.match(view.innerHTML, /Updating selected account/);
});

test("tracked fissures prioritize compatible relics and expire without hiding the next account's catalog", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const { openingLocations } = await import("../web/js/relic-locations.js");
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const mission = { node: "Other", tier: "Lith", eras: ["Lith"], mission: "Defense", expiry: 200 };
  const rotation = { available: true, filter: { missions: ["Capture"] }, fissures: [mission,
    { ...mission, node: "<Hepit>", mission: "Capture", tracked: true, expiry: 110, minLevel: 10, maxLevel: 15, levelSource: "node" }] };
  const row = { name: "Lith A1", era: "Lith", ev: {}, counts: {}, rewards: [], needsCount: 0 };
  const data = { accountKey: "tracking", inventoryKnown: false, relics: [row, { ...row, era: "Neo", name: "Neo B2" }], rotation };
  const ticks = new Map();
  globalThis.fetch = async path => ({ ok: true, json: async () => path.endsWith("rotation") ? rotation : data });
  let refreshed = false;
  const app = { state: { account: { key: data.accountKey } }, every: (f, ms) => ticks.set(ms, f), refresh() { refreshed = true; } };
  const render = () => relics.render(view, new URLSearchParams(), app);
  await render();
  assert.match(openingLocations(rotation, "Lith"), /&lt;Hepit&gt;.*Tracked[\s\S]*Est\. Lv\. 10-15[\s\S]*Other/);
  const list = element("[data-list]");
  element("[data-tracked]").onchange({ target: { checked: true } });
  assert.equal(element("[data-open]").disabled, true);
  assert.match(list.innerHTML, /&lt;Hepit&gt; - Capture/);
  assert.doesNotMatch(list.innerHTML, /Neo B2|Other - Defense/);
  now = 111000;
  ticks.get(1000)();
  assert.match(list.innerHTML, /No tracked fissures are open/);
  app.state.account.key = data.accountKey = "second";
  await render();
  assert.equal(element("[data-open]").disabled, false);
  assert.match(list.innerHTML, /Neo B2/);
  assert.match(list.innerHTML, /Other - Defense/);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ...rotation, filter: {} }) });
  await ticks.get(60000)();
  assert.equal(refreshed, true);
});

test("targeted drop comparison covers all refinements and copies a relic name without a detail request", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const common = { name: "Common part", rarity: "Common", chance: { Intact: 25.33, Exceptional: 23.33, Flawless: 20, Radiant: 16.67 } };
  const rare = { name: "Rare part", rarity: "Rare", chance: { Intact: 2, Exceptional: 4, Flawless: 6, Radiant: 10 } };
  const incomplete = { name: "Unknown part", rarity: "Rare", chance: { Intact: 2, Exceptional: -1, Flawless: 101, Radiant: null } };
  const data = { accountKey: "comparison", inventoryKnown: false, relics: [
    { name: 'Lith A&1', era: "Lith", ev: {}, counts: {}, rewards: [common, rare, incomplete] }
  ], rotation: { available: false } };
  const calls = [];
  globalThis.fetch = async path => { calls.push(path); return { ok: true, json: async () => data }; };
  const toasts = [];
  element("#toasts").append = node => toasts.push(node);
  document.createElement = () => ({ remove() {} });
  t.mock.method(globalThis, "setTimeout", () => 0);
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const written = [];
  let reject = false;
  const clipboard = { writeText: async name => {
    if (reject) throw new Error("Clipboard denied");
    written.push(name);
  } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard } });
  t.after(() => clipboardDescriptor ? Object.defineProperty(globalThis, "navigator", clipboardDescriptor) : delete globalThis.navigator);
  const app = { state: { account: { key: "comparison" } }, every() {}, refresh() {} };
  await relics.render(view, new URLSearchParams("scope=all"), app);
  const list = element("[data-list]");
  const search = q => element("[data-search]").oninput({ target: { value: q } });
  assert.doesNotMatch(list.innerHTML, /relic-refinement-grid/);
  search("common");
  assert.match(list.innerHTML, /relic-refinement best"><span>Intact<\/span><strong>25\.33%/);
  assert.match(list.innerHTML, /Exceptional<\/span><strong>23\.33%/);
  assert.match(list.innerHTML, /Flawless<\/span><strong>20%/);
  assert.match(list.innerHTML, /Radiant<\/span><strong>16\.67%/);
  assert.doesNotMatch(list.innerHTML, /None held|relic-odds/);
  search("rare");
  assert.match(list.innerHTML, /relic-refinement best"><span>Radiant<\/span><strong>10%/);
  search("unknown");
  assert.equal((list.innerHTML.match(/<strong>Unknown<\/strong>/g) ?? []).length, 3);
  assert.doesNotMatch(list.innerHTML, /relic-refinement best/);
  incomplete.chance = { Intact: 5, Exceptional: 5, Flawless: 5, Radiant: 5 };
  search("unknown");
  assert.match(list.innerHTML, /5% at every refinement/);
  assert.doesNotMatch(list.innerHTML, /relic-refinement best/);
  search("part");
  assert.doesNotMatch(list.innerHTML, /relic-refinement-grid/);
  assert.match(list.innerHTML, /data-copy-name="Lith A&amp;1"/);
  const button = { dataset: { copyName: "Lith A&1" } };
  const click = () => list.onclick({ target: { closest: s => s === "[data-copy-name]" ? button : null } });
  const pending = click();
  assert.deepEqual(written, ["Lith A&1"], "Clipboard write starts in the click handler");
  await pending;
  assert.equal(toasts.at(-1).textContent, "Copied Lith A&1");
  reject = true;
  await click();
  assert.match(toasts.at(-1).textContent, /Couldn't copy the relic name/);
  assert.deepEqual(calls, ["/api/relics/guide"]);
});

test("refinement controls show held copies, recover from no matching stacks and reset on account changes", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const catalog = [
    { name: "Lith T1", counts: { Intact: 12, Radiant: 1 }, total: 13 },
    { name: "Lith T2", counts: { Intact: 2, Radiant: 6 }, total: 8 },
    { name: "Lith T3", counts: { Intact: 0 }, total: 0 }
  ].map(r => ({ ...r, era: "Lith", ev: {}, rewards: [] }));
  let data = { accountKey: "refinement", inventoryKnown: true, relics: catalog, pending: 1, rotation: { available: false } };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const app = { state: { account: { key: "refinement" } }, every() {}, refresh() {} };
  await relics.render(view, new URLSearchParams("scope=all"), app);
  const count = element("[data-count]"), list = element("[data-list]"), refinement = element("[data-refinement]");
  assert.match(view.innerHTML, /Owned refinement <select data-refinement>/);
  assert.match(view.innerHTML, /Most copies/);
  assert.match(view.innerHTML, /Relic counts are from your last inventory sync/);
  assert.equal(count.textContent, "3 relics / 21 copies held");
  const change = (el, value) => el.onchange({ target: { value } });
  change(element("[data-sort]"), "copies");
  change(refinement, "Radiant");
  assert.equal(element("[data-owned]").checked, true);
  assert.equal(count.textContent, "2 relics / 7 Radiant copies held");
  assert.ok(list.innerHTML.indexOf("Lith T2") < list.innerHTML.indexOf("Lith T1"));
  assert.doesNotMatch(list.innerHTML, /Lith T3/);
  change(refinement, "Flawless");
  assert.match(list.innerHTML, /No Flawless relics match these filters/);
  assert.match(list.innerHTML, /data-any-refinement/);
  let focused = false;
  refinement.focus = () => { focused = true; };
  list.onclick({ target: { closest: s => s === "[data-any-refinement]" ? {} : null } });
  assert.equal(count.textContent, "3 relics / 21 copies held");
  assert.equal(refinement.value, "");
  assert.equal(focused, true);
  assert.equal(element("[data-owned]").checked, false);
  change(refinement, "Radiant");
  data = { ...data, accountKey: "no-inventory", inventoryKnown: false, pending: 0 };
  app.state.account.key = data.accountKey;
  await relics.render(view, new URLSearchParams("scope=all"), app);
  assert.match(view.innerHTML, /data-refinement disabled><option value="" selected>Any refinement/);
  assert.doesNotMatch(view.innerHTML, /Most copies/);
  assert.equal(count.textContent, "3 relics");
  assert.doesNotMatch(list.innerHTML, /None held|12 Intact|6 Radiant/);
});

test("clearing Only mine clears the owned refinement while preserving linked era, target and reward display controls", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const catalog = [{ name: "Lith T1", counts: { Radiant: 1 }, total: 1 }, { name: "Lith T2", counts: {}, total: 0 }]
    .map(r => ({ ...r, era: "Lith", ev: {}, rewards: [{ ...reward("blade", "Prime Blade", "Rare"), needed: 2, have: 1 }] }));
  const data = { accountKey: "scope-controls", inventoryKnown: true, relics: catalog, rotation: { available: false } };
  const calls = [];
  globalThis.fetch = async path => {
    calls.push(path);
    return { ok: true, json: async () => ({ ...data, relics: path.includes("owned=1") ? catalog.slice(0, 1) : catalog }) };
  };
  const app = { state: { account: { key: data.accountKey } }, every() {}, refresh: () => relics.render(view, new URLSearchParams(location.hash.split("?")[1]), app) };
  location.hash = "#relics?fit=Lith&scope=all";
  await app.refresh();
  const list = element("[data-list]"), refinement = element("[data-refinement]"), owned = element("[data-owned]");
  assert.match(list.innerHTML, /<details>/);
  element("[data-rewards]").onchange({ target: { checked: true } });
  assert.equal((list.innerHTML.match(/<details open>/g) ?? []).length, 2);
  element("[data-search]").oninput({ target: { value: "blade" } });
  assert.match(list.innerHTML, /<span class="pill">Needed<\/span>/);
  refinement.onchange({ target: { value: "Radiant" } });
  assert.equal(owned.checked, true);
  assert.doesNotMatch(list.innerHTML, /Lith T2/);
  owned.onchange({ target: { checked: false } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(location.hash, "#relics?fit=Lith&scope=all&q=blade");
  assert.equal(owned.checked, false);
  assert.match(view.innerHTML, /data-refinement><option value="" selected>Any refinement/);
  assert.match(view.innerHTML, /data-search[^>]+value="blade"/);
  assert.match(view.innerHTML, /data-rewards type="checkbox" checked/);
  assert.match(list.innerHTML, /Lith T2/);
  assert.deepEqual(calls, ["/api/relics/guide", "/api/relics/guide"]);
});

test("expanded rewards show each selected drop chance and hide shortages until the sync settles", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const relic = { name: "Lith T3", era: "Lith", ev: {}, counts: { Flawless: 1 }, total: 1, needsCount: 1,
    rewards: [
      { ...reward("blade", "Prime Blade", "Rare"), needed: 3, have: 1, held: 1, chance: { Flawless: 6 } },
      { ...reward("handle", "Prime Handle", "Common"), needed: null, have: 0, held: 0, chance: { Flawless: -1 } }
    ] };
  const data = { accountKey: "reward-list", inventoryKnown: true, relics: [relic], rotation: { available: false } };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const app = { state: { account: { key: data.accountKey } }, every() {}, refresh() {} };
  const render = () => relics.render(view, new URLSearchParams(), app);
  await render();
  element("[data-rewards]").onchange({ target: { checked: true } });
  element("[data-refinement]").onchange({ target: { value: "Flawless" } });
  const list = element("[data-list]");
  assert.match(list.innerHTML, /Prime Blade - Rare, Flawless 6%, 1 held, <strong>2 needed/);
  assert.match(list.innerHTML, /Prime Handle - Common, Flawless odds unknown, 0 held<\/li>/);
  data.pending = 1;
  await render();
  assert.doesNotMatch(list.innerHTML, /\d needed|>Needed</);
  assert.match(list.innerHTML, /Flawless 6%/);
});

test("selected refinement scopes displayed chances, stack size and odds hints", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const make = (name, radiant) => ({ name, era: "Lith", counts: { Intact: 4, Radiant: 3 }, total: 7, ev: {}, rewards: [
    { ...reward("ash-bp", "Ash Prime Blueprint", "Rare"), chance: { Intact: 2, Radiant: radiant } }
  ] });
  const data = { accountKey: "refinement-odds", inventoryKnown: true, relics: [make("Lith T1", 10), make("Lith T2", null)], rotation: { available: false } };
  globalThis.fetch = async () => ({ ok: true, json: async () => data });
  const app = { state: { account: { key: data.accountKey } }, every() {}, refresh() {} };
  await relics.render(view, new URLSearchParams("scope=all"), app);
  const list = element("[data-list]"), hint = element("[data-odds-hint]");
  element("[data-search]").oninput({ target: { value: "ash" } });
  element("[data-refinement]").onchange({ target: { value: "Radiant" } });
  element("[data-sort]").onchange({ target: { value: "chance" } });
  assert.match(hint.textContent, /using one Radiant copy/);
  assert.match(list.innerHTML, /Radiant 10%/);
  assert.match(list.innerHTML, /Radiant odds unknown/);
  assert.doesNotMatch(list.innerHTML, /Intact 2%|4 Intact|relic-refinement-grid/);
  element("[data-sort]").onchange({ target: { value: "stock" } });
  assert.match(hint.textContent, /all your Radiant copies/);
  assert.match(list.innerHTML, /27.1% across 3 Radiant copies/);
  assert.match(list.innerHTML, /Total odds unknown/);
  assert.doesNotMatch(list.innerHTML, /across 7 copies/);
  element("[data-refinement]").onchange({ target: { value: "" } });
  assert.match(hint.textContent, /at their current refinements/);
  assert.match(list.innerHTML, /across 7 copies/);
  assert.match(list.innerHTML, /Intact 2%/);
  assert.match(list.innerHTML, /relic-refinement-grid/);
});

test("planner links target a reward by exact ID and preserve public drop comparisons across inventory changes", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  const weapon = { ...reward("/blade&A", "Prime Blade", "Rare"), needed: 2, have: 1, chance: { Intact: 2, Radiant: 10 } };
  const catalog = [
    { name: "Lith T1", rewards: [weapon, { ...reward("ash-bp", "Ash Prime Blueprint", "Common"), chance: { Intact: 25.33, Radiant: 16.67 } }] },
    { name: "Lith T2", rewards: [{ ...weapon, uid: "/blade&B" }] }
  ].map(r => ({ ...r, era: "Lith", counts: { Intact: 2, Radiant: 1 }, total: 3, ev: {}, needsCount: 1 }));
  let data = { accountKey: "exact", inventoryKnown: true, relics: catalog, frames, rotation: { available: false } };
  globalThis.fetch = async path => {
    assert.equal(path, "/api/relics/guide");
    return { ok: true, json: async () => data };
  };
  location.hash = "#relics?scope=all&reward=%2Fblade%26A&squad=4&show=sources";
  const app = { state: { account: { key: data.accountKey } }, every() {}, refresh() {} };
  const rerender = () => relics.render(view, new URLSearchParams(location.hash.split("?")[1]), app);
  await rerender();
  const list = element("[data-list]"), plan = element("[data-plan]"), target = element("[data-reward-target]");
  assert.match(target.innerHTML, /Prime Blade/);
  assert.equal(plan.href, "#farming?plan=relics&part=%2Fblade%26A&squad=4&show=sources");
  assert.match(list.innerHTML, /Lith T1/);
  assert.match(list.innerHTML, /relic-odds.*Radiant 10%/);
  assert.doesNotMatch(list.innerHTML, /Lith T2|relic-odds.*26\.67%/);
  assert.match(list.innerHTML, /<span class="pill">Needed<\/span>/);
  data = { ...data, pending: 1 };
  await rerender();
  assert.doesNotMatch(list.innerHTML, /relic-odds|<span class="pill">Needed<\/span>/);
  assert.match(list.innerHTML, /Radiant<\/span><strong>10%/);
  app.state.account.key = "exact-unknown";
  data = { ...data, accountKey: "exact-unknown", inventoryKnown: false, pending: 0 };
  await rerender();
  assert.match(view.innerHTML, /Browsing the catalog/);
  assert.doesNotMatch(list.innerHTML, /Lith T2|Radiant copies held|None held|relic-odds|<span class="pill">Needed<\/span>/);
  assert.match(list.innerHTML, /Radiant<\/span><strong>10%/);
  assert.equal(plan.href, "#farming?plan=relics&part=%2Fblade%26A&squad=4&show=sources");
  element("[data-search]").focus = () => {};
  target.onclick({ target: { closest: s => s === "[data-clear-reward]" ? {} : null } });
  assert.equal(target.hidden, true);
  assert.match(list.innerHTML, /Lith T2/);
  assert.equal(new URLSearchParams(location.hash.split("?")[1]).has("reward"), false);
  assert.equal(new URLSearchParams(plan.href.split("?")[1]).has("part"), false);
});

test("farming goal matches exact equipment components, including owned odds and unavailable inventory", async t => {
  const { view, element } = surface(t);
  const { default: relics } = await import("../web/js/pages/relics.js");
  location.hash = "#relics?scope=all&equipment=%2FBronco%26Prime&from=board&part=wrong&frame=Ash+Prime";
  const barrel = { ...reward("bronco-barrel", "Bronco Prime Barrel", "Rare"), chance: { Intact: 2, Radiant: 10 }, needed: 2, have: 1 };
  const blueprint = { ...reward("bronco-bp", "Bronco Prime Blueprint", "Common"), chance: { Intact: 25.33, Radiant: 16.67 } };
  const akbronco = { ...reward("akbronco-bp", "Akbronco Prime Blueprint", "Rare"), chance: { Intact: 2, Radiant: 10 } };
  const catalog = [{ name: "Lith T1", rewards: [barrel, blueprint, akbronco] }, { name: "Lith T2", rewards: [akbronco] }]
    .map(r => ({ ...r, era: "Lith", counts: { Intact: 1, Radiant: 2 }, total: 3, ev: {}, needsCount: 1 }));
  let data = { accountKey: "goal-search", inventoryKnown: true, relics: catalog,
    equipment: { name: "Bronco Prime", parts: [{ ...barrel, missing: 1 }, { ...blueprint, missing: 0 }] }, rotation: { available: false } };
  globalThis.fetch = async path => { assert.equal(path, "/api/relics/guide?equipment=%2FBronco%26Prime"); return { ok: true, json: async () => data }; };
  const app = { state: { account: { key: data.accountKey } }, every() {}, refresh() {} };
  const render = () => relics.render(view, new URLSearchParams(location.hash.split("?")[1]), app);
  await render();
  const list = element("[data-list]"), target = element("[data-reward-target]");
  assert.match(target.innerHTML, /Bronco Prime/);
  assert.match(target.innerHTML, /data-clear-equipment/);
  assert.match(view.innerHTML, /href="#farming">Farming board/);
  assert.match(list.innerHTML, /Lith T1/);
  assert.match(list.innerHTML, /Intact 27\.33%/);
  assert.match(list.innerHTML, /Radiant 26\.67%/);
  assert.doesNotMatch(list.innerHTML, /Lith T2|37\.33%|36\.67%|<strong>Akbronco Prime Blueprint/);
  assert.equal(new URLSearchParams(element("[data-plan]").href.split("?")[1]).has("part"), false);
  const missing = element("[data-missing]"), parts = element("[data-parts]");
  assert.equal(missing.disabled, false);
  assert.equal(element("[data-missing-label]").textContent, "Missing parts");
  assert.match(parts.innerHTML, /Barrel \(needed\)/);
  missing.onchange({ target: { checked: true } });
  assert.match(list.innerHTML, /Radiant 10%/);
  assert.doesNotMatch(list.innerHTML, /Radiant 26\.67%/);
  missing.onchange({ target: { checked: false } });
  parts.querySelectorAll = () => [];
  parts.onclick({ target: { closest: () => ({ dataset: { framePart: "bronco-bp" } }) } });
  assert.match(location.hash, /component=bronco-bp/);
  assert.match(element("[data-plan]").href, /part=bronco-bp/);
  await render();
  assert.match(list.innerHTML, /Bronco Prime Blueprint/);
  assert.doesNotMatch(list.innerHTML, /<strong>Bronco Prime Barrel/);
  parts.onclick({ target: { closest: () => ({ dataset: { framePart: "" } }) } });
  data = { ...data, pending: 1 };
  await render();
  assert.equal(missing.disabled, true);
  assert.doesNotMatch(parts.innerHTML, /\(needed\)/);
  assert.doesNotMatch(list.innerHTML, /relic-odds|Lith T2|<span class="pill">Needed<\/span>/);
  app.state.account.key = "new-goal-account";
  data = { ...data, accountKey: "new-goal-account", inventoryKnown: false, pending: 0 };
  await render();
  assert.match(view.innerHTML, /Browsing the catalog/);
  assert.match(list.innerHTML, /Bronco Prime Barrel/);
  assert.doesNotMatch(list.innerHTML, /Lith T2|relic-odds|None held|<span class="pill">Needed<\/span>/);
  data = { ...data, equipment: null };
  await render();
  assert.match(list.innerHTML, /This equipment is unavailable in the catalog/);
  assert.doesNotMatch(list.innerHTML, /Lith T1|Lith T2/);
  let focused = false;
  element("[data-search]").focus = () => { focused = true; };
  target.onclick({ target: { closest: s => s === "[data-clear-equipment]" ? {} : null } });
  assert.equal(target.hidden, true);
  assert.equal(focused, true);
  assert.match(list.innerHTML, /Lith T2/);
  const cleared = new URLSearchParams(location.hash.split("?")[1]);
  assert.equal(cleared.has("equipment"), false);
  assert.equal(cleared.has("part"), false);
  assert.equal(cleared.has("frame"), false);
  assert.equal(cleared.has("component"), false);
  assert.equal(parts.hidden, true);
});

test("fissures link to the full compatible catalog across modes, including Void Storms", async t => {
  const { view, element } = surface(t);
  globalThis.location.hash = "#fissures?era=Lith";
  const { default: fissures } = await import("../web/js/pages/fissures.js");
  const base = { tier: "Lith", mission: "Skirmish", node: "Proxima", expiry: Date.now()/1000+100, eras: ["Lith"] };
  const data = { accountKey: "one", available: true, inventoryKnown: false, fissures: [
    { ...base, storm: true, hard: true }, { ...base, node: "Lua", tier: "Omnia", hard: true }, { ...base, tier: "Requiem", eras: ["Requiem"], node: "Kuva" }
  ] };
  const modes = ["normal","steel","storm"].map(v => ({ dataset: { v }, classList: { toggle() {} }, setAttribute() {} }));
  view.querySelectorAll = s => s === "#kind button" ? modes : [];
  globalThis.fetch = async url => ({ ok: true, json: async () => url === "/api/fissures" ? data : {} });
  await fissures.render(view, new URLSearchParams("era=Lith"), { state: { account: { key: "one" } }, every() {}, refresh() {} });
  const html = element("#list").innerHTML;
  assert.match(html, /Proxima/); assert.match(html, /Void Storm/); assert.match(html, /Lua/); assert.doesNotMatch(html, /Kuva/);
  assert.match(html, /Inventory unknown/); assert.match(html, /fit=Omnia&amp;scope=all/);
  modes[1].onclick();
  assert.match(element("#list").innerHTML, /Proxima/);
  modes[2].onclick();
  assert.match(element("#list").innerHTML, /Proxima/);
  assert.doesNotMatch(element("#list").innerHTML, /Lua/);
  modes[0].onclick();
  assert.doesNotMatch(element("#list").innerHTML, /Proxima/);
});
