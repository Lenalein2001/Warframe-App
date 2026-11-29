using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed partial class GameView
{
    internal JsonNode? FarmingHudGoals(ManualState goals, bool confirmed)
    {
        string Key(string raw)
        {
            var uid = raw.StartsWith("lookup:", StringComparison.Ordinal) ? raw[7..] : raw;
            return Catalog.Aliases.GetValueOrDefault(uid) ?? uid;
        }
        var tasks = goals.Tasks.DistinctBy(t => Key(t.Uid)).ToDictionary(t => Key(t.Uid));
        var keys = goals.Pinned.Select(Key).Concat(tasks.Keys).Distinct().ToArray();
        if (keys.Length == 0) return null;
        var planner = new FarmingPlanner(this);
        var rows = keys.Take(4).Select(uid =>
        {
            var thing = planner.Thing(uid);
            var name = thing?.Name ?? (Catalog.Relics.ContainsKey(uid) ? uid + " Relic" : Catalog.NameOf(uid));
            var detail = "";
            if (confirmed && Inventory != null)
            {
                if (Catalog.Items.TryGetValue(uid, out var item))
                {
                    if (Owned(uid) > 0) detail = "Owned";
                    else if (HudEquipmentUnknown(item) || item.Components.Any(c => c.Kind == "item" &&
                        (!Catalog.Items.TryGetValue(c.Uid, out var ingredient) || HudEquipmentUnknown(ingredient)))) detail = "Equipment counts unavailable";
                    else if (!Inventory.FoundryCaptured) detail = "Foundry data unavailable";
                    else detail = planner.HudItemDetail(item);
                }
                else if (Catalog.Parts.TryGetValue(uid, out var part))
                {
                    var (have, need) = RewardBalance(uid, part);
                    var uncertain = !Inventory.FoundryCaptured || part.Items.Any(id =>
                        !Catalog.Items.TryGetValue(id, out var target) || HudEquipmentUnknown(target));
                    detail = !uncertain && need > 0 ? $"{need:N0} still needed" : $"{have:N0} held";
                }
                else if (Catalog.Relics.TryGetValue(uid, out var relic)) detail = $"{relic.Uids.Values.Sum(Count):N0} held";
                else if (thing != null)
                {
                    if (thing.Kind is "arcane" or "mod" && (Inventory.Upgrades == null ||
                        Inventory.OptionalQuantitySections?.ContainsKey("RawUpgrades") != true)) detail = "Upgrade counts unavailable";
                    else
                    {
                        var target = tasks.GetValueOrDefault(uid)?.Target ?? FarmingPlanner.DefaultTarget(thing);
                        var left = Math.Max(0, target - planner.Held(uid, thing.Kind).Count);
                        detail = left == 0 ? "Goal reached" : $"{left:N0} still needed";
                    }
                }
                else if (Catalog.Crafts.FirstOrDefault(c => c.Uid == uid) is { } craft)
                {
                    name = craft.Name;
                    var missing = craft.Needs.FirstOrDefault(n => Count(n.Uid) < n.Count);
                    detail = missing != null ? $"Need {missing.Count - Count(missing.Uid):N0} {missing.Name}"
                        : craft.Needs.Count > 0 ? "Ingredients collected" : "Recipe unavailable";
                }
                else detail = "Progress unavailable";
            }
            return new { name, detail };
        });
        return J.Node(new { rows, more = Math.Max(0, keys.Length - 4), confirmed });
    }

    private bool HudEquipmentUnknown(GameItem item) => Owned(item.Uid) == 0 && EquipmentSection(item.Category) is { } section &&
        Inventory?.OptionalQuantitySections?.ContainsKey(section) != true;
}
