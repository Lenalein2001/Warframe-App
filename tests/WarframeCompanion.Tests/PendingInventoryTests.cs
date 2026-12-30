using System.Text.Json;
using System.Text.Json.Nodes;
using WarframeCompanion.Core;
using WarframeCompanion.Persistence;
using WarframeCompanion.Services;

internal static class PendingInventoryTests
{
    internal static void Register(Action<string, Action> test)
    {
        test("Reward scan results and queued overlay frames belong to their account", () =>
        {
            using var f = new Fixture();
            var first = f.ScanMissingRewardImage();
            Check(J.S(first, "error") != null && J.S(f.Get("rewards"), "accountKey") == "first", "Missing first account scan");
            var frame = J.Node(new { accountKey = "first", scanSession = 0, scanGeneration = 0 });
            Check(f.CurrentFrame(frame) && f.CurrentFrame(frame, "riven"), "Current frame rejected");
            f.Switch("second");
            Check(f.Get("rewards").AsObject().Count == 0 && !f.CurrentFrame(frame), "Previous account scan remained available");
            f.Import(f.At, complete: false);
            Check(f.Get("rewards").AsObject().Count == 0, "Partial sync exposed another account's scan");
            f.Switch("first");
            Check(!f.CurrentFrame(frame) && !f.CurrentFrame(frame, "riven"), "An old overlay became current after switching away and back");
            Check(J.S(f.Get("rewards"), "accountKey") == "first", "Switch back lost the owner's scan");
        });
        test("Standing waits for confirmed rank and inventory on each account", () =>
        {
            using var f = new Fixture();
            f.View.Catalog.SyndicateExport = JsonNode.Parse("""{"Faction":{"titles":[{"level":1,"maxStanding":5000}],"favours":[{"storeItem":"/Gun","requiredLevel":0,"standingCost":1000}]}}""");
            JsonNode Detail() => f.Query("syndicate", "tag", "Faction");
            f.Send("profile/import", JsonNode.Parse("""{"XPInfo":[],"Affiliations":[{"Tag":"Faction","Title":0,"Standing":100}]}""")!);
            f.Import(f.At - 60);
            var ranked = Detail();
            Check(J.B(ranked["known"]) && J.B(ranked["offers"]![0]!["available"]) && ranked["next"] != null && J.B(f.Get("standing")["inventoryKnown"]), "Recorded neutral rank or inventory missing");
            f.Switch("second");
            f.Import(f.At - 30, complete: false);
            var unread = Detail();
            Check(J.S(unread, "accountKey") == "second" && !J.B(unread["known"]) && unread["next"] == null &&
                unread["offers"]![0]!["available"] == null && !J.B(f.Get("standing")["inventoryKnown"]), "Incomplete account inherited rank, stock or vendor access");
            f.Switch("first");
            Check(J.S(Detail(), "accountKey") == "first" && J.B(Detail()["known"]), "Switch back lost standing");
        });
        test("Forget account requires the account reviewing the request", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 60, reward: 3);
            f.Switch("second");
            Reject(() => f.Send("account/forget", J.Node(new { key = "first", accountKey = "first" })), "Stale confirmation removed an account");
            Reject(() => f.Send("account/forget", J.Node(new { key = "first" })), "Unbound confirmation succeeded");
            f.Switch("first");
            Check(f.Raw?.Counts.GetValueOrDefault("/Reward") == 3, "Rejected request changed inventory");
            f.Send("account/forget", J.Node(new { key = "second", accountKey = "first" }));
            Check(J.A(f.Get("state"), "accounts").Count() == 1 && J.S(f.Get("state")["account"], "key") == "first", "Wrong account remained");
        });
        test("Relic routes keep catalog sources available and reconcile confirmed counts across switches", () =>
        {
            using var f = new Fixture();
            void AddRelic()
            {
                var relic = new GameRelic("Lith T1");
                relic.Uids["Intact"] = "/Reward";
                f.View.Catalog.Relics[relic.Name] = relic;
                f.View.Catalog.RelicUids["/Reward"] = (relic.Name, "Intact");
            }
            JsonNode Guide() => f.Query("relics/guide", "owned", "1");
            JsonNode Row() => J.A(Guide(), "relics").Single();
            AddRelic();
            f.Import(f.At - 60, reward: 2);
            f.Send("manual/count", J.Node(new { accountKey = "first", uid = "/Reward", count = 7 }));
            f.Pick(f.Screen(f.At - 45), "/Reward");
            f.Import(f.At - 30, reward: 4, complete: false);
            Check(J.N(Row(), "total") == 2 && J.N(f.Get("item", "/Reward"), "total") == 2, "An override, pending pick or partial read changed confirmed relics");
            f.Switch("second"); f.Import(f.At - 25, reward: 5, complete: false);
            Check(!J.B(Guide()["inventoryKnown"]) && Row()["total"] == null && Row()["needsCount"] == null &&
                !J.B(f.Get("fissures")["inventoryKnown"]), "Incomplete inventory supplied an owned count or hid the catalog");
            f.Import(f.At - 10);
            Check(J.B(Guide()["inventoryKnown"]) && !J.A(Guide(), "relics").Any(), "A confirmed empty inventory acquired another account's relics");
            f.Switch("first"); f.Restart(); AddRelic();
            Check(J.N(Row(), "total") == 2, "Restart lost the confirmed relic balance");
            f.Import(f.At, reward: 3); f.Import(f.At, reward: 3);
            Check(J.N(Row(), "total") == 3 && J.N(f.Get("item", "Lith T1 Relic"), "total") == 3, "Covering inventory failed to count a reward exactly once");
        });
        test("Mastery uses recorded affinity across restarts, partial reads and account switches", () =>
        {
            using var f = new Fixture();
            JsonNode Gun() => J.A(f.Get("mastery/overview"), "items").Single(r => J.S(r, "uid") == "/Gun");
            f.Send("manual/mastered", J.Node(new { accountKey = "first", uid = "/Gun", mastered = true }));
            Check(J.S(Gun(), "status") == "unknown" && !J.B(f.Get("state")["mastery"]?["known"]), "An old mark supplied mastery without XP");
            f.Import(f.At - 50, guns: 1, xp: 100000);
            Check(J.S(Gun(), "status") == "leveling" && J.N(Gun(), "rank") == 10 && J.N(f.Get("state"), "mastered") == 0,
                "A saved mark overrode recorded rank or Overview totals");
            f.Import(f.At - 40, complete: false);
            f.Switch("second");
            Check(J.S(Gun(), "status") == "unknown" && !J.B(f.Get("overview/details")["inventoryKnown"]), "New account inherited mastery");
            f.Import(f.At - 20);
            Check(J.S(Gun(), "status") == "missing", "Confirmed zero was reported as unknown");
            f.Switch("first"); f.Restart();
            Check(J.N(Gun(), "rank") == 10 && f.View.Manual.Mastered.ContainsKey("/Gun"), "Partial read or restart lost XP or rewrote saved data");
            f.Import(f.At, xp: 900000, includeWeapons: false);
            f.Import(f.At, xp: 900000, includeWeapons: false);
            Check(J.S(Gun(), "status") == "mastered" && !J.B(Gun()["ownershipKnown"]) && J.N(f.Get("state"), "mastered") == 1,
                "Missing weapon coverage erased mastery or a duplicate sync counted it twice");
        });
        test("A profile establishes mastery before the first inventory sync", () =>
        {
            using var f = new Fixture();
            f.Send("profile/import", JsonNode.Parse("""{"XPInfo":[{"ItemType":"/Gun","XP":400000}]}""")!);
            var report = f.Get("mastery/overview");
            var gun = J.A(report, "items").Single(row => J.S(row, "uid") == "/Gun");
            Check(J.B(report["masteryKnown"]) && !J.B(report["inventoryKnown"]) && J.N(gun, "rank") == 20 &&
                !J.B(gun["ownershipKnown"]), "A profile gave the wrong rank or invented equipment ownership");
            f.Screen(f.At - 60);
            var history = f.Query("history", "hours", "24")["session"];
            var summary = f.Get("state")["session"];
            Check(J.N(history, "screens") == 1 && J.N(summary, "screens") == 1 &&
                J.N(history, "revision") == J.N(summary, "revision") && J.N(history, "bestValue") == J.N(summary, "bestValue"),
                "The daily reward summary diverged from history before the first sync");
        });
        test("Overview counts one of two required Prime parts and waits for inventory before counting a reward", () =>
        {
            using var f = new Fixture();
            f.View.Catalog.Items["/Prime"] = new() { Uid = "/Prime", Name = "Fixture Prime", Kind = "Rifle", Category = "Primary", IsPrime = true,
                Components = [new("/Reward", 2, "part", "Fixture Prime Receiver")] };
            f.View.Catalog.Parts["/Reward"] = new("/Reward", "Fixture Prime Receiver", null, null);
            JsonNode Report() => f.Get("overview/details")["collection"]!;
            f.Import(f.At - 60, reward: 1);
            f.Send("manual/count", J.Node(new { accountKey = "first", uid = "/Reward", count = 7 }));
            f.Pick(f.Screen(f.At - 45), "/Reward");
            f.Import(f.At - 30, reward: 2, complete: false);
            Check(J.N(Report(), "setsStarted") == 1 && J.N(Report(), "primeParts") == 1 && J.N(Report(), "setsComplete") == 0 &&
                !J.B(Report()["modsKnown"]), "Pending reward or missing mod section distorted collection totals");
            f.Switch("second");
            Check(!J.B(f.Get("overview/details")["inventoryKnown"]), "Collection baseline crossed accounts");
            f.Switch("first");
            f.Import(f.At, reward: 2);
            Check(J.N(Report(), "setsStarted") == 0 && J.N(Report(), "setsComplete") == 1 && J.N(Report(), "primeParts") == 2,
                "Covering sync missed or duplicated a part");
        });
        test("Prime set parts follow confirmed inventory while pending picks, partial reads and account switches overlap", () =>
        {
            using var f = new Fixture();
            f.View.Catalog.Items["/Prime"] = new() { Uid = "/Prime", Name = "Test Prime", IsPrime = true, Category = "Primary", Kind = "Rifle",
                Components = [new("/Reward", 2, "part", "Receiver")] };
            JsonNode Report() => f.Get("primes/overview");
            long Held() => J.N(J.A(Report(), "sets").Single(), "have");
            f.Send("manual/task", J.Node(new { accountKey = "first", uid = "/Prime", onBoard = true }));
            f.Import(f.At - 90, reward: 1);
            f.Send("manual/count", J.Node(new { accountKey = "first", uid = "/Reward", count = 9 }));
            Check(Held() == 1 && f.View.HandCount("/Reward") == 9 && J.S(J.A(f.Get("tasks"), "tasks").Single(), "state") == "missing",
                "A legacy count overrode synced parts, changed goal progress or was erased by reading the report");
            var screen = f.Screen(f.At - 60);
            f.Pick(screen, "/Reward");
            f.Import(f.At - 40, reward: 2, complete: false);
            Check(Held() == 1 && J.N(Report(), "pending") == 1, "Projected or partial count replaced confirmed parts");
            Check(J.S(J.A(f.Get("tasks"), "tasks").Single(), "state") == "pending", "An unconfirmed ingredient made the goal ready to build");
            f.Switch("second");
            Check(!J.B(Report()["inventoryKnown"]) && J.N(Report(), "pending") == 0, "First account's progress leaked");
            f.Import(f.At - 10, reward: 2);
            Check(Held() == 2, "Second account did not load");
            f.Switch("first");
            Check(Held() == 1, "Switch back discarded the baseline");
            f.Import(f.At, reward: 2);
            f.Import(f.At, reward: 2);
            Check(Held() == 2 && J.N(Report(), "pending") == 0, "Covering sync missed or duplicated the pick");
            Check(J.S(J.A(f.Get("tasks"), "tasks").Single(), "state") == "ready", "Covering sync did not update the farming goal");
        });
        test("Farming retains targets through depletion, partial syncs, missing equipment coverage and account switches", () =>
        {
            using var f = new Fixture();
            void Goal(string uid, int target) => f.Send("manual/task", J.Node(new { accountKey = "first", uid, target, onBoard = true }));
            string? Stage(string uid) => J.S(J.A(f.Get("tasks"), "tasks").Single(t => J.S(t, "uid") == uid), "state");
            Goal("/Metal", 4);
            Goal("/Gun", 1);
            Check(Stage("/Metal") == "pending" && Stage("/Gun") == "pending", "First sync invented shortages");
            f.Import(f.At - 60, material: 4, includeWeapons: false);
            Check(Stage("/Metal") == "done" && Stage("/Gun") == "pending", "Missing weapon section treated as known");
            f.Import(f.At - 50, material: 0, complete: false);
            Check(Stage("/Metal") == "done", "Partial sync reopened a confirmed goal");
            f.Switch("second");
            Check(!J.A(f.Get("tasks"), "tasks").Any(), "Switched account inherited goals");
            f.Switch("first"); f.Restart();
            f.Import(f.At - 30, material: 2, includeFoundry: false);
            Check(Stage("/Metal") == "missing" && Stage("/Gun") == "pending", "Depleted target lost or unknown queue treated as idle");
            f.Import(f.At, material: 4, guns: 1);
            f.Import(f.At, material: 4, guns: 1);
            Check(J.N(f.Get("tasks"), "done") == 2 && J.A(f.Get("tasks"), "tasks").Count() == 2, "Repeat sync removed or duplicated a goal");
        });
        test("Foundry follows confirmed snapshots without recording claims across accounts and restarts", () =>
        {
            using var f = new Fixture();
            JsonNode Queue() => f.Query("foundry", "actions", "0");
            f.Import(f.At - 60, inFoundry: true, jobs: 2);
            Check(J.A(Queue(), "pending").Count() == 2 && J.A(Queue(), "pending").All(j => j["build"] == null) &&
                f.View.Owned("/Gun") == 0, "Expired timers granted ownership or lost an identical job");
            f.Import(f.At - 40, guns: 2, complete: false);
            Check(J.A(Queue(), "pending").Count() == 2 && f.View.Owned("/Gun") == 0, "Partial inventory cleared the queue");
            f.Switch("second");
            f.Import(f.At - 10, guns: 4, includeFoundry: false);
            Check(!J.B(Queue()["foundryKnown"]) && !J.A(Queue(), "pending").Any() && f.View.Owned("/Gun") == 4, "Absent queue was reported empty or leaked jobs");
            f.Switch("first");
            f.Restart();
            f.Import(f.At - 20, guns: 1, inFoundry: true);
            Check(J.A(Queue(), "pending").Count() == 1 && f.View.Owned("/Gun") == 1, "A single collection lost its sibling");
            f.Import(f.At, guns: 2);
            f.Import(f.At, guns: 2);
            f.Import(f.At - 50, inFoundry: true);
            f.Restart();
            Check(J.B(Queue()["foundryKnown"]) && !J.A(Queue(), "pending").Any() && f.View.Owned("/Gun") == 2 &&
                J.N(f.Get("inventory"), "pending") == 0, "Replay changed confirmed ownership or manufactured a pending claim");
            f.View.Catalog.Crafts.Add(new("/Empty", "Empty recipe", "Gear", null, 0, 1, []));
            Check(!J.B(J.A(Queue(), "items").Single(r => J.S(r, "uid") == "/Empty")["buildable"]), "Missing recipe requirements reported collected");
        });
        test("Personal minimum rejects stale or switched-account edits", () =>
        {
            using var f = new Fixture();
            void Save(int expected, int minimum) => f.Send("inventory/keep", J.Node(new { accountKey = "first", uid = "/Metal", expected, minimum }));
            Save(0, 2);
            Reject(() => Save(0, 5), "A stale draft overwrote the newer minimum");
            f.Switch("second");
            Reject(() => Save(2, 9), "First account draft saved to second");
            Check(f.View.Manual.KeepCopies.Count == 0, "Minimum leaked to second account");
            f.Switch("first");
            f.Restart();
            Save(2, 0);
            Check(f.View.Manual.KeepCopies.Count == 0, "Original account could not clear its saved minimum");
        });
        test("Trade counts exact reward stacks and protects set needs, keep counts and reviewed counts across syncs", () =>
        {
            using var f = new Fixture();
            var cat = f.View.Catalog;
            const string bp = "/Reward", built = "/Alt";
            var part = cat.Parts[bp] = new GamePart(bp, "Fixture Prime Chassis Blueprint", null, built);
            part.Relics.Add(new("Lith A1", "Common", 25, false));
            part.Items.Add("/Prime");
            cat.Items["/Prime"] = new GameItem { Uid = "/Prime", Name = "Fixture Prime", Category = "Warframes", Kind = "Warframe",
                IsPrime = true, Components = [new(bp, 2, "part", part.Name)] };
            f.Import(f.At - 10, reward: 6, alternate: 8);
            f.Send("inventory/keep", J.Node(new { accountKey = "first", uid = bp, minimum = 1 }));
            JsonNode Row() => J.A(f.Get("trade/review"), "rows").Single();
            Check(J.N(Row(), "have") == 6 && J.N(Row(), "reserve") == 1 && J.N(Row(), "spare") == 5, "Trade included an alternate stack or missed a reservation");
            cat.Recipes["/PrimeRecipe"] = new("/Prime", 1, null, null, [new(built, "Built component", 2)], ConsumeOnUse: true);
            cat.Recipes[bp] = new(built, 1, null, null, [], ConsumeOnUse: true);
            f.Send("manual/task", J.Node(new { accountKey = "first", uid = "/Prime", onBoard = true }));
            Check(J.N(Row(), "spare") == 5, "The same set on the farming board reserved the components twice");
            var detail = f.Get("item", bp);
            Check(J.N(detail, "exactHeld") == 6 && J.N(detail, "have") == 14, "Exact and combined part counts were conflated");
            f.Import(f.At - 7, reward: 6, alternate: 0);
            Check(J.N(Row(), "reserve") == 3 && J.N(Row(), "spare") == 3, "Set needs were lost without built components");
            f.Import(f.At - 5, reward: 7, alternate: 8);
            Reject(() => f.Send("manual/count", J.Node(new { accountKey = "first", uid = bp, count = 7, expected = 6 })), "A stale stepper overwrote a newer count");
            f.Send("manual/count", J.Node(new { accountKey = "first", uid = bp, count = 8, expected = 7 }));
            Check(J.N(Row(), "have") == 8 && Row()["spare"] == null && J.N(f.Get("item", bp), "have") == 16, "Alternate copies were counted twice or a hand count was confirmed");
            f.Send("manual/count", J.Node(new { accountKey = "first", uid = bp, count = (long?)null }));
            f.Pick(f.Screen(f.At), bp);
            Check(Row()["spare"] == null && !J.A(f.Get("trade"), "rows").Any(), "Pending records were recommended as extras");
            f.Switch("second");
            Check(!J.A(f.Get("trade/review"), "rows").Any() && J.S(f.Get("trade/review"), "accountKey") == "second", "Trade crossed accounts");
        });

        test("Riven scans stay with their account and weapon ranges respect stat eligibility", () =>
        {
            using var f = new Fixture();
            const string type = "/Lotus/Upgrades/Mods/Randomized/Test"; var catalog = f.View.Catalog; catalog.Items["/Gun"] = new GameItem { Uid = "/Gun", Name = "Test Gun", Kind = "Rifle", Category = "Primary", Disposition = 1 };
            catalog.UpgradeExport = new JsonObject { [type] = JsonNode.Parse("""{"baseDrain":10,"fusionLimit":8,"upgradeEntries":[{"tag":"Damage","canBeBuff":true,"upgradeValues":[{"value":0.01,"locTag":"damage"}]},{"tag":"Crit","canBeBuff":true,"upgradeValues":[{"value":0.01,"locTag":"crit"}]},{"tag":"Zoom","canBeCurse":true,"upgradeValues":[{"value":0.01,"locTag":"zoom"}]}]}""") };
            catalog.Dictionary = JsonNode.Parse("""{"damage":"Damage","crit":"Critical Chance","zoom":"Zoom"}""");
            var payload = new JsonObject { ["ItemType"] = type, ["UpgradeFingerprint"] = JsonNode.Parse("""{"compat":"/Gun","lvl":8,"buffs":[{"Tag":"Damage","Value":1073741823},{"Tag":"Crit","Value":0}],"curses":[{"Tag":"Zoom","Value":0}],"Token":"must-not-escape"}""") };
            f.Send("riven/read-fingerprint", payload);
            Check(J.S(f.Get("riven/result"), "weapon") == "Test Gun", "Direct read was not visible");
            f.Switch("second");
            var other = f.Get("riven/result");
            Check(other["weapon"] == null && J.S(other, "accountKey") == "second", "A scan escaped its account");
            f.Switch("first");
            Check(J.S(f.Get("riven/result"), "weapon") == "Test Gun", "Switch lost the previous scan");
            var stats = J.A(f.Query("riven", "weapon", "Test Gun"), "stats").ToArray();
            Check(stats.Single(row => J.S(row, "stat") == "Punch Through")["negMin"] == null, "Buff-only stat showed a curse range");
            Check(stats.Single(row => J.S(row, "stat") == "Multishot")["negMin"] != null, "Ordinary curse range missing");
        });

        test("Item details leave unobserved resource quantities unknown on a partial sync", () =>
        {
            using var f = new Fixture();
            var cat = f.View.Catalog;
            cat.Items["/Tool"] = new GameItem { Uid = "/Tool", Name = "Fixture tool", Kind = "Tool", Category = "Primary",
                Components = [new("/Unseen", 5, "resource", "Unseen"), new("/Metal", 7, "resource", "Metal")] };
            JsonNode[] Resources() => J.A(f.Get("item", "/Tool"), "resources").ToArray();
            Check(Resources().All(r => r["have"] == null), "Missing inventory was treated as zero");
            f.Import(f.At - 10, material: 3, complete: false);
            Check(Resources().All(r => r["have"] == null), "Unpromoted partial import became a confirmed inventory");
            var view = f.View;
            var observed = InventoryParser.Parse("""{"MiscItems":[{"ItemType":"/Metal","ItemCount":3}]}"""u8.ToArray(), "first");
            var isolated = new GameView(cat, observed, null, view.Manual, view.Market);
            var partial = J.A(isolated.Detail("/Tool"), "resources").ToArray();
            Check(partial[0]["have"] == null && J.N(partial[1], "have") == 3, "Partial holdings were fabricated or erased");
            f.Import(f.At - 5, material: 3);
            Check(Resources()[0]["have"] != null && J.N(Resources()[0], "have") == 0, "Complete inventory lost known zero");
        });

        test("Scoped search applies before the result limit", () =>
        {
            using var f = new Fixture();
            var catalog = f.View.Catalog;
            for (var i = 0; i < 30; i++)
                catalog.Items["/Test" + i] = new GameItem { Uid = "/Test" + i, Name = "Test " + i, Category = "Primary", Kind = "Rifle" };
            var part = catalog.Parts["/LongPart"] = new GamePart("/LongPart", "Test Prime Receiver", null, null);
            part.Relics.Add(new("Lith A1", "Common", 25, false));
            var all = f.View.Find("test");
            var parts = f.View.Find("test", "part");
            Check(all.Count == 24 && !J.A(all).Any(r => J.S(r, "key") == part.Uid), "Unscoped limit did not apply");
            Check(parts.Count == 1 && J.S(parts[0], "key") == part.Uid, "Part hidden by equipment result limit");
        });

        test("Settings imports and clearing reject switched accounts and superseded inventory reviews", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 10, guns: 1);
            JsonNode Review()
            {
                var state = f.Get("state"); var inv = state["sources"]!["inventory"]!;
                return J.Node(new { accountKey = state["account"]!["key"], baseline = inv["baseline"], pendingSig = inv["pendingSig"] });
            }
            var first = Review();
            var profile = J.Node(new { accountKey = "first", file = new JsonObject { ["XPInfo"] = new JsonArray(), ["DisplayName"] = "First" } });
            var import = J.Node(new { accountKey = "first", file = new JsonObject { ["LastInventorySync"] = f.At, ["MiscItems"] = new JsonArray(), ["Suits"] = new JsonArray(), ["Recipes"] = new JsonArray(), ["XPInfo"] = new JsonArray() } });
            f.Switch("second");
            foreach (var (route, body) in new[] { ("sources/inventory", import), ("sources/profile", profile), ("inventory/clear", first) })
                Reject(() => f.Send(route, body), "Switched account accepted " + route);
            Check(f.Raw == null && f.View.Profile == null, "Stale settings actions modified the second account");
            f.Switch("first");
            f.Send("sources/profile", profile);
            f.Send("sources/inventory", import);
            Reject(() => f.Send("inventory/clear", first), "Old review cleared a new sync");
            var current = Review();
            f.Pick(f.Screen(f.At + 1), "/Reward");
            Reject(() => f.Send("inventory/clear", current), "New pending reward was silently cleared");
            Reject(() => f.Send("inventory/clear", new JsonObject()), "Unbound clear succeeded");
            Check(f.Raw != null, "Rejected clear modified the current snapshot");
            f.Send("inventory/clear", Review());
            Check(f.Raw == null && f.View.Profile != null, "Reviewed clear removed more than the current inventory");
        });

        test("Tau standing uses independent daily pools, cumulative ranks and account-specific hand-ins", () =>
        {
            using var f = new Fixture();
            TauStanding.AddMissing(f.View.Catalog);
            f.Send("inventory/import", JsonNode.Parse($$"""
                {"LastInventorySync":{{f.At}},"XPInfo":[],"Recipes":[],"Suits":[],
                 "Affiliations":[{"Tag":"TauFornaxSyndicate","Title":1,"Standing":27000},
                                 {"Tag":"HighMoonSyndicate","Title":3,"Standing":71012}],
                 "DailyAffiliationTauFornax":0,"DailyAffiliationHighMoon":2500,
                 "MiscItems":[{"ItemType":"/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxDogTagJack","ItemCount":4},
                              {"ItemType":"/Lotus/Types/Gameplay/TauHighMoon/Pickups/HMSyndicateMedallionF","ItemCount":3}]}
                """)!);
            JsonNode Detail(string tag) => f.Query("syndicate", "tag", tag);
            JsonNode Pool(JsonNode row) => J.A(row, "pools").Single(p => J.S(p, "key") == J.S(row, "pool"));
            var cards = Detail("TauFornaxSyndicate");
            var bugs = Detail("HighMoonSyndicate");
            Check(J.S(cards, "rankName") == "Curiosity" && J.B(cards["atCap"]) && J.N(cards, "progress") == 22000 &&
                J.S(cards, "region") == "Tau" && J.S(bugs, "region") == "Tau" &&
                J.S(cards["next"], "name") == "Feature" && J.N(cards["next"], "credits") == 25000 &&
                J.N(J.A(cards["next"], "items").First(), "have") == 4, "Fornax rank or next sacrifice missing");
            Check(J.N(Pool(cards), "left", -1) == 0 && J.N(Pool(bugs), "left") == 2500 &&
                J.S(bugs, "rankName") == "Tolerated" && J.N(bugs, "progress") == 12 && J.N(bugs, "size") == 70000,
                "Tau shared a daily pool or used the wrong rank boundaries");
            Check(J.N(cards["medallions"], "standing") == 4000 && J.N(bugs["medallions"], "standing") == 15000 &&
                J.A(cards, "exchanges").Count() == 5 && J.A(bugs, "exchanges").Count() == 6 &&
                J.N(J.A(bugs, "exchanges").Single(i => J.S(i, "name") == "Vespidae Lashalus"), "keep") == 2,
                "Hand-in totals or multi-rank reserves incorrect");
            Check(J.A(f.View.Find("Cleaving Glaive")).Any(i => J.S(i, "key") == "syndicate:HighMoonSyndicate"),
                "Search did not open the Tau syndicate");
            f.Switch("second");
            f.Import(f.At, complete: false);
            var other = Detail("HighMoonSyndicate");
            Check(!J.B(other["known"]) && other["next"] == null && Pool(other)["left"] == null &&
                J.A(other, "exchanges").All(i => i["keep"] == null && i["have"] == null), "Second account inherited standing or reserves");
            f.Switch("first");
            Check(J.N(Detail("HighMoonSyndicate")["medallions"], "standing") == 15000, "Switch back lost hand-ins");
            f.Restart();
            TauStanding.AddMissing(f.View.Catalog);
            Check(J.N(Pool(Detail("HighMoonSyndicate")), "left") == 2500, "Restart lost the daily pool");
        });

        test("Tau fills only missing syndicates and leaves fresh exports intact", () =>
        {
            using var f = new Fixture();
            var cat = f.View.Catalog;
            cat.SyndicateExport = JsonNode.Parse("""{"TauFornaxSyndicate":{"name":"fresh","titles":[{"level":1,"minStanding":8000,"maxStanding":30000}],"favours":[{"storeItem":"/Gun"}]},"HexSyndicate":{}}""");
            cat.Dictionary = JsonNode.Parse("""{"fresh":"Updated name"}""");
            TauStanding.AddMissing(cat);
            TauStanding.AddMissing(cat);
            var rows = J.A(f.Get("standing"), "syndicates").ToArray();
            Check(rows.Length == 3 && J.N(rows.Single(r => J.S(r, "name") == "Updated name"), "offers") == 1 &&
                rows.Any(r => J.S(r, "name") == "Cleaving Glaive"), "Fallback duplicated or replaced an exported entry");
            var glaive = cat.SyndicateExport!["HighMoonSyndicate"]!;
            var neutral = StandingService.Progress(glaive, new Affiliation(5000, 0));
            Check(neutral.AtCap && neutral.Size == 5000 && StandingService.Pool("STANDING_LIMIT_BIN_HIGHMOON") == "DailyAffiliationHighMoon" &&
                StandingService.Pool("STANDING_LIMIT_BIN_FORNAX") == "DailyAffiliationTauFornax", "Neutral rank or pool mapping incorrect");
            var max = StandingService.Progress(glaive, new Affiliation(372000, 5));
            Check(max.Full && !max.AtCap && max.Size == 132000, "Final rank should fill, not offer another rank");
        });

        test("Standing merges each daily pool independently and keeps unread, undated and pre-reset balances unknown", () =>
        {
            using var f = new Fixture();
            f.Import(f.At);
            var view = f.View;
            view.Catalog.SyndicateExport = J.Node(new { Faction = new { dailyLimitBin = "STANDING_LIMIT_BIN_NORMAL" },
                Cetus = new { dailyLimitBin = "STANDING_LIMIT_BIN_CETUS" }, Other = new { dailyLimitBin = "STANDING_LIMIT_BIN_OTHER" } });
            var balances = new Standing([], new() { ["DailyAffiliation"] = 0 }, 0);
            var profile = new Profile("First", null, 5, [], null, balances, f.At, "DE profile");
            var inv = f.Raw! with { SourceTimestamp = f.At, Standing = new([], new() { ["DailyAffiliationCetus"] = 17 }, null) };
            JsonObject Report(InventorySnapshot snapshot, Profile p) =>
                new StandingService(new GameView(view.Catalog, snapshot, p, new(), view.Market)).Summary(5, null);
            JsonNode Pool(JsonNode report, string key) => J.A(report, "pools").Single(r => J.S(r, "key") == key);
            var report = Report(inv, profile);
            Check(J.B(Pool(report, "DailyAffiliation")["read"]) && J.N(Pool(report, "DailyAffiliation"), "left") == 0 &&
                J.N(Pool(report, "DailyAffiliationCetus"), "left") == 17 && Pool(report, "DailyAffiliationOther")["left"] == null &&
                J.B(report["focus"]!["read"]), "Partial readings erased an independent pool or turned unknown into a daily allowance");
            report = Report(inv with { SourceTimestamp = f.At - 86400 }, profile with { Source = "Imported profile file" });
            Check(J.A(report, "pools").All(r => !J.B(r["read"]) && r["left"] == null) && report["focus"]!["left"] == null,
                "Import time or yesterday's snapshot supplied today's balance");
            report = Report(inv with { SourceTimestamp = null }, profile with { Source = "Imported profile file", InventoryTimestamp = f.At });
            Check(J.B(Pool(report, "DailyAffiliation")["read"]) && !J.B(Pool(report, "DailyAffiliationCetus")["read"]),
                "Dated and undated imports were treated alike");
        });

        test("Farming keeps ready, building and unconfirmed equipment when clearing reached goals", () =>
        {
            using var fixture = new Fixture();
            fixture.Send("manual/task", J.Node(new { accountKey = "first", uid = "/Gun", onBoard = true }));
            void Review(string expected)
            {
                var board = fixture.Get("tasks");
                Check(J.S(J.A(board, "tasks").Single(), "state") == expected, "Wrong farming stage: " + expected);
                fixture.Send("tasks/clear", J.Node(new { accountKey = "first", sig = J.S(board, "sig") }));
                Check(J.A(fixture.Get("tasks"), "tasks").Count() == (expected == "done" ? 0 : 1), "Clear removed a goal at the wrong stage");
            }
            fixture.Import(fixture.At - 100, material: 4);
            Review("ready");
            fixture.Import(fixture.At - 60, inFoundry: true);
            Review("building");
            fixture.Built(fixture.Build);
            fixture.Restart();
            Review("pending");
            fixture.Import(fixture.At + 30, guns: 1);
            var item = J.A(fixture.Get("inventory"), "items").Single(r => J.S(r, "uid") == "/Gun");
            Check(J.B(item["onBoard"]), "Tracked equipment missing from Inventory");
            var prime = fixture.Get("primes/overview");
            Check(J.S(prime, "accountKey") == "first" && J.A(prime, "tracked").Any(t => J.S(t) == "/Gun"), "Prime board membership missing");
            fixture.Switch("second");
            Check(!J.A(fixture.Get("primes/overview"), "tracked").Any(), "Prime board membership leaked across accounts");
            fixture.Switch("first");
            Review("done");
        });
        test("Overview includes every reward screen from the last 24 hours across restarts", () =>
        {
            using var f = new Fixture();
            f.Scan(f.At - 86460);
            var oldest = f.Scan(f.At - 86340);
            f.Pick(oldest, "/Alt");
            for (var i = 1; i <= 40; i++) f.Scan(f.At - 3600 + i * 30);
            f.Restart();
            var history = f.Query("history", "hours", "24");
            var rows = J.A(history, "entries").ToArray();
            Check(rows.Length == 41 && J.S(rows.Last(), "id") == oldest && J.S(rows.Last(), "picked") == "/Alt",
                "The daily view lost an earlier pick or included yesterday's expired screen");
            Check(JsonNode.DeepEquals(history["entries"], f.Get("overview/details")["history"]?["entries"]) &&
                J.N(f.Get("state")["session"], "screens") == 41, "Overview and daily history disagree");
            f.Switch("second");
            Check(!J.A(f.Get("overview/details")["history"], "entries").Any(), "Another account saw the first account's daily rewards");
        });
        test("Inventory gains annotate offered rewards once even when already owned", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 120, reward: 7, verified: true);
            var id = f.Scan(f.At - 80);
            Check(J.B(f.History.Single()["awaitingSync"]), "The pending match was shown as a missed pick");
            f.Restart();
            f.Import(f.At - 40, reward: 8, material: 11, verified: true);
            void Confirm()
            {
                var row = f.History.Single();
                Check(J.S(row, "id") == id && J.S(row, "picked") == "/Reward" && J.B(row["automatic"]) && !J.B(row["awaitingSync"]),
                    "A newly acquired copy of an existing part was not matched to its offer");
                Check(f.View.HeldStack("/Reward") == 8 && f.Raw!.Counts["/Reward"] == 8 && f.View.Pending.Count == 0,
                    "A synced reward was added to the inventory twice");
            }
            Confirm();
            f.Import(f.At - 40, reward: 8, material: 11, verified: true);
            f.Restart();
            Confirm();
            Reject(() => f.Send("rewards/pick", J.Node(new { id, accountKey = "first", previous = (string?)null, uid = "/Alt" })),
                "A stale picker replaced a synced reward");
            f.Send("rewards/pick", J.Node(new { id, accountKey = "first", previous = "/Reward", uid = (string?)null }));
            f.Restart();
            f.Import(f.At - 10, reward: 9, verified: true);
            Check(J.S(f.History.Single(), "picked") == null && f.View.Pending.Count == 0 && f.View.HeldStack("/Reward") == 9,
                "A manual clear was undone or changed the confirmed quantity");
        });
        test("Automatic picks require two verified, complete syncs around the reward", () =>
        {
            using var f = new Fixture();
            f.Scan(f.At - 200);
            f.Import(f.At - 180, reward: 1, verified: true);
            f.Scan(f.At - 160);
            f.Import(f.At - 180, reward: 2, verified: true);
            f.Import(f.At - 170, reward: 2, verified: true);
            f.Import(f.At - 140, reward: 2, complete: false, verified: true);
            Check(f.History.Length == 2 && f.History.All(r => J.S(r, "picked") == null), "A first, duplicate, early or partial sync supplied a pick");
            f.Import(f.At - 120, reward: 2);
            f.Scan(f.At - 90);
            f.Import(f.At - 30, reward: 3, verified: true);
            Check(f.History.Length == 3 && f.History.All(r => J.S(r, "picked") == null), "An unverified sync was used as the new or previous count");
        });
        test("A sync spanning more than the retained offer window leaves competing rewards unpicked", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 100000, verified: true);
            f.Scan(f.At - 95000);
            f.Scan(f.At - 90);
            f.Import(f.At - 30, reward: 1, verified: true);
            Check(f.History.Length == 2 && f.History.All(r => J.S(r, "picked") == null),
                "A gain from an older screen was attributed to the only offer in the last day");
            Check(f.Raw!.Counts["/Reward"] == 1, "The confirmed inventory was discarded along with the guess");
        });
        test("Competing reward gains and shared offers stay unpicked", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 160, verified: true);
            f.Scan(f.At - 140);
            f.Import(f.At - 120, reward: 1, alternate: 1, verified: true);
            f.Scan(f.At - 90);
            f.Scan(f.At - 60);
            f.Import(f.At - 30, reward: 2, alternate: 1, verified: true);
            Check(f.History.Length == 3 && f.History.All(r => J.S(r, "picked") == null),
                "An ambiguous inventory delta was assigned to an offer or spent on two screens");
        });
        test("Missing cards and uncertain OCR stay available for manual review", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 150, verified: true);
            f.UncertainScan(f.At - 130, 2, 1);
            f.Import(f.At - 100, reward: 1, verified: true);
            f.UncertainScan(f.At - 70, 1, .85);
            f.Import(f.At - 50, reward: 2, verified: true);
            Check(f.History.Length == 2 && f.History.All(row => row["picked"] == null && !J.B(row["awaitingSync"])),
                "Unreliable OCR was used to infer a pick");
        });
        test("A single sync distinguishes multiple relic rewards and the two Forma quantities", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 160, reward: 3, verified: true);
            var forma = f.Scan(f.At - 120, ("/Reward", "Forma Blueprint"), ("/Reward", "2X Forma Blueprint"));
            var part = f.Scan(f.At - 80, ("/Alt", "Alternate"), ("/Metal", "Metal"));
            f.Import(f.At - 40, reward: 5, alternate: 1, verified: true);
            var picks = f.History.ToDictionary(row => J.S(row, "id")!);
            Check(J.S(picks[forma], "picked") == "/Reward#2" && J.S(picks[part], "picked") == "/Alt" &&
                picks.Values.All(row => J.B(row["automatic"])), "The same sync mixed up two screens or the number of Forma");
            Check(f.View.HeldStack("/Reward") == 5 && f.View.HeldStack("/Alt") == 1 && f.View.Pending.Count == 0,
                "Multiple inferred picks changed the synced totals");
        });
        test("Manual selections take priority and matching stays with the original account", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 150, verified: true);
            var screen = f.Scan(f.At - 120);
            f.Switch("second");
            f.Import(f.At - 150, reward: 3, verified: true);
            f.Import(f.At - 90, reward: 4, verified: true);
            Check(f.History.Length == 0, "A foreign screen appeared during inventory sync");
            f.Switch("first");
            Check(J.S(f.History.Single(), "picked") == null, "Another account's gain inferred a pick on the original screen");
            f.Pick(screen, "/Alt");
            f.Import(f.At - 60, reward: 1, verified: true);
            var row = f.History.Single();
            Check(J.S(row, "picked") == "/Alt" && !J.B(row["automatic"]) && f.View.Pending.Count == 0,
                "Matching replaced a manual pick or left it pending past a covering sync");
        });
        test("Duplicate offers and manual picks consume each confirmed gain just once", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 150, verified: true);
            var first = f.Scan(f.At - 140);
            f.Pick(first, "/Reward");
            f.Scan(f.At - 130);
            f.Import(f.At - 110, reward: 1, verified: true);
            Check(f.History.Count(e => J.S(e, "picked") != null) == 1, "A manual pick was spent again");
            var repeated = f.Scan(f.At - 85, ("/Alt", "Alternate"), ("/Alt", "Alternate"));
            f.Import(f.At - 70, reward: 1, alternate: 1, verified: true);
            Check(f.History.Any(e => J.S(e, "id") == repeated && J.S(e, "picked") == "/Alt" && J.B(e["automatic"])),
                "Two identical offered cards prevented an unambiguous pick");
            f.Pick(repeated, null);
            f.Scan(f.At - 55);
            f.Scan(f.At - 40);
            f.Import(f.At - 20, reward: 3, alternate: 1, verified: true);
            Check(f.History.Count(e => J.B(e["automatic"])) == 2 && f.View.HeldStack("/Reward") == 3,
                "Two identical gains were not reconciled against two separate screens");
        });
        test("Double Forma shares an inventory ID with single Forma and reconciles once", () =>
        {
            using var f = new Fixture();
            f.Import(f.At - 100, reward: 3);
            f.FormaScreen();
            var screen = f.History.Single();
            var id = J.S(screen, "id")!;
            var two = J.S(screen["drops"]![1], "pickKey")!;
            Check(two != null && two != "/Reward", "Both quantities have the same selection key");
            Reject(() => f.Pick(id, "/Reward#3"), "Accepted an unoffered quantity");
            f.Pick(id, two);
            f.Pick(id, two);
            Check(f.View.HeldStack("/Reward") == 5 && f.Raw!.Counts["/Reward"] == 3, "Incorrect pending double pick");
            f.Pick(id, "/Reward");
            Check(f.View.HeldStack("/Reward") == 4, "Switching to one left a second copy");
            f.Pick(id, two);
            f.Restart();
            Check(J.S(f.History.Single(), "picked") == two && f.View.HeldStack("/Reward") == 5, "Restart lost quantity");
            f.Import(f.At - 10, reward: 5);
            Check(f.View.HeldStack("/Reward") == 5 && f.Raw!.Counts["/Reward"] == 5, "Double pick counted again on sync");
        });
        test("Pending inventory picks correct and undo exactly one reward per screen", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, reward: 3, alternate: 2);
            var first = fixture.Screen(fixture.At - 50);
            Check(first == fixture.Screen(fixture.At - 50), "OCR refresh changed the reward screen identity");
            fixture.Pick(first, "/Reward");
            string? Signature() => J.S(fixture.Get("state")["sources"]?["inventory"], "pendingSig");
            var signature = Signature();
            fixture.Pick(first, "/Reward");
            Check(signature != null && Signature() == signature, "Replayed reward changed the pending signature");
            Check(fixture.View.HeldStack("/Reward") == 4, "Replayed pick incremented the count again");
            Check(fixture.Raw!.Counts["/Reward"] == 3, "A pending pick rewrote the confirmed inventory");
            fixture.Screen(fixture.At - 50);
            Check(J.S(fixture.History.Single(), "picked") == "/Reward", "Refreshing the same screen erased the selected reward");
            fixture.Pick(first, "/Alt");
            var corrected = J.A(fixture.Get("inventory"), "pendingGroups").Single();
            Check(Signature() != signature && J.S(corrected, "uid") == "/Alt" && J.S(corrected, "kind") == "pick",
                "The review did not reflect a corrected pick with the same record count");
            Check(fixture.View.HeldStack("/Reward") == 3 && fixture.View.HeldStack("/Alt") == 3, "Correction left both picks applied");
            fixture.Pick(first, null);
            Check(fixture.View.HeldStack("/Alt") == 2 && J.S(fixture.History.Single(), "picked") == null, "Undo left a pending reward");
            Reject(() => fixture.Pick(first, "/Unlisted"), "Accepted an item absent from that reward screen");
            var second = fixture.Screen(fixture.At - 49, screenId: "fixture-next-screen");
            Check(first != second, "Distinct screens with the same drops were combined");
            fixture.Pick(first, "/Reward");
            fixture.Pick(second, "/Reward");
            Check(J.N(J.A(fixture.Get("inventory"), "pendingGroups").Single(), "records") == 2, "Distinct records were lost in the grouped review");
            Check(fixture.View.HeldStack("/Reward") == 5, "Two distinct screens selecting the same item should add two copies");
        });

        test("Overview, mastery and queue use the selected account and distinguish missing inventory", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At, guns: 1, inFoundry: true);
            fixture.Screen(fixture.At);
            void CheckPages(string key, bool captured)
            {
                var overview = fixture.Get("overview/details");
                var mastery = fixture.Get("mastery/overview");
                var foundry = fixture.Get("foundry");
                foreach (var response in new[] { overview, mastery, foundry, overview["history"], overview["fissures"] })
                    Check(J.S(response, "accountKey") == key, "Dashboard response lost its account");
                Check(J.S(overview["standing"], "account") == (captured ? "First" : "Second"), "Wrong standing owner");
                Check(J.A(overview["history"], "entries").Count() == (captured ? 1 : 0), "Reward history crossed accounts");
                var gun = J.A(mastery, "items").Single(r => J.S(r, "uid") == "/Gun");
                Check(J.B(mastery["inventoryKnown"]) == captured && J.B(gun["ownershipKnown"]) == captured &&
                    J.N(gun, "owned") == (captured ? 1 : 0), "Ownership ignored capture coverage");
                Check(J.B(foundry["foundryKnown"]) == captured && J.A(foundry, "pending").Count() == (captured ? 1 : 0), "Queue coverage mismatch");
            }
            CheckPages("first", true);
            fixture.Switch("second");
            CheckPages("second", false);
            fixture.Restart();
            CheckPages("second", false);
            fixture.Switch("first");
            CheckPages("first", true);
            fixture.Import(fixture.At + 10);
            var sold = J.A(fixture.Get("mastery/overview"), "items").Single(r => J.S(r, "uid") == "/Gun");
            Check(J.B(sold["ownershipKnown"]) && J.N(sold, "owned") == 0, "Covered empty equipment section was ignored");
            fixture.Import(fixture.At + 20, includeWeapons: false);
            var uncovered = J.A(fixture.Get("mastery/overview"), "items").Single(r => J.S(r, "uid") == "/Gun");
            Check(!J.B(uncovered["ownershipKnown"]), "Missing weapon section was interpreted as a sale");
        });

        test("Inventory review and farming status follow pending records without a confirmed baseline", () =>
        {
            using var fixture = new Fixture();
            string? BoardSignature() => J.S(fixture.Get("tasks"), "sig");
            var empty = BoardSignature();
            var screen = fixture.Screen(fixture.At - 50);
            fixture.Pick(screen, "/Reward");
            var pending = BoardSignature();
            var inventory = fixture.Get("inventory");
            Check(J.S(inventory, "source") == null && J.S(inventory, "accountKey") == "first" &&
                J.S(J.A(inventory, "pendingGroups").Single(), "uid") == "/Reward", "Pending review required a confirmed inventory");
            Check(empty != pending && J.N(fixture.Get("tasks"), "pending") == 1 &&
                J.S(fixture.Get("state")["tasks"], "sig") == pending, "Board polling missed the pending record");
            fixture.Pick(screen, "/Reward");
            Check(BoardSignature() == pending, "Replayed reward caused a second board update");
            fixture.Pick(screen, null);
            Check(BoardSignature() == empty, "Undo left the board awaiting confirmation");
            fixture.Import(fixture.At, reward: 2);
            Check(BoardSignature() != empty && J.N(fixture.Get("tasks"), "pending") == 0, "Board polling missed new inventory coverage");
        });

        test("Manual edits stay with the profile that supplied the farming search and drawers", () =>
        {
            using var fixture = new Fixture();
            var item = fixture.Get("item", "/Gun");
            var task = fixture.Query("task", "uid", "/Metal");
            var result = J.A(fixture.Query("find-task", "q", "Metal")).Single();
            var foundry = fixture.Get("foundry");
            foreach (var row in new[] { item, task, result, foundry }) Check(J.S(row, "accountKey") == "first", "Missing reviewed account");
            var edits = new[] {
                ("manual/count", J.Node(new { accountKey = task["accountKey"], uid = "/Metal", count = 7 })),
                ("manual/task", J.Node(new { accountKey = result["accountKey"], uid = "/Metal", onBoard = true })),
                ("manual/task", J.Node(new { accountKey = task["accountKey"], uid = "/Metal", target = 5 })),
                ("manual/mastered", J.Node(new { accountKey = item["accountKey"], uid = "/Gun", mastered = true })),
                ("manual/pin", J.Node(new { accountKey = foundry["accountKey"], uid = "/Gun", pinned = true }))
            };
            fixture.Switch("second");
            foreach (var (path, body) in edits) Reject(() => fixture.Send(path, body), "A stale edit succeeded: " + path);
            Reject(() => fixture.Send("manual/task", J.Node(new { uid = "/Metal", onBoard = true })), "An unbound farming edit succeeded");
            Check(fixture.View.Manual.Counts.Count + fixture.View.Manual.Tasks.Count + fixture.View.Manual.Pinned.Count +
                fixture.View.Manual.Mastered.Count == 0, "Rejected edits changed the second profile");
            fixture.Switch("first");
            foreach (var (path, body) in edits) fixture.Send(path, body);
            fixture.Restart();
            var manual = fixture.View.Manual;
            Check(manual.Counts["/Metal"].Count == 7 && manual.Tasks.Single().Target == 5 &&
                manual.Pinned.Contains("/Gun") && manual.Mastered.ContainsKey("/Gun"), "Reviewed edits did not survive restart");
            fixture.Send("manual/task", J.Node(new { accountKey = "first", uid = "/Metal", onBoard = false }));
            Reject(() => fixture.Send("manual/task", edits[2].Item2), "A target edit reported success after the goal was removed");
        });
        test("Pending inventory picks survive restart and delayed sync while staying with the original account", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, reward: 3);
            var screen = fixture.Screen(fixture.At - 50);
            fixture.Pick(screen, "/Reward");
            fixture.Switch("second");
            fixture.Import(fixture.At - 10, reward: 10);
            Check(J.S(fixture.Get("tasks/relics"), "accountKey") == "second" && J.S(fixture.Get("tasks/relics"), "status") == "goals",
                "The first account's pending record blocked another account's relic plan");
            Check(J.S(fixture.Get("inventory"), "accountKey") == "second" && J.S(fixture.Get("inventory/changes"), "accountKey") == "second" &&
                !J.A(fixture.Get("inventory"), "pendingGroups").Any(), "Switched account returned records from the first account");
            Reject(() => fixture.Pick(screen, "/Reward", "first"), "An action from the old page was accepted after switching accounts");
            Reject(() => fixture.Pick(screen, "/Reward", "second"), "A different account selected another account's reward");
            Check(fixture.View.HeldStack("/Reward") == 10, "The first account's reward leaked into the second account");
            fixture.Restart();
            Check(fixture.View.HeldStack("/Reward") == 10, "Restart moved the pending reward onto the selected account");
            fixture.Switch("first");
            Check(fixture.View.HeldStack("/Reward") == 4 && J.S(fixture.History.Single(), "picked") == "/Reward", "Restart lost the pending pick");
            JsonNode RewardCopies() => J.A(fixture.Get("inventory/copies"), "copies").Single(r => J.S(r, "uid") == "/Reward");
            Check(RewardCopies()["spare"] == null, "Pending reward was presented as confirmed surplus");
            fixture.Import(fixture.At - 60, reward: 3);
            fixture.Import(fixture.At - 30, reward: 0, complete: false);
            fixture.Import(fixture.At - 70, reward: 0);
            Check(fixture.View.HeldStack("/Reward") == 4, "A delayed, partial or stale read prematurely settled a pick");
            Check(RewardCopies()["spare"] == null, "Partial sync released unconfirmed surplus");
            Check(J.S(fixture.Get("tasks/relics"), "status") == "pending", "The relic plan used an unreconciled reward after restart and partial sync");
            Check(J.A(fixture.Get("inventory"), "pendingGroups").Count() == 1, "Partial sync removed the outstanding record");
            fixture.Import(fixture.At - 20, reward: 4);
            Check(fixture.View.HeldStack("/Reward") == 4 && fixture.Raw!.Counts["/Reward"] == 4, "The next confirmed inventory double-counted the picked reward");
            Check(J.N(RewardCopies(), "spare") == 4, "A covering sync did not release the confirmed surplus");
            Check(J.S(fixture.Get("tasks/relics"), "status") == "goals", "The relic plan stayed blocked after a covering sync");
            Check(!J.A(fixture.Get("inventory"), "pendingGroups").Any(), "A confirmed pick remained in the review");
            fixture.Restart();
            fixture.Pick(screen, "/Reward");
            Check(fixture.View.HeldStack("/Reward") == 4, "Restart or repeated action applied an already reconciled pick");
            fixture.Pick(screen, null);
            Check(fixture.View.HeldStack("/Reward") == 4, "Undo changed a historical confirmed quantity");
            var unmarked = fixture.Screen(fixture.At - 79);
            fixture.Pick(unmarked, "/Reward");
            Check(fixture.View.HeldStack("/Reward") == 4, "Retrospective choice of a reward already covered by the sync was added again");
        });

        test("Pending inventory foundry claims are replay-safe through account switches and restart", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 4, inFoundry: true);
            var build = fixture.Build;
            Check(J.N(build, "baseline") > 0 && J.S(build, "token") != null, "Item detail did not provide a guarded build action");
            fixture.Built(build);
            fixture.Built(build);
            Check(J.B(fixture.Build["pending"]), "The item did not reflect its pending build");
            var readOnly = fixture.View.Detail("/Gun", includeBuildOffers: false)!;
            Check(J.B(readOnly["pendingBuild"]) && readOnly["build"] == null && readOnly["anotherBuild"] == null,
                "Read-only details lost the earlier build record or offered another");
            Check(J.S(J.A(fixture.Get("inventory"), "pendingGroups").Single(), "kind") == "claim", "Repeated foundry collection was misclassified or duplicated");
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.Inventory!.Foundry.Length == 0, "A repeated claim was counted twice or left the old job visible");
            Check(fixture.View.HeldStack("/Metal") == 4, "Claiming a finished foundry job consumed the ingredients again");
            Check(fixture.Raw!.Equipment.Count == 0 && fixture.Raw.Foundry.Length == 1, "Claiming a job rewrote confirmed inventory");
            fixture.Switch("second");
            fixture.Import(fixture.At - 40, material: 9, guns: 2);
            Reject(() => fixture.Built(build), "Stale build action targeted the wrong account");
            Check(fixture.View.Owned("/Gun") == 2 && fixture.View.HeldStack("/Metal") == 9, "First account's claim leaked into second");
            fixture.Restart();
            fixture.Switch("first");
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.Inventory!.Foundry.Length == 0, "Restart failed to restore the pending claim");
            fixture.Import(fixture.At - 10, material: 4, inFoundry: true);
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.Inventory!.Foundry.Length == 0, "A newer capture made before the claim cleared it");
            fixture.Import(fixture.At + 30, material: 4, guns: 1);
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.Inventory!.Foundry.Length == 0, "Reconciliation double-counted the foundry output");
            fixture.Restart();
            try { fixture.Built(build); } catch (InventoryException) { }
            Check(fixture.View.Owned("/Gun") == 1 && !J.B(fixture.BuildAction?["pending"]), "Replaying a reconciled claim created a second build");
        });

        test("Pending inventory unlisted builds reserve ingredients once until the confirmed sync", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 4);
            var build = fixture.Build;
            fixture.Built(build);
            fixture.Built(build);
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.HeldStack("/Metal") == 2, "Marking a build failed to project its output and ingredients once");
            Check(fixture.Raw!.Counts["/Metal"] == 4, "Projected consumption modified confirmed quantities");
            Check(J.S(J.A(fixture.Get("inventory"), "pendingGroups").Single(), "kind") == "build", "Repeated manual build was misclassified or duplicated");
            Check(fixture.View.HeldStack("/Blueprint") == 0 && fixture.Raw.Counts["/Blueprint"] == 1, "Single-use blueprint was not projected once");
            fixture.Import(fixture.At + 30, material: 2, guns: 1);
            Check(fixture.View.Owned("/Gun") == 1 && fixture.View.HeldStack("/Metal") == 2, "Reconciliation consumed ingredients twice");
        });

        test("Pending inventory trusts a dated confirmed sync even when the item count stays the same", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, reward: 3);
            var screen = fixture.Screen(fixture.At - 50);
            fixture.Pick(screen, "/Reward");
            fixture.Import(null, reward: 3);
            fixture.Import(fixture.At - 100, reward: 3);
            Check(fixture.View.HeldStack("/Reward") == 4, "An undated or equal sync settled a pending pick");
            fixture.Import(fixture.At - 50, reward: 3);
            Check(fixture.View.HeldStack("/Reward") == 3, "The authoritative new count retained an unconfirmed addition");
            Check(J.S(fixture.History.Single(), "picked") == "/Reward", "Settling the pending inventory changed the recorded selection");
        });

        test("Pending inventory rejects an unused build action from an older baseline", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 4, inFoundry: true);
            var stale = fixture.Build;
            fixture.Import(fixture.At - 40, material: 4, guns: 1);
            Reject(() => fixture.Built(stale), "A stale build action was accepted against a different confirmed inventory");
            Check(fixture.View.Owned("/Gun") == 1, "Stale build action duplicated the confirmed item");
        });

        test("Pending inventory follows provisional account linking and settles under the explicit ID", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, reward: 3);
            var screen = fixture.Screen(fixture.At - 50);
            fixture.Pick(screen, "/Reward");
            fixture.Link("0123456789abcdef01234567");
            fixture.Restart();
            Check(fixture.View.HeldStack("/Reward") == 4 && J.S(fixture.History.Single(), "picked") == "/Reward", "Linking lost the account's pending reward");
            fixture.Import(fixture.At - 20, reward: 4);
            fixture.Pick(screen, "/Reward");
            Check(fixture.View.HeldStack("/Reward") == 4, "Linked inventory sync did not settle the pending reward");
            fixture.Switch("second");
            fixture.Import(fixture.At, reward: 6);
            Check(fixture.View.HeldStack("/Reward") == 6, "Linking exposed a pick to an unrelated account");
        });

        test("Pending inventory pick and covering sync can arrive concurrently without double-counting", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, reward: 3);
            var screen = fixture.Screen(fixture.At - 50);
            Parallel.Invoke(
                () => fixture.Pick(screen, "/Reward"),
                () => fixture.Import(fixture.At - 20, reward: 4));
            Check(fixture.Raw!.Counts["/Reward"] == 4 && fixture.View.HeldStack("/Reward") == 4, "Concurrent pick and sync duplicated a reward");
            Check(J.S(fixture.History.Single(), "picked") == "/Reward", "Sync lost the concurrent reward annotation");
            fixture.Restart();
            Check(fixture.View.HeldStack("/Reward") == 4, "A settled concurrent pick was replayed during startup");
        });

        test("Pending inventory keeps a pre-baseline pick until the first covering sync", () =>
        {
            using var fixture = new Fixture();
            var screen = fixture.Screen(fixture.At - 50);
            fixture.Pick(screen, "/Reward");
            Check(J.S(fixture.History.Single(), "picked") == "/Reward" && fixture.Raw == null, "The pick required or invented a confirmed inventory");
            fixture.Restart();
            fixture.Import(fixture.At - 60, reward: 3);
            Check(fixture.View.HeldStack("/Reward") == 4, "The first inventory was older than the pending pick");
            fixture.Import(fixture.At - 20, reward: 4);
            Check(fixture.View.HeldStack("/Reward") == 4, "The first covering sync counted the reward twice");
        });

        test("Pending inventory offers a distinct claim for each identical foundry job", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 4, inFoundry: true, jobs: 2);
            var first = fixture.Build;
            fixture.Built(first);
            Check(fixture.View.Inventory!.Foundry.Length == 1 && fixture.View.Owned("/Gun") == 1, "One claim consumed both matching jobs");
            fixture.Restart();
            var second = fixture.Build;
            Check(J.S(first, "token") != J.S(second, "token"), "A second foundry job reused the first claim's token");
            fixture.Built(first);
            Check(fixture.View.Inventory!.Foundry.Length == 1, "Replaying the first claim removed the second job");
            fixture.Built(second);
            Check(fixture.View.Inventory!.Foundry.Length == 0 && fixture.View.Owned("/Gun") == 2, "The second distinct claim was missed");
            fixture.Import(fixture.At + 30, material: 4, guns: 2);
            Check(fixture.View.Owned("/Gun") == 2, "Reconciliation counted two matching jobs twice");
        });

        test("Pending inventory distinguishes later foundry jobs with no completion timestamp", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, inFoundry: true, unknownCompletion: true);
            var first = fixture.Build;
            fixture.Built(first);
            var syncedAt = J.Now;
            fixture.Import(syncedAt, guns: 1, inFoundry: true, unknownCompletion: true);
            fixture.Restart();
            var second = fixture.Build;
            Check(J.S(first, "token") != J.S(second, "token"), "A later undated job collided with a settled claim");
            Check(SpinWait.SpinUntil(() => J.Now > syncedAt, TimeSpan.FromSeconds(1)), "The clock did not advance after the fixture sync");
            fixture.Built(second);
            Check(fixture.View.Owned("/Gun") == 2 && fixture.View.Inventory!.Foundry.Length == 0, "The next undated job was ignored");
        });
        test("Pending inventory actions from one rendered page survive out-of-order delivery", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 6, inFoundry: true, jobs: 2);
            var marks = J.A(fixture.Get("foundry"), "pending").Select(j => j["build"]!).ToArray();
            Check(marks.Length == 2 && J.S(marks[0], "token") != J.S(marks[1], "token"), "Two displayed jobs shared an action");
            fixture.Built(marks[1]); fixture.Restart(); fixture.Built(marks[0]); fixture.Built(marks[1]);
            Check(fixture.View.Owned("/Gun") == 2 && fixture.View.Inventory!.Foundry.Length == 0, "A distinct claim was lost or replayed");
            var screen = fixture.Screen(fixture.At - 50);
            void Pick(string uid, string? previous) => fixture.Send("rewards/pick", J.Node(new { accountKey = "first", id = screen, uid, previous }));
            Pick("/Reward", null); Pick("/Alt", "/Reward");
            Reject(() => Pick("/Reward", null), "A delayed retry overwrote a corrected pick");
            Check(fixture.View.HeldStack("/Alt") == 1 && fixture.View.HeldStack("/Reward") == 0, "Correction projected both rewards");
        });
        test("Pending inventory can record a second unlisted build without replaying the first", () =>
        {
            using var fixture = new Fixture();
            fixture.Import(fixture.At - 100, material: 6);
            var first = fixture.Build;
            fixture.Built(first); fixture.Restart();
            var next = fixture.Get("item", "/Gun")["anotherBuild"]!;
            fixture.Built(next); fixture.Built(first); fixture.Built(next);
            Check(fixture.View.Owned("/Gun") == 2 && fixture.View.HeldStack("/Metal") == 2, "Second manual build or its cost was miscounted");
        });
    }

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static void Reject(Action action, string message)
    {
        try { action(); }
        catch (InventoryException) { return; }
        throw new InvalidOperationException(message);
    }

    private sealed class Fixture : IDisposable
    {
        private readonly string directory = Directory.CreateTempSubdirectory("wfc-inventory-actions-").FullName;
        private CompanionRuntime runtime;
        private readonly SnapshotStore snapshots;
        private string account = "first";
        internal long At { get; } = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        internal GameView View => runtime.View();
        internal JsonNode ScanMissingRewardImage() => runtime.ScanRewards(false, CancellationToken.None, Path.Combine(directory, "missing-fixture.png")).GetAwaiter().GetResult();
        internal bool CurrentFrame(JsonNode frame, string kind = "rewards") => runtime.IsScanOverlayCurrent(kind, frame);
        internal JsonNode Get(string route, string key = "") => runtime.Get(route, new Dictionary<string,string> { ["key"] = key });
        internal JsonNode Query(string route, string name, string value) => runtime.Get(route, new Dictionary<string,string> { [name] = value });
        internal void Send(string route, JsonNode body) => Post(route, body);
        internal InventorySnapshot? Raw => snapshots.Current(account);
        internal JsonNode[] History => J.A(runtime.Get("history", new Dictionary<string, string>()), "entries").ToArray();
        internal JsonNode? BuildAction => runtime.Get("item", new Dictionary<string, string> { ["key"] = "/Gun" })["build"];
        internal JsonNode Build => BuildAction ?? throw new InvalidOperationException("Item detail is missing its build action");

        internal Fixture()
        {
            var state = new StateStore(Path.Combine(directory, "state.sqlite"));
            state.Write("registry", new RegistryState { Active = account, Accounts = [new() { Key = "first", Name = "First" }, new() { Key = "second", Name = "Second" }] });
            snapshots = new(Path.Combine(directory, "companion.sqlite"));
            runtime = Open();
        }

        private CompanionRuntime Open()
        {
            var result = new CompanionRuntime(directory, offline: true);
            result.Catalog.Items["/Gun"] = new()
            {
                Uid = "/Gun", Name = "Fixture Gun", Category = "Primary", Kind = "Primary",
                Components = [new("/Blueprint", 1, "part", "Fixture Gun Blueprint"), new("/Metal", 2, "resource", "Metal")]
            };
            result.Catalog.Parts["/Blueprint"] = new("/Blueprint", "Fixture Gun Blueprint", null, null);
            result.Catalog.Recipes["/Blueprint"] = new("/Gun", 1, null, null, [new("/Metal", "Metal", 2)], ConsumeOnUse: true);
            result.Catalog.Resources["/Metal"] = "Metal";
            return result;
        }

        internal void FormaScreen() => runtime.History.Record(J.Node(new { t = At - 50, items = new[]
        {
            new { name = "Forma Blueprint", uid = "/Reward" },
            new { name = "2X Forma Blueprint", uid = "/Reward" }
        } }), account);

        internal void UncertainScan(long time, int cards, double score) =>
            runtime.History.Record(J.Node(new { t = time, screenId = "scan-" + time, cards,
                items = new[] { new { name = "Reward", uid = "/Reward", score, slot = 0 } } }), account);

        internal string Scan(long time, params (string Uid, string Name)[] offers)
        {
            if (offers.Length == 0) offers = [("/Reward", "Reward"), ("/Alt", "Alternate")];
            var screenId = "scan-" + time;
            var items = offers.Select((offer, slot) => new { name = offer.Name, uid = offer.Uid, inventoryUid = offer.Uid, score = 1, slot }).ToArray();
            runtime.History.Record(J.Node(new { t = time, screenId, cards = items.Length, items }), account);
            return screenId;
        }

        internal string Screen(long time, string? screenId = null)
        {
            runtime.History.Record(J.Node(new { t = time, screenId, items = new[] { new { name = "Reward", uid = "/Reward" }, new { name = "Alternate", uid = "/Alt" } } }), account);
            return J.S(History.SingleOrDefault(row => J.D(row["t"]) == time), "id")
                ?? throw new InvalidOperationException("A recorded reward screen is missing its identifier");
        }

        internal void Pick(string screen, string? uid, string? accountKey = null) =>
            Post("rewards/pick", J.Node(new { id = screen, accountKey = accountKey ?? account, uid }));

        internal void Built(JsonNode build) => Post("foundry/built", build.DeepClone());

        internal void Import(double? time, int reward = 0, int alternate = 0, int material = 0, int guns = 0, bool inFoundry = false,
            bool complete = true, int jobs = 1, bool unknownCompletion = false, bool includeWeapons = true, bool includeFoundry = true, int xp = 0,
            bool verified = false)
        {
            var body = (JsonObject)JsonSerializer.SerializeToNode(new
            {
                LastInventorySync = time,
                MiscItems = new[] { new { ItemType = "/Reward", ItemCount = reward }, new { ItemType = "/Alt", ItemCount = alternate }, new { ItemType = "/Metal", ItemCount = material } },
                Recipes = new[] { new { ItemType = "/Blueprint", ItemCount = inFoundry ? 0 : 1 } },
                Suits = Array.Empty<object>(),
                XPInfo = Enumerable.Repeat(new { ItemType = "/Gun", XP = xp }, xp > 0 ? 1 : 0),
                LongGuns = Enumerable.Repeat(new { ItemType = "/Gun" }, guns),
                PendingRecipes = Enumerable.Repeat(new { ItemType = "/Blueprint", CompletionDate = unknownCompletion ? (long?)null : At - 120 }, inFoundry ? jobs : 0)
            })!;
            if (verified) body["AccountId"] = account;
            if (!time.HasValue) body.Remove("LastInventorySync");
            if (!complete) body.Remove("XPInfo");
            if (!includeWeapons) body.Remove("LongGuns");
            if (!includeFoundry) body.Remove("PendingRecipes");
            Post("inventory/import", body);
        }

        internal void Switch(string next)
        {
            Post("account/switch", J.Node(new { key = next }));
            account = next;
        }

        internal void Link(string id) => Post("account/set", J.Node(new { key = account, id }));

        internal void Restart()
        {
            runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
            runtime = Open();
        }

        private void Post(string route, JsonNode payload) => runtime.Post(route, payload, CancellationToken.None).GetAwaiter().GetResult();

        public void Dispose()
        {
            runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
            var target = Path.GetFullPath(directory);
            var name = Path.GetRelativePath(Path.GetFullPath(Path.GetTempPath()), target);
            if (!name.StartsWith("wfc-inventory-actions-", StringComparison.Ordinal) || name != Path.GetFileName(name))
                throw new InvalidOperationException("Fixture escaped its temporary directory");
            Directory.Delete(target, recursive: true);
        }
    }
}
