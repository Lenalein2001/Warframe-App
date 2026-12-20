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
            slots = PendingSlots(rows, slots, fast);
            if (slots.Length == 0) return ("Windows OCR", rows);
            visible = slots.Select(i => labels[i]).ToArray();
            neutral = slots.All(i => kinds[i] == NativeEngine.LabelKind.Neutral);
        }
        var reads = await ReadLabels(frame, visible, executable, cancellation, neutral);
        if (!neutral && reads.All(row => row.All(string.IsNullOrWhiteSpace)))
            reads = await ReadLabels(frame, visible, executable, cancellation, luminance: true);
        for (var i = 0; i < slots.Length; i++) rows[slots[i]] = reads[i];
        return (fast == null ? "Tesseract" : "Windows OCR + Tesseract", rows);
    }

    // Keep a single gap in its original slot. When several names are
    // unclear, Tesseract does better with the context of the whole sheet.
    internal static int[] PendingSlots(string[][] rows, int[] slots, string?[] exact)
    {
        if (exact.Length != slots.Length || exact.Count(string.IsNullOrEmpty) > 1) return slots;
        var missing = -1;
        for (var i = 0; i < slots.Length; i++)
        {
            if (exact[i] is { Length: > 0 } name) rows[slots[i]] = [name];
            else missing = slots[i];
        }
        return missing < 0 ? [] : [missing];
    }

    private static async Task<string[][]> ReadLabels(SKBitmap frame, SKRectI[] labels, string executable, CancellationToken cancellation,
        bool luminance)
    {
        // Keep lettering at a consistent size across game resolutions. Exclude
        // the bottom of the artwork, but keep both lines of wrapped names.
        var sourceWidth = labels.Max(r => r.Width);
        // Pair thin strokes with a wider gold mask. Limit magnification of
        // artwork and compression artifacts on the first Tesseract sheet.
        var scale = (sourceWidth < 160 ? 352 : 384) / (double)sourceWidth;
        int[] variants = luminance ? [0] : [7, 6];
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

    // The native timeout starts after Windows has created its OCR engine.
    // Bound initialization too, and skip WinRT while a timed-out call drains.
    internal sealed class WindowsReader(Func<SKBitmap, int, string[]?> recognize)
    {
        private int busy;

        internal async Task<string[]?> Read(SKBitmap sheet, int cards, CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            if (Interlocked.Exchange(ref busy, 1) != 0) return null;
            // Only the prepared grayscale strips can outlive the caller.
            // The caller can safely reuse its canvas or dispose the frame.
            SKBitmap? copy = null;
            Task<string[]?> pending;
            try
            {
                copy = sheet.Copy() ?? throw new IOException("Could not copy the OCR labels.");
                pending = Task.Run(() =>
                {
                    try { using (copy) return recognize(copy, cards); }
                    finally { Volatile.Write(ref busy, 0); }
                });
            }
            catch
            {
                copy?.Dispose();
                Volatile.Write(ref busy, 0);
                throw;
            }
            try { return await pending.WaitAsync(TimeSpan.FromMilliseconds(210), cancellation); }
            catch (TimeoutException) { return null; }
        }
    }

    private static readonly WindowsReader Windows = new(NativeEngine.ReadRewardLabels);

    private static Task<string?[]?> TryFastLabels(SKBitmap frame, SKRectI[] labels, RewardMatcher matcher,
        bool neutral, CancellationToken cancellation) => Task.Run(async () =>
    {
        const int padding = 16;
        var (width, height) = labels[0].Width switch
        {
            < 160 => (448, 100),
            < 200 => (576, 118),
            < 242 => (640, 110),
            _ => (640, 132)
        };
        var stride = height + 2 * padding;
        using var sheet = new SKBitmap(width + 2 * padding, stride * labels.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        // Keep the visible labels together. On large
        // cards average the antialiased strokes before isolating gold on
        // the retry. Only the label strips need the extra resize.
        var exact = new string?[labels.Length];
        (int Variant, int? PrefilterWidth)[] passes = neutral ? [(0, null)]
            : labels[0].Width < 160 ? [(6, null), (0, null), (5, null)]
            : labels[0].Width > 320 ? [(5, null), (5, 288), (6, null), (8, null)]
            : [(5, null), (6, null), (8, null), (0, null)];
        for (var pass = 0; pass < passes.Length; pass++)
        {
            var (variant, prefilterWidth) = passes[pass];
            // JPEG compression can remove gold from otherwise clear strokes.
            // Try luminance before the narrow mask on small cards.
            if (variant == 5 && labels[0].Width < 160 && exact.Count(string.IsNullOrEmpty) != 1) break;
            canvas.Clear(SKColors.White);
            for (var i = 0; i < labels.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                using var crop = ScreenCapture.PrepareCrop(frame, TextArea(labels[i]), variant,
                    size: new SKSizeI(width, height), prefilterWidth: prefilterWidth);
                canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
            }
            var result = await Windows.Read(sheet, labels.Length, cancellation);
            cancellation.ThrowIfCancellationRequested();
            if (result == null || !MergeExact(exact, result, matcher)) return null;
            if (exact.All(s => s != null)) return exact;
            // A selected card can have pale lettering while the others are gold.
            // Isolate its highlights before processing the entire sheet again.
            if (pass == 0 && !neutral && labels.Length > 1 && exact.Count(string.IsNullOrEmpty) == 1)
            {
                var missing = Array.IndexOf(exact, null);
                using var single = new SKBitmap(sheet.Width, stride, SKColorType.Gray8, SKAlphaType.Opaque);
                using var one = new SKCanvas(single);
                one.Clear(SKColors.White);
                using var pale = ScreenCapture.PrepareCrop(frame, TextArea(labels[missing]), 9, size: new SKSizeI(width, height));
                one.DrawBitmap(pale, padding, padding, new SKSamplingOptions());
                if (await Windows.Read(single, 1, cancellation) is [var word] && matcher.ExactName(word) is { } name)
                {
                    exact[missing] = name;
                    return exact;
                }
            }
        }
        return exact.Length > 1 && exact.Count(string.IsNullOrEmpty) == 1 ? exact : null;
    }, cancellation);

    // Both passes describe the same frame and slot geometry. Never combine
    // partial words or choose between two different complete catalog names.
    internal static bool MergeExact(string?[] exact, string[] reads, RewardMatcher matcher)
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
            int[] variants = width < 160 ? [4, 7, 6, 8, 0] : [9, 4, 8, 0];
            var strips = variants.SelectMany(v => slots.Select(i => (TextArea(labels[i], width < 160), v))).ToArray();
            var scale = (width < 160 ? 352.0 : 448.0) / width;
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

    // The platform badge moves with the length of the name. Sample seven
    // rows through its solid strokes, allowing for the split in the PC icon.
    // Other badges that lack a clear boundary are deliberately unsupported.
    private static (int Left, bool Highlighted)? OwnerBadge(SKBitmap frame, double center, double row, double unit)
    {
        int start = -1, last = -1, ink = 0, light = 0;
        (int Left, bool Highlighted)? edge = null;
        // At fractional scales a three-pixel split can cover four sample
        // positions. Still require solid strokes and a unique full badge.
        var maxGap = unit < 1 ? 4 : 3;
        for (var col = 0; col <= 114 + maxGap; col++)
        {
            var x = (int)Math.Round(center + col * unit);
            int hits = 0, bright = 0;
            if (col < 114 && x >= 0 && x < frame.Width)
                for (var offset = -6; offset <= 6; offset += 2)
                {
                    var y = (int)Math.Round(row + offset * unit);
                    if (y < 0 || y >= frame.Height) return null;
                    var c = frame.GetPixel(x, y);
                    if (c.Red >= 155 && c.Green >= 132 && c.Red - c.Green is >= -5 and < 55 &&
                        (c.Red - c.Blue > 45 || c.Blue > 205))
                    {
                        hits++;
                        if (c.Green >= 196 && c.Blue >= 125) bright++;
                    }
                }
            // Downsampling can erase one horizontal stroke and widen the
            // split in the PC badge. Still require the full badge span.
            if (hits >= (unit < 1 ? 4 : 5))
            {
                if (start < 0) start = col;
                last = col;
                ink++;
                if (bright >= 4) light++;
            }
            else if (start >= 0 && col - last > maxGap)
            {
                if (ink >= 11 && last - start is >= 11 and <= 24)
                {
                    if (edge != null) return null;
                    edge = ((int)Math.Round(center + (start - 1) * unit), light * 2 > ink);
                }
                start = -1;
                ink = light = 0;
            }
        }
        return edge;
    }

    // At reveal each player normally starts on their own reward. After that
    // the names follow selections, so never use later frames to fill gaps.
    internal static async Task<string[]?> ReadOwners(SKBitmap frame, int cards, double unit, string player,
        string executable, CancellationToken cancellation, double? midline = null)
    {
        if (cards is < 1 or > 4 || !(unit is >= .4 and <= 6) || string.IsNullOrWhiteSpace(player)) return null;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        limit.CancelAfter(900);
        string[]? fast = null;
        try
        {
            var areas = new SKRectI[cards];
            var localSlot = -1;
            for (var i = 0; i < cards; i++)
            {
                var center = frame.Width / 2.0 + (i - (cards - 1) / 2.0) * 242 * unit;
                var mid = midline ?? frame.Height / 2.0;
                if (OwnerBadge(frame, center, mid - 26 * unit, unit) is not { } badge ||
                    OwnerBadge(frame, center, mid, unit) != null) return null;
                if (badge.Highlighted)
                {
                    if (localSlot >= 0) return null;
                    localSlot = i;
                }
                var area = new SKRectI((int)(center - 120 * unit), (int)(mid - 41 * unit),
                    badge.Left, (int)Math.Round(mid - 14 * unit));
                if (area.Left < 0 || area.Right > frame.Width || area.Top < 0 ||
                    NativeEngine.ClassifyLabel(frame, area) == NativeEngine.LabelKind.Uniform) return null;
                areas[i] = area;
            }
            if (localSlot < 0) return null;
            // Read the same opening frame twice. Never recover a name from a later
            // selection or let a fuzzy match between player names assign a slot.
            var reads = new List<string[]>();
            if (OperatingSystem.IsWindows())
            {
                foreach (var color in new[] { true, false })
                {
                    limit.Token.ThrowIfCancellationRequested();
                    var pass = await ReadPlayerSheet(frame, areas, localSlot, unit, color, limit.Token);
                    if (pass == null) break;
                    reads.Add(pass);
                }
                fast = OwnerNames(reads, localSlot, player);
                if (fast != null && fast.All(s => s.Length > 0)) return fast;
            }

            // Batch fallback into one process. Keep ambiguous slots empty.
            var missing = Enumerable.Range(0, cards).Where(i => fast == null || fast[i] == "").ToArray();
            // Textured backgrounds can be as bright as the gold text. Compare
            // channel contrast with distance from gold and local edge contrast
            // in one Tesseract call. Keep luminance for the highlighted name.
            var strips = missing.Select(i => (areas[i], i == localSlot ? 9 : 7))
                .Concat(missing.Select(i => (areas[i], i == localSlot ? 0 : 5)))
                .Concat(missing.Select(i => (areas[i], i == localSlot ? 7 : 8))).ToArray();
            var fallback = await ReadStrips(frame, strips, Math.Max(2, 3 / unit), executable, limit.Token,
                minimumConfidence: 65);
            foreach (var pass in fallback.Chunk(missing.Length))
            {
                var row = Enumerable.Repeat("", cards).ToArray();
                for (var i = 0; i < missing.Length; i++) row[missing[i]] = pass[i];
                reads.Add(row);
            }
            return OwnerNames(reads, localSlot, player);
        }
        catch (Exception e) when (e is IOException or Core.InventoryException or OperationCanceledException or
            System.ComponentModel.Win32Exception or UnauthorizedAccessException)
        {
            // Fallback failure doesn't invalidate names already confirmed by
            // both Windows passes. Cancellation by a screen change still wins.
            return cancellation.IsCancellationRequested ? null : fast;
        }
    }

    private static async Task<string[]?> ReadPlayerSheet(SKBitmap frame, SKRectI[] areas, int localSlot,
        double unit, bool color, CancellationToken cancellation)
    {
        var scale = color ? 2 : 1.75;
        var stride = 32 + (int)(28 * scale);
        var width = ((int)Math.Ceiling(areas.Max(a => a.Width) * scale / unit) + 35) & ~3;
        using var sheet = new SKBitmap(width, stride * areas.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        canvas.Clear(SKColors.White);
        for (var i = 0; i < areas.Length; i++)
        {
            var variant = i == localSlot ? (color ? 9 : 0) : (color ? 7 : 5);
            using var crop = ScreenCapture.PrepareCrop(frame, areas[i], variant, scale / unit);
            canvas.DrawBitmap(crop, 16, i * stride + 16, new SKSamplingOptions());
        }
        return await Windows.Read(sheet, areas.Length, cancellation);
    }

    internal static string[]? OwnerNames(List<string[]> passes, int localSlot, string player)
    {
        if (!passes.Any(row => string.Equals(row[localSlot], player, StringComparison.OrdinalIgnoreCase))) return null;
        var hints = new string[passes[0].Length];
        var seen = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < hints.Length; i++)
        {
            if (i == localSlot) { hints[i] = "You"; continue; }
            var candidates = passes.Select(row => row[i])
                .Where(s => s.Length is >= 2 and <= 32 && s.All(c => char.IsLetterOrDigit(c) || c is '.' or '_' or '-'))
                .GroupBy(s => s, StringComparer.OrdinalIgnoreCase)
                .Where(g => g.Count() >= 2).ToArray();
            if (candidates.Length != 1) { hints[i] = ""; continue; }
            var name = candidates[0].Key;
            if (name.Equals(player, StringComparison.OrdinalIgnoreCase) ||
                name.Equals("You", StringComparison.OrdinalIgnoreCase)) return null;
            // OCR can turn R1ver into River. Suppress both conflicting picks
            // without discarding a separately verified teammate.
            if (seen.TryAdd(name, i)) hints[i] = name;
            else hints[i] = hints[seen[name]] = "";
        }
        return hints.Length == 1 || hints.Count(s => s.Length > 0) > 1 ? hints : null;
    }

    private static async Task<string[]> ReadStrips(SKBitmap frame, (SKRectI Label, int Variant)[] strips,
        double scale, string executable, CancellationToken cancellation, int minimumConfidence = 0)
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
        return SplitLabels(tsv, strips.Length, height, minimumConfidence);
    }

    internal static string[] SplitLabels(string tsv, int slots, int stripHeight, int minimumConfidence = 0)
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
            if (minimumConfidence > 0 && (!double.TryParse(fields[10], NumberStyles.Float, CultureInfo.InvariantCulture, out var confidence)
                || !double.IsFinite(confidence) || confidence < minimumConfidence)) uncertain[slot] = true;
            if (h > stripHeight - y % stripHeight)
            {
                for (var i = slot; i < slots && i * stripHeight < y + (long)h; i++) uncertain[i] = true;
            }
            else words[slot].Add(fields[11].Trim());
        }
        return words.Select((row, i) => uncertain[i] ? "" : string.Join(' ', row)).ToArray();
    }
}
