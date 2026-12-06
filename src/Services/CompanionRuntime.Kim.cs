using System.Text.Json.Nodes;
using System.Security.Cryptography;
using System.Text;
using SkiaSharp;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed partial class CompanionRuntime
{
    internal sealed record KimContext(int Pid, long Session, string? Owner);
    internal sealed record KimObservation(int X, int Y, int Width, int Height, SKRectI Pane, ulong Pixels);
    // Keep only hashes for the displayed menu. Hover styles and a blinking caret
    // can produce several distinct images of exactly the same conversation.
    internal sealed class KimVisibleMenu(KimObservation first, KimScreenshot.Line[] rows)
    {
        private readonly byte[] wording = Wording(rows);
        private readonly Queue<KimObservation> alternates = new();

        private static byte[] Wording(KimScreenshot.Line[] lines)
        {
            // Retain order, speaker context, punctuation and reply boundaries.
            // Ignore isolated cursor marks before the choices and OCR coordinates.
            var text = new StringBuilder();
            bool inReplies = false;
            foreach (var line in lines)
            {
                inReplies |= line.Bullet.HasValue;
                var value = line.Text.Trim();
                if (!inReplies && value is "" or ">" or "|" or "_" or "-") continue;
                text.Append(line.Bullet.HasValue ? 'R' : 'T').Append(value.Length).Append('/').Append(value);
            }
            return SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString()));
        }

        internal async Task<KimObservation> Resolve(KimObservation frame, bool confirmingChange,
            Func<Task<KimScreenshot.Line[]?>> reread)
        {
            if (frame == first || alternates.Contains(frame)) return first;
            if (!confirmingChange || frame.X != first.X || frame.Y != first.Y || frame.Width != first.Width ||
                frame.Height != first.Height) return frame;
            // Mouse movement can also shift the detected edges within the
            // same game window. Always read the current pane to verify it.
            var read = await reread();
            if (read == null || !Wording(read).AsSpan().SequenceEqual(wording)) return frame;
            if (alternates.Count == 4) alternates.Dequeue();
            alternates.Enqueue(frame);
            return first;
        }
    }
    internal sealed record KimScan(KimContext Context, KimObservation Frame, KimScreenshot.Line[] Lines, string Id, long Issued, bool Presented = false, bool Enriched = false)
    {
        internal bool Matches(string? id, KimContext? context, bool? enriched) =>
            Id == id && Context == context && (!enriched.HasValue || enriched == Enriched);
    }
    private KimScan? kimScan;
    private Task? kimWatcher;
    private volatile string kimLastRead = "waiting";
    internal event Action<JsonNode>? KimMenuObserved;

    private KimContext? KimTarget()
    {
        lock (sync) return KimMenuObserved != null && J.B(settings["kim_overlay_enabled"]) && GameProcess is { } pid
            ? new(pid, gameSession, playingKey ?? registry.Active) : null;
    }

    internal sealed class KimCaptureState
    {
        private KimObservation? last;
        private int attempts;
        private bool started;
        private bool waitForStableFrame;
        internal bool HasPane => last != null;
        internal bool ConfirmingChange { get; private set; }
        internal (bool Changed, bool Ready) Observe(KimObservation? next, bool hintVisibleInGame = false, bool confirmingRead = false)
        {
            if (next != last)
            {
                if (!confirmingRead && hintVisibleInGame && last != null && !ConfirmingChange)
                {
                    ConfirmingChange = true;
                    return (false, false);
                }
                ConfirmingChange = false;
                last = next;
                started = false;
                attempts = 0;
                // Start immediately on a new menu. If it moved during OCR,
                // wait for two equal frames before spending another OCR pass.
                waitForStableFrame = next != null && (waitForStableFrame || confirmingRead);
                return (true, next != null && !waitForStableFrame);
            }
            waitForStableFrame = false;
            ConfirmingChange = false;
            return (false, next != null && !started);
        }
        internal void Started() { started = true; attempts++; }
        internal bool RetryRead()
        {
            if (!started || attempts >= 2) return false;
            started = false;
            return true;
        }
    }

    private void ClearKimScan()
    {
        string id;
        lock (sync)
        {
            if (kimScan == null) return;
            id = kimScan.Id;
            kimScan = null;
        }
        ScanContextChanged?.Invoke();
        KimMenuObserved?.Invoke(J.Node(new { kind = "kim-menu-closed", id }));
    }

    private async Task<KimScreenshot.Line[]?> RecheckKim(string id, SKBitmap bitmap, SKRectI pane, string executable)
    {
        if (!ocrGate.Wait(0)) return null;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        timeout.CancelAfter(1200);
        try
        {
            var read = KimMenuFrame.ReadChat(bitmap, pane, executable, timeout.Token);
            while (!read.IsCompleted && !timeout.IsCancellationRequested)
            {
                await Task.WhenAny(read, Task.Delay(100, timeout.Token));
                if (!KimScanCurrent(id))
                {
                    timeout.Cancel();
                    ClearKimScan();
                    break;
                }
            }
            var lines = await read;
            return timeout.IsCancellationRequested ? null : lines;
        }
        catch (OperationCanceledException) when (!stop.IsCancellationRequested) { return null; }
        finally { ocrGate.Release(); }
    }

    private async Task WatchKim()
    {
        var state = new KimCaptureState();
        KimContext? context = null;
        string? previousMenu = null;
        long sequence = 0;
        KimScreenshot.Line[]? lines = null;
        KimVisibleMenu? visibleMenu = null;
        string? executable = null;
        long nextOcrCheck = 0;
        while (!stop.IsCancellationRequested)
        {
            var target = KimTarget();
            var now = Environment.TickCount64;
            if (target != null && now >= nextOcrCheck)
            {
                executable = Ocr.Executable;
                nextOcrCheck = now + 4000;
            }
            if (executable == null) target = null;
            if (context != target)
            {
                kimLastRead = "waiting";
                if (context != null) KimMenuObserved?.Invoke(J.Node(new { kind = "kim-reset", sequence = ++sequence }));
                context = target;
                previousMenu = null;
                visibleMenu = null;
                state.Observe(null);
                lines = null;
                ClearKimScan();
            }
            try
            {
                // Use the cheap thumbnail to discover a chat. Once tracking
                // one, a low-resolution miss must not veto a full-size read.
                using var probe = target == null || state.HasPane ? null : ScreenCapture.CaptureForegroundGame(target.Pid, downsampleBy: 4);
                using var capture = target != null && (state.HasPane || probe != null && KimMenuFrame.Find(probe.Bitmap) != null)
                    ? ScreenCapture.CaptureForegroundGame(target.Pid) : null;
                var pane = capture == null ? null : KimMenuFrame.Find(capture.Bitmap);
                var observation = capture != null && pane is { } bounds ? new KimObservation(
                    capture.X, capture.Y, capture.Bitmap.Width, capture.Bitmap.Height, bounds, KimMenuFrame.Signature(capture.Bitmap, bounds)) : null;
                string? presented;
                lock (sync) presented = kimScan is { Presented: true } hint ? hint.Id : null;
                KimScreenshot.Line[]? reread = null;
                if (presented != null && visibleMenu != null && observation != null && capture != null && executable != null)
                {
                    observation = await visibleMenu.Resolve(observation, state.ConfirmingChange,
                        async () => reread = await RecheckKim(presented, capture.Bitmap, observation.Pane, executable));
                    if (!KimScanCurrent(presented))
                    {
                        observation = null;
                        presented = null;
                        reread = null;
                    }
                }
                var (changed, ready) = state.Observe(observation, presented != null && target != null &&
                    (capture != null || ScreenCapture.ForegroundGameWindow(target.Pid) != 0), confirmingRead: lines != null);
                if (observation == null && !state.ConfirmingChange) previousMenu = null;
                // A player can pick a reply during the recheck. Sample again
                // immediately; only the image actually read was remembered.
                if (reread != null && !changed && !ready) continue;
                if (changed)
                {
                    if (lines != null) kimLastRead = "changed";
                    lines = null;
                    visibleMenu = null;
                    ClearKimScan();
                }
                if (target != null && observation != null && lines != null)
                {
                    var read = lines;
                    lines = null;
                    // Confirm the same pane again after OCR. A reply can be selected
                    // while the external OCR process is still reading the old frame.
                    if (target == KimTarget() && ScreenCapture.ForegroundGameWindow(target.Pid) != 0 && read.Any(line => line.Bullet.HasValue))
                    {
                        var id = Guid.NewGuid().ToString("N");
                        kimLastRead = "read";
                        visibleMenu = new(observation, read);
                        lock (sync) kimScan = new(target, observation, read, id, Environment.TickCount64);
                        KimMenuObserved?.Invoke(J.Node(new { kind = "kim-menu", id, previous = previousMenu, sequence = ++sequence }));
                        previousMenu = id;
                    }
                    else if (!read.Any(line => line.Bullet.HasValue))
                    {
                        kimLastRead = "no-replies";
                        state.RetryRead();
                    }
                }
                else if (ready && reread != null)
                {
                    // This was different dialogue. Confirm the already-read frame
                    // on the next capture, exactly like an initial menu.
                    state.Started();
                    lines = reread;
                    continue;
                }
                else if (ready && capture != null && pane is { } crop && executable != null && ocrGate.Wait(0))
                {
                    state.Started();
                    kimLastRead = "reading";
                    try
                    {
                        lines = await KimMenuFrame.ReadChat(capture.Bitmap, crop, executable, stop.Token);
                    }
                    finally { ocrGate.Release(); }
                    // Recheck the foreground and current pixels immediately after OCR.
                    continue;
                }
                else if (observation != null)
                {
                    // A partial OCR read can contain bullets yet match no complete
                    // menu. Try that stable frame once more after the client timeout.
                    lock (sync)
                    {
                        if (kimScan is { Presented: false } pending && now - pending.Issued > 6000)
                            state.RetryRead();
                    }
                }
            }
            catch (Exception e) when (e is InventoryException or IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
            {
                lines = null;
                previousMenu = null;
                visibleMenu = null;
                kimLastRead = "ocr-error";
                state.Observe(null);
                ClearKimScan();
                await Task.Delay(TimeSpan.FromSeconds(2), stop.Token);
            }
            await Task.Delay(state.ConfirmingChange ? 90 : target == null ? 1200 : 550, stop.Token);
        }
    }

    private bool KimScanCurrent(string? id, bool? enriched = null)
    {
        lock (sync) return kimScan is { } scan && scan.Matches(id, KimTarget(), enriched) &&
            ScreenCapture.ForegroundGameWindow(scan.Context.Pid) != 0;
    }

    private JsonNode KimMenu(string? id)
    {
        lock (sync)
        {
            if (kimScan is not { Presented: false } scan || Environment.TickCount64 - scan.Issued > 6000 ||
                !KimScanCurrent(id)) return new JsonArray();
            kimScan = scan with { Lines = [] };
            return J.Node(scan.Lines);
        }
    }

    private void PresentKimHint(JsonNode result)
    {
        if (result is not JsonObject fields || J.S(result, "id") is not { } id ||
            J.S(result, "contact") is not { Length: <= 48 } || J.Get(result, "replies") is not JsonArray { Count: >= 1 and <= 12 } replies ||
            J.S(result, "rule") is { Length: > 4000 } || J.S(result, "earlier") is { Length: > 3000 } || J.S(result, "otherwise") is { Length: > 1100 } ||
            replies.Any(reply => J.N(reply, "number") is < 1 or > 12 || J.S(reply, "text") is not { Length: <= 1000 })) return;

        KimScan scan;
        var enrich = J.S(result, "earlier") is { Length: > 0 };
        string backend;
        lock (sync)
        {
            if (kimScan is not { Enriched: false, Lines.Length: 0 } current || current.Presented != enrich || !KimScanCurrent(id)) return;
            scan = current;
            kimScan = current with { Presented = true, Enriched = enrich };
            if (!enrich) kimLastRead = "matched";
            backend = J.S(settings, "overlay_backend") ?? "auto";
        }
        var frame = scan.Frame;
        var unit = Math.Clamp(Math.Min(frame.Width / 1920d, frame.Height / 1080d), .65, 1.65);
        var request = new OverlayRequest("kim", fields, frame.X, frame.Y, frame.Width, frame.Height, unit, 300, false, backend);
        _ = Task.Run(() => OverlayRequested?.Invoke(request));
    }

    internal void KimHintRendered(string? id)
    {
        lock (sync)
        {
            if (kimScan is { Presented: true } scan && scan.Id == id && scan.Context == KimTarget())
                kimLastRead = "rendered";
        }
    }
}
