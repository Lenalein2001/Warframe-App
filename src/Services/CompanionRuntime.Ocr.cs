using System.Text.Json.Nodes;
using SkiaSharp;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed record OverlayRequest(string Kind, JsonNode Result, int X, int Y, int Width, int Height, double Unit, int Seconds, bool Above,
    string Backend = "auto", double CoordinateScale = 1, string RewardStyle = "detailed", string FarmingAnchor = "top-right");
public sealed partial class CompanionRuntime
{
    private readonly SemaphoreSlim ocrGate = new(1);
    private JsonNode rewards = new JsonObject();
    private JsonNode RewardResult(string? owner)
    {
        lock (sync) return J.S(rewards, "accountKey") == owner ? rewards.DeepClone() : new JsonObject();
    }
    private JsonNode riven = new JsonObject();
    private long rivenGeneration;
    private string? rivenOwner;
    private (long Session, string? Owner) overlayContext;
    public event Action? ScanContextChanged;
    private void RefreshScanContext()
    {
        var next = (gameSession, playingKey ?? registry.Active);
        if (overlayContext == next) return;
        rewardSampleSession = null;
        overlayContext = next;
        rewardReady?.TrySetResult();
        rewardScreenId = null;
        rewardScanDue = null;
        InvalidateRewardScan();
        rivenGeneration++;
        ScanContextChanged?.Invoke();
    }
    public bool IsScanOverlayCurrent(string kind, JsonNode result, bool requireLatestContent = true)
    {
        if (kind == "kim") return KimScanCurrent(J.S(result, "id"), requireLatestContent ? J.S(result, "earlier") is { Length: > 0 } : null);
        // Settings samples and farming frames have their own presentation lifecycle.
        if (result["scanSession"] == null) return true;
        lock (sync) return J.N(result, "scanSession") == gameSession && J.S(result, "accountKey") == (playingKey ?? registry.Active)
            && J.N(result, "scanGeneration") == (kind == "rewards" ? rewardGeneration : rivenGeneration)
            && (kind != "rewards" || J.B(settings["overlay_enabled"]) &&
                (!J.B(result["ownerSpace"]) || J.B(settings["reward_owner_hints"]) &&
                    J.N(result, "ownerGeneration") == ownerGeneration));
    }
    private (string? Owner, long Generation, long? Session) BeginRivenRead(bool game)
    {
        lock (sync) return (game ? playingKey ?? Active?.Key : Active?.Key, ++rivenGeneration, game ? gameSession : null);
    }
    private bool StoreRiven((string? Owner, long Generation, long? Session) capture, JsonNode result)
    {
        lock (sync)
        {
            if (capture.Generation != rivenGeneration || capture.Session.HasValue &&
                (capture.Session != gameSession || capture.Owner != (playingKey ?? Active?.Key))) return false;
            rivenOwner = capture.Owner;
            result["accountKey"] = capture.Owner;
            result["scanSession"] = capture.Session;
            result["scanGeneration"] = capture.Generation;
            riven = result.DeepClone();
            return true;
        }
    }
    private JsonNode RivenResult(string? owner)
    {
        lock (sync)
        {
            var result = owner == rivenOwner ? riven.DeepClone() : new JsonObject();
            result["accountKey"] = owner;
            return result;
        }
    }
    private long rewardGeneration;
    private long ownerGeneration;
    private CancellationTokenSource? activeRewardRead;

