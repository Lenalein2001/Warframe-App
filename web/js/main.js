// The app shell: navigation, routing, state polling and keyboard shortcuts.

import { $, act, api, esc, fmt, hydrateIcons, icon, ago } from "./lib.js";
import * as drawer from "./drawer.js";
import * as palette from "./palette.js";
import { gimg, ICON, mrBadge } from "./game.js";
import home from "./pages/home.js";
import mastery from "./pages/mastery.js";
import primes from "./pages/primes.js";
import relics from "./pages/relics.js";
import fissures from "./pages/fissures.js";
import world from "./pages/world.js";
import standing from "./pages/standing.js";
import foundry from "./pages/foundry.js";
import rivens from "./pages/rivens.js";
import market from "./pages/market.js";
import farming from "./pages/farming.js";
import inventory from "./pages/inventory.js";
import kim, { earlierPicks } from "./pages/kim.js";
import { followVisibleMenu, liveReplyAdvice, matchVisibleOpeners, visibleKimMenu } from "./kim-guide.mjs";
import { romanceProfile, romanceOutcome } from "./kim-romance.mjs";
import settings from "./pages/settings.js";

export const PAGES = [home, mastery, primes, relics, fissures, world, standing, foundry, market, rivens, farming, inventory, kim, settings];
/** Preserve 1-9 for the original pages and 0 for Settings. */
const pageKey = (page, i) => page === settings ? "0" : i < 9 ? String(i + 1) : "";

/** What every page can read: the latest /api/state, and a way to re-render. */
export const app = {
  state: null,
  refresh: () => go(true),
};

function route() {
  const [id, query] = (location.hash.slice(1) || "home").split("?");
  return { page: PAGES.find((p) => p.id === (id === "trade" ? "market" : id)) || home, params: new URLSearchParams(query || "") };
}

