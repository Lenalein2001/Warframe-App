// The bundled graph contains mechanics and one-way English fingerprints.
const bundledData = new Map();
export function loadKimData(name) {
  if (!bundledData.has(name)) bundledData.set(name, fetch(`/data/kim/${encodeURIComponent(name)}.json`)
    .then(response => {
      if (!response.ok) throw new Error("Couldn't load the KIM guide.");
      return response.json();
    }).then(value => name === "index" ? value : prepareGraph(value))
    .catch(error => { bundledData.delete(name); throw error; }));
  return bundledData.get(name);
}

const paths = node => {
  const [kind, next, other] = node;
  if (kind === "e") return [];
  if (kind === "?" || kind === "x") return [...next, ...other];
  if (kind === "&" || kind === "%") return next.flatMap(([, targets]) => targets);
  return next;
};

export function dialogueOpeners(graph, start) {
  const pending = new Set([start]);
  const first = [];
  for (const id of pending) {
    const node = graph.nodes[id];
    if (node[0] === "r" || node[0] === "m" && (graph.lookup[id] || graph.transcript?.[id])) first.push(id);
    else for (const next of paths(node)) pending.add(next);
  }
  return first;
}

export function prepareGraph(graph) {
  const incoming = graph.nodes.map(() => []);
  for (const [id, node] of graph.nodes.entries()) {
    for (const next of paths(node)) incoming[next].push(id);
  }
  return { ...graph, incoming };
}

export function emptyState() {
  return { flags: {}, tests: {}, counters: {}, effects: [], gain: 0, choices: [], visited: [] };
}

function assume(state, key, value) {
  const known = state.flags[key] ?? state.tests[key];
  if (known !== undefined) return known === value ? state : null;
  return { ...state, tests: { ...state.tests, [key]: value } };
}

function boolCases(tests, state) {
  // Split a conjunction into its true path and disjoint false paths.
  const no = [];
  let yes = state;
  for (const key of tests) {
    if (!yes) break;
    const failed = assume(yes, key, false);
    if (failed) no.push(failed);
    yes = assume(yes, key, true);
  }
  return [yes ? [yes] : [], no];
}

function counterCases(expression, key, state) {
  const { ranges = [[-Infinity, Infinity]], offset = 0 } = state.counters[key] ?? {};
  const terms = expression.split("&&").map(term => /^\s*x\s*(<=|>=|==|<|>)\s*(-?\d+)\s*$/.exec(term));
  if (terms.some(x => !x)) return [[], [state]];
  let low = -Infinity, high = Infinity;
  for (const [, operator, number] of terms) {
    const target = Number(number) - offset;
    if (operator === "==" || operator.startsWith(">")) low = Math.max(low, target + (operator === ">" ? 1 : 0));
    if (operator === "==" || operator.startsWith("<")) high = Math.min(high, target - (operator === "<" ? 1 : 0));
  }
  if (low > high) return [[], [state]];
  const yes = [], no = [];
  for (const [a, b] of ranges) {
    if (a <= high && b >= low) yes.push([Math.max(a, low), Math.min(b, high)]);
    if (a < low) no.push([a, Math.min(b, low - 1)]);
    if (b > high) no.push([Math.max(a, high + 1), b]);
  }
  const withRanges = rs => rs.length ? [{ ...state, counters: { ...state.counters, [key]: { ranges: rs, offset } } }] : [];
  return [withRanges(yes), withRanges(no)];
}

function branches(node, state) {
  const [kind, next, value, extra] = node;
  switch (kind) {
    case "e": return [];
    case "?": case "x":
      return [[next, assume(state, extra, true)], [value, assume(state, extra, false)]].filter(([, s]) => s);
    case "&": case "%": {
      let candidates = [state];
      const results = [];
      for (const [expression, edges] of next) {
        const remaining = [];
        for (const candidate of candidates) {
          if (expression === "false") { results.push([edges, candidate]); continue; }
          const [yes, no] = kind === "&" ? boolCases(expression.split(",").map(key => key.trim()), candidate) :
            counterCases(expression, value, candidate);
          for (const result of yes) results.push([edges, result]);
          remaining.push(...no);
        }
        candidates = remaining;
      }
      return results;
    }
    case "=": case "!":
      return [[next, { ...state, flags: { ...state.flags, [value]: kind === "=" }, effects: [...state.effects, [kind, value]] }]];
    case "#": {
      const old = state.counters[value] ?? { ranges: [[-Infinity, Infinity]], offset: 0 };
      return [[next, { ...state, counters: { ...state.counters, [value]: { ...old, offset: old.offset + extra } },
        effects: [...state.effects, [kind, value, extra]] }]];
    }
    case "+": return [[next, value == null ? { ...state, uncertain: true } : { ...state, gain: state.gain + value }]];
    case "q": return [[next, { ...state, effects: [...state.effects, [kind, value, extra]] }]];
    case "u": return [[next, { ...state, effects: [...state.effects, [kind, value]] }]];
    default: return [[next, state]];
  }
}

