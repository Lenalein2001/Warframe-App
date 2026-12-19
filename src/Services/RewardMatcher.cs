using System.Text.RegularExpressions;

namespace WarframeCompanion.Services;

// One index per captured screen. All slots and their alternate crops share
// the same catalog without retaining any recognized text between scans.
internal sealed class RewardMatcher
{
    private sealed record Entry(string Name, string Label, int WordCount, string? Component);
    private readonly Dictionary<string, string?> exact = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<Entry>> byHead = new(StringComparer.Ordinal);

    // Narrow lettering can merge "Prime" with the adjacent name or part.
    // Restore the word boundary before checking the component, even for "PrimeB".
    private static string[] Tokens(string value) =>
        Regex.Replace(value.ToLowerInvariant().Replace("prime", " prime ", StringComparison.Ordinal), "[^a-z0-9 ]", " ")
            .Split(' ', StringSplitOptions.RemoveEmptyEntries);

    public RewardMatcher(IEnumerable<string> names)
    {
        foreach (var name in names)
        {
            var words = Tokens(name);
            if (words.Length == 0) continue;
            var label = string.Join(' ', words);
            if (!exact.TryAdd(label, name)) exact[label] = null;
            var prime = Array.IndexOf(words, "prime");
            var component = prime >= 0 && prime + 1 < words.Length ? words[prime + 1] : null;
            if (!byHead.TryGetValue(words[0], out var entries)) byHead[words[0]] = entries = [];
            entries.Add(new(name, label, words.Length, component));
        }
    }

    // The shortcut must match the complete label. A prefix, noisy substring
    // or ambiguous catalog key needs the normal OCR and matching pipeline.
    internal bool IsExact(string text) => text.Length is > 0 and <= 512 &&
        exact.GetValueOrDefault(string.Join(' ', Tokens(text))) != null;

    public (string? Name, double Score) Match(string text)
    {
        if (text.Length > 512) return (null, 0);
        var words = Tokens(text);
        if (words.Length is 0 or > 32) return (null, 0);
        if (exact.TryGetValue(string.Join(' ', words), out var match)) return (match, match == null ? 0 : 1);
        var hasPrime = words.Contains("prime");
        var candidates = new HashSet<string>();
        foreach (var word in words.Distinct())
        {
            var heads = byHead.Keys.Where(h => CouldMatch(h, word, .7))
                .Select(h => (Head: h, Score: NativeEngine.Similarity(h, word))).Where(h => h.Score >= .7)
                .OrderByDescending(h => h.Score).ThenByDescending(h => h.Head, StringComparer.Ordinal).Take(3);
            foreach (var head in heads) candidates.Add(head.Head);
        }
        var hits = new List<(string Name, double Score)>();
        foreach (var entry in candidates.SelectMany(head => byHead[head]))
        {
            var need = entry.Name.Length <= 6 ? .95 : .72;
            var best = 0.0;
            for (var width = Math.Max(1, entry.WordCount - 1); width <= entry.WordCount + 1; width++)
            {
                var count = Math.Min(width, words.Length);
                for (var start = 0; start + count <= words.Length; start++)
                {
                    // Check the component in the candidate's own window. There
                    // can be extra text from the artwork before the real label.
                    if (hasPrime && entry.Component is { } part)
                    {
                        var prime = Array.IndexOf(words, "prime", start, count);
                        if (prime < 0 || prime + 1 >= start + count || NativeEngine.Similarity(part, words[prime + 1]) < .7) continue;
                    }
                    var value = string.Join(" ", words, start, count);
                    if (CouldMatch(value, entry.Label, need)) best = Math.Max(best, NativeEngine.Similarity(value, entry.Label));
                }
                if (width >= words.Length) break;
            }
            if (best >= need) hits.Add((entry.Name, best));
        }
        return BestDistinct(hits);
    }

    internal (string? Name, double Score) MatchVariants(IEnumerable<string> reads) =>
        BestDistinct(reads.Distinct().Select(Match).Where(m => m.Name != null)
            .GroupBy(m => m.Name!).Select(g => (g.Key, g.Max(m => m.Score))));

    private static (string? Name, double Score) BestDistinct(IEnumerable<(string Name, double Score)> hits)
    {
        var top = hits.OrderByDescending(h => h.Score).Take(2).ToArray();
        if (top.Length == 0 || top.Length > 1 && top[0].Score - top[1].Score < .02) return (null, 0);
        return top[0];
    }

    private static bool CouldMatch(string a, string b, double minimum) =>
        2.0 * Math.Min(a.Length, b.Length) >= minimum * (a.Length + b.Length);
}
