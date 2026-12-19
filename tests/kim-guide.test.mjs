import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { liveReplyAdvice, dialogueOpeners, emptyState, flagRoutes, giftOrder, groupRoutes, matchLine, matchScreenshot, matchVisibleOpeners, nextStep, normalizeLine, prepareGraph, rankReplies, recommendReplies, requirements, takeReply, topReplyPaths } from "../web/js/kim-guide.mjs";
import { romanceChats, romanceOutcome, romanceProfile } from "../web/js/kim-romance.mjs";
import { followVisibleMenu, visibleKimMenu } from "../web/js/kim-guide.mjs";

const load = name => JSON.parse(readFileSync(new URL("../web/data/kim/" + name + ".json", import.meta.url), "utf8"));
const data = load("index");
const eleanor = prepareGraph(load("Eleanor"));
const hash = line => createHash("sha256").update(normalizeLine(line).join(" ")).digest("hex").slice(0, 20);

test("Marie gets the same hint when OCR drops the final diamond, only with her opening visible", async t => {
  t.mock.method(globalThis, "fetch", async path => ({ ok: true, json: async () => load(path.split("/").pop().slice(0, -5)) }));
  const rows = ["Bonjour ! I have to tell you the silliest thing.", "Oh? What happened?", "[End.]"].map((text, i) =>
    ({ text, x: 40, y: 25 + i * 36, height: 18, bullet: i ? 20 : null }));
  const exact = await visibleKimMenu(rows);
  assert.equal(exact.match.tag, "MarieRank5Convo5");
  const extra = { ...rows[2], y: 240, text: "Another disconnected choice" };
  assert.equal(!!await visibleKimMenu([...rows, extra]), false, "A fragment of the visible choices is unsafe");
  rows[2].bullet = null;
  const recovered = await visibleKimMenu(rows);
  assert.deepEqual(recovered.match.captions, exact.match.captions);
  const score = (outcome, state) => romanceOutcome(romanceProfile("Marie"), outcome, state).priority;
  assert.equal(liveReplyAdvice(recovered.graph, recovered.match, score)[0].text, "Oh? What happened?");
  assert.equal(await visibleKimMenu(rows.slice(1)), null);
  const wrapped = [rows[0], { ...rows[1], text: "Oh? What" },
    { ...rows[1], bullet: null, y: 85, text: "happened?" }, { ...rows[2], y: 121 }];
  assert.deepEqual((await visibleKimMenu(wrapped))?.match.captions, exact.match.captions);
  assert.equal(await visibleKimMenu(wrapped.slice(1)), null);
  rows[2].x = 200;
  assert.equal(await visibleKimMenu(rows), null);
});

test("full transcript previews keep each condition's NPC ending with the chosen reply", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1]], ["m", [2]], ["r", [3]], ["?", [4], [5], "Story"],
    ["m", [6]], ["m", [6]], ["e"]
  ] });
  const [{ options, state }] = nextStep(graph, [0]).results;
  const [reply] = rankReplies(graph, options, state, { transcript: true });
  const [route] = groupRoutes(reply.outcomes);
  const automatic = topReplyPaths(recommendReplies([reply]));
  const cases = [...automatic.get(0).values()];
  assert.equal(cases.length, 2);
  for (const row of cases) assert.deepEqual(row.paths[0].trace, [1, 2, row.conditions[0].value ? 4 : 5]);
  assert.equal(route.variants.length, 2);
  for (const { conditions, trace } of route.variants) {
    assert.deepEqual(trace, [1, 2, conditions[0].value ? 4 : 5]);
  }
});

test("the automatic chooser keeps top ties and separates conditional fallback recommendations", () => {
  const row = (index, gain, priority) => ({ index, outcome: { gain, priority, conditions: [], paths: [[]] } });
  const rows = [row(3, 10, 2), row(1, 10, 2), row(0, 5, 2), row(2, 20, 0), row(4, 10, 0)];
  assert.deepEqual([...topReplyPaths(rows, o => o.priority).keys()], [3, 1]);
  assert.equal(topReplyPaths([]).size, 0);
});

