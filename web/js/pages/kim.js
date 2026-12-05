import { $, api, esc, fmt } from "../lib.js";
import { emptyState, flagRoutes, giftOrder, groupRoutes, matchLine, matchScreenshot, nextStep, prepareGraph, rankReplies, recommendReplies, requirements, takeReply } from "../kim-guide.mjs";

const wiki = "https://wiki.warframe.com/w/Kinemantik_Instant_Messenger";
const tabs = [["dialogue", "Dialogue"], ["gifts", "Gifts"], ["unlocks", "Unlocks"]];
const downloads = new Map();
const titles = {
  EleanorRank5Convo1: "A conversation about death",
  EleanorRank5Convo2: "What happened to Christopher",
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
const gain = n => `${n >= 0 ? "+" : ""}${n} Chemistry`;
const href = (contact, tab, extra = {}) => esc("#kim?" + new URLSearchParams({ contact, tab, ...extra }));

function data(name) {
  if (!downloads.has(name)) downloads.set(name, fetch(`/data/kim/${encodeURIComponent(name)}.json`)
    .then(response => {
      if (!response.ok) throw new Error("Couldn't load the KIM guide.");
      return response.json();
    }).then(value => name === "index" ? value : prepareGraph(value))
    .catch(error => { downloads.delete(name); throw error; }));
  return downloads.get(name);
}

function chatName(tag) {
  const rank = /Rank(\d+)Convo(\d+)/.exec(tag);
  if (rank) {
    const position = `${ranks[Number(rank[1])] ?? "Rank " + rank[1]} - Chat ${rank[2]}`;
    return titles[tag] ? position + " - " + titles[tag] : position;
  }
  return tag.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([a-z])(\d)/gi, "$1 $2");
}

function conditions(list, contact) {
  return list.length ? `<ul class="kim-conditions">${list.map(({ key, label, value }) =>
    `<li><a href="${href(contact, "unlocks", { flag: key, value: String(value) })}" title="See how this condition changes">${esc(key)}</a><span>${esc(label)}</span></li>`).join("")}</ul>` : "";
}

function effectLine([kind, key, value], contact) {
  if (kind === "q") {
    return key.length ? key.map(([who, tag]) =>
      `<a href="${href(who, "dialogue", { chat: tag })}">Follow-up: ${esc(chatName(tag))}</a>`).join(", ") :
      `Special completion (${esc(value)})`;
  }
  if (kind === "u") return `Game action: ${esc(key)}`;
  const state = kind === "=" ? "Sets" : kind === "!" ? "Clears" : `${value > 0 ? "+" : ""}${value} to`;
  const warning = kind === "=" && /NoDate$/.test(key) ? ' <span class="pill vaulted">Dating blocked</span>' : "";
  return `${state} <a href="${href(contact, "unlocks", { flag: key, value: kind === "#" ? "counter" : String(kind === "=") })}">${esc(key)}</a>${warning}`;
}

function replyName(graph, id, n, entered = new Map()) {
  const position = graph.nodes[id][0] === "r" ? `Reply ${n}` : `Path ${n}`;
  const supplied = entered.get(id) ?? graph.replyNotes?.[id];
  if (supplied) return position + " - " + supplied;
  const subjects = graph.topics[id] ?? [];
  const [words, form] = graph.clues?.[id] ?? [];
  const labels = [...subjects];
  if (form === 2) labels.push("ends chat");
  if (form === 1) labels.push("question");
  if (words) labels.push(`${words} ${words === 1 ? "word" : "words"}`);
  return labels.length ? position + " - " + labels.join(", ") : position;
}

const pathLabel = (graph, steps) => steps.map(({ id, number }) => replyName(graph, id, number)).join(" / ");

function renderRoute(group, graph, contact, entered) {
  const formatVariant = variant => {
    const checks = conditions(variant.conditions, contact);
    const effects = variant.effects.length ? `<ul class="kim-effects">${variant.effects.map(effect => `<li>${effectLine(effect, contact)}</li>`).join("")}</ul>` : "";
    return checks || effects ? checks + effects : '<p class="muted">No extra conditions.</p>';
  };
  const [first, ...alternatives] = group.variants;
  return `<li data-kim-route><div class="kim-route-heading"><strong>${esc(gain(group.gain))}</strong>
    <span class="muted">${group.steps.length ? "Then choose" : "Chat ends here"}</span></div>
    ${group.steps.length ? `<ol class="kim-path-steps">${group.steps.map(({ id, number }) =>
      `<li>${esc(replyName(graph, id, number, entered))}</li>`).join("")}</ol>` : ""}
    ${formatVariant(first)}
    ${alternatives.length ? `<details><summary>${alternatives.length} more ${alternatives.length === 1 ? "way" : "ways"} to take this path</summary>
    <ul class="kim-route-list">${alternatives.map(variant => `<li>${formatVariant(variant)}</li>`).join("")}</ul></details>` : ""}</li>`;
}

