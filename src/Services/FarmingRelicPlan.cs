using System.Globalization;
using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed partial class GameView
{
    private sealed record TargetDrop(string Uid, string Name, double? Chance);
    private sealed record RelicRun(string Name, string Refinement, long Owned, bool Vaulted, double? Chance, TargetDrop[] Parts);
    internal sealed record HeldRelic(string Relic, string Refinement, long Copies, bool Vaulted, double? Chance);

    // Index the whole held stock once. The six sources shown on a part can
    // exclude a vaulted relic the player already has at a better refinement.
    internal Dictionary<string, HeldRelic>? PrimeRelicPicks()
    {
        if (!PrimeStockConfirmed) return null;
        var best = new Dictionary<string, HeldRelic>(StringComparer.Ordinal);
        foreach (var relic in Catalog.Relics.Values)
        {
            foreach (var (tier, uid) in relic.Uids)
            {
                var copies = HeldStack(uid);
                if (copies <= 0) continue;
                foreach (var group in relic.Rewards.Values.GroupBy(r => r.Uid))
                {
                    if (!Catalog.Parts.TryGetValue(group.Key, out var part) || part.Items.Count == 0) continue;
                    var chance = CombinedChance(group.Select(r => r.Chance.GetValueOrDefault(tier)));
                    if (chance == 0) continue;
                    if (best.TryGetValue(group.Key, out var prior) && !PreferHeldRelic(relic, tier, copies, chance, prior)) continue;
                    best[group.Key] = new(relic.Name, tier, copies, relic.Vaulted, chance);
                }
            }
        }
        return best;
    }

    private static bool PreferHeldRelic(GameRelic candidate, string tier, long copies, double? chance, HeldRelic prior)
    {
        var order = Nullable.Compare(chance, prior.Chance);
        if (order != 0) return order > 0;
        order = copies.CompareTo(prior.Copies);
        if (order != 0) return order > 0;
        if (candidate.Vaulted != prior.Vaulted) return !candidate.Vaulted;
        order = CultureInfo.InvariantCulture.CompareInfo.Compare(candidate.Name, prior.Relic,
            CompareOptions.IgnoreCase | CompareOptions.NumericOrdering);
        if (order == 0) order = StringComparer.Ordinal.Compare(candidate.Name, prior.Relic);
        if (order != 0) return order < 0;
        // Prefer the least refined tier when the odds and copies already tie.
        order = Array.IndexOf(Services.Catalog.Refinements, tier).CompareTo(Array.IndexOf(Services.Catalog.Refinements, prior.Refinement));
        return order < 0 || order == 0 && StringComparer.Ordinal.Compare(tier, prior.Refinement) < 0;
    }

    private static double? CombinedChance(IEnumerable<double?> entries)
    {
        double sum = 0;
        foreach (var value in entries)
        {
            if (value is not (>= 0 and <= 100)) return null;
            sum += value.Value;
        }
        // Published percentages can round slightly above 100.
        return sum <= 100.05 ? Math.Min(100, sum) : null;
    }

    public JsonNode FarmingRelics()
    {
        var inventory = Inventory;
        var status = inventory?.Complete != true ? "inventory" : Pending.Count > 0 ? "pending"
            : Manual.Tasks.Count == 0 ? "goals" : Catalog.Relics.Count == 0 ? "catalog" : "ready";
        if (status != "ready" || inventory == null) return J.Node(new { accountKey = Owner, status });

        string Canonical(string uid) => Catalog.Aliases.GetValueOrDefault(uid) ?? uid;
        var demand = new Dictionary<string, long>();
        var skipped = new List<string>();
        var goals = new Dictionary<string, List<string>>();
        foreach (var task in Manual.Tasks.DistinctBy(t => t.Uid))
        {
            if (!Catalog.Items.TryGetValue(task.Uid, out var item) || Owned(item.Uid) > 0 || Status(item).Building) continue;
            if (EquipmentSection(item.Category) is { } section && inventory.OptionalQuantitySections?.ContainsKey(section) != true)
            {
                skipped.Add(item.Name);
                continue;
            }
            foreach (var component in item.Components.Where(c => c.Kind == "part"))
            {
                var uid = Canonical(component.Uid);
                if (Catalog.Parts.GetValueOrDefault(uid) is not { Relics.Count: > 0 }) continue;
                demand[uid] = checked(demand.GetValueOrDefault(uid) + component.Count);
                if (!goals.TryGetValue(uid, out var list)) goals[uid] = list = [];
                if (!list.Contains(item.Name)) list.Add(item.Name);
            }
        }

        // Shared stock is consumed once across all goals. Only confirmed quantities are used.
        var missing = new Dictionary<string, long>();
        foreach (var (uid, need) in demand)
        {
            var alt = Catalog.Parts[uid].Alt;
            var stock = HeldStack(uid) + (alt != null && alt != uid ? HeldStack(alt) : 0m);
            stock += FoundryOutput(uid);
            if (stock < need) missing[uid] = (long)(need - stock);
        }
        var runs = new List<RelicRun>();
        var sources = missing.Keys.SelectMany(uid => Catalog.Parts[uid].Relics).Select(r => r.Relic).Distinct(StringComparer.Ordinal);
        foreach (var name in sources)
        {
            if (!Catalog.Relics.TryGetValue(name, out var relic)) continue;
            var rewards = relic.Rewards.Values.Where(r => missing.ContainsKey(Canonical(r.Uid))).ToArray();
            if (rewards.Length == 0) continue;
            var held = relic.Uids.Where(p => HeldStack(p.Value) > 0).ToArray();
            var refinements = held.Length > 0 ? held.Select(p => p.Key) : ["Intact"];
            foreach (var refinement in refinements)
            {
                var parts = rewards.GroupBy(r => Canonical(r.Uid)).Select(g => new TargetDrop(g.Key, Catalog.Parts[g.Key].Name,
                    CombinedChance(g.Select(r => r.Chance.GetValueOrDefault(refinement))))).OrderBy(p => p.Name, StringComparer.Ordinal).ToArray();
                var chance = CombinedChance(parts.Select(p => p.Chance));
                runs.Add(new(name, refinement, relic.Uids.TryGetValue(refinement, out var id) ? HeldStack(id) : 0, relic.Vaulted, chance, parts));
            }
        }
        return J.Node(new { accountKey = Owner, status, skipped, foundryKnown = inventory.FoundryCaptured || inventory.Foundry.Length > 0,
            parts = missing.Select(p => new { uid = p.Key, name = Catalog.Parts[p.Key].Name, need = p.Value, goals = goals[p.Key].Order(StringComparer.Ordinal) })
                .OrderBy(p => p.name, StringComparer.Ordinal),
            runs = runs.OrderByDescending(r => r.Chance).ThenBy(r => r.Name, StringComparer.Ordinal)
                .ThenBy(r => Array.IndexOf(Services.Catalog.Refinements, r.Refinement)) });
    }
}
