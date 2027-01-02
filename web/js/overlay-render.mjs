import { rewardLeaders } from "./reward-values.mjs";

const esc = (value) => String(value ?? "").replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const at = (box) => `left:${box[0]}px;top:${box[1]}px;width:${box[2]}px;height:${box[3]}px`;

function rewardHighlights(result) {
  const leaders = rewardLeaders(result.items);
  const labels = { price: "Top quote", ducats: "Top Ducats", needed: "Needed", goals: "Goal" };
  const mode = Object.hasOwn(labels, result.highlight) ? result.highlight : "price";
  return item => {
    const signals = {
      ...leaders(item),
      needed: Number.isFinite(item.needed) && item.needed > 0,
      goals: item.goal === true
    };
    const classes = Object.keys(signals).filter(key => signals[key]).map(key => `reward-${key}`);
    if (signals[mode]) classes.push("best", `highlight-${mode}`);
    return { signals, classes: classes.length ? " " + classes.join(" ") : "", label: signals[mode] ? labels[mode] : "" };
  };
}

const lastPart = item => item.lastPart === true && item.have != null && item.needed === 1;
function rewardCounts(item, compact) {
  if (item.have == null && item.needed == null) return "Awaiting sync";
  const owned = item.have == null ? "Owned ?" : `Owned ${esc(item.have)}`;
  const need = lastPart(item) ? '<span class="needed last-part">Last part</span>'
    : item.needed > 0 ? `<span class="needed">Need ${esc(item.needed)}</span>`
    : item.needed == null ? "Need ?" : "";
  if (compact) return need || owned;
  return need ? owned + " | " + need : owned;
}

// Leave space for the last digits even when the name or number is very long.
// The prefix can shrink, including the leading digits of a numeric alias.
function ownerName(alias) {
  const suffix = /[._-]?\d{1,8}$/.exec(alias);
  if (!suffix?.index) return `<b>${esc(alias)}</b>`;
  return `<b class="owner-tag"><span>${esc(alias.slice(0, suffix.index))}</span><span class="owner-digits">${esc(suffix[0])}</span></b>`;
}

function visibleOwner(alias) {
  return typeof alias === "string" && alias.length > 0 && alias.length <= 32 &&
    !/^data:/i.test(alias) && !/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(alias);
}

function ownerRow(alias, narrow, fallback) {
  if (!visibleOwner(alias) || alias.toLowerCase() === "you") return fallback;
  const label = alias.length > (narrow ? 9 : 16) ? "Likely" : "Likely owner";
  return `<div class="relic-owner">${label} ${ownerName(alias)}</div>`;
}

const ownerMessages = new Map([
  ["missed", "Opening missed"], ["player", "Player unknown"], ["incomplete", "Cards incomplete"],
  ["stacked", "Picks overlap"], ["badges", "Badge unclear"], ["moved", "Picks changed"],
  ["empty", "Names missing"], ["timeout", "Read timed out"],
  ["reader", "Reader unavailable"]
]);

