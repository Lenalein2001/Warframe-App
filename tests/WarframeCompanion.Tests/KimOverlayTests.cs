using SkiaSharp;
using WarframeCompanion.Services;

internal static class KimOverlayTests
{
    internal static void Register(Action<string, Action> test)
    {
        test("KIM sparse OCR rejoins a detached reply marker on the same row", () =>
        {
            const string tsv = "5\t1\t1\t1\t1\t1\t10\t87\t5\t5\t85\t*\n" +
                "5\t1\t2\t1\t1\t1\t34\t80\t48\t18\t95\t[End.]\n" +
                "5\t1\t3\t1\t1\t1\t10\t190\t4\t4\t90\t*";
            var result = KimScreenshot.ReadLines(tsv);
            Check(result.Length == 2 && result[0].Text == "[End.]" && result[0].Bullet == 10 && result[1].Bullet == null);
        });
        test("KIM reads the first candidate and re-arms when the pane closes", () =>
        {
            var state = new CompanionRuntime.KimCaptureState();
            var menu = new CompanionRuntime.KimObservation(0, 0, 1280, 720, new(390, 105, 1050, 570), 42);
            Check(state.Observe(null) == (false, false) && !state.HasPane);
            Check(state.Observe(menu) == (true, true) && state.HasPane);
            Check(state.Observe(menu) == (false, true));
            state.Started();
            Check(state.Observe(menu) == (false, false));
            Check(state.RetryRead());
            Check(state.Observe(menu) == (false, true));
            state.Started();
            Check(!state.RetryRead());
            Check(state.Observe(menu) == (false, false));
            var next = menu with { Pixels = 43 };
            Check(state.Observe(next) == (true, true));
            Check(state.Observe(next) == (false, true));
            Check(state.Observe(null) == (true, false) && !state.HasPane);
            Check(state.Observe(next) == (true, true));
            Check(state.Observe(next) == (false, true));
            Check(!J.B(Settings.Defaults()["kim_overlay_enabled"]));
        });

        test("KIM ignores a single noisy observation but clears on menu change, focus loss or reset", () =>
        {
            var state = new CompanionRuntime.KimCaptureState();
            var menu = new CompanionRuntime.KimObservation(0, 0, 1280, 720, new(390, 105, 1050, 570), 42);
            var next = menu with { Pixels = 43 };
            state.Observe(menu);
            state.Started();
            foreach (var noise in new CompanionRuntime.KimObservation?[] { null, next })
            {
                Check(state.Observe(noise, true) == (false, false) && state.ConfirmingChange);
                Check(state.Observe(menu, true) == (false, false) && !state.ConfirmingChange);
            }
            Check(!state.Observe(next, true).Changed);
            Check(state.Observe(next, true) == (true, true));
            state.Started();
            Check(!state.Observe(null, true).Changed);
            Check(state.Observe(null, true) == (true, false));
            state.Observe(menu);
            state.Started();
            Check(state.Observe(null) == (true, false) && !state.ConfirmingChange);
            Check(state.Observe(menu) == (true, true));
            state.Started();
            // A change during OCR must invalidate its result immediately.
            Check(state.Observe(next, true, confirmingRead: true) == (true, false));
            Check(state.Observe(menu) == (true, false));
            Check(state.Observe(menu) == (false, true));
        });

        test("KIM rechecks reply order, missing buttons and speaker before keeping an existing hint", () =>
        {
            KimScreenshot.Line[] rows = [new("Salem:", 20, 10, 15, null), new("Yes?", 30, 50, 15, 10), new("No.", 30, 85, 15, 10)];
            var frame = new CompanionRuntime.KimObservation(0, 0, 1280, 720, new(390, 105, 1050, 570), 42);
            var other = frame with { Pixels = 43 };
            var visible = new CompanionRuntime.KimVisibleMenu(frame, rows);
            foreach (var changed in new KimScreenshot.Line[]?[] {
                [rows[0], rows[2], rows[1]], [rows[0], rows[1]], [rows[0], rows[1] with { Text = "Yes!" }, rows[2]],
                [rows[0] with { Text = "Broadsword:" }, rows[1], rows[2]], [rows[0], rows[1] with { Bullet = null }, rows[2]], [], null
            })
                Check(visible.Resolve(other, true, () => Task.FromResult(changed)).GetAwaiter().GetResult() == other);
            var moved = other with { X = 100 };
            Check(visible.Resolve(moved, true, () => throw new Exception("Different window bounds")).GetAwaiter().GetResult() == moved);
            Check(visible.Resolve(other, true, () => Task.FromResult<KimScreenshot.Line[]?>(rows)).GetAwaiter().GetResult() == frame);
            Check(visible.Resolve(other, false, () => throw new Exception("Repeated OCR")).GetAwaiter().GetResult() == frame);
            var shifted = other with { Pane = new(394, 107, 1054, 572) };
            Check(visible.Resolve(shifted, true, () => Task.FromResult<KimScreenshot.Line[]?>(rows)).GetAwaiter().GetResult() == frame);
        });

        test("KIM keeps an opening window for follow-up details without accepting superseded updates", () =>
        {
            var context = new CompanionRuntime.KimContext(17, 1, "first");
            var menu = new CompanionRuntime.KimObservation(0, 0, 1280, 720, new(390, 105, 1050, 570), 42);
            var scan = new CompanionRuntime.KimScan(context, menu, [], "menu", 0, Presented: true, Enriched: true);
            Check(scan.Matches("menu", context, null));
            Check(!scan.Matches("menu", context, false) && scan.Matches("menu", context, true));
            Check(!scan.Matches("other menu", context, null) && !scan.Matches("menu", null, null));
            Check(!scan.Matches("menu", context with { Session = 2 }, null));
            Check(!scan.Matches("menu", context with { Owner = "second" }, null));
            Check(!scan.Matches("menu", context with { Pid = 18 }, null));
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
            var frame = capture.Bitmap;
            CompanionRuntime.KimObservation Observe() => new(0, 0, frame.Width, frame.Height, pane, KimMenuFrame.Signature(frame, pane));
            var state = new CompanionRuntime.KimCaptureState();
            var clock = System.Diagnostics.Stopwatch.StartNew();
            Check(state.Observe(Observe()).Ready);
            state.Started();
            var rows = KimMenuFrame.ReadChat(frame, pane, executable, CancellationToken.None).GetAwaiter().GetResult();
            Check(!state.Observe(Observe(), confirmingRead: true).Changed && rows.Any(row => row.Bullet.HasValue));
            Console.WriteLine($"First observed pane to confirmed OCR: {clock.ElapsedMilliseconds} ms");
            Console.WriteLine(J.Node(rows).ToJsonString());
        });
        test("KIM keeps the saved Salem menu when its chat prompt or background animates", () =>
        {
            using var capture = ScreenCapture.ReadSaved(path);
            var frame = capture.Bitmap;
            var pane = KimMenuFrame.Find(frame)!.Value;
            var original = KimMenuFrame.Signature(frame, pane);
            using var canvas = new SKCanvas(frame);
            using var paint = new SKPaint { Color = SKColors.Black };
            // The chat prompt blinks above the reply panel. The estimated pane
            // also extends a few pixels below the actual window in this frame.
            canvas.DrawRect(pane.Left + 22, pane.Top + pane.Height * .605f, 20, 12, paint);
            canvas.DrawRect(pane.MidX, pane.Bottom - 14, 100, 8, paint);
            Check(original == KimMenuFrame.Signature(frame, pane));
            canvas.DrawRect(pane.Left + 65, pane.Top + pane.Height * .70f, 80, 14, paint);
            Check(original != KimMenuFrame.Signature(frame, pane));
        });
        test("KIM hover replay keeps a rendered hint through repeated changes inside the reply box", () =>
        {
            using var capture = ScreenCapture.ReadSaved(path);
            using var hover = capture.Bitmap.Copy();
            var pane = KimMenuFrame.Find(hover)!.Value;
            using (var canvas = new SKCanvas(hover))
            using (var paint = new SKPaint { Color = new SKColor(0, 0, 0, 22) })
            {
                canvas.DrawRect(pane.Left + 40, pane.Top + pane.Height * .67f, pane.Width - 95, pane.Height * .052f, paint);
                paint.Color = SKColors.Black;
                canvas.DrawRect(pane.MidX, pane.Top + pane.Height * .72f, 3, 18, paint);
            }
            CompanionRuntime.KimObservation Frame(SKBitmap image) =>
                new(0, 0, image.Width, image.Height, pane, KimMenuFrame.Signature(image, pane));
            var original = Frame(capture.Bitmap);
            var highlighted = Frame(hover);
            Check(original != highlighted);
            var state = new CompanionRuntime.KimCaptureState();
            state.Observe(original);
            state.Started();
            var executable = ScreenCapture.Which("tesseract") ?? throw new Exception("Tesseract is required for KIM replay.");
            var initial = KimMenuFrame.ReadChat(capture.Bitmap, pane, executable, CancellationToken.None).GetAwaiter().GetResult();
            var visible = new CompanionRuntime.KimVisibleMenu(original, initial);
            var reads = 0;
            async Task<KimScreenshot.Line[]?> ReadHover()
            {
                reads++;
                return await KimMenuFrame.ReadChat(hover, pane, executable, CancellationToken.None);
            }
            foreach (var next in new[] { highlighted, highlighted, original, highlighted, original, highlighted })
            {
                var canonical = visible.Resolve(next, state.ConfirmingChange, ReadHover).GetAwaiter().GetResult();
                var action = state.Observe(canonical, true);
                Check(!action.Changed && !action.Ready);
            }
            Check(reads == 1);
            // Erase the first reply's text while leaving its diamond and the
            // second reply visible. The old hint must clear on confirmation.
            using (var canvas = new SKCanvas(hover))
            using (var paint = new SKPaint { Color = new SKColor(216, 216, 216) })
                canvas.DrawRect(pane.Left + pane.Width * .045f, pane.Top + pane.Height * .67f, pane.Width * .64f, pane.Height * .046f, paint);
            var edited = Frame(hover);
            Check(edited != original && edited != highlighted);
            Check(!state.Observe(edited, true).Changed);
            var revised = visible.Resolve(edited, state.ConfirmingChange, ReadHover).GetAwaiter().GetResult();
            Check(state.Observe(revised, true).Changed && reads == 2);
        });
    }

    private static void Check(bool condition)
    {
        if (!condition) throw new Exception("Unexpected KIM overlay state.");
    }
}
