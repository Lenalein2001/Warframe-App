// The command palette (Ctrl+K or /): pages, items, parts and relics by name.

import { $, api, art, debounce, esc, icon, plat } from "./lib.js";
import * as drawer from "./drawer.js";

let pages = [];
let results = [];
let sel = 0;
let lookupError = "";
let query = "";
let searchVersion = 0;
let searching = false;
let scope = "", opener, moved = false;
const scopes = [["", "All"], ["page", "Pages"], ["item", "Equipment"], ["part", "Parts"], ["relic", "Relics"]];

/** The pages the palette can jump to; set once by main.js. */
export function setPages(list) {
  pages = [...list, { id: "market?view=prices", title: "Price check", icon: "market" },
    { id: "rivens?view=scan", title: "Last riven scan", icon: "rivens" },
    { id: "settings?section=appearance", title: "Appearance: themes and layout", icon: "settings" },
    { id: "settings?section=overlays", title: "Reward overlays and hotkeys", icon: "settings" }];
}

export const isOpen = () => !$("#palette").hidden;

export function open() {
  if (isOpen()) return;
  opener = document.activeElement; scope = "";
  $("#palette").hidden = false;
  const group = $(".palette-scopes");
  group.innerHTML = scopes.map(([key,label]) => `<button type="button" data-scope="${key}" aria-pressed="${key === scope}">${label}</button>`).join("");
  group.onclick = e => {
    const b = e.target.closest("[data-scope]");
    if (!b) return;
    scope = b.dataset.scope;
    for (const el of group.querySelectorAll("button")) el.setAttribute("aria-pressed", String(el === b));
    $("#paletteInput").focus(); show($("#paletteInput").value);
  };
  const input = $("#paletteInput");
  input.value = "";
  input.focus();
  show("");
}

export function close(restore = true) {
  searchVersion++;
  $("#palette").hidden = true;
  if (restore && opener?.isConnected) opener.focus();
}

function choose(r) {
  close(false);
  if (r.kind === "page") {
    if (drawer.isOpen()) drawer.close();
    location.hash = "#" + r.key;
  }
  else drawer.open(r.key);
}

function render() {
  $("#paletteResults").innerHTML = results.map((r, i) => `<li id="palette-hit-${i}" aria-selected="${i === sel}" class="${i === sel ? "sel" : ""}" data-i="${i}" role="option">
      ${r.kind === "page" ? `<div class="art sm" style="display:grid;place-items:center">${icon(r.icon)}</div>` : art(r.image, "sm")}
      <div class="main"><div class="t">${esc(r.name)}</div>${r.sub ? `<div class="s">${esc(r.sub)}</div>` : ""}</div>
      ${r.price != null ? plat(r.price) : ""}<span class="kind">${esc(r.kind)}</span></li>`).join("")
    || `<li class="muted">${searching ? "Searching..." : scope && scope !== "page" && query.trim().length < 2 ? "Enter at least two characters." : "No matching results."}</li>`;
  const input = $("#paletteInput");
  if (results[sel]) input.setAttribute("aria-activedescendant", "palette-hit-" + sel);
  else input.removeAttribute("aria-activedescendant");
  $("#paletteFooter").innerHTML = (lookupError ? `<p role="status">${esc(lookupError)}</p>` : "") +
    (query.trim().length >= 2 ? `<a href="https://wiki.warframe.com/w/Special:Search?search=${encodeURIComponent(query.trim())}" target="_blank" rel="noopener">Search the Warframe Wiki for ${esc(query.trim())}</a>` : "");
  for (const li of document.querySelectorAll("#paletteResults li[data-i]")) {
    li.onclick = () => choose(results[+li.dataset.i]);
  }
  revealSelection(document.querySelector("#paletteResults li.sel"));
}

function revealSelection(row) {
  if (!row) return;
  const list = $("#paletteResults");
  const bounds = list.getBoundingClientRect(), selected = row.getBoundingClientRect();
  if (selected.top < bounds.top) list.scrollTop += selected.top - bounds.top;
  else if (selected.bottom > bounds.bottom) list.scrollTop += selected.bottom - bounds.bottom;
}

function moveSelection(delta) {
  if (!results.length) return;
  moved = true;
  const next = Math.max(0, Math.min(sel + delta, results.length - 1));
  if (next === sel) return;
  const rows = document.querySelectorAll("#paletteResults li[data-i]");
  for (const index of [sel, next]) {
    rows[index]?.classList.toggle("sel", index === next);
    rows[index]?.setAttribute("aria-selected", String(index === next));
  }
  sel = next;
  $("#paletteInput").setAttribute("aria-activedescendant", "palette-hit-" + sel);
  revealSelection(rows[sel]);
}

async function show(q) {
  if (!isOpen() || $("#paletteInput").value !== q) return;
  const version = ++searchVersion;
  query = q;
  searching = scope !== "page" && q.trim().length >= 2;
  lookupError = "";
  const ql = q.trim().toLowerCase();
  moved = false;
  const pageHits = pages.filter(p => (!scope || scope === "page") && (!ql || [p.title, ...(p.aliases || [])].some(n => n.toLowerCase().includes(ql))))
    .map((p) => ({ kind: "page", key: p.id, name: p.title, icon: p.icon, sub: "Go to page" }));
  results = pageHits;
  sel = 0;
  render();
  if (ql.length < 2 || scope === "page") return;
  try {
    const found = await api("find?q=" + encodeURIComponent(q) + "&kind=" + encodeURIComponent(scope));
    if (version !== searchVersion || $("#paletteInput").value !== q || !isOpen()) return;
    if (found.loading) throw new Error(found.error || "Game data is still loading.");
    const previous = moved ? results[sel] : null;
    const exact = pageHits.filter(p => p.name.toLowerCase() === ql || pages.find(row => row.id === p.key)?.aliases?.some(n => n.toLowerCase() === ql));
    results = [...exact, ...found, ...pageHits.filter(p => !exact.includes(p))];
    searching = false;
    sel = previous ? Math.max(0, results.findIndex(r => r.key === previous.key && r.kind === previous.kind)) : 0;
    render();
  } catch (e) {
    if (version !== searchVersion || $("#paletteInput").value !== q || !isOpen()) return;
    searching = false;
    lookupError = `Search unavailable: ${e.message}`;
    render();
  }
}

const search = debounce(show, 120);
$("#paletteInput").addEventListener("input", (e) => {
  searchVersion++;
  query = e.target.value;
  results = [];
  lookupError = "";
  searching = query.trim().length >= 2;
  sel = 0;
  render();
  search(query);
});
$("#paletteInput").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); moveSelection(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); moveSelection(-1); }
  else if (e.key === "Enter" && results[sel]) { e.preventDefault(); choose(results[sel]); }
});
$("#palette").addEventListener("click", (e) => { if (e.target.id === "palette") close(); });
