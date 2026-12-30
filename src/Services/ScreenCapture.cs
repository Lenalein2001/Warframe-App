using System.Diagnostics;
using System.Runtime.InteropServices;
using SkiaSharp;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed record CapturedScreen(SKBitmap Bitmap, int X, int Y, double CoordinateScale = 1) : IDisposable
{
    internal bool ForegroundGame { get; init; }
    internal bool UnobstructedGame { get; init; }
    public void Dispose() => Bitmap.Dispose();
}
public static class ScreenCapture
{
    public static CapturedScreen ReadSaved(string path)
    {
        using var stream = File.OpenRead(path);
        if (stream.Length > 64 * 1024 * 1024) throw new InventoryException("Saved screenshot exceeds 64 MiB.");
        using var codec = SKCodec.Create(stream);
        if (codec == null || codec.Info.Width <= 0 || codec.Info.Height <= 0 || (long)codec.Info.Width * codec.Info.Height > 40_000_000)
            throw new InventoryException("Saved screenshot is invalid or too large.");
        return new(SKBitmap.Decode(codec) ?? throw new InventoryException("Saved screenshot could not be decoded."), 0, 0);
    }
    public static string? Which(string name)
    {
        var executable = OperatingSystem.IsWindows() ? name + ".exe" : name;
        foreach (var dir in new[] { Path.Combine(AppContext.BaseDirectory, "tools", name), Path.Combine(AppContext.BaseDirectory, "tools") }
            .Concat((Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
            .Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tesseract-OCR")))
        { var path = Path.Combine(dir, executable); if (File.Exists(path)) return path; }
        return null;
    }
    public static string[] ScreenshotCandidates(string setting, bool wayland, string desktop, bool wlroots) => setting != "auto" ? [setting]
        : !wayland ? ["maim", "scrot", "gnome-screenshot", "spectacle", "import"]
        : wlroots ? ["grim"]
        : desktop.Contains("KDE", StringComparison.OrdinalIgnoreCase) ? ["spectacle"]
        : desktop.Contains("GNOME", StringComparison.OrdinalIgnoreCase) ? ["gnome-screenshot"]
        : ["grim", "spectacle", "gnome-screenshot"];
    public static string? ScreenshotTool(string setting) => OperatingSystem.IsWindows() ? "Windows GDI" : ScreenshotCandidates(setting,
        !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WAYLAND_DISPLAY")), Environment.GetEnvironmentVariable("XDG_CURRENT_DESKTOP") ?? "",
        !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("HYPRLAND_INSTANCE_SIGNATURE")) || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("SWAYSOCK")))
        .FirstOrDefault(t => Which(t) != null);
    public static async Task<string> Run(string executable, IEnumerable<string> arguments, CancellationToken cancellation, int seconds = 20, IReadOnlyList<byte[]>? input = null, bool singleThread = false)
    {
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = input != null,
            StandardOutputEncoding = System.Text.Encoding.UTF8,
            StandardErrorEncoding = System.Text.Encoding.UTF8
        };
        // Thread scheduling costs more than it saves on small reward strips.
        if (singleThread) start.Environment["OMP_THREAD_LIMIT"] = "1";
        foreach (var arg in arguments) start.ArgumentList.Add(arg);
        using var process = Process.Start(start) ?? throw new IOException("Could not start capture/OCR tool."); using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation); timeout.CancelAfter(TimeSpan.FromSeconds(seconds));
        var output = process.StandardOutput.ReadToEndAsync(timeout.Token); var errors = process.StandardError.ReadToEndAsync(timeout.Token);
        try
        {
            if (input != null)
            {
                await using var stdin = process.StandardInput.BaseStream;
                foreach (var part in input) await stdin.WriteAsync(part, timeout.Token);
            }
            await process.WaitForExitAsync(timeout.Token); await errors;
            if (process.ExitCode != 0) throw new InventoryException("Capture/OCR tool failed. Check that the selected tool and English OCR data are installed.");
            return await output;
        }
        catch { if (!process.HasExited) process.Kill(true); throw; }
    }
    public static async Task<CapturedScreen> Capture(string setting, CancellationToken cancellation)
    {
        if (OperatingSystem.IsWindows()) return Windows();
        var tool = ScreenshotTool(setting) ?? throw new InventoryException("Install a screenshot tool such as grim or scrot."); var path = Path.Combine(Path.GetTempPath(), "warframe-frame-" + Guid.NewGuid().ToString("N") + ".png");
        try
        {
            var bounds = tool == "grim" ? await LinuxCompositor.GameBounds(cancellation) : null;
            string[] args = tool switch { "grim" => [path], "spectacle" => ["-b", "-n", "-o", path], "gnome-screenshot" => ["-f", path], "maim" => [path], "scrot" => ["-o", path], "import" => ["-window", "root", path], _ => throw new InventoryException("Unknown screenshot tool.") };
            if (tool == "grim") args = bounds is { } r ? ["-l", "0", "-g", $"{r.X},{r.Y} {r.Width}x{r.Height}", path] : ["-l", "0", path];
            await Run(Which(tool)!, args, cancellation); using var codec = SKCodec.Create(path);
            if (codec == null || (long)codec.Info.Width * codec.Info.Height > 40_000_000) throw new InventoryException("Screenshot is invalid or too large.");
            return new(SKBitmap.Decode(codec) ?? throw new InventoryException("Screenshot could not be read."), bounds?.X ?? 0, bounds?.Y ?? 0, bounds == null ? 1 : codec.Info.Width / (double)bounds.Width);
        }
        finally { if (File.Exists(path)) File.Delete(path); }
    }
    internal static SKBitmap PrepareCrop(SKBitmap bitmap, SKRectI rectangle, int variant, double scale = 2, SKSizeI? size = null,
        int? prefilterWidth = null)
    {
        rectangle.Intersect(new SKRectI(0, 0, bitmap.Width, bitmap.Height)); if (rectangle.Width < 2 || rectangle.Height < 2) throw new InventoryException("OCR crop lies outside the screenshot.");
        using var crop = new SKBitmap(); if (!bitmap.ExtractSubset(crop, rectangle)) throw new InventoryException("OCR crop failed.");
        using var prepared = prefilterWidth is int w && w > 0 && w < crop.Width
            ? crop.Resize(new SKImageInfo(w, Math.Max(1, (int)Math.Round(w * (double)crop.Height / crop.Width)), SKColorType.Bgra8888),
                new SKSamplingOptions(SKFilterMode.Linear)) ?? throw new InventoryException("Could not resize the OCR crop.")
            : crop.Copy(SKColorType.Bgra8888);
        NativeEngine.Prepare(prepared, variant);
        var target = size ?? new SKSizeI((int)Math.Round(crop.Width * scale), (int)Math.Round(crop.Height * scale));
        return prepared.Resize(new SKImageInfo(target.Width, target.Height, SKColorType.Bgra8888), new SKSamplingOptions(SKCubicResampler.CatmullRom))
            ?? throw new InventoryException("Could not resize the OCR crop.");
    }
    public static async Task<string> Text(SKBitmap bitmap, SKRectI rectangle, int mode, int variant, CancellationToken cancellation, string? executable = null)
    {
        var tesseract = executable ?? Which("tesseract") ?? throw new InventoryException("Install the optional OCR files in Settings to read the screen.");
        using var scaled = PrepareCrop(bitmap, rectangle, variant);
        return await Run(tesseract, ["stdin", "stdout", ..EnglishDataArgs(tesseract), "--psm", mode.ToString(System.Globalization.CultureInfo.InvariantCulture)],
            cancellation, input: [PpmHeader(scaled), NativeEngine.Rgb(scaled)]);
    }
    internal static string[] EnglishDataArgs(string tesseract)
    {
        var data = Path.Combine(Path.GetDirectoryName(tesseract)!, "tessdata");
        return File.Exists(Path.Combine(data, "eng.traineddata"))
            ? ["--tessdata-dir", data, "-l", "eng", "--oem", "1"] : ["-l", "eng", "--oem", "1"];
    }

    internal static byte[] PpmHeader(SKBitmap bitmap) =>
        System.Text.Encoding.ASCII.GetBytes(FormattableString.Invariant($"P6\n{bitmap.Width} {bitmap.Height}\n255\n"));
    internal static Task<CapturedScreen> CaptureSampleCandidate(string setting, CancellationToken cancellation) =>
        OperatingSystem.IsWindows() ? Task.FromResult(Windows(checkCoverage: true)) : Capture(setting, cancellation);

    // The desktop DC can include a non-activating topmost window even when
    // Warframe has focus. Require a clear client area on both sides of BitBlt.
    internal static bool ClearForSampling(SKRectI client, SKRectI? bounds) =>
        bounds is { } rect && rect.Right >= rect.Left && rect.Bottom >= rect.Top &&
        (rect.Width == 0 || rect.Height == 0 || rect.Right <= client.Left || rect.Left >= client.Right ||
         rect.Bottom <= client.Top || rect.Top >= client.Bottom);

    private static bool Unobstructed(nint game, SKRectI client)
    {
        // A clipped desktop copy can leave undefined pixels outside the monitor.
        var monitor = MonitorFromWindow(game, 0);
        var info = new MonitorInfo { Size = (uint)Marshal.SizeOf<MonitorInfo>() };
        if (monitor == 0 || !GetMonitorInfoW(monitor, ref info) || client.Left < info.Bounds.Left ||
            client.Top < info.Bounds.Top || client.Right > info.Bounds.Right || client.Bottom > info.Bounds.Bottom)
            return false;
        bool reachedGame = false;
        EnumWindows((window, _) =>
        {
            if (window == game) { reachedGame = true; return false; }
            if (!IsWindowVisible(window) || IsIconic(window)) return true;
            return ClearForSampling(client, GetWindowRect(window, out var r) ? new SKRectI(r.Left, r.Top, r.Right, r.Bottom) : null);
        }, 0);
        return reachedGame;
    }

    private static CapturedScreen Windows(bool checkCoverage = false)
    {
        var x = GetSystemMetrics(76); var y = GetSystemMetrics(77); var width = GetSystemMetrics(78); var height = GetSystemMetrics(79);
        if (MemoryProvider.GamePid() is { } pid)
        {
            using var game = Process.GetProcessById(pid); var window = game.MainWindowHandle;
            if (window != 0 && GetClientRect(window, out var rect) && rect.Right > 0 && rect.Bottom > 0)
            {
                var point = new Point();
                if (!ClientToScreen(window, ref point)) throw new InventoryException("Couldn't locate the game window.");
                var foreground = ForegroundGameWindow(pid) == window;
                var client = SKRectI.Create(point.X, point.Y, rect.Right, rect.Bottom);
                var clear = checkCoverage && foreground && Unobstructed(window, client);
                var frame = WindowsPixels(point.X, point.Y, rect.Right, rect.Bottom, includeLayeredWindows: !foreground);
                var after = new Point();
                if (foreground && ForegroundGameWindow(pid) == window &&
                    GetClientRect(window, out var current) && current.Right == rect.Right && current.Bottom == rect.Bottom &&
                    ClientToScreen(window, ref after) && point.X == after.X && point.Y == after.Y)
                    return frame with { ForegroundGame = true, UnobstructedGame = clear && Unobstructed(window, client) };
                return frame;
            }
        }
        return WindowsPixels(x, y, width, height);
    }

    internal static nint ForegroundGameWindow(int pid)
    {
        if (!OperatingSystem.IsWindows()) return 0;
        var window = GetForegroundWindow();
        return window != 0 && GetWindowThreadProcessId(window, out var owner) != 0 && owner == pid ? window : 0;
    }

    internal static CapturedScreen? CaptureForegroundGame(int pid, int downsampleBy = 1)
    {
        var window = ForegroundGameWindow(pid);
        if (window == 0 || !GetClientRect(window, out var rect) || rect.Right < 320 || rect.Bottom < 240) return null;
        var origin = new Point();
        if (!ClientToScreen(window, ref origin)) return null;
        var frame = WindowsPixels(origin.X, origin.Y, rect.Right, rect.Bottom, includeLayeredWindows: false, downsampleBy);
        if (ForegroundGameWindow(pid) == window) return frame;
        frame.Dispose();
        return null;
    }

    private static CapturedScreen WindowsPixels(int x, int y, int width, int height, bool includeLayeredWindows = true, int downsampleBy = 1)
    {
        if (width <= 0 || height <= 0 || (long)width * height > 40_000_000) throw new InventoryException("No supported screen bounds.");
        var (pixelWidth, pixelHeight) = (width / downsampleBy, height / downsampleBy);
        var screen = GetDC(0); var dc = CreateCompatibleDC(screen); var bitmap = CreateCompatibleBitmap(screen, pixelWidth, pixelHeight); var old = SelectObject(dc, bitmap);
        try
        {
            var raster = includeLayeredWindows ? 0x40CC0020u : 0x00CC0020u;
            bool captured;
            if (downsampleBy == 1) captured = BitBlt(dc, 0, 0, width, height, screen, x, y, raster);
            else
            {
                SetStretchBltMode(dc, 3); // COLORONCOLOR
                captured = StretchBlt(dc, 0, 0, pixelWidth, pixelHeight, screen, x, y, width, height, raster);
            }
            if (!captured) throw new InventoryException("Windows could not capture the game screen.");
            SelectObject(dc, old);
            var info = new BitmapInfo { Size = 40, Width = pixelWidth, Height = -pixelHeight, Planes = 1, BitCount = 32 };
            var result = new SKBitmap(pixelWidth, pixelHeight, SKColorType.Bgra8888, SKAlphaType.Opaque);
            if (GetDIBits(dc, bitmap, 0, (uint)pixelHeight, result.GetPixels(), ref info, 0) == pixelHeight) return new(result, x, y);
            result.Dispose();
            throw new InventoryException("Windows could not read screenshot pixels.");
        }
        finally { SelectObject(dc, old); DeleteObject(bitmap); DeleteDC(dc); ReleaseDC(0, screen); }
    }
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct MonitorInfo { public uint Size; public Rect Bounds, Work; public uint Flags; }
    private delegate bool EnumWindowProc(nint window, nint data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowProc callback, nint data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint window, out Rect bounds);
    [DllImport("user32.dll")] private static extern nint MonitorFromWindow(nint window, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfoW(nint monitor, ref MonitorInfo info);
    [StructLayout(LayoutKind.Sequential)] private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct BitmapInfo { public uint Size; public int Width, Height; public ushort Planes, BitCount; public uint Compression, SizeImage; public int XPels, YPels; public uint Used, Important; }
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out int processId);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint window, ref Point point);
    [DllImport("user32.dll")] private static extern nint GetDC(nint window);
    [DllImport("user32.dll")] private static extern int ReleaseDC(nint window, nint dc);
    [DllImport("gdi32.dll")] private static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] private static extern nint CreateCompatibleBitmap(nint dc, int width, int height);
    [DllImport("gdi32.dll")] private static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(nint obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] private static extern bool BitBlt(nint target, int x, int y, int width, int height, nint source, int sx, int sy, uint op);
    [DllImport("gdi32.dll")] private static extern int SetStretchBltMode(nint dc, int mode);
    [DllImport("gdi32.dll")] private static extern bool StretchBlt(nint target, int x, int y, int width, int height,
        nint source, int sx, int sy, int sourceWidth, int sourceHeight, uint op);
    [DllImport("gdi32.dll")] private static extern int GetDIBits(nint dc, nint bitmap, uint start, uint lines, nint pixels, ref BitmapInfo info, uint usage);
}
