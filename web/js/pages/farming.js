import { $, act, api, art, artUrl, debounce, esc, TASK_STATE } from "../lib.js";
import { compareNames } from "../catalog-order.mjs";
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
let goalFilter = "unfinished", goalSort = "board", redrawVersion = 0;
const filters = {
  unfinished: ["Active goals", t => t.state !== "done"],
  reached: ["Reached goals", t => t.state === "done"],
  all: ["All goals", () => true],
  foundry: ["Foundry goals", t => ["ready", "building"].includes(t.state)],
  cave: ["Current Cave offers", t => t.cave === "current"]
};
function progress(t) {
  if (t.state !== "missing" && t.state !== "resources") return null;
  if (!Number.isFinite(t.need) || t.need <= 0 || !Number.isFinite(t.have) || t.have < 0) return null;
  return Math.min(1, t.have / t.need);
}

function card(t, inventoryKnown) {
  const fraction = inventoryKnown ? progress(t) : null;
  const percent = fraction == null ? null : fraction === 1 ? 100 : Math.min(99, Math.round(fraction * 100));
  const relics = t.hasRelics && t.state !== "done";
  const cave = t.cave === "current" ? "Cave offer" : t.cave === "stale" ? "Previous Cave roll" : "Last Cave roll";
  const status = !inventoryKnown && progress(t) != null ? TASK_STATE.pending : t.craftParts ? "Craft components" : TASK_STATE[t.state] || t.state;
  return `<div class="task-cell ${esc(t.state)}"><button type="button" class="task-card${t.image ? "" : " no-art"}" data-task="${esc(t.uid)}">
    ${t.image ? `<span class="task-pic"><img alt="" loading="lazy" decoding="async" src="${esc(artUrl(t.image, 60))}" onerror="imgFail(this)" onload="imgDone(this)"></span>` : ""}
    <span class="task-body">
      <span class="task-top">${esc(t.sub)}${t.cave ? `<span class="task-offer${t.cave === "current" ? " lotus" : ""}" title="Teshin's Cave">${cave}</span>` : ""}</span>
      <span class="task-name">${esc(t.name)}</span>
      ${t.note && t.note !== status ? `<span class="task-note">${esc(t.note)}</span>` : ""}
    </span></button>
    <div class="task-footer">${fraction == null
      ? `<span class="task-state">${esc(status)}</span>`
      : `<span class="bar" aria-hidden="true"><i style="width:${fraction * 100}%"></i></span><span class="num">${percent}%</span>`}
      ${relics ? `<a class="task-action route-link" href="#relics?scope=all&amp;equipment=${encodeURIComponent(t.uid)}&amp;from=board" aria-label="Find relics for ${esc(t.name)}">Find relics</a>` : `<span class="task-action" aria-hidden="true">${t.kind === "item" && ["missing", "ready", "resources"].includes(t.state) ? "See recipe" : "Details"}</span>`}
    </div></div>`;
}

function board(data, filter) {
  const rows = data.tasks;
  const review = data.pending ? `<p class="callout info"><a href="#inventory?pending=1">Review ${data.pending} ${data.pending === 1 ? "record" : "records"} awaiting inventory sync</a></p>` : "";
  if (!rows.length) {
    return `${review}<div class="empty"><b>No farming goals yet</b>Search above for equipment, a mod, an arcane or a resource,
      or choose "Add to farming" in an item's details.</div>`;
  }
  const groups = [["Collect next", ["missing","resources"]], ["Foundry", ["ready","building"]], ["Awaiting confirmation", ["pending"]], ["Goals reached", ["done"]]];
  const visible = rows.filter(filters[filter][1]);
  if (goalSort === "name") visible.sort((a, b) => compareNames(a.name, b.name));
  if (goalSort === "progress" && data.inventoryKnown)
    visible.sort((a, b) => (progress(b) ?? -1) - (progress(a) ?? -1));
  return `${review}
    ${!data.inventoryKnown ? `<p class="callout">Waiting for inventory sync to confirm farming progress.</p>` : ""}
    ${visible.length ? groups.map(([label, states]) => {
      const goals = visible.filter(t => states.includes(t.state));
      return goals.length ? `<section class="goal-group"><h2>${label} <span class="count">${goals.length}</span></h2><div class="task-board">${goals.map(t => card(t, data.inventoryKnown)).join("")}</div></section>` : "";
    }).join("") : filter === "unfinished" && rows.every(filters.reached[1])
      ? '<p class="empty" role="status"><b>All goals reached</b>Goals return here if their inventory drops below target.</p>'
      : '<p role="status">No farming goals match this filter.</p>'}`;
}

