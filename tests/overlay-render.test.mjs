import test from "node:test";
import assert from "node:assert/strict";
import { renderFarming, renderKim, renderRewards, renderRewardPreview, renderRiven } from "../web/js/overlay-render.mjs";

const boxes = Array.from({ length: 4 }, (_, i) => [i * 240, 0, 232, 48]);
test("per-set recipe counts stay neutral after completion and without a sync", () => {
  for (const style of ["detailed", "collection", "compact"]) for (const width of [168, 234]) {
    const render = patch => renderRewards({ highlight: "needed", items: [
      { slot: 0, name: "Fang Prime Blade", perSet: 2, have: 4, needed: 0, ...patch }
    ] }, [[0, 0, width, 104]], style);
    const recipe = /2 per set|Per set<\/dt><dd>2/;
    const complete = render({});
    assert.match(complete, recipe);
    assert.match(complete, /Owned 4|Owned<\/dt><dd>4/);
    assert.doesNotMatch(complete, /needed|Set need|Last part|>Needed</i);
    const unknown = render({ have: null, needed: null });
    assert.match(unknown, recipe);
    assert.match(unknown, /Awaiting sync/);
    assert.doesNotMatch(unknown, /class="needed"|>Needed</);
    const partial = render({ have: 1, needed: 1 });
    assert.match(partial, recipe);
    assert.match(partial, />Needed</);
    for (const perSet of [null, 0, -2, 1.5, "2", "<bad>"])
      assert.doesNotMatch(render({ perSet }), /per set|<bad>/i);
  }
});
test("KIM overlay escapes OCR text and preserves tied choices", () => {
  assert.equal(renderKim({ replies: [] }), "");
  assert.match(renderKim({ romance: true, replies: [{ number: 1, text: "Hi" }] }), /Romance goal/);
  const html = renderKim({ contact: "Contact", replies: [{ number: 2, text: "Choose <this>" }, { number: 4, text: "Or this" }] });
  assert.match(html, /Equal Chemistry/);
  assert.match(html, /Reply 2/);
  assert.match(html, /Reply 4/);
  assert.match(html, /Choose &lt;this&gt;/);
});
const result = { cards: 4, best: "C", items: [
  { slot: 0, name: "A & B", price: 0, ducats: 0, have: 2, needed: 1 },
  { slot: 1, name: "C", price: 9, ducats: 15, have: 0, needed: 0, vaulted: true },
  { slot: 3, name: "D", price: null, ducats: 0, have: 0, needed: 1 }
] };

test("reward previews and live styles separate farming goals from unknown quantities", () => {
  for (const style of ["compact", "collection", "detailed"]) {
    const html = renderRewards({ items: [{ slot: 1, name: "<Part>", goal: true }, { slot: 3, name: "Other" }] }, boxes, style);
    assert.match(renderRewardPreview(style), /aria-label="Farming goal"/);
    assert.equal(html.match(/aria-label="Farming goal"/g)?.length, 1);
    assert.match(html, /left:240px.*[\s\S]*<\/svg>&lt;Part&gt;/);
    assert.match(html, /Awaiting sync/);
    assert.doesNotMatch(html, /needed|Need |Owned \d|Top quote|left:480px/);
  }
});