    // Called under sync. Stop waiting on the old capture or OCR process so
    // the next screen can use the scanner. Never run callbacks on the log watcher.
    private void InvalidateRewardScan()
    {
        Interlocked.Increment(ref rewardGeneration);
        ClearOpeningPicks();
        _ = activeRewardRead?.CancelAsync();
    }
    // A reward-label retry must not turn a player's later selection into an owner.
    // Keep only the opening name row and the row below it (to reject stacked picks).
    private sealed record OpeningPicks(SKBitmap Strip, int Cards, double Unit, double Midline, double? BlankAt);
    private OpeningPicks? pendingPicks;
    // A late reward label can fill an empty slot while the opening read is
    // running. Reuse that one read only for the current screen's completion.
    private sealed record OpeningRead(string[]? Hints, string? Status);
    private Task<OpeningRead?>? pendingOwnerHints;
    private void ClearOpeningPicks()
    {
        pendingPicks?.Strip.Dispose();
        pendingPicks = null;
        pendingOwnerHints = null;
    }
    private static OpeningPicks? CopyOpeningPicks(SKBitmap frame, int cards, double unit, double? blankLabelsAt)
    {
        if (cards is < 1 or > 4 || !(unit is >= .4 and <= 6)) return null;
        var midline = frame.Height / 2.0;
        var width = (int)Math.Ceiling(cards * 121 * unit);
        var x = frame.Width / 2;
        var top = (int)Math.Floor(midline - 42 * unit);
        var bottom = (int)Math.Ceiling(midline + 7 * unit) + 1;
        if (width > x || top < 0 || bottom > frame.Height) return null;
        using var band = new SKBitmap();
        var rect = new SKRectI(x - width, top, x + width + frame.Width % 2, bottom);
        if (!frame.ExtractSubset(band, rect) || band.Copy() is not { } strip) return null;
        // Borders can render before either row of text. Only a genuinely
        // empty strip can yield to the first visible frame on the quick retry.
        var blankAt = blankLabelsAt.HasValue && NativeEngine.ClassifyLabel(strip, strip.Info.Rect) == NativeEngine.LabelKind.Uniform
            ? blankLabelsAt : null;
        return new(strip, cards, unit, midline - top, blankAt);
    }
    private string? rewardScreenId;
    private double rewardOpenedAt;
    private double? rewardReadyAt;
    private long? rewardScanDue;
    private long rewardFallbackAt;
    private long rewardRevealUntil;
    private TaskCompletionSource? rewardReady;
    private bool rewardRetryUsed;
    private Task? automaticOcr;
    internal Func<string, CancellationToken, Task<CapturedScreen>>? CaptureRewardFrame { get; set; }
    public event Action<OverlayRequest>? OverlayRequested;
    public event Action<string, JsonNode>? OverlayUpdated;
    public event Action? OverlayHidden;
    public Func<JsonNode>? RegisterHotkeys { get; set; }
    public Func<JsonNode>? HotkeyStatus { get; set; }
    private bool RewardScanPending(long now) => rewardScreenId != null && rewardScanDue <= now;

    private TimeSpan NextGamePollDelay()
    {
        lock (sync)
        {
            if (rewardScreenId == null || rewardScanDue is not { } due) return GamePollInterval;
            // A busy scanner may become free between log writes.
            var remaining = due - Environment.TickCount64;
            var busyDelay = Environment.TickCount64 < rewardRevealUntil ? 60 : 200;
            return TimeSpan.FromMilliseconds(Math.Min(GamePollInterval.TotalMilliseconds, remaining > 0 ? remaining : busyDelay));
        }
    }

    internal bool TryReserveRewardScan(long now, SemaphoreSlim scanner)
    {
        if (!RewardScanPending(now) || !scanner.Wait(0)) return false;
        rewardScanDue = null;
        return true;
    }

