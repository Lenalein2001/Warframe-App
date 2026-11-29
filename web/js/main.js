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
import settings from "./pages/settings.js";

export const PAGES = [home, mastery, primes, relics, fissures, world, standing, foundry, market, rivens, farming, inventory, settings];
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
    `<a href="#${p.id}" class="${p === page ? "on" : ""}" data-page="${p.id}" title="${esc(p.title)}${pageKey(p, i) ? ` (${pageKey(p, i)})` : ""}">${icon(p.icon)}<span>${esc(p.title)}</span>${p.badge ? `<b class="nav-badge" hidden></b>` : ""}</a>`).join("");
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

function renderRail() {
  const S = app.state;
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

// ------------------------------------------------------------------ a newer version
// The engine asks GitHub once when it starts; the popup shows once per window.

let updateShown = false, updateOpener;

/** A release's notes, which are the changelog's Markdown: headings, bullets (their wrapped lines
 *  joined back), bold and code. Everything else stays plain text. */
function notesHtml(md) {
  const blocks = [];
  for (const line of String(md || "").split(/\r?\n/)) {
    const last = blocks[blocks.length - 1];
    if (!line.trim()) blocks.push(null);
    else if (/^#{1,6}\s/.test(line)) blocks.push({ kind: "h", text: line.replace(/^#+\s*/, "") });
    else if (/^\s*[-*]\s/.test(line)) blocks.push({ kind: "li", text: line.replace(/^\s*[-*]\s+/, "") });
    else if (last) last.text += " " + line.trim();
    else blocks.push({ kind: "p", text: line.trim() });
  }
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
  let html = "", list = false;
  for (const b of blocks.filter(Boolean)) {
    if (b.kind !== "li" && list) { html += "</ul>"; list = false; }
    if (b.kind === "li" && !list) { html += "<ul>"; list = true; }
    html += b.kind === "h" ? `<h3>${inline(b.text)}</h3>` : b.kind === "li" ? `<li>${inline(b.text)}</li>` : `<p>${inline(b.text)}</p>`;
  }
  return list ? html + "</ul>" : html;
}

function closeUpdate() {
  $("#update").hidden = true;
  if (updateOpener?.isConnected) updateOpener.focus();
}

function showUpdate(u) {
  updateShown = true;
  updateOpener = document.activeElement;
  const box = $("#update .modal-box");
  const date = u.published ? new Date(u.published).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : "";
  const notes = notesHtml(u.notes);
  box.innerHTML = `<div class="modal-head"><div class="grow"><h2 id="updateTitle">A new version is out</h2>
      <p class="muted">Warframe Companion ${esc(u.version)}${date ? `, released ${esc(date)}` : ""}. You have ${esc(u.current)}.</p></div>
      <button class="ghost icon" type="button" data-later title="Close" aria-label="Close">${icon("x")}</button></div>
    ${u.name ? `<div class="modal-title">${esc(u.name)}</div>` : ""}
    ${notes ? `<div class="modal-notes">${notes}</div>` : ""}
    <div class="modal-foot"><button type="button" data-later>Later</button>
      ${u.url ? `<a class="btn ${u.canInstall ? "ghost" : "primary"}" href="${esc(u.url)}" target="_blank" rel="noopener" data-get>${icon("link")} Release page</a>` : ""}
      ${u.canInstall ? '<button type="button" class="primary" data-install>Download and open installer</button>' : ""}</div><p role="status" data-update-status hidden></p>`;
  const install = box.querySelector("[data-install]");
  if (install) install.onclick = async () => {
    const status = box.querySelector("[data-update-status]");
    install.disabled = true; status.hidden = false; status.textContent = "Downloading and verifying the installer...";
    try { await api("update/install", { version: u.version }); status.textContent = "Continue in the Windows installer."; }
    catch (error) { status.textContent = error.message; install.disabled = false; }
  };
  for (const b of box.querySelectorAll("[data-later], [data-get]")) b.addEventListener("click", closeUpdate);
  $("#update").hidden = false;
  box.querySelector("[data-get]")?.focus();
}

// A click beside the box closes it too.
$("#update").addEventListener("click", (e) => { if (e.target.id === "update") closeUpdate(); });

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
  if (switched) closeAccountViews();
  renderRail();
  renderBadges();
  const catalogChanged = previous && catalogPages.has(route().page) &&
    (previous.ready !== state.ready || (!state.ready && previous.dataError !== state.dataError));
  if (!previous || switched || retryPage || catalogChanged) void go();
  else if (current === route().page) current.onState?.(state);
  if (state.update && !updateShown) {
    try { showUpdate(state.update); } catch (e) { console.error("Update popup:", e); }
  }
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
  if ($("#update").hidden) $("#view").focus({ preventScroll: true });
});

document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  const modal = !$("#update").hidden ? $("#update") : palette.isOpen() ? $("#palette") : null;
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
    if ($("#update").hidden) palette.open();
  } else if (e.key === "Escape") {
    const menu = $("#acctMenu");
    if (!$("#update").hidden) closeUpdate();
    else if (menu && !menu.hidden) { setAccountMenu(false); $("#acctBtn").focus(); }
    else if (palette.isOpen()) palette.close();
    else if (drawer.isOpen()) drawer.close();
  } else if (!typing && !e.ctrlKey && !e.altKey && /^[0-9]$/.test(e.key) && !palette.isOpen() && !drawer.isOpen() && $("#update").hidden) {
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
window.addEventListener("wfp:review-update", () => { if (app.state?.update) showUpdate(app.state.update); });
window.addEventListener("wfp:changed", () => { app.refresh(); poll(); });
// Another account is shown: everything on the page belongs to it.
window.addEventListener("wfp:account", () => {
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
window.external?.sendMessage?.("companion-ui-ready");
