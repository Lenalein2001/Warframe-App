// Runs only in the disposable browser from navigation.test.py.
const $ = selector => document.querySelector(selector);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixtures = await fetch("/fixture.json").then(r => r.json());
let owner = "Alpha", catalogReady = true, catalogError = null, offline = false, checks = 0, hold, requested, release;
const issues = [];
function chromaTask(key) {
  const root = "/Lotus/Types/Recipes/WarframeRecipes/";
  const ingredient = { uid: root + "SarynSystemsComponent", name: "Saryn Systems", count: 1, have: 0, component: true };
  const costs = [{ name: "Alloy Plate", count: 150, have: 1000 }, { name: "Neural Sensors", count: 1, have: 4 }];
  const recipe = (id, name, blueprints, ingredients) => ({
    uid: root + id + "Component", name, have: blueprints, need: 1, toCollect: 1 - blueprints, builds: 1, crafting: 0,
    recipe: { result: root + id + "Component", stock: { built: 0, queued: 0, blueprints },
      credits: 15000, seconds: 43200, quantity: 1, ingredients }
  });
  return { accountKey: key, uid: "/Chroma", kind: "item", name: "Chroma", state: "missing", sub: "Warframes",
    onBoard: true, inventoryKnown: true, note: "Get the Volt Neuroptics blueprint",
    item: { name: "Chroma", recipesAvailable: true, parts: [
      { uid: root + "ChromaBlueprint", name: "Chroma Blueprint", have: 1, need: 1 },
      recipe("ChromaSystems", "Chroma Systems", 1, [ingredient]),
      recipe("VOLTHelmet", "Volt Neuroptics", 0, costs)
    ] },
    materials: [{ ...ingredient, forParts: ["Chroma Systems"] }, ...costs], credits: { have: 65000, need: 55000 } };
}

const hudChoices = new Map(["Alpha", "Beta"].map(key => [key, {
  accountKey: key, revision: 1, mode: "all", keys: [],
  goals: ["Forma", "Orokin Cell", "Argon Crystal", "Plastids", "Tellurium"].map(name => ({ key: key + "/" + name, name: key + " " + name }))
}]));
let rejectNextSetting = false;
const restartRequests = [];
let rejectRestart = true;
let ownedCells = 4;
let cellsOwner;
let unavailableQueue, emptyQueue;
let uncoveredGoals;
let accountWithoutMastery;
let accountWithoutRelics;
let pendingRelicPick = false;
let missingFoundrySync = false;
let accountWithoutTrade;
const kimReplies = ["Always here for you. What's on your mind?", "Can't chat right now, sorry. [End.]"];
const marieMenu = ["Bonjour ! I have to tell you the silliest thing.", "Oh? What happened?", "[End.]"];
const replyMenu = () => kimReplies.toReversed().map((text, i) => ({ text, bullet: 10, x: 30, y: 80 + i * 40, height: 20 }));
const kimOpening = "A fixture opening with <plain text>.";
const kimFollowUp = "Here is my full follow-up & why.";
let receiveDesktop;
let kimAdvice;
let transcriptAttempts = 0;
const fixtureLines = {};
const courtship = ["Stay a while?", "Tell me about the mission.", "I feel the same way.", "See you tomorrow."];
Object.assign(window.external, {
  receiveMessage: callback => { receiveDesktop = callback; },
  sendMessage: () => {}
});
const fissureEnds = Date.now() / 1000 + 1800;
function rotationFixture() {
  return { available: true, fissures: [
    { id: "hepit", tier: "Lith", node: "Hepit (Void)", mission: "Capture", minLevel: 10, maxLevel: 15, levelSource: "node", enemy: "Orokin", expiry: fissureEnds, eras: ["Lith"], watch: "Lith|Capture|normal" },
    { id: "lua", tier: "Omnia", node: "Circulus (Lua)", mission: "Survival", enemy: "Orokin", hard: true, expiry: fissureEnds + 300, eras: ["Lith","Meso","Neo","Axi"], watch: "Omnia|Survival|steel" },
    { id: "kuva", tier: "Requiem", node: "Taveuni (Kuva Fortress)", mission: "Survival", enemy: "Grineer", expiry: fissureEnds + 600, eras: ["Requiem"], watch: "Requiem|Survival|normal" }
  ] };
}
window.addEventListener("error", e => { if (e.message) issues.push(e.message); });
window.addEventListener("unhandledrejection", e => issues.push(String(e.reason)));

