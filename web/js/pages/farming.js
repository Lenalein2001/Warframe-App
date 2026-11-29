// Farming tasks: a board of what the account shown is after - equipment, mods, arcanes and
// resources - each card coloured by how far along it is (src/tasks.rs). A task's details open in
// the drawer.

import { $, act, api, art, artUrl, debounce, esc, TASK_STATE, toast } from "../lib.js";
import * as drawer from "../drawer.js";
import { relicPlan } from "../farming-relics.js";

let query = "";
/** A task was added or taken off: main.js redraws the page and the sidebar's count. */
const changed = () => window.dispatchEvent(new CustomEvent("wfp:changed"));
/** The board's signature when it was drawn: /api/state carries the current one. */
let shown = "", shownAccount, refreshFarming;
let renderVersion = 0;
let planState;
const planSignature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig, s?.tasks?.sig, s?.ready]);
let goalFilter = "all", redrawVersion = 0;

function card(t) {
  const pct = t.need ? Math.min(100, Math.round((100 * t.have) / t.need)) : 0;
  return `<button type="button" class="task-card ${esc(t.state)}${t.image ? "" : " no-art"}" data-task="${esc(t.uid)}">
    ${t.image ? `<span class="task-pic"><img alt="" loading="lazy" decoding="async" src="${esc(artUrl(t.image, 60))}" onerror="imgFail(this)" onload="imgDone(this)"></span>` : ""}
    <span class="task-body">
      <span class="task-top"><span class="task-kind">${esc(t.sub)}</span><span class="task-state">${esc(TASK_STATE[t.state] || t.state)}</span></span>
      <span class="task-name">${esc(t.name)}</span>
      ${t.cave ? `<span class="pill ${t.cave === "current" ? "lotus" : ""}">${t.cave === "current" ? "Offered in Teshin's Cave" : t.cave === "stale" ? "Previous Cave roll" : "Last recorded Cave roll"}</span>` : ""}
      ${t.note !== TASK_STATE[t.state] ? `<span class="task-note">${esc(t.note)}</span>` : ""}
      ${["missing","resources"].includes(t.state) ? `<span class="bar thin"><i style="width:${pct}%"></i></span>` : ""}
    </span></button>`;
}

function board(data, filter) {
  const rows = data.tasks;
  const review = data.pending ? `<p class="callout info"><a href="#inventory?pending=1">Review ${data.pending} ${data.pending === 1 ? "record" : "records"} awaiting inventory sync</a></p>` : "";
  if (!rows.length) {
    return `${review}<div class="empty"><b>No tasks yet</b>Search above for equipment, a mod, an arcane or a resource,
      or choose "Add to farming" in an item's details.</div>`;
  }
  const ranked = rows.some((t) => t.kind === "mod" || t.kind === "arcane");
  const groups = [["Collect next", ["missing","resources"]], ["Foundry", ["ready","building"]], ["Awaiting confirmation", ["pending"]], ["Goals reached", ["done"]]];
  const visible = rows.filter(t => filter === "unfinished" ? t.state !== "done" : filter === "cave" ? t.cave === "current" : filter === "foundry" ? ["ready","building"].includes(t.state) : true);
  return `${review}
    ${!data.inventoryKnown ? `<p class="callout">No inventory loaded: the colours only use counts you set by hand.</p>` : ""}
    ${data.inventoryKnown && !data.ranksKnown && ranked ? `<p class="callout info">Ranked mods and arcanes are counted from the next inventory read; until then only unranked copies count.</p>` : ""}
    ${visible.length ? groups.map(([label, states]) => {
      const goals = visible.filter(t => states.includes(t.state));
      return goals.length ? `<section class="goal-group"><h2>${label} <span class="count">${goals.length}</span></h2><div class="task-board">${goals.map(card).join("")}</div></section>` : "";
    }).join("") : '<p role="status">No farming goals match this filter.</p>'}`;
}

function clearPreview(data) {
  if (!data.done) return "";
  return `<details class="finished-goals"><summary>Review finished goals (${data.done})</summary>
    <ul>${data.tasks.filter(t => t.state === "done").map(t => `<li>${esc(t.name)} - ${esc(t.note)}</li>`).join("")}</ul>
    <button type="button" data-clear data-account="${esc(data.accountKey)}" data-sig="${esc(data.sig)}">Remove from board (${data.done})</button></details>`;
}

function bindBoard(data, element) {
  if (shownAccount !== data.accountKey) {
    goalFilter = "all";
    query = "";
    $("#taskSearch").value = "";
    $("#taskResults").innerHTML = "";
  }
  shownAccount = data.accountKey;
  shown = data.sig;
  const filter = $("#goalFilter");
  filter.value = goalFilter;
  filter.onchange = () => { goalFilter = filter.value; element.innerHTML = board(data, goalFilter); };
  element.innerHTML = board(data, goalFilter);
}

/** Draws the board again when a task changed (after a mission, say); the search stays. */
async function redraw() {
  const version = ++redrawVersion;
  const boardElement = $("#board");
  if (!boardElement) return;
  const data = await api("tasks").catch(() => null);
  if (!data || data.loading || !boardElement.isConnected || version !== redrawVersion || data.accountKey !== shownAccount) return;
  bindBoard(data, boardElement);
  $("#clearSlot").innerHTML = clearPreview(data);
}