test("the bundled guide validates every contact, chat and transition", () => {
  let chats = 0;
  for (const contact of data.contacts) {
    const graph = prepareGraph(load(contact.key));
    assert.equal(graph.starts.length, contact.chats);
    for (const [id] of graph.starts) {
      const step = nextStep(graph, [id]);
      assert.ok(step.results.length || step.incomplete);
      for (const { options, state } of step.results) for (const reply of rankReplies(graph, options, state))
        assert.ok(reply.outcomes.length || reply.incomplete);
    }
    chats += contact.chats;
    for (const hashes of Object.values(graph.lookup))
      assert.ok(hashes.every(hash => /^[a-f0-9]{20}$/.test(hash)));
  }
  assert.equal(chats, 498);
  assert.equal(data.contacts.length, 14);
  assert.equal(data.contacts.filter(c => c.gifts.length).length, 6);
});

test("an opening or exact reply finds Eleanor's Christopher conversation", async () => {
  const found = await matchLine(eleanor, "Always here for you");
  assert.ok(found.matches.some(match => match.tag === "EleanorRank5Convo8"));
  const exact = await matchLine(eleanor, "Always here for you. What’s on your mind?");
  assert.ok(exact.exact);
  assert.ok(exact.matches.some(match => match.tag === "EleanorRank5Convo8" &&
    match.options.includes(match.id) && eleanor.nodes[match.id][0] === "r"));
  assert.deepEqual((await matchLine(eleanor, "no such KIM line exists in this snapshot")).matches, []);
});

test("short KIM replies match exactly and punctuation yields a safe empty result", async () => {
  const graph = prepareGraph({ starts: [[0, "Short"]], nodes: [
    ["s", [1]], ["r", [2]], ["e"]
  ], lookup: {1: [hash("No.")]} });
  assert.deepEqual((await matchLine(graph, "No.")).ids, [1]);
  assert.deepEqual(await matchLine(graph, "..."), { matches: [], exact: false, ids: [] });
});

test("the Christopher flag links to its earlier chat and the in-chat fallback", () => {
  const routes = flagRoutes(eleanor, "EleanorChristopher2");
  assert.deepEqual([...new Set(routes.map(route => route.tag))].sort(), ["EleanorRank5Convo2", "EleanorRank5Convo8"]);
  assert.ok(routes.some(route => route.tag === "EleanorRank5Convo8" &&
    requirements(route.state).some(condition => condition.key === "EleanorChristopher2" && condition.value === false)));
  assert.ok(routes.every(route => route.effect[0] === "=" && route.effect[2] === "EleanorChristopher2"));
  assert.ok(flagRoutes(prepareGraph(load("Roathe")), "HellStory", "counter").length >= 21);
});

test("same Chemistry keeps both replies and conditional routes with different unlocks", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [6]], ["?", [4], [5], "Story"],
    ["=", [6], "UnlockedA"], ["=", [6], "UnlockedB"], ["+", [7], 10], ["e"]
  ] });
  const [{ options, state }] = nextStep(graph, [0]).results;
  const ranked = rankReplies(graph, options, state);
  assert.deepEqual(ranked.map(reply => reply.best), [10, 10]);
  assert.deepEqual(ranked[0].outcomes.map(outcome => outcome.conditions[0].value).sort(), [false, true]);
  assert.deepEqual(ranked[0].outcomes.map(outcome => outcome.effects[0][1]).sort(), ["UnlockedA", "UnlockedB"]);
  const known = { ...emptyState(), flags: { Story: false } };
  assert.equal(rankReplies(graph, options, known)[0].outcomes[0].effects[0][1], "UnlockedB");
  assert.equal(takeReply(graph, options, 0, known)[0].results[0].state.gain, 10);
});

test("ordered flag checks and counter increments rule out impossible Chemistry", () => {
  const graph = prepareGraph({ starts: [], lookup: {}, nodes: [
    ["r", [1]], ["#", [2], "Count", 1],
    ["%", [["x >= 4", [3]], ["x >= 3", [5]], ["false", [7]]], "Count"],
    ["&", [["A, B", [4]], ["A", [6]], ["false", [7]]]],
    ["+", [7], 30], ["+", [7], 10], ["+", [7], 20], ["e"]
  ] });
  const state = { ...emptyState(), counters: { Count: { ranges: [[3, 3]], offset: 0 } }, flags: { A: true, B: false } };
  const [reply] = rankReplies(graph, [0], state);
  assert.equal(reply.best, 20);
  assert.equal(reply.outcomes.length, 1);
});