function scan(graph, start, base, mode, wanted = new Set()) {
  let budget = 30000;
  let incomplete = false;
  const results = [];
  const accept = result => { results.push(result); };
  const visit = (edges, state) => {
    if (--budget < 0) { incomplete = true; return; }
    if (!edges.length) { if (mode !== "locate") accept({ options: [], state }); return; }
    if (mode === "next" && (edges.length > 1 || graph.nodes[edges[0]][0] === "r")) {
      accept({ options: edges, state });
      return;
    }
    for (const [index, id] of edges.entries()) {
      if (state.visited.includes(id)) { incomplete = true; continue; }
      if (mode === "locate" && !wanted.reachable.has(id)) continue;
      const node = graph.nodes[id];
      const choice = node[0] === "r" || edges.length > 1;
      const current = { ...state, visited: [...state.visited, id],
        choices: choice ? [...state.choices, { id, number: index + 1 }] : state.choices };
      if (mode === "locate" && wanted.targets.has(id)) accept({ id, options: edges, state: current, before: state });
      const next = branches(node, current);
      if (!next.length && mode !== "locate") accept({ options: [], state: current });
      for (const [children, following] of next) visit(children, following);
    }
  };
  visit(start, base);
  return { results, incomplete };
}

export function nextStep(graph, start, state = emptyState()) {
  return scan(graph, start, state, "next");
}

export function takeReply(graph, options, index, state) {
  const id = options[index];
  const node = graph.nodes[id];
  const selected = { ...state, choices: [...state.choices, { id, number: index + 1 }], visited: [...state.visited, id] };
  return branches(node, selected).map(([edges, next]) => nextStep(graph, edges, next));
}

export function requirements(state) {
  const counterLabel = ([a, b]) => a === b ? String(a) : a === -Infinity ? "at most " + b : b === Infinity ? "at least " + a : a + " to " + b;
  return [
    ...Object.entries(state.tests).map(([key, value]) => ({ key, label: value ? "True" : "False", value })),
    ...Object.entries(state.counters).filter(([, { ranges }]) => ranges.some(([a, b]) => a !== -Infinity || b !== Infinity))
      .map(([key, { ranges }]) => ({ key, label: ranges.map(counterLabel).join(" or "), value: "counter" }))
  ].sort((a, b) => a.key.localeCompare(b.key));
}

const dialogueTraces = new WeakMap();

export function rankReplies(graph, options, state, { allGains = false, transcript = false } = {}) {
  const alreadyKnown = new Map(requirements(state).map(({ key, label }) => [key, label]));
  return options.map((id, index) => {
    const start = { ...state, choices: [...state.choices, { id, number: index + 1 }], visited: [...state.visited, id] };
    const best = new Map();
    let incomplete = false;
    for (const [edges, next] of branches(graph.nodes[id], start)) {
      const explored = scan(graph, edges, next, "score");
      incomplete ||= explored.incomplete;
      for (const { state: outcome } of explored.results) {
        incomplete ||= Boolean(outcome.uncertain);
        const conditions = requirements(outcome);
        const effects = outcome.effects.slice(state.effects.length);
        const gain = outcome.gain - state.gain;
        const signature = JSON.stringify(allGains ? [conditions, effects, gain] : [conditions, effects]);
        const previous = best.get(signature);
        if (previous && gain < previous.gain) continue;
        const group = previous?.gain === gain ? previous : { gain, conditions, effects, paths: new Map() };
        const steps = outcome.choices.slice(state.choices.length + 1);
        const trace = transcript ? outcome.visited.filter(id => ["m", "r"].includes(graph.nodes[id][0])) : null;
        if (trace) dialogueTraces.set(steps, trace);
        group.paths.set(JSON.stringify(trace ? [steps, trace] : steps), steps);
        best.set(signature, group);
      }
    }
    const outcomes = [...best.values()].map(outcome => ({ ...outcome,
      paths: [...outcome.paths.values()].sort((a, b) => a.length - b.length) }))
      .sort((a, b) => b.gain - a.gain || a.conditions.length - b.conditions.length);
    return { id, outcomes, best: outcomes[0]?.gain, incomplete,
      conditional: outcomes.some(outcome => outcome.conditions.some(({ key, label }) => alreadyKnown.get(key) !== label)) };
  });
}

