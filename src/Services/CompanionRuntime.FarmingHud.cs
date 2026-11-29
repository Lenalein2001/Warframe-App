using System.Text.Json.Nodes;
using WarframeCompanion.Core;
using WarframeCompanion.Persistence;

namespace WarframeCompanion.Services;

public sealed record FarmingHudFrame(long Revision, long Mission, JsonNode? Result, int Seconds, string Backend);

public sealed partial class CompanionRuntime
{
    private sealed record FarmingMission(long Number, long Session, string Owner, string Identity, double End, long Until, long FollowUpUntil, bool ExitSeen);
    private FarmingMission? farmingMission;
    private string? farmingLoginId;
    private long farmingRevision;
    private bool farmingSyncUncertain;
    private bool farmingAwaitingConfirmation;
    private double farmingObservedAt;
    internal Func<long> FarmingClock { get; set; } = static () => Environment.TickCount64;
    // Subscribers enqueue a refresh. The desktop rechecks the revision before showing any data.
    public event Action? FarmingHudChanged;

    private void StartFarmingHud(LogSignal signal)
    {
        if (!CanShowFarmingHud() || signal.CatchUp || Active is not { Id: { } id } owner ||
            owner.Manual.Pinned.Count + owner.Manual.Tasks.Count == 0) return;
        var at = signal.Time ?? J.Now;
        var now = FarmingClock();
        if (at < J.Now - 20 || at > J.Now + 2) return;
        var exit = signal.Value == "exit";
        if (farmingMission is { } previous && previous.Session == gameSession && previous.Owner == owner.Key &&
            (at <= previous.End + 15 || exit && !previous.ExitSeen && at <= previous.End + 90))
        {
            if (exit) farmingMission = previous with { ExitSeen = true };
            return;
        }
        farmingMission = new(++farmingRevision, gameSession, owner.Key, id, at, now + 20000, now + 90000, exit);
        farmingSyncUncertain = false;
        farmingAwaitingConfirmation = true;
        farmingObservedAt = at;
        FarmingHudChanged?.Invoke();
    }

    private bool CanShowFarmingHud() => Desktop && GameProcess.HasValue && playingKey != null &&
        Active?.Key == playingKey && farmingLoginId != null && farmingLoginId == Active.Id && J.B(settings["farming_overlay_enabled"]);

    private bool SameFarmingAccount(FarmingMission m) => CanShowFarmingHud() && m.Session == gameSession &&
        m.Owner == Active?.Key && m.Identity == Active?.Id;

    private void RefreshFarmingHud()
    {
        if (farmingMission is not { } m) return;
        if (!SameFarmingAccount(m)) farmingMission = null;
        else if (FarmingClock() >= m.Until) return;
        farmingRevision++;
        FarmingHudChanged?.Invoke();
    }

    private void FarmingInventoryObserved(InventorySnapshot snapshot, CommitResult commit)
    {
        lock (sync)
        {
            if (farmingMission is not { } mission || snapshot.AccountId != mission.Identity || !commit.Recorded ||
                !SameFarmingAccount(mission)) return;
            var now = FarmingClock();
            if (now >= mission.Until && (now >= mission.FollowUpUntil || !farmingAwaitingConfirmation)) return;
            if (snapshot.SourceTimestamp is { } at)
            {
                if (at < farmingObservedAt || at > J.Now + 1) return;
                farmingObservedAt = at;
            }
            if (!snapshot.Complete || !snapshot.IdentityVerified || snapshot.SourceTimestamp == null) farmingSyncUncertain = true;
            else if (commit.Promoted)
            {
                farmingSyncUncertain = false;
                if (now >= mission.Until && rewardScreenId == null && !snapshots.HasPending(mission.Owner))
                    farmingMission = mission with { Number = farmingRevision + 1, Until = now + 10000, FollowUpUntil = 0 };
            }
            RefreshFarmingHud();
        }
    }

    public bool IsFarmingHudCurrent(long revision)
    {
        lock (sync) return revision == farmingRevision && farmingMission is { } m && SameFarmingAccount(m) &&
            rewardScreenId == null && FarmingClock() < m.Until;
    }

    public bool MatchesFarmingRevision(long revision) { lock (sync) return revision == farmingRevision; }

    public FarmingHudFrame FarmingHud()
    {
        lock (sync)
        {
            var backend = J.S(settings, "overlay_backend") ?? "auto";
            if (farmingMission is not { } m || !IsFarmingHudCurrent(farmingRevision))
                return new(farmingRevision, 0, null, 0, backend);
            var working = snapshots.Working(m.Owner, m.Identity);
            var snapshot = working.Snapshot;
            var confirmed = !farmingSyncUncertain && working.Pending.Count == 0 &&
                snapshot is { Complete: true, IdentityVerified: true, SourceTimestamp: { } source } &&
                source >= farmingObservedAt && source <= J.Now + 1 && snapshot.ReadAt.ToUnixTimeMilliseconds() >= m.End * 1000;
            var manual = Active!.Manual;
            farmingAwaitingConfirmation = !confirmed;
            // Display confirmed game quantities. Hand-entered counts and pending projections belong on the board.
            var view = new GameView(Catalog, confirmed ? snapshot : null, null, new(), Market);
            var result = view.FarmingHudGoals(manual, confirmed);
            var seconds = Math.Max(1, (int)Math.Ceiling((m.Until - FarmingClock()) / 1000.0));
            return new(farmingRevision, m.Number, result, seconds, backend);
        }
    }
}
