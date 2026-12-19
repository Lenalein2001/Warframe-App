using System.Globalization;
using SkiaSharp;

namespace WarframeCompanion.Services;

internal static class RewardOcr
{
    internal static Task<string[]> ReadLabels(SKBitmap frame, SKRectI[] labels, string executable, CancellationToken cancellation,
        bool luminance = false)
    {
        // Keep lettering at a consistent size across game resolutions. Exclude
        // the bottom of the artwork, but keep both lines of wrapped names.
        const int labelWidth = 448;
        var scale = labelWidth / (double)labels.Max(r => r.Width);
        var strips = labels.Select(label => (TextArea(label), luminance ? 0 : 4)).ToArray();
        return ReadStrips(frame, strips, scale, executable, cancellation);
    }

    private static SKRectI TextArea(SKRectI label)
    {
        label.Top += label.Height / 4;
        return label;
    }

    // Run WinRT off the log watcher so a login or screen-close event can
    // invalidate this read even while Windows is recognizing the labels.
    internal static Task<string[]?> TryFastLabels(SKBitmap frame, SKRectI[] labels, RewardMatcher matcher,
        CancellationToken cancellation) => Task.Run(() =>
    {
        const int width = 640, padding = 16;
        var small = labels[0].Width < 242;
        var height = small ? 110 : 132;
        var stride = height + 2 * padding;
        using var sheet = new SKBitmap(width + 2 * padding, stride * labels.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        // Keep the entire row together, including blank slots. A softer
        // second pass helps when downsampling has changed the gold lettering.
        for (var variant = 5; variant <= (small ? 6 : 5); variant++)
        {
            canvas.Clear(SKColors.White);
            for (var i = 0; i < labels.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                using var crop = ScreenCapture.PrepareCrop(frame, TextArea(labels[i]), variant, size: new SKSizeI(width, height));
                canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
            }
            var result = NativeEngine.ReadRewardLabels(sheet, labels.Length);
            cancellation.ThrowIfCancellationRequested();
            if (result == null) break;
            if (result.All(matcher.IsExact)) return result;
        }
        return null;
    }, cancellation);

    // Keep each alternate contrast treatment of the same card separate in
    // the TSV. This costs one process even when a label needs all four.
    internal static Task<string[]> ReadVariants(SKBitmap frame, SKRectI label, string executable, CancellationToken cancellation) =>
        ReadStrips(frame, [(label, 4), (label, 2), (label, 3), (label, 0)], 2, executable, cancellation);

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
            cancellation, input: [header, sheet.Bytes]);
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
