// Overview: who you are, what to do next, and what is going on in the world.

import { $, act, ago, api, art, countdown, duc, era, esc, fmt, icon, plat } from "../lib.js";
import * as drawer from "../drawer.js";
import { ICON, PORTRAIT, arbTier, cycleTile, factionIcon, foeName, gimg, mrBadge } from "../game.js";
import { sigil } from "./standing.js";
import { activeMissions, missionKind } from "../relic-locations.js";
import { jobState, orderedJobs } from "../foundry-queue.js";

const ICONS = ["platinum", "ducats", "endo", "credits"];

function hero(S) {
  const m = S.mastery || {};
  // The rank held: from an imported inventory, else the log's badge (a band such as 16-18 for
  // higher ranks). XP proves nothing about it: every rank needs its test, and bundles hand out
  // mastery-locked gear early.
  const mr = S.masteryRank;
  const top = S.masteryRankMax ?? mr;
  const shown = mr == null ? "?" : top !== mr ? `${mr}-${top}` : `${mr}`;
  const share = m.possible ? Math.min(1, (m.points || 0) / m.possible) : 0;
  const cur = S.currencies || {};
  const purse = [["platinum", "Platinum", cur.platinum], ["ducats", "Ducats", cur.ducats],
    ["endo", "Endo", cur.endo], ["credits", "Credits", cur.credits]]
    .filter(([, , v]) => v != null)
    .map(([k, label, v]) => `<div class="cur"><img class="ci" alt="" src="icons/${ICONS.includes(k) ? k : "platinum"}.png"><div><b>${fmt(v)}</b><span>${label}</span></div></div>`).join("");
  const rankName = (r) => (r > 30 ? `Legendary ${r - 30}` : `MR ${r}`);
  const ringTitle = mr == null ? "Mastery rank: not known yet (it comes from the game log)" : "Mastery rank";
  // m.total is the mastery XP of the game's profile screen: gear, star chart, Steel Path and
  // intrinsics. m.rank is the rank that much XP reaches once the tests are passed.
  const src = m.sources || {};
  const breakdown = [["Gear", src.gear], ["Star chart", src.starChart], ["Steel Path", src.steelPath],
    ["Railjack intrinsics", src.railjack], ["Drifter intrinsics", src.drifter]]
    .filter(([, v]) => v).map(([label, v]) => `${label} ${fmt(v)}`).join(" · ");
  const toNext = `<b>${fmt((m.nextAt || 0) - (m.total || 0))}</b> more for ${rankName((m.rank || 0) + 1)}`;
  let hint = "";
  if (m.lacks === "profile") {
    hint = `This is gear only. The star chart and intrinsics are added once your profile has been read (link the account in Settings).`;
  } else if (m.lacks === "starChart") {
    hint = `The star chart is not counted yet: its data could not be downloaded.`;
  } else if (mr == null || m.rank > top) {
    hint = `Your mastery XP is enough for <b>${rankName(m.rank)}</b>${mr != null ? `; you hold MR ${shown}` : ""}. ${toNext}.`;
  } else if (m.rank === top) {
    hint = `${toNext}.`;
  }
  // The window shows one account while the game plays another: say so, with a way back.
  const other = S.account.logName && !S.account.playing
    ? `<div class="hint warn">${icon("home")}<span><b>${esc(S.account.logName)}</b> is logged in to the game; this is ${esc(S.account.name)}.</span>
        <button class="ghost" data-show-game>Show ${esc(S.account.logName)}</button></div>` : "";
  return `${other}<div class="card hero">
    <div class="mr-badge" title="${ringTitle}">
      ${gimg(mr == null ? ICON.mastery : mrBadge(top), 116)}
      <b>${mr == null ? "?" : `MR ${shown}`}</b><span>Mastery rank</span>
    </div>
    <div class="grow">
      <h1>${esc(S.account.name || S.account.logName || "Tenno")}</h1>
      <div class="facts">
        <span><b>${fmt(S.mastered)}</b>of ${fmt(S.total)} mastered</span>
        <span><b>${fmt(S.total - S.mastered)}</b>to go</span>
        <span title="${esc(breakdown)}"><b>${fmt(m.total)}${m.lacks ? "+" : ""}</b>mastery XP</span>
      </div>
      <div class="row" style="margin-top:10px;max-width:560px">
        <div class="bar grow"><i style="width:${(share * 100).toFixed(1)}%"></i></div>
        <span class="muted num" style="font-size:12.5px">${(share * 100).toFixed(1)}% of all item mastery · ${fmt((m.possible || 0) - (m.points || 0))} points left in gear</span>
      </div>
      ${hint ? `<div class="hint">${icon("mastery")}<span>${hint}</span></div>` : ""}
      ${breakdown && !m.lacks ? `<div class="muted num" style="font-size:12.5px;margin-top:6px">${esc(breakdown)}</div>` : ""}
    </div>
    ${purse ? `<div class="purse">${purse}</div>` : ""}
  </div>`;
}

