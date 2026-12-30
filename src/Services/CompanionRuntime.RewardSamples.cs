using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed partial class CompanionRuntime
{
    // Never persist consent or carry it over to another account or game session.
    private sealed class SampleSession(bool namesOnly)
    {
        public bool NamesOnly { get; } = namesOnly;
    }
    private SampleSession? rewardSampleSession;

    private JsonNode RewardSampleStatus(JsonNode? request = null, bool namesOnly = false)
    {
        if (!Desktop || !OperatingSystem.IsWindows())
            throw new InventoryException("Reward samples are available in the Windows desktop app.");
        var start = false;
        if (request != null)
        {
            if (request is not JsonObject fields || fields["enabled"] is not JsonValue flag ||
                !flag.TryGetValue<bool>(out start))
                throw new InventoryException("Choose whether to save reward samples.");
            // Cancel before waiting for a writer to release the folder lock.
            if (!start) lock (sync)
                if (rewardSampleSession?.NamesOnly == namesOnly) rewardSampleSession = null;
        }
        var count = RewardSampleStore.Count(DataDirectory, namesOnly);
        var limit = namesOnly ? RewardSampleStore.NameLimit : RewardSampleStore.Limit;
        var readerReady = Ocr.Executable != null;
        lock (sync)
        {
            var ready = readerReady && playingKey != null && playingKey == Active?.Key && J.B(settings["ocr_enabled"]);
            if (!ready || (rewardSampleSession?.NamesOnly == namesOnly && (count < 0 || count >= limit)))
                rewardSampleSession = null;
            var busy = rewardSampleSession != null && rewardSampleSession.NamesOnly != namesOnly;
            if (start)
            {
                if (!readerReady) throw new InventoryException("Install OCR first.");
                if (!ready || J.S(request, "accountKey") != playingKey)
                    throw new InventoryException("Select your in-game account and turn on automatic reward reading first.");
                if (count < 0) throw new InventoryException("Can't access the reward sample folder.");
                if (count >= limit) throw new InventoryException("The reward sample folder is full.");
                if (busy) throw new InventoryException("Stop the other sample collection first.");
                rewardSampleSession ??= new SampleSession(namesOnly);
            }
            return J.Node(new { enabled = rewardSampleSession?.NamesOnly == namesOnly, ready, readerReady, count, limit, busy,
                accountKey = ready ? playingKey : null,
                path = Path.Combine(DataDirectory, RewardSampleStore.Folder(namesOnly)) });
        }
    }

    private async Task SaveAndDisposeRewardFrame(SampleSession? sampling, CapturedScreen frame, int cards, double unit, string? screenId)
    {
        using var owned = frame;
        if (sampling == null || !frame.ForegroundGame || !frame.UnobstructedGame) return;
        await Task.Run(() =>
        {
            bool Current()
            {
                lock (sync) return sampling == rewardSampleSession && screenId == rewardScreenId &&
                    playingKey != null && playingKey == Active?.Key && J.B(settings["ocr_enabled"]);
            }
            if (!Current()) return;
            RewardSampleStore.Save(DataDirectory, frame.Bitmap, cards, unit, Current, sampling.NamesOnly);
            var count = RewardSampleStore.Count(DataDirectory, sampling.NamesOnly);
            if (count < 0 || count >= (sampling.NamesOnly ? RewardSampleStore.NameLimit : RewardSampleStore.Limit))
                lock (sync) if (sampling == rewardSampleSession) rewardSampleSession = null;
        });
    }
}