function renderNav() {
  const { page } = route();
  const nav = $("#nav");
  if (!nav.childElementCount) nav.innerHTML = PAGES.map((p, i) =>
    (p.id === "settings" ? `<div class="sep"></div>` : "") +
    `<a href="#${p.id}" class="${p === page ? "on" : ""}" data-page="${p.id}" title="${esc(p.title)}${pageKey(p, i) ? ` (${pageKey(p, i)})` : ""}">${icon(p.icon)}<span>${esc(p.title)}</span>${p.badge ? `<b class="nav-badge" data-unit="${esc(p.badgeUnit || "")}" hidden></b>` : ""}</a>`).join("");
  const previous = nav.querySelector("[aria-current=page]");
  for (const link of nav.querySelectorAll("[data-page]")) {
    const selected = link.dataset.page === page.id;
    link.classList.toggle("on", selected);
    if (selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const activeLink = nav.querySelector("[aria-current=page]");
  if (activeLink !== previous) activeLink?.scrollIntoView({ block: "nearest" });
  document.title = page.title + " - Warframe Companion";
  renderBadges();
}

/** The small counts beside a page's name: a page with a `badge(state)` says how many. */
function renderBadges() {
  for (const p of PAGES.filter((p) => p.badge)) {
    const el = $(`#nav a[data-page="${p.id}"] .nav-badge`);
    if (!el) continue;
    const n = app.state ? p.badge(app.state) : 0;
    el.hidden = !n;
    el.textContent = n > 99 ? "99+" : String(n);
    el.title = p.badgeTitle ? p.badgeTitle(n) : "";
    if (el.title) el.setAttribute("aria-label", el.title);
  }
}

// ------------------------------------------------------------------ the account switcher

const rankText = (a) => (a.masteryRank == null ? "MR ?" : a.masteryRankMax != null && a.masteryRankMax !== a.masteryRank
  ? `MR ${a.masteryRank}-${a.masteryRankMax}` : a.masteryRank > 30 ? `Legendary ${a.masteryRank - 30}` : `MR ${a.masteryRank}`);
const badge = (a, px) => gimg(a.masteryRank == null ? ICON.mastery : mrBadge(a.masteryRankMax ?? a.masteryRank), px);
let acctShown = "";

/** The account shown, and the others to switch to. Redrawn only when something changed, so an
 *  open menu stays open between polls. */
function renderAccounts() {
  const list = app.state?.accounts || [];
  const sig = JSON.stringify(list.map((a) => [a.key, a.name, a.active, a.playing, a.masteryRank, a.masteryRankMax]));
  if (sig === acctShown) return;
  acctShown = sig;
  const box = $("#acct");
  const cur = list.find((a) => a.active);
  if (!cur) {
    box.innerHTML = `<a class="acct-btn empty" href="#settings">${icon("mastery")}<div class="acct-txt"><b>No account yet</b><span>Start the game once</span></div></a>`;
    return;
  }
  const sub = (a) => `${rankText(a)}${a.playing ? ` · <span class="lotus">in game</span>` : ""}`;
  box.innerHTML = `<button class="acct-btn" id="acctBtn" type="button" aria-controls="acctMenu" aria-expanded="false" title="${list.length > 1 ? "Switch account" : "Account"}">
      ${badge(cur, 30)}<div class="acct-txt"><b class="ellipsis">${esc(cur.name)}</b><span>${sub(cur)}</span></div>${list.length > 1 ? icon("down") : ""}</button>
    <div class="acct-menu" id="acctMenu" hidden>
      ${list.map((a) => `<button type="button" class="${a.active ? "on" : ""}" data-acct="${esc(a.key)}">${badge(a, 24)}
        <div class="acct-txt"><b class="ellipsis">${esc(a.name)}</b><span>${sub(a)}</span></div></button>`).join("")}
      <a href="#settings" class="acct-manage">Manage accounts</a></div>`;
  const menu = $("#acctMenu");
  const toggle = setAccountMenu;
  $("#acctBtn").onclick = (e) => { e.stopPropagation(); toggle(menu.hidden); };
  menu.onclick = async (e) => {
    const b = e.target.closest("[data-acct]");
    toggle(false);
    if (!b || b.classList.contains("on")) return;
    if (await act("account/switch", { key: b.dataset.acct })) window.dispatchEvent(new CustomEvent("wfp:account"));
  };
}

function setAccountMenu(open) {
  const menu = $("#acctMenu");
  if (!menu) return;
  menu.hidden = !open;
  $("#acctBtn").setAttribute("aria-expanded", String(open));
}
document.addEventListener("focusin", e => {
  if (!e.target.closest("#acct") && $("#acctMenu")?.hidden === false) setAccountMenu(false);
});
document.addEventListener("click", (e) => {
  const menu = $("#acctMenu");
  if (menu && !menu.hidden && !e.target.closest("#acct")) setAccountMenu(false);
});

let restartRequested = false;
const updateButton = $("#updateRestart");
updateButton.onclick = async () => {
  const version = app.state?.updateVersion;
  if (!version || restartRequested) return;
  restartRequested = true;
  renderUpdate(version);
  if (!await act("update/restart", { version })) {
    restartRequested = false;
    renderUpdate(app.state?.updateVersion);
    void poll(true);
  }
};

function renderUpdate(version) {
  updateButton.parentElement.hidden = !(version || app.state?.availableVersion);
  updateButton.hidden = !version;
  updateButton.disabled = restartRequested;
  updateButton.textContent = restartRequested ? "Restarting..." : "Update and restart";
  updateButton.title = version ? `Install version ${version} and reopen the companion` : "";
}

function renderRail() {
  const S = app.state;
  renderUpdate(S?.updateVersion);
  if (!S) {
    $("#railStatus").innerHTML = `<div><span class="dot warn"></span>Engine not responding</div>`;
    return;
  }
  const src = S.sources, ms = src.memscan || {};
  const inventory = src.inventory;
  const pending = inventory.pending || 0;
  const inv = pending ? `${fmt(pending)} inventory ${pending === 1 ? "change" : "changes"} awaiting sync`
    : inventory.synced ? `Inventory synced ${ago(inventory.synced)}` : inventory.source ? `Inventory read ${ago(inventory.imported)}` : "Awaiting first inventory sync";
  renderAccounts();
  const playing = S.account.logName && !S.account.playing ? ` <span class="faint">(${esc(S.account.logName)})</span>` : "";
  $("#railStatus").innerHTML = `
    <div><span class="dot ${src.eeLog.active ? "on" : ""}"></span>${src.eeLog.active ? "Game running" : "Game not running"}${src.eeLog.active ? playing : ""}</div>
    <div><span class="dot ${S.account.id ? "on" : "warn"}"></span>${S.account.id ? "Profile linked" : "Account not linked"}</div>
    <div><span class="dot ${pending ? "warn" : inventory.source ? "on" : ""}"></span>${inv}</div>
    ${ms.state === "scanning" ? `<div><span class="dot gold"></span>Reading inventory ${Math.round((ms.progress || 0) * 100)}%</div>` : ""}`;
}

let polling, stateVersion = 0, navigation = 0, current, mount;
let connection = "starting", retryPage = false;
const timers = new Set();
const catalogPages = new Set([mastery, primes, relics]);

function closeAccountViews(preserveItem = false) {
  if (palette.isOpen()) palette.close(false);
  if (drawer.isOpen() || (!preserveItem && route().params.has("item"))) drawer.close({ preserveItem, focus: false });
  setAccountMenu(false);
}

function poll(fresh = false) {
  if (polling && !fresh) return polling;
  const version = ++stateVersion;
  polling = pollOnce(version).finally(() => { if (version === stateVersion) polling = null; });
  return polling;
}

async function pollOnce(version) {
  let state;
  try { state = await api("state"); } catch { state = null; }
  if (version !== stateVersion) return;
  const previous = app.state;
  app.state = state;
  drawer.setAccount(state?.account?.key ?? null);
  if (!state) {
    if (connection !== "offline") {
      connection = "offline";
      resetKimSession();
      closeAccountViews();
      acctShown = "";
      $("#acct").replaceChildren();
      renderRail();
      void go();
    }
    return;
  }
  connection = "ready";
  const root = document.documentElement;
  const theme = state.appearance?.theme || "orbiter", layout = state.appearance?.layout || "sidebar";
  if (root.dataset.theme !== theme) root.dataset.theme = theme;
  if (root.dataset.layout !== layout) root.dataset.layout = layout;
  const switched = previous && previous.account?.key !== state.account?.key;
  if (switched) {
    resetKimSession();
    closeAccountViews();
  }
  renderRail();
  renderBadges();
  const catalogChanged = previous && catalogPages.has(route().page) &&
    (previous.ready !== state.ready || (!state.ready && previous.dataError !== state.dataError));
  if (!previous || switched || retryPage || catalogChanged) void go();
  else if (current === route().page) current.onState?.(state);

}

function pageMessage(view, title, message, retry) {
  view.innerHTML = `<div class="page"><div class="page-head"><h1>${esc(title)}</h1></div>
    <p class="muted" role="status">${esc(message)}</p>${retry ? '<button type="button" data-retry>Retry now</button>' : ""}</div>`;
  const button = view.querySelector("[data-retry]");
  if (button) button.onclick = () => { button.disabled = true; Promise.resolve(retry()).finally(() => { button.disabled = false; }); };
}

async function go(keepScroll = false) {
  const turn = ++navigation;
  const { page, params } = route();
  const viewport = $("#view");
  const same = keepScroll && current === page && mount?.isConnected;

  for (const timer of timers) clearInterval(timer);
  timers.clear();
  renderNav();
  if (!same) {
    mount = document.createElement("div");
    viewport.replaceChildren(mount);
    viewport.scrollTop = 0;
  }
  const view = mount;
  current = page;
  retryPage = false;
  if (!app.state) {
    const offline = connection === "offline";
    viewport.setAttribute("aria-busy", "false");
    pageMessage(view, page.title, offline ? "Connection lost. Reconnecting to the local engine..." :
      connection === "switching" ? "Loading the selected account..." : "Connecting to the local engine...", offline ? () => poll() : null);
    return;
  }
  if (!app.state.ready && catalogPages.has(page)) {
    viewport.setAttribute("aria-busy", "false");
    pageMessage(view, page.title, app.state.dataError || "Loading the game catalog...", null);
    if (app.state.dataError) {
      const link = document.createElement("a");
      link.href = "#settings?section=advanced";
      link.textContent = "Open game data settings";
      view.firstElementChild.append(link);
    }
    return;
  }
  const owner = app.state.account?.key;
  const active = () => turn === navigation && !!app.state && app.state.account?.key === owner && route().page === page;
  const context = {
    get state() { return app.state; },
    get active() { return active(); },
    refresh() { if (active()) return go(true); },
    every(fn, ms) {
      if (!active()) return;
      let busy = false;
      timers.add(setInterval(async () => {
        if (busy || document.hidden || !active()) return;
        busy = true;
        try { await fn(); } catch (e) { console.error("Page refresh:", e); }
        finally { busy = false; }
      }, ms));
    }
  };
  viewport.setAttribute("aria-busy", "true");
  if (!same) pageMessage(view, page.title, "Loading " + page.title + "...", null);
  try {
    await page.render(view, params, context);
  } catch (e) {
    if (!active()) return;
    retryPage = true;
    pageMessage(view, page.title, e.message, () => go());
  }
  if (!active()) return;
  viewport.setAttribute("aria-busy", "false");
  hydrateIcons(view);
  const item = params.get("item");
  if (item && !retryPage && !drawer.isOpen()) drawer.open(item);
}

window.addEventListener("hashchange", () => {
  closeAccountViews(true);
  void go();
  $("#view").focus({ preventScroll: true });
});

document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  const typing = document.activeElement?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  const modal = palette.isOpen() ? $("#palette") : null;
  if (modal && e.key === "Tab") {
    const controls = [...modal.querySelectorAll("button:not(:disabled), input:not(:disabled), a[href]")].filter(el => el.getClientRects().length);
    const edge = e.shiftKey ? controls[0] : controls.at(-1);
    if (edge && (document.activeElement === edge || !modal.contains(document.activeElement))) {
      e.preventDefault();
      (e.shiftKey ? controls.at(-1) : controls[0]).focus();
    }
    return;
  }
  if ((e.ctrlKey && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) {
    e.preventDefault();
    palette.open();
  } else if (e.key === "Escape") {
    const menu = $("#acctMenu");
    if (menu && !menu.hidden) { setAccountMenu(false); $("#acctBtn").focus(); }
    else if (palette.isOpen()) palette.close();
    else if (drawer.isOpen()) drawer.close();
  } else if (!typing && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && /^[0-9]$/.test(e.key) &&
      !palette.isOpen() && !drawer.isOpen() && !document.activeElement?.closest("button, a, summary, [role=dialog]")) {
    const p = PAGES.find((page, i) => pageKey(page, i) === e.key);
    if (p) location.hash = "#" + p.id;
  }
});

// ------------------------------------------------------------------ wheel scrolling
// WebKitGTK on Wayland moves a whole wheel click (about 50-100 px) in one frame, which reads as
// a stutter. Wheel clicks glide here instead: each adds to where the scroll is heading, and the
// view eases there over a few frames. Touchpads send many small steps and keep the native path.
const glide = new Map();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function step(el) {
  const g = glide.get(el);
  const left = g.target - el.scrollTop;
  if (Math.abs(left) < 0.5) { el.scrollTop = g.target; glide.delete(el); return; }
  const before = el.scrollTop;
  el.scrollTop += left * 0.28 + Math.sign(left) * 0.5;
  // An edge (or another script) stopped it: the target is out of reach.
  if (el.scrollTop === before) { glide.delete(el); return; }
  requestAnimationFrame(() => step(el));
}
document.addEventListener("wheel", (e) => {
  if (reducedMotion.matches || e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) < 30 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  if (e.target.closest(".table-wrap, textarea, select")) return;
  const el = e.target.closest("#view, .drawer, .palette-results, #nav, .acct-menu");
  if (!el || el.scrollHeight <= el.clientHeight) return;
  e.preventDefault();
  const delta = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
  const g = glide.get(el);
  const from = g ? g.target : el.scrollTop;
  const target = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, from + delta));
  if (g) g.target = target;
  else { glide.set(el, { target }); requestAnimationFrame(() => step(el)); }
}, { passive: false });