test("likely owners follow original card slots across styles and never appear by default", () => {
  for (const style of ["compact", "detailed", "collection"]) {
    const hints = ["You", "A&B", "Hidden", "Snow"];
    const html = renderRewards({ ...result, ownerHints: hints }, boxes, style);
    assert.match(html, /left:0px[^]*<b>Your relic<\/b>[^]*left:240px[^]*A&amp;B[^]*left:720px[^]*Snow/);
    assert.doesNotMatch(html, /Hidden/);
    const digits = renderRewards({ ...result, ownerHints: ["You", "Unit_002", "A&B-2001", "Snow007"], items: [...result.items, { name: "Other", slot: 2 }] }, boxes, style);
    assert.match(digits, /<span>A&amp;B<\/span><span class="owner-digits">-2001<\/span><\/b>/);
    assert.match(digits, /<span>Unit<\/span><span class="owner-digits">_002<\/span><\/b>/);
    assert.match(digits, /<span>Snow<\/span><span class="owner-digits">007<\/span><\/b>/);
    assert.doesNotMatch(renderRewards({ ...result, ownerHints: hints.slice(1) }, boxes, style), /(?:Likely owner|Your relic)/);
    assert.doesNotMatch(renderRewardPreview(style), /(?:Likely owner|Your relic)/);
    assert.equal(renderRewardPreview(style, true).match(/(?:Likely owner|Your relic)/g).length, 4);
    const ink = "data:image/png;base64,AAAA";
    const marked = renderRewards({ ...result, ownerHints: ["You", ink, "", ink + '" onload="bad'] }, boxes, style);
    assert.doesNotMatch(marked, /data:image|onload="bad/);
    assert.equal(marked.match(/(?:Likely owner|Your relic)/g).length, 1);
  }
});

test("owner rows reserve the last digits and stay aligned through partial reads", () => {
  for (const style of ["compact", "collection", "detailed"]) {
    for (const unit of [.5, 1, 2]) {
      const bounds = [234, 168, 168, 234].map((width, i) => [i * 242 * unit, 0, width * unit, 84 * unit]);
      const draw = patch => renderRewards({ ...result, ...patch }, bounds, style, unit);
      const ownerRows = html => [...html.matchAll(/<div class="relic-owner">(.*?)<\/div>/g)].map(m => m[1]);
      const hints = ["You", "BluePilot-0019", "Hidden", "FlightTeam_000123456789"];
      const owners = ownerRows(draw({ ownerHints: hints }));
      assert.deepEqual(owners, [
        "<b>Your relic</b>",
        'Likely <b class="owner-tag"><span>BluePilot</span><span class="owner-digits">-0019</span></b>',
        'Likely <b class="owner-tag"><span>FlightTeam_0001</span><span class="owner-digits">23456789</span></b>'
      ]);
      assert.deepEqual(ownerRows(draw({ ownerHints: ["You", "", "Hidden", "River"] })),
        ["<b>Your relic</b>", "Name unclear", "Likely owner <b>River</b>"]);
      assert.doesNotMatch(draw({ ownerHints: "1234", ownerSpace: true }), /Likely/);
      assert.doesNotMatch(draw({ ownerHints: ["You", "Pilot\u202e12", "", "  "] }), /Pilot|202e/);
      assert.deepEqual(ownerRows(draw({ items: [{ name: "No slot" }], ownerHints: hints })), ["Name unclear"]);
    }
    const preview = renderRewardPreview(style, true, "above");
    assert.match(preview, /class="owner-digits">-27</);
    assert.match(preview, /class="owner-digits">_007</);
  }
});

test("active and unknown rewards never show the vaulted lock or label", () => {
  for (const style of ["detailed", "collection", "compact"]) for (const width of [168, 234]) {
    for (const vaulted of [false, null, undefined]) {
      const item = { slot: 0, name: "Kullervo Prime Neuroptics Blueprint", vaulted, perSet: 1 };
      const html = renderRewards({ items: [item] }, [[0, 0, width, 86]], style);
      assert.match(html, /Kullervo Prime/);
      assert.doesNotMatch(html, /vaulted|vault-icon/i);
    }
  }
});

test("crowded cards keep vaulted status, distinguish the part and match preview placement", () => {
  const item = { slot: 0, name: "Lavos Prime Neuroptics Blueprint", vaulted: true, price: 125, ducats: 100 };
  for (const [style, width] of [["compact", 234], ["collection", 168]]) {
    const html = renderRewards({ items: [item] }, [[0, 0, width, 86]], style);
    assert.match(html, /aria-label="Vaulted"/);
    assert.match(html, /Lavos Prime Neuroptics BP/);
    assert.doesNotMatch(html, />[Vv]aulted</);
    for (const position of ["above", "below"]) {
      const sample = renderRewardPreview(style, true, position, "ducats");
      assert.ok(sample.includes(`data-position="${position}"`));
      assert.match(sample, /best highlight-ducats/);
    }
  }
});

test("last-part guidance requires a confirmed count and a single remaining copy in all card styles", () => {
  for (const style of ["compact","collection","detailed"]) {
    const render = patch => renderRewards({ items: [{ slot: 0, name: "Part", lastPart: true, have: 0, needed: 1, ...patch }] }, boxes, style);
    assert.match(render({}), /Last part/);
    for (const patch of [{ have: null }, { needed: null }, { needed: 2 }, { lastPart: false }])
      assert.doesNotMatch(render(patch), /Last part/);
  }
});

test("owner status distinguishes pending and unclear picks without assigning other slots", () => {
  for (const style of ["compact", "collection", "detailed"]) {
    const draw = state => renderRewards({ ...result, ownerSpace: true, ...state }, boxes, style);
    const pending = draw({ checkingOwners: true });
    assert.match(pending, /left:0px[^]*?<b>Your relic<\/b>/);
    assert.equal(pending.match(/Checking owner\.\.\./g).length, 2);
    for (const [ownerStatus, text] of [["missed", "Opening missed"], ["player", "Player unknown"], ["incomplete", "Cards incomplete"],
      ["stacked", "Picks overlap"], ["badges", "Badge unclear"], ["moved", "Picks changed"], ["empty", "Names missing"],
      ["timeout", "Read timed out"], ["reader", "Reader unavailable"]]) {
      const shown = draw({ ownerStatus });
      assert.equal(shown.split(text).length - 1, 2);
      assert.equal(shown.match(/Your relic/g).length, 1);
    }
    assert.doesNotMatch(draw({ ownerStatus: "<script>" }), /<script>/);
    assert.equal(draw({}).match(/Owner unclear/g).length, 2);
    const resolved = draw({ ownerHints: ["Wrong", "You", "", "Snow"] });
    assert.equal(resolved.match(/Name unclear/g).length, 1);
    assert.equal(resolved.match(/Your relic/g).length, 1);
    assert.doesNotMatch(resolved, /Wrong|>You</);
    assert.doesNotMatch(draw({ items: [{ slot: 1, name: "Second" }], ownerHints: ["You", "River", "", ""] }), /Your relic/);
    assert.doesNotMatch(draw({ items: [{ name: "Missing slot" }] }), /Your relic/);
    assert.match(renderRewards({ ownerSpace: true, items: [{ name: "Solo", slot: 0 }] }, [boxes[0]], style), /Your relic/);
    assert.doesNotMatch(renderRewards(result, boxes, style), /relic-owner/);
  }
});

test("frame ownership stays separate from blueprint counts and squad owner hints", () => {
  const neuroptics = { slot: 1, name: "Mesa Prime Neuroptics Blueprint", frameOwned: true,
    price: 14, ducats: 45, have: 0, needed: 0, vaulted: true, goal: true };
  const other = { slot: 0, name: "Mesa Prime Systems Blueprint", have: 3, needed: 0 };
  for (const style of ["compact", "detailed", "collection"]) {
    for (const width of [168, 234]) {
      const render = item => renderRewards({ items: [other, item], best: item.name, ownerHints: ["You", "Ember"] },
        [[0, 0, width, 104], [242, 0, width, 104]], style);
      const html = render(neuroptics);
      assert.equal(html.match(/class="frame-owned"/g).length, 1);
      assert.match(html, /left:242px[^]*Likely owner <b>Ember<\/b>[^]*Mesa Prime Neuroptics[^]*frame-owned/);
      assert.match(html, /Top quote/);
      assert.match(html, /Farming goal/);
      assert.match(html, /vaulted/);
      if (style === "collection") {
        assert.match(html, /Blueprints<\/dt><dd>0<\/dd>[^]*Frame<\/dt><dd>Owned/);
      } else {
        assert.match(html, /Frame owned/);
        assert.equal(html.match(/>BP 0</g).length, 1);
      }
      assert.doesNotMatch(render({ ...neuroptics, frameOwned: false }), /frame-owned/);
      assert.doesNotMatch(render({ ...neuroptics, have: null, needed: null }), /frame-owned/);
    }
    assert.match(renderRewardPreview(style), /frame-owned/);
  }
});

test("compact counts distinguish a missing set balance from a confirmed zero", () => {
  const draw = (width, needed) => renderRewards({ items: [{ have: 2, needed }] }, [[0, 0, width, 66]], "compact");
  assert.match(draw(234, null), /Need \?/);
  assert.match(draw(234, 0), /Owned 2/);
  assert.match(draw(168, null), /Owned 2 \| Need \?/);
  assert.match(draw(168, 1), /Owned 2 \| <span class="needed">Need 1/);
});

test("compact reward renderer preserves correct card slots and available signals", () => {
  const html = renderRewards(result, boxes, "compact");
  assert.equal((html.match(/class="slot/g) || []).length, 3);
  assert.match(html, /left:0px/);
  assert.match(html, /left:240px/);
  assert.match(html, /left:720px/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /Top quote/);
  assert.match(html, />0<\/b>/);
  assert.match(html, /Need 1/);
  assert.match(html, /vaulted/);
  assert.match(html, /ducats\.png/);
  assert.match(html, />\?<\/b>/);
  assert.doesNotMatch(html, /left:480px/);
});

test("detailed remains the default and preview uses synthetic sample data", () => {
  const html = renderRewards(result, boxes);
  assert.match(html, /class="money"/);
  assert.match(html, /class="info"/);
  assert.match(renderRewardPreview("compact"), /Synthetic relic reward overlay preview/);
  assert.match(renderRewardPreview("compact"), /Ash Prime Systems Blueprint/);
  assert.match(renderRewardPreview("detailed"), /reward-preview is-detailed/);
});

test("all overlay styles leave an unknown inventory shortage open", () => {
  const noInventory = { items: [{ slot: 0, name: "Part", have: null, needed: null }] };
  for (const style of ["detailed", "compact", "collection"]) {
    assert.doesNotMatch(renderRewards(noInventory, boxes, style), /Owned 0|class="needed"/);
    assert.match(renderRewards(noInventory, boxes, style), /Awaiting sync/);
    const tie = { best: "A", items: [{ name: "A", price: 10 }, { name: "B", price: 10 }, { name: "Z", price: null }] };
    assert.equal(renderRewards(tie, boxes, style).match(/Top quote/g)?.length, 2);
    assert.match(renderRewards(result, boxes, style), /class="needed"/);
  }
});

test("reward highlights handle ties, missing prices, goals and unconfirmed counts", () => {
  const items = [
    { slot: 0, name: "One", price: 4, ducats: 100, have: 2, needed: 0 },
    { slot: 1, name: "Two", price: 12, ducats: 15, have: 0, needed: 1 },
    { slot: 2, name: "Three", price: null, ducats: 100, goal: true },
    { slot: 3, name: "Four", price: 0, ducats: 0, needed: 0 }
  ];
  for (const style of ["compact", "collection", "detailed"]) {
    const render = highlight => renderRewards({ items, best: "Two", highlight }, boxes, style);
    assert.equal(render("ducats").match(/Top Ducats/g).length, 2);
    assert.doesNotMatch(render("ducats"), /Top quote/);
    assert.equal(render("needed").match(/>Needed</g).length, 1);
    assert.equal(render("goals").match(/>Goal</g).length, 1);
    assert.match(render("price"), /Top quote/);
    const unknown = renderRewards({ items: [items[2]], highlight: "needed" }, boxes, style);
    assert.doesNotMatch(unknown, / best|>Needed</);
    assert.match(unknown, /Awaiting sync/);
    const zero = renderRewards({ items: [items[3]], highlight: "ducats" }, boxes, style);
    assert.doesNotMatch(zero, /Awaiting sync|Top Ducats/);
    assert.doesNotMatch(zero, /Need 0|Set need/);
    assert.match(zero, /Owned \?|Owned<\/dt><dd>Unknown/);
  }
});

test("reward effects coexist and the selected preference controls only the primary accent", () => {
  const items = [
    { slot: 0, name: "One", price: 12, ducats: 100, needed: 2, goal: true },
    { slot: 1, name: "Two", price: 12, ducats: 100, needed: 0 },
    { slot: 3, name: "Three", price: 4, ducats: 15, needed: 1 }
  ];
  const modes = { price: [0, 1], ducats: [0, 1], needed: [0, 3], goals: [0] };
  for (const style of ["detailed", "compact", "collection"]) {
    for (const width of [168, 234]) {
      const bounds = boxes.map(box => [box[0], box[1], width, 104]);
      for (const [highlight, primary] of Object.entries(modes)) {
        const html = renderRewards({ items, best: "Two", highlight }, bounds, style);
        const cards = [...html.matchAll(/class="(slot[^"]*)" style="left:(\d+)px/g)];
        assert.equal(cards.length, 3);
        const classes = cards.map(card => card[1].split(" "));
        for (const signal of Object.keys(modes)) {
          assert.ok(classes[0].includes(`reward-${signal}`));
          assert.deepEqual(cards.filter((card, index) => classes[index].includes(`reward-${signal}`))
            .map(card => Number(card[2]) / 240), modes[signal]);
        }
        assert.deepEqual(cards.filter((card, index) => classes[index].includes("best"))
          .map(card => Number(card[2]) / 240), primary);
        assert.equal(classes.filter(tokens => tokens.includes(`highlight-${highlight}`)).length, primary.length);
        assert.equal(html.match(/alt="Highest known platinum quote"/g)?.length, 2);
        assert.equal(html.match(/alt="Highest known ducat value"/g)?.length, 2);
      }
    }
  }
});

test("reward effects use known positive values even when cards or old best metadata are incomplete", () => {
  const items = [
    { slot: 0, name: "Unknown", price: null, ducats: null, needed: null },
    { slot: 2, name: "Duplicate", price: 0, ducats: 0, needed: 0 },
    { slot: 3, name: "Duplicate", price: 8, ducats: 45, needed: 0 }
  ];
  for (const style of ["detailed", "compact", "collection"]) {
    for (const best of [undefined, "Unknown", "Duplicate"]) {
      const html = renderRewards({ items, best }, boxes, style);
      const cards = [...html.matchAll(/class="(slot[^"]*)" style="left:(\d+)px/g)];
      assert.equal(cards.length, 3);
      assert.doesNotMatch(cards[0][1], /reward-|\bbest\b/);
      assert.doesNotMatch(cards[1][1], /reward-|\bbest\b/);
      assert.match(cards[2][1], /reward-price reward-ducats best highlight-price/);
      assert.equal(cards[2][2], "720");
      assert.equal(html.match(/alt="Highest known platinum quote"/g)?.length, 1);
      assert.equal(html.match(/alt="Highest known ducat value"/g)?.length, 1);
      assert.doesNotMatch(html, /left:240px/);
    }
    for (const highlight of ["price", "ducats"]) {
      const unknown = renderRewards({ items: items.slice(0, 2), highlight }, boxes, style);
      assert.doesNotMatch(unknown, /reward-price|reward-ducats|highlight-|Highest known/);
    }
    const preview = renderRewardPreview(style, true, "above", "goals");
    assert.match(preview, /reward-price reward-needed reward-goals best highlight-goals/);
    assert.match(preview, /reward-ducats/);
  }
});