export function renderRewards(result, boxes, style = "detailed", unit = 1) {
  if (!result.items?.length) {
    const box = boxes[0];
    return box ? `<div class="slot" style="${at(box)}"><div class="name">Reward scan</div><div class="err">${esc(result.error || "No reward names recognized.")}</div></div>` : "";
  }
  const slots = [];
  const highlight = rewardHighlights(result);
  // Keep the reward rows level through the opening read and partial results.
  // An owner always needs an explicit card slot, even if a reward is missing.
  const hints = Array.isArray(result.ownerHints) && result.ownerHints.length === boxes.length ? result.ownerHints : null;
  const hasNames = hints?.some(visibleOwner);
  const ownerStatus = result.checkingOwners ? "Checking owner..." : ownerMessages.get(result.ownerStatus)
    ?? (hasNames ? "Name unclear" : "Owner unclear");
  const unknownOwner = result.ownerSpace || hasNames ? `<div class="relic-owner">${ownerStatus}</div>` : "";
  for (let k = 0; k < boxes.length; k++) {
    const item = result.items.find((candidate, i) => (candidate.slot ?? i) === k);
    if (!item) continue;
    const narrow = boxes[k][2] < 200 * unit;
    const owner = item.slot === 0 && (result.ownerSpace === true || hints?.[0] === "You")
      ? '<div class="relic-owner"><b>Your relic</b></div>'
      : ownerRow(k > 0 && item.slot === k ? hints?.[k] : null, narrow, unknownOwner);
    const frameOwned = item.frameOwned === true && item.have != null;
    const separateCount = frameOwned && style === "compact" && !narrow;
    const blueprints = frameOwned ? `<span class="bp-count" aria-label="Blueprints owned: ${esc(item.have)}">BP ${esc(item.have)}</span>` : "";
    const perSet = Number.isSafeInteger(item.perSet) && item.perSet > 0 ? `${item.perSet} per set` : "";
    const balance = frameOwned
      ? `<span class="frame-owned">Frame owned</span>${separateCount ? "" : " | " + blueprints}`
      : rewardCounts(item, style === "compact" && !narrow);
    const { signals, classes, label: best } = highlight(item);
    const pin = item.goal === true ? '<svg class="goal-pin" viewBox="0 0 16 16" role="img" aria-label="Farming goal"><path fill="currentColor" d="M3 1h10v14l-5-3.5L3 15z"/></svg>' : "";
    // Keep ownership and values legible when badges compete for a single row.
    const vaultIcon = item.vaulted === true && (style === "compact" && !narrow || style === "collection" && narrow || !!perSet && style !== "collection");
    const lock = vaultIcon ? '<svg class="vaulted vault-icon" viewBox="0 0 16 16" role="img" aria-label="Vaulted"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" stroke="currentColor" stroke-width="2" fill="none"/><rect x="2" y="7" width="12" height="8" rx="2" fill="currentColor"/></svg>' : "";
    const short = separateCount ? item.name?.replace(/ Blueprint$/, "")
      : narrow || item.name?.length > 28 ? item.name?.replace(/ Blueprint$/, " BP") : item.name;
    const tight = perSet && (narrow || style === "compact") && short?.length > 18;
    const title = tight ? short.replace(/ Blueprint$/, " BP").replace(" Prime ", " P. ") : short;
    const name = pin + lock + (tight ? `<span aria-label="${esc(item.name)}">${esc(title)}</span>` : esc(title));
    const label = best ? `<span class="tag">${best}</span>` : "";
    const platinumAlt = signals.price ? "Highest known platinum quote" : "Platinum";
    const ducats = item.ducats > 0 ? `<span class="ducats"><img src="/icons/ducats.png" alt="${signals.ducats ? "Highest known ducat value" : "Ducats"}"><span>${esc(item.ducats)}</span></span>` : "";
    if (style === "collection") {
      const recipe = perSet ? `<div><dt>Per set</dt><dd>${item.perSet}</dd></div>` : "";
      const set = frameOwned ? '<div class="frame-owned"><dt>Frame</dt><dd>Owned</dd></div>'
        : item.needed === 0 ? ""
        : lastPart(item) ? '<div class="needed"><dt>Set</dt><dd>Last part</dd></div>'
        : `<div${item.needed > 0 ? ' class="needed"' : ""}><dt>Set need</dt><dd>${esc(item.needed ?? "Unknown")}</dd></div>`;
      const counts = item.have == null && item.needed == null
        ? `<div class="collection-wait">Awaiting sync${perSet ? " | " + perSet : ""}</div>`
        : `<dl class="collection-counts${recipe && set ? " with-recipe" : ""}"><div><dt>${frameOwned ? narrow && perSet ? "BP held" : "Blueprints" : "Owned"}</dt><dd>${esc(item.have ?? "Unknown")}</dd></div>${recipe}${set}</dl>`;
      slots.push(`<div class="slot collection${narrow ? " narrow" : ""}${classes}" style="${at(boxes[k])}">
        ${owner}<div class="name">${name}</div>${counts}
        <div class="collection-quote"><img class="p" src="/icons/platinum.png" alt="${platinumAlt}"><b>${esc(item.price ?? "?")}</b>${label}
        ${item.vaulted === true && !vaultIcon ? '<span class="vaulted">Vaulted</span>' : ""}${ducats}</div></div>`);
      continue;
    }
    if (style === "compact") {
      const info = `<span class="info">${balance}${narrow && perSet ? " | " + perSet : ""}${item.vaulted === true && !vaultIcon ? ' | <span class="vaulted">vaulted</span>' : ""}</span>`;
      slots.push(`<div class="slot compact${narrow ? " narrow" : ""}${classes}" style="${at(boxes[k])}">
        ${owner}<div class="top"><span class="name">${name}</span>${separateCount ? blueprints : ""}${!narrow && perSet ? `<span class="set-count">${perSet}</span>` : ""}</div>
        <div class="compact-meta"><span class="compact-price"><img src="/icons/platinum.png" alt="${platinumAlt}"><b class="plat${item.price == null ? " none" : ""}">${item.price == null ? "?" : esc(item.price)}</b></span>${label}${ducats}${narrow ? "" : info}</div>${narrow ? info : ""}</div>`);
      continue;
    }
    const info = [balance];
    if (perSet) info.push(perSet);
    if (item.vaulted === true && !vaultIcon) info.push(`<span class="vaulted">vaulted</span>`);
    slots.push(`<div class="slot${narrow ? " narrow" : ""}${classes}" style="${at(boxes[k])}">
      ${owner}<div class="top"><span class="name">${name}</span></div>
      <div class="money"><img class="p" src="/icons/platinum.png" alt="${platinumAlt}"><span class="plat${item.price == null ? " none" : ""}">${item.price == null ? "?" : esc(item.price)}</span>${label}${ducats}</div>
      <div class="info">${info.join(" | ")}</div></div>`);
  }
  return slots.join("");
}

