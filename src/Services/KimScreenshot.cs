using System.Globalization;
using SkiaSharp;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

internal static class KimScreenshot
{
    internal const int MaxBytes = 10 * 1024 * 1024;
    internal const int MaxEncodedLength = (MaxBytes + 2) / 3 * 4;
    internal const int MaxRequestBytes = MaxEncodedLength + 32;

    internal sealed record Line(string Text, int X, int Y, int Height, int? Bullet);
    private sealed record Word(string Text, int X, int Y, int Height);

    internal static async Task<Line[]> Read(string? image, string executable, CancellationToken cancellation)
    {
        if (image is not { Length: > 0 and <= MaxEncodedLength })
            throw new InventoryException("Choose a PNG or JPEG screenshot up to 10 MB.");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(image); }
        catch (FormatException) { throw new InventoryException("Couldn't read that screenshot."); }
        ReadOnlySpan<byte> pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
        ReadOnlySpan<byte> jpegSignature = [0xff, 0xd8, 0xff];
        bool png = bytes.AsSpan().StartsWith(pngSignature);
        bool jpeg = bytes.AsSpan().StartsWith(jpegSignature);
        if (bytes.Length > MaxBytes || (!png && !jpeg))
            throw new InventoryException("Choose a valid PNG or JPEG screenshot up to 10 MB.");
        using var stream = new SKMemoryStream(bytes);
        using var codec = SKCodec.Create(stream);
        if (codec is not { EncodedFormat: SKEncodedImageFormat.Png or SKEncodedImageFormat.Jpeg } ||
            codec.Info.Width is < 2 or > 8192 || codec.Info.Height is < 2 or > 8192 ||
            (long)codec.Info.Width * codec.Info.Height > 16_000_000)
            throw new InventoryException("Choose a valid PNG or JPEG screenshot up to 10 MB and 16 megapixels.");
        using var bitmap = SKBitmap.Decode(codec, codec.Info.WithColorType(SKColorType.Bgra8888))
            ?? throw new InventoryException("Couldn't decode that screenshot.");
        return await ReadBitmap(bitmap, executable, cancellation, 12);
    }

    internal static async Task<Line[]> ReadBitmap(SKBitmap bitmap, string executable, CancellationToken cancellation, int seconds)
    {
        using var converted = bitmap.ColorType == SKColorType.Bgra8888 ? null :
            bitmap.Copy(SKColorType.Bgra8888) ?? throw new InventoryException("Couldn't read the screenshot pixels.");
        var pixels = converted ?? bitmap;
        try
        {
            // The optional executable supports PPM and ships without the tsv config file.
            var tsv = await ScreenCapture.Run(executable,
                ["stdin", "stdout", ..ScreenCapture.EnglishDataArgs(executable), "--psm", "11", "-c", "tessedit_create_tsv=1"],
                cancellation, seconds, [ScreenCapture.PpmHeader(pixels), NativeEngine.Rgb(pixels)]);
            return ReadLines(tsv);
        }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            throw new InventoryException("Reading the screenshot timed out. Try cropping it to the KIM chat.");
        }
    }

    internal static Line[] ReadLines(string tsv)
    {
        var lines = new Dictionary<(string Block, string Paragraph, string Line), List<Word>>();
        using var reader = new StringReader(tsv);
        while (reader.ReadLine() is { } row)
        {
            var columns = row.Split('\t', 12);
            if (columns.Length != 12 || columns[0] != "5" || string.IsNullOrWhiteSpace(columns[11]) ||
                !int.TryParse(columns[6], CultureInfo.InvariantCulture, out var x) ||
                !int.TryParse(columns[7], CultureInfo.InvariantCulture, out var y) ||
                !int.TryParse(columns[9], CultureInfo.InvariantCulture, out var height) || height <= 0) continue;
            var key = (columns[2], columns[3], columns[4]);
            if (!lines.TryGetValue(key, out var words)) lines[key] = words = [];
            words.Add(new(columns[11].Trim(), x, y, height));
        }
        var rows = lines.Values.Where(words => words.Count > 0).Select(words =>
        {
            var first = words[0];
            // Tesseract reads KIM's diamond as a star, dot, or currency symbol.
            int? bullet = words.Count > 1 && first.Text.Length <= 3 && first.Text.All(character => !char.IsLetterOrDigit(character)) &&
                words[1].X - first.X >= 6 ? first.X : null;
            var content = words.Skip(bullet.HasValue ? 1 : 0).ToArray();
            return new Line(string.Join(' ', content.Select(word => word.Text)), content[0].X,
                content.Min(word => word.Y), content.Max(word => word.Height), bullet);
        }).OrderBy(line => line.Y).ThenBy(line => line.X).TakeLast(160).ToArray();
        // Sparse OCR can place a small diamond in its own text block.
        // Pair only a unique text row on the same baseline to its right.
        var markers = new HashSet<int>();
        for (int i = 0; i < rows.Length; i++)
        {
            var mark = rows[i];
            if (mark.Bullet != null || mark.Text is not ("•" or "♦" or "◆" or "*" or ".")) continue;
            int target = -1;
            for (int j = 0; j < rows.Length; j++)
            {
                var row = rows[j];
                int dx = row.X - mark.X;
                if (row.Bullet != null || dx < 6 || dx > row.Height * 2.5 ||
                    mark.Y + mark.Height / 2 < row.Y || mark.Y + mark.Height / 2 > row.Y + row.Height ||
                    !row.Text.Any(char.IsLetterOrDigit)) continue;
                if (target >= 0) { target = -1; break; }
                target = j;
            }
            if (target < 0) continue;
            rows[target] = rows[target] with { Bullet = mark.X };
            markers.Add(i);
        }
        return markers.Count == 0 ? rows : rows.Where((_, i) => !markers.Contains(i)).ToArray();
    }
}