test("above-card preview leaves the countdown gap and gives narrow compact cards another row", () => {
  const preview = renderRewardPreview("compact", true, "above", "ducats");
  assert.match(preview, /left:242px;top:0px;width:168px;height:84px/);
  assert.match(preview, /left:550px;top:0px;width:168px;height:84px/);
  assert.match(preview, /left:726px;top:18px;width:234px;height:66px/);
  assert.match(preview, /Top Ducats/);
  assert.doesNotMatch(renderRewardPreview("compact", true, "below"), / narrow/);
  const half = renderRewards({ items: [{ slot: 0, name: "Long Prime Chassis Blueprint", needed: 1 }] },
    [[0, 0, 84, 33]], "compact", .5);
  assert.match(half, /Long Prime Chassis BP/);
  assert.match(half, /<\/div><span class="info">Owned \? \| <span class="needed">Need 1/);
});

test("farming overlay escapes goal names and details, caps rows, and counts overflow", () => {
  const rows = [{
    name: 'Pinned <Sword> "A"',
    detail: '2 & more <needed>'
  }, ...Array.from({ length: 5 }, (_, i) => ({ name: `Goal ${i + 2}`, detail: "Ready to craft" }))];
  const html = renderFarming({ rows, more: 3, confirmed: true });
  assert.equal((html.match(/class="farming-hud__goal"/g) || []).length, 4);
  assert.match(html, /Pinned &lt;Sword&gt; &quot;A&quot;/);
  assert.match(html, /2 &amp; more &lt;needed&gt;/);
  assert.match(html, /\+5 more goals/);
  assert.doesNotMatch(html, /Goal 5|Inventory sync pending|<Sword>/);
});