test("recommended replies keep tied follow-ups and preserve conditional alternatives", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2, 3]], ["r", [4]], ["r", [7]], ["r", [8]],
    ["?", [5, 6], [9], "Story"], ["r", [10]], ["r", [10]], ["+", [11], 12],
    ["+", [11], 5], ["+", [11], 6], ["+", [11], 20], ["e"]
  ] });
  const [{ options, state }] = nextStep(graph, [0]).results;
  const recommended = recommendReplies(rankReplies(graph, options, state));
  assert.deepEqual(recommended.map(({ index, outcome }) => [index, outcome.gain]), [[0, 20], [1, 12]]);
  const first = recommended[0].outcome;
  assert.deepEqual(first.conditions.map(({ key, value }) => [key, value]), [["Story", true]]);
  assert.deepEqual(groupRoutes([first]).map(route => route.steps[0].id), [5, 6]);
  const knownFalse = { ...emptyState(), flags: { Story: false } };
  assert.deepEqual(recommendReplies(rankReplies(graph, options, knownFalse)).map(row => row.index), [1]);
});

test("Eleanor's Christopher walkthrough contains follow-up clues and both flag paths", () => {
  const start = eleanor.starts.find(([, tag]) => tag === "EleanorRank5Convo8")[0];
  const [{ options, state }] = nextStep(eleanor, [start]).results;
  const recommendations = recommendReplies(rankReplies(eleanor, options, state));
  const top = recommendations.filter(({ outcome }) => outcome.gain === 20);
  assert.ok(recommendations.every(({ index }) => index === 0), "Ending early should not be recommended in any starting state");
  assert.equal(eleanor.replyNotes[options[top[0].index]], "Offer to hear Eleanor out");
  assert.ok(top.every(({ outcome }) => outcome.paths.every(steps => steps.length)));
  const routes = groupRoutes(top.map(({ outcome }) => outcome));
  assert.ok(routes.some(route => route.variants.some(variant => variant.conditions.some(x => x.key === "EleanorChristopher2" && x.value === true))));
  assert.ok(routes.some(route => route.variants.some(variant => variant.effects.some(effect => effect[1] === "EleanorChristopher2"))));
});

test("the pre-chat guide can show a lower-paying branch with the same requirements and effects", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1]], ["r", [2, 3]], ["r", [4]], ["r", [5]], ["+", [6], 5], ["+", [6], 10], ["e"]
  ] });
  const [{ options, state }] = nextStep(graph, [0]).results;
  assert.deepEqual(groupRoutes(rankReplies(graph, options, state)[0].outcomes).map(route => route.gain), [10]);
  const all = rankReplies(graph, options, state, { allGains: true });
  assert.deepEqual(groupRoutes(all[0].outcomes).map(route => [route.gain, route.steps[0].number]), [[10, 2], [5, 1]]);
});

test("romance prefers an unlock over Chemistry and retains alternatives for other flag states", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2, 3, 4]], ["r", [5]], ["r", [6]], ["r", [8]], ["r", [5]],
    ["?", [9], [10], "EarlierTalk"], ["=", [7], "AmirNoDate"], ["+", [12], 20], ["+", [12], 10],
    ["=", [11], "AmirWillDate"], ["e"], ["+", [12], 5], ["e"]
  ] });
  const profile = romanceProfile("Jabir");
  const [{ options, state }] = nextStep(graph, [0]).results;
  const ranked = rankReplies(graph, options, state);
  assert.deepEqual(recommendReplies(ranked).map(row => row.index), [1]);
  const paths = recommendReplies(ranked, outcome => romanceOutcome(profile, outcome, state).priority);
  assert.deepEqual(paths.map(({ index, outcome }) => [index, outcome.gain, outcome.conditions[0]?.value]),
    [[0, 5, true], [3, 5, true], [2, 10, undefined]]);
  const known = { ...state, flags: { EarlierTalk: false } };
  assert.deepEqual(recommendReplies(rankReplies(graph, options, known), outcome => romanceOutcome(profile, outcome, known).priority)
    .map(row => row.index), [2]);
});

test("romance outcomes use the last flag write and ignore unrelated contacts", () => {
  const profile = romanceProfile("Eleanor");
  const blocked = { key: profile.block, value: true };
  const status = (effects, conditions = [], flags = {}) => romanceOutcome(profile, { effects, conditions }, { flags }).label;
  assert.equal(status([["=", profile.block], ["!", profile.block]]), "Clears a dating block");
  assert.equal(status([["!", profile.block], ["=", profile.block]]), "Dating blocked");
  assert.equal(status([], [blocked]), "Dating blocked");
  assert.equal(status([["=", "AmirDating"]]), "");
  assert.equal(status([["!", profile.dating]], [], { [profile.dating]: true }), "Ends the relationship");
  assert.equal(status([["=", profile.dating]], [], { [profile.dating]: true }), "");
});

