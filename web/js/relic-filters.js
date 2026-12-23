import { stockOdds } from "./relic-odds.js";
import { compareNames } from "./catalog-order.mjs";

export const tiers = ["Common", "Uncommon", "Rare"];
const frameSorts = new Set(["frame", "rare", "common"]);
export const refinements = ["Intact", "Exceptional", "Flawless", "Radiant"];

export function rewardShortage(reward) {
  return Number.isFinite(reward.needed) && Number.isFinite(reward.have)
    ? Math.max(0, reward.needed - reward.have) : null;
}

// One opening can yield only one of the matching drops. Compare the same
// targets at each held refinement, without multiplying by the stack size.
function ownedOdds(counts, targets) {
  if (!targets.length) return [];
  return refinements.filter(tier => counts?.[tier] > 0).map(tier => {
    let total = 0;
    for (const { reward } of targets) {
      const chance = reward.chance?.[tier];
      if (!Number.isFinite(chance) || chance < 0 || chance > 100) return { tier, chance: null };
      total += chance;
    }
    // Match the farming planner's tolerance for rounded drop tables.
    return { tier, chance: total <= 100.05 ? Math.min(100, +total.toFixed(6)) : null };
  }).sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1));
}

function tierOrder(rarity, sort) {
  const tier = tiers.indexOf(rarity);
  if (tier < 0) return tiers.length;
  return sort === "common" ? tier : tiers.length - tier - 1;
}

// Each reward must satisfy the filters on its own. A rare weapon in another
// slot says nothing about the rarity of the selected frame's blueprint.
export function filterRelics(relics, frames, filters, byEra) {
  const { era, frame, rarity, missing, sort, open, unvaulted, refinement, reward: rewardUid, equipmentParts } = filters;
  const exactTarget = rewardUid || equipmentParts;
  const q = filters.q.trim().toLowerCase();
  const requireFrame = !exactTarget && (frame || filters.part || missing);
  const orderFrames = frameSorts.has(sort);
  const rankOdds = sort === "chance" || sort === "stock";
  const compareTargets = (a, b) => {
    const frameOrder = compareNames(a.frame, b.frame);
    if (sort === "frame") return frameOrder;
    return tierOrder(a.reward.rarity, sort) - tierOrder(b.reward.rarity, sort) || frameOrder;
  };
  const parts = new Map();
  for (const target of frames) {
    if (frame && frame !== "*" && target.name !== frame) continue;
    for (const part of target.parts) {
      if (filters.part && part.uid !== filters.part) continue;
      const prior = parts.get(part.uid);
      if (!prior || compareNames(target.name, prior.frame) < 0)
        parts.set(part.uid, { frame: target.name, missing: part.missing });
    }
  }
  const rows = [];
  for (const relic of relics) {
    if (era && (era === "Omnia" ? !["Lith", "Meso", "Neo", "Axi"].includes(relic.era) : relic.era !== era)) continue;
    if (unvaulted && relic.vaulted || open && !byEra.get(relic.era)?.length) continue;
    if (refinement && !(heldCopies(relic, refinement) > 0)) continue;
    if (!requireFrame && !orderFrames && !rankOdds && !rarity && !q && !exactTarget) {
      rows.push({ relic, spotlight: [], hits: [], needed: relic.needsCount });
      continue;
    }
    const nameHit = !q || relic.name.toLowerCase().includes(q);
    const hits = [];
    for (const reward of relic.rewards) {
      if (rewardUid && reward.uid !== rewardUid) continue;
      if (equipmentParts && (!equipmentParts.has(reward.uid) || filters.part && filters.part !== reward.uid)) continue;
      const owner = parts.get(reward.uid);
      if (requireFrame && !owner || rarity && reward.rarity !== rarity) continue;
      if (!nameHit && !reward.name.toLowerCase().includes(q)) continue;
      // Only a specific recipe can narrow demand. A shared drop may be
      // covered for one frame and still be needed by another.
      const namedFrame = !rewardUid && frame && frame !== "*";
      const shortage = equipmentParts ? equipmentParts.get(reward.uid)
        : owner && (namedFrame || !("needed" in reward)) ? owner.missing : rewardShortage(reward);
      if (missing && !(shortage > 0)) continue;
      hits.push({ reward, ...owner, missing: shortage });
    }
    if (!hits.length && (requireFrame || rarity || !nameHit || exactTarget)) continue;
    const targets = orderFrames ? hits.filter(hit => hit.frame).sort(compareTargets) : [];
    // Ranking every reward together would put every full table at 100%.
    // A relic-name search narrows the rows but still needs a drop target.
    let spotlight = requireFrame || rarity ? hits : targets;
    if (requireFrame && orderFrames) spotlight = targets;
    if (rankOdds) spotlight = !requireFrame && !rarity && nameHit ? hits.filter(hit => hit.frame) : hits;
    if (exactTarget) spotlight = hits;
    let needed = relic.needsCount;
    if (requireFrame || rarity || !nameHit || exactTarget) {
      needed = hits.some(hit => hit.missing != null) ? hits.filter(hit => hit.missing > 0).length : null;
    }
    const row = { relic, hits, spotlight, first: targets[0], needed };
    if (rankOdds) {
      const counts = refinement ? { [refinement]: heldCopies(relic, refinement) } : relic.counts;
      row.odds = ownedOdds(counts, spotlight);
      row.chance = row.odds.length && row.odds.every(o => o.chance != null) ? row.odds[0].chance : null;
      if (sort === "stock") row.stock = stockOdds(counts, row.odds);
    }
    rows.push(row);
  }
  rows.sort((a, b) => {
    let order = 0;
    if (sort === "need") order = (b.needed ?? -1) - (a.needed ?? -1);
    if (sort === "copies") order = (heldCopies(b.relic, refinement) ?? -1) - (heldCopies(a.relic, refinement) ?? -1);
    if (sort === "stock" && a.stock?.miss !== b.stock?.miss) {
      if (!a.stock || !b.stock) return a.stock ? -1 : 1;
      return a.stock.miss - b.stock.miss;
    }
    if (rankOdds) order = (b.chance ?? -1) - (a.chance ?? -1) || Number(b.odds.length > 0) - Number(a.odds.length > 0);
    if (sort === "ev") order = (b.relic.ev.Radiant ?? -1) - (a.relic.ev.Radiant ?? -1);
    if (orderFrames) {
      order = a.first && b.first ? compareTargets(a.first, b.first) : Number(!a.first) - Number(!b.first);
    }
    return order || compareNames(a.relic.name, b.relic.name);
  });
  return rows;
}

export function heldCopies(relic, refinement) {
  const count = refinement ? relic.counts?.[refinement] : relic.total;
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}
