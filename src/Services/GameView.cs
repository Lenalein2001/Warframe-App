using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed record ItemStatus(long Xp, long Rank, string Status, bool Manual, long? Owned, bool Building);
public sealed record PartView(string Uid, string Name, long Need, long Have, string? Slug, long? Price, long? Ducats, bool Vaulted, string? Image, IEnumerable<PartRelic> Relics);

public sealed partial class GameView(Catalog catalog, InventorySnapshot? inventory, Profile? profile, ManualState manual, MarketService market)
{
    public Catalog Catalog { get; } = catalog;
    public InventorySnapshot? Inventory { get; } = inventory;
    public Profile? Profile { get; } = profile;
    public ManualState Manual { get; } = manual;
    public MarketService Market { get; } = market;
    public HashSet<string> Foundry { get; } = inventory?.Foundry.Select(f => f.Recipe).ToHashSet() ?? [];
    // Keep queued output separate from held inventory. A job can produce more
    // than one part, and its result may use the component ID instead of the blueprint.
    private Dictionary<string, decimal>? foundryOutput;
    internal decimal FoundryOutput(string uid)
    {
        if (Inventory?.Foundry.Length is not > 0) return 0;
        if (foundryOutput == null)
        {
            var output = new Dictionary<string, decimal>(StringComparer.Ordinal);
            foreach (var job in Inventory.Foundry)
            {
                var recipe = Catalog.Recipes.GetValueOrDefault(job.Recipe);
                var result = recipe?.Result ?? job.Recipe;
                var key = Catalog.Aliases.GetValueOrDefault(result) ?? result;
                output[key] = output.GetValueOrDefault(key) + (recipe?.Quantity ?? 1);
            }
            foundryOutput = output;
        }
        return foundryOutput.GetValueOrDefault(uid);
    }
    public long HeldStack(string uid) => Inventory?.Counts.GetValueOrDefault(uid) ?? 0;
    public long? HandCount(string uid) => Manual.Counts.TryGetValue(uid, out var c) && (Inventory == null || c.Time > (Inventory.SourceTimestamp ?? Inventory.ReadAt.ToUnixTimeMilliseconds() / 1000.0)) ? c.Count : null;
    public long Count(string uid)
    {
        var value = HandCount(uid) ?? HeldStack(uid);
        return Catalog.Parts.GetValueOrDefault(uid)?.Alt is { } alt ? checked(value + (HandCount(alt) ?? HeldStack(alt))) : value;
    }
    public long Xp(string uid) => Math.Max(Profile?.Xp.GetValueOrDefault(uid) ?? 0, Math.Max(Inventory?.Xp.GetValueOrDefault(uid) ?? 0, Inventory?.Equipment.GetValueOrDefault(uid)?.Xp ?? 0));
    internal bool MasteryKnown => Profile != null || Inventory?.Complete == true;
    private static long RecordedRank(GameItem item, long xp) => Math.Min(item.MaxRank, (long)Math.Sqrt(Math.Max(0, xp) / item.XpFactor));
    public long? Owned(string uid) => Inventory == null ? null : Inventory.Equipment.GetValueOrDefault(uid)?.Count ?? 0;
    internal bool OwnershipKnown(GameItem item) => Owned(item.Uid) > 0 || Inventory?.Complete == true &&
        (EquipmentSection(item.Category) is { } section ? Inventory.OptionalQuantitySections?.ContainsKey(section) == true : item.Category == "Warframes");
    internal long? RecordedOwnership(string uid) => Catalog.Items.TryGetValue(uid, out var item) && OwnershipKnown(item) ? Owned(uid) : null;
    public ItemStatus Status(GameItem it)
    {
        var xp = Xp(it.Uid); var rank = RecordedRank(it, xp);
        return new(xp, rank, rank >= it.MaxRank ? "mastered" : xp > 0 ? "leveling" : MasteryKnown ? "missing" : "unknown",
            !MasteryKnown && xp == 0 && Manual.Mastered.ContainsKey(it.Uid), Owned(it.Uid),
            FoundryOutput(it.Uid) > 0 || it.Components.Any(c => c.Kind == "part" && Foundry.Contains(c.Uid) && c.Name.EndsWith(it.Name + " Blueprint", StringComparison.Ordinal)));
    }
    public PartRecipe? RecipeForPart(string uid)
    {
        var part = Catalog.Parts.GetValueOrDefault(uid); if (part == null) return null;
        var direct = Catalog.Recipes.GetValueOrDefault(uid);
        if (direct != null && (direct.Result == uid || direct.Result == part.Alt)) return direct;
        var alternate = part.Alt == null ? null : Catalog.Recipes.GetValueOrDefault(part.Alt);
        return alternate != null && (alternate.Result == uid || alternate.Result == part.Alt) ? alternate : null;
    }
    internal (bool Component, long Queued) IngredientStage(string uid)
    {
        var key = Catalog.Aliases.GetValueOrDefault(uid) ?? uid;
        return RecipeForPart(key)?.Result == uid
            ? (true, (long)Math.Min(long.MaxValue, FoundryOutput(key))) : (false, 0);
    }

