import { compareNames } from "./catalog-order.mjs";

// Progress is held stock only. Runs and shopping estimates exclude copies
// already in the Foundry and never count unconfirmed mission rewards.
export function planSet(set, data) {
  const known = data.inventoryKnown;
  const confirmed = known && !data.pending && data.heldRelics != null;
  const parts = [];
  let cost = 0, remaining = 0;
  for (const part of set.parts) {
    if (!known || part.have >= part.need) continue;
    const gap = part.need - part.have;
    const queued = confirmed ? Math.min(gap, set.queued?.[part.uid] || 0) : 0;
    const missing = gap - queued;
    const held = confirmed && missing > 0 ? data.heldRelics[part.uid] : null;
    remaining += missing;
    if (missing > 0 && cost != null)
      cost = part.price > 0 ? cost + missing * part.price : null;
    parts.push({ part, gap, queued, missing, held, odds: held?.chance ?? -1 });
  }
  parts.sort((a, b) => Number(!a.missing) - Number(!b.missing) ||
    Number(!a.held) - Number(!b.held) || b.odds - a.odds || compareNames(a.part.name, b.part.name) ||
    compareNames(a.part.uid, b.part.uid));
  const best = parts[0]?.held;
  const target = confirmed && set.ownershipKnown && !set.owned && !set.building && set.status !== "mastered" && remaining > 0;
  // Match Overview. Without a verified Foundry snapshot only compare held stock.
  const oneLeft = confirmed ? target && remaining === 1 : known && set.need - set.have === 1;
  return { set, parts, best, remaining, target, oneLeft, cost: confirmed && remaining ? cost : null,
    text: [set.name, ...set.parts.map(p => p.name)].join(" ").toLowerCase() };
}

export function orderSets(mode, known) {
  const compare = (a, b) => {
    if (mode === "value") return (b.set.setPrice || 0) - (a.set.setPrice || 0);
    if (!known || mode === "name") return 0;
    if (mode === "cost") return (a.cost ?? Infinity) - (b.cost ?? Infinity) || a.remaining - b.remaining;
    if (mode === "odds") return (b.best?.chance ?? -1) - (a.best?.chance ?? -1) ||
      Number(!a.best) - Number(!b.best) || a.remaining - b.remaining;
    if (mode === "suggested") {
      // Prefer a new set with a usable relic, then the fewest copies to farm.
      const priority = row => row.target ? (row.best ? 0 : 1) : 2;
      const group = priority(a) - priority(b);
      if (group) return group;
      if (a.target) return a.remaining - b.remaining || (b.best?.chance ?? -1) - (a.best?.chance ?? -1);
    }
    return Number(a.set.complete) - Number(b.set.complete) || Number(!a.set.have) - Number(!b.set.have) ||
      (a.set.need - a.set.have) - (b.set.need - b.set.have);
  };
  return (a, b) => compare(a, b) || compareNames(a.set.name, b.set.name) ||
    compareNames(a.set.uid ?? "", b.set.uid ?? "");
}
