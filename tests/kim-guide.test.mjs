import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { bestVisibleReplies, emptyState, flagRoutes, giftOrder, groupRoutes, matchLine, matchScreenshot, nextStep, normalizeLine, prepareGraph, rankReplies, recommendReplies, requirements, takeReply } from "../web/js/kim-guide.mjs";

const load = name => JSON.parse(readFileSync(new URL("../web/data/kim/" + name + ".json", import.meta.url), "utf8"));
const data = load("index");
const eleanor = prepareGraph(load("Eleanor"));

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

test("gift ranking handles ties, with shop prices from the supplied wiki", () => {
  const gifts = data.contacts.find(contact => contact.key === "Eleanor").gifts;
  assert.deepEqual(giftOrder(gifts, "gain")[0], ["KineBasik Hanging Planter", 10000, 1, 20]);
  const amir = data.contacts.find(contact => contact.key === "Jabir").gifts;
  assert.deepEqual(giftOrder(amir, "value").at(-1), ["Kinemantik 256 GPU", 70000, 2, 10]);
  assert.ok(data.contacts.find(contact => contact.key === "Arthur").gifts.some(([name, cost]) => name === "Kinemantik Announce" && cost === 30000));
});

test("the screenshot matches a player-initiated menu in the actual screen order", async () => {
  const hash = line => [createHash("sha256").update(normalizeLine(line).join(" ")).digest("hex").slice(0, 20)];
  const graph = prepareGraph({ starts: [[0, "PlayerInitiates"]], nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["+", [4], 20], ["e"]
  ], lookup: {1: hash("Ask about yesterday's plans"), 2: hash("Talk another time")} });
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
  assert.deepEqual(bestVisibleReplies(graph, found), [{ number: 2, gain: 20, text: "Ask about yesterday's plans" }]);
  assert.deepEqual(await matchScreenshot(graph, block.slice(0, 1)), []);
  assert.deepEqual(await matchScreenshot(graph, block.map(line => ({ ...line, bullet: null }))), []);
  graph.starts.push([0, "SameOptionsInAnotherChat"]);
  assert.equal((await matchScreenshot(graph, block)).length, 2);
});

test("live KIM shows ties and suppresses a pick that depends on an unknown flag", () => {
  const graph = prepareGraph({ starts: [[0, "Test"]], lookup: {}, nodes: [
    ["s", [1, 2]], ["r", [3]], ["r", [4]], ["?", [4], [5], "Story"],
    ["+", [6], 20], ["+", [6], 30], ["e"]
  ] });
  const results = nextStep(graph, [0]).results;
  const match = { results, captions: [[1, "First"], [2, "Second"]] };
  assert.deepEqual(bestVisibleReplies(graph, match), []);
  results[0].state.flags.Story = true;
  assert.deepEqual(bestVisibleReplies(graph, match).map(reply => reply.number), [1, 2]);
  results[0].state.flags.Story = false;
  assert.deepEqual(bestVisibleReplies(graph, match).map(reply => reply.number), [1]);
});
