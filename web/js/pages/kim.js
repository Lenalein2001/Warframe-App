import { $, api, esc, fmt } from "../lib.js";
import { dialogueOpeners, emptyState, flagRoutes, giftOrder, groupRoutes, loadKimData as data, matchLine, nextStep, rankReplies, recommendReplies, requirements, takeReply, topReplyPaths } from "../kim-guide.mjs";
import { romanceChats, romanceOutcome, romanceProfile } from "../kim-romance.mjs";

const wiki = "https://wiki.warframe.com/w/Kinemantik_Instant_Messenger";
const tabs = [["dialogue", "Dialogue"], ["gifts", "Gifts"], ["unlocks", "Unlocks"]];
const titles = {
  EleanorRank5Convo1: "A conversation about death",
  EleanorRank5Convo2: "What happened to Christopher",
  EleanorRank5Convo3: "Why you keep coming back",
  EleanorRank5Convo6: "A happier morning at the Mall",
  EleanorRank5Convo8: "Saying goodbye to Christopher",
};
const hints = {
  EleanorChristopher1: "Learn that Christopher was Eleanor's fiance. Ask who she lost in Close chat 1, or ask who Christopher is in Close chat 2. Close chat 8 supplies this background if you missed it.",
  EleanorChristopher2: "In Close chat 2, let Eleanor tell Christopher's story. Keep listening through his military service and respond with sympathy when she tells you how he died. Close chat 8 can set this flag itself when you agree to help, even if you missed the earlier chat.",
  IsDating: "This depends on your in-game relationship status. Individual contacts also have their own dating flags.",
  HellStory: "Listen to Roathe's unlocked story messages. The guide lists chats that advance the counter.",
};
const ranks = ["", "Neutral", "Friendly", "Liked", "Trusted", "Close", "Best Friends", "Loved"];
const contactPage = { Jabir: "Amir", Lettie: "Leticia", MinervaVelemir: "Minerva,_Velimir", Hex: "The_Hex" };
const associates = new Set(["Flare", "Kaya", "Marie", "MinervaVelemir"]);
const gain = n => `${n >= 0 ? "+" : ""}${n} Chemistry`;
const href = (contact, tab, extra = {}) => esc("#kim?" + new URLSearchParams({ contact, tab, ...extra }));
const liveRoute = (contact, chat) => "#kim?" + new URLSearchParams({ contact, tab: "dialogue", chat, seen: "last" });
const transcriptRequests = new WeakMap();
function ensureTranscript(graph, contact, revision) {
  if (graph.transcript) return Promise.resolve();
  if (!transcriptRequests.has(graph)) transcriptRequests.set(graph, api("kim/transcript", { contact, revision })
    .then(lines => {
      if (!Object.entries(lines || {}).some(([id, line]) =>
        graph.nodes[id] && Array.isArray(line) && typeof line[0] === "string" && line[0].trim()))
        throw new Error("No conversation text available.");
      graph.transcript = lines;
    }).finally(() => transcriptRequests.delete(graph)));
  return transcriptRequests.get(graph);
}

const unlockRoutes = new WeakMap();
export async function earlierPicks(contact, tag, checks, current = () => true) {
  const index = await data("index");
  const earlier = [];
  for (const { key, value } of checks) {
    if (!current()) break;
    // A counter change alone does not establish a threshold. A false flag can
    // also be the default without any earlier choice.
    if (typeof value !== "boolean" || !Object.hasOwn(index.flags, key)) continue;
    const sources = [...index.flags[key]].sort((a, b) => Number(b === contact) - Number(a === contact));
    for (const source of sources) {
      const graph = await data(source);
      if (!current()) return earlier;
      if (!unlockRoutes.has(graph)) unlockRoutes.set(graph, new Map());
      const cache = unlockRoutes.get(graph);
      const effect = key + ":" + value;
      if (!cache.has(effect)) cache.set(effect, flagRoutes(graph, key, String(value)).filter(row => !row.incomplete &&
        row.state.choices.some(step => graph.nodes[step.id][0] === "r") && row.state.tests[key] !== value)
        .sort((a, b) => requirements(a.state).length - requirements(b.state).length || a.state.choices.length - b.state.choices.length));
      const rank = name => Number(/Rank(\d+)Convo/.exec(name)?.[1]);
      const candidate = cache.get(effect).find(row => row.tag !== tag && !(source === contact && rank(row.tag) > rank(tag)));
      if (!candidate) continue;
      try { await ensureTranscript(graph, source, index.revision); }
      catch { continue; }
      if (!current()) return earlier;
      const picks = candidate.state.choices.filter(step => graph.nodes[step.id][0] === "r").map(step => graph.transcript[step.id]?.[0]);
      const [opening] = openingLines(graph, candidate.start);
      if (!opening || !picks.length || !picks.every(Boolean)) continue;
      earlier.push({ key, value, source: index.contacts.find(c => c.key === source)?.name ?? source, opening, picks,
        checks: requirements(candidate.state) });
      break;
    }
  }
  return earlier;
}
let preferredGoal = "romance";
const observedLines = new Map();
let latestMenu, refreshLive;

function contactLines(key) {
  if (!observedLines.has(key)) observedLines.set(key, new Map());
  return observedLines.get(key);
}

function wikiChat(contact, opening, tag) {
  const url = wiki + "/" + encodeURIComponent(contactPage[contact] ?? contact);
  const rank = contact === "Loid" ? 0 : Number(/Rank([1-6])Convo/.exec(tag)?.[1]);
  const section = rank ? rank === 6
    ? (contact === "Roathe" ? "Rank_6-_Best_Friend_/_Loved" :
      "Rank_6_-_Best_Friends_/_" + (associates.has(contact) ? "Associates" : contact === "Lettie" ? "Lover" : "Loved"))
    : `Rank_${rank}${contact === "Roathe" && rank >= 3 ? "-_" : "_-_"}${ranks[rank]}` : "";
  const text = opening ? ":~:text=" + encodeURIComponent(opening.replace(/\s+/g, " ").trim()).replace(/-/g, "%2D") : "";
  return section || text ? url + "#" + section + text : url;
}

function acceptLiveMenu({ contact, graph, match }, openings, recommendations, earlier = []) {
  const entered = contactLines(contact.key);
  for (const [id, text] of [...openings, ...match.captions]) entered.set(id, text);
  latestMenu = { contact, graph, match, recommendations, earlier };
  if (refreshLive && !refreshLive()) refreshLive = null;
}

