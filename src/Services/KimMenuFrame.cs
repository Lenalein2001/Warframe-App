using SkiaSharp;

namespace WarframeCompanion.Services;

// Detect the wide green title bar and the light conversation pane beneath it.
// The colour check only gates OCR. The guide still requires a complete reply match.
internal static class KimMenuFrame
{
    internal static SKRectI? Find(SKBitmap frame)
    {
        int stride = Math.Max(2, frame.Width / 108);
        int rowStep = Math.Max(2, frame.Height / 245);
        for (int y = frame.Height / 12; y <= frame.Height / 2; y += rowStep)
        {
            int left = -1, right = -1;
            for (int x = stride; x < frame.Width; x += stride)
            {
                var colour = frame.GetPixel(x, y);
                bool green = colour.Red >= 48 && colour.Green - colour.Red >= 15 &&
                    colour.Green - colour.Blue >= 8 && colour.Green - colour.Red <= 58;
                if (!green) continue;
                if (left < 0 || x - right > stride * 5) left = x;
                right = x;
                int span = right - left;
                if (span < frame.Width * .34) continue;
                int probeY = y + (int)(span * .12);
                if (probeY >= frame.Height) continue;
                if (GuiGray(frame.GetPixel(left + span * 3 / 5, probeY)) &&
                    GuiGray(frame.GetPixel(left + span * 4 / 5, probeY)))
                {
                    // Finish measuring the bar before locating the pane to its right.
                    int end = right;
                    for (int probeX = right + stride; probeX < frame.Width && probeX - end <= stride * 5; probeX += stride)
                    {
                        var next = frame.GetPixel(probeX, y);
                        if (next.Red >= 48 && next.Green - next.Red is >= 15 and <= 58 &&
                            next.Green - next.Blue >= 8) end = probeX;
                    }
                    span = end - left;
                    var box = new SKRectI(left + (int)(span * .18), y,
                        Math.Min(frame.Width, end + stride), Math.Min(frame.Height, y + (int)(span * .58)));
                    return box;
                }
            }
        }
        return null;
    }

    private static bool GuiGray(SKColor colour) => colour.Red >= 145 && Math.Abs(colour.Green - colour.Red) <= 14 &&
        Math.Abs(colour.Blue - colour.Red) <= 14;

    internal static ulong Signature(SKBitmap frame, SKRectI pane)
    {
        // Only fingerprint the bottom of the pane. Incoming messages and the
        // background can change independently of the visible reply choices.
        ulong hash = 14695981039346656037;
        int step = Math.Max(2, pane.Width / 380);
        for (int y = pane.Top + pane.Height * 3 / 5; y < pane.Bottom - step * 2; y += step)
            for (int x = pane.Left; x < pane.Right; x += step)
                hash = (hash ^ (frame.GetPixel(x, y).Red < 100 ? 1UL : 0UL)) * 1099511628211;
        return hash;
    }

    internal static async Task<KimScreenshot.Line[]> ReadChat(SKBitmap frame, SKRectI pane, string executable, CancellationToken cancellation)
    {
        var chat = new SKRectI(pane.Left, pane.Top + pane.Height / 12, pane.Right, pane.Bottom);
        var choiceTop = pane.Top + pane.Height * 55 / 100 - chat.Top;
        using var bitmap = new SKBitmap();
        if (!frame.ExtractSubset(bitmap, chat)) return [];
        using var enlarged = bitmap.Width < 950 ? bitmap.Resize(new SKImageInfo(bitmap.Width * 2, bitmap.Height * 2),
            new SKSamplingOptions(SKCubicResampler.CatmullRom)) : null;
        if (enlarged != null) choiceTop *= 2;
        var lines = await KimScreenshot.ReadBitmap(enlarged ?? bitmap, executable, cancellation, seconds: 3);
        // Earlier messages can supply the opening, but only the lower pane
        // supplies the current reply buttons.
        return lines.Select(line => line.Y < choiceTop ? line with { Bullet = null } : line).ToArray();
    }
}