function bindBoard(data, element) {
  if (shownAccount !== data.accountKey) {
    goalFilter = "unfinished";
    goalSort = "board";
    query = "";
    $("#taskSearch").value = "";
    $("#taskResults").innerHTML = "";
  }
  shownAccount = data.accountKey;
  shown = data.sig;
  const filter = $("#goalFilter");
  for (const option of filter.options || []) {
    const [label, matches] = filters[option.value];
    option.textContent = `${label} (${data.tasks.filter(matches).length})`;
  }
  const sort = $("#goalSort");
  const byProgress = sort.querySelector?.('[value="progress"]');
  const draw = () => {
    const canRank = data.inventoryKnown && data.tasks.some(t => filters[goalFilter][1](t) && progress(t) != null);
    if (!canRank && goalSort === "progress") goalSort = "board";
    if (byProgress) byProgress.disabled = !canRank;
    sort.value = goalSort;
    element.innerHTML = board(data, goalFilter);
  };
  filter.value = goalFilter;
  sort.onchange = () => { goalSort = sort.value; draw(); };
  filter.onchange = () => { goalFilter = filter.value; draw(); };
  draw();
}

/** Draws the board again when a task changed (after a mission, say); the search stays. */
async function redraw() {
  const version = ++redrawVersion;
  const boardElement = $("#board");
  if (!boardElement) return;
  const data = await api("tasks").catch(() => null);
  if (!data || data.loading || !boardElement.isConnected || version !== redrawVersion || data.accountKey !== shownAccount) return;
  bindBoard(data, boardElement);
}

export default {
  id: "farming",
  title: "Farming",
  icon: "tasks",
  /** The sidebar's count: the tasks that are done. */
  badge: (S) => S.tasks?.done || 0,
  badgeUnit: "done",
  badgeTitle: (n) => `${n} farming task${n === 1 ? "" : "s"} done`,
  async render(view, params, app) {
    const version = ++renderVersion;
    ++redrawVersion;
    const route = location.hash;
    refreshFarming = app.refresh;
    const planning = params.get?.("plan") === "relics";
    const nextPlan = planning ? planSignature(app.state) : null;
    const stalePlan = planning && planState !== nextPlan;
    planState = nextPlan;
    const waiting = '<p class="muted" role="status">Updating selected account...</p>';
    if (stalePlan || shownAccount !== undefined && shownAccount !== (app.state?.account?.key ?? null)) view.innerHTML = waiting;
    const data = await api(planning ? "tasks/relics" : "tasks");
    if (app.active === false || version !== renderVersion || route !== location.hash) return;
    if (planning && nextPlan !== planSignature(app.state) ||
        !data.loading && data.accountKey !== (app.state?.account?.key ?? null)) {
      shown = "";
      if (planning) planState = "";
      view.innerHTML = waiting;
      return;
    }
    if (data.loading) {
      view.innerHTML = `<div class="page"><div class="empty"><b>Loading game data...</b>${esc(data.error || "")}</div></div>`;
      setTimeout(() => app.refresh(), 2500);
      return;
    }
    if (planning) {
      if (shownAccount !== data.accountKey) { query = ""; goalFilter = "unfinished"; goalSort = "board"; }
      shownAccount = data.accountKey;
      relicPlan(view, data, params.get("show") === "sources", params.get("part"), params.get("squad"));
      return;
    }
    view.innerHTML = `<div class="page farming-page"><div class="page-head"><h1 class="grow">Farming</h1>
      <div class="row wrap"><a class="btn ghost" href="#relics?scope=all">Relic catalog</a><a class="btn" href="#farming?plan=relics">Plan relic runs</a></div></div>
      <div class="toolbar goal-tools"><input id="taskSearch" type="search" aria-label="Find a goal to add" placeholder="Find a goal to add" value="${esc(query)}">
        <label>Show <select id="goalFilter">${Object.entries(filters).map(([key, [label]]) => `<option value="${key}">${label}</option>`).join("")}</select></label>
        <label>Sort by <select id="goalSort"><option value="board">Board order</option><option value="progress">Most progress</option><option value="name">Name</option></select></label></div>
      <div id="taskResults"></div>
      <div id="board"></div></div>`;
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
          : `<p class="muted" role="status">No goals found. For a part, search for the equipment it belongs to.</p>`;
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
        if (app.active === false || version !== renderVersion || route !== location.hash || data.accountKey !== (app.state?.account?.key ?? null)) return;
        // A resource is farmed to an amount: ask for it right away.
        if (add.dataset.kind === "resource") drawer.open("task:" + add.dataset.add, true, { focusTarget: true });
        changed();
        return;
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
