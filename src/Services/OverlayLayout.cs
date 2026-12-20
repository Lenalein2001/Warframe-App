using System.Drawing;

namespace WarframeCompanion.Services;

public static class OverlayLayout
{
    public static Rectangle FarmingDisplay(Rectangle window, Rectangle primary, IEnumerable<(Rectangle Bounds, Rectangle Work)> displays)
    {
        var best = primary;
        long largest = 0;
        foreach (var (bounds, work) in displays)
        {
            if (work.Width <= 0 || work.Height <= 0) continue;
            var overlap = Rectangle.Intersect(window, bounds);
            var pixels = (long)overlap.Width * overlap.Height;
            if (pixels <= 0 || pixels < largest || pixels == largest && work != primary) continue;
            largest = pixels;
            best = work;
        }
        return best;
    }

    public static Rectangle[] Boxes(OverlayRequest request)
    {
        var u = request.Unit; var midX = request.X + request.Width / 2.0; var midY = request.Y + request.Height / 2.0;
        if (request.Kind == "kim")
        {
            var replies = J.A(request.Result, "replies").ToArray();
            var width = Math.Clamp((int)(455 * u), 1, request.Width);
            var textLines = replies.Take(4).Sum(reply => Math.Max(1, ((J.S(reply, "text")?.Length ?? 0) + 39) / 40));
            var rule = J.S(request.Result, "rule") ?? "";
            // Reserve room for earlier dialogue wording so it can arrive without reopening the HUD.
            var conditional = rule.Length > 0 ? 168 + 16 * ((rule.Length + 45) / 46) : 0;
            if (J.S(request.Result, "otherwise") is { Length: > 0 } alternate) conditional += 8 + 16 * ((alternate.Length + 45) / 46);
            var height = Math.Clamp((int)((42 + 19 * textLines + 6 * Math.Min(replies.Length, 4) + conditional + (replies.Length > 4 ? 40 : 0)) * u), 1, request.Height);
            var margin = (int)(14 * u);
            return [new(request.X + Math.Max(0, request.Width - width - margin), request.Y + Math.Min(margin, request.Height - height), width, height)];
        }
        if (request.Kind == "farming")
        {
            int Scale(double n) => (int)Math.Round(n * u);
            var rows = Math.Clamp(J.A(request.Result, "rows").Count(), 1, 4);
            var width = Math.Clamp(Scale(370), 1, request.Width);
            // Reserve room for confirmed counts so a late sync can update the existing window.
            var height = Math.Clamp(Scale(27 + 34 * rows + (J.N(request.Result, "more") > 0 ? 22 : 0)
                + (request.Result["fissure"] == null ? 0 : 36)), 1, request.Height);
            var margin = Scale(16);
            var spaceX = request.Width - width;
            var spaceY = request.Height - height;
            var x = request.FarmingAnchor switch {
                "top-left" or "bottom-left" => Math.Min(margin, spaceX),
                "top-center" or "bottom-center" => spaceX / 2,
                _ => Math.Max(0, spaceX - margin)
            };
            var y = request.FarmingAnchor.StartsWith("bottom-", StringComparison.Ordinal) ? Math.Max(0, spaceY - margin) : Math.Min(margin, spaceY);
            return [new(request.X + x, request.Y + y, width, height)];
        }
        if (request.Kind == "riven") return [new((int)(midX + 162 * u), (int)(midY - 95 * u), (int)(330 * u), (int)((154 + 44 * Math.Max(1, J.A(request.Result, "stats").Count())) * u))];
        var cards = (int)J.N(request.Result, "cards"); var count = cards == 0 ? 1 : cards; var cardWidth = cards == 0 ? 484.0 : 242.0;
        return Enumerable.Range(0, count).Select(k =>
        {
            var left = (k - count / 2.0) * cardWidth + 4; var width = cardWidth - 8; var at = 52.0;
            var showOwners = J.B(request.Result["ownerSpace"]) || request.Result["ownerHints"] != null;
            if (request.Above)
            {
                at = 326; var right = left + width;
                if (count % 2 == 1 && k == count / 2) at = 423;
                else if (right > -70 && left < 70) { if (left < 0) width = -70 - left; else { width = right - 70; left = 70; } }
            }
            // Around the countdown the compact panels need a separate line
            // for collection counts. Keep their bottom edges aligned.
            var compactHeight = width < 200 ? 66 : 48;
            var h = ((request.RewardStyle == "compact" ? compactHeight : 86) + (showOwners ? 18 : 0)) * u;
            return new Rectangle((int)Math.Round(midX + left * u), (int)Math.Round(midY - at * u - (request.Above ? h : 0)), Math.Max(1, (int)Math.Round(width * u)), Math.Max(1, (int)Math.Round(h)));
        }).ToArray();
    }
}
