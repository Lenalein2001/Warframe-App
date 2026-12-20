using System.Globalization;
using SkiaSharp;

namespace WarframeCompanion.Services;

internal static class RewardOcr
{
    // Keep an empty array for a genuinely uniform strip. A read that yielded
    // no words is different: it can still benefit from a second crop.
    internal static async Task<(string Engine, string[][] Rows)> ReadCards(SKBitmap frame, SKRectI[] labels,
        RewardMatcher matcher, string executable, CancellationToken cancellation)
    {
        var kinds = labels.Select(label => NativeEngine.ClassifyLabel(frame, TextArea(label))).ToArray();
        var slots = Enumerable.Range(0, labels.Length).Where(i => kinds[i] != NativeEngine.LabelKind.Uniform).ToArray();
        var rows = Enumerable.Range(0, labels.Length).Select(_ => Array.Empty<string>()).ToArray();
        if (slots.Length == 0) return ("No visible text", rows);
        var visible = slots.Select(i => labels[i]).ToArray();
        var neutral = slots.All(i => kinds[i] == NativeEngine.LabelKind.Neutral);
        var fast = OperatingSystem.IsWindows() ? await TryFastLabels(frame, visible, matcher, neutral, cancellation) : null;
        if (fast != null)
        {
            for (var i = 0; i < slots.Length; i++) rows[slots[i]] = [fast[i]];
            return ("Windows OCR", rows);
        }
        var reads = await ReadLabels(frame, visible, executable, cancellation, neutral);
        if (!neutral && reads.All(row => row.All(string.IsNullOrWhiteSpace)))
            reads = await ReadLabels(frame, visible, executable, cancellation, luminance: true);
        for (var i = 0; i < slots.Length; i++) rows[slots[i]] = reads[i];
        return ("Tesseract", rows);
    }

    private static async Task<string[][]> ReadLabels(SKBitmap frame, SKRectI[] labels, string executable, CancellationToken cancellation,
        bool luminance)
    {
        // Keep lettering at a consistent size across game resolutions. Exclude
        // the bottom of the artwork, but keep both lines of wrapped names.
        var sourceWidth = labels.Max(r => r.Width);
        // Avoid enlarging compression artifacts on particularly small cards.
        var scale = (sourceWidth < 160 ? 352 : 448) / (double)sourceWidth;
        // Channel differences preserve very thin strokes on small cards.
        // On larger cards local contrast separates strokes from nearby artwork.
        int[] variants = luminance ? [0] : sourceWidth < 160 ? [4, 7] : [8, 6];
        var strips = variants.SelectMany(v => labels.Select(label => (TextArea(label), v))).ToArray();
        var reads = await ReadStrips(frame, strips, scale, executable, cancellation);
        return GroupBySlot(reads, labels.Length);
    }

    internal static string[][] GroupBySlot(string[] reads, int cards) =>
        Enumerable.Range(0, cards).Select(slot => Enumerable.Range(0, reads.Length / cards)
            .Select(pass => reads[pass * cards + slot]).ToArray()).ToArray();

    private static SKRectI TextArea(SKRectI label, bool tight = false)
    {
        label.Top += label.Height / (tight ? 3 : 4);
        return label;
    }