test("real romance chats beat a higher Chemistry route where a date is available", () => {
  const profile = romanceProfile("Eleanor");
  const start = eleanor.starts.find(([, tag]) => tag === "EleanorRank5Convo3")[0];
  const comparisons = nextStep(eleanor, [start]).results.map(({ options, state }) => {
    const ranked = rankReplies(eleanor, options, state);
    const chemistry = new Set(recommendReplies(ranked).map(row => row.outcome));
    const romance = recommendReplies(ranked, outcome => romanceOutcome(profile, outcome, state).priority);
    return romance.some(({ outcome }) => !chemistry.has(outcome) &&
      romanceOutcome(profile, outcome, state).label === "Starts dating");
  });
  assert.ok(comparisons.some(Boolean));
  assert.deepEqual(data.contacts.filter(({ key }) => !romanceProfile(key)).map(({ key }) => key),
    ["Flare", "Kaya", "MinervaVelemir", "Loid", "Hex"]);
  for (const { key } of data.contacts) {
    const profile = romanceProfile(key);
    if (!profile) continue;
    const chats = romanceChats(prepareGraph(load(key)), profile);
    assert.ok(chats.some(([, labels]) => labels.has("Starts dating")), key);
    if (profile.opens) assert.ok(chats.some(([, labels]) => labels.has("Opens a dating option")), key);
  }
});

test("gift ranking handles ties, with shop prices from the supplied wiki", () => {
  const gifts = data.contacts.find(contact => contact.key === "Eleanor").gifts;
  assert.deepEqual(giftOrder(gifts, "gain")[0], ["KineBasik Hanging Planter", 10000, 1, 20]);
  const amir = data.contacts.find(contact => contact.key === "Jabir").gifts;
  assert.deepEqual(giftOrder(amir, "value").at(-1), ["Kinemantik 256 GPU", 70000, 2, 10]);
  assert.ok(data.contacts.find(contact => contact.key === "Arthur").gifts.some(([name, cost]) => name === "Kinemantik Announce" && cost === 30000));
});

test("the screenshot matches a player-initiated menu in the actual screen order", async () => {
  const graph = prepareGraph({ starts: [[0, "PlayerInitiates"]], nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["+", [4], 20], ["e"]
  ], lookup: {1: [hash("Ask about yesterday's plans")], 2: [hash("Talk another time")]} });
  const block = [
    { text: "Talk another time", bullet: 10, x: 30, y: 80, height: 20 },
    { text: "Ask about", bullet: 10, x: 30, y: 120, height: 20 },
    { text: "yesterday's plans", bullet: null, x: 30, y: 147, height: 20 }
  ];
  const [found] = await matchScreenshot(graph, block);
  assert.equal(found.tag, "PlayerInitiates");
  assert.deepEqual(found.captions, [[2, "Talk another time"], [1, "Ask about yesterday's plans"]]);
  const [{ options, state }] = found.results;
  assert.deepEqual(options, [2, 1]);
  assert.equal(recommendReplies(rankReplies(graph, options, state))[0].index, 1);
  assert.deepEqual(liveReplyAdvice(graph, found), [{ number: 2, checks: [], text: "Ask about yesterday's plans" }]);
  assert.deepEqual(await matchScreenshot(graph, block.slice(0, 1)), []);
  assert.deepEqual(await matchScreenshot(graph, block.map(line => ({ ...line, bullet: null }))), []);
  graph.starts.push([0, "SameOptionsInAnotherChat"]);
  assert.equal((await matchScreenshot(graph, block)).length, 2);
});

test("a four-line reply stays with the next choice and keeps its screen number", async () => {
  const parts = ["I had a question", "about what you", "told me when we", "met yesterday."];
  const graph = prepareGraph({ starts: [[0, "LongReply"]], nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["+", [4], 20], ["e"]
  ], lookup: {1: [hash(parts.join(" "))], 2: [hash("Maybe later.")]} });
  const lines = parts.map((text, i) => ({ text, bullet: i ? null : 10, x: 30, y: 80 + i * 27, height: 20 }));
  lines.push({ text: "Maybe later.", bullet: 10, x: 30, y: 201, height: 20 });
  const [match] = await matchScreenshot(graph, lines);
  assert.deepEqual(match?.captions, [[1, parts.join(" ")], [2, "Maybe later."]]);
  assert.deepEqual(liveReplyAdvice(graph, match), [{ number: 1, checks: [], text: parts.join(" ") }]);
  assert.deepEqual(await matchScreenshot(graph, lines.filter((_, i) => i !== 2)), []);
});

