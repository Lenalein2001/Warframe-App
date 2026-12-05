using System.Text.Json.Nodes;
using SkiaSharp;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed partial class CompanionRuntime
{
    private sealed record KimContext(int Pid, long Session, string? Owner);
    internal sealed record KimObservation(int X, int Y, int Width, int Height, SKRectI Pane, ulong Pixels);
    private sealed record KimScan(KimContext Context, KimObservation Frame, KimScreenshot.Line[] Lines, string Id, long Issued, bool Presented = false, bool Enriched = false);
    private KimScan? kimScan;
    private Task? kimWatcher;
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
        internal (bool Changed, bool Ready) Observe(KimObservation? next)
        {
            if (next != last)
            {
                last = next;
                started = false;
                attempts = 0;
                return (true, false);
            }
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

    private async Task WatchKim()
    {
        var state = new KimCaptureState();
        KimContext? context = null;
        string? previousMenu = null;
        long sequence = 0;
        KimScreenshot.Line[]? lines = null;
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
                if (context != null) KimMenuObserved?.Invoke(J.Node(new { kind = "kim-reset", sequence = ++sequence }));
                context = target;
                previousMenu = null;
                state.Observe(null);
                lines = null;
                ClearKimScan();
            }
            try
            {
                using var probe = target == null ? null : ScreenCapture.CaptureForegroundGame(target.Pid, downsampleBy: 4);
                using var capture = target != null && probe != null && KimMenuFrame.Find(probe.Bitmap) != null
                    ? ScreenCapture.CaptureForegroundGame(target.Pid) : null;
                var pane = capture == null ? null : KimMenuFrame.Find(capture.Bitmap);
                var observation = capture != null && pane is { } bounds ? new KimObservation(
                    capture.X, capture.Y, capture.Bitmap.Width, capture.Bitmap.Height, bounds, KimMenuFrame.Signature(capture.Bitmap, bounds)) : null;
                var (changed, ready) = state.Observe(observation);
                if (observation == null) previousMenu = null;
                if (changed)
                {
                    lines = null;
                    ClearKimScan();
                }
                else if (target != null && observation != null && lines != null)
                {
                    var read = lines;
                    lines = null;
                    // Confirm the same pane again after OCR. A reply can be selected
                    // while the external OCR process is still reading the old frame.
                    if (target == KimTarget() && ScreenCapture.ForegroundGameWindow(target.Pid) != 0 && read.Any(line => line.Bullet.HasValue))
                    {
                        var id = Guid.NewGuid().ToString("N");
                        lock (sync) kimScan = new(target, observation, read, id, Environment.TickCount64);
                        KimMenuObserved?.Invoke(J.Node(new { kind = "kim-menu", id, previous = previousMenu, sequence = ++sequence }));
                        previousMenu = id;
                    }
                    else if (!read.Any(line => line.Bullet.HasValue)) state.RetryRead();
                }
                else if (ready && capture != null && pane is { } crop && executable != null && ocrGate.Wait(0))
                {
                    state.Started();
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
                state.Observe(null);
                ClearKimScan();
                await Task.Delay(TimeSpan.FromSeconds(2), stop.Token);
            }
            await Task.Delay(target == null ? 1200 : 550, stop.Token);
        }
    }

    private bool KimScanCurrent(string? id, bool? enriched = null)
    {
        lock (sync) return kimScan is { } scan && scan.Id == id && scan.Context == KimTarget() &&
            (!enriched.HasValue || enriched == scan.Enriched) && ScreenCapture.ForegroundGameWindow(scan.Context.Pid) != 0;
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
            backend = J.S(settings, "overlay_backend") ?? "auto";
        }
        var frame = scan.Frame;
        var unit = Math.Clamp(Math.Min(frame.Width / 1920d, frame.Height / 1080d), .65, 1.65);
        var request = new OverlayRequest("kim", fields, frame.X, frame.Y, frame.Width, frame.Height, unit, 300, false, backend);
        _ = Task.Run(() => OverlayRequested?.Invoke(request));
    }
}
