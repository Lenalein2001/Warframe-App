using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed partial class GameView
{
    public JsonNode Coverage => J.Node(new { available = Catalog.Drops.Available, total = Catalog.Drops.Total });
    internal long? RecordedStack(string uid) => HandCount(uid) ??
        (Inventory?.Counts.TryGetValue(uid, out var count) == true ? count : Inventory?.Complete == true ? 0L : null);
    private long? IngredientCount(string uid)
    {
        var alternate = Catalog.Parts.GetValueOrDefault(uid)?.Alt;
        return checked(RecordedStack(uid) + (alternate == null ? 0L : RecordedStack(alternate)));
    }
    private bool PartOwnershipKnown(GamePart part) => part.Items.All(id =>
        Catalog.Items.TryGetValue(id, out var item) && (!item.IsPrime || OwnershipKnown(item)));

    // The target shared by all eligible Prime sets excludes queued components.
    // Held copies remain separate because the relic table subtracts them itself.
    private long? RewardSetTarget(GamePart? part, long? demand = null)
    {
        if (Inventory?.Complete != true || Pending.Count > 0) return null;
        if (part == null || part.Items.Count == 0) return 0;
        if (!Inventory.FoundryCaptured || !PartOwnershipKnown(part)) return null;
        // The relic table supplies a precomputed total; an individual reward
        // needs to visit only the recipes that actually use its part.
        var total = demand ?? part.Items.Select(id => Catalog.Items.GetValueOrDefault(id)).OfType<GameItem>()
            .Where(HasPrimeDemand).Sum(item => RecipeQuantity(item, part.Uid) ?? 0);
        return (long)Math.Max(0m, total - FoundryOutput(part.Uid));
    }

    private long? RecipeShortage(GameItem item, string partUid)
    {
        if (Pending.Count > 0 || Inventory is not { Complete: true, FoundryCaptured: true } || !OwnershipKnown(item))
            return null;
        var held = IngredientCount(partUid);
        var quantity = RecipeQuantity(item, partUid);
        if (!held.HasValue || !quantity.HasValue) return null;
        return HasPrimeDemand(item) ? (long)Math.Max(0m, quantity.Value - (decimal)held.Value - FoundryOutput(partUid)) : 0;
    }

    internal (long? Have, long? Needed) RewardBalance(string uid, GamePart? part)
    {
        if (Pending.Count > 0) return (null, null);
        var have = IngredientCount(uid);
        var target = RewardSetTarget(part);
        return (have, target.HasValue && have.HasValue ? Math.Max(0, target.Value - have.Value) : null);
    }
    internal (long? Have, long? Needed) RewardCardBalance(string rewardUid, string componentUid, GamePart? part)
    {
        if (Pending.Count > 0 || Inventory?.Complete != true) return (null, null);
        return (HeldStack(rewardUid), RewardBalance(componentUid, part).Needed);
    }

    // A recipe stays the same when a set is owned, queued or mastered.
    // Shared parts can have different quantities. Only show a common value
    // on a reward card, and keep each recipe's own value in the part drawer.
    private long? RecipeQuantity(GameItem item, string partUid)
    {
        if (!item.IsPrime) return null;
        long count = 0;
        foreach (var c in item.Components)
        {
            if (c.Kind != "part" || (Catalog.Aliases.GetValueOrDefault(c.Uid) ?? c.Uid) != partUid) continue;
            if (c.Count <= 0 || count > long.MaxValue - c.Count) return null;
            count += c.Count;
        }
        return count > 0 ? count : null;
    }

    internal long? PerSet(GamePart? part)
    {
        if (part == null) return null;
        long? amount = null;
        foreach (var id in part.Items)
        {
            if (!Catalog.Items.TryGetValue(id, out var item)) return null;
            if (!item.IsPrime) continue;
            var count = RecipeQuantity(item, part.Uid);
            if (count == null || amount != null && amount != count) return null;
            amount = count;
        }
        return amount;
    }

    // A zero shortage can also mean mastered, queued, or enough loose parts.
    // Only the finished suit in the playing account confirms frame ownership.
    internal bool RewardFrameOwned(GamePart? part, string? playingKey) =>
        playingKey != null && playingKey == Owner && Pending.Count == 0 &&
        Inventory is { Complete: true, IdentityVerified: true } &&
        part?.Items is [var frameUid] &&
        Catalog.Items.GetValueOrDefault(frameUid) is { IsPrime: true, Category: "Warframes" } &&
        Owned(frameUid) > 0;

    // "Last part" means the reward itself finishes the component list.
    // Queued output, a shared part or incomplete ownership cannot prove that.
    internal bool RewardCompletesSet(GamePart? part, string? playingKey)
    {
        if (playingKey == null || playingKey != Owner || Pending.Count != 0 ||
            Inventory is not { Complete: true, IdentityVerified: true, FoundryCaptured: true } ||
            part?.Items is not [var id] || Catalog.Items.GetValueOrDefault(id) is not { IsPrime: true } item ||
            !OwnershipKnown(item) || Status(item) is not { Owned: 0, Building: false, Status: not "mastered" }) return false;
        bool last = false;
        foreach (var component in item.Components.Where(c => c.Kind == "part"))
        {
            var uid = component.Uid;
            var held = (decimal)HeldStack(uid);
            if (Catalog.Parts.GetValueOrDefault(uid)?.Alt is { } alt && alt != uid) held += HeldStack(alt);
            if (held >= component.Count) continue;
            if (last || uid != part.Uid || component.Count - held != 1 || FoundryOutput(uid) > 0) return false;
            last = true;
        }
        return last;
    }

    public JsonNode? PartRecipe(string uid)
    {
        var recipe = RecipeForPart(uid); if (recipe == null) return null;
        var (built, blueprints, queued) = ComponentStock(uid, recipe);
        var known = Inventory is { Complete: true, FoundryCaptured: true } &&
            !Pending.Any(a => a.Effects.Any(e => e.Change != 0 &&
                (e.Uid == uid || e.Uid == Catalog.Parts[uid].Alt || recipe.Ingredients.Any(n => n.Uid == e.Uid))));
        return J.Node(new { result = recipe.Result, quantity = recipe.Quantity, credits = recipe.Credits, seconds = recipe.Seconds,
            stock = known ? new { built, blueprints, queued } : null,
            ingredients = recipe.Ingredients.Select(n => IngredientRow(n, known)) });
    }
    internal JsonObject IngredientRow(CraftNeed ingredient, bool known)
    {
        var (component, queued) = IngredientStage(ingredient.Uid);
        return (JsonObject)J.Node(new {
            uid = ingredient.Uid, name = ingredient.Name, count = ingredient.Count, component,
            have = known ? HeldStack(ingredient.Uid) : (long?)null, queued = known ? queued : (long?)null,
            image = IconOf(ingredient.Uid, ingredient.Name), drops = Catalog.Drops.ForName(ingredient.Name)
        });
    }
    public JsonObject? Detail(string key, HashSet<string>? openEras = null, bool includeBuildOffers = true)
    {
        openEras ??= [];
        bool Open(string era) => openEras.Contains(era);
        JsonArray References(IEnumerable<PartRelic> relics) => J.Array(relics.Select(r => {
            var rel = Catalog.Relics.GetValueOrDefault(r.Relic); var owned = rel?.Uids.Values.Sum(Count) ?? 0;
            return new { relic = r.Relic, rarity = r.Rarity, chance = r.Chance, vaulted = r.Vaulted, owned, open = Open(rel?.Era ?? "") };
        }).OrderBy(r => !r.open).ThenBy(r => r.vaulted).ThenByDescending(r => r.owned).ThenByDescending(r => r.chance ?? 0));
        JsonObject WithCommon(JsonObject row)
        {
            row["accountKey"] = Owner;
            row["pinned"] = Manual.Pinned.Contains(J.S(row, "key") ?? key);
            var uid = J.S(row, "uid") ?? (key.StartsWith("lookup:", StringComparison.Ordinal) ? key[7..] : null);
            if (uid != null)
            {
                if (Pending.Any(a => a.Uid == uid && !a.Token.StartsWith("pick:", StringComparison.Ordinal)))
                    row["pendingBuild"] = true;
                if (includeBuildOffers && J.S(row, "kind") == "item" && BuildOffer(uid) is { } build)
                {
                    row["build"] = J.Node(build);
                    if (build.Pending && BuildOffer(uid, another: true) is { } another) row["anotherBuild"] = J.Node(another);
                }
                row["craftingKnown"] = Catalog.RecipesAvailable;
                row["craftingUses"] = J.Array((Catalog.CraftingUses.GetValueOrDefault(uid) ?? []).Select(use => new {
                    uid = use.Uid, name = use.Name, count = use.Count, image = Catalog.ImageFor(use.Uid),
                    detailKey = Catalog.Items.ContainsKey(use.Uid) || Catalog.Aliases.ContainsKey(use.Uid) || Catalog.Inventory.ContainsKey(use.Uid) ? use.Uid : Catalog.Lookup.ContainsKey(use.Uid) ? "lookup:" + use.Uid : null,
                    status = Catalog.Items.TryGetValue(use.Uid, out var target) ? Status(target).Status : null, owned = Owned(use.Uid) }));
            }
            if (uid != null && new FarmingPlanner(this).Thing(uid) is { }) row["task"] = J.Node(new { uid, onBoard = Manual.Tasks.Any(t => t.Uid == uid) });
            return row;
        }
        if (key.StartsWith("lookup:", StringComparison.Ordinal) && Catalog.Lookup.GetValueOrDefault(key[7..]) is { } lookup)
            return WithCommon((JsonObject)J.Node(new { kind = "drop", key, name = lookup.Name, image = Services.Catalog.ImageUrl(lookup.Image), drops = Catalog.Drops.ForName(lookup.Name), dropCoverage = Coverage }));
        if (key.StartsWith("drop:", StringComparison.Ordinal))
        {
            var drops = Catalog.Drops.ForName(key[5..]).ToArray(); if (drops.Length == 0) return null;
            return WithCommon((JsonObject)J.Node(new { kind = "drop", key, name = drops[0].Item, image = Catalog.ArtByName(drops[0].Item), drops, dropCoverage = Coverage }));
        }
        if (Catalog.Items.TryGetValue(key, out var it))
        {
            var st = Status(it); var parts = Parts(it, true).Select(p => {
                var node = (JsonObject)J.Node(p); node["exactHeld"] = RecordedStack(p.Uid); node["craftingCountKnown"] = IngredientCount(p.Uid).HasValue;
                node["relics"] = References(Catalog.Parts.GetValueOrDefault(p.Uid)?.Relics ?? []);
                node["drops"] = J.Array(Catalog.Drops.ForName(p.Name, true)); node["recipe"] = PartRecipe(p.Uid); return node;
            }).ToArray();
            var setSlug = it.SetSlug == null ? null : Market.Slug(null, it.SetSlug, it.Name + " Set");
            var row = (JsonObject)J.Node(new { kind = "item", key = it.Uid, uid = it.Uid, name = it.Name, category = it.Category, type = it.Kind, image = Services.Catalog.ImageUrl(it.Image), isPrime = it.IsPrime, vaulted = it.Vaulted,
                masteryReq = it.MasteryReq, maxRank = it.MaxRank, points = st.Rank * (long)(it.XpFactor / 5), maxPoints = it.MaxRank * (long)(it.XpFactor / 5), setSlug, setPrice = Market.Price(setSlug)?.Sell,
                parts, buildable = Inventory is { Complete: true, FoundryCaptured: true } && Pending.Count == 0 &&
                    parts.Length > 0 && parts.All(p => (p["recipe"] == null ? J.N(p, "have") : J.N(p["recipe"]?["stock"], "built")) >= J.N(p, "need")), recipesAvailable = Catalog.RecipesAvailable, drops = Catalog.Drops.ForName(it.Name), dropCoverage = Coverage,
                requires = it.Components.Where(c => c.Kind == "item").Select(c => new { uid = c.Uid, name = c.Name, count = c.Count, status = Catalog.Items.TryGetValue(c.Uid, out var req) ? Status(req).Status : null, have = RecordedOwnership(c.Uid) }),
                resources = it.Components.Where(c => c.Kind == "resource").Select(c => new { uid = c.Uid, name = c.Name, count = c.Count, have = IngredientCount(c.Uid), image = IconOf(c.Uid, c.Name), drops = Catalog.Drops.ForName(c.Name) }),
                disposition = it.Disposition == null ? null : (double?)Math.Round(it.Disposition.Value, 3), dots = it.DispoDots });
            MergeStatus(row, st); return WithCommon(row);
        }
        var canon = Catalog.Aliases.GetValueOrDefault(key) ?? key;
        if (Catalog.Parts.TryGetValue(canon, out var part))
        {
            var slug = Market.Slug(canon, part.Slug, part.Name);
            return WithCommon((JsonObject)J.Node(new { kind = "part", key = canon, uid = canon, name = part.Name, image = ImageFor(canon), slug, price = Market.Price(slug)?.Sell, ducats = Market.Item(slug)?.Ducats,
                vaulted = part.Vaulted, have = Count(canon), craftingCountKnown = IngredientCount(canon).HasValue, exactHeld = RecordedStack(canon), savedCount = HandCount(canon).HasValue, alternateHeld = part.Alt is { } alternate ? RecordedStack(alternate) : 0, needed = RewardSetTarget(part), relics = References(part.Relics), drops = Catalog.Drops.ForName(part.Name, true), recipe = PartRecipe(canon), recipesAvailable = Catalog.RecipesAvailable,
                dropCoverage = Coverage, usedIn = part.Items.Where(Catalog.Items.ContainsKey).Select(uid => Catalog.Items[uid]).Select(i => new { uid = i.Uid, name = i.Name, perSet = RecipeQuantity(i, canon), image = Services.Catalog.ImageUrl(i.Image), status = Status(i).Status }) }));
        }
        var relic = Catalog.FindRelic(key);
        if (relic == null)
        {
            if (!Catalog.Inventory.ContainsKey(key)) return null;
            var entry = InventoryEntry(key);
            return WithCommon((JsonObject)J.Node(new { kind = "drop", key, uid = key, name = entry.Name, image = entry.Image, drops = Catalog.Drops.ForName(entry.Name), dropCoverage = Coverage }));
        }
        var name = relic.Name;
        var result = RelicRow(relic); result["kind"] = "relic"; result["key"] = name; result["open"] = Open(relic.Era);
        var refinements = relic.Uids.ToDictionary(entry => entry.Key, entry => RecordedStack(entry.Value));
        result["counts"] = J.Node(refinements);
        if (refinements.Count == 0 || refinements.Values.Any(count => !count.HasValue)) result["total"] = null;
        result["drops"] = J.Array(Catalog.Drops.RelicSources(name)); result["dropCoverage"] = Coverage;
        return WithCommon(result);
    }
}
