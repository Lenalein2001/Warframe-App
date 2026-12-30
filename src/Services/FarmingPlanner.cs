using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed record FarmingThing(string Kind, string Name, string? Image, string Sub, long? TopRank);
public sealed record PlannedPart(string Uid, string Name, long Need, long Have, long Crafting, long Builds, bool RecipeUnknown, long ToCollect);
public sealed record RequiredItem(string Name, long Count, long? Owned);
public sealed record FarmingPlan(List<PlannedPart> Parts, List<RequiredItem> Requires, Dictionary<string, CraftNeed> Materials, long Credits);

public sealed class FarmingPlanner(GameView view)
{
    private HashSet<string?>? buildingOutputs;
    private HashSet<string?> BuildingOutputs => buildingOutputs ??= (view.Inventory?.Foundry ?? [])
        .Select(job => view.Catalog.Recipes.GetValueOrDefault(job.Recipe)?.Result).ToHashSet();
    private static string ComponentName(string name) =>
        name.EndsWith(" Blueprint", StringComparison.OrdinalIgnoreCase) ? name[..^10] : name;
    private static string CollectName(PlannedPart part) =>
        part.Builds > 0 ? ComponentName(part.Name) + " blueprint" : part.Name;
    private static string? NextBuild(FarmingPlan plan)
    {
        var builds = plan.Parts.Where(p => p.Builds > 0).ToArray();
        return builds.Length switch {
            0 => null,
            1 => "Craft " + ComponentName(builds[0].Name),
            _ => $"Craft {builds.Length} components"
        };
    }
    private long MaterialShortage(CraftNeed n) =>
        Math.Max(0, Math.Max(0, n.Count - view.HeldStack(n.Uid)) - view.IngredientStage(n.Uid).Queued);
    public FarmingThing? Thing(string uid)
    {
        if (view.Catalog.Items.GetValueOrDefault(uid) is { } item) return new("item", item.Name, Catalog.ImageUrl(item.Image), item.Category, null);
        if (view.Catalog.Inventory.GetValueOrDefault(uid) is { Hidden: false } e && e.Kind is "Mods" or "Arcanes")
        {
            var name = e.Name ?? view.Catalog.Lookup.GetValueOrDefault(uid)?.Name; if (name == null) return null;
            var label = e.Kind == "Mods" ? "Mod" : "Arcane";
            return new(e.Kind == "Mods" ? "mod" : "arcane", name, e.Icon, e.Rarity == null ? label : label + " - " + e.Rarity, e.Rank);
        }
        if (view.Catalog.Lookup.GetValueOrDefault(uid) is { Category: "Mods" } mod) return new("mod", mod.Name, null, "Mod", null);
        if (!view.Catalog.Resources.TryGetValue(uid, out var resource)) return null;
        var resourceName = view.Catalog.Names.GetValueOrDefault(uid) ?? view.Catalog.Inventory.GetValueOrDefault(uid)?.Name ?? resource;
        return new("resource", resourceName, view.IconOf(uid, resourceName), "Resource", null);
    }
    public static long ArcaneCopies(long rank) { var r = Math.Max(0, rank); return checked((r + 1) * (r + 2) / 2); }
    public static long DefaultTarget(FarmingThing thing) => thing.Kind == "arcane" && thing.TopRank.HasValue ? ArcaneCopies(thing.TopRank.Value) : 1;
    internal string HudItemDetail(GameItem item)
    {
        if (view.Status(item).Building || BuildingOutputs.Contains(item.Uid)) return "Building in the Foundry";
        var plan = Plan(item);
        var shortages = plan.Parts.Select(p => (Name: CollectName(p), Left: p.ToCollect))
            .Concat(plan.Requires.Select(r => (r.Name, Left: r.Count - r.Owned.GetValueOrDefault())))
            .Concat(plan.Materials.Values.Select(m => (m.Name, Left: MaterialShortage(m))))
            .Where(s => s.Left > 0).ToList();
        if (view.Inventory?.Currencies.Credits is long credits && plan.Credits > credits)
            shortages.Add(("Credits", plan.Credits - credits));
        if (shortages.Count > 0)
        {
            var first = shortages[0];
            var name = first.Name.StartsWith(item.Name + " ", StringComparison.Ordinal) ? first.Name[(item.Name.Length + 1)..] : first.Name;
            return $"Need {first.Left:N0} {name}" + (shortages.Count > 1 ? $" (+{shortages.Count - 1} more)" : "");
        }
        if (item.Components.Count == 0 || !view.Catalog.RecipesAvailable || plan.Parts.Any(p => p.RecipeUnknown))
            return "Recipe unavailable";
        if (plan.Credits > 0 && view.Inventory?.Currencies.Credits == null) return "Credit balance unavailable";
        if (plan.Materials.Values.Any(n => view.HeldStack(n.Uid) < n.Count)) return "Ingredients in the Foundry";
        return NextBuild(plan) ?? (plan.Parts.Any(p => p.Crafting > 0) ? "Parts building in the Foundry" : "Ingredients collected");
    }
    public (long Count, List<long>? Ranks, bool ByHand) Held(string uid, string kind)
    {
        if (view.Inventory?.Complete != true && view.HandCount(uid) is { } hand) return (hand, null, true);
        var ranks = kind is "mod" or "arcane" && view.Inventory?.Upgrades != null ? view.Inventory.Upgrades.GetValueOrDefault(uid) ?? [] : null;
        var ranked = ranks?.Sum(r => kind == "arcane" ? ArcaneCopies(r) : 1) ?? 0;
        return (checked(view.HeldStack(uid) + ranked), ranks, false);
    }
    public FarmingPlan Plan(GameItem item)
    {
        var materials = new Dictionary<string, CraftNeed>(); var parts = new List<PlannedPart>(); long credits = 0;
        void Add(string uid, string name, long n) { if (n > 0) materials[uid] = new(uid, name, checked((materials.GetValueOrDefault(uid)?.Count ?? 0) + n)); }
        foreach (var c in item.Components.Where(c => c.Kind == "part"))
        {
            var alt = view.Catalog.Parts.GetValueOrDefault(c.Uid)?.Alt;
            if (view.RecipeForPart(c.Uid) is { } recipe)
            {
                var (built, blueprints, queued) = view.ComponentStock(c.Uid, recipe);
                var left = (long)Math.Max(0m, c.Count - (decimal)built - queued);
                var builds = left == 0 ? 0 : 1 + (left - 1) / recipe.Quantity;
                // One reusable print can cover several jobs. Only the jobs still
                // needed incur material and credit costs.
                var collect = recipe.ConsumeOnUse == false ? Math.Min(builds, 1) : builds;
                collect = Math.Max(0, collect - blueprints);
                var covered = collect == 0 ? c.Count : c.Count - left + blueprints * recipe.Quantity;
                foreach (var n in recipe.Ingredients) Add(n.Uid, n.Name, checked(n.Count * builds));
                credits = checked(credits + (recipe.Credits ?? 0) * builds);
                parts.Add(new(c.Uid, c.Name, c.Count, covered, queued, builds, false, collect));
                continue;
            }
            var crafting = (long)Math.Min(long.MaxValue, view.FoundryOutput(c.Uid));
            var held = view.HeldStack(c.Uid);
            var component = c.Uid.EndsWith("Component", StringComparison.Ordinal) ? c.Uid : alt;
            var unknown = component?.EndsWith("Component", StringComparison.Ordinal) == true &&
                !c.Name.Equals(item.Name + " Blueprint", StringComparison.Ordinal) &&
                view.HeldStack(component) < c.Count - crafting;
            var have = checked(held + (alt == null ? 0 : view.HeldStack(alt)) + crafting);
            parts.Add(new(c.Uid, c.Name, c.Count, have, crafting, 0, unknown, Math.Max(0, c.Count - have)));
        }
        foreach (var c in item.Components.Where(c => c.Kind == "resource")) Add(c.Uid, c.Name, c.Count);
        var final = item.Components.Where(c => c.Kind == "part").SelectMany(c => new[] { c.Uid, view.Catalog.Parts.GetValueOrDefault(c.Uid)?.Alt }).OfType<string>()
            .Select(id => view.Catalog.Recipes.GetValueOrDefault(id)).OfType<PartRecipe>().FirstOrDefault(r => r.Result == item.Uid);
        credits = checked(credits + (final?.Credits ?? 0));
        return new(parts, item.Components.Where(c => c.Kind == "item").Select(c => new RequiredItem(c.Name, c.Count, view.RecordedOwnership(c.Uid))).ToList(),
            materials.OrderBy(p => p.Value.Name, StringComparer.Ordinal).ToDictionary(p => p.Key, p => p.Value), credits);
    }
    public JsonObject Row(FarmingTask task) => Row(task, null);
    private JsonObject Row(FarmingTask task, FarmingPlan? prepared)
    {
        var t = Thing(task.Uid);
        if (t == null) return (JsonObject)J.Node(new { uid = task.Uid, kind = "unknown", name = view.Catalog.NameOf(task.Uid), image = (string?)null, sub = "Unknown", state = "missing", note = "Not in the loaded game data", have = 0, need = 1 });
        string state, note; long have, need;
        var hasRelics = false; var craftParts = false;
        if (t.Kind == "item" && view.Catalog.Items.GetValueOrDefault(task.Uid) is { } item)
        {
            hasRelics = item.IsPrime && view.RelicPartIds(item).Any();
            var plan = prepared ?? Plan(item); var st = view.Status(item);
            need = plan.Parts.Sum(p => p.Need) + plan.Requires.Sum(r => r.Count); have = plan.Parts.Sum(p => Math.Min(p.Have, p.Need)) + plan.Requires.Sum(r => Math.Min(r.Owned ?? 0, r.Count));
            var missing = plan.Parts.Where(p => p.ToCollect > 0).Select(CollectName)
                .Concat(plan.Requires.Where(r => (r.Owned ?? 0) < r.Count).Select(r => r.Name)).ToArray();
            var outstanding = plan.Materials.Values.Where(n => view.HeldStack(n.Uid) < n.Count).ToList();
            var shortfalls = outstanding.Where(n => MaterialShortage(n) > 0).Select(n => n.Name).ToList();
            if (view.Inventory?.Currencies.Credits is { } money && money < plan.Credits) shortfalls.Add("Credits");
            var unknown = plan.Parts.Count(p => p.RecipeUnknown);
            if (st.Owned > 0) { state = "done"; note = "Owned"; have = need = 1; }
            else if (st.Building || BuildingOutputs.Contains(item.Uid)) { state = "building"; note = "Building in the foundry"; have = need = 1; }
            else if (!view.OwnershipKnown(item) || view.Inventory is not { Complete: true, FoundryCaptured: true } || plan.Requires.Any(r => r.Owned == null))
            { state = "pending"; note = "Waiting for inventory and Foundry sync"; }
            else if (need == 0 && plan.Materials.Count == 0) { state = "missing"; note = "Not owned"; have = 0; need = 1; }
            else if (missing.Length > 0)
            {
                state = "missing";
                var name = missing[0];
                if (name.StartsWith(item.Name + " ", StringComparison.Ordinal)) name = name[(item.Name.Length + 1)..];
                note = missing.Length > 1 ? $"Missing {need - have} of {need} parts" :
                    name.EndsWith(" blueprint", StringComparison.Ordinal) ? "Get the " + name : "Missing " + name;
            }
            else if (shortfalls.Count > 0) { state = "resources"; note = shortfalls.Count == 1 ? "Short of " + shortfalls[0] : $"Short of {shortfalls.Count} resources"; need = Math.Max(1, plan.Materials.Count + (plan.Credits > 0 ? 1 : 0)); have = Math.Max(0, need - shortfalls.Count); }
            else if (unknown > 0 || plan.Credits > 0 && view.Inventory?.Currencies.Credits == null)
            { state = "resources"; note = unknown > 0 ? (unknown == 1 ? "One recipe unavailable" : $"{unknown} recipes unavailable") : "Credit balance unavailable"; have = plan.Materials.Count; need = have + Math.Max(1, unknown); }
            else if (outstanding.Count > 0) { state = "building"; note = "Waiting for ingredients in the Foundry"; have = need = 1; }
            else if (NextBuild(plan) is { } next) { state = "ready"; craftParts = true; note = next; have = need = 1; }
            else { state = plan.Parts.Any(p => p.Crafting > 0) ? "building" : "ready"; note = state == "building" ? "Waiting for parts in the Foundry" : "Ready to build"; have = need = 1; }
            if (state != "done" && view.Pending.Any(a => a.Effects.Any(e => e.Change != 0 &&
                (e.Uid == item.Uid || plan.Materials.ContainsKey(e.Uid) || e.Kind == "credits" && plan.Credits > 0 ||
                 item.Components.Any(c => c.Uid == e.Uid || view.Catalog.Parts.GetValueOrDefault(c.Uid)?.Alt == e.Uid)))))
            { state = "pending"; note = "Waiting for inventory confirmation"; }
        }
        else
        {
            var held = Held(task.Uid, t.Kind); var target = task.Target ?? DefaultTarget(t); have = Math.Min(held.Count, target); need = target;
            state = held.Count >= target ? "done" : "missing";
            note = t.Kind is "mod" or "arcane" && target == 1 ? held.Count > 0 ? "Owned" : "Not owned" : held.Count.ToString("N0", CultureInfo.InvariantCulture) + " of " + target.ToString("N0", CultureInfo.InvariantCulture) + (t.Kind is "mod" or "arcane" ? " copies" : "");
            if (held.ByHand || view.Inventory?.Complete != true || (have < target && t.Kind is ("mod" or "arcane") &&
                (view.Inventory.Upgrades == null || view.Inventory.OptionalQuantitySections?.ContainsKey("RawUpgrades") != true)))
            { state = "pending"; note = "Waiting for a confirmed inventory count"; }
        }
        if (state == "done" && view.Pending.Any(a => a.Effects.Any(e => e.Uid == task.Uid && e.Change > 0)))
        { state = "pending"; note = "Waiting for inventory confirmation"; }
        return (JsonObject)J.Node(new { uid = task.Uid, kind = t.Kind, name = t.Name, image = t.Image, sub = t.Sub, state, note, have, need, hasRelics, craftParts = craftParts && state == "ready" });
    }
    public JsonNode Board(bool summary = false)
    {
        var rows = view.Manual.Tasks.Select(Row).ToArray(); var done = rows.Count(r => J.S(r, "state") == "done");
        if (view.CaveRoll is { } roll)
        {
            var offered = J.A(roll, "offers").Select(p => J.S(p, "uid")).ToHashSet();
            var freshness = WorldService.CaveFreshness(J.D(roll["rolled"]), view.SpiralStart, view.SpiralEnd, J.Now);
            foreach (var row in rows)
                if (offered.Contains(J.S(row, "uid"))) row["cave"] = freshness;
        }
        var inventoryKnown = view.Inventory != null;
        var ranksKnown = view.Inventory?.Upgrades != null;
        var pending = view.Pending.Count;
        var sig = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { rows, inventoryKnown, ranksKnown, pending })))[..16].ToLowerInvariant();
        return summary ? J.Node(new { total = rows.Length, done, sig }) : J.Node(new { accountKey = view.Owner, tasks = rows, done, sig, inventoryKnown, ranksKnown, pending });
    }
    public JsonNode? Detail(string uid, HashSet<string>? openEras = null)
    {
        var thing = Thing(uid); if (thing == null) return null;
        var saved = view.Manual.Tasks.FirstOrDefault(t => t.Uid == uid); var task = saved ?? new(uid, null, 0);
        var item = view.Catalog.Items.GetValueOrDefault(uid);
        var prepared = item == null ? null : Plan(item);
        var row = Row(task, prepared);
        row["accountKey"] = view.Owner;
        row["onBoard"] = saved != null; row["inventoryKnown"] = view.Inventory != null;
        if (item != null && prepared is { } plan)
        {
            var detail = view.Detail(uid, openEras, includeBuildOffers: false)!;
            foreach (var part in J.A(detail, "parts").OfType<JsonObject>()) if (plan.Parts.FirstOrDefault(p => p.Uid == J.S(part, "uid")) is { } pp)
            { part["have"] = pp.Have; part["crafting"] = pp.Crafting; part["builds"] = pp.Builds; part["toCollect"] = pp.ToCollect; part["recipeUnknown"] = pp.RecipeUnknown; }
            row["item"] = detail;
            row["finalInFoundry"] = view.Status(item).Building || BuildingOutputs.Contains(item.Uid);
            var uses = plan.Parts.Where(p => p.Builds > 0)
                .SelectMany(p => view.RecipeForPart(p.Uid)!.Ingredients.Select(i => (i.Uid, Name: ComponentName(p.Name))))
                .ToLookup(i => i.Uid, i => i.Name);
            var known = view.Inventory is { Complete: true, FoundryCaptured: true } && J.S(row, "state") != "pending";
            row["materials"] = J.Array(plan.Materials.Values.Select(n => {
                var material = view.IngredientRow(n, known);
                material["forParts"] = J.Node(uses[n.Uid].Distinct());
                return material;
            }));
            row["credits"] = J.Node(new { need = plan.Credits, have = view.Inventory?.Currencies.Credits });
        }
        else
        {
            var held = Held(uid, thing.Kind);
            var known = held.ByHand || (thing.Kind == "resource" ? view.RecordedStack(uid).HasValue :
                held.Ranks != null && view.Inventory?.OptionalQuantitySections?.ContainsKey("RawUpgrades") == true);
            row["held"] = J.Node(new { count = held.Count, ranks = held.Ranks, byHand = held.ByHand, known });
            row["target"] = task.Target ?? DefaultTarget(thing);
            row["targetDefault"] = DefaultTarget(thing); row["topRank"] = thing.TopRank;
            if (thing.Kind == "arcane") row["rank"] = Enumerable.Range(0, (int)Math.Clamp(thing.TopRank ?? 0, 0, 100) + 1).Where(r => ArcaneCopies(r) <= held.Count).Select(r => (int?)r).LastOrDefault();
            row["drops"] = J.Array(view.Catalog.Drops.ForName(thing.Name)); row["dropCoverage"] = view.Coverage;
        }
        return row;
    }
    public JsonArray Find(string query)
    {
        if (query.Trim().Length < 2) return [];
        var candidates = view.Catalog.Items.Keys.Concat(view.Catalog.Inventory.Keys).Concat(view.Catalog.Lookup.Keys).Concat(view.Catalog.Resources.Keys).Distinct()
            .Select(uid => (Uid: uid, Thing: Thing(uid))).Where(p => p.Thing != null && GameView.MatchRank(p.Thing.Name, query) != null);
        bool Variant(string uid) => new[] { "/Beginner/", "/Intermediate/", "/Expert/" }.Any(s => uid.Contains(s, StringComparison.Ordinal));
        return J.Array(candidates.OrderBy(p => Variant(p.Uid)).ThenBy(p => p.Uid, StringComparer.Ordinal).GroupBy(p => p.Thing!.Kind is "mod" or "arcane" ? p.Thing.Name.ToLowerInvariant() : p.Uid).Select(g => g.First())
            .OrderBy(p => GameView.MatchRank(p.Thing!.Name, query)).ThenBy(p => p.Thing!.Name.Length).ThenBy(p => p.Thing!.Name, StringComparer.Ordinal).Take(30)
            .Select(p => new { accountKey = view.Owner, key = p.Uid, kind = p.Thing!.Kind, name = p.Thing.Name, sub = p.Thing.Sub, image = p.Thing.Image, added = view.Manual.Tasks.Any(t => t.Uid == p.Uid) }));
    }
}