    // A blueprint can cover a collection goal, but it cannot be spent as a finished ingredient.
    internal (long Built, long Blueprints, long Queued) ComponentStock(string uid, PartRecipe recipe)
    {
        var blueprint = uid == recipe.Result ? Catalog.Parts[uid].Alt : uid;
        return (HeldStack(recipe.Result), blueprint == null ? 0 : HeldStack(blueprint),
            (long)Math.Min(long.MaxValue, FoundryOutput(uid)));
    }
    public string? ImageFor(string uid)
    {
        var canon = Catalog.Aliases.GetValueOrDefault(uid) ?? uid;
        if (Catalog.Parts.TryGetValue(canon, out var part))
        {
            var slug = Market.Slug(canon, part.Slug, part.Name);
            return Market.Item(slug)?.Image ?? part.Items.Select(id => Catalog.Items.GetValueOrDefault(id)).OfType<GameItem>().Select(it => MarketService.SlotGlyph(it.Category, canon)).FirstOrDefault(i => i != null)
                ?? part.Items.Select(Catalog.ImageFor).FirstOrDefault(i => i != null) ?? Catalog.ImageFor(uid);
        }
        return Catalog.ImageFor(uid);
    }
    public string? IconOf(string uid, string name) => Catalog.Art.TryGetValue(Services.Catalog.ArtKey(name), out var art) ? Services.Catalog.ImageUrl(art) : Catalog.Inventory.GetValueOrDefault(uid)?.Icon ?? Catalog.ArtByName(name);
    public List<PartView> Parts(GameItem it, bool prices = false) => it.Components.Where(c => c.Kind == "part").Select(c => {
        var p = Catalog.Parts.GetValueOrDefault(c.Uid); var slug = Market.Slug(c.Uid, p?.Slug, p?.Name);
        return new PartView(c.Uid, c.Name, c.Count, Count(c.Uid), slug, Market.Price(slug, prices)?.Sell, Market.Item(slug)?.Ducats, p?.Vaulted ?? false, ImageFor(c.Uid), p?.Relics.Take(6) ?? []); }).ToList();
    public Dictionary<string, long> NeededParts()
    {
        var result = new Dictionary<string, long>();
        foreach (var it in Catalog.Items.Values.Where(HasPrimeDemand))
        {
            foreach (var c in it.Components.Where(c => c.Kind == "part"))
            {
                var uid = Catalog.Aliases.GetValueOrDefault(c.Uid) ?? c.Uid;
                result[uid] = checked(result.GetValueOrDefault(uid) + c.Count);
            }
        }
        return result;
    }
    private bool HasPrimeDemand(GameItem item) => item.IsPrime && Status(item) is { Status: not "mastered", Owned: not > 0, Building: false };
    private bool PrimeStockConfirmed => Inventory is { Complete: true, FoundryCaptured: true, IdentityVerified: true } && Pending.Count == 0;
    public static (long Rank, long Floor, long Next) RankFor(long points)
    {
        long rank = 0; while (rank < 30 && 2500 * (rank + 1) * (rank + 1) <= points) rank++;
        if (rank < 30) return (rank, 2500 * rank * rank, 2500 * (rank + 1) * (rank + 1));
        var legendary = Math.Max(0, (points - 2250000) / 147500);
        return (30 + legendary, 2250000 + 147500 * legendary, 2250000 + 147500 * (legendary + 1));
    }
    public Progress? Progress()
    {
        var sources = new[] { Profile?.Progress, Inventory?.Progress }.OfType<Progress>().ToArray(); if (sources.Length == 0) return null;
        var nodes = new Dictionary<string, long>(); var skills = new Dictionary<string, long>();
        foreach (var p in sources) { foreach (var (key, n) in p.Nodes) nodes[key] = Math.Max(nodes.GetValueOrDefault(key), n); foreach (var (key, n) in p.Intrinsics) skills[key] = Math.Max(skills.GetValueOrDefault(key), n); }
        return new(nodes, skills);
    }
    public JsonNode MasteryProgress()
    {
        var categories = Catalog.Items.Values.GroupBy(i => i.Category, i => (rank: RecordedRank(i, Xp(i.Uid)), i.MaxRank, perRank: (long)(i.XpFactor / 5)))
            .Select(g => new { category = g.Key, mastered = g.Count(i => i.rank >= i.MaxRank), total = g.Count(),
                points = g.Sum(i => i.rank * i.perRank), possible = g.Sum(i => i.MaxRank * i.perRank) }).OrderByDescending(g => g.total).ToArray();
        var points = categories.Sum(c => c.points); var possible = categories.Sum(c => c.possible); var progress = Progress();
        long starChart = 0, steelPath = 0, railjack = 0, drifter = 0;
        if (progress != null)
        {
            foreach (var (tag, tier) in progress.Nodes) { var xp = tag.EndsWith("Junction", StringComparison.Ordinal) ? 1000 : Catalog.NodeXp.GetValueOrDefault(tag); starChart += xp; if (tier >= 1) steelPath += xp; }
            foreach (var (skill, rank) in progress.Intrinsics) { var xp = Math.Max(0, rank) * 1500; if (skill.StartsWith("LPS_DRIFT_", StringComparison.Ordinal)) drifter += xp; else railjack += xp; }
        }
        var total = points + starChart + steelPath + railjack + drifter; var ranks = RankFor(total);
        return J.Node(new { known = MasteryKnown, mastered = categories.Sum(c => c.mastered), points, possible, total, lacks = progress == null ? "profile" : Catalog.NodeXp.Count == 0 ? "starChart" : null, rank = ranks.Rank, rankFloor = ranks.Floor, nextAt = ranks.Next,
            sources = new { gear = points, starChart, steelPath, railjack, drifter }, byCategory = categories });
    }
    public JsonArray Mastery() => J.Array(Catalog.Items.Values.OrderBy(i => i.Category, StringComparer.Ordinal).ThenBy(i => i.Name, StringComparer.Ordinal).Select(it =>
    {
        var st = Status(it); var row = (JsonObject)J.Node(new { uid = it.Uid, name = it.Name, category = it.Category, type = it.Kind, isPrime = it.IsPrime, vaulted = it.Vaulted,
            maxRank = it.MaxRank, masteryReq = it.MasteryReq, image = Services.Catalog.ImageUrl(it.Image), points = st.Rank * (long)(it.XpFactor / 5), maxPoints = it.MaxRank * (long)(it.XpFactor / 5) });
        MergeStatus(row, st);
        // A recorded rank survives selling the item. Only a covered equipment section can establish absence.
        row["ownershipKnown"] = OwnershipKnown(it);
        if (st.Status != "mastered")
        {
            var parts = Parts(it); row["parts"] = J.Array(parts.Select(p => new { name = p.Name, need = p.Need, have = p.Have, vaulted = p.Vaulted, image = p.Image }));
            row["buildable"] = parts.Count > 0 && parts.All(p => p.Have >= p.Need); row["requires"] = J.Array(it.Components.Where(c => c.Kind == "item").Select(c => c.Name));
            row["farm"] = J.Array(parts.Where(p => p.Have < p.Need && p.Relics.Any()).Select(p => { var live = p.Relics.Where(r => !r.Vaulted).ToArray(); return new { part = p.Name, relics = (live.Length > 0 ? live : p.Relics).Take(3).Select(r => $"{r.Relic} ({r.Rarity ?? "?"})"), vaulted = live.Length == 0 }; }));
        }
        return row;
    }));
    private static void MergeStatus(JsonObject row, ItemStatus st) { foreach (var (key, value) in (JsonObject)J.Node(st)) row[key] = value?.DeepClone(); }
    public JsonArray Primes() => EquipmentBuilds(true);
    public JsonArray Craftable() => EquipmentBuilds(false);
    private JsonArray EquipmentBuilds(bool primes)
    {
        var rows = new List<JsonObject>();
        foreach (var it in Catalog.Items.Values.Where(i => !primes || i.IsPrime))
        {
            var parts = Parts(it, primes); if (parts.Count == 0) continue;
            var st = Status(it); var have = parts.Sum(p => Math.Min(p.Have, p.Need)); var need = parts.Sum(p => p.Need);
            var row = (JsonObject)J.Node(new { uid = it.Uid, name = it.Name, category = it.Category, vaulted = it.Vaulted, image = Services.Catalog.ImageUrl(it.Image), status = st.Status,
                owned = st.Owned, parts, have, need, complete = have >= need });
            if (primes)
            {
                row["ownershipKnown"] = OwnershipKnown(it);
                if (Inventory is { Complete: true, FoundryCaptured: true, Foundry.Length: > 0 } && Pending.Count == 0)
                {
                    if (st.Building) row["building"] = true;
                    var queued = new JsonObject();
                    foreach (var part in parts.Where(p => p.Have < p.Need))
                    {
                        var count = Math.Min(part.Need - part.Have, FoundryOutput(part.Uid));
                        if (count > 0) queued[part.Uid] = (long)count;
                    }
                    if (queued.Count > 0) row["queued"] = queued;
                }
                var setSlug = Market.Slug(null, it.SetSlug, it.Name + " Set"); row["rank"] = st.Rank; row["setPrice"] = Market.Price(setSlug)?.Sell; row["setSlug"] = setSlug;
                row["requires"] = J.Array(it.Components.Where(c => c.Kind == "item").Select(c => c.Name));
            }
            else { row["isPrime"] = it.IsPrime; row["masteryReq"] = it.MasteryReq; row["buildable"] = parts.All(p => p.Have >= p.Need); }
            rows.Add(row);
        }
        return J.Array(rows.OrderByDescending(r => J.N(r, "have") / (double)Math.Max(1, J.N(r, "need"))).ThenBy(r => J.S(r, "name"), StringComparer.Ordinal));
    }
    public JsonArray Crafts() => J.Array(Catalog.Crafts.Select(c => {
        var parts = c.Needs.Select(n => new { name = n.Name, need = n.Count, have = Count(n.Uid), image = Services.Catalog.ImageUrl(n.Image) }).ToArray(); var met = parts.Count(p => p.have >= p.need);
        return new { uid = c.Uid, name = c.Name, category = c.Kind, craft = true, pinned = Manual.Pinned.Contains(c.Uid), image = Services.Catalog.ImageUrl(c.Image), masteryReq = c.MasteryReq,
            quantity = c.Quantity, held = Count(c.Uid), have = met, need = parts.Length, buildable = parts.Length > 0 && met == parts.Length, parts }; }).OrderByDescending(c => c.have / (double)Math.Max(1, c.need)));
    public JsonArray PendingFoundry(bool includeBuildOffers = true) => J.Array((Inventory?.Foundry ?? []).OrderBy(f => f.Done ?? double.MaxValue).Select(f => new {
        uid = f.Recipe, name = Catalog.NameOf(f.Recipe), done = f.Done, image = ImageFor(f.Recipe),
        known = Catalog.Items.ContainsKey(f.Recipe) || Catalog.Aliases.ContainsKey(f.Recipe),
        build = includeBuildOffers && Output(f) is { } result ? BuildOffer(result, f) : null }));
    private static bool IsWeapon(GameItem? item) => item?.Category is "Primary" or "Secondary" or "Melee" or "Arch-Gun" or "Arch-Melee" or "SentinelWeapons";

