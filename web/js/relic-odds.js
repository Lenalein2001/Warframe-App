// Each opening is an independent roll. Log miss probabilities keep even
// very large stacks sortable when the displayed chances both round to 100%.
export function logMiss(percent, copies) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100 ||
      !Number.isSafeInteger(copies) || copies < 1) return null;
  return copies * Math.log1p(-percent / 100);
}

export function chanceText(miss) {
  if (miss === -Infinity) return "100%";
  if (!Number.isFinite(miss) || miss > 0) return "Unknown";
  if (miss === 0) return "0%";
  const rounded = Number((-100 * Math.expm1(miss)).toFixed(2));
  if (rounded === 0) return "<0.01%";
  if (rounded === 100) return ">99.99%";
  return rounded + "%";
}

export function stockOdds(counts, odds) {
  if (!odds.length || Object.values(counts).some(n => !Number.isSafeInteger(n) || n < 0)) return null;
  let copies = 0, miss = 0;
  for (const { tier, chance } of odds) {
    const n = counts[tier];
    const value = logMiss(chance, n);
    if (value == null) return null;
    copies += n;
    miss += value;
  }
  if (!Number.isSafeInteger(copies) || copies !== Object.values(counts).reduce((sum, n) => sum + n, 0)) return null;
  return { copies, miss };
}
