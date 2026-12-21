import test from "node:test";
import assert from "node:assert/strict";
import { wireRewardSamples } from "../web/js/reward-samples.js";

function fixture(routeName = "rewards/samples") {
  const button = {}, status = {}, path = {}, writes = [];
  const nodes = { button, "[role=status]": status, code: path };
  const state = { ready: true, count: 0, limit: 20, enabled: false, path: "<local>" };
  let current = true, poll, pending;
  const api = async (route, body) => {
    assert.equal(route, routeName);
    if (body) {
      writes.push(body);
      state.enabled = body.enabled;
    } else if (pending) return pending;
    return { ...state };
  };
  const init = wireRewardSamples({ querySelector: key => nodes[key] }, "A", () => current, api, fn => { poll = fn; }, routeName);
  return { button, status, path, state, writes, init, poll, leave() { current = false; }, delay(value) { pending = value; } };
}

test("reward name collection is separate from the player strip control", async () => {
  const f = fixture("rewards/name-samples");
  await f.init;
  Object.assign(f.state, { busy: true, count: 200, limit: 2000 });
  await f.poll();
  assert.equal(f.button.disabled, true);
  assert.match(f.status.textContent, /other sample/);
  f.state.busy = false;
  await f.poll();
  await f.button.onclick();
  assert.equal(f.status.textContent, "Saving. 200 of 2000 saved.");
  assert.deepEqual(f.writes, [{ enabled: true, accountKey: "A" }]);
});

test("reward samples start only on request, stop explicitly and ignore a late status response", async () => {
  const f = fixture();
  await f.init;
  assert.equal(f.path.textContent, "<local>");
  assert.equal(f.writes.length, 0);
  let resolve;
  f.delay(new Promise(done => { resolve = done; }));
  const late = f.poll();
  await f.button.onclick();
  resolve({ ...f.state, enabled: false });
  await late;
  assert.equal(f.button.textContent, "Stop saving");
  await f.button.onclick();
  f.leave();
  await f.button.onclick();
  assert.deepEqual(f.writes, [{ enabled: true, accountKey: "A" }, { enabled: false, accountKey: "A" }]);
});

test("sample settings show unavailable and full folders and recover when space opens", async () => {
  const f = fixture();
  await f.init;
  Object.assign(f.state, { ready: false, readerReady: false });
  await f.poll();
  assert.equal(f.button.disabled, true);
  assert.match(f.status.textContent, /Install OCR/);
  f.state.readerReady = true;
  for (const [count, ready, message] of [[-1, true, /access/], [20, true, /full/], [1, false, /in-game/]]) {
    Object.assign(f.state, { count, ready });
    await f.poll();
    assert.equal(f.button.disabled, true);
    assert.match(f.status.textContent, message);
  }
  f.state.ready = true;
  await f.poll();
  assert.equal(f.button.disabled, false);
  assert.match(f.status.textContent, /1 of 20/);
});