    public JsonNode InventoryRows()
    {
        if (Inventory == null) return J.Node(new { accountKey = Owner, items = Array.Empty<object>(), source = (string?)null, pending = Pending.Count, pendingGroups = PendingGroups() });
        var goals = Manual.Tasks.Select(t => t.Uid).ToHashSet(StringComparer.Ordinal);
        var entries = Inventory.Equipment.Select(p => (p.Key, p.Value.Count)).Concat(Inventory.Counts.Where(p => p.Value > 0 && !Inventory.Equipment.ContainsKey(p.Key)).Select(p => (p.Key, p.Value)));
        var rows = entries.Select(p => { var (name, kind, image) = InventoryEntry(p.Key); var slug = Market.Slug(p.Key, null, name); if (Market.Item(slug) == null) slug = null;
            var item = Catalog.Items.GetValueOrDefault(p.Key);
            var uses = Catalog.CraftingUses.GetValueOrDefault(p.Key) ?? [];
            var part = Catalog.Parts.GetValueOrDefault(Catalog.Aliases.GetValueOrDefault(p.Key) ?? p.Key);
            return new { uid = p.Key, name, kind, count = p.Item2, image, price = Market.Price(slug, false)?.Sell, ducats = Market.Item(slug)?.Ducats, slug,
                isWeapon = IsWeapon(item), onBoard = goals.Contains(p.Key), perSet = PerSet(part),
                mastered = item == null ? (bool?)null : Status(item).Status == "mastered", craftingUses = uses.Length,
                craftingKnown = Catalog.RecipesAvailable,
                hasDetail = item != null || Catalog.Aliases.ContainsKey(p.Key) || Catalog.RelicUids.ContainsKey(p.Key) || Catalog.Inventory.ContainsKey(p.Key) || Catalog.Lookup.ContainsKey(p.Key),
                lookupDetail = item == null && !Catalog.Aliases.ContainsKey(p.Key) && !Catalog.RelicUids.ContainsKey(p.Key) && !Catalog.Inventory.ContainsKey(p.Key) && Catalog.Lookup.ContainsKey(p.Key) }; });
        return J.Node(new { accountKey = Owner, items = rows, source = Inventory.Provider, pending = Pending.Count, pendingGroups = PendingGroups(),
            synced = Inventory.SourceTimestamp, imported = Inventory.ReadAt.ToUnixTimeMilliseconds() / 1000.0, currencies = Inventory.Currencies, recipesAvailable = Catalog.RecipesAvailable });
    }
    private (string Name, string Kind, string? Image) InventoryEntry(string uid, HashSet<string>? visiting = null)
    {
        visiting ??= []; if (!visiting.Add(uid)) return (Catalog.NameOf(uid), "Other", null);
        var export = Catalog.Inventory.GetValueOrDefault(uid); var icon = export?.Icon;
        if (export?.Kind is "Resources" or "Gems and ores" or "Fish" && export.Name != null && Catalog.Art.TryGetValue(Services.Catalog.ArtKey(export.Name), out var art)) icon = Services.Catalog.ImageUrl(art);
        if (Catalog.Items.TryGetValue(uid, out var it)) return (it.Name, it.Category, Services.Catalog.ImageUrl(it.Image) ?? icon);
        if (export?.Name is { } name && export.Result == null) return (name, export.Kind, icon);
        var canon = Catalog.Aliases.GetValueOrDefault(uid);
        if (canon != null && Catalog.Parts.TryGetValue(canon, out var part)) return (part.Name + (uid.EndsWith("Blueprint", StringComparison.Ordinal) && !part.Name.EndsWith("Blueprint", StringComparison.Ordinal) ? " Blueprint" : ""), part.Name.Contains("Prime", StringComparison.Ordinal) ? "Prime parts" : "Parts", ImageFor(uid) ?? icon);
        if (Catalog.RelicUids.TryGetValue(uid, out var relic)) return ($"{relic.Name} {relic.Refinement}", "Relics", Services.Catalog.ImageUrl(Catalog.Relics[relic.Name].Image) ?? icon);
        if (export != null)
        {
            if (export.Name != null) return (export.Name, export.Kind, icon);
            if (export.Result is { } result) { var built = InventoryEntry(result, visiting); return (built.Name + " Blueprint", export.Kind, icon ?? built.Image); }
        }
        return (Catalog.NameOf(uid), uid.Contains("/Upgrades/Mods/", StringComparison.Ordinal) ? "Mods"
            : uid.Contains("/Weapons/", StringComparison.Ordinal) || uid.Contains("/Powersuits/", StringComparison.Ordinal) ? "Weapons"
            : new[] { "/Resources/", "/MiscItems/", "/Research/" }.Any(p => uid.Contains(p, StringComparison.Ordinal)) ? "Resources" : "Other", icon);
    }
    // Send the frame index once, including parts from relics the player doesn't
    // own. Component IDs have already been resolved to their blueprint aliases.
    internal IEnumerable<string> RelicPartIds(GameItem item) =>
        item.Components.Where(c => c.Kind == "part")
            .Select(c => Catalog.Aliases.GetValueOrDefault(c.Uid) ?? c.Uid)
            .Where(id => Catalog.Parts.GetValueOrDefault(id)?.Relics.Count > 0).Distinct();