function renderLastMenu(following) {
  const { contact, graph, match, recommendations, earlier } = latestMenu;
  const entered = contactLines(contact.key);
  const [opening] = openingLines(graph, match.start, entered);
  const first = dialogueOpeners(graph, match.start);
  const startsWithReply = first.length > 0 && first.every(id => graph.nodes[id][0] === "r");
  const intro = startsWithReply ? "You start the chat" : opening;
  return `${following ? "" : `<a href="${esc(liveRoute(contact.key, match.tag))}">Follow in guide</a>`}
    <p class="kim-last-speaker"><strong>${esc(contact.name)}</strong>${intro ? " " + esc(intro) : ""}</p>
    <ul class="kim-last-replies">${match.captions.map(([id, text], index) =>
      `<li><span>${esc(lineText(graph, id, entered) ?? text)}</span>${recommendations.filter(reply => reply.number === index + 1)
        .map(reply => ` <span class="pill good">${reply.checks.length ? "Best if" : "Recommended"}</span>${conditions(reply.checks, contact.key)}`).join("")}</li>`).join("")}</ul>
    ${earlier.map(row => `<details><summary>How to ${row.value ? "set" : "clear"} ${esc(row.key)}</summary><p>${esc(row.source)}: ${esc(row.opening)}</p><ol>${row.picks.map(p => `<li>${esc(p)}</li>`).join("")}</ol>${conditions(row.checks, contact.key)}</details>`).join("")}
    <a href="${esc(wikiChat(contact.key, opening, match.tag))}" target="_blank" rel="noopener">Full dialogue on the wiki</a>`;
}

function lineText(graph, id, entered) {
  return graph.transcript?.[id]?.[0] ?? entered?.get(id);
}

function openingLines(graph, start, entered) {
  return [...new Set(dialogueOpeners(graph, start).map(id => lineText(graph, id, entered)).filter(Boolean))];
}

function chatName(tag, graph, entered) {
  const start = graph?.starts.find(([, name]) => name === tag)?.[0];
  if (start != null) {
    const [opening] = openingLines(graph, start, entered);
    if (opening) return opening;
  }
  if (titles[tag]) return titles[tag];
  const rank = /Rank(\d+)Convo(\d+)/.exec(tag);
  if (rank) {
    return `${ranks[Number(rank[1])] ?? "Rank " + rank[1]} - Chat ${rank[2]}`;
  }
  return tag.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([a-z])(\d)/gi, "$1 $2");
}

function conditions(list, contact) {
  return list.length ? `<ul class="kim-conditions">${list.map(({ key, label, value }) => {
    const dating = /^(Amir|Aoi|Arthur|Eleanor|Lettie|Quincy|Lyon|Marie|Roathe)Dating$/.exec(key);
    const name = dating ? (value ? "Already dating " : "Not dating ") + dating[1] : key;
    return `<li><a href="${href(contact, "unlocks", { flag: key, value: String(value) })}" title="See how this condition changes">${esc(name)}</a>${dating ? "" : `<span>${esc(label)}</span>`}</li>`;
  }).join("")}</ul>` : "";
}

function effectLine([kind, key, value], contact, graph, entered) {
  if (kind === "q") {
    return key.length ? key.map(([who, tag]) =>
      `<a href="${href(who, "dialogue", { chat: tag })}">Follow-up: ${esc(chatName(tag, who === contact ? graph : null, entered))}</a>`).join(", ") :
      `Special completion (${esc(value)})`;
  }
  if (kind === "u") return `Game action: ${esc(key)}`;
  const state = kind === "=" ? "Sets" : kind === "!" ? "Clears" : `${value > 0 ? "+" : ""}${value} to`;
  return `${state} <a href="${href(contact, "unlocks", { flag: key, value: kind === "#" ? "counter" : String(kind === "=") })}">${esc(key)}</a>`;
}

function replyName(graph, id, n, entered) {
  const supplied = lineText(graph, id, entered) ?? graph.replyNotes?.[id];
  if (supplied) return supplied;
  const position = graph.nodes[id][0] === "r" ? `option ${n}` : `path ${n}`;
  const subjects = graph.topics[id] ?? [];
  const [words, form] = graph.clues?.[id] ?? [];
  const labels = [...subjects];
  if (form === 2) labels.push("ends chat");
  if (form === 1) labels.push("question");
  if (words) labels.push(`${words} ${words === 1 ? "word" : "words"}`);
  return labels.length ? labels.join(", ") + ` (${position})` : position;
}

const pathLabel = (graph, steps, entered) => steps.map(({ id, number }) => replyName(graph, id, number, entered)).join(" / ");

function renderRoute(group, graph, contact, entered, relationship) {
  const formatVariant = (variant, index) => {
    const outcome = relationship?.(variant);
    const badge = outcome?.label ? `<span class="pill ${outcome.priority < 0 ? "vaulted" : "good"}">${esc(outcome.label)}</span>` : "";
    const checks = conditions(variant.conditions, contact);
    const effects = variant.effects.length ? `<ul class="kim-effects">${variant.effects.map(effect => `<li>${effectLine(effect, contact, graph, entered)}</li>`).join("")}</ul>` : "";
    const read = graph.transcript && variant.trace ? `<button type="button" data-read-path="${index}">Read through the ending</button>` : "";
    return badge + (checks || effects || badge ? checks + effects : '<p class="muted">No extra conditions.</p>') + read;
  };
  const [first, ...alternatives] = group.variants;
  return `<li data-kim-route><div class="kim-route-heading"><strong>${esc(gain(group.gain))}</strong>
    <span class="muted">${group.steps.length ? "Then choose" : "Chat ends here"}</span></div>
    ${group.steps.length ? `<ol class="kim-path-steps">${group.steps.map(({ id, number }) =>
      `<li>${esc(replyName(graph, id, number, entered))}</li>`).join("")}</ol>` : ""}
    ${formatVariant(first, 0)}
    ${alternatives.length ? `<details><summary>${alternatives.length} more ${alternatives.length === 1 ? "way" : "ways"} to take this path</summary>
    <ul class="kim-route-list">${alternatives.map((variant, i) => `<li>${formatVariant(variant, i + 1)}</li>`).join("")}</ul></details>` : ""}</li>`;
}

function renderRouteList(container, routes, graph, contact, entered, relationship, readPath) {
  const pageSize = 8;
  let page = 0;
  function draw() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, routes.length);
    container.innerHTML = `<ol class="kim-walkthrough">${routes.slice(start, end).map(group => renderRoute(group, graph, contact, entered, relationship)).join("")}</ol>
    ${routes.length > pageSize ? `<div class="kim-pager"><button type="button" data-route-page="-1"${page ? "" : " disabled"}>Previous paths</button>
    <span role="status">${start + 1}-${end} of ${fmt(routes.length)} paths</span>
    <button type="button" data-route-page="1"${end === routes.length ? " disabled" : ""}>More paths</button></div>` : ""}`;
    container.querySelectorAll("[data-kim-route]").forEach((row, i) => {
      for (const button of row.querySelectorAll("[data-read-path]")) button.onclick = () =>
        readPath(routes[start + i], Number(button.dataset.readPath), button);
    });
    for (const button of container.querySelectorAll("[data-route-page]")) button.onclick = () => {
      page += Number(button.dataset.routePage);
      draw();
      const next = $("[data-route-page='" + button.dataset.routePage + "']", container);
      (next.disabled ? container.querySelector("[data-route-page]:not(:disabled)") : next)?.focus();
    };
  }
  draw();
}