$("#openPalette").onclick = () => palette.open();
palette.setPages(PAGES);
// A change made in the drawer (a pin or farming goal) shows on the page behind it, and in
// the sidebar's counts at once rather than at the next poll.
window.addEventListener("wfp:appearance", () => poll(true));

window.addEventListener("wfp:changed", () => { app.refresh(); poll(); });
// Another account is shown: everything on the page belongs to it.
window.addEventListener("wfp:account", () => {
  resetKimSession();
  closeAccountViews();
  app.state = null;
  drawer.setAccount(null);
  connection = "switching";
  acctShown = "";
  $("#acct").replaceChildren();
  $("#railStatus").textContent = "";
  void go();
  void poll(true);
});
hydrateIcons(document.body);
void go();
void poll();
setInterval(() => { if (!document.hidden) poll(); }, 5000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

// Fixed diagnostic marker; no profile data crosses the native bridge.
let kimReadVersion = 0;
let kimMenuId;
let lastMatchedMenu;
let lastKimSequence = 0;
function resetKimSession() {
  kimReadVersion++;
  lastMatchedMenu = null;
  kimMenuId = null;
  kim.clearLiveMenu();
}
window.external?.receiveMessage?.(async message => {
  try {
    const { kind, id, previous, sequence } = JSON.parse(message);
    if (kind === "kim-menu-closed" && id === kimMenuId) { kimReadVersion++; kimMenuId = null; return; }
    if (kind !== "kim-reset" && (kind !== "kim-menu" || !id)) return;
    if (Number.isSafeInteger(sequence)) {
      if (sequence <= lastKimSequence) return;
      lastKimSequence = sequence;
    }
    if (kind === "kim-reset") {
      resetKimSession();
      return;
    }
    const version = ++kimReadVersion;
    kimMenuId = id;
    const lines = await api("kim/menu", { id });
    if (version !== kimReadVersion || !Array.isArray(lines) || !lines.length) return;
    const menu = await visibleKimMenu(lines);
    if (!menu || version !== kimReadVersion) return;
    const { contact, graph } = menu;
    if (previous && previous === lastMatchedMenu?.id && graph === lastMatchedMenu.graph)
      menu.match = followVisibleMenu(graph, lastMatchedMenu.match, menu.match);
    const { match } = menu;
    lastMatchedMenu = { id, graph, match };
    const profile = romanceProfile(contact.key);
    const replies = liveReplyAdvice(graph, match, profile ? (outcome, state) => romanceOutcome(profile, outcome, state).priority : undefined);
    const openings = await matchVisibleOpeners(graph, [match.start], lines);
    if (version !== kimReadVersion) return;
    if (!replies.length) {
      kim.acceptLiveMenu(menu, openings, replies);
      return;
    }
    const checks = replies[0].checks;
    const visible = replies.filter(reply => JSON.stringify(reply.checks) === JSON.stringify(checks))
      .map(({ number, text }) => ({ number, text }));
    const rule = checks.map(c => {
      const dating = /^(Amir|Aoi|Arthur|Eleanor|Lettie|Quincy|Lyon|Marie|Roathe)Dating$/.exec(c.key);
      if (dating) return (c.value ? "dating " : "not dating ") + dating[1];
      return c.key + (c.value === "counter" ? ": " : " is ") + c.label.toLowerCase();
    }).join(", ");
    const opposite = checks.length === 1 && typeof checks[0].value === "boolean" && replies.find(r =>
      r.checks.length === 1 && r.checks[0].key === checks[0].key && r.checks[0].value === !checks[0].value);
    const otherwise = opposite ? `Otherwise, reply ${opposite.number}: ${opposite.text}` : "";
    const hint = { id, contact: contact.name, romance: !!profile, replies: visible, rule, otherwise };
    // The foreground player can use the hint while the companion redraws a
    // long conversation. A guide rendering failure must not suppress the HUD.
    const presenting = api("kim/hint", hint);
    try { kim.acceptLiveMenu(menu, openings, replies); }
    finally { await presenting; }
    if (!checks.length || version !== kimReadVersion) return;
    const earlier = await earlierPicks(contact.key, match.tag, opposite ? [...checks, ...opposite.checks] : checks, () => version === kimReadVersion);
    if (!earlier.length || version !== kimReadVersion) return;
    kim.acceptLiveMenu(menu, openings, replies, earlier);
    const row = earlier.find(row => !row.key.endsWith("Dating")) ?? earlier[0];
    const lastPick = row.picks.at(-1);
    const instruction = row.opening === lastPick ? `start ${row.source}'s chat with "${lastPick}"` :
      `pick "${lastPick}" in ${row.source}'s chat that starts "${row.opening}"`;
    const detail = `One way to ${row.value ? "set" : "clear"} ${row.key}: ${instruction}`;
    await api("kim/hint", { ...hint, earlier: detail });
  } catch {
    // The overlay stays hidden if the menu or guide cannot be read.
  }
});
window.external?.sendMessage?.("companion-ui-ready");