export default {
  id: "farming",
  title: "Farming",
  icon: "tasks",
  /** The sidebar's count: the tasks that are done. */
  badge: (S) => S.tasks?.done || 0,
  badgeTitle: (n) => `${n} farming task${n === 1 ? "" : "s"} done`,
  async render(view, params, app) {
    const version = ++renderVersion;
    ++redrawVersion;
    const route = location.hash;
    refreshFarming = app.refresh;
    const planning = params.get?.("plan") === "relics";
    planState = planning ? planSignature(app.state) : null;
    const waiting = '<p class="muted" role="status">Updating selected account...</p>';
    if (shownAccount !== undefined && shownAccount !== (app.state?.account?.key ?? null)) view.innerHTML = waiting;
    const data = await api(planning ? "tasks/relics" : "tasks");
    if (app.active === false || version !== renderVersion || route !== location.hash) return;
    if (!data.loading && data.accountKey !== (app.state?.account?.key ?? null)) {
      shown = "";
      if (planning) planState = "";
      view.innerHTML = waiting;
      return;
    }
    if (data.loading) {
      view.innerHTML = `<div class="page"><div class="empty"><b>Loading game data…</b>${esc(data.error || "")}</div></div>`;
      setTimeout(() => app.refresh(), 2500);
      return;
    }
    if (planning) {
      if (shownAccount !== data.accountKey) { query = ""; goalFilter = "all"; }
      shownAccount = data.accountKey;
      relicPlan(view, data, params.get("show") === "sources", params.get("part"));
      return;
    }
    view.innerHTML = `<div class="page"><div class="page-head"><h1 class="grow">Farming</h1>
      <a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      <div class="toolbar"><input id="taskSearch" type="search" aria-label="Add a task" placeholder="Add a task: equipment, mod, arcane or resource" value="${esc(query)}">
        <label>Show <select id="goalFilter"><option value="all">All goals</option><option value="unfinished">Unfinished goals</option><option value="foundry">Foundry goals</option><option value="cave">Current Cave offers</option></select></label></div>
      <div id="taskResults"></div>
      <div id="board"></div><div id="clearSlot">${clearPreview(data)}</div></div>`;
    bindBoard(data, $("#board"));
    const searchInput = $("#taskSearch");
    const search = async () => {
      const current = query;
      if ($("#taskSearch") !== searchInput) return;
      if (current.trim().length < 2) { $("#taskResults").innerHTML = ""; return; }
      try {
        const found = await api("find-task?q=" + encodeURIComponent(current));
        if ($("#taskSearch") !== searchInput || searchInput.value !== current) return;
        if (found.loading) throw new Error(found.error || "Game data is still loading.");
        if (found.some(r => r.accountKey !== shownAccount)) { $("#taskResults").innerHTML = ""; return; }
        $("#taskResults").innerHTML = found.length ? `<div class="list task-results">${found.map((r) =>
          `<div class="list-row">${art(r.image, "sm")}<div class="main"><div class="t">${esc(r.name)}</div><div class="s">${esc(r.sub)}</div></div>
          <button data-add="${esc(r.key)}" data-account="${esc(r.accountKey)}" data-kind="${esc(r.kind)}" ${r.added ? "disabled" : ""}>${r.added ? "On the board" : "Add"}</button></div>`).join("")}</div>`
          : `<div class="muted">Nothing to farm by that name. Parts are farmed for their equipment, and Ctrl+K finds everything else.</div>`;
      } catch (e) {
        if ($("#taskSearch") === searchInput && searchInput.value === current) $("#taskResults").innerHTML = `<div class="callout">${esc(e.message)}</div>`;
      }
    };
    const searchLater = debounce(search, 150);
    $("#taskSearch").oninput = (e) => { query = e.target.value; searchLater(); };
    if (query) search();
    view.querySelector(".page").onclick = async (e) => {
      const task = e.target.closest("[data-task]");
      if (task) { drawer.open("task:" + task.dataset.task); return; }
      const add = e.target.closest("[data-add]");
      if (add) {
        add.disabled = true;
        if (!(await act("manual/task", { accountKey: add.dataset.account || null, uid: add.dataset.add, onBoard: true }, "Added to the farming board"))) {
          add.disabled = false;
          return;
        }
        changed();
        // A resource is farmed to an amount: ask for it right away.
        if (add.dataset.kind === "resource") drawer.open("task:" + add.dataset.add, true, { focusTarget: true });
        return;
      }
      const clear = e.target.closest("[data-clear]");
      if (clear) {
        clear.disabled = true;
        const r = await act("tasks/clear", { accountKey: clear.dataset.account, sig: clear.dataset.sig });
        if (r) {
          toast(`Took ${r.removed} finished task${r.removed === 1 ? "" : "s"} off the board`);
          changed();
        } else { clear.disabled = false; await redraw(); }
      }
    };
  },
  onState(S) {
    if (!S.tasks || !refreshFarming) return;
    if (planState != null) {
      if (planState !== planSignature(S)) refreshFarming();
      return;
    }
    if (!shown || (S.account?.key ?? null) !== shownAccount) refreshFarming();
    else if (S.tasks.sig !== shown) redraw();
  },
};