function check(value, message) {
  if (!value) throw new Error(message);
  checks++;
}
async function until(fn, description) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (fn()) return;
    await pause(5);
  }
  throw new Error(description + " | " + $("#view").innerText.slice(0, 180) + " | " + issues.join(", "));
}
function holdNext(route) {
  hold = route;
  requested = new Promise(resolve => { holdNext.started = resolve; });
}
const requestPage = window.fetch.bind(window);
async function kimFingerprint(text) {
  const { normalizeLine } = await import("/js/kim-guide.mjs");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeLine(text).join(" ")));
  return Array.from(new Uint8Array(digest, 0, 10), x => x.toString(16).padStart(2, "0")).join("");
}
window.fetch = async (path, options = {}) => {
  if (path === "/data/kim/index.json") {
    const index = await requestPage(path).then(r => r.json());
    index.flags.EarlierPromise = ["Eleanor"];
    return Response.json(index);
  }
  if (path === "/data/kim/Eleanor.json") {
    const graph = await requestPage(path).then(response => response.json());
    const { dialogueOpeners } = await import("/js/kim-guide.mjs");
    const [start] = graph.starts.find(([, tag]) => tag === "EleanorRank5Convo8");
    const [opening] = dialogueOpeners(graph, start);
    const [romanceStart] = graph.starts.find(([, tag]) => tag === "EleanorRank5Convo3");
    const { nextStep, rankReplies, groupRoutes } = await import("/js/kim-guide.mjs");
    for (const { state, options } of nextStep(graph, [romanceStart]).results) {
      for (const reply of rankReplies(graph, options, state, { transcript: true })) {
        for (const route of groupRoutes(reply.outcomes)) for (const variant of route.variants) {
          for (const id of variant.trace) fixtureLines[id] ??= ["Dialogue line " + id, null];
        }
      }
      for (const id of [...state.visited, ...options]) {
        if (graph.nodes[id][0] === "m") fixtureLines[id] = ["Fixture <opening>", "Salem"];
        if (graph.nodes[id][0] === "r") fixtureLines[id] = ["Complete fixture reply " + id, null];
      }
    }
    const [follow] = Object.entries(graph.replyNotes).find(([, note]) => note === "Reassure her about loving Christopher");
    for (const [id, text] of [[opening, kimOpening], [follow, kimFollowUp]]) {
      fixtureLines[id] = [text, null];
      graph.lookup[id] = [await kimFingerprint(text)];
    }
    const n = graph.nodes.length;
    graph.starts.push([n, "FixtureEarlier"], [n + 4, "FixtureRomance"]);
    graph.nodes.push(["s", [n + 1]], ["r", [n + 2]], ["=", [n + 3], "EarlierPromise"], ["e"],
      ["s", [n + 5, n + 6]], ["r", [n + 7]], ["r", [n + 8]], ["?", [n + 9, n + 10], [n + 3], "EarlierPromise"],
      ["+", [n + 3], 40], ["r", [n + 11]], ["r", [n + 3]], ["=", [n + 3], "EleanorDating"]);
    for (const [offset, word] of [[1, "I promise to come back."], [5, courtship[0]], [6, courtship[1]], [9, courtship[2]], [10, courtship[3]]]) {
      fixtureLines[n + offset] = [word, null];
      graph.lookup[n + offset] = [await kimFingerprint(word)];
    }
    return Response.json(graph);
  }
  if (path.startsWith("/data/kim/")) return requestPage(path, options);
  const route = path.replace(/^\/api\//, "").split("?")[0];
  const key = owner;
  if (hold === (options.method === "POST" ? "POST " + route : route)) {
    hold = null;
    holdNext.started();
    await new Promise(resolve => { release = resolve; });
  }
  if (options.method === "POST") {
    if (route === "kim/transcript") {
      const { contact } = JSON.parse(options.body);
      if (contact !== "Eleanor") {
        const graph = await requestPage("/data/kim/" + contact + ".json").then(r => r.json());
        const lines = Object.fromEntries(Object.keys(graph.lookup).map(id => [id, [contact + " opening " + id, null]]));
        if (contact === "Marie") {
          for (const text of marieMenu) {
            const hash = await kimFingerprint(text);
            for (const [id, [key]] of Object.entries(graph.lookup)) if (key === hash) lines[id] = [text, null];
          }
        }
        return Response.json(lines);
      }
      transcriptAttempts++;
      return transcriptAttempts === 1 ? Response.json({ error: "Offline" }, { status: 503 }) : Response.json(fixtureLines);
    }
    if (route === "kim/menu") {
      const { id } = JSON.parse(options.body);
      if (id === "marie-ending") return Response.json(marieMenu
        .map((text, i) => ({ text, bullet: i === 1 ? 10 : null, x: 30, y: 40 + i * 36, height: 18 })));
      if (id.startsWith("court-")) return Response.json((id === "court-next" ? courtship.slice(2) : courtship.slice(0, 2)).toReversed()
        .map((text, i) => ({ text, bullet: 10, x: 30, y: 80 + i * 40, height: 20 })));
      if (id === "sample") return Response.json(replyMenu());
      if (id === "sample-opening") return Response.json([{ text: kimOpening, bullet: null, x: 30, y: 25, height: 20 }, ...replyMenu()]);
      if (id === "sample-new-menu") return Response.json(replyMenu().reverse().map((row, i) => ({ ...row, y: 80 + i * 40 })));
      return Response.json([]);
    }
    if (route === "kim/hint") {
      kimAdvice = JSON.parse(options.body);
      return Response.json({});
    }
    if (route === "update/restart") {
      restartRequests.push(JSON.parse(options.body));
      if (rejectRestart) return Response.json({ error: "Fixture could not start the update" }, { status: 400 });
      return Response.json({ ok: true });
    }
    if (route === "settings") {
      const patch = JSON.parse(options.body);
      if (!Object.keys(patch).every(k => ["ui_theme", "ui_layout", "reward_overlay_style", "reward_owner_hints", "reward_highlight", "overlay_position", "farming_overlay_enabled", "farming_overlay_anchor", "farming_overlay_display", "fissure_watch", "fissure_filter", "notify_fissures"].includes(k))) throw Error("Unexpected setting");
      if (rejectNextSetting) { rejectNextSetting = false; return Response.json({ error: "Fixture refused change" }, { status: 400 }); }
      Object.assign(fixtures.settings, patch);
      return Response.json({ ok: true });
    }
    if (route === "farming/hud") {
      const patch = JSON.parse(options.body), model = hudChoices.get(owner);
      if (patch.accountKey !== owner || patch.revision !== model.revision) return Response.json({ error: "Stale selection" }, { status: 400 });
      Object.assign(model, { mode: patch.mode, keys: patch.keys, revision: model.revision + 1 });
      return Response.json(model);
    }
    if (route !== "account/switch") throw Error("Unexpected write " + route);
    owner = JSON.parse(options.body).key;
    for (const model of hudChoices.values()) model.revision++;
    return Response.json({ ok: true });
  }
  if (offline) throw Error("Fixture disconnected");
  let data = structuredClone(fixtures[route]);
  if (route === "state") {
    data.ready = catalogReady; data.dataError = catalogError;
    Object.assign(data.sources.inventory, { source: "fixture", imported: Date.now() / 1000 - 90 });
    if (key === accountWithoutTrade) Object.assign(data.sources.inventory, { source: null, imported: null, synced: null, pending: 2 });
    data.appearance = { theme: fixtures.settings.ui_theme, layout: fixtures.settings.ui_layout };
    data.account = { ...data.account, key, name: key };
    const known = key !== accountWithoutMastery;
    Object.assign(data, { mastered: known ? 1 : 0, total: 3, masteryRank: known ? 3 : null,
      currencies: known ? { credits: 138000, endo: 1600 } : {} });
    Object.assign(data.mastery, { known, points: known ? 4400 : 0, possible: 9000, total: known ? 4400 : 0,
      byCategory: [{ category: "Primary", mastered: known ? 1 : 0, total: 3 }] });
    if (!known) Object.assign(data.sources.inventory, { source: null, imported: null, baseline: 0 });
    data.accounts = ["Alpha", "Beta"].map(k => ({ key: k, name: k, active: key === k, masteryRank: k === accountWithoutMastery ? null : 3 }));
  } else if (route === "farming/hud") data = structuredClone(hudChoices.get(key));
  else if (route === "tasks/relics") {
    const part = { uid: "/Grip", name: "Paris Prime Grip", need: 1, goals: ["Paris Prime"] };
    data = { accountKey: key, status: "ready", parts: [part], foundryKnown: true, runs: [
      { name: "Lith T1", refinement: "Radiant", chance: 10, owned: 2, parts: [part] },
      { name: "Meso B2", refinement: "Intact", chance: 2, owned: 1, parts: [part] }
    ] };
  }
  else if (route === "fissures/rotation") data = rotationFixture();
  else if (route === "syndicate") data = { accountKey: key, name: "Faction for " + key };
  else if (route === "task" && new URL(path, location.origin).searchParams.get("uid") === "/Chroma") data = chromaTask(key);
  else if (route === "task") data = { accountKey: key, name: "Orokin Cell", uid: "/Cell", kind: "resource", state: "missing",
    target: 4, onBoard: true, held: { count: 0, known: false }, drops: [] };
  else if (route === "item") {
    data = { kind: "drop", key: "test", name: "Detail for " + key, drops: [], accountKey: key };
    const id = new URL(path, location.origin).searchParams.get("key");
    if (id === "fixture-rifle") data = { accountKey: key, key: id, uid: id, kind: "item", name: "Braton Prime",
      rank: 12, maxRank: 30, points: 1200, maxPoints: 3000, status: "leveling", category: "Primary", isPrime: true,
      setPrice: 17, resources: [], requires: [], drops: [], build: { pending: false }, task: { uid: id, onBoard: true },
      parts: ["Blueprint", "Barrel", "Receiver", "Stock"].map((name, i) => ({ uid: "fixture-part", name: "Braton Prime " + name,
        exactHeld: i === 1 ? 1 : 0, have: i === 1 ? 2 : 0, need: 1, price: 3, ducats: 15, relics: [] })) };
    if (id === "fixture-part") data = { accountKey: key, key: id, uid: id, kind: "part", name: "Braton Prime Barrel",
      exactHeld: null, have: 0, needed: 1, craftingCountKnown: false, recipesAvailable: true, usedIn: [], relics: [] };
    if (id === "fixture-relic" || id === "Lith T1") data = { accountKey: key, key: id, kind: "relic", name: "Lith T1", era: "Lith",
      uids: { Intact: "a", Exceptional: "b", Flawless: "c", Radiant: "d" }, counts: { Intact: 2, Exceptional: 0, Flawless: null, Radiant: null },
      total: null, rewards: [], ev: {}, drops: [{item:"Lith T1 Relic",location:"Void / Hepit",mode:"Capture",rotation:"A",chance:12.5}] };
  } else if (route === "find") data = [];
  else if (!data) throw Error("Unexpected read " + route);
  if ("accountKey" in data) data.accountKey = key;
  if (route === "relics/guide") {
    const known = key !== accountWithoutRelics;
    data.inventoryKnown = known;
    data.pending = pendingRelicPick ? 1 : 0;
    data.frames = [
      { name: "Caliban Prime", parts: [{ uid: "chassis", name: "Caliban Prime Chassis Blueprint", perSet: 1, missing: known ? 1 : null }, { uid: "main", name: "Caliban Prime Blueprint", missing: known ? 0 : null }] },
      { name: "Lavos Prime", parts: [{ uid: "lavos", name: "Lavos Prime Blueprint", missing: known ? 1 : null }] },
      { name: "Nova Prime", parts: [{ uid: "nova", name: "Nova Prime Systems Blueprint", missing: known ? 1 : null }] }
    ];
    data.rotation = rotationFixture();
    data.coverage = { available: 2, total: 11 };
    const rows = ["Lith T1","Meso B2","Requiem I"].map((name,i) => ({ name, era: name.split(" ")[0],
      ev: i ? {} : { Radiant: 9, Intact: 5 }, counts: known && i < 2 ? (i ? { Exceptional: 3, Flawless: 1 } : { Intact: 2, Radiant: 1 }) : {},
      needsCount: known && !i ? 1 : null, vaulted: i === 2, sourceCount: i === 2 ? 0 : 2,
      source: i === 2 ? null : { location: i ? "Jupiter / Io" : "Void / Hepit", mode: i ? "Defense" : "Capture", rotation: "A", chance: 12.5 },
      rewards: [{ name: "Paris Prime Grip", rarity: "Rare", held: known ? 1 : null }] }));
    rows[0].rewards.push({ name: "Caliban Prime Chassis Blueprint", uid: "chassis", rarity: "Common", chance: { Intact: 25.33, Exceptional: 23.33, Flawless: 20, Radiant: 16.67 } },
      { name: "Lavos Prime Blueprint", uid: "lavos", rarity: "Rare", chance: { Intact: 2, Radiant: 10 } });
    rows[1].rewards.push({ name: "Caliban Prime Blueprint", uid: "main", rarity: "Rare", chance: { Intact: 2, Exceptional: 4, Flawless: 6, Radiant: 10 } });
    rows.push({ name: "Neo N1", era: "Neo", vaulted: true, ev: {}, counts: {}, rewards: [{ name: "Nova Prime Systems Blueprint", uid: "nova", rarity: "Rare" }] });
    data.relics = known && path.includes("owned=1") ? rows.slice(0,2) : rows;
    if (missingFoundrySync) {
      for (const frame of data.frames) for (const part of frame.parts) part.missing = null;
      for (const row of data.relics) row.needsCount = null;
    }
  }
  if (route === "fissures") {
    Object.assign(data, rotationFixture(), { inventoryKnown: key !== accountWithoutRelics, accountKey: key, watch: fixtures.settings.fissure_watch || [],
      filter: fixtures.settings.fissure_filter, missionTypes: ["Capture", "Exterminate", "Survival"] });
    for (const f of data.fissures) if (data.inventoryKnown && f.tier !== "Requiem")
      f.relics = { owned: 2, best: { name: "Lith T1" } };
  }
  if (route === "inventory") {
    data.source = "fixture";
    data.items = [{ name: key + " resource", uid: "/Fixture", kind: "Resource", count: 4, price: 5, ducats: 15 },
      { name: "Prime Stock", uid: "/Stock", kind: "Prime parts", count: 1, perSet: 2, price: 12, ducats: 100 }];
  }
  const cells = key === cellsOwner ? ownedCells : 7;
  if (route === "inventory/copies") Object.assign(data, { complete: true, hasInventory: true, pending: 0,
    copies: [{ uid: "/Cell", name: "Orokin Cell", minimum: 1, owned: cells, spare: cells - 3, required: 2,
      goals: [{ uid: "/Forma", name: "Forma", count: 2 }] },
      { uid: "/Blade", name: "Dual Skana", minimum: 0, owned: 1, spare: 1, required: 0, goals: [] }] });
  if (route === "foundry") Object.assign(data, { loading: false, foundryKnown: true, inventoryKnown: key !== unavailableQueue, masteryKnown: true, synced: Date.now() / 1000 - 90,
    pending: [["Forma", -10], ["Orokin Catalyst", 3600], ["Harrow Chassis", null]].map(([name, seconds]) =>
      ({ name, uid: name, done: seconds === null ? null : Date.now() / 1000 + seconds, known: true, build: {} })),
    items: [{ name: "Braton Prime", uid: "fixture-rifle", category: "Primary", have: 4, need: 4, buildable: true,
      status: "leveling", parts: ["Blueprint", "Receiver", "Barrel", "Stock"].map(name => ({ name, have: 1, need: 1 })) }] });
  if (route === "foundry" && (key === unavailableQueue || key === emptyQueue)) {
    data.foundryKnown = key !== unavailableQueue;
    data.pending = [];
  }
  if (route === "trade/review") {
    const complete = key !== accountWithoutTrade;
    Object.assign(data, { complete, pending: 0, recipesKnown: true, rows: [
      { name: key + " Prime Grip", uid: "/Grip", have: 2, reserve: 1, spare: complete ? 1 : null, price: 12, ducats: 15 },
      { name: "Paris Prime String", uid: "/String", have: 3, reserve: 1, spare: complete ? 2 : null, price: null, ducats: 45 },
      { name: "Lex Prime Receiver", uid: "/Receiver", have: 1, reserve: 1, spare: null, manual: true }
    ] });
  }
  if (route === "overview/details") {
    const known = key !== accountWithoutMastery;
    data.history = { accountKey: key, entries: known ? Array.from({length: 7}, (_, i) => ({
      id: "round-" + i, account: key, t: Date.now() / 1000 - 120 * (i + 1),
      picked: "chassis", automatic: true, drops: [
        { uid: "chassis", name: "Caliban Prime Chassis Blueprint", quantity: 1, price: 4, ducats: 15 },
        { uid: "blade", name: "Fang Prime Blade", quantity: 1, price: 12, ducats: 45 }
      ] })) : [] };
    Object.assign(data, { inventoryKnown: known, currencies: known ? { credits: 1250 } : null, pinned: [], foundryKnown: known,
      foundry: known ? [{ uid: "fixture-rifle", name: "Braton Prime", known: true, done: 1 },
        { uid: "fixture-bow", name: "Paris", known: true, done: Date.now() / 1000 + 300 }] : [],
      collection: { setsNear: 1, setsNearConfirmed: true, setsStarted: 2, setsComplete: 1, primeParts: 6, modsKnown: false, relics: 3, relicKinds: 2 } });
  }
  if (route === "mastery/overview") {
    const known = key !== accountWithoutMastery;
    Object.assign(data, { inventoryKnown: known, masteryKnown: known, items: [
      ["Braton Prime", 14], ["Paris", 0], ["Boltor", 30]
    ].map(([name, rank]) => ({ uid: name, name, category: "Primary", rank: known ? rank : 0, maxRank: 30,
      status: !known ? "unknown" : rank === 30 ? "mastered" : rank ? "leveling" : "missing",
      points: rank === 14 ? null : rank * 100, maxPoints: 3000, owned: known && rank === 14 ? 1 : 0, ownershipKnown: known,
      masteryReq: 2, parts: [] })) });
  }
  if (route === "primes/overview") {
    const known = key !== uncoveredGoals;
    const sets = ["Braton Prime", "Paris Prime", "Lex Prime"].map((name, i) => {
      const parts = ["Blueprint", "Receiver", "Barrel", "Stock"].map((part, j) => ({
        uid: name + j, name: name + " " + part, need: 1, have: Number(j < 3 - i),
        relics: [{ relic: "Axi V1", vaulted: true }, { relic: "Lith T1", vaulted: false }]
      }));
      return { uid: name, name, category: "Primary", parts, have: 3 - i, need: 4, complete: false, ownershipKnown: known };
    });
    sets[0].parts[3].need = 2;
    sets[0].need = 5;
    if (known) sets[0].queued = { "Braton Prime3": 1 };
    sets.push({ uid: "/Caliban", name: "Caliban Prime", category: "Warframes", parts: [{ name: "Caliban Prime Blueprint", uid: "main",
      need: 1, have: 0, relics: [{ relic: "Meso B2" }] }, { name: "Caliban Prime Systems", uid: "systems",
      need: 1, have: 0, relics: [{ relic: "Axi V1" }] }], have: 0, need: 2, complete: false, queued: known ? { systems: 1 } : undefined });
    const heldRelics = known ? { "Braton Prime3": { relic: "Lith T1", copies: 1, chance: 10, refinement: "Radiant" },
      "Paris Prime2": { relic: "Axi V1", copies: 2, chance: 25.33, refinement: "Intact" } } : null;
    Object.assign(data, { sets, heldRelics, synced: known ? Date.now() / 1000 - 90 : null, inventoryKnown: known, masteryKnown: known, pending: 0, tracked: ["Braton Prime"] });
  }
  if (route === "world") Object.assign(data, {
    cycles: [], error: null, events: [], bounties: [],
    alerts: [{ reward: "Forma", node: "TauNode151", faction: "FC_DAZNANAH", type: "Defense" }],
    invasions: Array.from({ length: 5 }, (_, i) => ({ node: "Test " + i, attacker: "Corpus", defender: "Grineer", completion: 40 })),
    arbitration: { current: { mission: "Survival", node: "Test" }, upcoming: Array(5).fill({ mission: "Capture", node: "Test" }) }
  });
  if (route === "tasks") {
    const known = key !== uncoveredGoals;
    const tasks = [["Orokin Cell", "Resource", "missing", "2 of 4"], ["Braton Prime", "Primary", "ready", "Ready to build"],
      ["Forma", "Resource", "done", "4 of 4"]].map(([name, sub, stage, note]) => ({
        uid: name, name, sub, have: 2, need: 4, kind: sub === "Primary" ? "item" : "resource",
        state: known ? stage : "pending", note: known ? note : "Waiting for a confirmed inventory count"
      }));
    tasks.push(...["Volt Prime", "Xaku", "Ash"].map((name, i) => ({
      name, uid: name, sub: "Warframes", kind: "item", state: !known ? "pending" : i === 1 ? "resources" : "missing",
      note: !known ? "Waiting for sync" : i === 1 ? "Short of 3 resources" : "Missing Blueprint",
      hasRelics: i === 0, cave: i === 2 ? "current" : null, have: 3 - i, need: 4
    })));
    Object.assign(data, { tasks, done: known ? 1 : 0, sig: key + known, inventoryKnown: known, ranksKnown: true });
  }
  return Response.json(data);
};

async function run() {
  const views = { home: "#hero", mastery: "#results", primes: "[data-sets]", relics: "[data-list]", fissures: "#list",
    world: "[aria-label='World activities']", standing: "[aria-label='Standing views']", foundry: "#jobs", market: "[data-filter]",
    rivens: "[data-riven]", farming: "#board", inventory: "#grid", kim: ".kim-page", settings: "#accounts" };
  const ready = id => $("#nav [aria-current=page]")?.dataset.page === id && $("#view").getAttribute("aria-busy") === "false" && $("#view " + views[id]);
  async function visit(id) {
    $("#nav [data-page=" + id + "]").click();
    await until(() => ready(id), id + " did not render");
    check(document.title.startsWith($("#nav [data-page=" + id + "] span").textContent), "Page title: " + id);
    const view = $("#view");
    check(document.documentElement.scrollWidth <= innerWidth && view.scrollWidth <= view.clientWidth + 1, "Horizontal overflow: " + id);
  }
  holdNext("state");
  await import("/js/main.js");
  await requested;
  check($("#view").textContent.includes("Connecting") && $("#nav").children.length >= 13, "Blank first paint");
  release();
  await until(() => ready("home"), "First account did not load");
  check($("#collection a[href='#primes?progress=near']").innerText.toLowerCase().includes("one drop left"), "Overview filter label");
  $("#collection a[href='#primes?progress=near']").click();
  await until(() => ready("primes"), "Overview did not open Prime sets");
  check($("[data-progress]").value === "near" && document.querySelectorAll(".prime-set").length === 1 &&
    $(".prime-set").innerText.includes("One drop left") && $(".prime-source").innerText.includes("10%"), "Last part shortcut or best owned refinement missing");
  check($(".prime-part a").hash.includes("equipment=Braton+Prime&component=Braton+Prime3"), "Weapon comparison lost its target");
  check($(".prime-part").innerText.includes("1 short") && $(".prime-part").innerText.includes("1 in Foundry"), "Queued parts were counted as missing");
  $("[data-reset]").click();
  $("[data-order]").value = "odds"; $("[data-order]").dispatchEvent(new Event("change"));
  check($(".prime-heading button").innerText === "Paris Prime", "Owned odds did not rank the higher chance first");
  $('[data-filter="held"]').click();
  check(document.querySelectorAll(".prime-set").length === 2, "Owned relic filter included unheld sources");
  const firstSet = $(".prime-set");
  firstSet.querySelector("details").open = true;
  $('[data-display="list"]').click();
  check($("[data-sets]").dataset.mode === "list" && $('[data-display="list"]').getAttribute("aria-pressed") === "true" &&
    firstSet === $(".prime-set") && firstSet.querySelector("details").open && firstSet.scrollWidth <= firstSet.clientWidth + 1,
    "List view lost the comparison, collapsed a part, or overflowed");
  $('[data-display="cards"]').click();
  $("[data-reset]").click();
  $("#openPalette").click();
  const firstResult = $("#paletteResults li");
  $("#paletteInput").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  check(firstResult === $("#paletteResults li") && firstResult.getAttribute("aria-selected") === "false" &&
    $("#paletteInput").getAttribute("aria-activedescendant") === $("#paletteResults .sel").id, "Arrow key rebuilt results or lost selection");
  $("#paletteInput").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await visit("home");
  const desktop = fixtures.state.desktop;
  fixtures.state.desktop = true;
  const updateButton = () => $("#updateRestart");
  const updateVisible = () => updateButton()?.getClientRects().length > 0;
  const canRestart = () => updateVisible() && !updateButton().disabled;
  const notesLink = $("#updateChangelog");
  check(!notesLink.getClientRects().length, "Changelog shortcut visible without an update");
  check(!updateVisible(), "Update action visible without a verified release");
  fixtures.state.updateStatus = "Downloading version 9.9.9.";
  fixtures.state.availableVersion = "9.9.9";
  fixtures.changelog.available = { version: "9.9.9", notes: "Release preview before restart." };
  document.dispatchEvent(new Event("visibilitychange"));
  await pause(20);
  check(!updateVisible(), "Update action appeared before verification");
  notesLink.click();
  await until(() => $(".changelog details[open]")?.textContent.includes("Release preview before restart."), "Update shortcut did not open the offered notes");
  await visit("home");
  fixtures.state.updateVersion = "9.9.9";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(canRestart, "Verified release did not offer to update and restart");
  check(ready("home") && restartRequests.length === 0, "A ready update interrupted navigation or started without a click");
  const initialLayout = fixtures.settings.ui_layout;
  for (const layout of new Set(["compact", "deck", "dock", initialLayout || "sidebar"])) {
    fixtures.settings.ui_layout = layout;
    document.dispatchEvent(new Event("visibilitychange"));
    await until(() => document.documentElement.dataset.layout === layout, "Update layout did not load");
    const button = updateButton().getBoundingClientRect();
    const link = notesLink.getBoundingClientRect();
    check(link.width > 0 && link.left >= 0 && link.right <= innerWidth && link.top >= 0 && link.bottom <= innerHeight &&
      notesLink.parentElement === updateButton().parentElement, "Changelog shortcut inaccessible in " + layout);
    check(canRestart() && button.left >= 0 && button.right <= innerWidth && button.top >= 0 && button.bottom <= innerHeight,
      "Update action is inaccessible in " + layout);
  }
  fixtures.settings.ui_layout = initialLayout;
  holdNext("POST update/restart");
  updateButton().click();
  await requested;
  document.dispatchEvent(new Event("visibilitychange"));
  await pause(20);
  check(!canRestart(), "A state refresh let the user start a duplicate update");
  updateButton()?.click();
  check(restartRequests.length === 0, "A second update request escaped while the first was pending");
  release();
  await until(() => canRestart() && restartRequests.length === 1 &&
    document.body.textContent.includes("Fixture could not start the update"), "A rejected update did not report the error and allow retry");
  rejectRestart = false;
  updateButton().click();
  await until(() => restartRequests.length === 2 && !canRestart(), "A successful request did not leave the button disabled during restart");
  check(restartRequests.every(request => request.version === "9.9.9"), "Update request did not bind the displayed release");
  delete fixtures.state.updateVersion;
  delete fixtures.state.availableVersion;
  fixtures.changelog.available = null;
  delete fixtures.state.updateStatus;
  fixtures.state.desktop = desktop;
  const sameOrder = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const firstLink = $("#nav a");
  for (const id of Object.keys(views)) {
    await visit(id);
    if (["inventory","primes","relics","mastery","foundry","market","fissures"].includes(id)) {
      const tools = [...document.querySelectorAll(".catalog-tools :is(input, select)")].filter(e => e.offsetWidth);
      check(tools.length >= 2 && tools.every(e => e.offsetHeight === tools[0].offsetHeight && e.offsetHeight >= 36),
        "Mismatched search and sort controls on " + id);
    }
    if (id === "world") {
      const pairs = [...document.querySelectorAll(".world-activities > div")];
      check(pairs.length === 2 && pairs.every(stack => {
        const [top, bottom] = stack.children;
        return Math.abs(bottom.getBoundingClientRect().top - top.getBoundingClientRect().bottom - 16) < 0.1;
      }), "World columns left a gap after a short panel");
      check($("[data-invasions]")?.textContent.includes("Test 4") && !$("#view").innerText.includes("Test 4"),
        "Long invasion lists should keep all entries available");
      $("[data-invasions] summary").click();
      check($("#view").innerText.includes("Test 4"), "Expanding the invasion list lost a reward");
    }
    if (id === "settings") {
      check([...document.querySelectorAll(".setting [aria-describedby]")].every(input =>
        input.closest(".setting").querySelector(".d")?.id === input.getAttribute("aria-describedby")),
        "Settings control points to another field's help text");
    }
    const before = $("#view").firstElementChild;
    const next = owner === "Alpha" ? "Beta" : "Alpha";
    $("#acctBtn").click();
    $("#acctMenu [data-acct=" + next + "]").click();
    await until(() => ready(id) && $("#acctBtn").textContent.includes(next) && !before.isConnected, "Switch on " + id);
    check(!$("#view").textContent.includes(next === "Alpha" ? "Beta resource" : "Alpha resource"), "Prior inventory on " + id);
    check($("#nav a") === firstLink, "Sidebar focus lost on " + id);
  }
  await visit("inventory");
  const setSort = (selector, value) => {
    const control = $(selector);
    control.value = value;
    control.dispatchEvent(new Event("change"));
  };
  const selectedKind = () => [...document.querySelectorAll('#kinds [aria-pressed="true"]')].map(b => b.dataset.kind);
  $('#kinds [data-kind="Prime parts"]').click();
  check(sameOrder(selectedKind(), ["Prime parts"]) && document.querySelectorAll(".inv-tile").length === 1, "Inventory category control lost its selection");
  $("#clear-filters").click();
  check(sameOrder(selectedKind(), [""]) && document.querySelectorAll(".inv-tile").length === 2, "Inventory clear left a selected category");
  setSort("#sort", "value");
  check($(".inv-tile .plat").textContent === "20", "Inventory stack sort still shows a unit quote");
  setSort("#sort", "price");
  check($(".inv-tile .plat").textContent === "12", "Unit price did not rank above the cheaper stack");
  check($(".inv-tile").textContent.includes("2 per set") && $(".inv-tile .inv-count").textContent === "1",
    "Inventory confused copies held with the recipe quantity");
  setSort("#sort", "ducats");
  check($(".inv-tile .duc").textContent === "100" && !$(".inv-tile .plat"), "Stale prices survived a change of units");
  const previous = owner, next = previous === "Alpha" ? "Beta" : "Alpha";
  holdNext("state");
  document.dispatchEvent(new Event("visibilitychange"));
  await requested;
  const oldState = release;
  $("#acctBtn").click(); $("#acctMenu [data-acct=" + next + "]").click();
  await until(() => ready("inventory") && $("#view").textContent.includes(next + " resource"), "Switch waited for pre-switch poll");
  oldState(); await pause(20);
  check(!$("#view").textContent.includes(previous + " resource") && $("#acctBtn").textContent.includes(next), "Obsolete poll restored account");
  check($("#sort").value === "name", "Inventory order carried over to a different account");
  holdNext("trade/review");
  $("#nav [data-page=market]").click(); await requested;
  $("#openPalette").click(); release(); await until(() => ready("market"), "Trade did not finish");
  check(document.activeElement === $("#paletteInput"), "Finished page stole focus from search");
  $("#palette [data-scope=relic]").focus();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
  check(document.activeElement === $("#paletteInput"), "Tab escaped the search dialog");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  check($("#palette").hidden, "Escape did not close search");
  holdNext("trade/review");
  window.dispatchEvent(new Event("wfp:changed")); await requested;
  const oldPage = release;
  await visit("settings"); oldPage(); await pause(10);
  check(ready("settings"), "Late Trade reply overwrote Settings");
  location.hash = "#inventory?item=test";
  await until(() => !$("#drawer").hidden && $("#drawer").textContent.includes("Detail for"), "Detail deep link");
  location.hash = "#market";
  await until(() => ready("market") && $("#drawer").hidden, "Drawer blocked next page");
  holdNext("inventory");
  location.hash = "#inventory?tab=items&item=previous-account-detail";
  await requested;
  const lateDetail = release;
  window.dispatchEvent(new CustomEvent("wfp:account"));
  await until(() => ready("inventory"), "Account refresh with pending deep link");
  lateDetail(); await pause(10);
  check(!location.hash.includes("item=") && location.hash.includes("tab=items") && $("#drawer").hidden, "Account retained a pending detail link");
  await visit("market");
  offline = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => $("#view [data-retry]"), "No disconnected state");
  check(!$("#view").textContent.includes("Prime Grip") && !$("#acctBtn"), "Prior account data visible offline");
  offline = false;
  $("#view [data-retry]").click();
  await until(() => ready("market") && $("#view").textContent.includes(owner + " Prime Grip"), "Retry did not restore current page");
  $("#acctBtn").click(); document.body.click();
  check($("#acctMenu").hidden && $("#acctBtn").getAttribute("aria-expanded") === "false", "Disclosure state after outside click");
  owner = owner === "Alpha" ? "Beta" : "Alpha";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => ready("market") && $("#view").textContent.includes(owner + " Prime Grip"), "Automatic account change on current page");
  check($("#acctBtn").textContent.includes(owner), "Sidebar differs from the account on Trade");
  catalogReady = false;
  document.dispatchEvent(new Event("visibilitychange")); await pause(10);
  $("#nav [data-page=primes]").click();
  await until(() => $("#view").textContent.includes("Loading the game catalog"), "Catalog delay reported as an empty collection");
  catalogError = "Catalog is unavailable";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => $("#view a[href*=advanced]"), "Missing catalog recovery link");
  catalogReady = true; catalogError = null;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => ready("primes"), "Completed catalog failed to populate the active page");
  async function settingsSection(section) {
    location.hash = "#settings?section=" + section;
    await until(() => ready("settings") && $("#view [data-settings-group=" + section + "]:not([hidden])"), section);
  }
  await settingsSection("accounts");
  const updatesBeforeChangelog = restartRequests.length;
  $("#view a[href='#settings?section=changelog']").click();
  await until(() => $(".changelog details[open]"), "Bundled changelog missing");
  check($(".changelog summary").textContent.includes(fixtures.changelog.installed) &&
    $(".changelog summary").textContent.includes("Installed"), "Installed release label");
  const older = [...document.querySelectorAll(".changelog details")].find(el => el.querySelector("summary").textContent.includes("0.2.1"));
  older.querySelector("summary").click();
  check(older.open && older.querySelector("li").textContent.includes("inventories"), "Older bundled notes did not expand");
  fixtures.changelog.available = { version: "99.0.0", notes: "### Preview\n\n- **Safe**\n- <img src=x onerror=alert(1)>" };
  fixtures.state.availableVersion = "99.0.0";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => $(".changelog summary")?.textContent.includes("Available update"), "Available release not refreshed");
  check($(".changelog details[open] strong")?.textContent === "Safe" && !$(".changelog img") &&
    $(".changelog").textContent.includes("<img src=x"), "Release preview treated text as executable markup");
  check(restartRequests.length === updatesBeforeChangelog && !$("#view [data-k]"), "Changelog started an update or displayed unrelated controls");
  delete fixtures.state.availableVersion;
  fixtures.changelog.available = null;
  await settingsSection("accounts");
  const reviewed = owner, otherProfile = owner === "Alpha" ? "Beta" : "Alpha";
  const forget = () => $("#accounts [data-forget=" + otherProfile + "]");
  forget().click();
  check(forget().textContent === "Remove this profile?", "First click did not arm confirmation");
  for (const key of [otherProfile, reviewed]) {
    $("#acctBtn").click(); $("#acctMenu [data-acct=" + key + "]").click();
    await until(() => $("#accounts")?.dataset.owner === key && $("#acctBtn").textContent.includes(key), "Settings did not switch to " + key);
  }
  check(forget().textContent === "Forget", "Settings retained another account's confirmation");
  forget().click();
  check(forget().textContent === "Remove this profile?" && !forget().disabled, "One click submitted an old confirmation");
  const root = document.documentElement;
  function luminance(token) {
    const value = getComputedStyle(root).getPropertyValue(token).trim().slice(1);
    const rgb = [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255)
      .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  }
  async function choose(axis, value) {
    const radio = $('#view input[name="ui_' + axis + '"][value="' + value + '"]');
    radio.closest("label").click();
    await until(() => radio.checked && !radio.matches(":disabled") && root.dataset[axis] === value, axis + " choice failed");
  }
  await settingsSection("appearance");
  rejectNextSetting = true;
  $('#view input[value="lotus"]').click();
  await until(() => !rejectNextSetting && $('#view input[value="orbiter"]').checked, "Refused theme did not roll back");
  check(root.dataset.theme === "orbiter", "Applied a refused theme");
  for (const theme of ["orbiter", "lotus", "abyssal", "verdigris", "orokin"]) {
    for (const layout of ["sidebar", "compact", "deck", "dock"]) {
      await settingsSection("appearance");
      await choose("theme", theme); await choose("layout", layout);
      for (const token of ["--text", "--muted", "--faint", "--gold", "--lotus"]) {
        const a = luminance(token), b = luminance("--panel");
        check((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, theme + " panel contrast: " + token);
      }
      const nav = $("#nav").getBoundingClientRect(), view = $("#view").getBoundingClientRect();
      check(layout === "dock" ? nav.top >= view.bottom - 1 : layout === "deck" ? nav.bottom <= view.top + 1 : nav.right <= view.left + 1, "Navigation position: " + layout);
      if (layout === "compact") check(view.left <= 160 && $("#nav a span").getBoundingClientRect().width > 0, "Compact rail lost its labels or width");
      // Page geometry depends on layout. Check all pages once per layout, and
      // check palette contrast, menu placement and account switching in every combination.
      if (theme === "orbiter") for (const page of Object.keys(views)) await visit(page);
      $("#acctBtn").click();
      const menu = $("#acctMenu").getBoundingClientRect();
      check(menu.top >= 0 && menu.bottom <= innerHeight && menu.right <= innerWidth, "Account menu outside viewport: " + layout);
      const next = owner === "Alpha" ? "Beta" : "Alpha";
      $("#acctMenu [data-acct=" + next + "]").click();
      await until(() => ready("settings") && $("#acctBtn").textContent.includes(next), "Account switch using " + layout);
      check(root.dataset.theme === theme && root.dataset.layout === layout, "Account switch changed appearance");
    }
  }
  await settingsSection("overlays");
  const farm = $('[data-k="farming_overlay_enabled"]');
  await until(() => $("#farmingPreview .farming-hud"), "Account preview did not load");
  check(!farm.checked && $("#farmingPreview .farming-hud"), "Missing farming HUD preview or incorrect default");
  farm.click(); await until(() => !farm.disabled && fixtures.settings.farming_overlay_enabled, "Farming HUD did not save");
  const anchor = $('[data-k="farming_overlay_anchor"]'), display = $('[data-k="farming_overlay_display"]');
  for (const position of ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]) {
    anchor.value = position; anchor.dispatchEvent(new Event("change"));
    await until(() => !anchor.disabled && $("#farmingPreview").dataset.anchor === position, "Position preview did not save");
    const preview = getComputedStyle($("#farmingPreview .farming-hud"));
    check(preview.alignSelf === (position.startsWith("top") ? "start" : "end"), "Vertical anchor mismatch");
    check(preview.justifySelf === ({ left: "start", center: "center", right: "end" })[position.split("-")[1]], "Horizontal anchor mismatch");
  }
  display.value = "companion"; display.dispatchEvent(new Event("change"));
  await until(() => !display.disabled && fixtures.settings.farming_overlay_display === "companion", "Display choice failed");
  const custom = () => $('[name="farming-goal-mode"][value="selected"]');
  const goalInputs = () => [...document.querySelectorAll('#farmingGoals [name="farming-goal"]')];
  const previewNames = () => [...document.querySelectorAll("#farmingPreview .farming-hud__name")].map(n => n.textContent);
  const moveButton = (key, direction) => goalInputs().find(input => input.value === key).closest("li").querySelector('[data-move="' + direction + '"]');
  const apply = () => $("[data-save-farming-goals]").click();
  const firstOwner = owner, otherOwner = owner === "Alpha" ? "Beta" : "Alpha";
  async function switchGoals(name) {
    $("#acctBtn").click(); $("#acctMenu [data-acct=" + name + "]").click();
    await until(() => ready("settings") && $("#farmingGoals h3")?.textContent.includes(name), "Picker did not follow account");
  }
  await until(custom, "Goal picker did not load");
  const candidates = hudChoices.get(firstOwner).goals;
  const originalNames = candidates.slice(0, 4).map(g => g.name);
  check(sameOrder(previewNames(), originalNames) && $("#farmingPreview").textContent.includes("+1 more goal"), "Automatic preview differs from board order");
  check(!$("#farmingPreview .farming-hud__detail") && $("#farmingPreview .farming-hud__status"), "Preview invented inventory details");
  const previewBounds = $("#farmingPreview .farming-hud").getBoundingClientRect();
  check($("#farmingPreview .farming-hud__status").getBoundingClientRect().right <= previewBounds.right &&
    $(".farming-hud__more").getBoundingClientRect().bottom <= previewBounds.bottom, "Preview cropped its sync or overflow label");
  custom().click();
  check(previewNames().length === 0 && $("#farmingPreview").textContent.includes("No goals selected"), "Empty draft retained automatic goals");
  goalInputs().slice(0, 4).forEach(input => input.click());
  check(goalInputs()[4].disabled && $("[data-farming-count]").textContent.includes("4 of 4"), "Goal cap failed");
  apply();
  await until(() => $("[data-farming-message]").textContent.includes("saved"), "Goal selection failed");
  const firstKey = candidates[0].key;
  const down = moveButton(firstKey, "down");
  down.focus(); down.click();
  const reordered = [originalNames[1], originalNames[0], ...originalNames.slice(2)];
  check(document.activeElement === down && sameOrder(previewNames(), reordered), "Moving a goal lost focus or failed to update preview order");
  check(sameOrder(hudChoices.get(firstOwner).keys, candidates.slice(0, 4).map(g => g.key)), "Draft move saved before Apply");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (innerWidth < 1000) check(reducedMotion, "Reduced-motion fixture is inactive");
  if (reducedMotion) check($("#farmingPreview").getAnimations({ subtree: true }).length === 0, "Reorder animated with reduced motion");
  else check($("#farmingPreview").getAnimations({ subtree: true }).length === 2, "Reorder did not animate the two moved preview rows");
  moveButton(firstKey, "up").click();
  moveButton(firstKey, "up").click();
  check(sameOrder(previewNames(), originalNames) && $("[data-save-farming-goals]").getAttribute("aria-disabled") === "true", "Undoing a move left a dirty or invalid order");
  down.click(); apply();
  await until(() => $("[data-farming-message]").textContent === "Goals saved.", "Order-only save failed");
  const savedOrder = [candidates[1].key, firstKey, ...candidates.slice(2, 4).map(g => g.key)];
  check(sameOrder(hudChoices.get(firstOwner).keys, savedOrder), "Save dropped the order-only edit");
  moveButton(firstKey, "up").click();
  holdNext("POST farming/hud"); apply(); await requested;
  const lateSave = release;
  await switchGoals(otherOwner); lateSave(); await pause(15);
  check(!custom().checked && !$("#farmingGoals").textContent.includes(firstOwner), "Late save repainted previous account");
  check(previewNames().every(name => name.startsWith(otherOwner)) && previewNames().length === 4, "Late save leaked the previous preview");
  custom().click(); apply(); await until(() => $("[data-farming-message]").textContent.includes("hidden"), "Empty selection did not save");
  await switchGoals(firstOwner);
  check(custom().checked && sameOrder(previewNames(), reordered) && sameOrder(goalInputs().filter(input => input.checked).map(i => i.value), savedOrder), "Switch lost saved order");
  moveButton(firstKey, "up").click();
  holdNext("POST farming/hud"); apply(); await requested;
  const returningSave = release;
  await switchGoals(otherOwner); await switchGoals(firstOwner);
  returningSave(); await pause(15);
  check(sameOrder(previewNames(), reordered) && sameOrder(hudChoices.get(firstOwner).keys, savedOrder) &&
    !$("[data-farming-message]").textContent, "Late save after a round trip overwrote the restored editor");
  hudChoices.get(firstOwner).revision++;
  moveButton(firstKey, "up").click(); apply();
  await until(() => $("[data-farming-message]").textContent.includes("changed"), "Stale list did not reload");
  check(sameOrder(previewNames(), reordered), "Stale save kept an obsolete preview");
  holdNext("farming/hud"); window.dispatchEvent(new Event("wfp:changed")); await requested;
  const lateGoals = release;
  await switchGoals(otherOwner); lateGoals(); await pause(15);
  check(custom().checked && !goalInputs().some(input => input.checked) && !$("#farmingGoals").textContent.includes(firstOwner), "Delayed goal list exposed another account");
  check(previewNames().length === 0 && $("#farmingPreview").textContent.includes("No goals selected"), "Delayed goal list overwrote the second account's empty preview");
  const style = $('[data-k="reward_overlay_style"]');
  check($("#rewardPreview .slot") && !$("#rewardPreview .compact"), "Missing detailed reward preview");
  await until(() => getComputedStyle($("#rewardPreview .reward-preview__track")).display === "grid", "Missing preview stylesheet");
  const detailedHeight = $("#rewardPreview").offsetHeight;
  const owners = $('[data-k="reward_owner_hints"]');
  owners.click();
  await until(() => !owners.disabled && $("#rewardPreview").querySelectorAll(".relic-owner").length === 4, "Missing owner hints");
  check($("#rewardPreview").offsetHeight > detailedHeight, "Owner labels did not get their own line");
  owners.click();
  await until(() => !owners.disabled && !$("#rewardPreview .relic-owner"), "Owner labels stayed visible");
  style.value = "compact"; style.dispatchEvent(new Event("change"));
  await until(() => !style.disabled && $("#rewardPreview .compact"), "Missing compact reward preview");
  check($("#rewardPreview").querySelectorAll(".slot").length === 4, "Incomplete reward preview");
  check(detailedHeight > $("#rewardPreview").offsetHeight && $("#view").scrollWidth <= $("#view").clientWidth + 1, "Preview failed to shrink or overflowed the settings page");
  const position = $('[data-k="overlay_position"]'), highlight = $('[data-k="reward_highlight"][value="ducats"]');
  position.value = "above"; position.dispatchEvent(new Event("change"));
  await until(() => !position.disabled && $("#rewardPreview").querySelectorAll(".narrow").length === 2, "Missing countdown gap");
  highlight.click();
  await until(() => highlight.checked && !highlight.matches(":disabled") && $("#rewardPreview .narrow.best .tag")?.textContent === "Top Ducats", "Missing Ducat highlight");
  position.value = "below"; position.dispatchEvent(new Event("change"));
  await until(() => !position.disabled && !$("#rewardPreview .narrow"), "Preview did not restore full panel widths");
  style.value = "collection"; style.dispatchEvent(new Event("change"));
  await until(() => !style.disabled && $("#rewardPreview .collection-counts"), "Collection preview unavailable");
  check($("#rewardPreview").offsetHeight === detailedHeight, "Collection preview has incorrect bounds");
  const last = $("#rewardPreview .collection-counts.with-recipe .needed dd");
  check(last?.textContent === "Last part" && last.scrollWidth <= last.clientWidth + 1 &&
    last.getBoundingClientRect().bottom <= last.closest(".slot").querySelector(".collection-quote").getBoundingClientRect().top + 1,
    "Set completion cue overlaps reward values");
  const frame = document.createElement("iframe");
  frame.hidden = true; frame.src = "/fixture-overlay.html"; document.body.append(frame);
  await until(() => frame.contentDocument?.body?.dataset.bridge === "ready", "Packaged overlay did not open its message bridge");
  const reward = { slot: 0, name: "Forma Blueprint", have: 0, needed: 1, price: null };
  function deliver(style, height) {
    frame.contentWindow.deliver(JSON.stringify({ kind: "rewards", result: { cards: 1, items: [reward] }, unit: 1, boxes: [[0, 0, 230, height]], style }));
    return frame.contentDocument.querySelector(".slot");
  }
  check(deliver("compact", 48)?.matches(".compact"), "Packaged bridge dropped the compact style");
  reward.price = 12;
  check(deliver("compact", 48)?.querySelector(".plat")?.textContent === "12", "Delayed overlay price was lost");
  check(deliver("detailed", 86)?.querySelector(".money"), "Detailed overlay failed after compact");
  check(deliver("collection", 86)?.querySelector(".needed dd")?.textContent === "1", "Confirmed set shortage missing");
  reward.lastPart = true;
  check(deliver("collection", 86).querySelector(".needed dd").textContent === "Last part", "Set completion cue missing");
  reward.have = null; reward.needed = null;
  check(deliver("collection", 86)?.querySelector(".collection-wait") && !frame.contentDocument.querySelector(".collection-counts"), "Partial sync retained the previous counts");
  function farmFrame(name, detail, confirmed) {
    frame.contentWindow.deliver(JSON.stringify({kind:"farming", unit:1, boxes:[[0,0,370,61]], result:{rows:[{name, detail}], confirmed, more:0}}));
    return frame.contentDocument.querySelector(".farming-hud");
  }
  check(farmFrame("Alpha gear", "Need 3 cells", true).textContent.includes("Need 3 cells"), "Confirmed HUD omitted shortage");
  const waiting = farmFrame("Beta gear", "Need 3 cells", false);
  check(waiting.textContent.includes("Beta gear") && !/Alpha gear|Need 3 cells/.test(waiting.textContent), "New account or pending frame retained old goal data");
  await until(() => frame.contentWindow.getComputedStyle(waiting).backgroundColor === "rgb(16, 21, 25)", "Packaged farming HUD stylesheet missing");
  frame.remove();
  await settingsSection("appearance");
  await choose("theme", innerWidth >= 1000 ? "abyssal" : "verdigris");
  await choose("layout", innerWidth >= 1000 ? "dock" : "compact");
  await settingsSection("overlays");
  await until(custom, "Final preview failed to load");
  goalInputs()[0].click(); goalInputs()[1].click(); apply();
  await until(() => $("[data-farming-message]").textContent === "Goals saved.", "Final selected goals failed to save");
  moveButton(goalInputs()[1].value, "up").click();
  await pause(160);
  (innerWidth < 1000 ? $(".farming-editor") : $("#farmingGoals").closest("[data-settings-group]")).scrollIntoView({ block: "start" });
  await visit("inventory");
  const drawer = await import("/js/drawer.js");
  const displayed = owner;
  owner = owner === "Alpha" ? "Beta" : "Alpha";
  for (const id of ["fixture-rifle", "task:/Cell", "task:/Chroma", "syndicate:Faction"]) {
    await drawer.open(id);
    check($("#drawer").hidden, "A response for a different account opened " + id);
  }
  owner = displayed;
  const metricValues = () => [...document.querySelectorAll("#drawer .kv > div > b")].map(el => el.textContent);
  for (const id of ["fixture-rifle", "fixture-part", "fixture-relic", "task:/Cell"]) {
    await drawer.open(id);
    check(!$("#drawer [data-count], #drawer [data-mastered], #drawer [data-clear-mastery], #drawer [data-built]"), "Unexpected inventory editor for " + id);
    if (id === "fixture-rifle") check($("#drawer [data-board]") && $("#drawer .part-stock").textContent.includes("0 / 1"), "Missing recipe count or board action");
    if (id === "fixture-part") check(metricValues().includes("Unknown"), "Unobserved exact part count became zero");
    if (id === "fixture-relic") check(sameOrder(metricValues().slice(-4), ["2", "0", "Unknown", "Unknown"]), "Refinement quantities lost their coverage");
    if (id === "task:/Cell") check($("#drawer [data-target]").value === "4" && metricValues()[0] === "Unknown", "Missing target or invented resource count");
    drawer.close();
  }
  await drawer.open("task:/Chroma");
  const steps = [...document.querySelectorAll("#drawer .plan-part")];
  check(steps[0].innerText.includes("Volt Neuroptics") && steps[0].innerText.includes("Tenno Lab") &&
    steps[0].innerText.includes("final") && steps[0].innerText.includes("1 blueprint needed"), "Missing final-build source or step");
  check(steps[1].innerText.includes("0 built") && steps[1].innerText.includes("1 blueprint") &&
    !steps[1].innerText.includes("1 / 1 held"), "Chroma Systems blueprint looked like a built component");
  check($("#drawer .res-use")?.textContent === "For Chroma Systems" && $("#drawer .res-use").parentElement.innerText.includes("0 built"),
    "Missing material was disconnected from its component");
  check(!$("#drawer").innerText.includes("Chroma Blueprint"), "Collected parts hid the next step");
  check(steps[1].innerText.includes("Needs Saryn Systems") &&
    $("#drawer [aria-label='Recipe for Saryn Systems']")?.dataset.open.endsWith("/SarynSystemsComponent"),
    "A missing built ingredient looked ready to craft or linked to the wrong recipe");
  $("#drawer .plan-extra:last-child summary").click();
  check($("#drawer").innerText.includes("Chroma Blueprint"), "Collected parts could not be expanded");
  steps[0].querySelector("summary").click();
  check(steps[0].innerText.includes("Neural Sensors") && $("#drawer").scrollWidth <= $("#drawer").clientWidth,
    "The component recipe was hidden or too wide");
  drawer.close();
  holdNext("item");
  const obsoleteDetail = drawer.open("fixture-part"); await requested;
  const finishOldDetail = release;
  owner = owner === "Alpha" ? "Beta" : "Alpha";
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => ready("inventory") && $("#acctBtn").textContent.includes(owner) && $("#drawer").hidden, "Account switch kept inventory drawer open");
  await drawer.open("fixture-rifle");
  finishOldDetail(); await obsoleteDetail;
  check($("#drawer h2").textContent === "Braton Prime" && !$("#drawer [data-count]"), "Late item detail replaced the new account's drawer");
  drawer.close();
  await visit("foundry");
  setSort("#order", "progress");
  check($("#order").value === "progress" && $("#grid .done"), "Confirmed recipe progress missing");
  $("#q").value = "No such recipe"; $("#q").dispatchEvent(new Event("input"));
  check($("#grid .empty") && !$("#clearRecipes").disabled, "Foundry gave no way to recover from an empty search");
  $("#clearRecipes").click();
  check($("#grid .done") && $("#clearRecipes").disabled && $("#order").value === "progress" &&
    $("#show").value === "" && document.activeElement === $("#q"), "Clearing recipe filters reset sorting or lost focus");
  check($("#jobs").querySelectorAll(".queue-group").length === 3 && !$("#jobs [data-claim]"), "Foundry timer groups or read-only queue missing");
  $("#readyOnly").click();
  check($("#jobs").textContent.includes("Forma") && !$("#jobs").textContent.includes("Harrow"), "Ready filter included untimed jobs");
  $("#readyOnly").click();
  holdNext("foundry"); window.dispatchEvent(new Event("wfp:changed")); await requested;
  const lateQueue = release;
  unavailableQueue = owner === "Alpha" ? "Beta" : "Alpha";
  $("#acctBtn").click(); $("#acctMenu [data-acct=" + unavailableQueue + "]").click();
  await until(() => ready("foundry") && $("#jobs").textContent.includes("unavailable"), "Unobserved account queue reported as empty");
  lateQueue(); await pause(15);
  check(!$("#jobs").textContent.includes("Forma") && $("#jobs").textContent.includes("unavailable"), "Late queue leaked previous account jobs");
  check(!$('#order option[value="progress"]') && !$("#grid .done, #grid .pip.ok") && $("#grid").textContent.includes("Awaiting inventory"),
    "Unconfirmed recipe progress leaked to the new account");
  emptyQueue = owner; unavailableQueue = null;
  window.dispatchEvent(new Event("wfp:changed"));
  await until(() => $("#jobs")?.textContent.includes("No queued builds"), "Confirmed empty queue still reported unavailable");
  emptyQueue = null;
  await visit("inventory");
  cellsOwner = owner;
  location.hash = "#inventory?tab=copies";
  const reserve = () => $('[data-uid="/Cell"] input');
  await until(reserve, "Personal reserve table did not open");
  reserve().closest("details").open = true;
  reserve().focus(); reserve().value = "3"; reserve().dispatchEvent(new Event("input", { bubbles: true }));
  ownedCells = 12;
  fixtures.state.sources.inventory.baseline = 123;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => reserve()?.closest("tr").cells[1].textContent === "12", "Sync froze while editing a reserve");
  check(reserve().value === "3" && reserve().closest("details").open && document.activeElement === reserve(), "Same-account sync lost the draft or focus");
  holdNext("inventory/copies"); window.dispatchEvent(new Event("wfp:changed")); await requested;
  const lateCopies = release;
  const targetOwner = owner === "Alpha" ? "Beta" : "Alpha";
  $("#acctBtn").click(); $("#acctMenu [data-acct=" + targetOwner + "]").click();
  await until(() => $("#acctBtn")?.textContent.includes(targetOwner) && reserve()?.value === "1", "Reserve draft followed account switch");
  lateCopies(); await pause(15);
  check(!reserve().closest("details").open && reserve().value === "1" && reserve().closest("tr").cells[1].textContent === "7", "Late reserve response exposed previous account data");
  for (const [page, endpoint] of [["primes", "primes/overview"], ["farming", "tasks"]]) {
    await visit(page);
    if (page === "primes") check($("[data-sets]").textContent.includes("3 of 5 parts held") &&
      $(".prime-missing [data-relic]")?.dataset.relic === "Lith T1", "Confirmed Prime shortfall or available relic source missing");
    else {
      const toggle = $("#goalFilter");
      check(toggle.value === "unfinished" && !$("#board [data-task=Forma]"), "Reached goal cluttered active list");
      const labels = [...document.querySelectorAll("#board .task-name")];
      check(labels.length >= 4 && labels.every(n => n.getBoundingClientRect().top - n.closest(".task-cell").getBoundingClientRect().top ===
        labels[0].getBoundingClientRect().top - labels[0].closest(".task-cell").getBoundingClientRect().top),
        "Farming goal names have uneven top offsets");
      check($("#board .task-footer a")?.hash.includes("equipment=Volt%20Prime") && !$("#board button a"),
        "Relic shortcut does not have a separate target");
      setSort("#goalSort", "progress");
      check($("#board [data-task]").dataset.task === "Volt Prime", "Most progress ignored the goal fractions");
      setSort("#goalSort", "name");
      check($("#board [data-task]").dataset.task === "Ash", "Farming name sort ignored its group");
      toggle.value = "reached"; toggle.dispatchEvent(new Event("change"));
      check($("#board [data-task=Forma]") && !$("#board [data-task='Orokin Cell']"), "Reached filter lost its goal");
    }
    holdNext(endpoint); window.dispatchEvent(new Event("wfp:changed")); await requested;
    const finishOld = release;
    uncoveredGoals = owner === "Alpha" ? "Beta" : "Alpha";
    $("#acctBtn").click(); $("#acctMenu [data-acct=" + uncoveredGoals + "]").click();
    await until(() => ready(page) && $("#acctBtn").textContent.includes(uncoveredGoals) &&
      (page === "primes" ? $("[data-progress]").disabled : !!$("#board .pending")), "Uncovered goal state did not load");
    finishOld(); await pause(20);
    if (page === "primes") check(!$("[data-sets] .prime-missing") && !$("[data-sets] .bar") && !$("[data-sets] .prime-match") &&
      $('[data-filter="held"]').disabled && !$('[data-order] option[value="odds"]'), "Old set progress appeared without a baseline");
    else check($("#goalFilter").value === "unfinished" && $("#goalSort").value === "board" &&
      $('#goalSort [value="progress"]').disabled && !$("#board .done, #board .ready, #board .bar"),
      "Account switch leaked the old filter, progress or stage");
    uncoveredGoals = null;
    window.dispatchEvent(new Event("wfp:changed"));
    await until(() => ready(page) && (page === "primes" ? !$("[data-progress]").disabled : !!$("#board .ready")), "Covering sync did not restore progress");
  }
  for (const [page, endpoint] of [["home","overview/details"], ["mastery","mastery/overview"]]) {
    await visit(page);
    if (page === "home") {
      const link = $("#foundry .item-link");
      link.focus();
      await pause(1100);
      document.dispatchEvent(new Event("visibilitychange")); await pause(30);
      check(document.activeElement === link && link.isConnected, "Unchanged Overview poll replaced a focused job");
      check($("#hero .purse").innerText.includes("1,250") && $("#foundry [data-until]"), "Overview omitted confirmed credits or job timer");
      check($("#collection").innerText.includes("Unknown") && $("#hero .facts"), "Overview treated missing mod coverage as zero");
      check($("#rewards").innerText.includes("Matched from inventory") && !$("#rewards").innerText.includes("Fang Prime Blade"),
        "Overview mixed inventory matches with other offers");
      $("#rewards [data-reward-totals] summary").click();
      $("#rewards [data-offers] summary").click();
      $("#rewards [data-more-rewards]").click();
      check($("#rewards").innerText.includes("7x") && $("#rewards").innerText.includes("Fang Prime Blade") &&
        document.querySelectorAll("#rewards .reward-screen").length === 7, "Reward expansion lost totals or alternative offers");
    } else {
      check(!$("#tb").textContent.match(/NaN|3,000 mastery XP left/), "Missing mastery XP became a number");
      $("#resetEquipment").closest("details").open = true;
      const category = $("#cat");
      category.value = "Primary"; category.dispatchEvent(new Event("change"));
      check($("#appliedFilters").textContent.includes("1 active"), "Mastery did not report the active equipment filter");
      $("#resetEquipment").click();
      check(!category.value && $("#resetEquipment").disabled, "Mastery did not clear the equipment filter");
      setSort("#order", "xp");
      check($("#order").value === "xp", "Confirmed mastery missing XP sort");
    }
    holdNext(endpoint); window.dispatchEvent(new Event("wfp:changed")); await requested;
    const old = release;
    accountWithoutMastery = owner === "Alpha" ? "Beta" : "Alpha";
    $("#acctBtn").click(); $("#acctMenu [data-acct=" + accountWithoutMastery + "]").click();
    await until(() => ready(page) && $("#acctBtn").textContent.includes(accountWithoutMastery) &&
      $("#view").textContent.includes("Waiting for a profile"), "Missing coverage retained the previous account");
    old(); await pause(15);
    if (page === "home") check(!$("#hero .facts") && !$("#foundry .item-link") && !$("#hero .purse") && !$("#rewards [data-pick]") &&
      !$("#collection .tile") && $("#collection [role=status] a")?.hash === "#settings?section=accounts", "Late Overview, rewards or old collection leaked");
    else check(!$("#tb").textContent.includes("0/30") && $("#tb").textContent.includes("Awaiting sync") &&
      $("#status [data-v=todo]").disabled && !$('#order option[value="xp"]'), "Unknown mastery was displayed as rank zero");
    accountWithoutMastery = null;
    window.dispatchEvent(new Event("wfp:changed"));
    await until(() => ready(page) && (page === "home" ? $("#hero .facts") : !$("#status [data-v=todo]").disabled), "Confirmed progress did not return");
  }
  location.hash = "#farming?plan=relics";
  await until(() => $(".run-chance b")?.textContent === "10%", "Solo run estimates missing");
  const squad = $("[data-squad]");
  squad.value = "4"; squad.dispatchEvent(new Event("change"));
  await until(() => $(".run-chance b")?.textContent === "34.39%", "Matching relic estimates did not update");
  check($(".relic-runs li a").getAttribute("href") === "#fissures?era=Lith", "Planner linked an incompatible era");
  check($("#view").scrollWidth <= $("#view").clientWidth + 1, "Relic run list overflowed");
  const list = $(".relic-runs");
  list.style.maxWidth = "340px";
  check(list.querySelector(".run-targets").getBoundingClientRect().top >= list.querySelector(".run-chance").getBoundingClientRect().bottom &&
    list.scrollWidth <= list.clientWidth + 1, "Narrow run list cropped the chance or target");
  list.style.maxWidth = "";
  await visit("primes");
  const queuedPart = $('.prime-missing [data-detail="systems"]').closest("li");
  check(queuedPart.textContent.includes("1 in Foundry") && !queuedPart.querySelector("[data-relic], a"),
    "A part in the Foundry sent the player back to farm it again");
  $(".prime-set a[href*='frame=Caliban'][href*='part=main']").click();
  await until(() => ready("relics") && $('[data-frame-part="main"][aria-pressed="true"]'), "The missing blueprint link lost its target");
  check(document.querySelectorAll(".relic-entry").length === 1 && $(".relic-entry [data-relic]").dataset.relic === "Meso B2" &&
    $("[data-sort]").value === "chance", "Comparing a blueprint included another component");
  chooseRelicFilter("sort", "stock");
  check($(".relic-total")?.textContent === "16.83% across 4 copies" && !$(".relic-odds").textContent.includes("Radiant"),
    "Stack chance did not combine three Exceptional copies and one Flawless copy");
  check($(".relic-refinement.best")?.textContent.includes("Radiant") && document.querySelectorAll(".relic-refinement").length === 4,
    "The full refinement comparison did not show the best tier for a rare reward");
  $('[data-frame-part="chassis"]').click();
  check($('[data-frame-part="chassis"]').textContent.includes("Chassis - 1 per set (needed)") && $("#view").scrollWidth <= $("#view").clientWidth + 1 &&
    document.querySelectorAll(".relic-entry").length === 1 && $(".relic-entry [data-relic]").dataset.relic === "Lith T1",
    "Changing parts lost progress, matched another reward or overflowed");
  check($(".relic-refinement.best")?.textContent.includes("Intact") && document.querySelectorAll(".relic-refinement").length === 4,
    "The full refinement comparison did not show the best tier for a common reward");
  $("[data-owned]").click();
  await until(() => ready("relics") && $("[data-owned]").checked && $('[data-frame-part="chassis"][aria-pressed="true"]') &&
    $("[data-sort]").value === "stock", "Switching scope lost the part or odds sort");
  chooseRelicFilter("frame", "Lavos Prime");
  check(!$('[data-frame-part="chassis"]') && !new URLSearchParams(location.hash.split("?")[1]).has("part") &&
    $(".relic-targets")?.textContent.includes("Lavos"), "The next frame inherited the previous frame's part");
  await visit("primes");
  $(".prime-set a[href*='frame=Caliban']:not([href*='part='])").click();
  await until(() => ready("relics") && $("[data-frame]").value === "Caliban Prime", "Prime sets did not link to the frame's relics");
  check(!$("[data-owned]").checked && document.querySelectorAll(".relic-entry").length === 2, "Frame link did not open the full catalog");
  function chooseRelicFilter(key, value) {
    const filter = $("[data-" + key + "]");
    filter.value = value;
    filter.dispatchEvent(new Event("change"));
  }
  chooseRelicFilter("sort", "rare");
  check($(".relic-entry [data-relic]").dataset.relic === "Meso B2" && $(".relic-refinement.best strong")?.textContent === "10%",
    "Rarest frame reward or per-refinement chances missing");
  chooseRelicFilter("sort", "chance");
  const bestOdds = () => [...document.querySelectorAll(".relic-odds strong")].map(e => e.textContent);
  check($(".relic-entry [data-relic]").dataset.relic === "Lith T1" && bestOdds().join("/") === "Intact 25.33%/Flawless 6%",
    "Owned chances ranked the wrong refinement or included an unrelated drop");
  check(!$("[data-odds-hint]").hidden && $(".relic-entry:nth-child(2) .relic-odds").textContent.includes("Exceptional 4%") &&
    !$(".relic-entry:nth-child(2) .relic-odds").textContent.includes("Radiant") && $("#view").scrollWidth <= $("#view").clientWidth + 1,
    "Owned refinement breakdown omitted a held tier, included an unowned tier or overflowed");
  chooseRelicFilter("rarity", "Common");
  check(document.querySelectorAll(".relic-entry").length === 1 && $(".relic-targets").textContent.includes("Chassis") &&
    !$(".relic-targets").textContent.includes("Lavos"), "Different rewards satisfied the frame and rarity filters");
  chooseRelicFilter("rarity", "");
  $("[data-missing]").click();
  check(document.querySelectorAll(".relic-entry").length === 1 && $(".relic-targets").textContent.includes("Needed"), "Needed frame parts included owned drops");
  pendingRelicPick = true;
  window.dispatchEvent(new Event("wfp:changed"));
  await until(() => ready("relics") && $("[data-missing]").disabled, "An unsettled pick kept the missing filter active");
  check(!$(".relic-odds") && !$('[data-sort] option[value="chance"]') && !$('[data-sort] option[value="stock"]') &&
    !$("[data-parts]").textContent.includes("(needed)"), "Pending inventory still ranked owned odds or suggested shortages");
  check(!$("[data-missing]").checked && !$(".relic-guide").textContent.includes("Needed") &&
    document.querySelectorAll(".relic-entry").length === 2, "Unconfirmed shortages hid frame parts");
  pendingRelicPick = false;
  missingFoundrySync = true;
  window.dispatchEvent(new Event("wfp:changed"));
  await until(() => ready("relics") && bestOdds().length === 2, "Owned odds require inventory only");
  check($("[data-missing]").disabled && !$('[data-sort] option[value="need"]') &&
    !$(".relic-guide").textContent.includes("Needed"), "Missing Foundry data still suggested shortages");
  missingFoundrySync = false;
  window.dispatchEvent(new Event("wfp:changed"));
  await until(() => ready("relics") && !$("[data-missing]").disabled, "Missing parts did not recover after sync");
  check(bestOdds().length === 2, "Owned odds did not recover after sync");
  chooseRelicFilter("frame", "Nova Prime");
  check(new URLSearchParams(location.hash.split("?")[1]).get("frame") === "Nova Prime", "Frame link stayed on the previous target");
  $("[data-owned]").click();
  await until(() => ready("relics") && $("[data-browse-all]"), "No way back to unowned frame relics");
  $("[data-browse-all]").click();
  await until(() => ready("relics") && $(".relic-targets")?.textContent.includes("Nova Prime"), "Searching all relics lost the selected frame");
  check(!$(".relic-targets").textContent.includes("%") && $("#view").scrollWidth <= $("#view").clientWidth + 1, "Missing drop rates were invented or layout overflowed");
  check($(".relic-targets").textContent.includes("Drop chances unavailable") && !$(".relic-refinement.best"), "Unknown odds incorrectly selected a best refinement");
  $("[data-reset]").click();
  await until(() => ready("relics") && !$("[data-frame]").value && !$("[data-owned]").checked, "Reset kept the linked frame");
  const searchRelics = $("[data-search]");
  searchRelics.value = "pArIs"; searchRelics.dispatchEvent(new Event("input"));
  check($(".relic-entry details")?.open && $(".relic-entry mark")?.textContent === "Paris Prime Grip", "Matching rewards stayed hidden");
  searchRelics.value = ""; searchRelics.dispatchEvent(new Event("input"));
  check(!$(".relic-entry details").open && !$(".relic-entry mark"), "Clearing search kept old highlights");
  const first = $(".relic-entry");
  check(first.querySelector("[data-copy-name]")?.textContent === "Copy name", "Copy name action is missing from the relic card");
  check(first.innerText.includes("12.5% per reward roll") && first.innerText.includes("Void / Hepit"), "Drop percentage lost its mission source");
  first.querySelector("[data-sources]").click();
  await until(() => document.activeElement?.matches("[data-acquisition]"), "All drop sources did not focus the acquisition section");
  $("#drawer [data-close]").click();
  first.querySelector("a[href^='#fissures']").click();
  await until(() => ready("fissures"), "Relic did not open compatible fissures");
  check($("#list").textContent.includes("Circulus") && !$("#list").textContent.includes("Taveuni"), "Lith link mixed in incompatible missions or dropped Omnia");
  const bells = [...document.querySelectorAll("#list [data-watch]")];
  bells[0].click();
  await until(() => bells[0].getAttribute("aria-pressed") === "true", "Fissure alert was not saved");
  rejectNextSetting = true; bells[1].click();
  await until(() => !bells[1].disabled, "Failed watch left alerts disabled");
  check(bells[0].getAttribute("aria-pressed") === "true" && bells[1].getAttribute("aria-pressed") === "false", "A refused watch discarded an earlier saved alert");
  const notify = $("#notify"), wasChecked = notify.checked;
  rejectNextSetting = true; notify.click();
  await until(() => !notify.disabled, "Failed notification save left the box disabled");
  check(notify.checked === wasChecked, "Failed notification save left the checkbox in the wrong state");
  $("[data-fast-filter]").click();
  check($("#list").textContent.includes("Hepit") && !$("#list").textContent.includes("Circulus"), "Preset did not preview the level limit");
  $("[data-save-tracking]").click();
  await until(() => fixtures.settings.fissure_filter?.below === 40 && !$("#view [data-track-editor]").open, "Fissure tracking did not save");
  $("[data-track-editor] summary").click();
  $("[data-reset-tracking]").click();
  $("[data-save-tracking]").click();
  await until(() => fixtures.settings.fissure_filter?.below === 0 && !$("#view [data-track-editor]").open, "Fissure tracking did not clear");
  const search = $(".fissure-page [data-search]");
  search.value = "lua"; search.dispatchEvent(new Event("input"));
  check($("#list").querySelectorAll(".fis").length === 1 && $("#list .mine a").href.includes("fit=Omnia"), "Planet search lost the Omnia link");
  $("#list .mine a").click();
  await until(() => ready("relics") && $("[data-era]").value === "Omnia", "Fissure did not open compatible held relics");
  check($("[data-owned]").checked && $(".relic-guide").textContent.includes("Meso B2") && !$(".relic-guide").textContent.includes("Requiem"), "Wrong owned relics in Omnia catalog");
  for (const [page, endpoint] of [["relics","relics/guide"], ["fissures","fissures"]]) {
    await visit(page);
    if (page === "relics") {
      chooseRelicFilter("sort", "stock");
      check(bestOdds().length === 2, "No owned odds before the account switch");
    }
    holdNext(endpoint); window.dispatchEvent(new Event("wfp:changed")); await requested;
    const old = release;
    accountWithoutRelics = owner === "Alpha" ? "Beta" : "Alpha";
    $("#acctBtn").click(); $("#acctMenu [data-acct=" + accountWithoutRelics + "]").click();
    const unknown = () => page === "relics" ? $("[data-owned]")?.disabled && $(".relic-guide").textContent.includes("Requiem I")
      : $("[data-held]")?.disabled && $("#list").textContent.includes("Inventory unknown");
    await until(() => ready(page) && unknown(), "Incomplete sync hid farming locations or retained ownership");
    old(); await pause(20);
    check(unknown() && !$("#view").textContent.includes("compatible held") && !$("#view").textContent.includes("2 Intact"), "Old account ownership leaked into " + page);
    if (page === "relics") {
      check(!$(".relic-odds") && !$('[data-sort] option[value="chance"]') && !$('[data-sort] option[value="stock"]'), "A stale response restored old owned odds");
      check($("[data-missing]").disabled && !$("[data-frame]").value, "A new account inherited frame progress");
      chooseRelicFilter("frame", "Caliban Prime");
      check(document.querySelectorAll(".relic-entry").length === 2 && !$(".relic-targets").textContent.includes("Needed"), "Unknown ownership hid frame locations or invented a shortage");
    }
    accountWithoutRelics = null;
    window.dispatchEvent(new Event("wfp:changed"));
    await until(() => ready(page) && (page === "relics" ? !$("[data-owned]").disabled : !$("[data-held]").disabled), "A covering sync failed to restore ownership");
  }
  await visit("market");
  accountWithoutTrade = owner === "Alpha" ? "Beta" : "Alpha";
  $("#acctBtn").click(); $("#acctMenu [data-acct=" + accountWithoutTrade + "]").click();
  await until(() => ready("market") && $("#view").textContent.includes("complete inventory sync is needed"), "Trade kept the previous account's totals");
  check($("#railStatus").textContent.includes("2 inventory changes awaiting sync"), "Pending changes presented as synced");
  check([...document.querySelectorAll(".trade-summary b")].every(el => el.textContent === "Unknown"), "Partial holdings acquired a value");
  accountWithoutTrade = null; window.dispatchEvent(new Event("wfp:changed"));
  await until(() => $("#view").textContent.includes("1/2 stacks priced"), "Trade lost partial market coverage");
  setSort("[data-sort]", "ducats");
  check($("#view tbody tr .trade-total .duc")?.textContent === "90", "Trade sort did not show the value of the two extra copies");
  setSort("[data-sort]", "value");
  check($("#view tbody tr .trade-total .plat")?.textContent === "12", "Trade priced the reserved copy or lost the extra");
  await until(() => !$("#railStatus").textContent.includes("changes awaiting sync"), "Settled changes remained in the rail");
  const filter = $("[data-filter]");
  filter.value = "review"; filter.dispatchEvent(new Event("change"));
  check($("#view tbody").textContent.includes("Lex Prime Receiver") && !$("#view tbody").textContent.includes("Paris Prime String"), "Unverified filter included confirmed holdings");
  filter.value = "all"; filter.dispatchEvent(new Event("change"));
  const kimState = (await import("/js/main.js")).app;
  const previousDesktop = fixtures.state.desktop, previousOS = fixtures.state.os;
  fixtures.state.desktop = true;
  fixtures.state.os = "windows";
  window.dispatchEvent(new Event("wfp:changed"));
  await until(() => kimState.state?.desktop && kimState.state.os === "windows", "Missing Windows KIM fixture");
  holdNext("POST kim/transcript");
  location.hash = "#kim?contact=Marie";
  await requested;
  const finishMarie = release;
  check($("[data-chat]").disabled && $("[data-top-path]").hidden, "Numbered reply flashed before the transcript loaded");
  check($("[data-overlay-status]").textContent.includes("Turn on KIM") && $('.kim-overlay-status a').hash.includes("section=overlays"),
    "Disabled in-game hints had no setup action on the KIM page");
  const kimPage = (await import("/js/pages/kim.js")).default;
  const observed = active => ({ sources: { kimOverlay: { enabled: true, lastRead: "no-replies" }, tools: { tesseract: true }, eeLog: { active } } });
  kimPage.onState(observed(false));
  check($("[data-overlay-status]").textContent.includes("Waiting for Warframe"), "Missing game status");
  kimPage.onState(observed(true));
  check($("[data-overlay-status]").textContent.includes("reply buttons"), "Missing unreadable-replies status");
  kimPage.onState({ sources: { kimOverlay: { enabled: true }, tools: { tesseract: false } } });
  check($("[data-overlay-status]").textContent.includes("Install English OCR"), "Missing OCR setup status");
  fixtures.state.desktop = previousDesktop; fixtures.state.os = previousOS;
  location.hash = "#kim?contact=Lyon";
  await until(() => $("[data-chat]")?.selectedOptions[0]?.textContent.startsWith("Lyon opening "), "Contact selection did not load the opening lines");
  check($("[data-kim-goal]").value === "romance", "Romance was not the default for Lyon");
  const openingSearch = $("[data-opening-search]");
  openingSearch.value = "absent phrase";
  openingSearch.dispatchEvent(new Event("input"));
  check($("[data-opening-matches]").textContent.includes("No matching opening lines"), "Missing empty search feedback");
  const targetOpening = $("[data-chat]").options[2].textContent;
  openingSearch.value = targetOpening.slice(4).toUpperCase();
  openingSearch.dispatchEvent(new Event("input"));
  const target = [...document.querySelectorAll("[data-open-chat]")].find(button => button.textContent === targetOpening);
  check(target, "Partial opening search missed the conversation");
  target.click();
  check($("[data-chat]").selectedOptions[0].textContent === targetOpening && !openingSearch.value && document.activeElement === $("[data-chat]"),
    "Choosing a search result lost the conversation or keyboard focus");
  $("[data-kim-goal]").value = "chemistry";
  $("[data-kim-goal]").dispatchEvent(new Event("change"));
  check(location.hash.includes("goal=chemistry"), "The Chemistry choice was missing from the conversation link");
  check(!$(".kim-page input[type=file]") && [...$("[data-chat]").options].every(o => o.textContent.startsWith("Lyon opening ")), "KIM showed placeholder titles or an upload field");
  finishMarie();
  await pause(30);
  check($("[data-chat]").selectedOptions[0].textContent.startsWith("Lyon opening "), "A previous contact replaced the current chat");
  location.hash = "#kim?contact=Marie";
  await until(() => $("[data-chat]")?.selectedOptions[0]?.textContent.startsWith("Marie opening "), "Returning to the cached contact lost its titles");
  check($("[data-kim-goal]").value === "chemistry", "Changing contacts reset an explicit Chemistry preference");
  location.hash = "#kim?contact=Eleanor&tab=dialogue&chat=EleanorRank5Convo3";
  await until(() => $("[data-kim-route]"), "KIM did not plan a chat from bundled data");
  await until(() => $("[data-kim-retry]:not([hidden])"), "Missing retry after a failed dialogue download");
  $("[data-kim-retry]").click();
  await until(() => $(".kim-transcript ol")?.textContent.includes("Fixture <opening>"), "Exact opening did not load");
  check($("[data-top-reply]").textContent.startsWith("Complete fixture reply") && $("[data-top-ending] li"),
    "The recommended reply and full exchange did not open automatically");
  check(!$(".kim-transcript opening") && $(".kim-prompt").textContent.includes("Fixture <opening>") && !$(".kim-explore").open,
    "Downloaded dialogue was interpreted as markup or lost its wording");
  const selectedWording = $("[data-top-reply]").textContent;
  $("[data-replies-only]").click();
  check(getComputedStyle($(".kim-ending li:not(.kim-player-line)")).display === "none" && $(".kim-ending .kim-player-line").getClientRects().length,
    "Reply-only view lost the follow-up choices");
  $("[data-replies-only]").click();
  $(".kim-explore").open = true;
  const previewReply = $("[data-read-path]");
  $("[data-read-path]").click();
  check($("[data-path-transcript] ol").textContent.includes("Fixture <opening>") &&
    $("[data-path-transcript] ol").textContent.includes("Complete fixture reply"), "Full path preview lost the dialogue");
  check($("[data-path-transcript]").textContent.includes("Chemistry") && $("[data-path-transcript] ol li"),
    "Preview from a recommended reply lost its score or transcript");
  $("[data-close-preview]").click();
  check(!$("[data-path-transcript]").hasChildNodes() && document.activeElement === previewReply,
    "Closing the preview did not restore focus to the reply");
  $(".kim-explore").open = false;
  $("[data-guide-next]").click();
  check($(".kim-transcript ol").textContent.includes(selectedWording), "Chosen reply missing from the conversation");
  ($("[data-guide-back]") ?? $("[data-back]")).click();
  check(transcriptAttempts === 2, "Following a branch downloaded the same transcript again");
  check($("[data-kim-transcript]").hash.startsWith("#Rank_5_-_Close") && $("[data-kim-live]").hidden &&
    !$(".kim-page input[type=file]"), "Planning required a live reading or a dialogue reference");
  const romanceGoal = $("[data-kim-goal]");
  romanceGoal.value = "romance";
  romanceGoal.dispatchEvent(new Event("change"));
  const top = $("[data-top-path]");
  check(top.textContent.includes("Starts dating") && top.querySelector(".kim-top-checks a"),
    "The automatic romance path lost its relationship outcome or requirements");
  const branches = top.querySelector("[data-tied-path]");
  const firstEnding = top.querySelector("[data-top-ending]").textContent;
  check(branches?.options.length > 1, "Tied follow-ups for the same reply were hidden");
  branches.selectedIndex = 1;
  branches.dispatchEvent(new Event("change"));
  check(top.querySelector("[data-top-ending]").textContent !== firstEnding, "The alternate follow-up kept the first transcript");
  const situations = top.querySelector("[data-tied-situation]");
  const firstChecks = top.querySelector(".kim-top-checks").textContent;
  check(situations?.options.length > 1, "Tied routes with different requirements were hidden");
  situations.selectedIndex = 1;
  situations.dispatchEvent(new Event("change"));
  check(top.querySelector(".kim-top-checks").textContent !== firstChecks, "The alternate route kept the first requirements");
  const tied = top.querySelector("[data-tied-reply]");
  check(tied?.options.length > 1, "Tied romance replies were hidden");
  tied.selectedIndex = 1;
  const alternative = tied.selectedOptions[0].textContent;
  tied.dispatchEvent(new Event("change"));
  check(top.querySelector("[data-top-reply]").textContent === alternative && top.querySelector("[data-top-ending] li"),
    "Selecting an equally good reply failed to replace the automatic conversation");
  check($("[data-scenario]").selectedOptions[0].textContent === "Not dating Eleanor",
    "Romance planning started in the already-dating situation");
  check(location.hash.includes("goal=romance") && $("[data-kim-route] .pill.good")?.textContent === "Starts dating",
    "Romance mode did not prefer a dating route with the chosen conditions");
  $("[data-kim-romance]").open = true;
  await until(() => $("[data-kim-romance-chats] a[href*='EleanorRank5Convo3']"), "Missing shortcut to a romance chat");
  $(".kim-all-replies").open = true;
  $("[data-all-outcomes]").open = true;
  await until(() => $("[data-all-outcomes] [data-kim-route]"), "Can't browse all follow-up paths without a live reading");
  check($("[data-all-outcomes] .kim-path-steps li"), "The branched walkthrough did not show follow-up replies");
  location.hash = "#kim?contact=Kaya&tab=dialogue&goal=romance";
  await until(() => $(".kim-contact h2")?.textContent === "Kaya", "KIM did not change contacts");
  check(!$("[data-kim-goal]") && !$("[data-kim-romance]"), "A platonic contact got a romance goal");
  // Render frames with the same packaged HTML, native message bridge and bounds
  // used by the overlay host. All values and backgrounds belong to this fixture.
  const stage = document.createElement("section");
  stage.innerHTML = '<h1>Overlay samples</h1><div data-reward-frame></div><div data-secondary style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start"></div>';
  $("#view").replaceChildren(stage);
  const theme = innerWidth >= 1000 ? "abyssal" : "verdigris";
  async function hud(parent, kind, width, height, result, boxes, style) {
    const frame = document.createElement("iframe");
    frame.title = kind;
    frame.style.cssText = "border:0;display:block;max-width:100%;margin-bottom:16px";
    frame.width = width; frame.height = height;
    frame.src = "/fixture-overlay-" + theme + ".html";
    parent.append(frame);
    await until(() => frame.contentDocument?.body?.dataset.bridge === "ready", kind + " bridge");
    frame.contentWindow.deliver(JSON.stringify({kind, result, boxes, unit:1, style}));
    check(frame.contentDocument.documentElement.dataset.theme === theme, "Wrong overlay theme");
    return frame.contentDocument;
  }
  const wide = innerWidth >= 1000, count = wide ? 4 : 2, step = 226;
  const items = [{name:"Ash Prime Systems Blueprint", price:24, have:1, needed:2, ducats:65}, {name:"Forma Blueprint", price:null, have:null},
    {name:"Braton Prime Barrel", price:4, have:2, needed:0, ducats:15}, {name:"Fragor Prime Head", price:8, have:0, vaulted:true, ducats:45}].slice(0, count);
  const rewards = await hud(stage.querySelector("[data-reward-frame]"), "rewards", step*count, 86,
    {items, best:items[0].name}, items.map((_,i) => [i*step,0,step-6,86]), "collection");
  check(rewards.querySelectorAll(".slot").length === count && rewards.body.textContent.includes("Awaiting sync"), "Missing incomplete reward slot");
  const name = rewards.querySelector(".best .name");
  await rewards.fonts.load(rewards.defaultView.getComputedStyle(name).font, name.textContent);
  check(name.clientWidth > 0 && name.scrollWidth <= name.clientWidth, "Top quote cut off the sample reward name");
  const base = frame => frame.defaultView.getComputedStyle(frame.querySelector(".slot,.riven,.farming-hud")).backgroundColor;
  const riven = await hud(stage.querySelector("[data-secondary]"), "riven", 330, 286,
    {weapon:"Rubico", positives:2, negatives:0, stats:[{stat:"Critical Chance",grade:"A",value:101.2,deviation:6},
      {stat:"Critical Damage",grade:"B",value:80.5,deviation:-3},
      {stat:"Zoom",grade:"C",value:12,deviation:12,outOfRange:true}],market:{lowest:34,count:3}}, []);
  check(riven.querySelectorAll(".roll").length === 2 && riven.querySelector(".roll .below") && riven.querySelector(".grade.c").textContent === "Check" &&
    riven.querySelector(".riven").scrollHeight <= 286, "Uncertain Riven grade or clipped panel");
  const farming = await hud(stage.querySelector("[data-secondary]"), "farming", 370, 95,
    {rows:[{name:"Ash Prime", detail:"Need 2 systems"},{name:"Forma",detail:"1 still needed"}],confirmed:wide,anchor:"bottom-right"}, []);
  check(farming.body.textContent.includes("Need 2 systems") === wide, "Incomplete farming detail shown");
  check(farming.querySelector(".farming-hud__goal").getBoundingClientRect().height === (wide ? 34 : 24), "Incorrect goal height");
  const panel = farming.querySelector(".farming-hud").getBoundingClientRect();
  check(panel.bottom === 95 && (wide || panel.height <= 75), "Waiting panel lost its bottom anchor or reserved empty rows");
  check(base(riven) === base(farming) && base(riven) !== "rgba(0, 0, 0, 0)", "HUD palettes differ or are transparent");
  receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample" }));
  await until(() => kimAdvice, "Automatic KIM hint did not reach the overlay host");
  const advice = kimAdvice;
  check(advice.id === "sample" && advice.contact === "Eleanor" && advice.replies[0].number === 2, "KIM hint lost the matched contact or reply order");
  const kimHud = await hud(stage.querySelector("[data-secondary]"), "kim", 455, 106, advice, []);
  check(kimHud.body.dataset.bridge === "kim-rendered" && kimHud.querySelector(".kim-hud li").textContent.includes("Reply 2") &&
    kimHud.querySelector(".kim-hud b").textContent === kimReplies[0] &&
    kimHud.querySelector(".kim-hud").scrollHeight <= 106, "KIM overlay clipped or changed the visible choice");
  await pause(200);
  if (new URLSearchParams(location.search).get("preview") === "relic-planner") {
    location.hash = "#farming?plan=relics&squad=4";
    await until(() => $(".run-chance b")?.textContent === "34.39%", "Planner preview missing");
  }
  const kim = "#kim?contact=Eleanor&tab=";
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "marie-ending" }));
  check(kimAdvice.id === "marie-ending" && kimAdvice.contact === "Marie" && kimAdvice.replies[0].number === 1 &&
    kimAdvice.replies[0].text === "Oh? What happened?", "Marie's short end option suppressed the overlay hint");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "court-start", sequence: 10 }));
  check(kimAdvice.id === "court-start" && kimAdvice.romance && kimAdvice.replies[0].number === 2 &&
    kimAdvice.replies[0].text === courtship[0] && kimAdvice.earlier.includes("I promise to come back.") &&
    kimAdvice.otherwise.includes(courtship[1]), "Live romance did not explain the earlier choice and the Chemistry fallback");
  const conditionalAdvice = kimAdvice;
  const conditionalHud = await hud(stage.querySelector("[data-secondary]"), "kim", 455, 310, conditionalAdvice, []);
  check(conditionalHud.querySelector(".kim-rule").textContent.includes("EarlierPromise") &&
    conditionalHud.querySelector(".kim-earlier").textContent.includes("I promise to come back.") &&
    conditionalHud.querySelector(".kim-hud").scrollHeight <= 310, "The HUD lost the earlier reply");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "court-next", previous: "court-start", sequence: 11 }));
  check(kimAdvice.id === "court-next" && kimAdvice.replies[0].text === courtship[2] && !kimAdvice.rule,
    "The next menu failed to replace the first romance reply or repeated a proven requirement");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "court-start", sequence: 10 }));
  check(kimAdvice.id === "court-next", "A delayed desktop message replaced the newer reply");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample" }));
  location.hash = kim + "gifts";
  await until(() => $(".kim-grid tbody")?.textContent.includes("Hanging Planter"), "Eleanor's gifts did not load");
  check($(".kim-grid tbody tr")?.textContent.includes("Hanging Planter") &&
    $(".kim-grid tbody tr").textContent.includes("+20"), "Chemistry sort did not suggest the planter");
  const sort = $("[data-gift-sort]");
  sort.value = "value";
  sort.dispatchEvent(new Event("change"));
  check($(".kim-grid tbody tr")?.textContent.includes("Hanging Planter"), "Gift value sort lost the planter");
  location.hash = kim + "unlocks&flag=EleanorChristopher2&value=true";
  await until(() => $("[data-unlock-results]")?.textContent.includes(kimOpening), "Missing second Christopher unlock");
  check($("[data-unlock-results]").textContent.includes("What happened to Christopher"), "Missing earlier Christopher unlock");
  location.hash = kim + "dialogue";
  await until(() => $("[data-chat]"), "KIM conversation picker did not load");
  const chats = $("[data-chat]");
  chats.value = [...chats.options].find(option => option.textContent.includes(kimOpening)).value;
  chats.dispatchEvent(new Event("change"));
  await until(() => $("[data-kim-route]"), "KIM recommendations did not open from the conversation picker");
  check(!$("[data-line]").value && $("[data-dialogue-step] [data-follow]").textContent === kimReplies[0],
    "The automatically observed starting reply was not used in the dialogue guide");
  check($("[data-kim-live]").textContent.includes(kimReplies[0]) &&
    $("[data-kim-live]").textContent.includes(kimReplies[1]), "The live menu did not show all visible reply wording");
  check($(".kim-path-steps li")?.textContent.includes(kimFollowUp), "Follow-up choices were hidden");
  const unlock = $("[data-kim-route] a[href*='flag=EleanorChristopher2']");
  check(unlock, "Recommended path lost its unlock link");
  unlock.click();
  await until(() => $("[data-unlock-results]")?.textContent.includes("What happened to Christopher"), "KIM path unlock did not open");
  history.back();
  await until(() => $("[data-kim-route]"), "KIM did not restore the selected conversation after opening an unlock");
  const firstPath = $(".kim-path-steps").textContent;
  const more = $("[data-route-page='1']");
  more.click();
  check($(".kim-path-steps").textContent !== firstPath, "More paths lost the equal-gain alternatives");
  $("[data-route-page='-1']").click();
  check($(".kim-path-steps").textContent === firstPath, "Returning to the best paths lost the first route");
  receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample-opening" }));
  await until(() => $("[data-chat]").selectedOptions[0].textContent === kimOpening, "The automatically read opening did not name the conversation");
  check($("[data-kim-live] a[href*=':~:text=']") && !$(".kim-page input[type=file]"), "The live menu did not link the matching wiki opening");
  $("[data-kim-live] a[href*='seen=last']").click();
  await until(() => $("[data-dialogue-step]")?.textContent.includes("Following the menus read in Warframe"), "Following the live menu did not open the matched step");
  check($("[data-dialogue-step] [data-follow]").textContent === kimReplies[0], "The live guide lost the exact reply");
  receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample-new-menu" }));
  await until(() => $("[data-dialogue-step] [data-follow]")?.dataset.follow === "0", "Following the game did not advance to the next observed menu");
  check($("[data-dialogue-step] [data-follow]").textContent === kimReplies[0], "The automatic refresh changed the reply wording");
  const liveGoal = $("[data-kim-goal]");
  liveGoal.value = "chemistry";
  liveGoal.dispatchEvent(new Event("change"));
  check(location.hash.includes("seen=last"), "Changing the planning goal quietly stopped following Warframe");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample-opening" }));
  check($("[data-dialogue-step] [data-follow]").dataset.follow === "1", "Changing goals froze the guide on the last menu");
  $("[data-stop-following]").click();
  check(!location.hash.includes("seen=last"), "Stop following kept the live route");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample-new-menu" }));
  check($("[data-dialogue-step] [data-follow]").dataset.follow === "1", "A later scan replaced the paused guide");
  $("[data-kim-live] a[href*='seen=last']").click();
  await until(() => $("[data-dialogue-step] [data-follow]")?.dataset.follow === "0", "Resume following did not restore the last observed menu");
  $(".kim-find-line").open = true;
  $("[data-line]").value = ["...", ...kimReplies].join("\n");
  $("[data-line]").form.requestSubmit();
  await until(() => $("[data-match]"), "English KIM line not found");
  $("[data-match]").click();
  check($(".kim-matched")?.textContent.includes("Matched reply"), "Matched reply not highlighted");
  check($("[data-dialogue-step]").textContent.includes("Can't chat right now"), "A second pasted reply was omitted from the comparison");
  $(".kim-matched [data-follow]").click();
  check($("[data-back]") && $("[data-dialogue-step]").textContent.includes("EleanorChristopher2"), "Following a reply lost its conditions");
  $("[data-back]").click();
  check($(".kim-matched")?.textContent.includes("Matched reply"), "Previous choice was not restored");
  check($("#view").scrollWidth <= $("#view").clientWidth + 1, "KIM overflowed");
  $(".kim-find-line").open = false;
  await receiveDesktop(JSON.stringify({ kind: "kim-reset", sequence: 12 }));
  check($("[data-kim-live]").hidden, "A new game session kept the previous contact's observed menu");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "sample-opening", sequence: 13 }));
  location.hash = "#kim?contact=Marie&tab=dialogue&seen=last";
  await until(() => $("[data-follow-status]:not([hidden])") && $(".kim-contact h2")?.textContent === "Eleanor" &&
    location.hash.includes("contact=Eleanor"), "An old follow link showed the wrong contact");
  holdNext("POST kim/menu");
  const delayedMenu = receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "marie-ending", sequence: 14 }));
  await requested;
  const previousHint = kimAdvice;
  const nextKimOwner = owner === "Alpha" ? "Beta" : "Alpha";
  $("#acctBtn").click();
  $("#acctMenu [data-acct=" + nextKimOwner + "]").click();
  await until(() => ready("kim") && $("#acctBtn").textContent.includes(nextKimOwner) && $("[data-kim-live]"), "KIM account change did not finish");
  check($("[data-kim-live]").hidden, "KIM exposed the previous account's last menu");
  check(!$("[data-chat]").value && !$("[data-dialogue-step] [data-follow]") &&
    $("[data-follow-label]").textContent.includes("Waiting"), "Following kept the old conversation after an account switch");
  release();
  await delayedMenu;
  check($("[data-kim-live]").hidden && kimAdvice === previousHint, "A delayed KIM read restored the previous account's hint");
  await receiveDesktop(JSON.stringify({ kind: "kim-menu", id: "marie-ending", sequence: 15 }));
  await until(() => $(".kim-contact h2")?.textContent === "Marie" && $("[data-dialogue-step] [data-follow]"), "Following did not resume on the new account");
  const resumedReply = $("[data-dialogue-step] [data-follow]").textContent;
  check(resumedReply === "Oh? What happened?", "Wrong reply after account switch: " + resumedReply);
  if (new URLSearchParams(location.search).get("preview") === "kim") {
    if (innerWidth < 1000) {
      location.hash = kim + "unlocks&flag=EleanorChristopher2&value=true";
      await until(() => $("[data-unlock-results]")?.textContent.includes(kimOpening), "KIM unlocks lost the observed opening");
    }
    location.hash = kim + "dialogue&chat=EleanorRank5Convo3&goal=romance";
    await until(() => $("[data-top-path]:not([hidden])")?.textContent.includes("Starts dating"), "Romance preview did not open");
    $("[data-top-path]").scrollIntoView({ block: "start" });
    check($("#view").scrollWidth <= $("#view").clientWidth + 1, "The recommended conversation overflowed");
  }
  if (new URLSearchParams(location.search).get("preview") === "kim-overlay") {
    const preview = document.createElement("section");
    $("#view").replaceChildren(preview);
    await hud(preview, "kim", 455, 310, conditionalAdvice, []);
    preview.scrollIntoView();
  }
  check(issues.length === 0, issues.join("; "));
}
try {
  await run();
  document.body.dataset.checks = checks;
  document.body.dataset.result = "passed";
} catch (e) {
  document.body.dataset.result = e.stack || e.message;
}
const reportPath = new URLSearchParams(location.search).get("report");
if (/^\/result-[a-f0-9]{32}$/.test(reportPath)) {
  await requestPage(reportPath, { method: "POST", body: JSON.stringify({
    "data-result": document.body.dataset.result,
    "data-checks": document.body.dataset.checks
  }) });
}
