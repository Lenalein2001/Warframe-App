import test from "node:test";
import assert from "node:assert/strict";
import { renderFarming, renderRewards, renderRewardPreview } from "../web/js/overlay-render.mjs";

const boxes = Array.from({ length: 4 }, (_, i) => [i * 240, 0, 232, 48]);
const result = { cards: 4, best: "C", items: [
  { slot: 0, name: "A & B", price: 0, ducats: 0, have: 2, needed: 1 },
  { slot: 1, name: "C", price: 9, ducats: 15, have: 0, needed: 0, vaulted: true },
  { slot: 3, name: "D", price: null, ducats: 0, have: 0, needed: 1 }
] };

test("compact reward renderer preserves correct card slots and available signals", () => {
  const html = renderRewards(result, boxes, "compact");
  assert.equal((html.match(/class="slot/g) || []).length, 3);
  assert.match(html, /left:0px/);
  assert.match(html, /left:240px/);
  assert.match(html, /left:720px/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /Top quote/);
  assert.match(html, />0<\/b>/);
  assert.match(html, /needed 1/);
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

test("both overlay styles leave an unknown inventory shortage open", () => {
  const noInventory = { items: [{ slot: 0, name: "Part", have: null, needed: null }] };
  for (const style of ["detailed", "compact"]) {
    assert.doesNotMatch(renderRewards(noInventory, boxes, style), /owned 0|class="needed"/);
    assert.match(renderRewards(noInventory, boxes, style), /Awaiting sync/);
    const tie = { best: "A", items: [{ name: "A", price: 10 }, { name: "B", price: 10 }, { name: "Z", price: null }] };
    assert.equal(renderRewards(tie, boxes, style).match(/Top quote/g)?.length, 2);
    assert.match(renderRewards(result, boxes, style), /class="needed"/);
  }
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