function renderTopPath(panel, { replies, ranked, graph, contact, entered, goal, relationship, transcript, incomplete, history, advance, back }) {
  if (!replies.size || !graph.transcript) { panel.hidden = true; panel.replaceChildren(); return; }
  panel.hidden = false;
  const replyLabel = index => replyName(graph, ranked[index].id, index + 1, entered);
  let reply = replies.keys().next().value, situation = 0, path = 0;
  function draw() {
    const situations = [...replies.get(reply).values()];
    const { paths, conditions: checks } = situations[situation];
    const shared = new Map(situations[0].conditions.map(c => [c.key, c.label]));
    for (const row of situations.slice(1)) {
      const labels = new Map(row.conditions.map(c => [c.key, c.label]));
      for (const [key, label] of shared) if (labels.get(key) !== label) shared.delete(key);
    }
    let fork = 0;
    const first = paths[0].steps;
    while (fork < first.length && paths.every(row => row.steps[fork]?.id === first[fork].id)) fork++;
    const { outcome, trace } = paths[path];
    const result = relationship?.(outcome);
    const id = ranked[reply].id;
    const isReply = graph.nodes[id][0] === "r";
    const remainingIds = trace.slice(history.length + (isReply || graph.nodes[id][0] === "m" ? 1 : 0));
    const remaining = transcript(remainingIds);
    const prompt = [];
    for (let i = history.length - 1; i >= 0 && graph.nodes[history[i]][0] === "m"; i--) prompt.unshift(history[i]);
    const label = goal === "romance" && isReply && result?.priority > 0 ? "Recommended romance reply" : isReply ? "Recommended reply" : "Recommended path";
    panel.innerHTML = `${prompt.length ? `<ol class="kim-prompt">${transcript(prompt).join("")}</ol>` : ""}
      <div class="kim-section-head"><h2>${label}</h2><span>${esc(gain(outcome.gain))}${result?.label ? " / " + esc(result.label) : ""}</span></div>
      ${isReply && !lineText(graph, id, entered) && !graph.replyNotes?.[id]
        ? '<p class="muted" role="status">Exact wording unavailable. Reply order can vary.</p>' : ""}
      <p class="kim-first-reply" data-top-reply>${esc(replyLabel(reply))}</p>
      <div class="kim-step-actions"><button type="button" data-guide-next>Follow this reply in guide</button>${back ? '<button type="button" data-guide-back>Previous choice</button>' : ""}</div>
      ${incomplete ? '<p class="muted">Some branches could not be fully compared.</p>' : ""}
      ${replies.size > 1 || situations.length > 1 ? `<div class="kim-controls">
        ${replies.size > 1 ? `<label>Equally good replies <select data-tied-reply>${[...replies.keys()].map(index =>
          `<option value="${index}"${index === reply ? " selected" : ""}>${esc(replyLabel(index))}</option>`).join("")}</select></label>` : ""}
        ${situations.length > 1 ? `<label>Requirements <select data-tied-situation>${situations.map((row, i) =>
          `<option value="${i}"${i === situation ? " selected" : ""}>${esc(row.conditions.filter(c => !shared.has(c.key)).map(c => c.key + " " + c.label).join(", ") || "No extra requirements")}</option>`).join("")}</select></label>` : ""}</div>` : ""}
      ${checks.length ? `<details class="kim-top-checks"${checks.length <= 2 ? " open" : ""}><summary>What unlocks this path? (${checks.length})</summary>${conditions(checks, contact.key)}</details>` : ""}
      <div class="kim-section-head"><h3>What comes next</h3>${paths.length > 1 ? `<label>Equally good paths <select data-tied-path>${paths.map((row, i) => {
        const next = row.steps[fork];
        const clue = next ? replyName(graph, next.id, next.number, entered) : "Final exchange";
        return `<option value="${i}"${i === path ? " selected" : ""}>${i + 1}. ${esc(clue)}</option>`;
      }).join("")}</select></label>` : ""}</div>
      ${remaining.length ? `${remainingIds.some(id => graph.nodes[id][0] === "r") ? `<label class="kim-reply-filter"><input type="checkbox" data-replies-only${panel.dataset.repliesOnly === "true" ? " checked" : ""}> Show only my next replies</label>` : ""}
        <ol class="kim-ending" tabindex="0" aria-label="Conversation after the recommended reply" data-top-ending>${remaining.join("")}</ol>` : '<p data-top-ending>This choice ends the conversation.</p>'}`;
    const filter = $("[data-replies-only]", panel);
    if (filter) filter.onchange = () => { panel.dataset.repliesOnly = String(filter.checked); };
    const bind = (selector, change) => {
      const field = $(selector, panel);
      if (field) field.onchange = () => { change(Number(field.value)); draw(); $(selector, panel)?.focus({ preventScroll: true }); };
    };
    bind("[data-tied-reply]", value => { reply = value; situation = 0; path = 0; });
    bind("[data-tied-situation]", value => { situation = value; path = 0; });
    bind("[data-tied-path]", value => { path = value; });
    $("[data-guide-next]", panel).onclick = () => advance(reply);
    if (back) $("[data-guide-back]", panel).onclick = back;
  }
  draw();
}

function renderGifts(body, contact) {
  if (!contact.gifts.length) {
    body.innerHTML = `<section class="card"><h2>Gifts</h2><p>No DIRECTGIFTZ gifts for ${esc(contact.name)}.</p>
      ${contact.group === "Roundtable" || contact.group === "Devil's Triad" ? '<p class="muted">Use conversations to build Chemistry.</p>' : ""}</section>`;
    return;
  }
  body.innerHTML = `<section class="card"><div class="kim-section-head"><h2>DIRECTGIFTZ</h2>
    <label>Sort by <select data-gift-sort><option value="gain">Most Chemistry</option><option value="value">Best value</option></select></label></div>
    <p class="muted">One gift per contact per day. Stock is the starting limit per contact. A bounty with this Hex member can also give +20 Chemistry once a day.</p>
    <table class="kim-grid"><thead><tr><th scope="col">Gift</th><th scope="col">Chemistry</th><th scope="col">Hollars</th><th scope="col">Stock</th></tr></thead>
    <tbody></tbody></table><p><a href="${wiki}#Gifting" target="_blank" rel="noopener">Full shop list</a></p></section>`;
  const order = $("[data-gift-sort]", body);
  const paint = () => $("tbody", body).innerHTML = giftOrder(contact.gifts, order.value).map(([name, cost, stock, chemistry]) =>
    `<tr><th scope="row">${esc(name)}</th><td>+${chemistry}</td><td>${cost == null ? "Check shop" : fmt(cost)}</td><td>${stock}</td></tr>`).join("");
  order.onchange = paint;
  paint();
}

