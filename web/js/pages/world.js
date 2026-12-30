// World: the timers and rotations worth knowing before logging in, with the game's own art.

import { art, countdown, duc, epoch, esc, fmt, plat } from "../lib.js";
import { ICON, PORTRAIT, arbTier, archonPortrait, cycleTile, emblem, factionColor, factionIcon, factionTag, foeName, gimg, syndicateIcon } from "../game.js";

import { accountReport, sectionNav } from "../account-report.js";

const portrait = (path) => gimg(path, 64, "portrait");

/** The head of a card: a picture, a name, a line under it, and a countdown on the right. */
const lead = (pic, title, sub, right = "") => `<div class="lead">${pic}
    <div class="grow"><div class="big">${title}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>
    ${right ? `<div class="when">${right}</div>` : ""}</div>`;

const missions = (list) => list.map((m, i) => `<div class="list-row"><span class="step">${i + 1}</span>
    <div class="main"><div class="t">${esc(m.type)}</div><div class="s">${esc(m.node || "")}${m.modifier ? ` · ${esc(m.modifier)}` : ""}</div></div></div>`).join("");

function baroCard(baro) {
  if (!(epoch(baro.activation) > Date.now() / 1000) && !(baro.active && epoch(baro.expiry) > Date.now() / 1000))
    return `<div class="card"><h2>Baro Ki'Teer</h2><p class="muted">Waiting for the next visit schedule.</p></div>`;
  const stock = baro.active && baro.inventory?.length
    ? `<div class="list scroll">${baro.inventory.map((i) => `<div class="list-row">${art(i.image, "sm")}
        <span class="grow ellipsis">${esc(i.item)}</span>${duc(i.ducats)}<span class="muted num">${fmt(i.credits)} cr</span></div>`).join("")}</div>`
    : "";
  return `<div class="card"><div class="card-head"><h2>Baro Ki'Teer</h2></div>
    ${lead(portrait(PORTRAIT.baro), baro.active ? "Here now" : "Away", esc(baro.location || ""),
      baro.active ? `leaves in<b>${countdown(baro.expiry, "now")}</b>` : `arrives in<b>${countdown(baro.activation, "now")}</b>`)}
    ${stock || `<p class="muted" style="margin:0">${baro.active ? "No stock listed." : "The Void Trader comes every two weeks and takes ducats and credits."}</p>`}</div>`;
}

function sortieCard(s) {
  if (!s?.boss) return `<div class="card"><div class="card-head"><h2>Sortie</h2></div><div class="muted">Not listed.</div></div>`;
  return `<div class="card"><div class="card-head"><h2>Sortie</h2></div>
    ${lead(emblem(factionIcon(s.faction)), esc(s.boss), esc(s.faction || ""), `ends in<b>${countdown(s.expiry)}</b>`)}
    <div class="list">${missions(s.missions || [])}</div></div>`;
}

function archonCard(a) {
  if (!a?.boss) return `<div class="card"><div class="card-head"><h2>Archon hunt</h2></div><div class="muted">Not listed.</div></div>`;
  const pic = archonPortrait(a.boss);
  return `<div class="card"><div class="card-head"><h2>Archon hunt</h2></div>
    ${lead(pic ? portrait(pic) : emblem(ICON.archon), esc(a.boss), "Narmer", `ends in<b>${countdown(a.expiry)}</b>`)}
    <div class="list">${missions(a.missions || [])}</div></div>`;
}

function bountiesCard(w) {
  const rows = (w.bounties || []).map((b) => `<div class="list-row">${emblem(syndicateIcon(b.syndicate), "sm")}
      <div class="main"><div class="t">${esc(b.syndicate)}</div><div class="s">${b.jobs} bounties</div></div>
      <span class="muted">new in ${countdown(b.expiry)}</span></div>`);
  return `<div class="card"><div class="card-head"><h2>Bounties</h2><span class="grow"></span><a href="#standing">Standing</a></div>
    <div class="list">${rows.join("") || `<div class="muted">None listed.</div>`}</div></div>`;
}

/** Duviri: the Warframes and weapons it offers the account shown (its own log says which, and
 *  whether they are owned), and the Circuit's rewards this week. */
