using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace WarframeCompanion.Services;

internal sealed record FissureMission(string? Id, string Tier, string? Mission, string Node, string? Enemy,
    string? Activation, string Expiry, bool Storm, bool Hard, long TierNum, string[] Eras,
    int? MinLevel, int? MaxLevel, string? LevelSource, string Watch)
{
    public bool Tracked { get; init; }
    internal string Identity => Id ?? $"{Watch}|{Node}|{Expiry}";
}

public sealed class WorldService(CachedJson cache, string platform)
{
    private JsonNode? raw;
    public string? Error { get; private set; }
    public string? NightwaveTag => Regex.Replace(J.S(J.Get(raw, "nightwave"), "tag") ?? "", @"\s+", "");
    public double? SpiralBegan => Epoch(J.S(raw?["duviriCycle"], "activation"));
    public double? SpiralEnds => Epoch(J.S(raw?["duviriCycle"], "expiry"));
    internal static string CaveFreshness(double? rolled, double? start, double? end, double now)
    {
        if (rolled < start || now >= end && rolled < end) return "stale";
        return rolled >= start && rolled < end && now < end ? "current" : "unknown";
    }
    public static JsonNode Duviri(GameView view, JsonNode offers, double? spiral)
    {
        var slots = new[] { (3, "Warframes"), (1, "Primary"), (0, "Secondary"), (5, "Melee"), (-1, "Other") };
        var groups = slots.Select(s => new { slot = s.Item2, picks = J.A(offers, "offers").Where(p => s.Item1 == -1 ? !new long[] { 3, 1, 0, 5 }.Contains(J.N(p, "category")) : J.N(p, "category") == s.Item1).Select(p => {
            var uid = J.S(p, "uid") ?? ""; var item = view.Catalog.Items.GetValueOrDefault(uid); return new { uid, name = view.Catalog.NameOf(uid), owned = J.B(p?["owned"]), mastered = item != null && view.Status(item).Status == "mastered", onBoard = view.Manual.Tasks.Any(t => t.Uid == uid), image = view.Catalog.ImageFor(uid) }; }).ToArray() }).Where(g => g.picks.Length > 0);
        var rolled = J.D(offers["rolled"]);
        var freshness = CaveFreshness(rolled, spiral, view.SpiralEnd, J.Now);
        return J.Node(new { groups, rolled, freshness, stale = freshness == "stale" });
    }
    public async Task Refresh(CancellationToken cancellation = default)
    {
        try
        {
            var data = await cache.Get("https://api.warframestat.us/" + platform, TimeSpan.FromSeconds(60), cancellation: cancellation);
            raw = data.Data; Error = data.Warning;
        }
        catch (Exception e) when (!cancellation.IsCancellationRequested && e is IOException or HttpRequestException or System.Text.Json.JsonException or TaskCanceledException)
        { Error = "World state is unavailable; check the network or use the previous cache."; }
    }
    public static DateTimeOffset NextDaily(DateTimeOffset now) => new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero).AddDays(1);
    public static DateTimeOffset NextWeekly(DateTimeOffset now)
    {
        var midnight = new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero);
        var days = ((int)DayOfWeek.Monday - (int)midnight.DayOfWeek + 7) % 7;
        return midnight.AddDays(days == 0 ? 7 : days);
    }
    public static double? Epoch(string? text) => DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time) ? time.ToUnixTimeMilliseconds() / 1000.0 : null;
    internal static FissureMission[] ActiveMissions(JsonNode? feed, double now, FissureLevels? levels = null, FissureFilter? filter = null) => J.A(feed, "fissures").OfType<JsonObject>()
        .Where(f => !J.B(f["expired"]) && Epoch(J.S(f, "expiry")) > now &&
            (f["activation"] == null || Epoch(J.S(f, "activation")) <= now) && J.S(f, "node") != null && J.S(f, "tier") != null)
        .Select(f => {
            var tier = J.S(f, "tier")!;
            var range = FissureLevels.Resolve(f, levels);
            var type = J.S(f, "missionType") ?? J.S(f, "missionTypeKey");
            var storm = J.B(f["isStorm"]); var hard = J.B(f["isHard"]);
            var watch = $"{tier}|{type}|{(storm ? "storm" : hard ? "steel" : "normal")}";
            var mission = new FissureMission(J.S(f, "id"), tier, type == null ? null : FissureFilter.Normalize(type), J.S(f, "node")!, J.S(f, "enemy"),
                J.S(f, "activation"), J.S(f, "expiry")!, storm, hard, J.N(f, "tierNum", 9),
                tier == "Omnia" ? ["Lith", "Meso", "Neo", "Axi"] : [tier], range?.Min, range?.Max, range?.Source, watch);
            return filter is { Enabled: true } && filter.Matches(mission) ? mission with { Tracked = true } : mission;
        }).DistinctBy(f => f.Identity)
        .OrderBy(f => Epoch(f.Expiry)).ThenBy(f => f.Node, StringComparer.Ordinal).ToArray();

    internal FissureMission[] CurrentFissures(Catalog catalog, FissureFilter filter) =>
        ActiveMissions(raw, J.Now, catalog.FissureLevels, filter);

    internal JsonNode Rotation(Catalog catalog, FissureFilter filter)
    {
        var feed = raw;
        return J.Node(new { available = feed?["fissures"] is JsonArray, error = Error, filter,
            fissures = ActiveMissions(feed, J.Now, catalog.FissureLevels, filter) });
    }

    internal JsonNode Fissures(GameView view, JsonObject settings) => Fissures(view, settings["fissure_watch"], raw, Error, J.Now, FissureFilter.Read(settings["fissure_filter"]));
    internal static JsonNode Fissures(GameView view, JsonNode? watch, JsonNode? feed, string? error, double now, FissureFilter? filter = null)
    {
        filter ??= FissureFilter.Empty;
        var missions = ActiveMissions(feed, now, view.Catalog.FissureLevels, filter);
        var known = view.Inventory?.Complete == true;
        var picks = !known || missions.Length == 0 ? new JsonObject() : view.RelicPicks();
        var groups = J.O(picks).Where(p => p.Key is "Lith" or "Meso" or "Neo" or "Axi").Select(p => p.Value).OfType<JsonNode>().ToArray();
        var best = groups.Select(g => J.Get(g, "best")).OfType<JsonNode>().OrderByDescending(b => J.N(b, "needs")).ThenByDescending(b => J.D(J.Get(b, "ev")) ?? 0).FirstOrDefault();
        var all = J.Node(new { owned = groups.Sum(g => J.N(g, "owned")), kinds = groups.Sum(g => J.N(g, "kinds")), best });
        var rows = missions.Select(f => new { f.Id, f.Tier, f.Mission, f.Node, f.Enemy, f.Activation, f.Expiry, f.Storm, f.Hard,
            f.TierNum, f.Watch, f.Eras, f.MinLevel, f.MaxLevel, f.LevelSource, f.Tracked, relics = f.Tier == "Omnia" ? all : J.Get(picks, f.Tier) });
        return J.Node(new { accountKey = view.Owner, inventoryKnown = known, available = feed?["fissures"] is JsonArray, fissures = rows, error,
            watch = watch ?? new JsonArray(), filter, missionTypes = FissureFilter.Options(missions, filter) });
    }
    public HashSet<string> OpenEras => ActiveMissions(raw, J.Now).SelectMany(f => f.Eras).ToHashSet();
    public static string RewardText(JsonNode? reward)
    {
        var result = J.A(reward, "items").Select(J.S).OfType<string>().ToList();
        foreach (var c in J.A(reward, "countedItems")) result.Add((J.N(c, "count") > 1 ? J.N(c, "count") + "x " : "") + J.S(c, "type"));
        if (J.N(reward, "credits") > 0) result.Add(J.N(reward, "credits") + " credits");
        return string.Join(", ", result);
    }
    private static JsonNode Describe(JsonNode? value) => J.Node(new { name = J.S(value, "name"), description = J.S(value, "description") is { } d && !d.StartsWith("[PH]", StringComparison.Ordinal) ? d : null });
    public JsonNode Summary(Catalog catalog)
    {
        var now = DateTimeOffset.UtcNow;
        var resets = new { daily = NextDaily(now).ToString("O"), weekly = NextWeekly(now).ToString("O") };
        if (raw == null) return J.Node(new { error = Error ?? "World state is loading.", resets });
        var vt = J.Get(raw, "voidTrader"); var sortie = J.Get(raw, "sortie"); var archon = J.Get(raw, "archonHunt"); var sp = J.Get(raw, "steelPath"); var nw = J.Get(raw, "nightwave");
        var time = now.ToUnixTimeMilliseconds() / 1000.0;
        var cycles = new[] { ("cetusCycle", "Cetus", "Plains of Eidolon"), ("vallisCycle", "Orb Vallis", "Venus"), ("cambionCycle", "Cambion Drift", "Deimos"), ("zarimanCycle", "Zariman", "Faction"), ("duviriCycle", "Duviri", "Spiral"), ("earthCycle", "Earth", "Day and night") }
            .Select(p => new { name = p.Item2, place = p.Item3, state = J.S(J.Get(raw, p.Item1), "state"), expiry = J.S(J.Get(raw, p.Item1), "expiry") }).Where(c => c.expiry != null);
        var deal = J.A(raw, "dailyDeals").FirstOrDefault();
        return J.Node(new {
            fetched = J.S(raw, "timestamp"), cycles,
            baro = new { active = Epoch(J.S(vt, "activation")) is { } start && Epoch(J.S(vt, "expiry")) is { } end && start <= time && time < end,
                location = J.S(vt, "location"), activation = J.S(vt, "activation"), expiry = J.S(vt, "expiry"), inventory = J.A(vt, "inventory").Select(i => new { item = J.S(i, "item"), ducats = J.N(i, "ducats"), credits = J.N(i, "credits"), image = catalog.ArtByName(J.S(i, "item") ?? "") }) },
            sortie = new { boss = J.S(sortie, "boss"), faction = J.S(sortie, "faction"), expiry = J.S(sortie, "expiry"), missions = J.A(sortie, "variants").Select(m => new { type = J.S(m, "missionType"), node = J.S(m, "node"), modifier = J.S(m, "modifier") }) },
            archon = new { boss = J.S(archon, "boss"), expiry = J.S(archon, "expiry"), missions = J.A(archon, "missions").Select(m => new { type = J.S(m, "type"), node = J.S(m, "node") }) },
            steelPath = new { reward = J.S(J.Get(sp, "currentReward"), "name"), cost = J.N(J.Get(sp, "currentReward"), "cost"), expiry = J.S(sp, "expiry"), image = catalog.ArtByName(J.S(J.Get(sp, "currentReward"), "name") ?? "") },
            nightwave = new { season = J.Get(nw, "season"), expiry = J.S(nw, "expiry"), challenges = J.A(nw, "activeChallenges").Select(c => new { title = J.S(c, "title"), desc = J.S(c, "desc"), reputation = J.N(c, "reputation"), daily = J.B(J.Get(c, "isDaily")), elite = J.B(J.Get(c, "isElite")), expiry = J.S(c, "expiry") }) },
            darvo = deal == null ? null : new { item = J.S(deal, "item"), price = J.D(deal["salePrice"]), originalPrice = J.D(deal["originalPrice"]), discount = J.D(deal["discount"]), stock = J.D(deal["total"]), sold = J.D(deal["sold"]), expiry = J.S(deal, "expiry"), image = catalog.ArtByName(J.S(deal, "item") ?? "") },
            resets,
            alerts = J.A(raw, "alerts").Select(a => { var m = J.Get(a, "mission"); var reward = RewardText(J.Get(m, "reward")); return new { type = J.S(m, "type"), node = J.S(m, "node"), faction = J.S(m, "faction"), what = J.S(m, "description"), reward, expiry = J.S(a, "expiry"), rewards = reward.Split(", ", StringSplitOptions.RemoveEmptyEntries).GroupBy(n => n).Select(g => new { name = g.Key, count = g.Count(), image = catalog.ArtByName(g.Key) }) }; }),
            invasions = J.A(raw, "invasions").Where(i => !J.B(J.Get(i, "completed"))).Select(i => { var ar = RewardText(J.Get(J.Get(i, "attacker"), "reward")); var dr = RewardText(J.Get(J.Get(i, "defender"), "reward")); return new {
                node = J.S(i, "node"), what = J.S(i, "desc"), completion = J.D(J.Get(i, "completion")), attacker = J.S(J.Get(i, "attacker"), "faction"), attackerReward = ar, defender = J.S(J.Get(i, "defender"), "faction"), defenderReward = dr, attackerImage = catalog.ArtByName(ar), defenderImage = catalog.ArtByName(dr) }; }),
            bounties = J.A(raw, "syndicateMissions").Where(s => J.A(s, "jobs").Any()).Select(s => new { syndicate = J.S(s, "syndicate"), jobs = J.A(s, "jobs").Count(), expiry = J.S(s, "expiry") }),
            circuit = J.A(J.Get(raw, "duviriCycle"), "choices").Select(c => new { steel = J.S(c, "category") == "hard", choices = J.A(c, "choices").Select(J.S).OfType<string>().Select(n => Regex.Replace(n, "(?<!^)([A-Z])", " $1")).Select(n => new { name = n, image = catalog.ArtByName(n) }) }),
            archimedea = J.A(raw, "archimedeas").Select(a => new { name = Regex.Replace(J.S(a, "typeKey") ?? "", @"\s+", "") switch { "CT_LAB" => "Deep Archimedea", "CT_HEX" => "Temporal Archimedea", _ => "Archimedea" }, expiry = J.S(a, "expiry"),
                missions = J.A(a, "missions").Select(m => new { type = J.S(m, "missionType"), faction = J.S(m, "faction"), deviation = Describe(J.Get(m, "deviation")), risks = J.A(m, "risks").Select(r => { var described = Describe(r); described["elite"] = J.B(J.Get(r, "isHard")); return described; }) }), modifiers = J.A(a, "personalModifiers").Select(Describe) }),
            events = J.A(raw, "events").Select(e => new { name = J.S(e, "description"), node = J.S(e, "node"), expiry = J.S(e, "expiry"), score = J.D(J.Get(e, "currentScore")), goal = J.D(J.Get(e, "maximumScore")) }),
            varzia = new { location = J.S(J.Get(raw, "vaultTrader"), "location"), expiry = J.S(J.Get(raw, "vaultTrader"), "expiry") }, error = Error
        });
    }
}
