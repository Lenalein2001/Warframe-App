// Constructing a collator per comparison is expensive on large inventories.
const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
// The collator treats case, accents and zero-padded numbers as equal.
// Break those ties consistently even when input order changes.
export const compareNames = (a, b) => names.compare(a, b) ||
  (String(a ?? "") < String(b ?? "") ? -1 : String(a ?? "") > String(b ?? "") ? 1 : 0);
const byName = (a, b) => compareNames(a.name, b.name) || compareNames(a.uid ?? "", b.uid ?? "");

// Missing prices and incomplete progress belong below all known values, even zero.
const low = value => Number.isFinite(value) ? value : Infinity;
const high = value => Number.isFinite(value) ? value : -Infinity;
const remaining = item => item.need > 0 && item.have != null ? Math.max(0, item.need - item.have) : null;
const xp = item => item.status !== "unknown" && item.points != null && item.maxPoints > 0
  ? Math.max(0, item.maxPoints - item.points) : null;

export function stackValue(item, mode) {
  const each = mode === "ducats" ? item.ducats : item.price;
  return each > 0 && item.count > 0 ? each * item.count : null;
}

export function catalogOrder(mode) {
  let compare;
  switch (mode) {
    case "count": compare = (a,b) => high(b.count) - high(a.count); break;
    case "price": compare = (a,b) => high(b.price) - high(a.price); break;
    case "value":
    case "ducats": compare = (a,b) => high(stackValue(b, mode)) - high(stackValue(a, mode)); break;
    case "mr": compare = (a,b) => low(a.masteryReq) - low(b.masteryReq); break;
    case "xp": compare = (a,b) => low(xp(a)) - low(xp(b)); break;
    case "progress": compare = (a,b) => low(remaining(a)) - low(remaining(b)); break;
    default: return byName;
  }
  return (a, b) => compare(a, b) || byName(a, b);
}