function renderRouteList(container, routes, graph, contact, entered) {
  const pageSize = 8;
  let page = 0;
  function draw() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, routes.length);
    container.innerHTML = `<ol class="kim-walkthrough">${routes.slice(start, end).map(group => renderRoute(group, graph, contact, entered)).join("")}</ol>
    ${routes.length > pageSize ? `<div class="kim-pager"><button type="button" data-route-page="-1"${page ? "" : " disabled"}>Previous paths</button>
    <span role="status">${start + 1}-${end} of ${fmt(routes.length)} paths</span>
    <button type="button" data-route-page="1"${end === routes.length ? " disabled" : ""}>More paths</button></div>` : ""}`;
    for (const button of container.querySelectorAll("[data-route-page]")) button.onclick = () => {
      page += Number(button.dataset.routePage);
      draw();
      const next = $("[data-route-page='" + button.dataset.routePage + "']", container);
      (next.disabled ? container.querySelector("[data-route-page]:not(:disabled)") : next)?.focus();
    };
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
      const title = key === contact.key ? chatName(tag) : owner + " / " + chatName(tag);
      return `<li><div class="kim-section-head"><h4>${esc(title)}</h4><a href="${href(key, "dialogue", { chat: tag })}">Open chat</a></div>
        <details><summary>${rows.length} ${rows.length === 1 ? "route" : "routes"}</summary><ul class="kim-route-list">
        ${rows.map(row => `<li>
        ${row.effect[0] === "#" ? `<span class="pill">${esc(row.effect[3] > 0 ? "+" + row.effect[3] : row.effect[3])}</span>` : ""}
        <p>${row.state.choices.length ? esc(pathLabel(source, row.state.choices)) : "This happens as the chat proceeds."}</p>
        ${conditions(requirements(row.state), key)}</li>`).join("")}</ul></details></li>`;
    });
  });
  $("[data-unlock-results]", body).innerHTML = `<h3>${esc(selected)}</h3>${Object.hasOwn(hints, selected) ? `<p>${esc(hints[selected])}</p>` : ""}
    ${value === "false" ? '<p class="muted">A false flag can also mean you never triggered it. These routes explicitly clear it.</p>' : ""}
    ${sections.length ? `<ul class="kim-route-list kim-unlock-chats">${sections.join("")}</ul>` : '<p class="muted">No dialogue route in this snapshot sets that value. It may come from a quest, an in-person interaction, or another game system.</p>'}`;
}

