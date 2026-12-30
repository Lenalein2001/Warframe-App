using System.Globalization;
using SkiaSharp;

namespace WarframeCompanion.Services;

internal static class RewardOcr
{
    internal sealed record CardScan(string Engine, string[][] Rows, int RetriedSlot = -1)
    {
        internal bool HasBlank => Rows.Any(row => row.All(string.IsNullOrWhiteSpace));
    }

    // Keep an empty array for a genuinely uniform strip. A read that yielded
    // no words is different: it can still benefit from a second crop.
    internal static async Task<CardScan> ReadCards(SKBitmap frame, SKRectI[] labels,
        RewardMatcher matcher, string executable, CancellationToken cancellation)
    {
        var kinds = labels.Select(label => NativeEngine.ClassifyLabel(frame, TextArea(label))).ToArray();
        var slots = Enumerable.Range(0, labels.Length).Where(i => kinds[i] != NativeEngine.LabelKind.Uniform).ToArray();
        var rows = Enumerable.Range(0, labels.Length).Select(_ => Array.Empty<string>()).ToArray();
        if (slots.Length == 0) return new("No visible text", rows);
        var visible = slots.Select(i => labels[i]).ToArray();
        var neutral = slots.All(i => kinds[i] == NativeEngine.LabelKind.Neutral);
        var fast = OperatingSystem.IsWindows() ?
            await TryFastLabels(frame, visible, slots.Select(i => kinds[i]).ToArray(), matcher, neutral, cancellation) : null;
        if (fast != null)
        {
            slots = PendingSlots(rows, slots, fast);
            if (slots.Length == 0) return new("Windows OCR", rows);
            visible = slots.Select(i => labels[i]).ToArray();
            neutral = slots.All(i => kinds[i] == NativeEngine.LabelKind.Neutral);
        }
        var textured = slots.Any(i => kinds[i] == NativeEngine.LabelKind.Color);
        // A single stubborn card would otherwise start Tesseract again
        // for its retry. Check the four complementary masks in one pass.
        if (fast != null && visible.Length == 1 && visible[0].Width >= 200 && !neutral)
        {
            var label = visible[0];
            var area = TextArea(label);
            var scale = (label.Width <= 320 ? 384d : 448d) / label.Width;
            var batch = await ReadStrips(frame, [(area, 7), (area, 9), (area, 4), (area, 0)],
                scale, executable, cancellation);
            rows[slots[0]] = batch;
            return new("Windows OCR + Tesseract", rows, slots[0]);
        }
        var reads = await ReadLabels(frame, visible, executable, cancellation, neutral, textured);
        if (!neutral && reads.All(row => row.All(string.IsNullOrWhiteSpace)))
            reads = await ReadLabels(frame, visible, executable, cancellation, luminance: true);
        ApplyPortableReads(rows, slots, fast, reads);
        return new(fast == null ? "Tesseract" : "Windows OCR + Tesseract", rows);
    }

