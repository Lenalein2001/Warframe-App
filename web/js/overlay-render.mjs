const esc = (value) => String(value ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const at = (box) => `left:${box[0]}px;top:${box[1]}px;width:${box[2]}px;height:${box[3]}px`;

export function renderRewards(result, boxes, style = "detailed") {
  if (!result.items?.length) {
    const box = boxes[0];
    return box ? `<div class="slot" style="${at(box)}"><div class="name">Reward scan</div><div class="err">${esc(result.error || "No reward names recognized.")}</div></div>` : "";
  }
  const slots = [];
  const topPrice = result.items.find(item => item.name === result.best)?.price;
  for (let k = 0; k < boxes.length; k++) {
    const item = result.items.find((candidate, i) => (candidate.slot ?? i) === k);
    if (!item) continue;
    const alias = item.slot === k && result.ownerHints?.length === boxes.length ? result.ownerHints[k] : null;
    const stencil = typeof alias === "string" && alias.length <= 43716 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(alias);
    const nameTag = stencil ? `<img alt="Player name from the opening pick" src="${alias}">` : `<b>${esc(alias)}</b>`;
    const owner = alias ? `<div class="relic-owner">Likely owner ${nameTag}</div>` : "";
    const best = topPrice > 0 && item.price === topPrice;
    const pin = item.goal === true ? '<svg class="goal-pin" viewBox="0 0 16 16" role="img" aria-label="Farming goal"><path fill="currentColor" d="M3 1h10v14l-5-3.5L3 15z"/></svg>' : "";
    const name = pin + esc(item.name);
    const label = best ? '<span class="tag">Top quote</span>' : "";
    const ducats = item.ducats > 0 ? `<span class="ducats"><img src="/icons/ducats.png" alt="Ducats">${esc(item.ducats)}</span>` : "";
    if (style === "collection") {
      const counts = item.have == null && item.needed == null
        ? '<div class="collection-wait">Awaiting sync</div>'
        : `<dl class="collection-counts"><div><dt>Owned</dt><dd>${esc(item.have ?? "Unknown")}</dd></div>
            <div${item.needed > 0 ? ' class="needed"' : ""}><dt>Set need</dt><dd>${esc(item.needed ?? "Unknown")}</dd></div></dl>`;
      slots.push(`<div class="slot collection${best ? " best" : ""}" style="${at(boxes[k])}">
        ${owner}<div class="name">${name}</div>${counts}
        <div class="collection-quote"><img class="p" src="/icons/platinum.png" alt="Platinum"><b>${esc(item.price ?? "?")}</b>${label}
        ${item.vaulted === true ? '<span class="vaulted">Vaulted</span>' : ""}${ducats}</div></div>`);
      continue;
    }
    if (style === "compact") {
      const tags = [];
      if (item.needed > 0) tags.push(`<span class="needed">needed ${esc(item.needed)}</span>`);
      else if (item.have != null) tags.push(`owned ${esc(item.have)}`);
      else tags.push("Awaiting sync");
      if (item.vaulted === true) tags.push(`<span class="vaulted">vaulted</span>`);
      slots.push(`<div class="slot compact${best ? " best" : ""}" style="${at(boxes[k])}">
        ${owner}<div class="top"><span class="name">${name}</span></div>
        <div class="compact-meta"><span class="compact-price"><img src="/icons/platinum.png" alt=""><b class="plat${item.price == null ? " none" : ""}">${item.price == null ? "?" : esc(item.price)}</b></span>${label}${ducats}<span class="info">${tags.join(" | ")}</span></div></div>`);
      continue;
    }
    const info = [item.have == null ? "Awaiting sync" : `owned ${esc(item.have)}`];
    if (item.needed > 0) info.push(`<span class="needed">needed ${esc(item.needed)}</span>`);
    if (item.vaulted === true) info.push(`<span class="vaulted">vaulted</span>`);
    slots.push(`<div class="slot${best ? " best" : ""}" style="${at(boxes[k])}">
      ${owner}<div class="top"><span class="name">${name}</span></div>
      <div class="money"><img class="p" src="/icons/platinum.png" alt=""><span class="plat${item.price == null ? " none" : ""}">${item.price == null ? "?" : esc(item.price)}</span>${label}${ducats}</div>
      <div class="info">${info.join(" | ")}</div></div>`);
  }
  return slots.join("");
}

const previewResult = {
  cards: 4, best: "Ash Prime Systems Blueprint",
  items: [
    { slot: 0, name: "Ash Prime Systems Blueprint", price: 25, ducats: 65, have: 0, needed: 1, goal: true },
    { slot: 1, name: "Braton Prime Barrel", price: 4, ducats: 15, have: 2, needed: 0 },
    { slot: 2, name: "Forma Blueprint", price: 0, ducats: 0, have: 3, needed: 0 },
    { slot: 3, name: "Fragor Prime Head", price: 6, ducats: 45, have: 0, needed: 1, vaulted: true }
  ]
};
export function renderRewardPreview(style = "detailed", owners = false) {
  const compact = style === "compact";
  const panelHeight = (compact ? 48 : 86) + (owners ? 18 : 0);
  const sample = owners ? { ...previewResult, ownerHints: ["You", "Ember", "Lotus", "Frost"] } : previewResult;
  const boxes = previewResult.items.map((_, i) => [i * 220, 0, 214, panelHeight]);
  return `<div class="reward-preview is-${compact ? "compact" : style === "collection" ? "collection" : "detailed"}" aria-label="Synthetic relic reward overlay preview">
    <div class="reward-preview__track scan-hud" style="height:${panelHeight}px">${renderRewards(sample, boxes, style)}</div></div>`;
}

function renderFissure(fissure) {
  if (!fissure) return "";
  const mission = `${fissure.tier} ${fissure.mission || "Fissure"}`;
  const mode = fissure.storm ? (fissure.hard ? "Steel Path Void Storm" : "Void Storm") : fissure.hard ? "Steel Path" : "";
  const time = fissure.minutes === 0 ? "<1 min left" : `${fissure.minutes} min left`;
  const more = Number.isSafeInteger(fissure.more) && fissure.more > 0 ? fissure.more : 0;
  return `<footer class="farming-hud__fissure">
    <div class="farming-hud__fissure-line"><strong class="farming-hud__fissure-label" title="${esc(mission)}">${esc(mission)}</strong>${mode ? `<span class="farming-hud__fissure-mode">${mode}</span>` : ""}</div>
    <div class="farming-hud__fissure-line"><span class="farming-hud__fissure-node" title="${esc(fissure.node)}">${esc(fissure.node)}</span><span class="farming-hud__fissure-time">${esc(time)}</span>${more ? `<span class="farming-hud__fissure-match" title="${more} more matching ${more === 1 ? "fissure" : "fissures"}">+${more}</span>` : ""}</div>
  </footer>`;
}

export function renderFarming(result) {
  const rows = result.rows?.slice(0, 4) ?? [];
  if (!rows.length) return "";
  const confirmed = result.confirmed === true;
  const more = Math.max(0, result.rows.length - rows.length) + (Number.isSafeInteger(result.more) && result.more > 0 ? result.more : 0);
  return `<section class="farming-hud" data-confirmed="${confirmed}" data-edge="${result.anchor?.startsWith("bottom-") ? "bottom" : "top"}" aria-label="Pinned farming goals">
    <header class="farming-hud__head"><strong class="farming-hud__title">Pinned farming goals</strong>${confirmed ? "" : '<span class="farming-hud__status">Inventory sync pending</span>'}</header>
    <ul class="farming-hud__goals">${rows.map(row => `<li class="farming-hud__goal">
      <span class="farming-hud__name" title="${esc(row.name)}">${esc(row.name)}</span>
      ${confirmed && row.detail ? `<span class="farming-hud__detail" title="${esc(row.detail)}">${esc(row.detail)}</span>` : ""}
    </li>`).join("")}</ul>
    ${more ? `<p class="farming-hud__more">+${more} more ${more === 1 ? "goal" : "goals"}</p>` : ""}
    ${renderFissure(result.fissure)}
  </section>`;
}

export function renderKim(result) {
  const replies = result.replies?.slice(0, 4) ?? [];
  if (!replies.length) return "";
  const others = result.replies.slice(4);
  return `<section class="kim-hud" aria-label="KIM reply advice">
    <header><strong>KIM - ${esc(result.contact)}</strong><span>${result.romance ? "Romance goal" : replies.length > 1 ? "Equal Chemistry" : "Chemistry goal"}</span></header>
    <ul>${replies.map(reply => `<li><span>Reply ${esc(reply.number)}</span> <b>${esc(reply.text)}</b></li>`).join("")}</ul>
    ${result.rule ? `<p class="kim-rule"><strong>Only if</strong> ${esc(result.rule)}</p>` : ""}
    ${result.otherwise ? `<p>${esc(result.otherwise)}</p>` : ""}
    ${result.earlier ? `<p class="kim-earlier">${esc(result.earlier)}</p>` : ""}
    ${others.length ? `<p>Equally good: ${others.map(reply => "Reply " + esc(reply.number)).join(", ")}</p>` : ""}</section>`;
}

export function renderRiven(r) {
  const gradeClass = (grade) => (grade[0] === "A" ? "a" : grade[0] === "B" ? "b" : "c");
  const units = { "Range": "m", "Punch Through": "m", "Combo Duration": "s", "Initial Combo": "" };
  const positives = r.positives, negatives = r.negatives;
  let sub = r.error ? "Riven" : `${esc(positives)} positives${negatives > 0 ? " + 1 negative" : ""}`;
  if (!r.error && r.unread) sub += ` | ${esc(r.unread)} not readable`;
  const head = `<div class="rhead">${r.image ? `<img src="/api/art?s=80&u=${encodeURIComponent(r.image)}" alt="" onerror="this.remove()">` : ""}
    <div class="names"><div class="weapon">${esc(r.weapon ?? "Riven")}</div><div class="sub">${esc(sub)}</div></div>
    ${r.overall ? `<span class="overall ${gradeClass(r.overall)}" title="The average roll">${esc(r.overall)}</span>` : ""}</div>`;
  if (r.error) return `<div class="riven">${head}<div class="err">${esc(r.error)}</div></div>`;
  const rows = r.stats.map((stat) => {
    const color = gradeClass(stat.grade), amount = Math.min(50, Math.abs(stat.deviation) * 5);
    const uncertain = stat.outOfRange || stat.signConflict;
    return `<div class="rule"><div class="line"><span class="grade ${uncertain ? "c" : color}">${uncertain ? "Check" : esc(stat.grade)}</span>
      <span class="stat">${stat.value < 0 ? "-" : "+"}<b>${Math.abs(stat.value)}${esc(stat.unit ?? units[stat.stat] ?? "%")}</b> ${esc(stat.stat)}</span>
      ${uncertain ? "" : `<span class="dev">${stat.deviation > 0 ? "+" : ""}${stat.deviation.toFixed(1)}%</span>`}</div>
      ${uncertain ? "" : `<div class="roll ${color}" aria-hidden="true"><i class="${stat.deviation < 0 ? "below" : "above"}" style="width:${amount}%"></i><b></b></div>`}</div>`;
  }).join("");
  const warning = r.stats.some(stat => stat.outOfRange || stat.signConflict)
    ? '<div class="err">Check the marked values on the card.</div>' : "";
  const market = r.market;
  const listed = market && market.count > 0
    ? `<span class="v">${esc(market.lowest)}</span><span class="sub">lowest${market.median != null ? ` | ${esc(market.median)} median` : ""}${market.lowestOnline != null ? ` | ${esc(market.lowestOnline)} in game` : ""} | ${esc(market.count)} listed</span>`
    : `<span class="sub">${market ? "No listings with these positives" : esc(r.marketError || "Looking up listings...")}</span>`;
  const median = (key) => r.traded?.[key]?.median;
  const sold = [median("unrolled") != null ? `${Math.round(median("unrolled"))} unrolled` : "", median("rerolled") != null ? `${Math.round(median("rerolled"))} rerolled` : ""].filter(Boolean).join(" | ");
  return `<div class="riven">${head}${rows}${warning}<div class="rule"><div class="price"><img src="/icons/platinum.png" alt="">${listed}</div>
    <div class="sub">warframe.market, same weapon and positives</div>${sold ? `<div class="sub">Sold lately: ${sold}</div>` : ""}</div></div>`;
}

export function renderRivenPreview() {
  return renderRiven({ weapon: "Rubico", positives: 2, negatives: 0, overall: "B",
    stats: [{ stat: "Critical Chance", value: 101.2, grade: "A", deviation: 6 },
      { stat: "Critical Damage", value: 80.5, grade: "B", deviation: -1.5 }],
    market: { lowest: 34, count: 3 }, traded: {} });
}