function crackNow(data) {
  const groups = new Map();
  for (const f of activeMissions(data)) {
    if (!f.relics?.owned || !f.relics.best) continue;
    const key = `${f.tier}|${missionKind(f)}`;
    if (!groups.has(key)) groups.set(key, { tier: f.tier, mode: missionKind(f), best: f.relics.best, owned: f.relics.owned, missions: [] });
    groups.get(key).missions.push(f);
  }
  const rows = [...groups.values()]
    .sort((a, b) => (b.best.needs || 0) - (a.best.needs || 0) || (b.best.ev || 0) - (a.best.ev || 0))
    .slice(0, 6);
  if (!rows.length) {
    return `<p class="muted">${!data?.available ? "Fissure schedule unavailable." : !data.inventoryKnown ? "An inventory sync is needed to match your relics." : "No active mission matches your owned relics."}</p>`;
  }
  return `<div class="list">${rows.map((g) => `<div class="list-row click" data-relic="${esc(g.best.name)}">
      ${art(g.best.image, "sm")}${era(g.tier)}<div class="main"><div class="t">${esc(g.best.name)} Relic${g.mode !== "Normal" ? ` <span class="pill">${g.mode}</span>` : ""}
          <span class="muted" style="font-weight:400;font-size:13px"> · ${g.best.needs ? `${g.best.needs} needed drops · ` : ""}${plat(g.best.ev)} radiant</span></div>
        <div class="s">${g.missions.map((f) => `${esc(f.mission)} <span class="faint">(${esc(f.node.replace(/ \(.*\)$/, ""))}, ${countdown(f.expiry, "ending")})</span>`).join(" · ")}</div></div>
      <span class="faint num" style="font-size:12.5px">${fmt(g.owned)} ${g.tier === "Omnia" ? "relics" : esc(g.tier)}</span>
    </div>`).join("")}</div>`;
}

function rewards(h) {
  const entries = h?.entries || [];
  const s = h?.session || {};
  const head = `<div class="tiles" style="margin-bottom:10px">
      <div class="tile"><b>${fmt(s.screens || 0)}</b><span>reward screens this session</span></div>
      <div class="tile"><b>${plat(s.bestValue || 0)}</b><span>best picks, at market price</span></div></div>`;
  if (!entries.length) return head + `<div class="empty"><b>No reward screens yet</b>Crack a relic; the reward strip and this list fill in by themselves.</div>`;
  const row = e => `<div class="list-row">
      <span class="faint num" style="width:72px;flex:none;font-size:12.5px">${ago(e.t)}</span>
      <div class="chips grow" style="margin:0">${e.drops.map((d) => `<div class="reward-choice"><button type="button" class="chip ${d.name === e.best ? "open" : ""}" data-part="${esc(d.uid)}">
        ${esc(d.name)} ${d.price != null ? plat(d.price) : ""}${d.needed ? ' <span class="lotus">●</span>' : ""}</button>
        ${e.account && e.id ? `<button type="button" class="ghost" data-pick="${esc(d.uid)}" data-screen="${esc(e.id)}" data-account="${esc(e.account)}" data-previous="${esc(e.picked)}"
          aria-label="${esc((d.uid === e.picked ? "Clear pick of " : "Mark as picked: ") + d.name)}" aria-pressed="${d.uid === e.picked}">${d.uid === e.picked ? "Picked" : "Pick"}</button>` : ""}</div>`).join("")}</div></div>`;
  return head + `<div class="list">${entries.slice(0, 5).map(row).join("")}</div>`
    + (entries.length > 5 ? `<details><summary>Earlier reward screens (${entries.length - 5})</summary><div class="list">${entries.slice(5).map(row).join("")}</div></details>` : "");
}