function renderDialogue(body, graph, contact, params) {
  const starts = [...graph.starts].sort((a, b) => a[1].localeCompare(b[1], "en", { numeric: true }));
  const entered = new Map();
  const assumptions = new Map();
  const relevant = new Map();
  let step = null, previous = [], lookupVersion = 0;
  body.innerHTML = `<section class="card kim-dialogue"><div class="kim-section-head"><h2>Find your dialogue</h2>
    <a href="https://browse.wf/kim-convo-locator" target="_blank" rel="noopener">Full-text locator</a></div>
    <label class="kim-picker kim-screenshot">Read a screenshot <input type="file" data-kim-screenshot accept=".png,.jpg,.jpeg" aria-describedby="kim-screenshot-note"></label>
    <p id="kim-screenshot-note" class="muted">Choose an English KIM screenshot with all replies visible.</p>
    <div data-kim-screenshot-result aria-live="polite"></div>
    <label class="kim-picker">Conversation <select data-chat><option value="">Choose a conversation</option>
    ${starts.map(([id, tag]) => `<option value="${id}">${esc(chatName(tag))}</option>`).join("")}</select></label>
    <details class="kim-find-line"><summary>Find where I am from one line</summary>
    <form class="kim-controls"><label>English chat or reply text <textarea data-line rows="2" maxlength="4000" placeholder="Full line or first four words" aria-describedby="kim-lookup-note" required></textarea></label>
    <button type="submit">Find replies</button></form>
    <p id="kim-lookup-note" class="muted">You can enter one line to jump into a chat. Enter several on separate lines to match replies by their wording.</p>
    <div data-line-results aria-live="polite"></div></details>
    <details data-assumptions hidden><summary>Your conditions</summary><div data-assumption-fields></div>
    <button type="button" data-apply-conditions>Compare from start</button></details></section>
    <div data-dialogue-step></div>`;
  const picker = $("[data-chat]", body);
  const screenshot = $("[data-kim-screenshot]", body);
  const screenshotResult = $("[data-kim-screenshot-result]", body);
  const results = $("[data-line-results]", body);
  const current = $("[data-dialogue-step]", body);
  const inputs = $("[data-assumptions]", body);

  function rememberChat(tag) {
    const route = new URLSearchParams({ contact: contact.key, tab: "dialogue" });
    if (tag) route.set("chat", tag);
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
    assumptions.clear();
    for (const input of inputs.querySelectorAll("[data-condition]")) {
      if (!input.value || !input.validity.valid) continue;
      assumptions.set(input.dataset.condition, input.type === "number" ? Number(input.value) : input.value === "true");
    }
    fromStart();
  };

  function show() {
    if (!step) { current.replaceChildren(); showAssumptions(); return; }
    const { frames, matched, screenshotOrder, scenario = 0 } = step;
    const frame = frames.results[scenario];
    const ranked = frame ? rankReplies(graph, frame.options, frame.state) : [];
    const recommended = recommendReplies(ranked);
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
    current.innerHTML = `<section class="card"><div class="kim-section-head"><h2>Recommended paths</h2>
      <div class="kim-path-actions">${previous.length ? '<button data-back type="button">Previous choice</button>' : ""}
      ${screenshotOrder || previous.some(choice => choice.screenshotOrder) ? '<button data-read-next type="button">Read next screenshot</button>' : ""}</div></div>
      ${frames.results.length > 1 ? `<label class="kim-picker">Starting situation <select data-scenario>
        ${frames.results.map(({ state }, n) => {
          const label = requirements(state).map(({ key, label }) => key + " " + label).join(", ");
          return `<option value="${n}"${n === scenario ? " selected" : ""}>${esc(label || `Situation ${n + 1}`)}</option>`;
        }).join("")}</select></label>` : ""}
      ${checks.length ? conditions(checks, contact.key) : ""}
      ${frame?.state.gain ? `<p class="muted">${esc(gain(frame.state.gain))} picked up on this route so far.</p>` : ""}
      ${incomplete ? '<p class="callout">Some branches could not be fully compared.</p>' : ""}
      ${ranked.length ? `<p class="muted">${screenshotOrder ? "Replies at this step use your screenshot's order." :
        "Pick a reply, then use its follow-ups below. Match the clues to your game if reply order differs."}</p>
        <ol class="kim-replies">${[...byReply].map(([index]) => `<li${ranked[index].id === matched ? ' class="kim-matched"' : ""}>
          ${replyHead(ranked[index], index, byReply.get(index)[0].gain)}<div data-recommended="${index}"></div></li>`).join("")}</ol>
        <details class="kim-all-replies"><summary>Compare all replies</summary><ol class="kim-replies">${ranked.map((reply, index) =>
          `<li${reply.id === matched && !byReply.has(index) ? ' class="kim-matched"' : ""}>${replyHead(reply, index)}
          ${reply.outcomes.length ? `<details data-all-outcomes="${index}"><summary>Show paths for this reply</summary><div></div></details>` : ""}</li>`).join("")}</ol></details>` :
        frame ? "<p>This route ends here.</p>" : ""}</section>`;
    for (const [index, outcomes] of byReply)
      renderRouteList($("[data-recommended='" + index + "']", current), groupRoutes(outcomes), graph, contact.key, entered);
    for (const details of current.querySelectorAll("[data-all-outcomes]")) {
      details.ontoggle = () => {
        const container = $("div", details);
        if (details.open && !container.hasChildNodes())
          renderRouteList(container, groupRoutes(ranked[Number(details.dataset.allOutcomes)].outcomes), graph, contact.key, entered);
      };
    }
    const scenarioPicker = $("[data-scenario]", current);
    if (scenarioPicker) scenarioPicker.onchange = () => {
      step = { ...step, scenario: Number(scenarioPicker.value) };
      show();
      $("[data-scenario]", current)?.focus();
    };
    showAssumptions();
    $("[data-read-next]", current)?.addEventListener("click", () => screenshot.click());
    $("[data-back]", current)?.addEventListener("click", () => { step = previous.pop(); show(); $("[data-follow]", current)?.focus(); });
    for (const button of current.querySelectorAll("[data-follow]")) button.onclick = () => {
      const next = takeReply(graph, frame.options, Number(button.dataset.follow), frame.state);
      previous.push(step);
      step = { frames: { results: next.flatMap(frame => frame.results), incomplete: next.some(frame => frame.incomplete) } };
      show();
      ($("[data-follow]", current) ?? $("[data-back]", current))?.focus();
    };
  }

  picker.onchange = () => {
    lookupVersion++;
    screenshotResult.replaceChildren();
    relevant.clear();
    rememberChat(starts.find(([id]) => String(id) === picker.value)?.[1]);
    fromStart();
  };
  const requested = graph.starts.find(([, tag]) => tag === params.get("chat"));
  if (requested) { picker.value = requested[0]; fromStart(); }

  screenshot.onchange = async () => {
    const file = screenshot.files[0];
    if (!file) return;
    screenshot.value = "";
    if (file.size > 10 * 1024 * 1024) { screenshotResult.textContent = "Choose a PNG or JPEG up to 10 MB."; return; }
    const version = ++lookupVersion;
    const active = () => version === lookupVersion && body.isConnected;
    screenshot.disabled = true;
    screenshotResult.textContent = "Reading screenshot...";
    step = null;
    previous = [];
    show();
    try {
      const image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",", 2)[1]);
        reader.onerror = () => reject(new Error("Couldn't open that screenshot."));
        reader.readAsDataURL(file);
      });
      if (!active()) return;
      const lines = await api("kim/scan", { image });
      if (!active()) return;
      const matches = await matchScreenshot(graph, lines);
      if (!active()) return;
      function open(match) {
        picker.value = match.start;
        rememberChat(match.tag);
        entered.clear();
        for (const [id, text] of match.captions) entered.set(id, text);
        relevant.clear();
        step = { frames: { results: match.results }, screenshotOrder: true };
        screenshotResult.textContent = "Matched " + chatName(match.tag) + ".";
        show();
        $("[data-follow]", current)?.focus();
      }
      if (matches.length === 1) open(matches[0]);
      else if (matches.length) {
        screenshotResult.innerHTML = `<p>Those replies appear in more than one chat. Choose the one you're in.</p>
          <ul class="kim-route-list">${matches.map((match, index) =>
            `<li><button type="button" data-screen-match="${index}">${esc(chatName(match.tag))}</button></li>`).join("")}</ul>`;
        for (const button of screenshotResult.querySelectorAll("[data-screen-match]"))
          button.onclick = () => open(matches[Number(button.dataset.screenMatch)]);
      } else screenshotResult.textContent = "Couldn't match all the replies for this contact. Check the contact and try a clearer screenshot.";
    } catch (error) {
      if (!active()) return;
      screenshotResult.textContent = error.message;
      if (error.message.startsWith("Install OCR")) screenshotResult.insertAdjacentHTML("beforeend", ' <a href="#settings">Open Settings</a>');
    } finally { screenshot.disabled = false; }
  };

  $("form", body).onsubmit = async event => {
    event.preventDefault();
    const lines = $("[data-line]", body).value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 10);
    const version = ++lookupVersion;
    screenshotResult.replaceChildren();
    results.textContent = "Matching line...";
    try {
      const found = await Promise.all(lines.map(line => matchLine(graph, line)));
      if (version !== lookupVersion || !body.isConnected) return;
      const replyResults = found.filter(result => result.ids.some(id => graph.nodes[id][0] === "r"));
      // When several visible replies are entered, require them to belong to the same menu.
      const matches = (replyResults[0]?.matches ?? found.find(result => result.matches.length)?.matches ?? [])
        .filter(match => replyResults.length < 2 || replyResults.every(result => match.options.some(id => result.ids.includes(id))));
      found.forEach(({ exact, ids }, i) => { if (exact) for (const id of ids) entered.set(id, lines[i]); });
      results.innerHTML = matches.length ? `<p class="muted">Found ${matches.length} matching ${matches.length === 1 ? "route" : "routes"}</p>
        <ul class="kim-route-list">${matches.map((match, n) =>
          `<li><button type="button" data-match="${n}">${esc(chatName(match.tag))}</button>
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
        $("[data-follow]", current)?.focus();
      };
    } catch (error) {
      if (version === lookupVersion) results.textContent = "Couldn't look up that line. Choose a conversation above.";
    }
  };
}

export default {
  id: "kim",
  title: "KIM",
  icon: "chat",
  async render(view, params, app) {
    const index = await data("index");
    const contact = index.contacts.find(entry => entry.key === params.get("contact")) ?? index.contacts[0];
    const tab = tabs.some(([id]) => id === params.get("tab")) ? params.get("tab") : "dialogue";
    const graph = tab !== "gifts" ? await data(contact.key) : null;
    if (!app.active) return;
    const groups = [...new Set(index.contacts.map(entry => entry.group))];
    view.innerHTML = `<div class="page kim-page"><div class="page-head"><h1>KIM</h1>
      <a href="${wiki}" target="_blank" rel="noopener">Warframe Wiki</a></div>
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
    else renderDialogue(body, graph, contact, params);
  }
};