export function recommendReplies(ranked, priority = () => 0) {
  const candidates = ranked.flatMap((reply, index) => reply.outcomes.map(outcome => ({ index, outcome, priority: priority(outcome) })));
  const compare = (a, b) => b.priority - a.priority || b.outcome.gain - a.outcome.gain;
  candidates.sort(compare);
  const recommended = [];
  const checked = new Map();
  for (const candidate of candidates) {
    const { gain, conditions } = candidate.outcome;
    const key = JSON.stringify([candidate.priority, gain, conditions]);
    if (!checked.has(key)) {
      const higher = recommended.filter(row => compare(row, candidate) < 0).map(row => row.outcome.conditions);
      checked.set(key, conditionsCovered(conditions, higher));
    }
    if (!checked.get(key)) recommended.push(candidate);
  }
  return recommended.map(({ index, outcome }) => ({ index, outcome }));
}

function conditionsCovered(conditions, higher) {
  const fixed = new Map(conditions.map(condition => [condition.key, condition.label]));
  const clauses = higher.filter(checks => checks.every(({ key, label, value }) =>
    fixed.has(key) ? fixed.get(key) === label : value !== "counter"))
    .map(checks => checks.filter(({ key }) => !fixed.has(key)));

  // Two higher-ranked routes can cover both values of a flag. Counter comparisons
  // require matching ranges here so a lower route remains visible if in doubt.
  let budget = 1024;
  function covered(choices) {
    if (choices.some(conditions => !conditions.length)) return true;
    if (!choices.length || --budget <= 0) return false;
    const key = choices[0][0].key;
    return [false, true].every(value => covered(choices.filter(conditions =>
      conditions.every(condition => condition.key !== key || condition.value === value))
      .map(conditions => conditions.filter(condition => condition.key !== key))));
  }
  return covered(clauses);
}

export function groupRoutes(outcomes) {
  const grouped = new Map();
  for (const { gain, conditions, effects, paths } of outcomes) {
    for (const steps of paths) {
      const key = JSON.stringify([gain, steps]);
      if (!grouped.has(key)) grouped.set(key, { gain, steps, variants: [] });
      grouped.get(key).variants.push({ conditions, effects, trace: dialogueTraces.get(steps) });
    }
  }
  return [...grouped.values()];
}

// Recommendations also contain fallbacks for unmet requirements. Only outcomes
// tied on both the goal and Chemistry belong in the top-path chooser.
export function topReplyPaths(recommended, priority = () => 0) {
  const replies = new Map();
  const best = recommended[0]?.outcome;
  if (!best) return replies;
  const bestPriority = priority(best);
  for (const { index, outcome } of recommended) {
    if (outcome.gain !== best.gain || priority(outcome) !== bestPriority) continue;
    if (!replies.has(index)) replies.set(index, new Map());
    const situations = replies.get(index);
    const key = JSON.stringify(outcome.conditions);
    if (!situations.has(key)) situations.set(key, { conditions: outcome.conditions, paths: [] });
    const { paths } = situations.get(key);
    for (const steps of outcome.paths) {
      paths.push({ steps, trace: dialogueTraces.get(steps), outcome });
    }
  }
  return replies;
}

