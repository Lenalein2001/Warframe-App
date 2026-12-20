using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

internal sealed record FissureFilter(string[] Missions, int Below, string Mode, string Tier)
{
    internal static readonly FissureFilter Empty = new([], 0, "", "");
    internal bool Enabled => Missions.Length != 0 || Below != 0 || Mode != "" || Tier != "";
    private static readonly string[] Types = ["Capture", "Exterminate", "Assault", "Convoy defense", "Defense", "Disruption",
        "Excavation", "Hive", "Interception", "Mobile Defense", "Rescue", "Sabotage", "Skirmish",
        "Spy", "Survival", "Void Armageddon", "Void Cascade", "Void Flood", "Volatile", "Alchemy"];

    internal static string Normalize(string mission) => mission.Trim().Replace('_', ' ') switch
    {
        var m when m.Equals("Extermination", StringComparison.OrdinalIgnoreCase) => "Exterminate",
        var m => m
    };

    internal static string[] Options(IEnumerable<FissureMission> missions, FissureFilter filter) =>
        Types.Concat(missions.Select(m => m.Mission).OfType<string>()).Concat(filter.Missions)
            .Where(s => s.Length is > 0 and <= 64 && !s.Any(char.IsControl))
            .Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.OrdinalIgnoreCase).ToArray();

    internal static FissureFilter Read(JsonNode? value)
    {
        if (value is not JsonObject obj || obj.Count != 4 || obj["missions"] is not JsonArray list || list.Count > 64 ||
            obj["mode"] is not JsonValue mode || !mode.TryGetValue<string>(out var m) || m is not ("" or "normal" or "steel" or "storm") ||
            obj["tier"] is not JsonValue tier || !tier.TryGetValue<string>(out var t) || t is not ("" or "Lith" or "Meso" or "Neo" or "Axi" or "Requiem" or "Omnia") ||
            obj["below"]?.GetValueKind() != System.Text.Json.JsonValueKind.Number || J.N(obj, "below", -1) is < 0 or > 9999)
            throw new InventoryException("Choose valid fissure filters and a level below 10000.");
        var missions = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in list)
        {
            if (J.S(name) is not { Length: <= 64 } text || text.Any(char.IsControl) || string.IsNullOrWhiteSpace(Normalize(text)))
                throw new InventoryException("Choose a valid fissure mission type.");
            missions.Add(Normalize(text));
        }
        return new(missions.ToArray(), (int)J.N(obj, "below"), m, t);
    }

    internal bool Matches(FissureMission f) =>
        (Tier == "" || f.Tier == Tier) &&
        (Missions.Length == 0 || Missions.Contains(f.Mission, StringComparer.OrdinalIgnoreCase)) &&
        (Below == 0 || f.MaxLevel is > 0 && f.MaxLevel < Below) &&
        Mode switch { "normal" => !f.Hard && !f.Storm, "steel" => f.Hard, "storm" => f.Storm, _ => true };
}

internal sealed record FissureRange(int Min, int Max, string Source);

// The world feed often uses a translated "Node (Planet)" as its nodeKey.
// Build the lookup once per catalog, never by fuzzy matching a node name.
internal sealed class FissureLevels
{
    private readonly Dictionary<string, FissureRange?> nodes = new(StringComparer.OrdinalIgnoreCase);

    private static FissureRange? Range(JsonNode node, string source)
    {
        var min = J.N(node, "minEnemyLevel");
        var max = J.N(node, "maxEnemyLevel");
        return min is >= 1 and <= 9999 && max >= min && max <= 9999 ? new((int)min, (int)max, source) : null;
    }

    internal FissureLevels(Catalog catalog)
    {
        void Register(string key, FissureRange range)
        {
            if (!nodes.TryAdd(key, range) && nodes[key] != range) nodes[key] = null;
        }
        string? Local(string? key) => key == null ? null : J.S(catalog.Dictionary, key) ?? (!key.StartsWith('/') ? key : null);
        foreach (var (tag, node) in J.O(catalog.Regions))
        {
            if (node == null || Range(node, "node") is not { } range) continue;
            Register(tag, range);
            if (Local(J.S(node, "name")) is not { } name || Local(J.S(node, "systemName")) is not { } system) continue;
            Register($"{name} ({system})", range);
            if (system.EndsWith(" Proxima", StringComparison.OrdinalIgnoreCase))
                Register($"{name} ({system[..^8]})", range);
        }
    }

    internal static FissureRange? Resolve(JsonObject fissure, FissureLevels? levels)
    {
        // A mission-specific range already includes the difficulty modifier.
        if (fissure.ContainsKey("minEnemyLevel") || fissure.ContainsKey("maxEnemyLevel")) return Range(fissure, "mission");
        if (levels == null) return null;
        var node = J.S(fissure, "node")!;
        if (!levels.nodes.TryGetValue(J.S(fissure, "nodeKey") ?? node, out var range))
            range = levels.nodes.GetValueOrDefault(node);
        if (range == null || !J.B(fissure["isHard"])) return range;
        if (J.B(fissure["isStorm"]) || range.Max > 9899) return null;
        return range with { Min = range.Min + 100, Max = range.Max + 100 };
    }
}
