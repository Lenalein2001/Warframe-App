using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
using SkiaSharp;

namespace WarframeCompanion.Services;

public static class NativeEngine
{
    public static (ulong Device, ulong File) FileIdentity(string path)
    {
        if (FileIdentityNative(path, out var device, out var file) != 1) throw new IOException("Cannot identify the game log file.");
        return (device, file);
    }
    [DllImport("warframe_native", EntryPoint = "wfc_file_identity", CallingConvention = CallingConvention.Cdecl)]
    private static extern int FileIdentityNative([MarshalAs(UnmanagedType.LPUTF8Str)] string path, out ulong device, out ulong file);
    internal static (ulong Device, ulong File) FileIdentity(SafeFileHandle handle)
    {
        if (OpenFileIdentity(handle, out var device, out var file) != 1) throw new IOException("Cannot identify the open game log.");
        return (device, file);
    }
    [DllImport("warframe_native", EntryPoint = "wfc_open_file_identity", CallingConvention = CallingConvention.Cdecl)]
    private static extern int OpenFileIdentity(SafeFileHandle handle, out ulong device, out ulong file);
    static NativeEngine() { if (Version() != 1) throw new IOException("Native engine ABI does not match the application."); }
    public static byte[] Unlzma(byte[] input)
    {
        var output = new byte[8 * 1024 * 1024]; var size = UnlzmaNative(input, (nuint)input.Length, output, (nuint)output.Length);
        if (size < 0) throw new IOException("Invalid or oversized LZMA export index."); return output.AsSpan(0, checked((int)size)).ToArray();
    }
    public static double Similarity(string a, string b)
    {
        var aa = Encoding.UTF8.GetBytes(a); var bb = Encoding.UTF8.GetBytes(b); var score = SimilarityNative(aa, (nuint)aa.Length, bb, (nuint)bb.Length);
        if (score < 0) throw new ArgumentException("OCR match exceeds the native engine bounds."); return score;
    }
    public static int Find(byte[] data, int length, byte[] needle, int offset = 0)
    {
        if (offset < 0 || length < offset || length > data.Length) throw new ArgumentOutOfRangeException(nameof(offset));
        var pinned = GCHandle.Alloc(data, GCHandleType.Pinned);
        try { return checked((int)FindNative(pinned.AddrOfPinnedObject() + offset, (nuint)(length - offset), needle, (nuint)needle.Length)); }
        finally { pinned.Free(); }
    }
    internal enum LabelKind { Uniform, Neutral, Color, DarkColor }
    internal static LabelKind ClassifyLabel(SKBitmap frame, SKRectI area)
    {
        using var crop = new SKBitmap();
        if (frame.ColorType != SKColorType.Bgra8888 || !frame.ExtractSubset(crop, area)) return LabelKind.Color;
        var kind = LabelKindNative(crop.GetPixels(), crop.Width, crop.Height, crop.RowBytes);
        GC.KeepAlive(crop);
        return kind switch { 0 => LabelKind.Uniform, 1 => LabelKind.Neutral, 3 => LabelKind.DarkColor, _ => LabelKind.Color };
    }
    [DllImport("warframe_native", EntryPoint = "wfc_label_kind", CallingConvention = CallingConvention.Cdecl)]
    private static extern int LabelKindNative(nint pixels, int width, int height, int stride);
    internal static ulong OwnerDigits(SKBitmap frame, SKRectI area, int length)
    {
        using var crop = new SKBitmap();
        if (frame.ColorType != SKColorType.Bgra8888 || !frame.ExtractSubset(crop, area)) return 0;
        var digits = OwnerDigitsNative(crop.GetPixels(), crop.Width, crop.Height, crop.RowBytes, length);
        GC.KeepAlive(crop);
        return digits;
    }
    [DllImport("warframe_native", EntryPoint = "wfc_owner_digits", CallingConvention = CallingConvention.Cdecl)]
    private static extern ulong OwnerDigitsNative(nint pixels, int width, int height, int stride, int length);
    internal static bool OwnerDigitConflict(SKBitmap frame, SKRectI area, string name)
    {
        if (area.Height is < 18 or > 64 || name.Length is < 2 or > 32 || !name.Any(char.IsAsciiDigit) ||
            !name.All(char.IsAscii)) return false;
        uint stems = 0, loops = 0, zeros = 0;
        for (int i = 0; i < name.Length; ++i)
        {
            if (name[i] is 'I' or 'i' or 'l') stems |= 1U << i;
            if (name[i] is 'O' or 'o') loops |= 1U << i;
            if (name[i] == '0') zeros |= 1U << i;
        }
        if ((stems | loops | zeros) == 0) return false;
        using var crop = new SKBitmap();
        if (frame.ColorType != SKColorType.Bgra8888 || !frame.ExtractSubset(crop, area)) return false;
        var conflict = OwnerDigitConflictNative(crop.GetPixels(), crop.Width, crop.Height, crop.RowBytes,
            name.Length, stems, loops, zeros);
        GC.KeepAlive(crop);
        return conflict != 0;
    }
    [DllImport("warframe_native", EntryPoint = "wfc_owner_digit_conflict", CallingConvention = CallingConvention.Cdecl)]
    private static extern int OwnerDigitConflictNative(nint pixels, int width, int height, int stride, int length,
        uint stems, uint loops, uint zeros);
    public static void Prepare(SKBitmap bitmap, int variant)
    {
        if (bitmap.ColorType != SKColorType.Bgra8888) throw new ArgumentException("OCR requires BGRA pixels.");
        if (PrepareNative(bitmap.GetPixels(), bitmap.Width, bitmap.Height, bitmap.RowBytes, variant) != 1) throw new IOException("Invalid OCR pixel buffer.");
    }
    public static byte[] Rgb(SKBitmap bitmap)
    {
        if (bitmap.ColorType != SKColorType.Bgra8888 || (long)bitmap.Width * bitmap.Height > 40_000_000)
            throw new ArgumentException("OCR requires a bounded BGRA image.");
        var output = new byte[checked(bitmap.Width * bitmap.Height * 3)];
        if (RgbNative(bitmap.GetPixels(), bitmap.Width, bitmap.Height, bitmap.RowBytes, output, (nuint)output.Length) != 1)
            throw new IOException("Invalid OCR pixel buffer.");
        return output;
    }
    [DllImport("warframe_native", EntryPoint = "wfc_bgra_to_rgb", CallingConvention = CallingConvention.Cdecl)]
    private static extern int RgbNative(nint pixels, int width, int height, int stride, [Out] byte[] output, nuint capacity);
    public static RewardLayout? Layout(SKBitmap bitmap, double? scale)
    {
        using var converted = bitmap.ColorType == SKColorType.Bgra8888 ? null : bitmap.Copy(SKColorType.Bgra8888);
        var frame = converted ?? bitmap;
        var cards = LayoutNative(frame.GetPixels(), frame.Width, frame.Height, frame.RowBytes, scale ?? 0, out var found);
        if (cards < 0) throw new IOException("Invalid reward pixel buffer.");
        return cards == 0 ? null : new(cards, found, Math.Min(frame.Width / 1920.0, frame.Height / 1080.0) * found);
    }
    internal static string[]? ReadRewardLabels(SKBitmap sheet, int cards)
    {
        if (!OperatingSystem.IsWindows() || sheet.ColorType != SKColorType.Gray8 || sheet.RowBytes != sheet.Width ||
            cards is < 1 or > 4 || sheet.Height % cards != 0) return null;
        var buffer = new byte[2052];
        var length = ReadLabelsNative(sheet.GetPixels(), (nuint)sheet.ByteCount, sheet.Width, sheet.Height / cards, cards, buffer, (nuint)buffer.Length);
        GC.KeepAlive(sheet);
        if (length <= 0 || length > buffer.Length) return null;
        var labels = Encoding.UTF8.GetString(buffer, 0, length).Split('\n');
        return labels.Length == cards ? labels : null;
    }
    [DllImport("warframe_native", EntryPoint = "wfc_read_reward_labels", CallingConvention = CallingConvention.Cdecl)]
    private static extern int ReadLabelsNative(nint gray, nuint size, int width, int stripHeight, int cards, [Out] byte[] output, nuint capacity);
    [DllImport("warframe_native", EntryPoint = "wfc_abi_version", CallingConvention = CallingConvention.Cdecl)] private static extern int Version();
    [DllImport("warframe_native", EntryPoint = "wfc_unlzma", CallingConvention = CallingConvention.Cdecl)] private static extern long UnlzmaNative(byte[] data, nuint size, byte[] output, nuint capacity);
    [DllImport("warframe_native", EntryPoint = "wfc_find", CallingConvention = CallingConvention.Cdecl)] private static extern long FindNative(nint data, nuint size, byte[] needle, nuint count);
    [DllImport("warframe_native", EntryPoint = "wfc_prepare_bgra", CallingConvention = CallingConvention.Cdecl)] private static extern int PrepareNative(nint pixels, int width, int height, int stride, int threshold);
    [DllImport("warframe_native", EntryPoint = "wfc_similarity", CallingConvention = CallingConvention.Cdecl)] private static extern double SimilarityNative(byte[] a, nuint na, byte[] b, nuint nb);
    [DllImport("warframe_native", EntryPoint = "wfc_reward_layout", CallingConvention = CallingConvention.Cdecl)] private static extern int LayoutNative(nint pixels, int width, int height, int stride, double scale, out double found);
}
