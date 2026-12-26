using System.IO.Enumeration;
using System.Security.Cryptography;
using SkiaSharp;

namespace WarframeCompanion.Services;

internal static class RewardSampleStore
{
    internal const int Limit = 20;
    internal const int NameLimit = 2_000;
    internal static string Folder(bool namesOnly) => namesOnly ? "ocr-reward-names" : "ocr-samples";
    private static readonly object Gate = new();

    // Read filenames directly from the directory buffer. Recount each slot
    // to respect external changes without allocating a path per saved crop.
    private static int CountPngs(string path, int limit)
    {
        var entries = new FileSystemEnumerable<byte>(path, static (ref FileSystemEntry _) => 0,
            new EnumerationOptions { AttributesToSkip = 0, IgnoreInaccessible = false })
        {
            ShouldIncludePredicate = static (ref FileSystemEntry entry) =>
                entry.FileName.EndsWith(".png", OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal)
        };
        return entries.Take(limit).Count();
    }

    internal static int Count(string dataDirectory, bool namesOnly = false)
    {
        try
        {
            lock (Gate)
            {
                var directory = new DirectoryInfo(Path.Combine(Path.GetFullPath(dataDirectory), Folder(namesOnly)));
                return PlainDirectoryTree(directory) ? CountPngs(directory.FullName, namesOnly ? NameLimit : Limit) : -1;
            }
        }
        catch (FileNotFoundException) { return 0; }
        catch (DirectoryNotFoundException) { return 0; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or NotSupportedException or System.Security.SecurityException)
        {
            return -1;
        }
    }

    internal static bool Save(string dataDirectory, SKBitmap bitmap, int cards, double unit,
        Func<bool>? stillCurrent = null, bool namesOnly = false)
    {
        try
        {
            if (bitmap == null || bitmap.Handle == IntPtr.Zero ||
                bitmap.Width is < 2 or > 8192 || bitmap.Height is < 2 or > 8192 ||
                (long)bitmap.Width * bitmap.Height > 40_000_000 || bitmap.GetPixels() == IntPtr.Zero ||
                cards is < 1 or > 4 || !(unit is >= .4 and <= 6)) return false;

            var cx = bitmap.Width / 2.0;
            var cy = bitmap.Height / 2.0;
            var halfWidth = cards * 121 * unit;
            if (cx < halfWidth || cy < 151 * unit) return false;
            if (!namesOnly)
            {
                var strip = new SKRectI((int)Math.Ceiling(cx - halfWidth), (int)Math.Ceiling(cy - 151 * unit),
                    (int)Math.Floor(cx + halfWidth), (int)Math.Floor(cy - 13 * unit));
                return SaveArea(dataDirectory, bitmap, strip, false, stillCurrent);
            }

            // Same two-line text region as reward OCR, rounded inward.
            // Never include the rarity rail or the player list below it.
            var saved = false;
            for (var slot = 0; slot < cards; slot++)
            {
                if (stillCurrent?.Invoke() == false) break;
                var left = cx - halfWidth + 242 * unit * slot;
                var label = new SKRectI((int)Math.Ceiling(left), (int)Math.Ceiling(cy - 132 * unit),
                    (int)Math.Floor(left + 242 * unit), (int)Math.Floor(cy - 78 * unit));
                if (NativeEngine.ClassifyLabel(bitmap, label) == NativeEngine.LabelKind.Uniform) continue;
                saved |= SaveArea(dataDirectory, bitmap, label, true, stillCurrent);
            }
            return saved;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or NotSupportedException or System.Security.SecurityException)
        {
            return false; // Optional samples must never interrupt recognition.
        }
    }

    private static bool SaveArea(string dataDirectory, SKBitmap bitmap, SKRectI area, bool namesOnly, Func<bool>? stillCurrent)
    {
        var limit = namesOnly ? NameLimit : Limit;
        lock (Gate)
        {
            var root = Path.GetFullPath(dataDirectory);
            if (!PlainDirectoryTree(new DirectoryInfo(root))) return false;
            var directory = Path.Combine(root, Folder(namesOnly));
            // Inspect an existing directory before using it. In particular,
            // do not pass an existing symbolic link to CreateDirectory.
            try
            {
                if ((File.GetAttributes(directory) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) !=
                    FileAttributes.Directory) return false;
            }
            catch (FileNotFoundException) { Directory.CreateDirectory(directory); }
            catch (DirectoryNotFoundException) { Directory.CreateDirectory(directory); }
            if (!PlainDirectoryTree(new DirectoryInfo(directory)) ||
                CountPngs(directory, limit) >= limit)
                return false;

            // Only diagnostic strips need the original dimensions for replay.
            using var crop = new SKBitmap();
            if (!bitmap.ExtractSubset(crop, area)) return false;
            using var redacted = new SKBitmap(namesOnly ? area.Width : bitmap.Width,
                namesOnly ? area.Height : bitmap.Height, SKColorType.Bgra8888, SKAlphaType.Opaque);
            if (redacted.GetPixels() == IntPtr.Zero) return false;
            using (var canvas = new SKCanvas(redacted))
            {
                canvas.Clear(SKColors.Black);
                canvas.DrawBitmap(crop, namesOnly ? 0 : area.Left, namesOnly ? 0 : area.Top, new SKSamplingOptions());
            }
            using var encoded = redacted.Encode(SKEncodedImageFormat.Png, 100);
            if (encoded == null || encoded.Size == 0 || encoded.Size > 64 * 1024 * 1024) return false;
            var hash = Convert.ToHexString(SHA256.HashData(encoded.AsSpan())).ToLowerInvariant();
            var target = Path.Combine(directory, hash + ".png");
            if (File.Exists(target)) return false;

            // Publish only completed PNGs, without replacing an earlier sample.
            var temporary = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".tmp");
            bool created = false;
            try
            {
                using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    file.Write(encoded.AsSpan());
                }
                if (stillCurrent?.Invoke() == false) return false;
                File.Move(temporary, target);
                created = false;
                return true;
            }
            finally
            {
                if (created) File.Delete(temporary);
            }
        }
    }

    private static bool PlainDirectoryTree(DirectoryInfo directory)
    {
        // Check the ancestors before touching any potentially redirected child.
        if (directory.Parent is { } parent && !PlainDirectoryTree(parent)) return false;
        var attributes = File.GetAttributes(directory.FullName);
        return (attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == FileAttributes.Directory;
    }
}
