using System.Globalization;
using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

public sealed partial class CompanionRuntime
{
    private readonly HashSet<string> notified = [];
    public event Action<string, string>? NotificationRequested;
    private void Notify(string key, string title, string body)
    {
        var handler = NotificationRequested;
        lock (notified) if (handler == null || !notified.Add(key)) return;
        try { handler(title, body); }
        catch (Exception e)
        {
            lock (notified) notified.Remove(key);
            Event("Notification delivery failed: " + e.GetType().Name + ". It will be retried on the next refresh.", "error");
        }
    }
    internal void NotifyFissures()
    {
        JsonObject config;
        WorldService world;
        lock (sync) { config = GetSettings(); world = World; }
        if (!J.B(config["notify_fissures"])) return;
        var filter = FissureFilter.Read(config["fissure_filter"]);
        var watch = J.A(config, "fissure_watch").Select(J.S).OfType<string>().ToHashSet();
        if (!filter.Enabled && watch.Count == 0) return;
        foreach (var f in world.CurrentFissures(Catalog, filter))
        {
            // A saved filter supersedes earlier bells until the filter is cleared.
            if (filter.Enabled ? !f.Tracked : !watch.Contains(f.Watch)) continue;
            var mode = f.Storm ? (f.Hard ? "Steel Path Void Storm" : "Void Storm") : f.Hard ? "Steel Path" : "";
            var levels = f.MaxLevel == null ? "" : $"{(f.LevelSource == "node" ? "Est. " : "")}Lv. {f.MinLevel}-{f.MaxLevel}";
            var body = string.Join(" / ", new[] { f.Node, mode, levels, f.Enemy }.Where(s => !string.IsNullOrEmpty(s)));
            Notify("fissure:" + J.S(config, "platform") + ":" + f.Identity, $"{f.Tier} {f.Mission} fissure", body);
        }
    }

    private void NotificationTick()
    {
        var config = GetSettings();
        if (J.B(config["notify_fissures"])) NotifyFissures();
        if (J.B(config["notify_baro"]))
        {
            var baro = World.Summary(Catalog)["baro"]; if (J.B(baro?["active"])) Notify("baro:" + J.S(baro, "activation"), "Baro Ki'Teer has arrived", J.S(baro, "location") ?? "A relay");
        }
        if (J.B(config["notify_foundry"]))
        {
            (string Key, string Body)[] ready;
            lock (sync) ready = registry.Accounts.SelectMany(account => (snapshots.Current(account.Id ?? account.Key)?.Foundry ?? [])
                .Where(build => build.Done <= J.Now).Select(build => (
                    "build:" + account.Key + ":" + build.Recipe + ":" + build.Done?.ToString(CultureInfo.InvariantCulture),
                    Catalog.NameOf(build.Recipe) + (registry.Accounts.Count > 1 ? " (" + account.Name + ")" : "") + " is ready to claim"))).ToArray();
            // Desktop callbacks may synchronously marshal to the UI thread. Never
            // hold the account lock while waiting for them.
            foreach (var notification in ready) Notify(notification.Key, "Foundry", notification.Body);
        }
    }
}