test("farming overlay keeps pinned goals visible and omits stale details while waiting", () => {
  const rows = [{ name: "Pinned Sword", detail: "Stale confirmation" }];
  const html = renderFarming({ rows, more: 0, confirmed: false });
  assert.match(html, /Pinned Sword/);
  assert.match(html, /Inventory sync pending/);
  assert.doesNotMatch(html, /Stale confirmation/);
  assert.equal(renderFarming({ rows: [], confirmed: true }), "");
});

test("farming overlay includes public fissure matches while inventory sync is pending", () => {
  const rows = [{ name: "Pinned Sword", detail: "Stale confirmation" }];
  const fissure = { tier: "Lith", mission: "<Capture>", node: 'A & B "Planet"', hard: false, storm: false, minutes: 0, more: 2 };
  const html = renderFarming({ rows, fissure, anchor: "bottom-right", confirmed: false });
  assert.match(html, /data-edge="bottom"/);
  assert.match(html, /Inventory sync pending/);
  assert.match(html, /farming-hud__fissure/);
  assert.match(html, /Lith &lt;Capture&gt;/);
  assert.match(html, /A &amp; B &quot;Planet&quot;/);
  assert.match(html, /&lt;1 min left/);
  assert.match(html, /title="2 more matching fissures">\+2</);
  assert.doesNotMatch(html, /Stale confirmation|<Capture>|farming-hud__fissure-mode/);
  assert.doesNotMatch(renderFarming({ rows, confirmed: true }), /farming-hud__fissure/);
  assert.equal(renderFarming({ rows: [], fissure, confirmed: false }), "");
});

