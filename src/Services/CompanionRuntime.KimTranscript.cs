using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed partial class CompanionRuntime
{
    private const string KimRevision = "fc6affb35380324297b29eb75e06619f767078da";

    private async Task<JsonNode> KimTranscript(JsonNode request, CancellationToken cancellation)
    {
        var contact = J.S(request, "contact");
        if (J.S(request, "revision") != KimRevision ||
            contact is not ("Aoi" or "Arthur" or "Eleanor" or "Flare" or "Hex" or "Jabir" or
                "Kaya" or "Lettie" or "Loid" or "Lyon" or "Marie" or "MinervaVelemir" or "Quincy" or "Roathe"))
            throw new InventoryException("Unknown KIM contact or dialogue version.");

        const string root = "https://raw.githubusercontent.com/Sainan/warframe-kim-dialogues/" + KimRevision;
        var age = TimeSpan.FromDays(3650);
        var words = cache.Get(root + "/dicts/en.json", age, cancellation: cancellation, validate: doc => doc is JsonObject { Count: > 0 });
        var nodes = cache.Get($"{root}/data/{contact}Dialogue_rom.dialogue.json", age, cancellation: cancellation, validate: doc => doc is JsonArray { Count: > 0 });
        await Task.WhenAll(words, nodes);
        var dictionary = (await words).Data;
        var lines = new JsonObject();
        foreach (var node in ((JsonArray)(await nodes).Data).OfType<JsonObject>())
        {
            if (node["LocTag"] is not JsonValue tag || dictionary[tag.ToString()] is not JsonValue line) continue;
            var speaker = J.S(node, "Speaker");
            lines[node["Id"]!.ToString()] = new JsonArray(line.ToString(), speaker == null ? null : J.S(dictionary, speaker));
        }
        return lines.Count > 0 ? lines : throw new IOException("Dialogue wording is unavailable.");
    }
}
