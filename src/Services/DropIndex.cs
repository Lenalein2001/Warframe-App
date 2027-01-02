using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed record Drop(string Item, string Location, string? Mode, string? Rotation, string? Stage, double Chance, string? Rarity, double? EnemyDropChance, string? EnemyDropKind);
public sealed class DropIndex
{
    private readonly Dictionary<string, List<Drop>> byName = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, List<Drop>> byRelic = new(StringComparer.OrdinalIgnoreCase);
    internal HashSet<string> CurrentRelics { get; } = new(StringComparer.OrdinalIgnoreCase);
    internal HashSet<string> MissionRelics { get; } = new(StringComparer.OrdinalIgnoreCase);
    public int Available { get; private set; }
    public int Total { get; private set; } = 11;
    public IEnumerable<string> Names => byName.Values.Select(d => d[0].Item);
    public IEnumerable<Drop> ForName(string name, bool blueprint = false) => (byName.GetValueOrDefault(name) ?? [])
        .Concat(blueprint && !name.EndsWith(" Blueprint", StringComparison.OrdinalIgnoreCase) ? byName.GetValueOrDefault(name + " Blueprint") ?? [] : []);
    private void Add(Drop drop, string? currentTable = null)
    {
        if (!byName.TryGetValue(drop.Item, out var list)) byName[drop.Item] = list = [];
        var added = !list.Contains(drop);
        if (added) list.Add(drop);
        if (drop.Chance is <= 0 or > 100 || RelicName(drop.Item) is not { } relic) return;
        if (added)
        {
            if (!byRelic.TryGetValue(relic, out var sources)) byRelic[relic] = sources = [];
            sources.Add(drop);
        }
        // A duplicate from a fresh table can confirm a cached source.
        if (currentTable != null) CurrentRelics.Add(relic);
        if (currentTable == "missionRewards") MissionRelics.Add(relic);
    }
    public IEnumerable<Drop> RelicSources(string relic) => (byRelic.GetValueOrDefault(relic) ?? []).OrderBy(d => d.EnemyDropChance.HasValue)
        .ThenByDescending(d => d.Chance).ThenBy(d => d.Location, StringComparer.Ordinal);
    // Drop tables can award a specific refinement, e.g. "Axi K14 Relic (Radiant)".
    internal static string? RelicName(string? item)
    {
        if (item == null) return null;
        if (item.EndsWith(')'))
        {
            var split = item.LastIndexOf(" (", StringComparison.Ordinal);
            if (split > 0 && Catalog.Refinements.Contains(item[(split + 2)..^1], StringComparer.OrdinalIgnoreCase)) item = item[..split];
        }
        return item.EndsWith(" Relic", StringComparison.OrdinalIgnoreCase) ? item[..^6] : null;
    }
    public static DropIndex Build(IReadOnlyDictionary<string, JsonNode> tables, int total, IReadOnlySet<string>? stale = null)
    {
        var result = new DropIndex { Total = total };
        foreach (var (name, table) in tables)
        {
            if (J.Get(table, name) is not { } data) continue;
            result.Available++;
            if (name is "blueprintLocations" or "modLocations")
            {
                var mods = name == "modLocations";
                foreach (var entry in J.A(data))
                    foreach (var enemy in J.A(entry, "enemies"))
                        if (J.S(entry, mods ? "modName" : "itemName") is { } item && J.S(enemy, "enemyName") is { } location && J.D(J.Get(enemy, "chance")) is { } chance && J.D(J.Get(enemy, mods ? "enemyModDropChance" : "enemyBlueprintDropChance")) is { } drop)
                            result.Add(new(item, location, "Enemy", null, null, chance, J.S(enemy, "rarity"), drop, mods ? "mod" : "blueprint"));
            }
            else result.Walk(data, name == "sortieRewards" ? ["Sortie"] : [], null, null, stale?.Contains(name) == true ? null : name);
        }
        return result;
    }
    private void Walk(JsonNode? value, string[] path, string? mode, string? rotation, string? currentTable)
    {
        if (value is JsonArray array) { foreach (var entry in array) Walk(entry, path, mode, rotation, currentTable); return; }
        if (value is not JsonObject obj) return;
        if (J.S(obj, "itemName") is { } item && J.D(obj["chance"]) is { } chance)
        {
            if (path.Length == 0) return;
            Add(new(item, string.Join(" · ", path), mode, J.S(obj, "rotation") ?? rotation, J.S(obj, "stage"), chance, J.S(obj, "rarity"), null, null), currentTable);
            return;
        }
        var label = J.S(obj, "objectiveName") ?? J.S(obj, "bountyLevel"); var next = label == null ? path : [.. path, label]; mode = J.S(obj, "gameMode") ?? mode;
        foreach (var (key, child) in obj) if (child is JsonArray or JsonObject)
        {
            var isRotation = key is "A" or "B" or "C";
            Walk(child, isRotation || key == "rewards" ? next : [.. next, key], mode, isRotation ? key : rotation, currentTable);
        }
    }
}