function worldCard(w) {
  if (!w || w.error && !w.cycles) return `<div class="empty"><b>World state unavailable</b>${esc(w?.error || "")}</div>`;
  const baro = w.baro || {};
  const arb = w.arbitration?.current;
  return `<div class="cycles scenic small">${(w.cycles || []).map((c) => cycleTile(c, false)).join("")}</div>
    <div class="list" style="margin-top:8px">
      <div class="list-row">${gimg(PORTRAIT.baro, 30, "portrait mini")}<span class="grow">Baro Ki'Teer${baro.location ? ` <span class="muted">· ${esc(baro.location)}</span>` : ""}</span>
        <span class="${baro.active ? "lotus" : "muted"}">${baro.active ? `here for ${countdown(baro.expiry, "leaving")}` : `arrives in ${countdown(baro.activation, "now")}`}</span></div>
      ${arb ? `<a class="list-row click plain" href="#world">${gimg(factionIcon(arb.faction), 22, "", foeName(arb.faction))}
        <span class="grow">Arbitration <span class="muted">· ${esc(arb.mission)}, ${esc(arb.node)}</span></span>
        ${arbTier(arb.tier)}<span class="muted">${countdown(arb.end)}</span></a>` : ""}
      <div class="list-row"><span class="grow">Daily reset</span><span class="muted">${countdown(w.resets?.daily)}</span></div>
      <div class="list-row"><span class="grow">Weekly reset</span><span class="muted">${countdown(w.resets?.weekly)}</span></div>
    </div>`;
}

function foundry(S) {
  const f = S.foundry || [];
  if (!f.length) return `<p class="muted">${S.foundryKnown ? "No queued builds." : "Foundry queue unavailable in the current inventory."}</p>`;
  return `<div class="list">${orderedJobs(f).slice(0,5).map(({job:x,state}) => `<div class="list-row ${x.known ? "click" : ""}" ${x.known ? `data-part="${esc(x.uid)}"` : ""}>${art(x.image, "sm")}
      <div class="main"><div class="t">${esc(x.name)}</div></div>
      ${state === "ready" ? '<span class="pill good">Ready to collect</span>' : state === "untimed" ? '<span class="muted">Timer unknown</span>' : countdown(x.done,"Ready to collect")}
    </div>`).join("")}</div>${f.length > 5 ? `<a href="#foundry">View all ${fmt(f.length)} jobs</a>` : ""}`;
}

/** Today's standing: the pools already used today, rank-ups waiting, and the reset. */
function standingCard(s) {
  if (!s || !s.loaded) return `<div class="empty"><b>No syndicate data yet</b>It comes with the game data.</div>`;
  if (!s.account) return `<div class="empty"><b>No account yet</b>Start the game once.</div>`;
  const used = s.pools.filter((p) => p.left != null && p.cap && p.left < p.cap);
  const rows = used.length ? used : s.pools.filter((p) => p.key === "DailyAffiliation");
  const ready = s.syndicates.filter((r) => r.atCap || r.full);
  const pool = (p) => `<div class="list-row"><span class="grow ellipsis">${esc(p.name)}</span>
      <div class="bar thin lotus" style="width:110px;margin:0"><i style="width:${((100 * (p.left ?? 0)) / (p.cap || 1)).toFixed(1)}%"></i></div>
      <span class="num ${p.left === 0 ? "warn-text" : "muted"}" style="width:92px;text-align:right">${p.left == null ? "Unknown" : p.left === 0 ? "capped" : `${fmt(p.left)} left`}</span></div>`;
  return `<div class="row" style="margin-bottom:6px"><span class="muted grow" style="font-size:13px">${s.cap ? `${fmt(s.cap)} a day per pool` : "Mastery rank unknown"}${used.length ? "" : s.pools.some(p => p.left != null) ? " - no standing earned in the recorded pools" : " - daily balance unknown"}</span>
      <span class="muted" style="font-size:13px">resets in ${countdown(s.reset, "a moment")}</span></div>
    ${ready.length ? `<div class="chips" style="margin:0 0 8px">${ready.map((r) => `<span class="chip ${r.atCap ? "open" : ""}" data-syn="${esc(r.tag)}">${sigil(r.rankIcon || r.icon, 18)}${esc(r.name)}: ${r.atCap ? "standing requirement met" : "full"}</span>`).join("")}</div>` : ""}
    <div class="list">${rows.slice(0, 7).map(pool).join("")}</div>`;
}

