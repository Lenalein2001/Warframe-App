using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed class UpdateService(CachedJson cache)
{
    public static readonly string Version = typeof(UpdateService).Assembly.GetName().Version!.ToString(3);
    public JsonNode? Available { get; private set; }
    public Func<bool>? InstalledEdition { private get; set; }
    public Action<string>? OpenInstaller { private get; set; }
    private int installing;
    public static JsonNode? NewerRelease(JsonNode release, string current, string? platform = null)
    {
        static Version? Parse(string value) => System.Version.TryParse(value.TrimStart('v', 'V'), out var parsed) && parsed.Build >= 0 && parsed.Revision == -1 ? parsed : null;
        var tag = J.S(release, "tag_name") ?? "";
        if (J.B(release["draft"]) || J.B(release["prerelease"]) || Parse(tag) is not { } version || Parse(current) is not { } running || version <= running) return null;
        platform ??= OperatingSystem.IsWindows() ? "win-x64" : OperatingSystem.IsLinux() ? "linux-x64" : "unsupported";
        // The fork also contains historical Rust releases. Only offer a release with this application's assets.
        var prefix = "WarframeCompanion-" + platform;
        string[] packages = [prefix + ".exe", prefix + ".zip", prefix + "-portable.zip", prefix + ".deb", prefix + "-portable.tar.gz", prefix + "-Setup.exe",
            prefix + "-self-contained.zip", prefix + "-framework-dependent.zip"];
        if (!J.A(release, "assets").Any(a => packages.Contains(J.S(a, "name"), StringComparer.OrdinalIgnoreCase) ||
            platform == "win-x64" && J.S(a, "name") == "Warframe Companion.exe")) return null;
        var url = J.S(release, "html_url");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var link) || link.Scheme != "https" ||
            !link.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase) || !link.IsDefaultPort ||
            link.UserInfo.Length != 0 || link.Query.Length != 0 || link.Fragment.Length != 0 ||
            link.AbsolutePath != "/Lenalein2001/Warframe-App/releases/tag/" + tag) return null;
        return J.Node(new { version = tag.TrimStart('v', 'V'), current, name = J.S(release, "name"), url, notes = J.S(release, "body"), published = J.S(release, "published_at") });
    }
    public static JsonNode? LatestRelease(IEnumerable<JsonNode> releases, string current, string? platform = null) =>
        releases.Select(r => NewerRelease(r, current, platform)).Where(r => r != null)
            .OrderByDescending(r => System.Version.Parse(J.S(r!, "version")!.Split('-', '+')[0])).FirstOrDefault();

    public async Task Check(CancellationToken cancellation)
    {
        try
        {
            var releases = await cache.Get("https://api.github.com/repos/Lenalein2001/Warframe-App/releases?per_page=20", TimeSpan.FromHours(1), cancellation: cancellation);
            var latest = LatestRelease(J.A(releases.Data), Version);
            if (latest != null)
            {
                var version = J.S(latest, "version")!;
                var release = J.A(releases.Data).FirstOrDefault(r => J.S(r, "tag_name") == "v" + version);
                latest["canInstall"] = InstalledEdition?.Invoke() == true && ReleaseInstaller.Asset(release, version) != null;
            }
            Available = latest;
        }
        catch (Exception e) when (!cancellation.IsCancellationRequested && e is IOException or HttpRequestException or System.Text.Json.JsonException or TaskCanceledException) { }
    }
    public async Task Install(string version, string directory, CancellationToken cancellation)
    {
        var open = OpenInstaller;
        if (open == null || InstalledEdition?.Invoke() != true || Available is not { } offer ||
            !J.B(offer["canInstall"]) || J.S(offer, "version") != version)
            throw new InventoryException("This installer update is unavailable. Check the release page.");
        if (Interlocked.Exchange(ref installing, 1) != 0) throw new InventoryException("An installer download is already running.");
        try { await ReleaseInstaller.Download(version, directory, open, cancellation); }
        finally { Volatile.Write(ref installing, 0); }
    }
}