test("farming overlay displays each fissure mode and retains the goal rows", () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ name: `Goal ${i + 1}`, detail: "Confirmed" }));
  const fissure = { tier: "Meso", mission: "Exterminate", node: "Mars", minutes: 12, more: 0 };
  for (const [hard, storm, mode] of [[true, false, "Steel Path"], [false, true, "Void Storm"], [true, true, "Steel Path Void Storm"]]) {
    const html = renderFarming({ rows, confirmed: true, fissure: { ...fissure, hard, storm } });
    assert.match(html, new RegExp(`class="farming-hud__fissure-mode">${mode}<`));
    assert.match(html, /12 min left/);
    assert.equal(html.match(/class="farming-hud__goal"/g)?.length, 4);
    assert.match(html, /\+1 more goal/);
    assert.doesNotMatch(html, /farming-hud__fissure-match/);
  }
});

test("collection cards distinguish confirmed zero, partial counts and missing quotes", () => {
  const html = renderRewards({ items: [
    { slot: 0, name: "<Part>", have: 0, price: 0 },
    { slot: 2, name: "Reward", needed: 0 }
  ] }, boxes, "collection");
  assert.match(html, /&lt;Part&gt;/);
  assert.match(html, /Owned<\/dt><dd>0<\/dd>/);
  assert.match(html, /Set need<\/dt><dd>Unknown<\/dd>/);
  assert.match(html, /Owned<\/dt><dd>Unknown<\/dd>/);
  assert.doesNotMatch(html, /Set need<\/dt><dd>0<\/dd>/);
  assert.match(html, /left:480px/);
  assert.doesNotMatch(html, /left:240px|class="needed"/);
  assert.match(renderRewardPreview("collection"), /reward-preview is-collection/);
});

test("Riven rolls extend from neutral, clamp at the edge and explain an offline quote", () => {
  const stats = [-8, 0, 15].map(deviation => ({ stat: "Range", grade: "B", value: 10, deviation }));
  const html = renderRiven({ positives: 3, negatives: 0, stats, marketError: "Listings unavailable offline." });
  assert.match(html, /class="below" style="width:40%"/);
  assert.match(html, /class="above" style="width:0%"/);
  assert.match(html, /class="above" style="width:50%"/);
  assert.match(html, /Listings unavailable offline/);
  assert.doesNotMatch(html, /Looking up/);
});
