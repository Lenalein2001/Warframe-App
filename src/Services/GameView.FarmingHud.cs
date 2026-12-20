using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed partial class GameView
{
    internal string HudGoalKey(string raw)
    {
        var uid = raw.StartsWith("lookup:", StringComparison.Ordinal) ? raw[7..] : raw;
        return Catalog.Aliases.GetValueOrDefault(uid) ?? uid;
    }

    internal string[] HudGoalKeys(ManualState goals) =>
        goals.Pinned.Concat(goals.Tasks.Select(t => t.Uid)).Select(HudGoalKey).Distinct().ToArray();

    // A pin describes intent, even before a sync. Never infer a shortage
    // from it or show another profile's goals while login is unresolved.
    internal HashSet<string> RewardGoalIds(string? playingKey)
    {
        if (playingKey == null || playingKey != Owner) return [];
        var goals = HudGoalKeys(Manual);
        var ids = goals.ToHashSet(StringComparer.Ordinal);
        foreach (var key in goals)
            if (Catalog.Items.TryGetValue(key, out var item)) ids.UnionWith(RelicPartIds(item));
        return ids;
    }

    internal string HudGoalName(string uid, FarmingThing? thing) => thing?.Name ??
        (Catalog.Relics.ContainsKey(uid) ? uid + " Relic" : Catalog.Crafts.FirstOrDefault(c => c.Uid == uid)?.Name ?? Catalog.NameOf(uid));

    internal JsonNode? FarmingHudGoals(ManualState goals, bool confirmed)
    {
        var available = HudGoalKeys(goals);
        var keys = goals.FarmingHudSelection is { } chosen ? chosen.Select(HudGoalKey).Intersect(available).Take(4).ToArray() : available;
        if (keys.Length == 0) return null;
        var tasks = goals.Tasks.DistinctBy(t => HudGoalKey(t.Uid)).ToDictionary(t => HudGoalKey(t.Uid));
        var planner = new FarmingPlanner(this);
        var rows = keys.Take(4).Select(uid =>
        {
            var thing = planner.Thing(uid);
            var name = HudGoalName(uid, thing);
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
                    detail = need > 0 ? $"{need:N0} still needed" : $"{have:N0} held";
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
