// Compare the visible offers from one screen. Missing and zero values
// cannot win a comparison, and equally valuable offers share the mark.
export function rewardLeaders(items) {
  const maximum = key => Math.max(0, ...items.map(item => Number.isFinite(item[key]) ? item[key] : 0));
  const price = maximum("price"), ducats = maximum("ducats");
  return item => ({
    price: price > 0 && item.price === price,
    ducats: ducats > 0 && item.ducats === ducats
  });
}
