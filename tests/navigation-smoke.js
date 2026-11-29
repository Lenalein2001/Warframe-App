// Runs only in the disposable browser from navigation.test.py.
const $ = selector => document.querySelector(selector);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixtures = await fetch("/fixture.json").then(r => r.json());
let owner = "Alpha", catalogReady = true, catalogError = null, offline = false, checks = 0, hold, requested, release;
const issues = [];
window.addEventListener("error", e => { if (e.message) issues.push(e.message); });
window.addEventListener("unhandledrejection", e => issues.push(String(e.reason)));

function check(value, message) {
  if (!value) throw new Error(message);
  checks++;
}
async function until(fn, description) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (fn()) return;
    await pause(5);
  }
  throw new Error(description + " | " + $("#view").innerText.slice(0, 180) + " | " + issues.join(", "));
}
function holdNext(route) {
  hold = route;
  requested = new Promise(resolve => { holdNext.started = resolve; });
}
window.fetch = async (path, options = {}) => {
  const route = path.replace(/^\/api\//, "").split("?")[0];
  const key = owner;
  if (options.method === "POST") {
    if (route !== "account/switch") throw Error("Unexpected write " + route);
    owner = JSON.parse(options.body).key;
    return Response.json({ ok: true });
  }
  if (hold === route) {
    hold = null;
    holdNext.started();
    await new Promise(resolve => { release = resolve; });
  }
  if (offline) throw Error("Fixture disconnected");
  let data = structuredClone(fixtures[route]);
  if (route === "state") {
    data.ready = catalogReady; data.dataError = catalogError;
    data.account = { ...data.account, key, name: key };
    data.accounts = ["Alpha", "Beta"].map(k => ({ key: k, name: k, active: key === k, masteryRank: 10 }));
  } else if (route === "item") {
    data = { kind: "drop", key: "test", name: "Detail for " + key, drops: [], accountKey: key };
  } else if (route === "find") data = [];
  else if (!data) throw Error("Unexpected read " + route);
  if ("accountKey" in data) data.accountKey = key;
  if (route === "inventory") {
    data.source = "fixture";
    data.items = [{ name: key + " resource", uid: "/Fixture", kind: "Resource", count: 4 }];
  }
  if (route === "trade/review") {
    Object.assign(data, { complete: true, recipesKnown: true, rows: [{ name: key + " Prime Grip", uid: "/Grip", have: 2, reserve: 1, spare: 1, price: 12, ducats: 15 }] });
  }
  return Response.json(data);
};

async function run() {
  const views = { home: "#hero", mastery: "#results", primes: "[data-sets]", relics: "[data-list]", fissures: "#list",
    world: "[aria-label='World activities']", standing: "[aria-label='Standing views']", foundry: "#jobs", market: "[data-filter]",
    rivens: "[data-riven]", farming: "#board", inventory: "#grid", settings: "#accounts" };
  const ready = id => $("#nav [aria-current=page]")?.dataset.page === id && $("#view").getAttribute("aria-busy") === "false" && $("#view " + views[id]);
  async function visit(id) {
    $("#nav [data-page=" + id + "]").click();
    await until(() => ready(id), id + " did not render");
    check(document.title.startsWith($("#nav [data-page=" + id + "] span").textContent), "Page title: " + id);
    const view = $("#view");
    check(document.documentElement.scrollWidth <= innerWidth && view.scrollWidth <= view.clientWidth + 1, "Horizontal overflow: " + id);
  }
  holdNext("state");
  await import("/js/main.js");
  await requested;
  check($("#view").textContent.includes("Connecting") && $("#nav").children.length >= 13, "Blank first paint");
  release();
  await until(() => ready("home"), "First account did not load");
  const firstLink = $("#nav a");
  for (const id of Object.keys(views)) {
    await visit(id);
    const before = $("#view").firstElementChild;
    const next = owner === "Alpha" ? "Beta" : "Alpha";
    $("#acctBtn").click();
    $("#acctMenu [data-acct=" + next + "]").click();
    await until(() => ready(id) && $("#acctBtn").textContent.includes(next) && !before.isConnected, "Switch on " + id);
    check(!$("#view").textContent.includes(next === "Alpha" ? "Beta resource" : "Alpha resource"), "Prior inventory on " + id);
    check($("#nav a") === firstLink, "Sidebar focus lost on " + id);
  }
  await visit("inventory");
  const previous = owner, next = previous === "Alpha" ? "Beta" : "Alpha";
  holdNext("state");
  document.dispatchEvent(new Event("visibilitychange"));
  await requested;
  const oldState = release;
  $("#acctBtn").click(); $("#acctMenu [data-acct=" + next + "]").click();
  await until(() => ready("inventory") && $("#view").textContent.includes(next + " resource"), "Switch waited for pre-switch poll");
  oldState(); await pause(20);
  check(!$("#view").textContent.includes(previous + " resource") && $("#acctBtn").textContent.includes(next), "Obsolete poll restored account");
  holdNext("trade/review");
  $("#nav [data-page=market]").click(); await requested;
  $("#openPalette").click(); release(); await until(() => ready("market"), "Trade did not finish");
  check(document.activeElement === $("#paletteInput"), "Finished page stole focus from search");
  $("#palette [data-scope=relic]").focus();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
  check(document.activeElement === $("#paletteInput"), "Tab escaped the search dialog");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  check($("#palette").hidden, "Escape did not close search");
  holdNext("trade/review");
  window.dispatchEvent(new Event("wfp:changed")); await requested;
  const oldPage = release;
  await visit("settings"); oldPage(); await pause(10);
  check(ready("settings"), "Late Trade reply overwrote Settings");
  location.hash = "#inventory?item=test";
  await until(() => !$("#drawer").hidden && $("#drawer").textContent.includes("Detail for"), "Detail deep link");
  location.hash = "#market";
  await until(() => ready("market") && $("#drawer").hidden, "Drawer blocked next page");
  holdNext("inventory");
  location.hash = "#inventory?tab=items&item=previous-account-detail";
  await requested;
  const lateDetail = release;
  window.dispatchEvent(new CustomEvent("wfp:account"));
  await until(() => ready("inventory"), "Account refresh with pending deep link");
  lateDetail(); await pause(10);
  check(!location.hash.includes("item=") && location.hash.includes("tab=items") && $("#drawer").hidden, "Account retained a pending detail link");
  await visit("market");
  offline = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => $("#view [data-retry]"), "No disconnected state");
  check(!$("#view").textContent.includes("Prime Grip") && !$("#acctBtn"), "Prior account data visible offline");
  offline = false;
  $("#view [data-retry]").click();
  await until(() => ready("market") && $("#view").textContent.includes(owner + " Prime Grip"), "Retry did not restore current page");
  $("#acctBtn").click(); document.body.click();
  check($("#acctMenu").hidden && $("#acctBtn").getAttribute("aria-expanded") === "false", "Disclosure state after outside click");
  owner = owner === "Alpha" ? "Beta" : "Alpha";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => ready("market") && $("#view").textContent.includes(owner + " Prime Grip"), "Automatic account change on current page");
  check($("#acctBtn").textContent.includes(owner), "Sidebar differs from the account on Trade");
  catalogReady = false;
  document.dispatchEvent(new Event("visibilitychange")); await pause(10);
  $("#nav [data-page=primes]").click();
  await until(() => $("#view").textContent.includes("Loading the game catalog"), "Catalog delay reported as an empty collection");
  catalogError = "Catalog is unavailable";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => $("#view a[href*=advanced]"), "Missing catalog recovery link");
  catalogReady = true; catalogError = null;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => ready("primes"), "Completed catalog failed to populate the active page");
  await visit("market");
  check(issues.length === 0, issues.join("; "));
}
try {
  await run();
  document.body.dataset.checks = checks;
  document.body.dataset.result = "passed";
} catch (e) {
  document.body.dataset.result = e.message;
}