    internal JsonNode? RelicEquipment(string? uid)
    {
        if (string.IsNullOrEmpty(uid) || !Catalog.Items.TryGetValue(uid, out var item) || !item.IsPrime) return null;
        return J.Node(new { name = item.Name, parts = RelicPartIds(item).Select(id =>
        {
            var part = Catalog.Parts[id];
            return new { uid = id, name = part.Name, perSet = RecipeQuantity(item, id), missing = RecipeShortage(item, id) };
        }) });
    }

    internal JsonArray RelicFrames() => J.Array(Catalog.Items.Values
        .Where(item => item.IsPrime && item.Category == "Warframes")
        .Select(item => new
        {
            name = item.Name,
            parts = RelicPartIds(item)
                .Select(id => new { uid = id, name = Catalog.Parts[id].Name, perSet = RecipeQuantity(item, id), missing = RecipeShortage(item, id) }).ToArray()
        })
        .Where(frame => frame.parts.Length != 0).OrderBy(frame => frame.name, StringComparer.OrdinalIgnoreCase));

    public JsonObject RelicRow(GameRelic relic, Dictionary<string, long>? needed = null)
    {
        needed ??= NeededParts(); var counts = relic.Uids.ToDictionary(p => p.Key, p => Count(p.Value)); var total = counts.Values.Sum();
        var known = Inventory is { Complete: true, FoundryCaptured: true } && Pending.Count == 0;
        var rewards = relic.Rewards.Values.OrderBy(r => r.Rarity switch { "Common" => 0, "Uncommon" => 1, "Rare" => 2, _ => 3 }).Select(r => {
            var part = Catalog.Parts.GetValueOrDefault(r.Uid); var slug = Market.Slug(r.Uid, r.Slug ?? part?.Slug, r.Name); var price = Market.Price(slug, total > 0)?.Sell;
            var target = known ? RewardSetTarget(part, needed.GetValueOrDefault(r.Uid)) : null;
            return new { name = r.Name, uid = r.Uid, rarity = r.Rarity, chance = r.Chance, price, ducats = Market.Item(slug)?.Ducats, image = Market.Item(slug)?.Image, have = Count(r.Uid), held = Inventory?.Complete == true ? HeldStack(r.Uid) : (long?)null, perSet = PerSet(part), needed = target }; }).ToArray();
        var relicSlug = Market.Slug(null, relic.Slug, relic.Name + " Relic");
        double? Value(string refinement)
        {
            double? value = null;
            foreach (var reward in rewards)
                if (reward.price is { } price && reward.chance.GetValueOrDefault(refinement) is { } chance)
                    value = (value ?? 0) + chance / 100 * price;
            return value.HasValue ? Math.Round(value.Value, 1) : null;
        }
        return (JsonObject)J.Node(new { name = relic.Name, era = relic.Era, vaulted = relic.Vaulted, counts, image = Services.Catalog.ImageUrl(relic.Image), total, uids = relic.Uids,
            rewards, needsCount = known && rewards.All(r => r.needed.HasValue) ? rewards.Count(r => r.needed > r.have) : (int?)null, slug = relicSlug,
            ev = new Dictionary<string, double?> { ["Intact"] = Value("Intact"), ["Radiant"] = Value("Radiant") }, price = Market.Price(relicSlug, total > 0)?.Sell });
    }
    public JsonArray Relics(bool ownedOnly, bool sources = false)
    {
        var needed = NeededParts(); var eras = new[] { "Lith", "Meso", "Neo", "Axi", "Requiem" };
        return J.Array(Catalog.Relics.Values.Where(r => !ownedOnly || r.Uids.Values.Any(uid => Count(uid) > 0))
            .OrderBy(r => Array.IndexOf(eras, r.Era)).ThenBy(r => r.Name, StringComparer.Ordinal).Select(r => {
                var row = RelicRow(r, needed);
                if (sources)
                {
                    if (Inventory?.Complete != true)
                    {
                        row["total"] = null;
                        row["counts"] = J.Node(r.Uids.ToDictionary(p => p.Key, p => RecordedStack(p.Value)));
                    }
                    var drops = Catalog.Drops.RelicSources(r.Name).ToArray();
                    row["source"] = J.Node(drops.FirstOrDefault());
                    row["sourceCount"] = drops.Length;
                }
                return row;
            }));
    }
    public JsonNode RelicPicks()
    {
        var rows = J.A(Relics(true)).ToArray(); var result = new JsonObject();
        foreach (var group in rows.GroupBy(r => J.S(r, "era")!))
        {
            var best = group.OrderByDescending(r => J.N(r, "needsCount")).ThenByDescending(r => J.D(J.Get(J.Get(r, "ev"), "Radiant")) ?? 0).First();
            result[group.Key] = J.Node(new { owned = group.Sum(r => J.N(r, "total")), kinds = group.Count(), best = new { name = J.S(best, "name"), needs = J.N(best, "needsCount"), ev = J.D(J.Get(J.Get(best, "ev"), "Radiant")), image = J.S(best, "image"), total = J.N(best, "total") } });
        }
        return result;
    }
    public JsonNode TradeReview(bool onlyExtras = false)
    {
        // Crafting can use an already built component. A market listing is for the exact reward.
        var board = CraftReservations(out var recipesKnown);
        var goals = Manual.Tasks.GroupBy(t => t.Uid).ToDictionary(g => g.Key, g => g.Max(t => t.Target ?? 1));
        var rows = new JsonArray();
        foreach (var part in Catalog.Parts.Values.Where(p => p.Relics.Count > 0 && p.Name.Contains("Prime", StringComparison.Ordinal)))
        {
            var manual = HandCount(part.Uid);
            var have = manual ?? HeldStack(part.Uid);
            if (have <= 0) continue;
            var setNeeds = new Dictionary<string, decimal>();
            foreach (var uid in part.Items)
            {
                if (!Catalog.Items.TryGetValue(uid, out var item) || !item.IsPrime) continue;
                var status = Status(item);
                if (status.Status == "mastered" || status.Owned > 0 || status.Building) continue;
                setNeeds[uid] = item.Components.Where(c => c.Kind == "part" && c.Uid == part.Uid).Sum(c => (decimal)c.Count);
            }
            var exactGoals = (board.GetValueOrDefault(part.Uid) ?? []).ToDictionary(g => g.Uid, g => g.Count);
            var consumed = exactGoals.Values.Sum();
            var planned = new Dictionary<string, decimal>(exactGoals);
            decimal builtAvailable = 0, builtTarget = 0;
            var alternateManual = false;
            if (part.Alt is { } alt && alt != part.Uid)
            {
                var builtGoals = board.GetValueOrDefault(alt) ?? [];
                alternateManual = HandCount(alt).HasValue;
                var builtMinimum = Math.Max(goals.GetValueOrDefault(alt), Manual.KeepCopies.GetValueOrDefault(alt));
                var usedByBoard = builtGoals.Sum(g => g.Count);
                builtAvailable = HeldStack(alt) - builtMinimum - usedByBoard;
                builtTarget = Math.Max(0, builtMinimum - HeldStack(alt));
                // A component and its blueprint can be two steps of the same farming goal.
                // Credit the larger count once when comparing the goal with its set.
                if (!Catalog.Recipes.TryGetValue(part.Uid, out var componentRecipe) || componentRecipe.Result != alt)
                    consumed += Math.Max(0, usedByBoard - Math.Max(0, HeldStack(alt) - builtMinimum));
                else if (builtMinimum > Manual.KeepCopies.GetValueOrDefault(alt))
                {
                    // The ingredient planner protects keep counts. Also protect built stock promised to a direct goal.
                    var initiallyAvailable = Math.Max(0, HeldStack(alt) - Manual.KeepCopies.GetValueOrDefault(alt));
                    consumed += Math.Min(usedByBoard, initiallyAvailable) - Math.Min(usedByBoard, Math.Max(0, HeldStack(alt) - builtMinimum));
                }
                foreach (var goal in builtGoals)
                    planned[goal.Uid] = Math.Max(planned.GetValueOrDefault(goal.Uid), goal.Count);
            }
            // Untracked sets can use remaining built pieces. Spend that stock only once across all sets.
            var additional = setNeeds.Sum(kv => Math.Max(0, kv.Value - planned.GetValueOrDefault(kv.Key)));
            var stillNeeded = Math.Max(0, additional - Math.Max(0, builtAvailable));
            var reserve = Math.Max(goals.GetValueOrDefault(part.Uid),
                Manual.KeepCopies.GetValueOrDefault(part.Uid) + consumed + stillNeeded + builtTarget);
            var reviewed = Inventory?.Complete == true && Pending.Count == 0 && recipesKnown && manual == null && !alternateManual;
            var slug = Market.Slug(part.Uid, part.Slug, part.Name);
            var quote = Market.Price(slug); var listing = Market.Item(slug);
            rows.Add(J.Node(new { uid = part.Uid, name = part.Name, have, reserve, manual = manual.HasValue,
                spare = reviewed ? (long?)Math.Max(0m, have - reserve) : null, slug, price = quote?.Sell, quoted = quote?.T,
                ducatsPerPlat = listing?.Ducats > 0 && quote?.Sell > 0 ? Math.Round(listing.Ducats.Value / (double)quote.Sell.Value, 1) : (double?)null,
                ducats = listing?.Ducats, image = listing?.Image ?? ImageFor(part.Uid), vaulted = part.Vaulted }));
        }
        if (onlyExtras) rows = J.Array(J.A(rows).Where(r => J.N(r, "spare") > 0)
            .OrderByDescending(r => (decimal)J.N(r, "price") * J.N(r, "spare")));
        return J.Node(new { accountKey = Owner, source = Inventory == null ? "manual" : "inventory",
            complete = Inventory?.Complete == true, pending = Pending.Count, recipesKnown, rows });
    }
    public JsonNode Collection()
    {
        var counts = Inventory?.Counts ?? [];
        bool setsNearConfirmed = PrimeStockConfirmed;
        int setsComplete = 0, setsStarted = 0, setsNear = 0;
        foreach (var item in Catalog.Items.Values.Where(i => i.IsPrime))
        {
            bool any = false;
            long missing = 0;
            long missingAfterFoundry = 0;
            foreach (var part in item.Components.Where(c => c.Kind == "part"))
            {
                var held = Count(part.Uid);
                any |= held > 0;
                var gap = Math.Max(0, part.Count - held);
                missing += gap;
                if (setsNearConfirmed)
                    missingAfterFoundry += (long)Math.Max(0m, gap - FoundryOutput(part.Uid));
            }
            if (setsNearConfirmed ? missingAfterFoundry == 1 && OwnershipKnown(item) && HasPrimeDemand(item) : missing == 1)
                setsNear++;
            if (any && missing == 0) setsComplete++;
            else if (any) setsStarted++;
        }
        return J.Node(new { relics = counts.Where(p => Catalog.RelicUids.ContainsKey(p.Key) && p.Value > 0).Sum(p => p.Value), relicKinds = counts.Count(p => Catalog.RelicUids.ContainsKey(p.Key) && p.Value > 0),
            primeParts = counts.Where(p => p.Value > 0 && Catalog.Parts.GetValueOrDefault(Catalog.Aliases.GetValueOrDefault(p.Key) ?? p.Key)?.Name.Contains("Prime", StringComparison.Ordinal) == true).Sum(p => p.Value),
            setsComplete, setsStarted, setsNear, setsNearConfirmed, modsKnown = Inventory?.Upgrades != null && Inventory.OptionalQuantitySections?.ContainsKey("RawUpgrades") == true,
            mods = Inventory?.Mods ?? 0, stacks = counts.Count });
    }
    public JsonArray Pinned()
    {
        if (Manual.Pinned.Count == 0) return [];
        var result = new JsonArray();
        foreach (var key in Manual.Pinned)
        {
            if (Catalog.Items.TryGetValue(key, out var it)) { var parts = Parts(it); result.Add(J.Node(new { key, kind = "item", name = it.Name, open = true, image = Services.Catalog.ImageUrl(it.Image), status = Status(it).Status, have = parts.Sum(p => Math.Min(p.Have, p.Need)), need = parts.Sum(p => p.Need), unit = "parts" })); }
            else if (Catalog.Parts.TryGetValue(key, out var p)) result.Add(J.Node(new { key, kind = "part", name = p.Name, open = true, image = ImageFor(key), have = Count(key), need = RewardSetTarget(p), unit = "held" }));
            else if (Catalog.Relics.TryGetValue(key, out var relic)) result.Add(J.Node(new { key, kind = "relic", name = key + " Relic", open = true, image = Services.Catalog.ImageUrl(relic.Image), have = relic.Uids.Values.Sum(Count), need = 0, unit = "held" }));
            else if (Catalog.Crafts.FirstOrDefault(c => c.Uid == key) is { } craft) result.Add(J.Node(new { key, kind = "build", name = craft.Name, open = false, image = Services.Catalog.ImageUrl(craft.Image), have = craft.Needs.Count(n => Count(n.Uid) >= n.Count), need = craft.Needs.Count, unit = "needs met" }));
        }
        return result;
    }
    public static int? MatchRank(string name, string query)
    {
        var lower = name.ToLowerInvariant(); var q = query.Trim().ToLowerInvariant();
        if (lower == q) return 0; if (lower.StartsWith(q, StringComparison.Ordinal)) return 1;
        var words = Regex.Split(lower, @"[^\p{L}\p{N}]+");
        if (q.Split(' ', StringSplitOptions.RemoveEmptyEntries).All(t => words.Any(w => w.StartsWith(t, StringComparison.Ordinal)))) return 2;
        return lower.Contains(q, StringComparison.Ordinal) ? 3 : null;
    }
    public JsonArray Find(string query, string kind = "")
    {
        if (query.Trim().Length < 2) return [];
        var hits = new List<JsonNode>();
        if (kind is "" or "item")
        {
            foreach (var item in Catalog.Items.Values.Where(i => MatchRank(i.Name, query) != null))
                hits.Add(J.Node(new { kind = "item", key = item.Uid, name = item.Name, sub = item.Category,
                    image = Services.Catalog.ImageUrl(item.Image), status = Status(item).Status }));
        }
        if (kind is "" or "part")
        {
            foreach (var part in Catalog.Parts.Values.Where(p => p.Relics.Count > 0 && MatchRank(p.Name, query) != null))
            {
                var slug = Market.Slug(part.Uid, part.Slug, part.Name);
                hits.Add(J.Node(new { kind = "part", key = part.Uid, name = part.Name, sub = part.Vaulted ? "Prime part - vaulted" : "Prime part",
                    image = Market.Item(slug)?.Image, price = Market.Price(slug, false)?.Sell, have = Count(part.Uid) }));
            }
        }
        if (kind is "" or "relic")
        {
            foreach (var relic in Catalog.Relics.Values.Where(r => MatchRank(r.Name + " Relic", query) != null))
                hits.Add(J.Node(new { kind = "relic", key = relic.Name, name = relic.Name + " Relic", sub = relic.Vaulted ? "Relic - vaulted" : "Relic",
                    image = Services.Catalog.ImageUrl(relic.Image), have = relic.Uids.Values.Sum(Count) }));
        }
        if (kind == "")
        {
            foreach (var syndicate in J.A(new StandingService(this).Summary(null, null), "syndicates"))
                if (J.S(syndicate, "name") is { } name && MatchRank(name, query) != null)
                    hits.Add(J.Node(new { kind = "syndicate", key = "syndicate:" + J.S(syndicate, "tag"), name, sub = "Syndicate - standing and offerings", image = J.S(syndicate, "icon") }));
            var represented = hits.Select(h => J.S(h, "name")!).ToHashSet(StringComparer.OrdinalIgnoreCase);
            foreach (var it in Catalog.Lookup.Values)
                if (!Catalog.Items.ContainsKey(it.Uid) && MatchRank(it.Name, query) != null && represented.Add(it.Name))
                    hits.Add(J.Node(new { kind = "lookup", key = "lookup:" + it.Uid, name = it.Name, sub = it.Category, image = Services.Catalog.ImageUrl(it.Image) }));
            foreach (var name in Catalog.Drops.Names)
                if (MatchRank(name, query) != null && represented.Add(name))
                    hits.Add(J.Node(new { kind = "drop", key = "drop:" + name, name, sub = "Drop sources", image = Catalog.ArtByName(name) }));
        }
        return J.Array(hits.OrderBy(h => MatchRank(J.S(h, "name")!, query)).ThenBy(h => J.S(h, "name")!.Length).ThenBy(h => J.S(h, "name"), StringComparer.Ordinal).Take(24));
    }
}