function locate(graph, ids, menu = false) {
  const targets = new Set(ids);
  const reachable = new Set(targets);
  for (const id of reachable) for (const previous of graph.incoming[id]) reachable.add(previous);
  const matches = [];
  for (const [start, tag] of graph.starts) {
    if (!reachable.has(start)) continue;
    const { results, incomplete } = scan(graph, [start], emptyState(), "locate", { reachable, targets });
    const distinct = new Map();
    for (const match of results) {
      const key = JSON.stringify([match.id, match.options, requirements(match.state), menu && [match.before.flags, match.before.counters, match.before.uncertain]]);
      const previous = distinct.get(key);
      if (!previous || previous.state.choices.length > match.state.choices.length) distinct.set(key, match);
    }
    for (const match of distinct.values()) matches.push({ ...match, start, tag, incomplete });
  }
  return matches;
}

export function flagRoutes(graph, flag, wanted = "true") {
  const ids = graph.nodes.flatMap(([kind, , key], id) => key === flag &&
    (wanted === "counter" ? kind === "#" : wanted === "false" ? kind === "!" : kind === "=") ? [id] : []);
  return locate(graph, ids).map(match => ({ ...match, effect: graph.nodes[match.id] }));
}

export function normalizeLine(line) {
  return line.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'\u2019\uFFFD]/g, "").match(/[a-z0-9]+/g) ?? [];
}

async function digest(tokens) {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(tokens.join(" ")));
  return Array.from(new Uint8Array(bytes, 0, 10), x => x.toString(16).padStart(2, "0")).join("");
}

export async function matchReferenceLines(lines, fingerprints) {
  const found = new Map();
  for (let i = 0; i < lines.length; i += 192) {
    const entries = await Promise.all(lines.slice(i, i + 192).map(async raw => {
      if (typeof raw !== "string" || raw.length > 4000) return null;
      const line = raw.trim();
      const tokens = normalizeLine(line);
      return tokens.length ? [await digest(tokens), line] : null;
    }));
    for (const entry of entries) {
      if (!entry || !fingerprints.has(entry[0])) continue;
      const [hash, line] = entry;
      // Same normalized words can have different punctuation or casing.
      if (!found.has(hash)) found.set(hash, line);
      else if (found.get(hash) !== line) found.set(hash, null);
    }
  }
  for (const [hash, line] of found) if (line === null) found.delete(hash);
  return found;
}

export async function matchVisibleOpeners(graph, starts, lines) {
  const ids = [...new Set(starts.flatMap(start => dialogueOpeners(graph, start)))];
  const fingerprints = new Set(ids.map(id => graph.lookup[id]?.[0]).filter(Boolean));
  if (!fingerprints.size) return new Map();
  const messages = lines.filter(line => line.bullet == null);
  const candidates = [];
  for (const [index, first] of messages.entries()) {
    let text = first.text;
    let last = first;
    candidates.push(text);
    // Wrapped NPC text keeps its left edge and stays close to the previous row.
    for (const next of messages.slice(index + 1, index + 4)) {
      if (next.y <= last.y || next.y - last.y > 1.65 * Math.max(next.height, last.height) ||
          Math.abs(next.x - first.x) > first.height / 2) break;
      text += " " + next.text;
      candidates.push(text);
      last = next;
    }
  }
  const found = await matchReferenceLines(candidates, fingerprints);
  return new Map(ids.flatMap(id => found.has(graph.lookup[id]?.[0]) ? [[id, found.get(graph.lookup[id][0])]] : []));
}

export async function matchLine(graph, input) {
  const tokens = normalizeLine(input);
  if (!tokens.length) return { matches: [], exact: false, ids: [] };
  const full = await digest(tokens);
  let ids = Object.entries(graph.lookup).filter(([, hashes]) => hashes[0] === full).map(([id]) => Number(id));
  const exact = ids.length > 0;
  if (!exact && tokens.length >= 4) {
    const prefix = await digest(tokens.slice(0, 4));
    ids = Object.entries(graph.lookup).filter(([, hashes]) => hashes.includes(prefix)).map(([id]) => Number(id));
  }
  return { matches: locate(graph, ids), exact, ids };
}

