using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using WarframeCompanion.Core;
using WarframeCompanion.Services;

internal static class FissureTests
{
    private static readonly FissureFilter Quick = new(["Capture", "Exterminate"], 40, "", "");
    private static void Check(bool ok, string detail)
    {
        if (!ok) throw new InvalidOperationException(detail);
    }

    public static void Register(Action<string, Action> test)
    {
        test("Fissure settings canonicalize aliases and reject malformed or ambiguous limits", () =>
        {
            var defaults = Settings.Defaults();
            var patch = J.Node(new { fissure_filter = Quick with { Missions = ["Capture", "Extermination", "Exterminate"] } });
            var updated = Settings.Patch(defaults, patch);
            Check(JsonNode.DeepEquals(updated["fissure_filter"], J.Node(Quick)), "Alias was not deduplicated.");
            Check(!FissureFilter.Read(defaults["fissure_filter"]).Enabled, "Default filters changed.");
            foreach (var (key, value) in new (string, object?)[]
                { ("below", -1), ("below", 1.5), ("below", "40"), ("below", 10000), ("mode", "any"), ("tier", "Other"),
                  ("missions", new string?[] { null }), ("missions", new[] { "Capture\n" }), ("extra", true) })
            {
                var invalid = J.Node(Quick);
                invalid[key] = J.Node(value!);
                var malformed = J.Node(new { fissure_filter = invalid, notify_fissures = true });
                try { Settings.Patch(updated, malformed); throw new Exception($"Accepted invalid {key}"); }
                catch (InventoryException) { }
                Check(!J.B(Settings.WithDefaults(malformed.AsObject())["notify_fissures"]), "Malformed settings enabled alerts.");
            }
        });

        test("Fissures resolve exact node levels and reject ambiguous, unknown and out-of-range estimates", () =>
        {
            var catalog = new Catalog {
                Dictionary = JsonNode.Parse("""{"/name":"E Prime","/planet":"Earth"}"""),
                Regions = JsonNode.Parse("""
                    {"SolNode1":{"name":"/name","systemName":"/planet","minEnemyLevel":1,"maxEnemyLevel":3},
                     "A":{"name":"Same","systemName":"Earth","minEnemyLevel":2,"maxEnemyLevel":4},
                     "B":{"name":"Same","systemName":"Earth","minEnemyLevel":35,"maxEnemyLevel":45},
                     "C":{"name":"Echo","systemName":"Venus Proxima","minEnemyLevel":20,"maxEnemyLevel":25}}
                    """)
            };
            CatalogLoader.CompactMetadata(catalog);
            var feed = JsonNode.Parse("""
                {"fissures":[
                {"node":"E Prime (Earth)","missionType":"Extermination"},
                {"node":"Unknown","nodeKey":"SolNode1","missionTypeKey":"Capture","isHard":true},
                {"node":"Same (Earth)","missionType":"Capture"},
                {"node":"Echo (Venus)","missionType":"Capture","isStorm":true},
                {"node":"Unknown","missionType":"Capture"},
                {"node":"Border","missionType":"Capture","minEnemyLevel":30,"maxEnemyLevel":40},
                {"node":"E Prime (Earth)","missionType":"Capture","minEnemyLevel":20},
                {"node":"Future","activation":"1970-01-01T00:02:00Z"},
                {"node":"Expired","expired":true}]}
                """)!;
            foreach (var f in J.A(feed, "fissures")) { f["tier"] = "Lith"; f["expiry"] = "1970-01-01T00:05:00Z"; }
            var active = WorldService.ActiveMissions(feed, 100, catalog.FissureLevels, Quick);
            Check(active.Length == 7 && active.Count(f => f.Tracked) == 2, "Incorrect tracked count.");
            Check(active.Any(f => f is { Tracked: true, Mission: "Exterminate", MaxLevel: 3, LevelSource: "node", Watch: "Lith|Extermination|normal" }), "Missing alias.");
            Check(active.Any(f => f is { Hard: true, MaxLevel: 103, Tracked: false }), "Steel Path modifier missing.");
            Check(active.Count(f => f.MaxLevel == null) == 3, "Guessed an unknown range.");
            Check(active.Count((Quick with { Mode = "storm" }).Matches) == 1, "Storm mismatch.");
            Check(!active.Any((Quick with { Tier = "Omnia" }).Matches), "Wrong tier.");
            Check(!WorldService.ActiveMissions(feed, 300).Any(), "Expired row retained.");
        });

        test("Fissure overlay skips missions ending during display and reserves space at the selected corner", () =>
        {
            var feed = J.Node(new { fissures = new[] { 105, 120, 161, 220 }.Select(end => new {
                node = $"Node {end}", missionType = "Capture", tier = "Lith", minEnemyLevel = 12, maxEnemyLevel = 39,
                expiry = DateTimeOffset.FromUnixTimeSeconds(end).ToString("O") }) });
            var active = WorldService.ActiveMissions(feed, 100, filter: Quick);
            var footer = CompanionRuntime.TrackedFissure(active, 100, 20);
            Check(J.S(footer, "node") == "Node 161" && J.N(footer, "minutes") == 1 && J.N(footer, "more") == 1, "Invalid soonest match.");
            Check(CompanionRuntime.TrackedFissure(active, 200, 20) == null, "Expiring mission retained.");
            var request = new OverlayRequest("farming", J.Node(new { rows = new[] { new { name = "Goal" } } }),
                0, 0, 1920, 1080, 1, 20, false, FarmingAnchor: "bottom-left");
            var before = OverlayLayout.Boxes(request).Single();
            request.Result["fissure"] = footer;
            var after = OverlayLayout.Boxes(request).Single();
            Check(after.Height == before.Height + 36 && after.Bottom == before.Bottom && after.Left == before.Left, "Footer displaced anchor.");
        });

        test("Fissure alerts persist without inventory, deduplicate refreshes and restore old watches on clear", () =>
        {
            var dir = Directory.CreateTempSubdirectory("fissure-test-");
            try
            {
                var cache = dir.CreateSubdirectory("cache");
                var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("https://api.warframestat.us/pc")));
                var expiry = DateTimeOffset.UtcNow.AddHours(1).ToString("O");
                object Mission(string? id, string type, int max) => new { id, expiry, tier = "Lith", node = type + max, missionType = type, minEnemyLevel = 10, maxEnemyLevel = max };
                var feed = J.Node(new { fissures = new[] { Mission("a", "Capture", 39), Mission("a", "Capture", 39),
                    Mission(null, "Extermination", 30), Mission("b", "Capture", 40), Mission("c", "Survival", 20) } });
                File.WriteAllText(Path.Combine(cache.FullName, key + ".json"), feed.ToJsonString());
                var events = new List<string>();
                foreach (var initial in new[] { true, false })
                {
                    var app = new CompanionRuntime(dir.FullName, offline: true);
                    try
                    {
                        void Save(object body) => app.Post("settings", J.Node(body), CancellationToken.None).GetAwaiter().GetResult();
                        app.NotificationRequested += (title, body) => events.Add(title + " " + body);
                        app.World.Refresh().GetAwaiter().GetResult();
                        if (initial)
                        {
                            Save(new { fissure_filter = Quick, fissure_watch = new[] { "Lith|Survival|normal" } });
                            app.NotifyFissures();
                            Check(events.Count == 0, "Alerts were enabled automatically.");
                            Save(new { notify_fissures = true });
                            continue;
                        }
                        var query = new Dictionary<string, string>();
                        foreach (var route in new[] { "fissures", "fissures/rotation" })
                        {
                            var result = app.Get(route, query);
                            Check(!J.B(result["inventoryKnown"]) && J.A(result, "fissures").Count(f => J.B(f["tracked"])) == 2, "Wrong public matches after restart.");
                        }
                        Check(app.Get("farming/hud", query)["fissure"] != null, "Missing preview.");
                        app.NotifyFissures(); app.NotifyFissures();
                        Check(events.Count == 2 && events.Any(e => e.Contains("Exterminate fissure")) && events.Any(e => e.Contains("10-39")), "Wrong alerts.");
                        Save(new { fissure_filter = FissureFilter.Empty });
                        app.NotifyFissures();
                        Check(events.Count == 3 && events.Last().Contains("Survival"), "Legacy watch not restored.");
                    }
                    finally { app.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
                }
            }
            finally { dir.Delete(true); }
        });
    }
}
