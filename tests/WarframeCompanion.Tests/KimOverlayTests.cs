using SkiaSharp;
using WarframeCompanion.Services;

internal static class KimOverlayTests
{
    internal static void Register(Action<string, Action> test)
    {
        test("KIM overlay waits for a stable pane and re-arms when the pane closes", () =>
        {
            var state = new CompanionRuntime.KimCaptureState();
            var menu = new CompanionRuntime.KimObservation(0, 0, 1280, 720, new(390, 105, 1050, 570), 42);
            Check(state.Observe(null) == (false, false));
            Check(state.Observe(menu) == (true, false));
            Check(state.Observe(menu) == (false, true));
            state.Started();
            Check(state.Observe(menu) == (false, false));
            Check(state.RetryRead());
            Check(state.Observe(menu) == (false, true));
            state.Started();
            Check(!state.RetryRead());
            Check(state.Observe(menu) == (false, false));
            var next = menu with { Pixels = 43 };
            Check(state.Observe(next) == (true, false));
            Check(state.Observe(next) == (false, true));
            Check(state.Observe(null) == (true, false));
            Check(state.Observe(next) == (true, false));
            Check(state.Observe(next) == (false, true));
            Check(!J.B(Settings.Defaults()["kim_overlay_enabled"]));
        });

        test("KIM optical probe tracks changes in the reply panel only", () =>
        {
            using var frame = new SKBitmap(1280, 720);
            using var canvas = new SKCanvas(frame);
            using var paint = new SKPaint { Color = new(110, 142, 125) };
            canvas.Clear(new SKColor(44, 30, 25));
            Check(KimMenuFrame.Find(frame) == null);
            canvas.DrawRect(230, 104, 838, 29, paint);
            paint.Color = new(210, 211, 210);
            canvas.DrawRect(400, 134, 660, 426, paint);
            var pane = KimMenuFrame.Find(frame) ?? throw new Exception("KIM pane was missed.");
            Check(pane.Contains(410, 456));
            var before = KimMenuFrame.Signature(frame, pane);
            paint.Color = SKColors.Black;
            canvas.DrawRect(22, 581, 96, 17, paint);
            canvas.DrawRect(420, 220, 87, 12, paint);
            Check(before == KimMenuFrame.Signature(frame, pane));
            canvas.DrawRect(420, 450, 64, 12, paint);
            Check(before != KimMenuFrame.Signature(frame, pane));
        });
    }

    internal static void RegisterReplay(Action<string, Action> test, string path)
    {
        test("Replay automatic reply capture from a saved KIM frame", () =>
        {
            using var capture = ScreenCapture.ReadSaved(path);
            using var thumbnail = capture.Bitmap.Resize(new SKImageInfo(capture.Bitmap.Width / 4, capture.Bitmap.Height / 4),
                new SKSamplingOptions(SKFilterMode.Nearest));
            Check(thumbnail != null && KimMenuFrame.Find(thumbnail) != null);
            var pane = KimMenuFrame.Find(capture.Bitmap) ?? throw new Exception("KIM pane was missed.");
            var executable = ScreenCapture.Which("tesseract") ?? throw new Exception("Tesseract is required for KIM replay.");
            var rows = KimMenuFrame.ReadChat(capture.Bitmap, pane, executable, CancellationToken.None).GetAwaiter().GetResult();
            Check(rows.Any(row => row.Bullet.HasValue));
            Console.WriteLine(J.Node(rows).ToJsonString());
        });
    }

    private static void Check(bool condition)
    {
        if (!condition) throw new Exception("Unexpected KIM overlay state.");
    }
}