test("conversation titles use NPC or player openings across branches", async () => {
  const first = "Good morning, friend.";
  const alternate = "Could you stay a moment?";
  const reply = "I'll stay until you're ready.";
  const graph = prepareGraph({ starts: [[0, "Test"], [6, "PlayerInitiates"]], nodes: [
    ["s", [1]], ["?", [2], [3], "EarlierTalk"], ["m", [4]], ["m", [4]], ["r", [5]], ["e"], ["s", [4, 7]], ["r", [5]]
  ], lookup: {2: [hash(first)], 3: [hash(alternate)], 4: [hash(reply)]} });
  assert.deepEqual(dialogueOpeners(graph, 0), [2, 3]);
  assert.deepEqual(dialogueOpeners(graph, 6), [4, 7]);

});

test("live romance follows the observed branch and keeps indistinguishable histories separate", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["=", [5, 6], "Story"], ["!", [5, 6], "Story"],
    ["r", [7]], ["r", [8]], ["?", [9], [10], "Story"], ["+", [10], 20], ["=", [10], "EleanorDating"], ["e"]
  ] });
  const start = { tag: "Test", results: nextStep(graph, [0]).results };
  const menu = { tag: "Test", captions: [[6, "Friendly"], [5, "Interested"]], results: [] };
  const next = followVisibleMenu(graph, start, menu);
  assert.deepEqual(next.results.map(r => r.state.flags.Story).sort(), [false, true]);
  const priority = (outcome, state) => romanceOutcome(romanceProfile("Eleanor"), outcome, state).priority;
  assert.deepEqual(liveReplyAdvice(graph, next, priority), []);
  const certain = { ...next, results: next.results.filter(r => r.state.flags.Story) };
  assert.equal(liveReplyAdvice(graph, certain, priority)[0].text, "Interested");
  assert.equal(liveReplyAdvice(graph, certain)[0].text, "Friendly");
  assert.deepEqual(liveReplyAdvice(graph, { ...certain, incomplete: true }, priority), []);
  assert.equal(followVisibleMenu(graph, { ...start, tag: "Different chat" }, menu), menu);
});

test("the foreground reader recognizes a wrapped opening from the matched chat only", async () => {
  const first = "Good morning, friend. Take a seat.";
  const other = "This is a different conversation.";
  const graph = prepareGraph({ starts: [[0, "One"], [4, "Two"]], nodes: [
    ["s", [1]], ["m", [2]], ["r", [3]], ["e"], ["s", [5]], ["m", [3]]
  ], lookup: {1: [hash(first)], 5: [hash(other)]} });
  const lines = [
    { text: other, x: 30, y: 25, height: 18, bullet: null },
    { text: "Good morning, friend.", x: 30, y: 90, height: 18, bullet: null },
    { text: "Take a seat.", x: 32, y: 115, height: 18, bullet: null },
    { text: "What do you need?", x: 30, y: 145, height: 18, bullet: 10 }
  ];
  assert.deepEqual([...await matchVisibleOpeners(graph, [0], lines)], [[1, first]]);
  assert.deepEqual([...await matchVisibleOpeners(graph, [4], lines)], [[5, other]]);
  assert.equal((await matchVisibleOpeners(graph, [0], lines.slice(2))).size, 0);
});

test("live KIM distinguishes both sides of an unknown flag and preserves known ties", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["?", [4], [5], "Story"],
    ["+", [6], 20], ["+", [6], 30], ["e"]
  ] });
  const results = nextStep(graph, [0]).results;
  const match = { results, captions: [[1, "First"], [2, "Second"]] };
  assert.deepEqual(liveReplyAdvice(graph, match).map(r => [r.number, r.checks[0].value]), [[1, false], [1, true], [2, true]]);
  results[0].state.flags.Story = true;
  assert.deepEqual(liveReplyAdvice(graph, match).map(reply => reply.number), [1, 2]);
  results[0].state.flags.Story = false;
  assert.deepEqual(liveReplyAdvice(graph, match).map(reply => reply.number), [1]);
});