function collection(S) {
  const c = S.collection || {};
  const recorded = S.sources?.inventory?.imported != null;
  return `<div class="tiles">
    <div class="tile"><b>${fmt(c.setsComplete)}</b><span>prime sets complete</span></div>
    <div class="tile"><b>${fmt(c.setsStarted)}</b><span>sets in progress</span></div>
    <div class="tile"><b>${recorded ? fmt(c.primeParts) : "Unknown"}</b><span>prime parts held</span></div>
    <div class="tile"><b>${recorded ? fmt(c.relics) : "Unknown"}</b><span>relics${recorded ? ` (${fmt(c.relicKinds)} kinds)` : ""}</span></div>
    <div class="tile"><b>${recorded ? fmt(c.mods) : "Unknown"}</b><span>mods</span></div></div>`;
}

function activity(S) {
  const ev = (S.events || []).map((e) => `<li class="${esc(e.kind)}"><time>${new Date(e.t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>${esc(e.text)}</li>`).join("");
  return `<ul class="events">${ev || `<li>Nothing yet.</li>`}</ul>`;
}

const card = (title, body, link, id) => `<div class="card"><div class="card-head"><h2>${title}</h2><span class="grow"></span>
    ${link ? `<a class="card-link" href="#${link}">Open ${icon("next")}</a>` : ""}</div><div id="${id}">${body}</div></div>`;

let lastScreens = null;
const rewardState = s => JSON.stringify([s.account?.key, s.session?.screens, s.sources?.inventory?.pendingSig]);

function pinned(S) {
  return `<div class="list">${(S.pinned || []).map((p) => {
    const done = p.need > 0 && p.have >= p.need;
    return `<div class="list-row ${p.open ? "click" : ""}" ${p.open ? `data-part="${esc(p.key)}"` : ""}>${art(p.image, "sm")}
      <div class="main"><div class="t">${esc(p.name)}</div>
        ${p.need > 0 && p.unit !== "held" ? `<div class="bar thin lotus" style="margin-top:5px"><i style="width:${Math.min(100, (100 * p.have) / p.need).toFixed(0)}%"></i></div>` : ""}</div>
      <span class="${done ? "lotus" : "muted"} num" style="font-size:13px">${p.unit === "held" ? `${fmt(p.have)} held${p.need ? ` · need ${p.need}` : ""}` : `${p.have}/${p.need} ${esc(p.unit)}`}</span>
    </div>`;
  }).join("")}</div>`;
}

function wire(view) {
  for (const button of view.querySelectorAll("[data-pick]")) button.onclick = async () => {
    const row = button.closest(".list-row");
    const buttons = row.querySelectorAll("[data-pick]");
    for (const b of buttons) b.disabled = true;
    const uid = button.getAttribute("aria-pressed") === "true" ? null : button.dataset.pick;
    if (await act("rewards/pick", { accountKey: button.dataset.account, id: button.dataset.screen, previous: button.dataset.previous || null, uid }))
      window.dispatchEvent(new CustomEvent("wfp:changed"));
    else for (const b of buttons) b.disabled = false;
  };
  for (const el of view.querySelectorAll("[data-relic]")) el.onclick = () => el.dataset.relic && drawer.openRelic(el.dataset.relic);
  for (const el of view.querySelectorAll("[data-part]")) el.onclick = () => drawer.open(el.dataset.part);
  for (const el of view.querySelectorAll("[data-syn]")) el.onclick = () => drawer.open("syndicate:" + el.dataset.syn);
  const back = view.querySelector("[data-show-game]");
  if (back) {
    back.onclick = async () => {
      const game = (homeApp?.state?.accounts || []).find((a) => a.playing);
      if (game && await act("account/switch", { key: game.key })) window.dispatchEvent(new CustomEvent("wfp:account"));
    };
  }
}

let homeApp = null;
let requestVersion = 0, historyVersion = 0, displayedAccount, loaded = false, currentRoute;
let baseline, shownShortcuts;
function shortcutState(S) {
  return [S.sources?.inventory?.pending || 0, (S.foundry || []).filter(job => jobState(job) === "ready").length];
}
function shortcuts(S) {
  const [pending, ready] = shortcutState(S);
  shownShortcuts = [pending, ready].join("/");
  return `<nav class="toolbar overview-shortcuts" aria-label="Account shortcuts">
    ${ready ? `<a class="btn ghost" href="#foundry?queue=ready">${fmt(ready)} ready to collect</a>` : ""}
    <a class="btn ghost" href="#mastery?show=owned">Owned gear to level</a>
    <a class="btn ghost" href="#farming">Farming board</a>
    ${pending ? `<a class="btn ghost" href="#inventory?pending=1">${fmt(pending)} awaiting inventory sync</a>` : ""}</nav>`;
}