function screenshotMenus(lines) {
  const runs = [];
  for (const line of lines) {
    const run = runs.at(-1);
    const reply = run?.at(-1);
    const last = reply?.at(-1);
    const height = last && Math.max(last.height, line.height);
    // Measure the gap from the last wrapped line, but keep the original indent.
    if (Number.isInteger(line.bullet)) {
      if (last && line.y > last.y && line.y - last.y <= 4 * height && Math.abs(line.bullet - reply[0].bullet) <= height / 2)
        run.push([line]);
      else runs.push([[line]]);
    } else if (line.bullet == null && last && line.y > last.y + last.height / 2 &&
        line.y - last.y <= 2.8 * height && Math.abs(line.x - reply[0].x) <= reply[0].height / 2) {
      reply.push(line);
    }
  }
  return runs.map(run => run.map(reply => reply.map(line => line.text).join(" ")));
}

const screenshotIndexes = new WeakMap();
function replyIndex(graph) {
  if (screenshotIndexes.has(graph)) return screenshotIndexes.get(graph);
  const index = new Map();
  for (const [key, [fingerprint]] of Object.entries(graph.lookup)) {
    const id = Number(key);
    if (graph.nodes[id][0] !== "r") continue;
    if (!index.has(fingerprint)) index.set(fingerprint, []);
    index.get(fingerprint).push(id);
  }

  screenshotIndexes.set(graph, index);
  return index;
}

async function fingerprintMenus(lines) {
  const menus = screenshotMenus(lines);
  if (menus.some(menu => menu.length > 12)) return [];
  return Promise.all(menus.map(texts => Promise.all(texts.map(async text => [text, await digest(normalizeLine(text))]))));
}

export async function matchScreenshot(graph, lines) {
  return matchMenus(graph, await fingerprintMenus(lines));
}

// Infer a choice only from the next complete menu. Several replies can lead to
// the same options with different effects, so carry all compatible histories.
export function followVisibleMenu(graph, previous, match) {
  if (!previous || previous.tag !== match.tag || previous.incomplete || match.incomplete) return match;
  const options = match.captions.map(([id]) => id);
  const same = ids => ids.length === options.length && ids.every(id => options.includes(id));
  const results = new Map();
  const keep = state => results.set(JSON.stringify([state.flags, state.tests, state.counters, state.gain, state.uncertain]), { options, state });
  for (const frame of previous.results) {
    if (same(frame.options)) { keep(frame.state); continue; }
    for (const [i] of frame.options.entries()) {
      for (const step of takeReply(graph, frame.options, i, frame.state)) {
        if (step.incomplete) return match;
        for (const next of step.results) if (same(next.options)) keep(next.state);
      }
    }
  }
  return results.size ? { ...match, results: [...results.values()] } : match;
}

function matchMenus(graph, menus) {
  if (!menus.length) return [];
  const index = replyIndex(graph);
  const matches = new Map();
  for (const menu of menus) {
    const rows = menu.map(([, hash]) => index.get(hash) ?? []);
    if (rows.some(ids => !ids.length)) continue;
    const anchor = rows.reduce((a, b) => a.length <= b.length ? a : b);
    for (const match of locate(graph, anchor, true)) {
      if (match.options.length !== rows.length) continue;
      const options = rows.map(ids => match.options.filter(id => ids.includes(id)));
      // Require a one-to-one match to the whole menu, even if the game shuffled it.
      if (options.some(ids => ids.length !== 1)) continue;
      const ordered = options.map(([id]) => id);
      if (new Set(ordered).size !== rows.length) continue;
      const key = JSON.stringify([match.tag, ordered]);
      if (!matches.has(key)) matches.set(key, { start: match.start, tag: match.tag, captions: ordered.map((id, i) => [id, menu[i][0]]), results: [] });
      if (match.incomplete) matches.get(key).incomplete = true;
      matches.get(key).results.push({ options: ordered, state: match.before });
    }
  }
  return [...matches.values()];
}

