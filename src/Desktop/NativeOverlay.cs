using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Photino.NET;
using WarframeCompanion.Services;

namespace WarframeCompanion.Desktop;

internal sealed class NativeOverlay(PhotinoWindow parent, string url, string directory, CompanionRuntime runtime, Action<string> reportError) : IDisposable
{
    private readonly OverlayDelivery<PhotinoWindow> delivery = new(static (window, payload) => window.SendWebMessage(payload));
    private CancellationTokenSource? timer;
    private OverlayRequest? current;
    private Rectangle[] currentBoxes = [];
    private int currentLeft, currentTop;
    private long farmingRevision, farmingMission;
    private volatile bool disposed;
    public void RefreshScan() => _ = Task.Run(() =>
    {
        if (disposed) return;
        try { parent.Invoke(() => { if (!disposed && current != null && !runtime.IsScanOverlayCurrent(current.Kind, current.Result, requireLatestContent: false)) HideOnUi(); }); }
        catch (Exception e) { if (!disposed) reportError("Overlay refresh failed: " + e.Message); }
    });

    // Photino's modal loop can outlive the event that opened it. Never block the game
    // log reader or an account switch on a window, and reject queued work on arrival.
    public void RefreshFarming() => _ = Task.Run(() =>
    {
        try
        {
            if (disposed) return;
            var frame = runtime.FarmingHud();
            parent.Invoke(() =>
            {
                if (disposed || !runtime.MatchesFarmingRevision(frame.Revision)) return;
                if (frame.Result == null || !runtime.IsFarmingHudCurrent(frame.Revision))
                {
                    if (current?.Kind == "farming") HideOnUi();
                    return;
                }
                var area = parent.MainMonitor.WorkArea;
                if (frame.Display == "companion" && !parent.Minimized)
                    area = OverlayLayout.FarmingDisplay(new Rectangle(parent.Location, parent.Size), area,
                        parent.Monitors.Select(m => (m.MonitorArea, m.WorkArea)));
                if (area.Width < 1 || area.Height < 1) return;
                var unit = Math.Clamp(Math.Min(area.Width / 1920d, area.Height / 1080d), .85, 2);
                var request = new OverlayRequest("farming", frame.Result, area.X, area.Y, area.Width, area.Height,
                    unit, frame.Seconds, false, frame.Backend, FarmingAnchor: frame.Anchor);
                farmingRevision = frame.Revision;
                if (current?.Kind == "farming" && farmingMission == frame.Mission && OverlayLayout.Boxes(request).SequenceEqual(currentBoxes))
                {
                    current = request;
                    SendUpdate("farming", frame.Result);
                    return;
                }
                if (frame.Seconds < 3)
                {
                    if (current?.Kind == "farming") HideOnUi();
                    return;
                }
                farmingMission = frame.Mission;
                ShowOnUi(request);
            });
        }
        catch (Exception e) { if (!disposed) reportError("Farming overlay failed: " + e.Message); }
    });
    public void Show(OverlayRequest request) => parent.Invoke(() => { try { ShowOnUi(request); } catch (Exception e) { reportError("Overlay failed: " + e.Message); } });
    private void ShowOnUi(OverlayRequest request)
    {
        if (disposed || !runtime.IsScanOverlayCurrent(request.Kind, request.Result)) return;
        if (request.Kind == "kim" && current?.Kind == "kim" && delivery.Window != null &&
            J.S(current.Result, "id") == J.S(request.Result, "id"))
        {
            SendUpdate("kim", request.Result);
            return;
        }
        var credential = WarframeCompanion.Host.LocalApiCredential.Read(directory, new Uri(url).Port)["Bearer ".Length..];
        var sessionUrl = url + "/session?token=" + credential + "&overlay=";
        var foreground = OperatingSystem.IsWindows() ? GetForegroundWindow() : 0;
        HideOnUi();
        if (OperatingSystem.IsLinux() && request.CoordinateScale != 1) request = request with { Width = (int)Math.Round(request.Width / request.CoordinateScale), Height = (int)Math.Round(request.Height / request.CoordinateScale), Unit = request.Unit / request.CoordinateScale, CoordinateScale = 1 };
        var boxes = OverlayLayout.Boxes(request); var left = boxes.Min(b => b.X); var top = boxes.Min(b => b.Y); var right = boxes.Max(b => b.Right); var bottom = boxes.Max(b => b.Bottom);
        // One narrow window per overlay bounds keeps unrelated desktop areas outside the webview.
        var width = Math.Max(1, right - left); var height = Math.Max(1, bottom - top);
        current = request; currentBoxes = boxes; currentLeft = left; currentTop = top;
        if (OperatingSystem.IsLinux())
        {
            var payload = Payload(request);
            var code = LinuxShow(sessionUrl + "native", payload, left, top, width, height, request.Seconds, request.Backend == "layer-shell" ? 1 : request.Backend == "x11" ? 2 : 0);
            if (code != 0) reportError(code == -3 ? "This compositor cannot host the selected overlay backend. Use an X11 session or a layer-shell compositor." : "Linux overlay could not be created (" + code + ").");
            return;
        }
        var window = new PhotinoWindow(parent) { LogVerbosity = 0 }.SetTitle("Warframe Companion Overlay").SetChromeless(true).SetTransparent(true).SetTopMost(true).SetResizable(false)
            .SetUseOsDefaultSize(false).SetUseOsDefaultLocation(false).SetSize(new Size(width, height)).SetLocation(new Point(left, top)).SetContextMenuEnabled(false).SetDevToolsEnabled(false)
            .SetTemporaryFilesPath(Path.Combine(directory, "webview-overlay"));
        window.RegisterWindowClosingHandler((_, _) =>
        {
            if (delivery.Window == window) DetachOnUi();
            return false;
        });
        window.RegisterWindowCreatedHandler((_, _) =>
        {
            if (OperatingSystem.IsWindows())
            {
                var handle = window.WindowHandle; var style = GetWindowLongPtrW(handle, -20).ToInt64(); SetWindowLongPtrW(handle, -20, (nint)(style | 0x08000000 | 0x80000 | 0x20 | 0x80));
                // WebView's transparent surface is black in a layered HWND. Key it
                // out so the gap between cards does not obscure the game.
                SetLayeredWindowAttributes(handle, 0, 255, 3);
                SetWindowPos(handle, (nint)(-1), left, top, width, height, 0x10 | 0x40);
                // The native host may initially show its window before the
                // non-activating style can be applied. Restore focus immediately.
                if (request.Kind == "kim" && foreground != 0 && GetForegroundWindow() == handle)
                    SetForegroundWindow(foreground);
            }
        });
        window.RegisterWebMessageReceivedHandler((_, message) =>
        {
            if (disposed || delivery.Window != window) return;
            if (message == "kim-rendered" && current?.Kind == "kim")
            {
                runtime.KimHintRendered(J.S(current.Result, "id"));
                return;
            }
            if (message != "ready") return;
            if (OperatingSystem.IsWindows() && foreground != 0 && GetForegroundWindow() == window.WindowHandle) SetForegroundWindow(foreground);
            // Earlier-chat details may already be queued for this menu while
            // its webview is opening. Keep this window for the incoming update.
            if (disposed || delivery.Window != window || current == null) return;
            if (!runtime.IsScanOverlayCurrent(request.Kind, current.Result, requireLatestContent: false)) { HideOnUi(); return; }
            if (request.Kind == "farming" && !runtime.IsFarmingHudCurrent(farmingRevision)) { HideOnUi(); return; }
            if (!delivery.Ready(window)) return;
            timer = new(); _ = Expire(window, Math.Clamp(request.Seconds, 3, 300), timer.Token);
        });
        delivery.Open(window, Payload(request));
        try { window.Load(sessionUrl + "photino"); window.WaitForClose(); }
        catch
        {
            if (delivery.Window == window) DetachOnUi();
            throw;
        }
    }
    private async Task Expire(PhotinoWindow window, int seconds, CancellationToken cancellation)
    { try { await Task.Delay(TimeSpan.FromSeconds(seconds), cancellation); parent.Invoke(() => { if (delivery.Window == window) HideOnUi(); }); } catch (OperationCanceledException) { } }
    public void Hide() => parent.Invoke(HideOnUi);
    public void HideRewards() => parent.Invoke(() => { if (current?.Kind == "rewards") HideOnUi(); });
    public void Update(string kind, System.Text.Json.Nodes.JsonNode result) => parent.Invoke(() => SendUpdate(kind, result));
    private void SendUpdate(string kind, System.Text.Json.Nodes.JsonNode result)
    {
        if (disposed || current?.Kind != kind || !runtime.IsScanOverlayCurrent(kind, result) ||
            kind != "farming" && !JsonNode.DeepEquals(current.Result["t"], result["t"])) return;
        current = current with { Result = result };
        var payload = Payload(current);
        if (OperatingSystem.IsLinux()) LinuxUpdate(payload); else delivery.Update(payload);
    }
    private string Payload(OverlayRequest request) => JsonSerializer.Serialize(new
    {
        kind = request.Kind, result = request.Result, unit = request.Unit,
        style = request.Kind == "rewards" ? request.RewardStyle : "detailed",
        boxes = currentBoxes.Select(b => new[] { b.X - currentLeft, b.Y - currentTop, b.Width, b.Height })
    }, J.Options);
    private PhotinoWindow? DetachOnUi()
    {
        current = null;
        timer?.Cancel();
        timer?.Dispose();
        timer = null;
        return delivery.Detach();
    }
    private void HideOnUi()
    {
        var old = DetachOnUi();
        if (OperatingSystem.IsLinux()) LinuxHide();
        else old?.Close();
    }
    public void Dispose()
    {
        disposed = true;
        runtime.OverlayRequested -= Show;
        runtime.OverlayHidden -= Hide;
        runtime.OverlayUpdated -= Update;
        runtime.ScanContextChanged -= RefreshScan;
        runtime.FarmingHudChanged -= RefreshFarming;
        runtime.RewardScreenClosed -= HideRewards;
        HideOnUi();
    }
    [DllImport("user32.dll")] private static extern nint GetWindowLongPtrW(nint window, int index);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(nint window, uint key, byte alpha, uint flags);
    [DllImport("user32.dll")] private static extern nint SetWindowLongPtrW(nint window, int index, nint value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(nint window, nint after, int x, int y, int width, int height, uint flags);
    [DllImport("warframe_overlay", EntryPoint = "wfc_overlay_show", CallingConvention = CallingConvention.Cdecl)] private static extern int LinuxShow([MarshalAs(UnmanagedType.LPUTF8Str)] string url, [MarshalAs(UnmanagedType.LPUTF8Str)] string payload, int x, int y, int width, int height, int seconds, int backend);
    [DllImport("warframe_overlay", EntryPoint = "wfc_overlay_hide", CallingConvention = CallingConvention.Cdecl)] private static extern void LinuxHide();
    [DllImport("warframe_overlay", EntryPoint = "wfc_overlay_update", CallingConvention = CallingConvention.Cdecl)] private static extern void LinuxUpdate([MarshalAs(UnmanagedType.LPUTF8Str)] string payload);
}