async function renderUnlocks(body, index, contact, graph, params, active) {
  const selected = params.get("flag") ?? "";
  const values = [["true", "Sets true"], ["false", "Sets false"], ["counter", "Changes counter"]];
  const value = values.some(([id]) => id === params.get("value")) ? params.get("value") : "true";
  const counters = new Set(graph.nodes.filter(node => node[0] === "%").map(node => node[2]));
  const checks = new Set(graph.nodes.flatMap(([kind, next, name, test]) => kind === "?" || kind === "x" ? [test] :
    kind === "%" || kind === "=" || kind === "!" || kind === "#" ? [name] :
      kind === "&" ? next.flatMap(([expression]) => expression === "false" ? [] : expression.split(",").map(key => key.trim())) : []));
  body.innerHTML = `<section class="card kim-unlocks"><h2>Find how to unlock a branch</h2>
    <form class="kim-controls"><label>Flag or counter <input data-flag-name list="kim-flags" value="${esc(selected)}" required></label>
    <datalist id="kim-flags">${[...new Set([...checks, ...Object.keys(index.flags)])].sort().map(key => `<option value="${esc(key)}"></option>`).join("")}</datalist>
    <label>Find <select data-flag-value>${values.map(([id, label]) => `<option value="${id}"${id === value ? " selected" : ""}>${label}</option>`).join("")}</select></label>
    <button type="submit">Find routes</button></form>
    <div data-unlock-results>${selected ? '<p role="status">Finding routes...</p>' : '<p class="muted">Pick a condition here or open one from a dialogue result.</p>'}</div>
    <details><summary>${esc(contact.name)} conditions</summary><ul class="kim-tag-list">${[...checks].sort().map(key =>
      `<li><a href="${href(contact.key, "unlocks", { flag: key, value: counters.has(key) ? "counter" : "true" })}">${esc(key)}</a></li>`).join("")}</ul></details></section>`;
  $("form", body).onsubmit = event => {
    event.preventDefault();
    const flag = $("[data-flag-name]", body).value.trim();
    const mode = $("[data-flag-value]", body).value;
    location.hash = "#kim?" + new URLSearchParams({ contact: contact.key, tab: "unlocks", flag, value: mode });
  };
  if (!selected) return;
  const keys = Object.hasOwn(index.flags, selected) ? index.flags[selected] : [];
  const routes = await Promise.all(keys.map(async key => {
    const source = await data(key);
    return { key, source, routes: flagRoutes(source, selected, value) };
  }));
  if (!active()) return;
  const sections = routes.flatMap(({ key, source, routes: matches }) => {
    const chats = new Map();
    for (const match of matches) {
      if (!chats.has(match.tag)) chats.set(match.tag, []);
      chats.get(match.tag).push(match);
    }
    return [...chats].map(([tag, rows]) => {
      const owner = index.contacts.find(entry => entry.key === key)?.name ?? key;
      const observed = observedLines.get(key);
      const name = chatName(tag, source, observed);
      const title = key === contact.key ? name : owner + " / " + name;
      return `<li><div class="kim-section-head"><h4>${esc(title)}</h4><a href="${href(key, "dialogue", { chat: tag })}">Open chat</a></div>
        <details><summary>${rows.length} ${rows.length === 1 ? "route" : "routes"}</summary><ul class="kim-route-list">
        ${rows.map(row => `<li>
        ${row.effect[0] === "#" ? `<span class="pill">${esc(row.effect[3] > 0 ? "+" + row.effect[3] : row.effect[3])}</span>` : ""}
        <p>${row.state.choices.length ? esc(pathLabel(source, row.state.choices, observed)) : "This happens as the chat proceeds."}</p>
        ${conditions(requirements(row.state), key)}</li>`).join("")}</ul></details></li>`;
    });
  });
  $("[data-unlock-results]", body).innerHTML = `<h3>${esc(selected)}</h3>${Object.hasOwn(hints, selected) ? `<p>${esc(hints[selected])}</p>` : ""}
    ${value === "false" ? '<p class="muted">A false flag can also mean you never triggered it. These routes explicitly clear it.</p>' : ""}
    ${sections.length ? `<ul class="kim-route-list kim-unlock-chats">${sections.join("")}</ul>` : '<p class="muted">No dialogue route in this snapshot sets that value. It may come from a quest, an in-person interaction, or another game system.</p>'}`;
}