    private sealed record RewardReservation(string ScreenId, long Generation, Action RequestPoll);
    private void StartPendingRewardScan(long now, FileChangeWake changes)
    {
        RewardReservation reservation;
        lock (sync)
        {
            if (rewardScreenId == null || !RewardScanPending(now)) return;
            if (!J.B(settings["ocr_enabled"]) || Ocr.Executable == null) { rewardScanDue = null; return; }
            if (!TryReserveRewardScan(now, ocrGate)) return;
            reservation = new(rewardScreenId, rewardGeneration, changes.RequestPoll);
        }
        var scan = ReadRewards(true, stop.Token, null, null, reservation);
        // A previous scan may still be waiting for quotes after releasing the scanner.
        automaticOcr = automaticOcr is { IsCompletedSuccessfully: false } previous ? Task.WhenAll(previous, scan) : scan;
    }
    private GameView PlayingView(out string? player)
    {
        lock (sync)
        {
            player = playingKey;
            return ViewOf(registry.Accounts.FirstOrDefault(a => a.Key == playingKey) ?? Active, false, out _, syncedCountsOnly: true);
        }
    }
    public async Task<JsonNode> ScanRewards(bool automatic, CancellationToken cancellation, string? savedImage = null, double? imageScale = null)
    {
        if (!await ocrGate.WaitAsync(0, cancellation)) return J.Node(new { busy = true, items = Array.Empty<object>(), error = "A scan is already running." });
        return await ReadRewards(automatic, cancellation, savedImage, imageScale);
    }
    private async Task<JsonNode> ReadRewards(bool automatic, CancellationToken caller, string? savedImage, double? imageScale,
        RewardReservation? reservation = null)
    {
        var reservedScreen = reservation?.ScreenId;
        bool currentReservation;
        string? accountKey;
        string? screenId;
        JsonNode? partial;
        SampleSession? sampling;
        long generation, ownerRevision, session, layoutDeadline;
        using var lifetime = automatic && savedImage == null ? CancellationTokenSource.CreateLinkedTokenSource(caller) : null;
        var cancellation = lifetime?.Token ?? caller;
        lock (sync)
        {
            accountKey = playingKey ?? registry.Active; screenId = rewardScreenId; generation = rewardGeneration; session = gameSession;
            ownerRevision = ownerGeneration;
            currentReservation = reservation == null || reservedScreen == screenId && generation == reservation.Generation;
            if (lifetime != null && currentReservation) activeRewardRead = lifetime;
            partial = reservedScreen != null && J.S(rewards, "screenId") == reservedScreen &&
                J.N(rewards, "scanGeneration") == generation && J.A(rewards, "items").Count() < J.N(rewards, "cards")
                ? rewards.DeepClone() : null;
            sampling = reservedScreen != null && partial == null && automatic && savedImage == null ? rewardSampleSession : null;
            layoutDeadline = Math.Max(Environment.TickCount64, automatic ? rewardFallbackAt : 0) + 12000;
        }
        bool Current() => generation == rewardGeneration && session == gameSession && accountKey == (playingKey ?? registry.Active);
        const int quoteMaxAgeMinutes = 15;
        var started = J.D(partial?["t"]) ?? J.Now;
        var quoteRefreshAfter = started - quoteMaxAgeMinutes * 60;
        var scannerHeld = true;
        CapturedScreen? screen = null;
        Task sampleWrite = Task.CompletedTask;
        TaskCompletionSource<OpeningRead?>? openingRead = null;
        try
        {
            if (!currentReservation) return new JsonObject();
            var ocrExecutable = Ocr.Executable ?? throw new InventoryException("Install the optional OCR files in Settings to use screen scanning and overlays.");
            if (partial == null) OverlayHidden?.Invoke();
            var config = GetSettings(); RewardLayout? layout;
            Func<string, CancellationToken, Task<CapturedScreen>> capture = CaptureRewardFrame ??
                (sampling == null ? ScreenCapture.Capture : ScreenCapture.CaptureSampleCandidate);
            bool earlyFrame;
            var emptyFrames = 0;
            double? lastEmpty = null;
            do
            {
                if (generation != Interlocked.Read(ref rewardGeneration)) return new JsonObject();
                Task? ready;
                lock (sync)
                {
                    earlyFrame = automatic && Environment.TickCount64 < rewardFallbackAt;
                    ready = earlyFrame ? rewardReady?.Task : null;
                }
                screen?.Dispose();
                screen = savedImage == null ? await capture(J.S(config, "screenshot_tool") ?? "auto", cancellation) : ScreenCapture.ReadSaved(savedImage);
                layout = NativeEngine.Layout(screen.Bitmap, imageScale ?? Log.Scale);
                if (partial != null && layout?.Cards != J.N(partial, "cards")) return partial;
                if (layout != null || savedImage != null || !automatic || Environment.TickCount64 >= layoutDeadline) break;
                if (!OperatingSystem.IsWindows() || screen.ForegroundGame) lastEmpty = J.Now;
                // Cover the reveal before backing off. A ready marker wakes
                // the capture loop and starts a fresh burst after a long intro.
                var interval = ++emptyFrames switch
                {
                    <= 4 => 90,
                    <= 6 => 250,
                    _ => earlyFrame ? 500 : 250
                };
                var delay = Task.Delay(interval, cancellation);
                if (ready != null)
                {
                    if (await Task.WhenAny(ready, delay) == ready) emptyFrames = 0;
                }
                else await delay;
                cancellation.ThrowIfCancellationRequested();
            } while (true);
            if (generation != Interlocked.Read(ref rewardGeneration)) return new JsonObject();
            var capturedAt = J.Now;
            // The first ready marker can arrive in the same log poll as an older
            // open marker, before we see even one empty frame. Never restart this
            // window on duplicate ready lines, label retries or a late fallback.
            bool openingPicks;
            lock (sync)
            {
                var age = capturedAt - rewardOpenedAt;
                var newlyVisible = capturedAt - lastEmpty is >= 0 and <= .75;
                var fresh = rewardReadyAt is { } readyAt ? capturedAt - readyAt is >= -0.5 and <= 1.5 :
                    age <= 1.5 || newlyVisible;
                openingPicks = reservedScreen != null && !rewardRetryUsed && partial == null &&
                    age >= -0.5 && (age <= 6 || newlyVisible && rewardReadyAt.HasValue) &&
                    fresh && (!OperatingSystem.IsWindows() || screen.ForegroundGame);
            }
            var view = PlayingView(out var player);
            var goals = view.RewardGoalIds(player);
            var names = view.Catalog.Relics.Values.SelectMany(r => r.Rewards.Values).GroupBy(r => r.Name).Select(g => g.First()).ToDictionary(r => r.Name);
            var matcher = new RewardMatcher(names.Keys);
            var market = view.Market;
            var items = new List<JsonNode>(); var text = new List<string>(); var cards = layout?.Cards ?? 4; var unit = layout?.Unit ?? Math.Min(screen.Bitmap.Width / 1920.0, screen.Bitmap.Height / 1080.0) * (imageScale ?? Log.Scale ?? 1);
            if (layout == null && automatic) throw new InventoryException("Reward cards did not become visible before the read timed out.");
            var rectangles = new SKRectI[cards];
            for (var slot = 0; slot < cards; slot++)
            {
                var width = layout == null ? screen.Bitmap.Width * .86 / 4 : 242 * unit;
                var left = screen.Bitmap.Width / 2.0 - cards * width / 2 + slot * width;
                rectangles[slot] = new SKRectI((int)left, (int)(layout == null ? screen.Bitmap.Height * .27 : screen.Bitmap.Height / 2.0 - 150 * unit), (int)(left + width), (int)(layout == null ? screen.Bitmap.Height * .56 : screen.Bitmap.Height / 2.0 - 78 * unit));
            }
            bool RetryLabels(bool blankLabels = false)
            {
                lock (sync)
                {
                    if (!Current() || reservedScreen == null || reservedScreen != rewardScreenId || rewardRetryUsed) return false;
                    rewardRetryUsed = true;
                    if (cards > 1 && openingPicks && ownerRevision == ownerGeneration && playingKey != null && J.B(settings["ocr_enabled"]) && J.B(config["reward_owner_hints"]) &&
                        J.B(config["overlay_enabled"]) && J.B(settings["reward_owner_hints"]) && J.B(settings["overlay_enabled"]))
                        pendingPicks = CopyOpeningPicks(screen.Bitmap, cards, unit, blankLabels ? capturedAt : null);
                    var now = Environment.TickCount64;
                    rewardScanDue = rewardFallbackAt > now ? Math.Min(now + 200, rewardFallbackAt) : now + 200;
                    reservation?.RequestPoll();
                    return true;
                }
            }
            var scan = layout == null ? null :
                await RewardOcr.ReadCards(screen.Bitmap, rectangles, matcher, ocrExecutable, cancellation);
            var engine = scan?.Engine ?? "Tesseract";
            if (generation != Interlocked.Read(ref rewardGeneration)) return new JsonObject();
            // During the reveal, another read of the same blank crop cannot
            // recover a late label. Release the scanner and request a new frame.
            if (scan is { HasBlank: true } && RetryLabels(scan.Rows.All(row => row.Length == 0))) return new JsonObject();
            var matches = scan == null ? null :
                await RewardOcr.ResolveCards(screen.Bitmap, rectangles, scan, matcher, ocrExecutable, text, cancellation);
            for (var slot = 0; slot < cards; slot++)
            {
                if (generation != Interlocked.Read(ref rewardGeneration)) return new JsonObject();
                (string? Name, double Score) best;
                if (matches == null)
                {
                    var reads = await RewardOcr.ReadRegion(screen.Bitmap, rectangles[slot], ocrExecutable, cancellation);
                    text.AddRange(reads);
                    var region = matcher.MatchRow(reads);
                    if (region.NeedsCrop) continue;
                    best = region.Best;
                }
                else best = matches[slot];
                if (best.Name == null || best.Score < .9 && items.Any(i => J.S(i, "name") == best.Name)) continue;
                var reward = names[best.Name]; var uid = view.Catalog.Aliases.GetValueOrDefault(reward.Uid) ?? reward.Uid; var part = view.Catalog.Parts.GetValueOrDefault(uid); var slug = market.Slug(uid, reward.Slug, reward.Name);
                var (have, needed) = view.RewardCardBalance(reward.Uid, uid, part);
                items.Add(J.Node(new { name = reward.Name, uid, inventoryUid = reward.Uid, score = best.Score, slug, have, needed, perSet = view.PerSet(part),
                    frameOwned = view.RewardFrameOwned(part, player),
                    lastPart = needed == 1 && view.RewardCompletesSet(part, player),
                    goal = goals.Contains(uid), vaulted = part?.Vaulted, ducats = market.Item(slug)?.Ducats,
                    price = market.Price(slug, maxMinutes: quoteMaxAgeMinutes)?.Sell, slot = layout == null ? (int?)null : slot }));
            }
            string? Best() => items.Where(i => J.N(i, "price") > 0).OrderByDescending(i => J.N(i, "price")).Select(i => J.S(i, "name")).FirstOrDefault();
            var result = J.Node(new { accountKey, t = started, screenId, items, best = Best(), engine, ocr = string.Join('\n', text), error = items.Count == 0 ? "No reward names could be read." : layout == null ? "Unconfirmed screen: these names are not recorded in history." : null, cards = layout?.Cards, scale = layout?.Scale });
            var record = savedImage == null && layout != null && items.Count > 0;
            lock (sync)
            {
                if (!Current()) return new JsonObject();
                // Borders can precede text even after the ready event. Give the
                // labels one quick retry without holding the scanner or waiting
                // for another log write. The normal fallback stays bounded.
                var uncertain = items.Count == 0 || items.Any(item => J.D(item["score"]) < .9);
                if ((items.Count < cards || uncertain) && RetryLabels()) return new JsonObject();
                // After a fresh frame, show confident cards in their original
                // slots. A single unreadable slot must not hide the rest for 6s.
                if (earlyFrame && (uncertain || items.Count < cards))
                {
                    rewardScanDue = rewardFallbackAt;
                    reservation?.RequestPoll();
                    if (uncertain) return new JsonObject();
                }
                if (partial != null)
                {
                    // A late ready event or the one fallback may fill gaps, but
                    // never replace good slots with a poorer or conflicting read.
                    var previous = J.A(partial, "items").ToArray();
                    if (uncertain || items.Count <= previous.Length ||
                        previous.Any(old => !items.Any(item => J.N(item, "slot") == J.N(old, "slot") && J.S(item, "uid") == J.S(old, "uid"))))
                        return rewards.DeepClone();
                }
                result["scanSession"] = session;
                result["scanGeneration"] = generation;
                rewards = result.DeepClone();
                if (automatic && items.Count == 0) Event("Automatic reward scan found no readable reward names.", "error");
                if (record) History.Record(result, accountKey);
            }
            if (record && generation == Interlocked.Read(ref rewardGeneration))
            {
                string? localAlias = null;
                string[]? ownerHints = null;
                var showOwners = reservedScreen != null && J.B(config["reward_owner_hints"]);
                var checkingOwners = false;
                bool SameScan() => Current() && J.D(rewards["t"]) == started && J.A(rewards, "items").Count() == items.Count;
                OpeningPicks? savedPicks = null;
                Task<OpeningRead?>? priorRead = null;
                string? ownerStatus = null;
                lock (sync)
                {
                    if (reservedScreen != null && reservedScreen == rewardScreenId && SameScan())
                    {
                        savedPicks = pendingPicks;
                        pendingPicks = null;
                        if (partial != null) priorRead = pendingOwnerHints;
                        pendingOwnerHints = null;
                    }
                }
                using var openingStrip = savedPicks?.Strip;
                var firstVisible = savedPicks?.BlankAt is { } blankAt && capturedAt - blankAt is >= 0 and <= .6 &&
                    savedPicks.Cards == cards && (!OperatingSystem.IsWindows() || screen.ForegroundGame);
                var haveOpening = openingPicks || savedPicks?.Cards == cards || priorRead != null;
                // Attach squad aliases only to the transient overlay, never to
                // history, API results, notifications or later reward screens.
                JsonNode Display()
                {
                    var display = result.DeepClone();
                    display["highlight"] = J.S(config, "reward_highlight");
                    bool includeOwners;
                    lock (sync) includeOwners = showOwners && ownerRevision == ownerGeneration && J.B(settings["reward_owner_hints"]);
                    if (includeOwners)
                    {
                        // The first physical card belongs to the local player,
                        // even if the opening picks were already gone.
                        display["ownerSpace"] = true;
                        display["ownerGeneration"] = ownerRevision;
                        if (cards == 1) return display;
                        display["checkingOwners"] = checkingOwners;
                        if (ownerHints != null) display["ownerHints"] = J.Array(ownerHints);
                        else if (ownerStatus != null) display["ownerStatus"] = ownerStatus;
                        else if (items.Count < cards) display["ownerStatus"] = "incomplete";
                        else if (!haveOpening) display["ownerStatus"] = "missed";
                        else if (string.IsNullOrWhiteSpace(localAlias)) display["ownerStatus"] = "player";
                    }
                    return display;
                }
                if (J.B(config["overlay_enabled"]))
                {
                    if (showOwners && cards > 1 && haveOpening &&
                        OverlayRequested != null && OverlayUpdated != null)
                    {
                        lock (sync)
                            if (SameScan() && ownerRevision == ownerGeneration && reservedScreen == rewardScreenId && playingKey != null &&
                                J.B(settings["reward_owner_hints"]))
                            {
                                localAlias = GameLog.PlayerName(registry.Accounts.FirstOrDefault(a => a.Key == playingKey)?.Name);
                                if (earlyFrame && items.Count < cards && !string.IsNullOrWhiteSpace(localAlias))
                                {
                                    if (priorRead == null)
                                        openingRead = new(TaskCreationOptions.RunContinuationsAsynchronously);
                                    pendingOwnerHints = priorRead ?? openingRead?.Task;
                                }
                            }
                        checkingOwners = !string.IsNullOrWhiteSpace(localAlias);
                    }
                    if (partial != null) OverlayUpdated?.Invoke("rewards", Display());
                    else OverlayRequested?.Invoke(new("rewards", Display(), screen.X, screen.Y, screen.Bitmap.Width, screen.Bitmap.Height, unit, (int)J.N(config, "overlay_seconds", 15), J.S(config, "overlay_position") == "above", J.S(config, "overlay_backend") ?? "auto", screen.CoordinateScale, J.S(config, "reward_overlay_style") ?? "detailed"));
                }
                scannerHeld = false;
                ocrGate.Release();
                if (partial == null && J.B(config["notify"]) && generation == Interlocked.Read(ref rewardGeneration))
                    Notify("reward:" + started, "Relic rewards", string.Join(" · ", items.Select(i => J.S(i, "name") + (J.Get(i, "price") != null ? " " + J.N(i, "price") + "p" : ""))));

                if (checkingOwners && localAlias != null && ownerRevision == Interlocked.Read(ref ownerGeneration))
                {
                    string[]? namesBySlot;
                    if (priorRead != null)
                    {
                        var prior = await priorRead.WaitAsync(cancellation);
                        namesBySlot = prior?.Hints;
                        ownerStatus = prior?.Status;
                    }
                    else
                    {
                        try
                        {
                            namesBySlot = await RewardOcr.ReadOwners(firstVisible ? screen.Bitmap : openingStrip ?? screen.Bitmap,
                                cards, firstVisible ? unit : savedPicks?.Unit ?? unit, localAlias, ocrExecutable, cancellation,
                                firstVisible ? null : savedPicks?.Midline, reason => ownerStatus = reason);
                        }
                        catch (Exception e) when (NativeEngineFailure(e))
                        {
                            // Keep the reward cards and prices. Never guess a name without its checks.
                            namesBySlot = null;
                            ownerStatus = "reader";
                            Event("Relic owner detection needs a matching native library. Reinstall the latest companion.", "error");
                        }
                        openingRead?.TrySetResult(new(namesBySlot, ownerStatus));
                    }
                    lock (sync) if (!SameScan()) return new JsonObject();
                    // Verify the whole opening row, but expose a name only for
                    // a displayed card. Never compress holes in the slot array.
                    if (items.Count == cards) ownerHints = namesBySlot;
                    else if (namesBySlot?.Length == cards)
                    {
                        ownerHints = new string[cards];
                        Array.Fill(ownerHints, "");
                        foreach (var item in items)
                        {
                            var slot = (int)J.N(item, "slot", -1);
                            if (slot >= 0 && slot < cards) ownerHints[slot] = namesBySlot[slot];
                        }
                    }
                    checkingOwners = false;
                    OverlayUpdated?.Invoke("rewards", Display());
                }
                // Encode optional samples alongside price refreshes. The writer
                // owns the bitmap until encoding completes, even on cancellation.
                sampleWrite = SaveAndDisposeRewardFrame(sampling, screen, cards, unit, reservedScreen);
                screen = null;
                var pending = items.Where(item => market.Item(J.S(item, "slug")) != null &&
                    (market.Price(J.S(item, "slug"), false) is not { } quote || quote.T < quoteRefreshAfter ||
                        quote.Sell != J.Get(item, "price")?.GetValue<long>())).ToList();
                for (var attempt = 0; attempt < 8 && !Offline && pending.Count > 0; attempt++)
                {
                    lock (sync) if (!SameScan()) break;
                    await Task.Delay(400, cancellation);
                    var changed = false;
                    pending.RemoveAll(item =>
                    {
                        if (market.Price(J.S(item, "slug"), false) is not { } quote || quote.T < quoteRefreshAfter) return false;
                        if (J.Get(item, "price")?.GetValue<long>() != quote.Sell)
                        {
                            item["price"] = quote.Sell;
                            changed = true;
                        }
                        return true;
                    });
                    if (!changed) continue;
                    result["items"] = J.Array(items); result["best"] = Best();
                    lock (sync)
                    {
                        if (!SameScan()) break;
                        History.Record(result, accountKey);
                        rewards = result.DeepClone();
                    }
                    OverlayUpdated?.Invoke("rewards", Display());
                }
            }
            else if (screen != null && layout != null && items.Count == 0)
            {
                sampleWrite = SaveAndDisposeRewardFrame(sampling, screen, cards, unit, reservedScreen);
                screen = null;
            }
            lock (sync) return Current() ? result : new JsonObject();
        }
        catch (OperationCanceledException) when (!caller.IsCancellationRequested && cancellation.IsCancellationRequested)
        {
            return new JsonObject();
        }
        catch (Exception e) when (!caller.IsCancellationRequested && e is IOException or InventoryException or OperationCanceledException or System.ComponentModel.Win32Exception or UnauthorizedAccessException)
        {
            var message = e is InventoryException ? e.Message : "Screen capture/OCR failed or timed out.";
            var error = J.Node(new { accountKey, t = J.Now, items = Array.Empty<object>(), error = message });
            lock (sync)
            {
                if (!Current()) return new JsonObject();
                if (partial != null && scannerHeld) return rewards.DeepClone();
                if (!scannerHeld)
                {
                    if (J.D(rewards["t"]) != started) return new JsonObject();
                    Event("Reward prices could not be updated.", "error");
                    return rewards.DeepClone();
                }
                rewards = error;
                if (automatic) Event("Automatic reward scan: " + message, "error");
            }
            return error.DeepClone();
        }
        finally
        {
            openingRead?.TrySetResult(null);
            if (lifetime != null)
            {
                lock (sync) if (activeRewardRead == lifetime) activeRewardRead = null;
            }
            screen?.Dispose();
            if (scannerHeld) ocrGate.Release();
            await sampleWrite;
        }
    }
    public async Task<JsonNode> ScanRiven(CancellationToken cancellation, string? savedImage = null, double? imageScale = null)
    {
        var capture = BeginRivenRead(savedImage == null);
        await ocrGate.WaitAsync(cancellation);
        var scannerHeld = true;
        try
        {
            var ocrExecutable = Ocr.Executable ?? throw new InventoryException("Install the optional OCR files in Settings to use screen scanning and overlays.");
            OverlayHidden?.Invoke(); var config = GetSettings(); using var frame = savedImage == null ? await ScreenCapture.Capture(J.S(config, "screenshot_tool") ?? "auto", cancellation) : ScreenCapture.ReadSaved(savedImage);
            var unit = Math.Min(frame.Bitmap.Width / 1920.0, frame.Bitmap.Height / 1080.0) * (imageScale ?? Log.Scale ?? 1); var cx = frame.Bitmap.Width / 2.0; var cy = frame.Bitmap.Height / 2.0;
            var crops = new[] { new SKRectI((int)(cx - 150 * unit), (int)(cy + 70 * unit), (int)(cx + 150 * unit), (int)(cy + 285 * unit)), new SKRectI(0, 0, frame.Bitmap.Width, frame.Bitmap.Height) };
            ParsedRiven best = new(null, []); var raw = "";
            foreach (var crop in crops)
            {
                foreach (var variant in new[] { 0, 1 }) { var text = await ScreenCapture.Text(frame.Bitmap, crop, 6, variant, cancellation, ocrExecutable); var read = OcrReader.ParseRiven(text, Catalog.Items.Values.Where(i => i.Disposition > 0).Select(i => i.Name)); if (read.Weapon != null && (best.Weapon == null || read.Stats.Length > best.Stats.Length)) { best = read; raw = text; } }
                if (best.Weapon != null && best.Stats.Length >= 2) break;
            }
            if (best.Weapon == null || best.Stats.Length == 0) throw new InventoryException("No weapon and riven stats could be read. Keep the card fully visible.");
            var weapon = RivenService.Weapon(Catalog, best.Weapon); var (pos, neg, unread) = RivenService.Infer(weapon, best.Stats);
            var graded = best.Stats.Select(s => RivenService.Roll(weapon, s.Stat, s.Value, pos, neg, s.Negative)).OfType<GradedStat>().ToArray();
            var result = J.Node(new { t = J.Now, weapon = weapon.Name, image = Catalog.ImageUrl(weapon.Image), positives = pos, negatives = neg, unread, stats = graded,
                overall = graded.Length > 0 && graded.All(g => !g.OutOfRange && !g.SignConflict) ? RivenService.Grade(graded.Average(g => g.Deviation)) : null, traded = Rivens.Traded(weapon.Name), market = (object?)null, marketError = Offline ? "Listings unavailable offline." : null, ocr = raw, error = (string?)null });
            if (!StoreRiven(capture, result)) return new JsonObject();
            if (savedImage == null && J.B(config["riven_overlay_enabled"])) OverlayRequested?.Invoke(new("riven", result.DeepClone(), frame.X, frame.Y, frame.Bitmap.Width, frame.Bitmap.Height, unit, (int)J.N(config, "riven_overlay_seconds", 20), false, J.S(config, "overlay_backend") ?? "auto", frame.CoordinateScale));
            scannerHeld = false;
            ocrGate.Release();
            if (!Offline)
            {
                try { result["market"] = await Market.RivenListings(weapon, graded.Where(g => !g.Negative).Select(g => g.Stat), cancellation); }
                catch (Exception e) when (!cancellation.IsCancellationRequested && e is IOException or HttpRequestException or TaskCanceledException) { result["marketError"] = "Riven listings are unavailable."; }
                if (!StoreRiven(capture, result)) return new JsonObject();
                OverlayUpdated?.Invoke("riven", result.DeepClone());
            }
            return result;
        }
        catch (Exception e) when (!cancellation.IsCancellationRequested && e is IOException or InventoryException or TaskCanceledException)
        { var error = J.Node(new { t = J.Now, stats = Array.Empty<object>(), error = e is InventoryException ? e.Message : "Screen capture/OCR failed or timed out." }); return StoreRiven(capture, error) ? error : new JsonObject(); }
        finally { if (scannerHeld) ocrGate.Release(); }
    }
    private async Task TestOverlay(CancellationToken cancellation)
    {
        if (!Desktop || OverlayRequested == null) throw new InventoryException("Open the desktop app to show an overlay.");
        var config = GetSettings();
        using var screen = await ScreenCapture.Capture(J.S(config, "screenshot_tool") ?? "auto", cancellation);
        var result = J.Node(new { cards = 4, best = "Ash Prime Systems Blueprint", items = new[] {
            new { slot = 0, name = "Ash Prime Systems Blueprint", price = 25, ducats = 65, have = 0, needed = 1, perSet = 1 },
            new { slot = 1, name = "Citrine Prime Blueprint", price = 4, ducats = 100, have = 2, needed = 0, perSet = 1 },
            new { slot = 2, name = "Forma Blueprint", price = 0, ducats = 0, have = 3, needed = 0, perSet = 0 },
            new { slot = 3, name = "Dual Zoren Prime Handle", price = 6, ducats = 45, have = 1, needed = 1, perSet = 2 }
        } });
        result["highlight"] = J.S(config, "reward_highlight");
        result["items"]![0]!["goal"] = true;
        result["items"]![0]!["lastPart"] = true;
        result["items"]![1]!["frameOwned"] = true;
        result["items"]![3]!["vaulted"] = true;
        if (J.B(config["reward_owner_hints"])) result["ownerHints"] = J.Array(new[] { "You", "Ember", "Lotus", "Frost" });
        OverlayRequested.Invoke(new("rewards", result, screen.X, screen.Y, screen.Bitmap.Width, screen.Bitmap.Height, Math.Min(screen.Bitmap.Width / 1920.0, screen.Bitmap.Height / 1080.0) * (Log.Scale ?? 1), 15, J.S(config, "overlay_position") == "above", J.S(config, "overlay_backend") ?? "auto", screen.CoordinateScale, J.S(config, "reward_overlay_style") ?? "detailed"));
    }
}