function duviriCard(w) {
  const d = w.duviri;
  const tile = (x) => `<div class="pick ${x.owned ? "" : "unowned"}">${art(x.image)}<span>${esc(x.name)}</span>
      ${!x.owned ? `<em class="warn-text">not owned</em>` : x.mastered ? `<em class="good">mastered</em>` : ""}
      ${x.onBoard && d.freshness === "current" ? `<a class="pill lotus" href="#farming?item=${encodeURIComponent("task:" + x.uid)}">Farming goal</a>` : ""}</div>`;
  const rolled = d?.rolled ? new Date(d.rolled * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const mine = d?.groups?.length
    ? `${d.groups.map((g) => `<div class="sublabel">${esc(g.slot)}</div><div class="picks compact">${g.picks.map(tile).join("")}</div>`).join("")}
      <p class="${d.stale ? "callout" : "faint arch-note"}" style="margin-top:0">${d.stale
        ? "Previous spiral. Open the star chart in game to refresh these offers."
        : d.freshness !== "current" ? "Last recorded offers. The current spiral could not be verified."
        : `What the game listed${rolled ? ` at ${esc(rolled)}` : ""}. New picks come with every spiral and after each extraction.`}</p>`
    : `<p class="muted">Open the star chart or Duviri in game once: the game then writes the Warframes and weapons it offers you
        into its log, and they show here. Seeing them in the star chart takes Opportunity rank 4.</p>`;
  const circuit = (w.circuit || []).map((c) => `<div class="sublabel">${c.steel ? "Steel Path · Incarnon adapters" : "Normal · Warframe parts"}</div>
    <div class="picks compact">${c.choices.map((x) => `<div class="pick">${art(x.image)}<span>${esc(x.name)}</span></div>`).join("")}</div>`).join("");
  const reset = w.resets?.weekly;
  const resetTime = reset && new Date(reset).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `<div class="card"><div class="card-head"><h2>Duviri</h2></div>
    <div class="duviri-head">Your picks in Teshin's Cave</div>
    ${mine}
    <div class="duviri-circuit"><div class="duviri-head">Weekly Circuit rewards</div>
      ${resetTime ? `<p class="muted">Resets <time datetime="${esc(reset)}">${esc(resetTime)}</time> · ${countdown(reset)}</p>` : ""}
      ${circuit || '<span class="muted">Rotation unavailable.</span>'}</div></div>`;
}

/** When an hour of the schedule starts, in local time: "14:00", or "Tue 14:00" on another day. */
function at(t) {
  const d = new Date(t * 1000);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

const where = (x) => `${esc(x.node)}${x.planet ? `, ${esc(x.planet)}` : ""}`;

function arbitrationCard(a) {
  const head = `<div class="card-head"><h2>Arbitration</h2></div>`;
  if (!a?.current) return `<div class="card">${head}<div class="muted">The schedule is not loaded yet.</div></div>`;
  const c = a.current;
  const row = (x) => `<div class="list-row arb"><span class="arb-at num">${esc(at(x.start))}</span>
      ${gimg(factionIcon(x.faction), 20, "", foeName(x.faction))}
      <div class="main"><div class="t">${esc(x.mission)}</div><div class="s">${where(x)}${x.bonus ? ` · +${x.bonus}% resources` : ""}</div></div>
      ${arbTier(x.tier)}</div>`;
  const next = (a.next || []).map((x) => `<div class="list-row">${arbTier(x.tier)}
      <div class="main"><div class="t">${esc(x.mission)} · ${where(x)}</div><div class="s">${esc(at(x.start))}</div></div>
      <span class="muted">in ${countdown(x.start)}</span></div>`).join("");
  const soon = (a.upcoming || []).slice(0, 5);
  return `<div class="card">${head}
    ${lead(emblem(factionIcon(c.faction)), `${esc(c.mission)} ${arbTier(c.tier)}`,
      `${where(c)} · ${esc(foeName(c.faction))}${c.bonus ? ` · +${c.bonus}% resources` : ""}`, `ends in<b>${countdown(c.end)}</b>`)}
    ${soon.length ? `<div class="sublabel">Coming up</div><div class="list">${soon.map(row).join("")}</div>` : ""}
    ${next ? `<div class="sublabel" style="margin-top:12px">Next by tier</div><div class="list">${next}</div>` : ""}
    ${a.upcoming?.length > soon.length ? `<details class="more"><summary>The next ${a.upcoming.length} hours</summary>
      <div class="list">${a.upcoming.map(row).join("")}</div></details>` : ""}
  </div>`;
}

/** A week of Deep or Temporal Archimedea: what every player gets (missions, deviations, risk
 *  variables, personal modifiers). The loadout picks are drawn per player inside the game. */
function archimedeaCard(a) {
  const foes = [...new Set(a.missions.map((m) => m.faction).filter(Boolean))];
  const risk = (r) => `<span class="pill ${r.elite ? "bad" : ""}" title="${esc(r.description || "")}">${r.elite ? "Elite · " : ""}${esc(r.name)}</span>`;
  const mission = (m, i) => `<div class="arch-mission">
      <div class="row"><span class="step">${i + 1}</span><b class="grow">${esc(m.type)}</b>${foes.length > 1 ? factionTag(m.faction, 16) : ""}</div>
      ${m.deviation?.name ? `<div class="arch-dev"><b>${esc(m.deviation.name)}</b>${m.deviation.description ? `<span>${esc(m.deviation.description)}</span>` : ""}</div>` : ""}
      ${m.risks?.length ? `<div class="chips">${m.risks.map(risk).join("")}</div>` : ""}</div>`;
  const mods = (a.modifiers || []).map((p) => `<div class="list-row"><div class="main"><div class="t">${esc(p.name)}</div>
      ${p.description ? `<div class="s wrap">${esc(p.description)}</div>` : ""}</div></div>`).join("");
  return `<div class="card"><div class="card-head"><h2>${esc(a.name)}</h2></div>
    ${lead(emblem(factionIcon(foes[0])), esc(foes.map(foeName).join(" and ") || a.name), "Three missions in a row; Elite adds a second risk to each",
      `ends in<b>${countdown(a.expiry)}</b>`)}
    ${a.missions.map(mission).join("") || `<div class="muted">No missions listed.</div>`}
    ${mods ? `<div class="sublabel" style="margin-top:14px">Personal modifiers</div><div class="list">${mods}</div>` : ""}
    <p class="faint arch-note">Loadout picks differ for each player: the game draws them from your own gear and shows them only in game.</p></div>`;
}

function alertReward(r) {
  const name = String(r.name || "Reward")
    .replace(/^H M Syndicate Medallion ([A-Z])$/, "Syndicate Medallion ($1)")
    .replace(/^(\d+) credits$/i, (_, amount) => fmt(amount) + " credits");
  return (r.count > 1 ? fmt(r.count) + "&times; " : "") + esc(name);
}

function alertsCard(alerts) {
  const row = (a) => {
    const rewards = a.rewards?.length ? a.rewards : [{ name: a.reward || a.what || "", count: 1 }];
    const location = String(a.node || "").replace(/^TauNode(\d+)$/, "Tau node $1");
    const faction = String(a.faction || "").replace(/^FC_([A-Z_]+)$/, (_, code) =>
      code.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase()));
    const pic = rewards.find((r) => r.image)?.image;
    return `<div class="list-row world-alert">${pic ? art(pic) : emblem(ICON.alert)}
      <div class="main"><div class="t">${rewards.map(alertReward).join(" &middot; ")}</div>
        <div class="s">${[a.type, location].filter(Boolean).map(esc).join(" &middot; ")}</div>
        <div class="alert-detail">${factionTag(faction)}<span>${countdown(a.expiry, "ending")}</span></div></div></div>`;
  };
  return `<div class="card"><div class="card-head"><h2>Alerts <span class="count">${alerts.length}</span></h2></div>
    <div class="list">${alerts.map(row).join("") || `<div class="muted">No alerts.</div>`}</div></div>`;
}

function invasionsCard(invasions, expanded) {
  const side = (who, reward, image, right) => `<div class="inv-side ${right ? "right" : ""}">
      ${gimg(factionIcon(who), 22)}<div><b>${esc(who)}</b><span>${reward ? esc(reward) : "no reward"}</span></div>${image ? art(image, "sm") : ""}</div>`;
  const row = (i) => `<div class="inv">
      <div class="row"><span class="t grow">${esc(i.node)}</span><span class="muted">${esc(i.what || "")}</span></div>
      <div class="inv-bar" style="--a:${factionColor(i.attacker)};--d:${factionColor(i.defender)}" title="${Math.round(i.completion)}% to the attackers">
        <i style="width:${Math.max(0, Math.min(100, i.completion)).toFixed(1)}%"></i></div>
      <div class="inv-sides">${side(i.attacker, i.attackerReward, i.attackerImage, false)}${side(i.defender, i.defenderReward, i.defenderImage, true)}</div></div>`;
  return `<div class="card"><div class="card-head"><h2>Invasions <span class="count">${invasions.length}</span></h2></div>
    ${invasions.slice(0, 3).map(row).join("") || `<div class="muted">No invasions.</div>`}
    ${invasions.length > 3 ? `<details class="more" data-invasions${expanded ? " open" : ""}>
      <summary>${invasions.length - 3} more invasion${invasions.length === 4 ? "" : "s"}</summary>
      ${invasions.slice(3).map(row).join("")}</details>` : ""}</div>`;
}

function nightwaveCard(nw) {
  const challenges = [...(nw.challenges || [])].sort((a, b) => (b.daily - a.daily) || (a.elite - b.elite));
  const kind = (c) => (c.daily ? ["daily", "Daily"] : c.elite ? ["elite", "Elite weekly"] : ["weekly", "Weekly"]);
  // Where the account shown stands in this season: its rank and the way to the next one.
  const mine = nw.mine?.known ? nw.mine : null;
  const me = mine ? `<div class="nw-me"><div class="row"><span class="grow"><b>${esc(mine.rankName)}</b>
        <span class="muted"> · rank ${fmt(mine.title)}</span></span><span class="num muted">${fmt(mine.progress)} / ${fmt(mine.size)}</span></div>
      <div class="bar thin"><i style="width:${mine.size ? Math.max(0, Math.min(100, (100 * mine.progress) / mine.size)).toFixed(1) : 0}%"></i></div></div>` : "";
  return `<div class="card"><div class="card-head"><h2>Nightwave</h2></div>
    ${lead(portrait(PORTRAIT.nora), nw.season != null ? `Season ${esc(nw.season)}` : "Nora Night", `${challenges.length} acts`, nw.expiry ? `ends in<b>${countdown(nw.expiry)}</b>` : "")}
    ${me}
    <div class="list">${challenges.map((c) => `<div class="list-row">${emblem(ICON[kind(c)[0]], `sm ${kind(c)[0]}`, kind(c)[1])}
      <div class="main"><div class="t">${esc(c.title)}</div><div class="s">${esc(c.desc)}</div></div>
      <div class="side"><span class="num">${fmt(c.reputation)}</span><span class="faint">${countdown(c.expiry, "ending")}</span></div>
    </div>`).join("") || `<div class="muted">No acts listed.</div>`}</div></div>`;
}

function steelPathCard(sp) {
  return `<div class="card"><div class="card-head"><h2>Steel Path</h2></div>
    ${lead(portrait(PORTRAIT.teshin), "Teshin's offer", "Steel Path honors", `changes in<b>${countdown(sp?.expiry)}</b>`)}
    <div class="row">${art(sp?.image)}<span class="grow" style="font:700 19px/1.2 var(--display)">${esc(sp?.reward || "")}</span>
      <span class="ftag">${gimg(ICON.steel, 18)}${fmt(sp?.cost)}</span></div></div>`;
}

function darvoCard(d) {
  if (epoch(d.expiry) <= Date.now() / 1000) return '<div class="card"><h2>Darvo\'s deal</h2><p class="muted">Waiting for the next deal.</p></div>';
  const known = d.stock != null && d.sold != null && d.stock >= d.sold && d.sold >= 0;
  const left = known ? d.stock - d.sold : null;
  return `<div class="card"><div class="card-head"><h2>Darvo's deal</h2></div>
    ${lead(d.image ? art(d.image, "lg") : emblem(ICON.darvo), esc(d.item), !known ? "Stock unknown" : left > 0 ? `${fmt(left)} of ${fmt(d.stock)} left` : `<span class="pill warn">Sold out</span>`, d.expiry ? `ends in<b>${countdown(d.expiry)}</b>` : "")}
    <div class="row">${gimg(ICON.darvo, 20)}<span class="muted grow">Darvo, daily</span>${plat(d.price)}
      ${d.originalPrice != null ? `<s class="faint">${fmt(d.originalPrice)}</s>` : ""}${d.discount != null ? `<span class="pill">-${esc(d.discount)}%</span>` : ""}</div></div>`;
}

const sections = [["now", "Active now"], ["weekly", "Weekly and Duviri"], ["vendors", "Vendors"]];

function activeEvents(events) {
  return (events || []).filter(e => !e.expiry || epoch(e.expiry) > Date.now() / 1000)
    .sort((a, b) => (epoch(a.expiry) || Infinity) - (epoch(b.expiry) || Infinity));
}
function eventsCard(events) {
  const active = activeEvents(events);
  return `<section class="card"><div class="card-head"><h2>World events</h2></div>${active.length
    ? active.map(e => `<div class="list-row"><div class="main"><div class="t">${esc(e.name || "Event")}</div><div class="s">${esc(e.node || "")}${e.score != null && e.goal > 0 ? ` ${fmt(e.score)} / ${fmt(e.goal)}` : ""}</div></div>
      ${e.expiry ? countdown(e.expiry, "Ended") : ""}</div>`).join("") : '<p class="muted">No active events listed.</p>'}</section>`;
}
function paint(view, w, params) {
  const tab = sections.some(([v]) => v === params.get("view")) ? params.get("view") : "now";
  const grid = (...cards) => `<div class="world-section-grid">${cards.join("")}</div>`;
  const offline = !w.cycles;
  const message = w.error ? `<p class="callout" role="status">${offline ? "" : "Showing the last available schedule. "}${esc(w.error)}</p>` : "";
  let content;
  if (tab === "weekly") {
    content = grid(duviriCard(w), ...(offline ? [] : [archonCard(w.archon), ...(w.archimedea || []).map(archimedeaCard), nightwaveCard(w.nightwave || {})]));
  } else if (offline) {
    content = "";
  } else if (tab === "vendors") {
    const resurgence = w.varzia?.expiry ? `<div class="card"><h2>Prime Resurgence</h2><p>${esc(w.varzia.location || "Varzia")}</p>Rotates in ${countdown(w.varzia.expiry)}</div>` : "";
    content = grid(baroCard(w.baro || {}), resurgence, w.steelPath?.reward ? steelPathCard(w.steelPath) : "", w.darvo ? darvoCard(w.darvo) : "");
  } else {
    content = `<div class="cycles scenic">${w.cycles.map(c => cycleTile(c)).join("")}</div>` +
      `<div class="world-active">
        <div class="world-activities">
          <div>${eventsCard(w.events)}${bountiesCard(w)}</div>
          <div>${alertsCard(w.alerts || [])}${invasionsCard(w.invasions || [], view.querySelector?.("[data-invasions]")?.open)}</div>
        </div>
        <div class="world-missions">${sortieCard(w.sortie)}${arbitrationCard(w.arbitration)}</div>
      </div>`;
  }
  view.innerHTML = `<div class="page report-page world-page"><div class="page-head"><h1>World</h1></div>
    ${sectionNav("world", "view", sections, tab, "World activities")}
    <div class="report-resets">${w.resets?.daily ? `<a href="#standing">Daily reset in ${countdown(w.resets.daily)}</a>` : ""}
    ${w.resets?.weekly ? `<span>Weekly reset in ${countdown(w.resets.weekly)}</span>` : ""}</div>${message}${content}</div>`;
}
export default accountReport("world", "World", paint, s => JSON.stringify([s.account?.key, s.tasks?.sig, s.sources?.inventory?.baseline, s.sources?.profile?.fetched, s.ready]),
  w => JSON.stringify([w, activeEvents(w.events).length, ...[w.baro?.activation, w.baro?.expiry, w.darvo?.expiry].map(t => epoch(t) > Date.now() / 1000)]));