export default {
  id: "home",
  title: "Overview",
  icon: "home",
  async render(view, params, app) {
    const S = app.state;
    homeApp = app;
    const version = ++requestVersion, route = location.hash, owner = S.account?.key ?? null;
    const current = () => app.active !== false && version === requestVersion && route === location.hash && owner === (app.state?.account?.key ?? null);
    if (!loaded || owner !== displayedAccount) view.innerHTML = '<p role="status">Loading account overview...</p>';
    loaded = false; displayedAccount = owner; currentRoute = route; baseline = S.sources?.inventory?.baseline;
    const details = await api("overview/details").catch(() => null);
    if (!current()) return;
    if (!details || details.accountKey !== owner) {
      view.innerHTML = '<p role="status">Waiting for the selected account overview...</p>';
      displayedAccount = undefined;
      return;
    }
    let {fissures: fis, world, history: hist, standing: stand} = details;
    loaded = true;
    lastScreens = rewardState(S);
    view.innerHTML = `<div class="page">
      ${S.dataError ? `<div class="callout" style="margin-bottom:16px">${esc(S.dataError)}</div>` : ""}
      <div id="hero">${hero(S)}</div>
      <div id="homeShortcuts">${shortcuts(S)}</div>
      <div class="grid cols-2" style="margin-top:16px">
        <div class="stack">
          ${card("Foundry queue", foundry(S), "foundry", "foundry")}
          ${card("Recent relic rewards", rewards(hist), null, "rewards")}
          ${card("Collection", collection(S), "primes", "collection")}
        </div>
        <div class="stack">
          <div id="pinnedCard" ${S.pinned?.length ? "" : "hidden"}>${card("Pinned", pinned(S), null, "pinned")}</div>
          ${card("Relics you can open", crackNow(fis), "fissures", "crack")}
          ${card("Standing", standingCard(stand), "standing", "standingCard")}
          ${card("World", worldCard(world), "world", "world")}
          <details class="card overview-activity"><summary>Recent activity</summary><div id="activity">${activity(S)}</div></details>
        </div>
      </div></div>`;
    wire(view);
    app.every(async () => {
      const update = await api("overview/details").catch(() => null);
      if (!current()) return;
      if (!update || update.accountKey !== owner) { app.refresh(); return; }
      const {fissures:f,world:w,standing:st} = update;
      fis = f;
      const c = $("#crack"), wo = $("#world"), sc = $("#standingCard");
      if (c && f) { c.innerHTML = crackNow(f); wire(c); }
      if (wo && w) wo.innerHTML = worldCard(w);
      if (sc && st) { sc.innerHTML = standingCard(st); wire(sc); }
    }, 60000);
    let active = activeMissions(fis).length;
    app.every(() => {
      if (!current()) return;
      const count = activeMissions(fis).length;
      if (count !== active) { active = count; $("#crack").innerHTML = crackNow(fis); wire($("#crack")); }
    }, 1000);
  },
  async onState(S) {
    if (!homeApp || currentRoute !== location.hash) return;
    if (displayedAccount !== (S.account?.key ?? null) || baseline !== S.sources?.inventory?.baseline) { homeApp.refresh(); return; }
    if (!loaded) return;
    const h = $("#hero");
    if (!h) return;
    h.innerHTML = hero(S);
    wire(h);
    $("#foundry").innerHTML = foundry(S);
    $("#activity").innerHTML = activity(S);
    $("#collection").innerHTML = collection(S);
    if (shownShortcuts !== shortcutState(S).join("/")) $("#homeShortcuts").innerHTML = shortcuts(S);
    $("#pinnedCard").hidden = !S.pinned?.length;
    $("#pinned").innerHTML = pinned(S);
    wire($("#foundry"));
    wire($("#pinned"));
    if (rewardState(S) !== lastScreens) {
      lastScreens = rewardState(S);
      const version = requestVersion, read = ++historyVersion;
      const hist = await api("history").catch(() => null);
      if (version !== requestVersion || read !== historyVersion || currentRoute !== location.hash) return;
      if (!hist || hist.accountKey !== (homeApp.state?.account?.key ?? null)) { lastScreens = null; return; }
      if ($("#rewards")) { $("#rewards").innerHTML = rewards(hist); wire($("#rewards")); }
    }
  },
};