    internal static void ApplyPortableReads(string[][] rows, int[] slots, string?[]? exact, string[][] reads)
    {
        for (var i = 0; i < slots.Length; i++)
        {
            // With several unresolved names, keep the full Tesseract sheet.
            // The exact Windows reads are still evidence, but contradictory
            // strong readings will be rejected by MatchRow. A single missing
            // slot has already been separated from the original Windows rows.
            rows[slots[i]] = exact?.Length == slots.Length && exact[i] is { Length: > 0 } known
                ? [known, .. reads[i]] : reads[i];
        }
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

    // At small sizes, separate gold lettering from similarly colored artwork
    // before scaling. The native column filter accepts at most 64 rows.
    private const int ColumnContrast = 10;
    private static bool SmallLabel(SKRectI label) => label.Width < 200 && label.Height <= 64;

    private static async Task<string[][]> ReadLabels(SKBitmap frame, SKRectI[] labels, string executable, CancellationToken cancellation,
        bool luminance, bool textured = false)
    {
        // Keep lettering at a consistent size across game resolutions. Exclude
        // the bottom of the artwork, but keep both lines of wrapped names.
        var sourceWidth = labels.Max(r => r.Width);
        // Pair thin strokes with a wider gold mask. Limit magnification of
        // artwork and compression artifacts on the first Tesseract sheet.
        var scale = (sourceWidth < 160 ? 352 : 384) / (double)sourceWidth;
        int[] variants = luminance ? [0] : textured && labels.All(SmallLabel)
            ? [ColumnContrast, 7] : [7, 6];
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

    private static Task<string?[]?> TryFastLabels(SKBitmap frame, SKRectI[] labels, NativeEngine.LabelKind[] kinds, RewardMatcher matcher,
        bool neutral, CancellationToken cancellation) => Task.Run(async () =>
    {
        const int padding = 16;
        // Textured tiny cards need the wider sheet to separate fine strokes.
        // Very large labels on a dark background benefit from downsampling.
        var compact = !neutral && labels[0].Width is >= 242 and <= 320;
        var textured = kinds.Contains(NativeEngine.LabelKind.Color);
        var (width, height) = labels[0].Width switch
        {
            < 136 when !textured => (448, 108),
            < 160 => (576, 127),
            < 200 => (576, 118),
            < 242 => (640, 110),
            _ when compact => (352, 74),
            _ when !neutral && !textured => (576, 127),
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
            : labels[0].Width < 160 ? [(7, null), (0, null)]
            : labels[0].Width > 320 ? [(5, null), (5, 288), (6, null), (8, null)]
            : [(5, null), (6, null), (8, null), (0, null)];
        // Only prepend luminance when a label can benefit from it at this size.
        bool PreferLuminance(int i) => labels[i].Width >= 160 &&
            kinds[i] is NativeEngine.LabelKind.Neutral or NativeEngine.LabelKind.DarkColor;
        var adaptiveFirstPass = !neutral && Enumerable.Range(0, labels.Length).Any(PreferLuminance);
        int FirstFilter(int i) => PreferLuminance(i) ? 0 : 5;
        if (adaptiveFirstPass)
            passes = [(0, null), ..passes];
        var triedPale = false;
        var triedGap = false;
        for (var pass = 0; pass < passes.Length; pass++)
        {
            var (variant, prefilterWidth) = passes[pass];
            canvas.Clear(SKColors.White);
            for (var i = 0; i < labels.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                // Adapt the first strip to each card, including a pale selected
                // card among gold labels. Later passes use the usual masks.
                var filter = adaptiveFirstPass && pass == 0 ? FirstFilter(i) : variant;
                if (pass == 0 && kinds[i] == NativeEngine.LabelKind.Color && SmallLabel(labels[i]))
                    filter = ColumnContrast;
                using var crop = ScreenCapture.PrepareCrop(frame, TextArea(labels[i]), filter,
                    size: new SKSizeI(width, height), prefilterWidth: prefilterWidth);
                canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
            }
            var result = await Windows.Read(sheet, labels.Length, cancellation);
            cancellation.ThrowIfCancellationRequested();
            if (result == null || !MergeExact(exact, result, matcher)) return null;
            if (exact.All(s => s != null)) return exact;
            // A pair of wrapped names can lose a word after resizing. Retry
            // at the original scale before sending a whole sheet to Tesseract.
            if (compact && pass == 0 && exact.Count(string.IsNullOrEmpty) > 1)
            {
                var masks = Enumerable.Range(0, labels.Length).Select(i => (labels[i], FirstFilter(i), (int?)null)).ToArray();
                var large = await ReadMasks(frame, masks, 640, 132, cancellation);
                if (large == null || !MergeExact(exact, large, matcher)) return null;
                if (exact.All(s => s != null)) return exact;
            }
            // A tiny pale selection can disappear alongside several gold
            // labels. Preserve more of the top line while isolating highlights.
            if (pass == 0 && textured && labels[0].Width < 160 && exact.Count(string.IsNullOrEmpty) > 1)
            {
                var masks = labels.Select(label => (label, 9, (int?)null)).ToArray();
                var pale = await ReadMasks(frame, masks, 384, 71, cancellation, keepTop: true);
                if (pale != null && !MergeExact(exact, pale, matcher)) return null;
                if (exact.All(s => s != null)) return exact;
            }
            // A selected card can have pale lettering while the others are gold.
            if (!triedPale && pass <= (adaptiveFirstPass ? 1 : 0) &&
                !neutral && labels.Length > 1 && exact.Count(string.IsNullOrEmpty) == 1)
            {
                triedPale = true;
                var missing = Array.IndexOf(exact, null);
                if (labels[missing].Width < 200)
                {
                    var pale = await ReadMasks(frame, [(labels[missing], 9, null)], width, height, cancellation);
                    if (pale is [var word] && matcher.ExactName(word) is { } name)
                    {
                        exact[missing] = name;
                        return exact;
                    }
                }
                else
                {
                    triedGap = true;
                    var reads = await ReadGaps(frame, labels, [missing], cancellation);
                    if (reads != null && !MergeGapReads(exact, [missing], reads, matcher)) return null;
                    if (exact[missing] != null) return exact;
                    // Batch the remaining masks for just this card. Preserve the
                    // high-resolution downsample pass without re-reading its neighbors.
                    var variants = passes.Skip(pass + 1)
                        .Select(p => (labels[missing], p.Variant, p.PrefilterWidth)).ToArray();
                    // The compact first pass can blur the component on
                    // wrapped names. Restore its detail on this slot only.
                    var words = await ReadMasks(frame, variants, compact ? 416 : width, compact ? 86 : height, cancellation);
                    if (words != null)
                    {
                        string?[] recovered = [null];
                        foreach (var maskRead in words)
                            if (!MergeExact(recovered, [maskRead], matcher)) return null;
                        exact[missing] = recovered[0];
                    }
                    return exact;
                }
            }
        }
        if (!neutral && !triedGap)
        {
            var gaps = Enumerable.Range(0, labels.Length).Where(i => exact[i] == null).ToArray();
            if (gaps.Length == 1 || (gaps.Length == 2 && labels[0].Width < 160))
            {
                var reads = await ReadGaps(frame, labels, gaps, cancellation);
                if (reads != null && !MergeGapReads(exact, gaps, reads, matcher)) return null;
                if (exact.All(s => s != null)) return exact;
            }
        }
        return exact.Any(name => name != null) ? exact : null;
    }, cancellation);

    // One sheet can hold several cards or several masks for the same card.
    private static async Task<string[]?> ReadMasks(SKBitmap frame, (SKRectI Label, int Filter, int? PrefilterWidth)[] variants,
        int width, int height, CancellationToken cancellation, bool keepTop = false)
    {
        const int padding = 16;
        var stride = height + 2 * padding;
        using var sheet = new SKBitmap(width + 2 * padding, stride * variants.Length, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        canvas.Clear(SKColors.White);
        for (var i = 0; i < variants.Length; ++i)
        {
            cancellation.ThrowIfCancellationRequested();
            var area = variants[i].Label;
            if (keepTop) area.Top += area.Height / 10;
            else area = TextArea(area);
            using var crop = ScreenCapture.PrepareCrop(frame, area, variants[i].Filter,
                size: new SKSizeI(width, height), prefilterWidth: variants[i].PrefilterWidth);
            canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
        }
        return await Windows.Read(sheet, variants.Length, cancellation);
    }

    // Retry an isolated gap before starting Tesseract. Tiny cards can also
    // benefit from two filters per gap when two names are missing.
    private static async Task<string[]?> ReadGaps(SKBitmap frame, SKRectI[] labels, int[] gaps, CancellationToken cancellation)
    {
        const int padding = 16;
        var tinyPair = gaps.Length == 2 && gaps.All(i => SmallLabel(labels[i]));
        var (width, height) = tinyPair ? (352, 88) : (384, 80);
        var stride = height + 2 * padding;
        // Include the pale selection in the same Windows call as the
        // tight gold masks. Keep both lines of the pale label intact.
        int[] filters = gaps.Length == 1 ? [9, 7, 6, 8] : tinyPair ? [ColumnContrast, 7] : [7, 6];
        var count = filters.Length * gaps.Length;
        using var sheet = new SKBitmap(width + 2 * padding, stride * count, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        canvas.Clear(SKColors.White);
        for (var i = 0; i < count; i++)
        {
            cancellation.ThrowIfCancellationRequested();
            var label = labels[gaps[i % gaps.Length]];
            var filter = filters[i / gaps.Length];
            if (filter == ColumnContrast) label.Top += label.Height / 5;
            else label = TextArea(label, tight: filter != 9);
            using var crop = ScreenCapture.PrepareCrop(frame, label, filter, size: new SKSizeI(width, height));
            canvas.DrawBitmap(crop, padding, i * stride + padding, new SKSamplingOptions());
        }
        return await Windows.Read(sheet, count, cancellation);
    }

    internal static bool MergeGapReads(string?[] exact, int[] gaps, string[] reads, RewardMatcher matcher)
    {
        if (gaps.Length is not (1 or 2) || reads.Length != 4) return false;
        var recovered = new string?[gaps.Length];
        foreach (var pass in reads.Chunk(gaps.Length))
            if (!MergeExact(recovered, pass, matcher)) return false;
        for (var i = 0; i < gaps.Length; i++) exact[gaps[i]] = recovered[i];
        return true;
    }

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
        CardScan scan, RewardMatcher matcher, string executable, List<string> text, CancellationToken cancellation)
    {
        var rows = scan.Rows;
        var matches = rows.Select(matcher.MatchRow).ToArray();
        var slots = Enumerable.Range(0, labels.Length)
            .Where(i => i != scan.RetriedSlot && rows[i].Length != 0 && matches[i].NeedsCrop).ToArray();
        var result = matches.Select(m => m.Best).ToArray();
        var single = scan.RetriedSlot;
        if (single >= 0 && matches[single].NeedsCrop)
            result[single] = matcher.MatchVariants(rows[single], result[single]);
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
    internal static (int Left, bool Highlighted)? OwnerBadge(SKBitmap frame, double center, double row, double unit)
    {
        int start = -1, last = -1, ink = 0, light = 0;
        (int Left, bool Highlighted)? edge = null;
        // Antialiasing can dim both inside edges of a split badge. Bridge
        // the extra column only between two substantial halves, once.
        var maxGap = unit < 1 ? 5 : 4;
        var firstHalf = 0;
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
                else if (col - last == maxGap + 1) firstHalf = firstHalf == 0 ? ink : -1;
                last = col;
                ink++;
                if (bright >= 4) light++;
            }
            // End a thin letter stroke before it can join the badge.
            else if (start >= 0 && (col - last > maxGap || col - last == maxGap && ink < 5))
            {
                if (ink >= 11 && last - start is >= 11 and <= 24 &&
                    (firstHalf == 0 || firstHalf >= 5 && ink - firstHalf >= 5))
                {
                    if (edge != null) return null;
                    edge = ((int)Math.Round(center + (start - 1) * unit), light * 2 > ink);
                }
                start = -1;
                ink = light = firstHalf = 0;
            }
        }
        return edge;
    }

    // The local relic is always on the left. Only the opening selections
    // can identify teammates. Never substitute later picks for a missing name.
    internal static async Task<string[]?> ReadOwners(SKBitmap frame, int cards, double unit, string player,
        string executable, CancellationToken cancellation, double? midline = null, Action<string>? unavailable = null,
        WindowsReader? reader = null)
    {
        string[]? Skip(string reason)
        {
            unavailable?.Invoke(reason);
            return null;
        }
        if (cards is < 2 or > 4 || !(unit is >= .4 and <= 6) || string.IsNullOrWhiteSpace(player)) return null;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        limit.CancelAfter(900);
        var areas = new SKRectI[cards];
        var remote = new List<int>(cards - 1);
        string[]? fast = null;
        var tiny = OperatingSystem.IsWindows() && unit < .6;
        var small = unit is >= .6 and < .9;
        var verify = new bool[cards];
        var textured = new bool[cards];
        string[]? CheckedNames(string[]? names)
        {
            if (names == null) return null;
            // Touching digits can fool both readers. Incomplete segmentation
            // can only veto an existing name.
            foreach (var slot in remote)
                if (names[slot].Length > 0 && NativeEngine.OwnerDigitConflict(frame, areas[slot], names[slot]))
                    names[slot] = "";
            return remote.Any(i => names[i].Length > 0) ? names : null;
        }
        try
        {
            // A second row anywhere means selections have moved. Check the
            // entire row first so an empty column cannot obscure a stack.
            var mid = midline ?? frame.Height / 2.0;
            double Center(int i) => frame.Width / 2.0 + (i - (cards - 1) / 2.0) * 242 * unit;
            for (var i = 0; i < cards; i++)
                if (OwnerBadge(frame, Center(i), mid, unit) != null) return Skip("stacked");
            for (var i = 1; i < cards; i++)
            {
                var center = Center(i);
                // The platform mark can sit a few pixels above or below the
                // baseline. Check the same opening frame at adjacent heights.
                var mark = OwnerBadge(frame, center, mid - 26 * unit, unit)
                    ?? OwnerBadge(frame, center, mid - 28 * unit, unit)
                    ?? OwnerBadge(frame, center, mid - 24 * unit, unit);
                if (mark is not { } badge) return Skip("badges");
                // The highlight tracks the current pick, not the relic source.
                if (badge.Highlighted) return Skip("moved");
                var area = new SKRectI((int)(center - 120 * unit), (int)(mid - 41 * unit),
                    badge.Left, (int)Math.Round(mid - 14 * unit));
                if (area.Left < 0 || area.Right > frame.Width || area.Top < 0) return null;
                var kind = NativeEngine.ClassifyLabel(frame, area);
                if (kind == NativeEngine.LabelKind.Uniform) continue;
                textured[i] = kind == NativeEngine.LabelKind.Color;
                verify[i] = tiny || small || textured[i];
                areas[i] = area;
                remote.Add(i);
            }
            if (remote.Count == 0) return Skip("empty");
            var reads = new List<string[]>();
            var useColumnContrast = OperatingSystem.IsWindows() && remote.All(i => areas[i].Height <= 64);
            // Compare each engine's reading to the same opening glyphs before counting votes.
            var shapes = new Dictionary<(int Slot, int Length), ulong>();
            ulong Digits(int slot, int length)
            {
                if (!shapes.TryGetValue((slot, length), out var digits))
                    shapes[(slot, length)] = digits = NativeEngine.OwnerDigits(frame, areas[slot], length);
                return digits;
            }
            // Both engines read dense strips. Restore physical slots before voting.
            void AddPass(IReadOnlyList<int> slots, string[] pass)
            {
                var row = Enumerable.Repeat("", cards).ToArray();
                for (var i = 0; i < slots.Count; ++i)
                {
                    var slot = slots[i];
                    row[slot] = pass[i];
                    var name = row[slot];
                    if (name.Length is < 2 or > 32 || !name.All(char.IsAscii)) continue;
                    if (name.AsSpan().IndexOfAny("iIlLoO") < 0) continue;
                    var digits = Digits(slot, name.Length);
                    if (digits != 0) row[slot] = RestoreDigits(name, digits);
                }
                reads.Add(row);
            }
            async Task ReadWindows()
            {
                var strips = remote.Select(i => areas[i]).ToArray();
                var contrast = useColumnContrast ? ColumnContrast : 0;
                (int Mask, double Scale)[] passes = unit switch
                {
                    < .6 => [(contrast, 1.5), (7, 1.75), (contrast, 2.3), (4, 2)],
                    < .9 => [(contrast, 1.5), (7, 2d), (8, 1.5), (8, 2.5)],
                    _ => [(contrast, 1.75), (7, 2d), (8, 2d), (8, 2.5)]
                };
                // Windows accepts up to four strips. Pair masks on small
                // squads so a blank first mask cannot end a one-name read.
                foreach (var batch in passes.Chunk(strips.Length <= 2 ? 2 : 1))
                {
                    if (reads.Count == 3 && fast == null) break;
                    limit.Token.ThrowIfCancellationRequested();
                    var sheet = await ReadPlayerSheet(reader ?? Windows, frame, strips, batch, unit, limit.Token);
                    if (sheet == null) break;
                    foreach (var pass in sheet.Chunk(remote.Count)) AddPass(remote, pass);
                    if (reads.Count < 2) continue;
                    fast = OwnerNames(reads, player, small);
                    if (fast == null) continue;
                    foreach (var slot in remote)
                        verify[slot] |= NeedsNameCheck(fast[slot]);
                    if (!remote.All(i => fast[i].Length > 0)) continue;
                    // Two filters in the same Windows call can drop the same
                    // separator. Check bare numeric tags on the next sheet.
                    if (batch.Length == 2 && reads.Count == 2 &&
                        remote.Any(i => !verify[i] && char.IsAsciiDigit(fast[i][^1]) && fast[i].All(char.IsAsciiLetterOrDigit)))
                        continue;
                    break;
                }
            }

            async Task<(string[] Text, int[] ExtraSlots)> ReadFallback(int[] slots)
            {
                // Batch independent contrast masks in one Tesseract call.
                var contrast = useColumnContrast ? ColumnContrast : 5;
                int[] masks = tiny ? [contrast, 8, 7] :
                    OperatingSystem.IsWindows() ? [7, contrast, 8] : [7, 5, 8, 4];
                // On bright artwork the gold filter can be the only readable strip
                // if Windows OCR is unavailable. Add red-minus-blue in the same
                // sheet, only for textured labels. On dark panels filter 8
                // already uses that filter and must not earn a second vote.
                int[] extra = OperatingSystem.IsWindows() && !tiny
                    ? slots.Where(i => textured[i]).ToArray() : [];
                var strips = masks.SelectMany(mask => slots.Select(i => (areas[i], mask)))
                    .Concat(extra.Select(i => (areas[i], 4))).ToArray();
                var scale = tiny || small ? 2 : useColumnContrast && unit < 1.8 ? 2.5 : 3;
                var text = await ReadStrips(frame, strips, scale / unit, executable, limit.Token,
                    minimumConfidence: 65);
                return (text, extra);
            }

            // When all names require independent verification, start both
            // readers together. Always drain the shared frame before disposal.
            var verificationSlots = OperatingSystem.IsWindows() && remote.All(i => verify[i]) ? remote.ToArray() : null;
            var verification = verificationSlots == null ? null : ReadFallback(verificationSlots);
            (string[] Text, int[] ExtraSlots)? fallback = null;
            try
            {
                if (OperatingSystem.IsWindows()) await ReadWindows();
            }
            finally
            {
                if (verification != null) fallback = await verification;
            }
            var missing = verificationSlots ?? remote.Where(i => fast == null || fast[i] == "" || verify[i]).ToArray();
            if (missing.Length == 0) return CheckedNames(fast);
            fallback ??= await ReadFallback(missing);
            var firstFallback = reads.Count;
            var (text, extraSlots) = fallback.Value;
            var regularCount = text.Length - extraSlots.Length;
            foreach (var pass in text.Take(regularCount).Chunk(missing.Length))
                AddPass(missing, pass);
            if (extraSlots.Length > 0) AddPass(extraSlots, text[regularCount..]);
            var agreed = OwnerNames(reads, player, small);
            if (agreed != null)
                foreach (var slot in remote)
                    verify[slot] |= NeedsNameCheck(agreed[slot]);
            var names = ConfirmOwners(agreed, verify, reads.Skip(firstFallback), small);
            if (tiny && names != null)
            {
                foreach (var i in remote)
                    if (!TinyOwnerAgrees(names[i], i, reads, firstFallback)) names[i] = "";
            }
            return CheckedNames(names);
        }
        catch (Exception e) when (e is IOException or Core.InventoryException or OperationCanceledException or
            System.ComponentModel.Win32Exception or UnauthorizedAccessException)
        {
            if (cancellation.IsCancellationRequested) return null;
            return CheckedNames(ConfirmOwners(fast, verify, [])) ?? Skip(limit.IsCancellationRequested ? "timeout" : "reader");
        }
    }

    // At the end of a tag, a capital I and a lowercase L beside O/0
    // can look identical even across engines. A proven numeric suffix
    // is safe, but don't guess which letter was intended in a mixed one.
    private static bool AmbiguousLetters(string name)
    {
        // A zero beside a straight stem is ambiguous even inside a name.
        if (name.Contains("0I", StringComparison.Ordinal) || name.Contains("0l", StringComparison.Ordinal)) return true;
        var ending = name.AsSpan();
        var start = ending.Length;
        while (start > 0 && ending[start - 1] is 'I' or 'i' or 'l' or 'O' or '0') --start;
        ending = ending[start..];
        return ending.Length >= 2 && ending.IndexOfAny('I', 'i', 'l') >= 0 && ending.IndexOfAny('O', '0') >= 0;
    }

    // A digit within a word can hide another digit at the end (8/s).
    // Require a third vote and independent verification for these tags.
    private static bool EmbeddedDigit(string name) =>
        char.IsAsciiLetter(name[^1]) && name.Any(char.IsAsciiDigit);

    // At small widths Windows can merge two ones into one letter.
    // Also cross-check embedded zeroes and ones in numbered aliases.
    internal static bool NeedsNameCheck(string name)
    {
        if (name.Length == 0) return false;
        if (name.Length <= 4 || AmbiguousSuffix(name) || EmbeddedDigit(name)) return true;
        var text = name.AsSpan();
        if (text[^1] is 'l' or 'i' or 'I' or 'L' && text[^2] is 'l' or 'i' or 'I' or 'L') return true;
        var prefix = text.TrimEnd("0123456789");
        return prefix.Length != text.Length && prefix.IndexOfAny("01OI") >= 0;
    }

    // Both Windows masks can confuse "-11" with "-ll" in either direction,
    // or absorb the last letters of a name into a run of digits.
    internal static bool AmbiguousSuffix(string name)
    {
        var split = name.AsSpan().LastIndexOfAny('-', '_', '.');
        var suffix = name.AsSpan(split + 1);
        if (split > 0 && suffix.IndexOfAny("iIlLoO01") >= 0 && suffix.IndexOfAnyExcept("iIlLoO0123456789") < 0)
            return true;
        var start = name.Length;
        while (start > 0 && char.IsAsciiDigit(name[start - 1])) start--;
        return start > 0 && start + 1 < name.Length && name[start] is '0' or '1';
    }

    // At very small scales even different engines can confuse digits and
    // letters. A damaged fragment counts against a name, never for it.
    internal static bool TinyOwnerAgrees(string name, int slot, List<string[]> reads, int firstFallback)
    {
        if (name.Length == 0) return false;
        int votes = 0, native = 0;
        for (var i = 0; i < reads.Count; ++i)
        {
            var word = reads[i][slot];
            if (word.Length == 0) continue;
            if (!word.Equals(name, StringComparison.OrdinalIgnoreCase)) return false;
            ++votes;
            if (i < firstFallback) ++native;
        }
        return votes >= 3 && native > 0 && native < votes;
    }

    // Two Windows masks can repeat the same misread on small or textured
    // aliases. Require an independent spelling in the same opening slot.
    internal static string[]? ConfirmOwners(string[]? names, bool[] verify, IEnumerable<string[]> fallback, bool small = false)
    {
        if (names == null) return null;
        for (var i = 1; i < names.Length; ++i)
        {
            var name = names[i];
            if (!verify[i] || name.Length == 0) continue;
            // A narrow zero and a capital O can be indistinguishable in a
            // small numbered tag. One matching fallback strip isn't enough.
            var minimum = small && name.Contains('O') && name.Any(char.IsAsciiDigit) ? 2 : 1;
            if (fallback.Count(row => string.Equals(row[i], name, StringComparison.OrdinalIgnoreCase)) < minimum)
                names[i] = "";
        }
        return names.Length > 1 && names.All(s => s is "" or "You") ? null : names;
    }

    internal static string RestoreDigits(string name, ulong digits)
    {
        var result = name.ToCharArray();
        for (int i = 0; i < result.Length; ++i)
        {
            if (result[i] is 'I' or 'i' or 'l' or 'L' && (digits & (1UL << i)) != 0) result[i] = '1';
            if (result[i] is 'O' or 'o' && (digits & (1UL << (32 + i))) != 0) result[i] = '0';
        }
        return new string(result);
    }

    private static async Task<string[]?> ReadPlayerSheet(WindowsReader reader, SKBitmap frame, SKRectI[] areas,
        (int Mask, double Scale)[] batch, double unit, CancellationToken cancellation)
    {
        var largest = batch.Max(p => p.Scale) / unit;
        var stride = 32 + (int)Math.Ceiling(areas.Max(a => a.Height) * largest);
        var width = ((int)Math.Ceiling(areas.Max(a => a.Width) * largest) + 35) & ~3;
        var count = areas.Length * batch.Length;
        using var sheet = new SKBitmap(width, stride * count, SKColorType.Gray8, SKAlphaType.Opaque);
        using var canvas = new SKCanvas(sheet);
        canvas.Clear(SKColors.White);
        for (var i = 0; i < count; i++)
        {
            var (mask, scale) = batch[i / areas.Length];
            using var crop = ScreenCapture.PrepareCrop(frame, areas[i % areas.Length], mask, scale / unit);
            canvas.DrawBitmap(crop, 16, i * stride + 16, new SKSamplingOptions());
        }
        return await reader.Read(sheet, count, cancellation);
    }

    internal static string[]? OwnerNames(List<string[]> passes, string player, bool small = false)
    {
        // A lookalike is evidence against a name, never a way to confirm one.
        // On small frames the right edge of o can vanish, leaving a c.
        static string Fold(string name) => name.ToLowerInvariant()
            .Replace('1', 'i').Replace('l', 'i').Replace('0', 'o').Replace('c', 'o').Replace('8', 's');
        static bool Valid(char c) => char.IsLetterOrDigit(c) || c is '.' or '_' or '-';
        static string RemoveSeparators(string value) => value.Replace("-", "").Replace("_", "").Replace(".", "");
        static bool MissingSeparator(string a, string b) =>
            a.Length != b.Length && string.Equals(RemoveSeparators(a), RemoveSeparators(b), StringComparison.OrdinalIgnoreCase);

        static bool ConflictingFragment(string raw, string name)
        {
            // A stray OCR symbol can split an otherwise complete competing
            // reading. Don't use that reading as a vote for either spelling.
            if (raw.Length <= name.Length || raw.Length > 32 || raw.All(Valid)) return false;
            var clean = new string(raw.Where(Valid).ToArray());
            return clean.Length == name.Length && !clean.Equals(name, StringComparison.OrdinalIgnoreCase);
        }
        if (passes.Count == 0 || passes[0].Length < 2) return null;
        var hints = new string[passes[0].Length];
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var conflicts = new HashSet<string>(StringComparer.Ordinal);
        hints[0] = "You";
        var localKey = Fold(player);
        for (var i = 1; i < hints.Length; i++)
        {
            var groups = passes.Select(row => row[i])
                .Where(s => s.Length is >= 2 and <= 32 && s.All(Valid))
                .GroupBy(s => s, StringComparer.OrdinalIgnoreCase).ToArray();
            // Count repeated evidence even in an unresolved slot. If one
            // slot alternates between R1ver and River, a second slot reading
            // River consistently still cannot safely claim that name.
            foreach (var family in groups.GroupBy(g => Fold(g.Key)))
                if (family.Sum(g => g.Count()) >= 2 && !seen.Add(family.Key))
                    conflicts.Add(family.Key);
            var candidates = groups.Where(g => g.Count() >= 2).ToArray();
            if (candidates.Length != 1) { hints[i] = ""; continue; }
            // Prefer a repeated spelling, then independent corroboration
            // from the last pass when only capitalization differs.
            var candidate = candidates[0];
            var spelling = candidate.Reverse().GroupBy(s => s).MaxBy(g => g.Count())!;
            var name = spelling.Key;
            if (name.Equals(player, StringComparison.OrdinalIgnoreCase) ||
                name.Equals("You", StringComparison.OrdinalIgnoreCase)) return null;
            var key = Fold(name);
            // On a small card, another full-length spelling can be more
            // informative than repeated votes from the same blurry strokes.
            var conflict = groups.Any(g => g != candidate && (Fold(g.Key) == key ||
                small && g.Key.Length == name.Length || MissingSeparator(g.Key, name)));
            var uncertainCase = spelling.Count() == 1 && candidate.Any(s => s.Contains('I') != name.Contains('I'));
            var weakPair = candidate.Count() == 2 && (EmbeddedDigit(name) ||
                passes.Any(row => ConflictingFragment(row[i], name)));
            if (key == localKey || AmbiguousLetters(name) || conflict || uncertainCase || weakPair)
            {
                hints[i] = "";
                continue;
            }
            hints[i] = name;
        }
        for (var i = 1; i < hints.Length; i++)
            if (conflicts.Contains(Fold(hints[i]))) hints[i] = "";
        return hints.Skip(1).Any(s => s.Length > 0) ? hints : null;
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
