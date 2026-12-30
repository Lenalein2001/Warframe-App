using Microsoft.Data.Sqlite;
using WarframeCompanion.Core;

namespace WarframeCompanion.Persistence;

public sealed record RewardOffer(string Key, string Item, int Quantity);
public sealed record RewardScreen(string Id, double Time, bool Complete, RewardOffer[] Offers);
public sealed record RewardWindow(string Owner, string Account, double After, RewardScreen[] Screens);

public sealed partial class SnapshotStore
{
    // Both counts and existing picks are read under the snapshot writer's
    // transaction. Pending projections must never count as inventory gains.
    private static void MatchRewards(SqliteConnection db, SqliteTransaction tx, RewardWindow window,
        InventorySnapshot before, InventorySnapshot after)
    {
        if (before.AccountId != after.AccountId || before.SourceTimestamp is not { } start ||
            after.SourceTimestamp is not { } end || end <= start) return;
        var screens = window.Screens.Where(s => s.Time > start && s.Time <= end).ToArray();
        if (screens.Length == 0) return;
        using var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.Parameters.AddWithValue("$owner", window.Owner);
        cmd.Parameters.AddWithValue("$account", window.Account);
        var tokens = screens.Select((s, i) => cmd.Parameters.AddWithValue("$p" + i, "pick:" + s.Id).ParameterName);
        cmd.CommandText = $"SELECT token,uid FROM inventory_actions WHERE owner=$owner AND token IN ({string.Join(',', tokens)})";
        var existing = new Dictionary<string, string?>();
        using (var reader = cmd.ExecuteReader())
            while (reader.Read()) existing[reader.GetString(0)[5..]] = reader.IsDBNull(1) ? null : reader.GetString(1);

        var gains = new Dictionary<string, long>();
        foreach (var item in screens.SelectMany(s => s.Offers).Select(o => o.Item).Distinct())
        {
            // Stacks in optional sections can appear just because a section
            // returned. Recipes and MiscItems are required on both snapshots.
            if (string.IsNullOrEmpty(item) || Optional(before, item) || Optional(after, item)) return;
            var oldCount = before.Counts.GetValueOrDefault(item);
            var newCount = after.Counts.GetValueOrDefault(item);
            gains[item] = newCount > oldCount ? newCount - oldCount : 0;
        }
        static bool Optional(InventorySnapshot snapshot, string item) =>
            snapshot.OptionalQuantitySections?.Values.Any(section => section.Contains(item)) != false;

        // A manual selection consumes its share of a gain. A cleared pick
        // stays cleared and still competes for the same items as other screens.
        foreach (var screen in screens)
        {
            if (existing.GetValueOrDefault(screen.Id) is not { } key)
            {
                if (!screen.Complete) return;
                continue;
            }
            if (screen.Offers.FirstOrDefault(o => o.Key == key) is not { } picked) return;
            gains[picked.Item] -= picked.Quantity;
        }

        // Each screen can grant one offer. Count a repeated option only once.
        // If two screens offer the same part and only one copy appeared, we
        // cannot tell which screen it came from. Two copies can explain both.
        var candidates = screens.Where(s => existing.GetValueOrDefault(s.Id) == null)
            .Select(s => (Screen: s, Offers: s.Offers.Where(o => gains[o.Item] >= o.Quantity).ToArray())).ToArray();
        var capacity = candidates.SelectMany(c => c.Offers.GroupBy(o => o.Item)
            .Select(g => (Item: g.Key, Quantity: g.Max(o => o.Quantity))))
            .GroupBy(o => o.Item).ToDictionary(g => g.Key, g => g.Sum(o => o.Quantity));
        cmd.CommandText = """
            INSERT INTO inventory_actions(owner,inventory_account,token,event_time,uid,settled,effects,automatic)
            VALUES ($owner,$account,$token,$time,$uid,1,'[]',1)
            ON CONFLICT(owner,token) DO NOTHING;
            """;
        var token = cmd.Parameters.Add("$token", SqliteType.Text);
        var time = cmd.Parameters.Add("$time", SqliteType.Real);
        var uid = cmd.Parameters.Add("$uid", SqliteType.Text);
        foreach (var (screen, offers) in candidates)
        {
            if (existing.ContainsKey(screen.Id) || offers.Length == 0) continue;
            var item = offers[0].Item;
            if (offers.Any(o => o.Item != item) || capacity[item] != gains[item]) continue;
            var largest = offers.Max(o => o.Quantity);
            if (offers.Count(o => o.Quantity == largest) != 1) continue;
            token.Value = "pick:" + screen.Id;
            time.Value = screen.Time;
            uid.Value = offers.First(o => o.Quantity == largest).Key;
            cmd.ExecuteNonQuery();
        }
    }
}
