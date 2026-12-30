using System.Text.Json.Nodes;
using WarframeCompanion.Persistence;

namespace WarframeCompanion.Services;

public sealed class RewardHistory(StateStore store)
{
    internal const int DaySeconds = 24 * 60 * 60;
    private const int MinimumScreens = 300;
    private const int MaximumScreens = 2048;
    private long revision;
    // The catalog uses the same item ID for single and double Forma.
    // Keep the choice distinct without changing the inventory's item ID.
    internal static int Quantity(JsonNode drop) => J.S(drop, "name") switch
    {
        "2X Forma Blueprint" => 2,
        "1200X Kuva" => 1200,
        _ => 1
    };

    internal static string? PickKey(JsonNode drop)
    {
        var uid = J.S(drop, "uid");
        var count = Quantity(drop);
        return count > 1 && uid != null ? uid + "#" + count : uid;
    }

    private readonly object sync = new();
    // Keep published rows immutable. A price refresh or a new screen only
    // replaces one row, so earlier screens can share their JSON trees.
    private List<JsonNode?> rows = store.Read<List<JsonNode?>>("reward-history") ?? [];
    public JsonArray Entries { get { lock (sync) return J.Array(rows); } }
    public void ImportLegacy(string path)
    {
        lock (sync)
        {
            if (store.Read<JsonArray>("reward-history") != null || !File.Exists(path)) return;
            var entries = new List<JsonNode?>();
            foreach (var line in File.ReadLines(path))
            {
                if (line.Length > 1024 * 1024) continue;
                try
                {
                    var entry = JsonNode.Parse(line);
                    if (J.D(entry?["t"]) is not { } time || time < 0 || entry?["drops"] is not JsonArray drops) continue;
                    var clean = J.A(drops).Where(d => J.S(d, "uid") != null && J.S(d, "name") != null).Select(d => new { name = J.S(d, "name"), uid = J.S(d, "uid"), price = J.D(d["price"]), ducats = J.D(d["ducats"]), needed = J.B(d["needed"]) }).ToArray();
                    if (clean.Length == 0) continue;
                    entries.Add(J.Node(new { t = time, drops = clean, best = J.S(entry, "best"), account = J.S(entry, "account") }));
                    if (entries.Count > MinimumScreens) entries.RemoveAt(0);
                }
                catch (System.Text.Json.JsonException) { }
                catch (InvalidOperationException) { }
            }
            store.Write("reward-history", entries); rows = entries;
        }
    }
    public void Record(JsonNode result, string? account)
    {
        var drops = J.A(result, "items").Where(i => J.S(i, "uid") != null).Select(i => new { name = J.S(i, "name"), uid = J.S(i, "uid"), inventoryUid = J.S(i, "inventoryUid"), price = J.Get(i, "price"), ducats = J.Get(i, "ducats"), needed = J.N(i, "needed") > 0 || J.B(J.Get(i, "needed")) }).ToArray();
        if (drops.Length == 0) return;
        lock (sync)
        {
            var next = new List<JsonNode?>(rows);
            var time = J.D(result["t"]) ?? J.Now;
            var screen = J.S(result, "screenId");
            var index = next.FindLastIndex(e => J.S(e, "account") == account &&
                (screen != null ? J.S(e, "id") == screen : J.D(e?["t"]) == time));
            var existing = index >= 0 ? next[index] : null;
            if (existing == null && screen == null && next.LastOrDefault() is { } last && J.S(last, "account") == account &&
                time - J.D(last["t"]) is >= 0 and < 20 && J.A(last, "drops").Select(x => J.S(x, "uid")).SequenceEqual(drops.Select(d => d.uid)))
            {
                existing = last;
                index = next.Count - 1;
            }
            var id = existing == null ? screen ?? Guid.NewGuid().ToString("N") : Id(existing);
            // A partial screen may hide a second matching gain. Keep it
            // available for review without treating it as reliable evidence.
            var complete = J.N(result, "cards") == drops.Length &&
                J.A(result, "items").All(i => J.D(i["score"]) >= .9);
            var entry = J.Node(new { id, t = J.D(existing?["t"]) ?? time, drops, best = J.S(result, "best"), account, complete });
            if (existing == null) next.Add(entry); else next[index] = entry;
            // Retain a busy day's screens even across account switches.
            // Bound the file if the local clock jumps or timestamps are bad.
            var cutoff = J.Now - DaySeconds;
            while (next.Count > MinimumScreens && (next.Count > MaximumScreens || J.D(next[0]?["t"]) < cutoff)) next.RemoveAt(0);
            store.Write("reward-history", next); rows = next;
            revision++;
        }
    }
    private static string Id(JsonNode row) => J.S(row, "id") ?? "legacy-" + BitConverter.DoubleToInt64Bits(J.D(row["t"]) ?? 0).ToString("X16");

    public JsonNode? Screen(string account, string id)
    {
        lock (sync) return rows.OfType<JsonNode>().FirstOrDefault(e => J.S(e, "account") == account && Id(e) == id)?.DeepClone();
    }
    internal RewardWindow? Offers(string owner, string account, double through)
    {
        lock (sync)
        {
            // Compare source timestamps. A delayed import can still cover a short
            // interval, unless retention may have removed some of its offers.
            var after = through - DaySeconds;
            if (rows.Count >= MinimumScreens) after = Math.Max(after, J.Now - DaySeconds);
            if (rows.Count >= MaximumScreens) after = Math.Max(after, J.D(rows[0]?["t"]) ?? through);
            var screens = rows.OfType<JsonNode>().Where(e => J.S(e, "account") == owner &&
                J.D(e["t"]) is { } t && t > after && t <= through)
                .Select(e => new RewardScreen(Id(e), J.D(e["t"])!.Value, J.B(e["complete"]),
                    J.A(e, "drops").Select(d => new RewardOffer(PickKey(d)!,
                        J.S(d, "inventoryUid") ?? J.S(d, "uid")!, Quantity(d))).Distinct().ToArray())).ToArray();
            return screens.Length == 0 ? null : new RewardWindow(owner, account, after, screens);
        }
    }

    private JsonNode SessionTotals(IEnumerable<JsonNode?> entries, double since, double until)
    {
        int screens = 0; long bestValue = 0;
        foreach (var row in entries.Where(e => J.D(e?["t"]) is { } t && t >= since && t <= until))
        {
            screens++;
            bestValue = checked(bestValue + J.A(row, "drops").Select(d => J.N(d, "price")).DefaultIfEmpty().Max());
        }
        return J.Node(new { since, screens, bestValue, revision });
    }
    public JsonNode LastDay(string? account, double now)
    {
        lock (sync) return SessionTotals(rows.Where(e => J.S(e, "account") == account), now - DaySeconds, now);
    }
    public JsonNode Read(string? account, double since, double? until = null)
    {
        lock (sync)
        {
            var selected = rows.Where(e => J.S(e, "account") == account).ToArray();
            var entries = until is { } end
                ? selected.Where(e => J.D(e?["t"]) is { } t && t >= since && t <= end).OrderByDescending(e => J.D(e?["t"]))
                : selected.Reverse().Take(40);
            var result = J.Node(new { entries, session = SessionTotals(selected, since, until ?? double.MaxValue) });
            foreach (var row in J.A(result, "entries"))
            {
                row["id"] = Id(row);
                foreach (var drop in J.A(row, "drops"))
                {
                    drop["quantity"] = Quantity(drop);
                    if (Quantity(drop) > 1) drop["pickKey"] = PickKey(drop);
                }
            }
            return result;
        }
    }
}
