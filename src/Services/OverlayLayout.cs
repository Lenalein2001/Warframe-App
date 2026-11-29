using System.Drawing;

namespace WarframeCompanion.Services;

public static class OverlayLayout
{
    public static Rectangle[] Boxes(OverlayRequest request)
    {
        var u = request.Unit; var midX = request.X + request.Width / 2.0; var midY = request.Y + request.Height / 2.0;
        if (request.Kind == "farming")
        {
            int Scale(double n) => (int)Math.Round(n * u);
            var rows = Math.Clamp(J.A(request.Result, "rows").Count(), 1, 4);
            var width = Math.Clamp(Scale(370), 1, request.Width);
            var height = Math.Clamp(Scale(27 + 34 * rows + (J.N(request.Result, "more") > 0 ? 22 : 0)), 1, request.Height);
            var margin = Scale(16);
            return [new(request.X + Math.Max(0, request.Width - width - margin), request.Y + Math.Min(margin, request.Height - height), width, height)];
        }
        if (request.Kind == "riven") return [new((int)(midX + 162 * u), (int)(midY - 95 * u), (int)(330 * u), (int)((154 + 44 * Math.Max(1, J.A(request.Result, "stats").Count())) * u))];
        var cards = (int)J.N(request.Result, "cards"); var count = cards == 0 ? 1 : cards; var cardWidth = cards == 0 ? 484.0 : 242.0;
        return Enumerable.Range(0, count).Select(k =>
        {
            var left = (k - count / 2.0) * cardWidth + 4; var width = cardWidth - 8; var at = 52.0; var h = (request.RewardStyle == "compact" ? 48 : 86) * u;
            if (request.Above)
            {
                at = 326; var right = left + width;
                if (count % 2 == 1 && k == count / 2) at = 423;
                else if (right > -70 && left < 70) { if (left < 0) width = -70 - left; else { width = right - 70; left = 70; } }
            }
            return new Rectangle((int)Math.Round(midX + left * u), (int)Math.Round(midY - at * u - (request.Above ? h : 0)), Math.Max(1, (int)Math.Round(width * u)), Math.Max(1, (int)Math.Round(h)));
        }).ToArray();
    }
}