const previewResult = {
  cards: 4, best: "Ash Prime Systems Blueprint",
  items: [
    { slot: 0, name: "Ash Prime Systems Blueprint", price: 25, ducats: 65, have: 0, needed: 1, perSet: 1, goal: true, lastPart: true },
    { slot: 1, name: "Citrine Prime Blueprint", price: 4, ducats: 100, have: 2, needed: 0, perSet: 1, frameOwned: true },
    { slot: 2, name: "Forma Blueprint", price: 0, ducats: 0, have: 3, needed: 0 },
    { slot: 3, name: "Dual Zoren Prime Handle", price: 6, ducats: 45, have: 1, needed: 1, perSet: 2, vaulted: true }
  ]
};
export function renderRewardPreview(style = "detailed", owners = false, position = "below", highlight = "price") {
  const compact = style === "compact";
  const above = position === "above";
  const panelHeight = (compact ? above ? 66 : 48 : 86) + (owners ? 18 : 0);
  const sample = { ...previewResult, highlight, ownerHints: owners ? ["You", "Ember-27", "Lotus", "Frost_007"] : null };
  // Match OverlayLayout.Boxes at unit scale, including the countdown gap.
  const boxes = previewResult.items.map((_, i) => {
    const inner = above && (i === 1 || i === 2);
    const offset = above && compact && !inner ? 18 : 0;
    return [i * 242 + (above && i === 2 ? 66 : 0), offset, inner ? 168 : 234, panelHeight - offset];
  });
  return `<div class="reward-preview is-${compact ? "compact" : style === "collection" ? "collection" : "detailed"}" data-position="${above ? "above" : "below"}" aria-label="Synthetic relic reward overlay preview">
    <div class="reward-preview__track scan-hud">${renderRewards(sample, boxes, style)}</div></div>`;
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
