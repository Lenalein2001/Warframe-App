using System.Text.RegularExpressions;

namespace WarframeCompanion.Services;

// One index per captured screen. All slots and their alternate crops share
// the same catalog without retaining any recognized text between scans.
internal sealed class RewardMatcher
{
    private sealed record Entry(string Name, string Label, int WordCount, string? Component);
    private readonly Dictionary<string, string?> exact = new(StringComparer.Ordinal);
    private readonly Dictionary<(string Head, string Label), string?> joined = [];
    private readonly Dictionary<string, List<Entry>> byHead = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<Entry>> byPrimeName = new(StringComparer.Ordinal);
    private readonly Dictionary<string, HashSet<string>> partSuffixes = new(StringComparer.Ordinal);

    // Narrow lettering can merge "Prime" with the adjacent name or part.
    // Restore the word boundary before checking the component, even for "PrimeB".
    private static string[] Tokens(string value)
    {
        var text = Regex.Replace(value.ToLowerInvariant().Replace("prime", " prime ", StringComparison.Ordinal), "[^a-z0-9 ]", " ");
        // The game prints "2 X" while the drop table uses "2X".
        if (text.Contains('x')) text = Regex.Replace(text, @"\b(\d+) +x\b", "$1x");
        return text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
    }

    public RewardMatcher(IEnumerable<string> names)
    {
        foreach (var name in names)
        {
            var words = Tokens(name);
            if (words.Length == 0) continue;
            var label = string.Join(' ', words);
            if (!exact.TryAdd(label, name)) exact[label] = null;
            var compact = (words[0], string.Concat(words));
            if (!joined.TryAdd(compact, name)) joined[compact] = null;
            var prime = Array.IndexOf(words, "prime");
            var component = prime >= 0 && prime + 1 < words.Length ? words[prime + 1] : null;
            var entry = new Entry(name, label, words.Length, component);
            if (!byHead.TryGetValue(words[0], out var entries)) byHead[words[0]] = entries = [];
            entries.Add(entry);
            if (prime > 0)
            {
                var nameKey = prime == 1 ? words[0] : string.Concat(words.AsSpan(0, prime));
                if (!byPrimeName.TryGetValue(nameKey, out var parts)) byPrimeName[nameKey] = parts = [];
                parts.Add(prime == 1 ? entry : new(name, nameKey + " " + string.Join(' ', words, prime, words.Length - prime),
                    words.Length - prime + 1, component));
            }
            if (component != null)
            {
                if (!partSuffixes.TryGetValue(component, out var suffixes)) partSuffixes[component] = suffixes = [];
                for (var i = prime + 2; i < words.Length; i++) suffixes.Add(words[i]);
            }
        }
    }

    // The shortcut must match the complete label. A prefix, noisy substring
    // or ambiguous catalog key needs the normal OCR and matching pipeline.
    internal string? ExactName(string text)
    {
        if (text.Length is 0 or > 512) return null;
        var words = Tokens(text);
        if (exact.TryGetValue(string.Join(' ', words), out var name)) return name;
        // Windows sometimes inserts spaces inside words such as "Pri me"
        // and "Bl ueprint". Require every letter and a unique catalog key.
        // Keep the first word intact. Split prefixes like "Ak Bronco"
        // still need the full weapon and component checks.
        if (words.Length < 3 || !text.All(c => char.IsAsciiLetter(c) || char.IsWhiteSpace(c))) return null;
        return joined.GetValueOrDefault((words[0], string.Concat(words)));
    }

    internal bool IsExact(string text) => ExactName(text) != null;

