using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

// Update 45. The world-state tags are live before ExportSyndicates includes them.
// Keep the fallback in the export schema so ranks, search and daily resets use the same code.
internal static class TauStanding
{
    internal const string Fornax = "TauFornaxSyndicate";
    internal const string Glaive = "HighMoonSyndicate";
    private const string Resource = "/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResource";
    private const string Card = "/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxDogTag";
    private const string Specimen = "/Lotus/Types/Gameplay/TauHighMoon/Pickups/HMSyndicateMedallion";
    private const string Lashali = "/Lotus/Types/Gameplay/TauPerita/Resources/TauPeritaResourceUncommon";

    internal static string? Name(string tag) => tag switch
    {
        Fornax => "Fornax Alliance",
        Glaive => "Cleaving Glaive",
        _ => null
    };

    internal static string? Guide(string tag) => tag switch
    {
        Fornax => "Run Fornax bounties or trade cards with Garvon at Lastbloom Lounge. Rank up with the Fonties.",
        Glaive => "Collect Rare Specimens on Perita. Trade them with Catulast at World-Seeder Oasis and rank up with Chief Neressh.",
        _ => null
    };

    // The export uses cumulative standings. An account at 27,000 has just reached rank 2.
    private static readonly int[] Thresholds = [0, 5000, 27000, 71000, 141000, 240000, 372000];
    private static object Rank(int level, string label, int bits, params (string Uid, int Count)[] costs) => new
    {
        level, label, minStanding = Thresholds[level], maxStanding = Thresholds[level + 1],
        sacrifice = new { credits = bits, items = costs.Select(c => new { ItemType = c.Uid, ItemCount = c.Count }) }
    };

    internal static void AddMissing(Catalog catalog)
    {
        var export = catalog.SyndicateExport as JsonObject ?? new JsonObject();
        catalog.SyndicateExport = export;
        void Item(string uid, string name)
        {
            catalog.Names.TryAdd(uid, name);
            catalog.Inventory.TryAdd(uid, new(catalog.Names[uid], "Resources", null, null, null, null, false));
        }
        object Medal(string uid, string name, int standing)
        {
            Item(uid, name);
            return new { itemType = uid, standing };
        }
        object Portau(string face, int standing) => Medal(Card + face, $"Fornax Alliance {face} Card", standing);

        Item(Resource + "Chips", "Chips");
        Item(Resource + "SentientVitalizer", "Sentient Vitalizer");
        Item(Resource + "LastbloomSignet", "Lastbloom Signet");
        Item(Resource + "HydraulysticFluid", "Hydraulystic Fluid");
        Item(Resource + "UniversalAmniotika", "Universal Amniotika");
        Item(Resource + "ChimericDistillate", "Chimeric Distillate");
        Item(Resource + "HiveDrownedCore", "Hive-Drowned Core");
        Item(Lashali, "Distilled Lashali");
        // Values from warframe.com/en/patch-notes/pc/45-0-0. Rank costs cross-checked
        // against warframe-tracker.com/syndicates/fornax-alliance/ and the Perita rank guides.
        var cards = new[] { Portau("Joker", 500), Portau("Jack", 1000), Portau("Queen", 1500),
            Portau("King", 2000), Portau("Ace", 3000) };
        var specimens = new[] {
            Medal(Specimen + "A", "Coleoptera Lashalus", 500), Medal(Specimen + "B", "Coprophage Feaster", 1000),
            Medal(Specimen + "C", "Blattodea Skitter", 2000), Medal(Specimen + "D", "Mantodea Imperatrix", 2500),
            Medal(Specimen + "E", "Apexis Gouger", 2500), Medal(Specimen + "F", "Vespidae Lashalus", 5000)
        };
        // Serialize with the export's exact ItemType / ItemCount casing.
        export[Fornax] ??= System.Text.Json.JsonSerializer.SerializeToNode(new
        {
            dailyLimitBin = "STANDING_LIMIT_BIN_TAU_FORNAX", medallionsCappedByDailyLimit = true, medallions = cards,
            titles = new[] {
                Rank(1, "Curiosity", 10000, (Card + "Joker", 1), (Resource + "SentientVitalizer", 300), (Resource + "Chips", 10000)),
                Rank(2, "Feature", 25000, (Card + "Jack", 2), (Resource + "LastbloomSignet", 40), (Resource + "Chips", 20000)),
                Rank(3, "Headliner", 50000, (Card + "Queen", 3), (Resource + "HydraulysticFluid", 60), (Resource + "Chips", 30000)),
                Rank(4, "Celebrity", 100000, (Card + "King", 4), (Resource + "UniversalAmniotika", 80), (Resource + "Chips", 40000)),
                Rank(5, "Blockbuster", 200000, (Card + "Ace", 5), (Resource + "ChimericDistillate", 100),
                    (Resource + "HiveDrownedCore", 1000), (Resource + "Chips", 50000))
            }
        });
        export[Glaive] ??= System.Text.Json.JsonSerializer.SerializeToNode(new
        {
            dailyLimitBin = "STANDING_LIMIT_BIN_HIGH_MOON", medallionsCappedByDailyLimit = true, medallions = specimens,
            titles = new[] {
                Rank(1, "Ancient Foe", 10000, (Specimen + "A", 1), (Specimen + "B", 1)),
                Rank(2, "Distrusted", 25000, (Specimen + "C", 1), (Lashali, 20)),
                Rank(3, "Tolerated", 50000, (Specimen + "B", 2), (Specimen + "C", 1), (Specimen + "D", 1)),
                Rank(4, "Sump-Killer", 100000, (Specimen + "D", 2), (Specimen + "E", 2), (Specimen + "F", 1), (Lashali, 50)),
                Rank(5, "Glaive-Friend", 200000, (Specimen + "A", 1), (Specimen + "B", 1), (Specimen + "C", 1),
                    (Specimen + "D", 1), (Specimen + "E", 1), (Specimen + "F", 1), (Lashali, 75))
            }
        });
    }
}