export function liveReplyAdvice(graph, match, priority = () => 0, split = true) {
  if (match.incomplete || !match.results.length) return [];
  const frames = [];
  for (const { options, state } of match.results) {
    const ranked = rankReplies(graph, options, state);
    if (ranked.some(reply => reply.incomplete)) return [];
    let bestPriority = -Infinity, bestGain = -Infinity;
    const top = [];
    for (const [index, reply] of ranked.entries()) {
      for (const outcome of reply.outcomes) {
        const score = priority(outcome, state);
        if (score < bestPriority || score === bestPriority && outcome.gain < bestGain) continue;
        if (score > bestPriority || outcome.gain > bestGain) top.length = 0;
        bestPriority = score;
        bestGain = outcome.gain;
        top.push({ index, outcome });
      }
    }
    if (!top.length) return [];
    frames.push({ known: requirements(state), top });
  }
  const advice = [];
  for (const [index, [, text]] of match.captions.entries()) {
    const routes = frames.map(({ known, top }) => ({ known, checks: top.filter(row => row.index === index).map(row => row.outcome.conditions) }));
    const add = checks => advice.push({ number: index + 1, text, checks });
    if (routes.every(({ known, checks }) => conditionsCovered(known, checks))) { add([]); continue; }
    // A conditional hint must be optimal in every possible history compatible
    // with its label. Prior actions in this chat can lead to the same visible menu.
    const seen = new Set();
    for (const checks of routes.flatMap(row => row.checks)) {
      const key = JSON.stringify(checks);
      if (seen.has(key)) continue;
      seen.add(key);
      if (routes.every(row => row.known.some(a => checks.some(b => a.key === b.key &&
          a.value !== "counter" && a.value !== b.value)) || conditionsCovered([...row.known, ...checks], row.checks))) add(checks);
    }
  }
  if (split && advice.length && advice.every(row => row.checks.length === 1 && typeof row.checks[0].value === "boolean" &&
      row.checks[0].key === advice[0].checks[0].key)) {
    const { key } = advice[0].checks[0];
    const cases = [];
    for (const value of [advice[0].checks[0].value, !advice[0].checks[0].value]) {
      const results = match.results.filter(({ state }) => state.tests[key] === undefined || state.tests[key] === value)
        .map(row => ({ ...row, state: { ...row.state, tests: { ...row.state.tests, [key]: value } } }));
      for (const row of liveReplyAdvice(graph, { ...match, results }, priority, false))
        cases.push({ ...row, checks: [{ key, value, label: value ? "True" : "False" }, ...row.checks.filter(c => c.key !== key)] });
    }
    return cases;
  }
  return advice.sort((a, b) => a.checks.length - b.checks.length);
}

export async function visibleKimMenu(lines) {
  const menus = await fingerprintMenus(lines);
  // A second group of markers can mean we're seeing only part of the menu.
  if (menus.length !== 1) return null;
  const { contacts } = await loadKimData("index");
  async function candidates(menus) {
    return (await Promise.all(contacts.map(async contact => {
      const graph = await loadKimData(contact.key);
      return matchMenus(graph, menus).map(match => ({ contact, graph, match }));
    }))).flat();
  }
  const matches = await candidates(menus);
  if (matches.length === 1) return matches[0];
  // OCR sometimes keeps the short ending but drops its diamond. Consider it
  // only at the same indent below a marked reply, with the opening as a witness.
  if (!matches.length) {
    const last = lines.at(-1), above = lines.at(-2);
    const marker = lines.findLast(row => Number.isInteger(row.bullet));
    if (!last || !above || !marker || last.bullet != null ||
        !/^\[end\.?\]$/i.test(last.text.trim()) || Math.abs(last.x - marker.x) > marker.height / 2 ||
        last.y <= above.y + above.height / 2 || last.y - above.y > 4 * Math.max(last.height, above.height)) return null;
    const recovered = await fingerprintMenus([...lines.slice(0, -1), { ...last, bullet: marker.bullet }]);
    if (recovered.length !== 1) return null;
    matches.push(...await candidates(recovered));
  }
  const witnessed = [];
  const firstReply = lines.find(row => Number.isInteger(row.bullet));
  const messages = lines.filter(row => row.y < firstReply.y);
  for (const candidate of matches) {
    if ((await matchVisibleOpeners(candidate.graph, [candidate.match.start], messages)).size)
      witnessed.push(candidate);
  }
  return witnessed.length === 1 ? witnessed[0] : null;
}

export function giftOrder(gifts, order) {
  const value = ([, cost, , gain]) => cost == null ? Infinity : cost / gain;
  return gifts.slice().sort((a, b) => (order === "value" ? value(a) - value(b) : b[3] - a[3]) ||
    (a[1] ?? Infinity) - (b[1] ?? Infinity) || a[0].localeCompare(b[0]));
}