    public (string? Name, double Score) Match(string text)
    {
        if (text.Length > 512) return (null, 0);
        var words = Tokens(text);
        if (words.Length is 0 or > 32) return (null, 0);
        if (exact.TryGetValue(string.Join(' ', words), out var match)) return (match, match == null ? 0 : 1);
        // A shorter fuzzy window would silently turn a multiple into one.
        // Ignore artwork before a quantity, but require the full catalog label.
        var marker = Array.LastIndexOf(words, "prime");
        var hasPrime = marker >= 0;
        var quantity = hasPrime ? -1 : Array.FindIndex(words, w => w == "x" || char.IsAsciiDigit(w[0]));
        if (quantity >= 0)
        {
            var label = string.Join(' ', words, quantity, words.Length - quantity);
            return exact.GetValueOrDefault(label) is { } multiple ? (multiple, 1) : (null, 0);
        }
        // A misread "Prime" (for example "Prirne") must not let a fuzzy
        // window discard a second, incompatible part at the end of the label.
        if (!hasPrime)
        {
            var part = Array.FindIndex(words, 1, partSuffixes.ContainsKey);
            if (part >= 0 && ConflictingPart(words, part, words[part])) return (null, 0);
        }
        // A space or hyphen in "Ak Bronco" must not turn the shorter suffix
        // into a perfect match. Only join fragments that form a catalog name.
        List<Entry>? known = null;
        for (var start = 0; start < marker; start++)
        {
            var joined = string.Concat(words.AsSpan(start, marker - start));
            if (!byPrimeName.TryGetValue(joined, out known)) continue;
            words = [joined, .. words[marker..]];
            marker = 1;
            break;
        }
        var hits = new List<(string Name, double Score)>();
        // A missing part is not evidence for a different weapon with a similar name.
        foreach (var entry in known ?? FuzzyCandidates(words))
        {
            if (hasPrime && entry.Component != null && ConflictingPart(words, marker + 1, entry.Component)) continue;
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

    private IEnumerable<Entry> FuzzyCandidates(string[] words)
    {
        var candidates = new HashSet<string>();
        foreach (var word in words.Distinct())
        {
            // A long shared suffix like "Prime Systems Blueprint" can hide
            // a wrong short name. Reject a substituted initial, but allow
            // a clipped first character when the whole suffix survives.
            var heads = byHead.Keys.Where(h => CouldMatch(h, word, .7) &&
                    (h.Length > 4 || h[0] == word[0] || h.AsSpan(1).SequenceEqual(word)))
                .Select(h => (Head: h, Score: NativeEngine.Similarity(h, word))).Where(h => h.Score >= .7)
                .OrderByDescending(h => h.Score).ThenByDescending(h => h.Head, StringComparer.Ordinal).Take(3);
            foreach (var head in heads) candidates.Add(head.Head);
        }
        return candidates.SelectMany(head => byHead[head]);
    }

    private bool ConflictingPart(string[] words, int partIndex, string part)
    {
        // Reject "Barrel Receiver" but keep real combinations like "Chassis Blueprint".
        for (var i = partIndex + 1; i < words.Length; i++)
            if (partSuffixes.ContainsKey(words[i]) && !partSuffixes[part].Contains(words[i])) return true;
        return false;
    }

    internal ((string? Name, double Score) Best, bool NeedsCrop) MatchRow(string[] reads)
    {
        if (reads.Length == 1)
        {
            var only = Match(reads[0]);
            return (only, only.Score < .98);
        }
        // The row may contain several contrast passes for this same slot.
        // Confirm fuzzy matches with a distinct reading. On conflicting
        // strong names leave this slot blank until a new frame is available.
        (string? Name, double Score) best = default;
        var support = 0;
        foreach (var read in reads.Distinct())
        {
            var match = Match(read);
            if (match.Score < .9) continue;
            if (best.Name != null && best.Name != match.Name) return (default, false);
            if (match.Score > best.Score) best = match;
            support++;
        }
        if (DroppedComponent(best.Name, reads)) return (default, true);
        return (best, best.Score < .98 && support < 2);
    }

    // A wrapped blueprint can lose the last word of the first line. Another
    // pass may still read "Prime Chassis" even if it lost the frame name.
    // That is enough to withhold the main blueprint, never to infer a part.
    private bool DroppedComponent(string? name, string[] reads)
    {
        if (name == null || !name.EndsWith(" Prime Blueprint", StringComparison.Ordinal)) return false;
        var words = Tokens(name);
        if (!byPrimeName.TryGetValue(string.Concat(words.AsSpan(0, words.Length - 2)), out var parts)) return false;
        foreach (var read in reads)
        {
            if (read.Length is 0 or > 512 || read == name) continue;
            var tokens = Tokens(read);
            var prime = Array.IndexOf(tokens, "prime");
            if (prime < 0 || prime + 1 >= tokens.Length) continue;
            var part = tokens[prime + 1];
            if (part != "blueprint" && parts.Any(p => p.Component == part)) return true;
        }
        return false;
    }

    internal (string? Name, double Score) MatchVariants(string[] reads, (string? Name, double Score) grouped = default)
    {
        // On small frames the scaled row can be clearer than any individual
        // crop. Recover a strong row reading only if the crops don't dispute it.
        var matches = reads.Distinct().Select(Match).Where(m => m.Name != null)
            .GroupBy(m => m.Name!).Select(g => (Name: g.Key, Score: g.Max(m => m.Score))).ToArray();
        var best = BestDistinct(matches);
        // A clearer crop can still drop a component word. Don't let an
        // exact blueprint name override strong evidence for another part.
        if (matches.Count(m => m.Score >= .9) > 1) return (null, 0);
        if (DroppedComponent(best.Name ?? grouped.Name, reads)) return (null, 0);
        if (grouped.Score < .9) return best;
        if (matches.Length == 0) return grouped;
        if (best.Name != grouped.Name) return (null, 0);
        return best.Score >= grouped.Score ? best : grouped;
    }

    private static (string? Name, double Score) BestDistinct(IEnumerable<(string Name, double Score)> hits)
    {
        var top = hits.OrderByDescending(h => h.Score).Take(2).ToArray();
        if (top.Length == 0 || top.Length > 1 && top[0].Score - top[1].Score < .02) return (null, 0);
        return top[0];
    }

    private static bool CouldMatch(string a, string b, double minimum) =>
        2.0 * Math.Min(a.Length, b.Length) >= minimum * (a.Length + b.Length);
}
