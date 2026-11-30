namespace WarframeCompanion.Services;

internal sealed record ReleaseNotes(string Version, string Notes)
{
    internal static readonly Lazy<ReleaseNotes[]> Bundled = new(() =>
    {
        var assembly = typeof(ReleaseNotes).Assembly;
        var history = new List<ReleaseNotes>();
        foreach (var name in assembly.GetManifestResourceNames())
        {
            if (!name.StartsWith("releases/", StringComparison.Ordinal) || !name.EndsWith(".md", StringComparison.Ordinal)) continue;
            var version = name["releases/".Length..^3];
            if (!System.Version.TryParse(version, out var parsed) || parsed > System.Version.Parse(UpdateService.Version)) continue;
            using var reader = new StreamReader(assembly.GetManifestResourceStream(name)!);
            history.Add(new(version, reader.ReadToEnd()));
        }
        return history.OrderByDescending(entry => System.Version.Parse(entry.Version)).ToArray();
    });
}