    // Run WinRT off the log watcher so a login or screen-close event can
    // invalidate this read even while Windows is recognizing the labels.
    private static Task<string[]?> TryFastLabels(SKBitmap frame, SKRectI[] labels, RewardMatcher matcher,
        bool neutral, CancellationToken cancellation) => Task.Run(() =>
    {
        const int width = 640, padding = 16;
        var small = labels[0].Width < 242;
        var height = small ? 110 : 132;
        var stride = height + 2 * padding;
        using var sheet = new SKBitmap(width + 2 * padding, stride * labels.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        // Keep the visible labels together. On large
        // cards average the antialiased strokes before isolating gold on
        // the retry. Only the label strips need the extra resize.
        var exact = new string[labels.Length];
        ReadOnlySpan<(int Variant, int? PrefilterWidth)> passes = neutral ? [(0, null)]
            : labels[0].Width < 160 ? [(6, null), (5, null), (7, null)]
            : labels[0].Width > 320 ? [(5, null), (5, 288), (6, null), (8, null)]
            : [(5, null), (6, null), (8, null)];
        foreach (var (variant, prefilterWidth) in passes)
        {
            // Thin strokes disappear under the narrower gold filter. If even
            // the wide filter found no names, go straight to the small-card sheet.
            if (variant == 5 && labels[0].Width < 160 && exact.All(string.IsNullOrEmpty)) break;
            // Only try the brightness-independent filter for one missing name.
            if (variant == 7 && exact.Count(string.IsNullOrEmpty) != 1) break;
            canvas.Clear(SKColors.White);
            for (var i = 0; i < labels.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                using var crop = ScreenCapture.PrepareCrop(frame, TextArea(labels[i]), variant,
                    size: new SKSizeI(width, height), prefilterWidth: prefilterWidth);
                canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
            }
            var result = NativeEngine.ReadRewardLabels(sheet, labels.Length);
            cancellation.ThrowIfCancellationRequested();
            if (result == null || !MergeExact(exact, result, matcher)) break;
            if (exact.All(s => s != null)) return exact;
        }
        return null;
    }, cancellation);

    // Both passes describe the same frame and slot geometry. Never combine
    // partial words or choose between two different complete catalog names.
    internal static bool MergeExact(string[] exact, string[] reads, RewardMatcher matcher)
    {
        if (exact.Length != reads.Length) return false;
        for (var i = 0; i < reads.Length; i++)
        {
            if (matcher.ExactName(reads[i]) is not { } name) continue;
            if (exact[i] != null && exact[i] != name) return false;
            exact[i] = name;
        }
        return true;
    }

    internal static async Task<(string? Name, double Score)[]> ResolveCards(SKBitmap frame, SKRectI[] labels,
        string[][] rows, RewardMatcher matcher, string executable, List<string> text, CancellationToken cancellation)
    {
        var matches = rows.Select(matcher.MatchRow).ToArray();
        var slots = Enumerable.Range(0, labels.Length).Where(i => rows[i].Length != 0 && matches[i].NeedsCrop).ToArray();
        var result = matches.Select(m => m.Best).ToArray();
        if (slots.Length > 0)
        {
            // Retry just the uncertain slots in one sheet. On very small
            // cards trim more of the art instead of magnifying JPEG noise.
            var width = slots.Max(i => labels[i].Width);
            // Cover the filters omitted from the first sheet before falling
            // back to plain luminance on non-gold themes.
            int[] variants = width < 160 ? [4, 7, 6, 0] : [5, 4, 7, 0];
            var strips = variants.SelectMany(v => slots.Select(i => (TextArea(labels[i], width < 128), v))).ToArray();
            var scale = (width < 128 ? 352.0 : 448.0) / width;
            var reads = GroupBySlot(await ReadStrips(frame, strips, scale, executable, cancellation), slots.Length);
            for (var i = 0; i < slots.Length; i++)
            {
                var slot = slots[i];
                result[slot] = matcher.MatchVariants(reads[i], result[slot]);
                rows[slot] = [.. rows[slot], .. reads[i]];
            }
        }
        foreach (var row in rows) text.AddRange(row);
        return result;
    }

    // Without a confirmed layout, a region can contain several partial
    // names. Keep a single region in memory and require strong evidence.
    internal static Task<string[]> ReadRegion(SKBitmap frame, SKRectI region, string executable, CancellationToken cancellation) =>
        NativeEngine.ClassifyLabel(frame, region) == NativeEngine.LabelKind.Uniform ? Task.FromResult(Array.Empty<string>()) :
        ReadStrips(frame, [(region, 4), (region, 2), (region, 3), (region, 0)],
            Math.Min(2, 896.0 / Math.Max(region.Width, region.Height)), executable, cancellation);

    private static async Task<string[]> ReadStrips(SKBitmap frame, (SKRectI Label, int Variant)[] strips,
        double scale, string executable, CancellationToken cancellation)
    {
        const int padding = 16;
        // PGM has no per-row padding. Align the bitmap width itself.
        var width = ((int)Math.Ceiling(strips.Max(r => r.Label.Width) * scale) + 2 * padding + 3) & ~3;
        var height = (int)Math.Ceiling(strips.Max(r => r.Label.Height) * scale) + 2 * padding;
        using var sheet = new SKBitmap(width, height * strips.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using (var canvas = new SKCanvas(sheet))
        {
            canvas.Clear(SKColors.White);
            for (var i = 0; i < strips.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                var (label, variant) = strips[i];
                using var crop = ScreenCapture.PrepareCrop(frame, label, variant, scale);
                canvas.DrawBitmap(crop, padding, i * height + padding, new SKSamplingOptions());
            }
        }
        var header = System.Text.Encoding.ASCII.GetBytes(FormattableString.Invariant($"P5\n{sheet.Width} {sheet.Height}\n255\n"));
        var tsv = await ScreenCapture.Run(executable,
            ["stdin", "stdout", ..ScreenCapture.EnglishDataArgs(executable), "--psm", "6", "-c", "tessedit_create_tsv=1"],
            cancellation, input: [header, sheet.Bytes], singleThread: true);
        return SplitLabels(tsv, strips.Length, height);
    }

    internal static string[] SplitLabels(string tsv, int slots, int stripHeight)
    {
        var words = Enumerable.Range(0, slots).Select(_ => new List<string>()).ToArray();
        var uncertain = new bool[slots];
        using var reader = new StringReader(tsv);
        while (reader.ReadLine() is { } row)
        {
            var fields = row.Split('\t', 12);
            if (fields.Length != 12 || fields[0] != "5" || string.IsNullOrWhiteSpace(fields[11])) continue;
            if (!int.TryParse(fields[7], CultureInfo.InvariantCulture, out var y) || y < 0 || y >= slots * stripHeight ||
                !int.TryParse(fields[9], CultureInfo.InvariantCulture, out var h) || h <= 0) return Enumerable.Repeat("", slots).ToArray();
            var slot = y / stripHeight;
            if (h > stripHeight - y % stripHeight)
            {
                for (var i = slot; i < slots && i * stripHeight < y + (long)h; i++) uncertain[i] = true;
            }
            else words[slot].Add(fields[11].Trim());
        }
        return words.Select((row, i) => uncertain[i] ? "" : string.Join(' ', row)).ToArray();
    }
}
