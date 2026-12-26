import assert from "node:assert/strict";
import { before, test } from "node:test";

let home, rewards;
before(async t => {
  t.mock.method(globalThis, "setInterval", () => 0);
  globalThis.window = {};
  globalThis.document = { querySelector: () => ({}), querySelectorAll: () => [] };
  ({ default: home, rewards } = await import("../web/js/pages/home.js"));
});

test("reward history distinguishes quantities while both chips link to the same item", () => {
  const drops = [{ name: "Forma Blueprint", uid: "/Forma" },
    { name: "2X Forma Blueprint", uid: "/Forma", pickKey: "/Forma#2" }];
  const row = { account: "fixture", id: "screen", picked: "/Forma#2", drops };
  const html = rewards({ entries: [row] });
  assert.match(rewards({ entries: [{ ...row, picked: null, awaitingSync: true }] }), /Awaiting inventory sync/);
  assert.equal(html.match(/data-part="\/Forma"/g)?.length, 2);
  assert.match(html, /data-pick="\/Forma"[^>]+aria-pressed="false"/);
  assert.match(html, /data-pick="\/Forma#2"[^>]+aria-pressed="true"/);
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
  assert.doesNotMatch(rewards({ entries: [{ drops }] }), /data-pick=/);
});

test("reward history marks tied values per scan and keeps unknown prices and needs distinct", () => {
  const entries = [{ best: "Old pick", drops: [
    { name: "<Part>", uid: "A", price: 10, ducats: 45, needed: true },
    { name: "Part", uid: "B", price: 10, ducats: 100, needed: false },
    { name: "Part", uid: "B", price: null, ducats: 100, needed: null }
  ] }, { drops: [{ name: "Forma", uid: "C", price: 0, ducats: 0 }] }];
  const html = rewards({ entries });
  assert.equal(html.match(/class="top-price"/g)?.length, 2);
  assert.equal(html.match(/class="top-ducats"/g)?.length, 2);
  assert.equal(html.match(/Needed at scan/g)?.length, 1);
  assert.equal(html.match(/No quote/g)?.length, 1);
  assert.match(html, /&lt;Part&gt;/);
  assert.doesNotMatch(html, /<Part>|Old pick/);
});

test("the 24-hour totals count each chosen offer once and keep partial prices visible", () => {
  const common = { name: "Forma Blueprint", uid: "/Forma", quantity: 1, price: 4 };
  const bundle = { name: "2X Forma Blueprint", uid: "/Forma", quantity: 2, price: 6, pickKey: "/Forma#2" };
  const rare = { name: "Rare part", uid: "/Rare", quantity: 1, price: 100 };
  const entries = [
    { account: "fixture", id: "one", drops: [common, rare, common], picked: common.uid, automatic: true },
    { account: "fixture", id: "two", drops: [common, bundle], picked: bundle.pickKey },
    { drops: [{ uid: "/Unknown", name: "<Part>", price: null }], picked: "/Unknown" },
    { id: "four", account: "fixture", drops: [rare], picked: null }
  ];
  const html = rewards({ entries, session: { screens: 999, bestValue: 999 } });
  assert.match(html, /3 \/ 4<\/b><span>picks recorded/);
  assert.match(html, /class="plat">10<\/span><\/b>[^]*2 of 3 priced/);
  assert.match(html, /3x<\/b> Forma Blueprint/);
  assert.match(html, /1x<\/b> &lt;Part&gt;/);
  assert.doesNotMatch(html, /999|this session|<Part>|1x<\/b> Rare part/);
  assert.match(html, /Matched from inventory[^]*data-previous="\/Forma"[^]*aria-pressed="true"[^]*Other offers \(1\)/);
  assert.match(html, /Picked manually/);
  assert.match(html, /Choose your reward/);
  assert.equal(html.match(/aria-pressed="true"/g).length, 2);
  assert.match(rewards({ entries: [entries[2]] }), /No quotes/);
  assert.match(rewards({ entries: [] }), /last 24 hours/);
});

test("the last 24 hours include older picks in totals and render screens in batches", () => {
  const entries = Array.from({ length: 300 }, (_, i) => ({
    id: "screen-" + i, account: "fixture", picked: "A", drops: [{ uid: "A", name: "Part", price: 1 }]
  }));
  const html = rewards({ entries });
  assert.match(html, /300x<\/b> Part/);
  assert.match(html, /295 more/);
  assert.equal(html.match(/data-pick=/g).length, 5);
  assert.doesNotMatch(html, /data-screen="screen-5"/);
  assert.match(rewards({ entries }, 15), /data-screen="screen-14"/);
  assert.doesNotMatch(rewards({ entries }, 300), /data-more-rewards/);
});

test("Overview refreshes inventory matches within 24 hours and discards stale account reads", async () => {
  globalThis.location = { hash: "#home" };
  const view = { querySelectorAll: () => [], querySelector: () => null };
  const panel = { ...view, innerHTML: "" };
  globalThis.document = { querySelector: key => key === "#rewards" ? panel : { ...view } };
  const state = { account: { key: "one" }, session: { screens: 1, revision: 1 }, sources: { inventory: { synced: 1 } } };
  const app = { state, every() {}, refresh() { assert.fail("Unexpected overview refresh"); } };
  const paths = [];
  let history = { accountKey: "one", entries: [{ id: "scan", account: "one", t: 1, drops: [{ uid: "A", name: "Part" }] }] };
  globalThis.fetch = async url => {
    paths.push(url);
    const body = url === "/api/overview/details" ? { accountKey: "one", history } : history;
    return { ok: true, json: async () => body };
  };
  await home.render(view, new URLSearchParams(), app);
  assert.match(view.innerHTML, /Last 24 hours/);
  assert.match(view.innerHTML, /Choose your reward/);
  await home.onState(state);
  assert.deepEqual(paths, ["/api/overview/details"]);
  history = { accountKey: "one", entries: [{ ...history.entries[0], automatic: true, picked: "A" }] };
  state.sources.inventory.synced++;
  await home.onState(state);
  assert.match(panel.innerHTML, /Matched from inventory/);
  state.session.revision++;
  history = { accountKey: "one", entries: [] };
  await home.onState(state);
  assert.match(panel.innerHTML, /No relic rewards/);
  assert.deepEqual(paths.slice(1), ["/api/history?hours=24", "/api/history?hours=24"]);
  state.session.revision++;
  history = { accountKey: "one", entries: [{ drops: [{ uid: "/Old", name: "Previous part" }] }] };
  const pending = home.onState(state);
  state.account.key = "two";
  await pending;
  assert.doesNotMatch(panel.innerHTML, /Previous part/);
});