function renderDialogue(body, index, graph, contact, params, app) {
  const starts = [...graph.starts].sort((a, b) => a[1].localeCompare(b[1], "en", { numeric: true }));
  const groups = new Map();
  for (const chat of starts) {
    const rank = Number(/Rank(\d+)Convo/.exec(chat[1])?.[1]) || Infinity;
    if (!groups.has(rank)) groups.set(rank, []);
    groups.get(rank).push(chat);
  }
  const rankedGroups = [...groups].sort(([a], [b]) => a - b);
  const tags = new Map(starts.map(([id, tag]) => [String(id), tag]));
  const entered = contactLines(contact.key);
  const assumptions = new Map();
  const relevant = new Map();
  const rankings = new WeakMap();
  const profile = romanceProfile(contact.key);
  const requestedGoal = params.get("goal");
  let goal = profile ? (["chemistry", "romance"].includes(requestedGoal) ? requestedGoal : preferredGoal) : "chemistry";
  let step = null, previous = [], lookupVersion = 0;
  let followLive = params.get("seen") === "last";
  body.innerHTML = `<div class="card kim-section-head" data-follow-status hidden>
    <strong role="status" data-follow-label></strong><button type="button" data-stop-following>Pause following</button></div>
    <details class="card kim-last-menu" data-kim-live hidden>
    <summary>Last menu read in Warframe</summary><div data-kim-last></div></details>
    <section class="card kim-dialogue"><div class="kim-section-head"><h2>Plan a conversation</h2>
    <input type="search" class="kim-opening-search" data-opening-search aria-label="Search opening lines" placeholder="Search opening lines" disabled></div>
    <div data-opening-matches></div>
    <div class="kim-controls"><label>Conversation <select data-chat>
    ${rankedGroups.map(([rank, chats]) => `<optgroup label="${esc(ranks[rank] ?? "Other conversations")}">${chats.map(([id, tag]) =>
      `<option value="${id}">${esc(graph.transcript ? chatName(tag, graph, entered) : "Loading conversations...")}</option>`).join("")}</optgroup>`).join("")}</select></label>
    ${profile ? `<label>Guide goal <select data-kim-goal><option value="romance">Pursue romance</option>
      <option value="chemistry"${goal === "chemistry" ? " selected" : ""}>Most Chemistry</option></select></label>` : ""}</div>
    <span role="status" data-chat-status></span><button type="button" data-kim-retry hidden>Try again</button>
    <div data-kim-opening></div><div data-kim-scenario></div>
    <section class="kim-top-path" data-top-path hidden></section>
    ${profile ? `<details data-kim-romance><summary>Chats that open romance</summary>
    <p class="muted">You can usually ask in person from ${profile.rank}.${profile.opens ?
      " Earlier chat choices also have to open that option." : ""} Your story and relationship status can affect which routes are available.</p>
    <ul class="kim-route-list" data-kim-romance-chats></ul></details>` : ""}
    <details class="kim-find-line"><summary>Find a chat by wording</summary>
    <div class="kim-sources">
    ${app.state.desktop && app.state.os === "windows" ? '<a href="#settings?section=overlays">Automatic reading settings</a>' : ""}
    <a href="https://browse.wf/kim-convo-locator" target="_blank" rel="noopener">Full-text locator</a></div>
    <form class="kim-controls"><label>English chat or reply text <textarea data-line rows="2" maxlength="4000" placeholder="Full line or first four words" aria-describedby="kim-lookup-note" required></textarea></label>
    <button type="submit">Find replies</button></form>
    <p id="kim-lookup-note" class="muted">You can enter one line to jump into a chat. Enter several on separate lines to match replies by their wording.</p>
    <div data-line-results aria-live="polite"></div></details>
    <details data-assumptions hidden><summary>Your conditions</summary><div data-assumption-fields></div>
    <button type="button" data-apply-conditions>Compare from start</button></details></section>
    <details class="card kim-explore"><summary>Conversation history and other replies</summary><div data-dialogue-step></div></details>`;
  const picker = $("[data-chat]", body);
  const search = $("[data-opening-search]", body);
  const matches = $("[data-opening-matches]", body);
  search.oninput = () => {
    const normalize = text => text.toLowerCase().replace(/['’]/g, "").replace(/\s+/g, " ").trim();
    const query = normalize(search.value);
    if (!query) { matches.replaceChildren(); return; }
    const rows = [];
    for (const [rank, chats] of rankedGroups) {
      for (const [id] of chats) {
        const line = openingLines(graph, id, entered).find(text => normalize(text).includes(query));
        if (line) rows.push(`<li><button type="button" data-open-chat="${id}">${esc(line)}</button> <span class="muted">${esc(ranks[rank] ?? "")}</span></li>`);
      }
    }
    matches.innerHTML = rows.length ? `<ul class="kim-opening-results">${rows.join("")}</ul>` : '<p role="status">No matching opening lines.</p>';
  };
  matches.onclick = event => {
    const button = event.target.closest("[data-open-chat]");
    if (!button) return;
    picker.value = button.dataset.openChat;
    picker.onchange();
    picker.focus();
  };
  const romance = $("[data-kim-romance]", body);
  const live = $("[data-kim-live]", body);
  const following = $("[data-follow-status]", body);
  const opening = $("[data-kim-opening]", body);
  const scenarioHost = $("[data-kim-scenario]", body);
  const topPanel = $("[data-top-path]", body);
  const results = $("[data-line-results]", body);
  const current = $("[data-dialogue-step]", body);
  const inputs = $("[data-assumptions]", body);
  let transcriptStatus = "idle";

  async function loadTranscript() {
    transcriptStatus = "loading";
    try {
      await ensureTranscript(graph, contact.key, index.revision);
      transcriptStatus = "ready";
    } catch {
      transcriptStatus = "error";
    }
    if (!body.isConnected || !app.active) return;
    refreshChatLabels();
    if (romance?.open) {
      $("[data-kim-romance-chats]", romance).replaceChildren();
      romance.ontoggle();
    }
    show();
  }

  if (romance) romance.ontoggle = () => {
    const list = $("[data-kim-romance-chats]", romance);
    if (!romance.open || list.hasChildNodes()) return;
    list.innerHTML = romanceChats(graph, profile).map(([tag, labels]) =>
      `<li><a href="${href(contact.key, "dialogue", { chat: tag, goal: "romance" })}">${esc(chatName(tag, graph, entered))}</a>
        <span class="muted"> ${esc([...labels].join(" / "))}</span></li>`).join("");
  };

  function refreshChatLabels() {
    for (const option of picker.options) {
      option.textContent = graph.transcript ? chatName(tags.get(option.value), graph, entered) :
        transcriptStatus === "error" ? "Conversations unavailable" : "Loading conversations...";
    }
  }

  function showLive() {
    following.hidden = !followLive;
    $("[data-follow-label]", following).textContent = latestMenu
      ? "Following " + latestMenu.contact.name + " in Warframe" : "Waiting for a KIM conversation";
    live.hidden = !latestMenu;
    $("[data-kim-last]", live).innerHTML = latestMenu ? renderLastMenu(followLive) : "";
  }
  $("[data-stop-following]", following).onclick = () => {
    rememberChat(tags.get(picker.value));
    if (!step && picker.options.length) {
      picker.selectedIndex = 0;
      fromStart();
    } else show();
    live.open = !!latestMenu;
    ($("a", live) ?? picker).focus({ preventScroll: true });
  };
  showLive();
  function waitForMenu() {
    previous = [];
    step = null;
    relevant.clear();
    assumptions.clear();
    picker.value = "";
    topPanel.replaceChildren();
    history.replaceState(null, "", "#kim?" + new URLSearchParams({ contact: contact.key, tab: "dialogue", seen: "last" }));
    show();
  }
  function showLiveStep() {
    picker.value = latestMenu.match.start;
    previous = [];
    relevant.clear();
    step = { frames: { results: latestMenu.match.results }, liveOrder: true };
    history.replaceState(null, "", liveRoute(contact.key, latestMenu.match.tag));
    show();
  }
  refreshLive = () => {
    if (!body.isConnected || !app.active) return false;
    showLive();
    if (!latestMenu) {
      if (followLive) waitForMenu();
      return true;
    }
    if (latestMenu.contact.key === contact.key) {
      refreshChatLabels();
      if (followLive) showLiveStep();
      else if (!graph.transcript && picker.value === String(latestMenu.match.start)) show();
    } else if (followLive) {
      location.hash = liveRoute(latestMenu.contact.key, latestMenu.match.tag);
    }
    return true;
  };

  function rememberChat(tag) {
    if (followLive) {
      followLive = false;
      showLive();
    }
    const route = new URLSearchParams({ contact: contact.key, tab: "dialogue" });
    if (tag) route.set("chat", tag);
    if (profile) route.set("goal", goal);
    history.replaceState(null, "", "#kim?" + route);
  }

  function remember(checks) {
    for (const { key, value } of checks) relevant.set(key, value === "counter" ? "counter" : "flag");
  }

  function showAssumptions() {
    inputs.hidden = !relevant.size;
    $("[data-assumption-fields]", inputs).innerHTML = [...relevant].sort(([a], [b]) => a.localeCompare(b)).map(([key, kind]) =>
      `<label>${esc(key)} ${kind === "counter" ? `<input type="number" step="1" data-condition="${esc(key)}" value="${esc(assumptions.get(key) ?? "")}" placeholder="Unknown">` :
        `<select data-condition="${esc(key)}"><option value="">Unknown</option><option value="true"${assumptions.get(key) === true ? " selected" : ""}>True</option>
        <option value="false"${assumptions.get(key) === false ? " selected" : ""}>False</option></select>`}</label>`).join("");
  }

  function fromStart() {
    current.parentElement.open = false;
    const state = emptyState();
    for (const [key, value] of assumptions) {
      if (typeof value === "boolean") state.flags[key] = value;
      else state.counters[key] = { ranges: [[value, value]], offset: 0 };
    }
    previous = [];
    step = picker.value ? { frames: nextStep(graph, [Number(picker.value)], state) } : null;
    show();
  }
  $("[data-apply-conditions]", body).onclick = () => {
    if (followLive) rememberChat(tags.get(picker.value));
    assumptions.clear();
    for (const input of inputs.querySelectorAll("[data-condition]")) {
      if (!input.value || !input.validity.valid) continue;
      assumptions.set(input.dataset.condition, input.type === "number" ? Number(input.value) : input.value === "true");
    }
    fromStart();
  };

  function show() {
    const tag = tags.get(picker.value);
    if (!graph.transcript && transcriptStatus === "idle") void loadTranscript();
    picker.disabled = !graph.transcript;
    search.disabled = picker.disabled;
    const status = $("[data-chat-status]", body);
    status.textContent = transcriptStatus === "error" ? "Couldn't load the dialogue. You can still compare paths." :
      picker.disabled ? "Loading conversations..." : "";
    $("[data-kim-retry]", body).hidden = transcriptStatus !== "error";
    const openers = tag ? dialogueOpeners(graph, Number(picker.value)) : [];
    const lines = tag ? openingLines(graph, Number(picker.value), entered) : [];
    const playerStarts = openers.length && openers.every(id => graph.nodes[id][0] === "r");
    const intro = playerStarts ? "You start this chat" : lines.length > 1 ? "Possible openings" : "";
    opening.innerHTML = `<div class="kim-section-head">${intro ? `<p class="muted">${intro}</p>` : ""}
      <a href="${esc(wikiChat(contact.key, lines[0], tag))}" data-kim-transcript target="_blank" rel="noopener">Read wiki transcript</a></div>
      ${lines.length > 1 ? `<ul>${lines.map(line => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}`;
    // Live menus can supply wording directly. A guide still waiting for its
    // transcript must not flash a guessed option number in place of a reply.
    const waiting = transcriptStatus === "loading" && !step?.liveOrder && !entered.size;
    current.parentElement.hidden = waiting;
    if (!step || waiting) {
      topPanel.hidden = true;
      scenarioHost.replaceChildren();
      current.replaceChildren();
      showAssumptions();
      return;
    }
    const { frames, matched, liveOrder } = step;
    const beforeDating = goal === "romance" && profile ? frames.results.findIndex(({ state }) =>
      (state.flags[profile.dating] ?? state.tests[profile.dating]) === false) : -1;
    const scenario = step.scenario ?? Math.max(0, beforeDating);
    const frame = frames.results[scenario];
    if (frame && !rankings.has(frame)) rankings.set(frame, rankReplies(graph, frame.options, frame.state, { transcript: true }));
    const ranked = frame ? rankings.get(frame) : [];
    const relationship = frame && profile ? outcome => romanceOutcome(profile, outcome, frame.state) : null;
    const priority = relationship && goal === "romance" ? outcome => relationship(outcome).priority : undefined;
    const recommended = recommendReplies(ranked, priority);
    const byReply = new Map();
    for (const { index, outcome } of recommended) {
      if (!byReply.has(index)) byReply.set(index, []);
      byReply.get(index).push(outcome);
    }
    const checks = frame ? requirements(frame.state) : [];
    remember(checks);
    for (const reply of ranked) for (const outcome of reply.outcomes) remember(outcome.conditions);
    const incomplete = frames.incomplete || ranked.some(reply => reply.incomplete);
    const replyHead = (reply, index, points = reply.best) => {
      const score = points == null ? "Gain unknown" : (reply.conditional || reply.incomplete ? "Up to " : "") + gain(points);
      return `<div class="kim-reply-head"><button type="button" data-follow="${index}">${esc(replyName(graph, reply.id, index + 1, entered))}</button>
        <span class="kim-gain">${esc(score)}</span>${reply.id === matched ? '<span class="pill">Matched reply</span>' : ""}</div>`;
    };
    const transcript = ids => ids.flatMap(id => {
      const kind = graph.nodes[id][0];
      const wording = lineText(graph, id, entered);
      if (!wording || !["m", "r"].includes(kind)) return [];
      const speaker = kind === "r" ? "You" : graph.transcript?.[id]?.[1] || contact.name;
      return [`<li${kind === "r" ? ' class="kim-player-line"' : ""}><strong>${esc(speaker)}</strong><div>${esc(wording)}</div></li>`];
    });
    current.innerHTML = `<section class="card kim-transcript" aria-label="Conversation transcript"><h2>Transcript</h2>
      <ol>${transcript(frame?.state.visited ?? []).join("")}</ol>
      <div data-path-transcript></div></section>
      <section class="card"><div class="kim-section-head"><h2>${goal === "romance" ? "Romance paths" : "Recommended paths"}</h2>
      <div class="kim-path-actions">${previous.length ? '<button data-back type="button">Previous choice</button>' : ""}</div></div>
      ${frame?.state.gain ? `<p class="muted">${esc(gain(frame.state.gain))} picked up on this route so far.</p>` : ""}
      ${incomplete ? '<p class="callout">Some branches could not be fully compared.</p>' : ""}
      ${ranked.length ? `${liveOrder && followLive ? '<p class="muted">Following the menus read in Warframe.</p>' : ""}
        <ol class="kim-replies">${[...byReply].map(([index]) => `<li${ranked[index].id === matched ? ' class="kim-matched"' : ""}>
          ${replyHead(ranked[index], index, Math.max(...byReply.get(index).map(outcome => outcome.gain)))}<div data-recommended="${index}"></div></li>`).join("")}</ol>
        <details class="kim-all-replies"><summary>Browse all replies</summary><ol class="kim-replies">${ranked.map((reply, index) =>
          `<li${reply.id === matched && !byReply.has(index) ? ' class="kim-matched"' : ""}>${replyHead(reply, index)}
          ${reply.outcomes.length ? `<details data-all-outcomes="${index}"><summary>Show paths for this reply</summary><div></div></details>` : ""}</li>`).join("")}</ol></details>` :
        frame ? "<p>This route ends here.</p>" : ""}</section>`;
    renderTopPath(topPanel, {
      replies: graph.transcript ? topReplyPaths(recommended, priority) : new Map(),
      ranked, graph, contact, entered, goal, relationship, transcript, incomplete,
      history: frame?.state.visited.filter(id => ["m", "r"].includes(graph.nodes[id][0])) ?? [],
      advance, back: previous.length ? goBack : null
    });
    if (!ranked.length) current.parentElement.open = true;
    const readPath = (route, index, opener) => {
      const panel = $("[data-path-transcript]", current);
      const variant = route.variants[index];
      const outcome = relationship?.(variant);
      panel.innerHTML = `<div class="kim-section-head"><h3 tabindex="-1">Through the ending</h3><button type="button" data-close-preview>Close preview</button></div>
        <p><strong>${esc(gain(route.gain))}</strong> ${esc(outcome?.label ?? "")}</p>
        ${conditions(variant.conditions, contact.key)}<ol>${transcript(variant.trace).join("")}</ol>`;
      $("h3", panel).focus();
      $("[data-close-preview]", panel).onclick = () => { panel.replaceChildren(); opener.focus(); };
    };
    for (const [index, outcomes] of byReply) {
      const routes = groupRoutes(outcomes);
      renderRouteList($("[data-recommended='" + index + "']", current), routes, graph, contact.key, entered, relationship, readPath);
    }
    for (const details of current.querySelectorAll("[data-all-outcomes]")) {
      details.ontoggle = () => {
        const container = $("div", details);
        if (!details.open || container.hasChildNodes()) return;
        const { id } = ranked[Number(details.dataset.allOutcomes)];
        const [reply] = rankReplies(graph, [id], frame.state, { allGains: true, transcript: true });
        renderRouteList(container, groupRoutes(reply.outcomes), graph, contact.key, entered, relationship, readPath);
      };
    }
    scenarioHost.innerHTML = `${frames.results.length > 1 ? `<label class="kim-picker">Starting situation <select data-scenario>
        ${frames.results.map(({ state }, n) => {
          const label = requirements(state).map(({ key, label, value }) => key === profile?.dating ?
            (value ? "Already dating " : "Not dating ") + contact.name : key + " " + label).join(", ");
          return `<option value="${n}"${n === scenario ? " selected" : ""}>${esc(label || `Situation ${n + 1}`)}</option>`;
        }).join("")}</select></label>` : ""}
      ${checks.length && frames.results.length > 1 ? `<details class="kim-situation-help"><summary>What unlocks this situation?</summary>${conditions(checks, contact.key)}</details>` : conditions(checks, contact.key)}`;
    const scenarioPicker = $("[data-scenario]", scenarioHost);
    if (scenarioPicker) scenarioPicker.onchange = () => {
      step = { ...step, scenario: Number(scenarioPicker.value) };
      show();
      $("[data-scenario]", scenarioHost)?.focus();
    };
    showAssumptions();
    function focusStep() {
      ($("[data-guide-next]", topPanel) ?? $("[data-back]", current))?.focus();
    }
    function goBack() { step = previous.pop(); show(); focusStep(); }
    function advance(index) {
      const next = takeReply(graph, frame.options, index, frame.state);
      if (followLive) rememberChat(tags.get(picker.value));
      previous.push(step);
      step = { frames: { results: next.flatMap(frame => frame.results), incomplete: next.some(frame => frame.incomplete) } };
      show();
      focusStep();
    }
    $("[data-back]", current)?.addEventListener("click", goBack);
    for (const button of current.querySelectorAll("[data-follow]")) button.onclick = () => advance(Number(button.dataset.follow));
  }

  $("[data-kim-retry]", body).onclick = () => { transcriptStatus = "idle"; refreshChatLabels(); show(); };
  picker.onchange = () => {
    search.value = "";
    matches.replaceChildren();
    lookupVersion++;
    relevant.clear();
    rememberChat(tags.get(picker.value));
    fromStart();
  };
  const goalPicker = $("[data-kim-goal]", body);
  if (goalPicker) goalPicker.onchange = () => {
    goal = goalPicker.value;
    preferredGoal = goal;
    if (!followLive) rememberChat(tags.get(picker.value));
    show();
  };
  const requested = graph.starts.find(([, tag]) => tag === params.get("chat")) ??
    rankedGroups[0]?.[1][0];
  if (followLive && !latestMenu) waitForMenu();
  else if (requested) {
    picker.value = requested[0];
    if (followLive && latestMenu?.contact.key === contact.key) showLiveStep();
    else fromStart();
  } else show();

  $("form", body).onsubmit = async event => {
    event.preventDefault();
    const lines = $("[data-line]", body).value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 10);
    const version = ++lookupVersion;
    results.textContent = "Matching line...";
    try {
      const found = await Promise.all(lines.map(line => matchLine(graph, line)));
      if (version !== lookupVersion || !body.isConnected) return;
      const replyResults = found.filter(result => result.ids.some(id => graph.nodes[id][0] === "r"));
      // When several visible replies are entered, require them to belong to the same menu.
      const matches = (replyResults[0]?.matches ?? found.find(result => result.matches.length)?.matches ?? [])
        .filter(match => replyResults.length < 2 || replyResults.every(result => match.options.some(id => result.ids.includes(id))));
      found.forEach(({ exact, ids }, i) => { if (exact) for (const id of ids) entered.set(id, lines[i]); });
      refreshChatLabels();
      results.innerHTML = matches.length ? `<p class="muted">Found ${matches.length} matching ${matches.length === 1 ? "route" : "routes"}</p>
        <ul class="kim-route-list">${matches.map((match, n) =>
          `<li><button type="button" data-match="${n}">${esc(chatName(match.tag, graph, entered))}</button>
          ${graph.nodes[match.id][0] === "r" ? `<span> ${esc(replyName(graph, match.id, match.options.indexOf(match.id) + 1, entered))}</span>` : ""}
          ${conditions(requirements(match.state), contact.key)}</li>`).join("")}</ul>` :
        "<p>Couldn't match those lines. Try one full English reply or choose the conversation above.</p>";
      for (const button of results.querySelectorAll("[data-match]")) button.onclick = () => {
        const match = matches[Number(button.dataset.match)];
        picker.value = match.start;
        rememberChat(match.tag);
        previous = [];
        const isReply = graph.nodes[match.id][0] === "r";
        step = isReply ? { matched: match.id, frames: { results: [{ options: match.options, state: match.before }] } } :
          { frames: nextStep(graph, graph.nodes[match.id][1], match.state) };
        show();
        current.parentElement.open = true;
        $("[data-follow]", current)?.focus();
      };
    } catch (error) {
      if (version === lookupVersion) results.textContent = "Couldn't look up that line. Choose a conversation above.";
    }
  };
}

function overlayStatus(state) {
  const overlay = state.sources?.kimOverlay;
  if (!overlay) return "Status unavailable";
  if (!overlay.enabled) return "Turn on KIM reply hints in Settings.";
  if (!state.sources.tools?.tesseract) return "Install English OCR in Settings.";
  if (!state.sources.eeLog?.active) return "Waiting for Warframe.";
  if (overlay.readerReady === false) return "The desktop reader isn't connected. Reopen the companion if this persists.";
  return ({
    reading: "Reading a reply menu.",
    changed: "The menu changed or left the foreground during the last scan.",
    read: "Read a menu. Waiting for a confident reply match.",
    "no-replies": "The last scan couldn't read the reply buttons.",
    "ocr-error": "The last screen read failed.",
    matched: "Menu matched. Waiting for the overlay window.",
    rendered: "The overlay drew the last reply."
  })[overlay.lastRead] ?? "Ready. Open a KIM chat with Warframe in front.";
}

export default {
  id: "kim",
  title: "KIM",
  icon: "chat",
  acceptLiveMenu,
  onState(state) {
    const status = $(".kim-page [data-overlay-status]");
    if (status) status.textContent = overlayStatus(state);
  },
  clearLiveMenu() {
    latestMenu = null;
    for (const lines of observedLines.values()) lines.clear();
    if (refreshLive && !refreshLive()) refreshLive = null;
  },
  async render(view, params, app) {
    const index = await data("index");
    const tab = tabs.some(([id]) => id === params.get("tab")) ? params.get("tab") : "dialogue";
    const following = tab === "dialogue" && params.get("seen") === "last";
    const requested = following && latestMenu ? latestMenu.contact.key : params.get("contact") ?? latestMenu?.contact.key;
    const contact = index.contacts.find(entry => entry.key === requested) ?? index.contacts[0];
    const graph = tab !== "gifts" ? await data(contact.key) : null;
    if (!app.active) return;
    if (following && latestMenu && latestMenu.contact.key !== contact.key) {
      location.hash = liveRoute(latestMenu.contact.key, latestMenu.match.tag);
      return;
    }
    const groups = [...new Set(index.contacts.map(entry => entry.group))];
    view.innerHTML = `<div class="page kim-page"><div class="page-head"><h1>KIM</h1>
      <a href="${wiki}" target="_blank" rel="noopener">Warframe Wiki</a></div>
      ${app.state.desktop && app.state.os === "windows" ? `<div class="kim-overlay-status"><strong>In-game hints</strong>
        <span data-overlay-status>${esc(overlayStatus(app.state))}</span><a href="#settings?section=overlays">Overlay settings</a></div>` : ""}
      <div class="kim-layout"><aside class="card kim-contacts"><nav aria-label="KIM contacts">${groups.map(group =>
        `<h2>${esc(group)}</h2><ul>${index.contacts.filter(entry => entry.group === group).map(entry =>
          `<li><a href="${href(entry.key, tab)}"${entry === contact ? ' aria-current="true"' : ""}>${esc(entry.name)}</a></li>`).join("")}</ul>`).join("")}</nav></aside>
      <div class="kim-workspace"><header class="card kim-contact"><div class="kim-section-head"><h2>${esc(contact.name)}</h2>
       <span class="muted">${contact.chats} chats</span></div>
       ${contact.unlock ? `<p>${esc(contact.unlock)}</p>` : ""}
       ${contact.birthday && contact.key !== "MinervaVelemir" ? `<p class="muted">Birthday ${new Date(Date.UTC(1999, 0, contact.birthday)).toLocaleDateString("en", { month: "long", day: "numeric", timeZone: "UTC" })}</p>` :
         contact.key === "MinervaVelemir" ? '<p class="muted">Birthdays: March 15 (Minerva), December 21 (Velimir).</p>' : ""}
       ${contact.key === "Marie" || contact.key === "Lyon" ? '<p class="muted">Some chats offer a sensitive-topic skip that preserves Chemistry.</p>' : ""}
       ${contact.group !== "Other" && graph?.ranks.length ? `<details class="kim-ranks"><summary>Chemistry ranks</summary>
       <table class="kim-grid"><thead><tr><th scope="col">Rank</th><th scope="col">Chemistry</th><th scope="col">Chats</th></tr></thead>
       <tbody>${graph.ranks.map(([chemistry, chats], i) => `<tr><th scope="row">${ranks[i + 1]}</th><td>${chemistry}</td><td>${i >= 5 && (contact.key === "Marie" || contact.key === "Roathe") ? "20-21" : chats}</td></tr>`).join("")}</tbody></table>
       <p class="muted">Some ranks also need story progress or specific choices.</p></details>` : ""}</header>
      <nav class="section-nav" aria-label="KIM views">${tabs.map(([id, name]) =>
        `<a href="${href(contact.key, id)}"${id === tab ? ' aria-current="page"' : ""}>${name}</a>`).join("")}</nav>
      <div data-kim-body></div>
      <footer class="kim-sources muted">Story spoilers. Guide state is manual.
        <a href="https://github.com/Sainan/warframe-kim-dialogues/tree/${esc(index.revision)}" target="_blank" rel="noopener">Dialogue snapshot</a>
        <a href="${wiki}/${encodeURIComponent(contactPage[contact.key] ?? contact.key)}" target="_blank" rel="noopener">Character wiki</a>
        <a href="${wiki}/Fables_%26_Frontiers" target="_blank" rel="noopener">Fables &amp; Frontiers</a></footer>
      </div></div></div>`;
    const body = $("[data-kim-body]", view);
    if (tab === "gifts") renderGifts(body, contact);
    else if (tab === "unlocks") await renderUnlocks(body, index, contact, graph, params, () => app.active && body.isConnected);
    else renderDialogue(body, index, graph, contact, params, app);
  }
};
