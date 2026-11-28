import { esc, fmt } from "./lib.js";

export const goalLink = g => `<a href="#farming?item=${encodeURIComponent("task:" + g.uid)}">${esc(g.name)}</a>`;

const changePageSize = 80;
export const defaultChangeFilters = () => ({ direction: "all", goalsOnly: false, limit: changePageSize });

export function changesPanel(panel, data, filters) {
  if (data.from == null || data.to == null) {
    panel.innerHTML = '<div class="empty">Changes appear after two consecutive confirmed inventories for this account.</div>';
    return;
  }
  const date = t => esc(new Date(t * 1000).toLocaleString());
  const rows = [...data.currencies, ...[...data.items].sort((a, b) => a.name.localeCompare(b.name))];
  const goals = data.goals.length ? `<h2>Farming progress</h2><div class="list">${data.goals.map(g =>
    `<a class="list-row" href="#farming?item=${encodeURIComponent("task:" + g.uid)}"><b>${esc(g.name)}</b>
       <span>${esc(g.before)} &rarr; ${esc(g.after)}${g.before === g.after && g.beforeHave !== g.afterHave ? ` (${fmt(g.beforeHave)} &rarr; ${fmt(g.afterHave)})` : ""}</span></a>`).join("")}</div>` : "";
  const interval = `<p class="muted">${date(data.from)} &rarr; ${date(data.to)}</p>${data.limited ? '<p class="callout">Some quantities could not be compared between these syncs.</p>' : ""}`;
  if (!rows.length) {
    panel.innerHTML = interval + `<div class="empty">${data.limited ? "No changes found in the comparable quantities." : "No item or currency changes recorded."}</div>` + goals;
    return;
  }
  panel.innerHTML = interval + `<div class="toolbar">
    <label>Quantity change <select data-direction><option value="all">All changes</option><option value="up">Increases</option><option value="down">Decreases</option></select></label>
    <label class="check"><input type="checkbox" data-goals>Linked to farming goals</label>
    <button type="button" class="ghost" data-reset>Reset filters</button><span class="count" role="status" data-count></span></div>
    <div class="inventory-table"><table aria-label="Item and currency changes"><thead><tr><th>Item or currency</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody></tbody></table></div>
    <p data-empty hidden>No changes match these filters.</p><button type="button" data-more hidden>Show more</button>` + goals;
  const direction = panel.querySelector("[data-direction]");
  const goalsOnly = panel.querySelector("[data-goals]");
  const reset = panel.querySelector("[data-reset]");
  const more = panel.querySelector("[data-more]");
  function draw() {
    direction.value = filters.direction;
    goalsOnly.checked = filters.goalsOnly;
    reset.disabled = filters.direction === "all" && !filters.goalsOnly;
    const matches = rows.filter(r => (filters.direction === "all" || (filters.direction === "up" ? r.delta > 0 : r.delta < 0))
      && (!filters.goalsOnly || r.goals?.length));
    const visible = matches.slice(0, filters.limit);
    panel.querySelector("tbody").innerHTML = visible.map(r => `<tr><td>${esc(r.name)}${(r.goals || []).map(g => `<small>${goalLink(g)}</small>`).join("")}</td>
      <td>${fmt(r.before)}</td><td>${fmt(r.after)}</td><td>${r.delta > 0 ? "+" : ""}${fmt(r.delta)}</td></tr>`).join("");
    panel.querySelector("[data-count]").textContent = visible.length === matches.length
      ? `${fmt(matches.length)} ${matches.length === 1 ? "change" : "changes"}` : `${fmt(visible.length)} of ${fmt(matches.length)} changes`;
    panel.querySelector(".inventory-table").hidden = !matches.length;
    panel.querySelector("[data-empty]").hidden = !!matches.length;
    more.hidden = visible.length === matches.length;
  }
  direction.onchange = () => { filters.direction = direction.value; filters.limit = changePageSize; draw(); };
  goalsOnly.onchange = () => { filters.goalsOnly = goalsOnly.checked; filters.limit = changePageSize; draw(); };
  reset.onclick = () => { filters.direction = "all"; filters.goalsOnly = false; filters.limit = changePageSize; draw(); direction.focus(); };
  more.onclick = () => { filters.limit += changePageSize; draw(); };
  draw();
}
