using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

public sealed class UpdateService(CachedJson cache)
{
    public static readonly string Version = typeof(UpdateService).Assembly.GetName().Version!.ToString(3);
    private volatile string? status;
    private volatile ReleaseNotes? availableNotes;
    internal string? AvailableVersion => availableNotes?.Version;
    internal JsonNode Changelog() => J.Node(new { installed = Version, available = availableNotes, history = ReleaseNotes.Bundled.Value });
    public string? Status => status;
    public Func<string?>? Package { private get; set; }
    public Action<string, string>? Apply { private get; set; }
    private readonly object gate = new();
    private readonly SemaphoreSlim recheck = new(0, 1);
    private (string Version, ReleaseInstaller.Verified File)? offer;
    private ReleaseInstaller.Verified? requested;
    public string? ReadyVersion { get { lock (gate) return offer?.Version; } }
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

    internal async Task Watch(string directory, CancellationToken cancellation)
    {
        while (!cancellation.IsCancellationRequested)
        {
            try
            {
                // Revalidate the list on launch so a newly published update is visible immediately.
                var releases = await cache.Get("https://api.github.com/repos/Lenalein2001/Warframe-App/releases?per_page=20", TimeSpan.FromHours(1), force: true, cancellation: cancellation);
                if (await Prepare(releases.Data, directory, ReleaseInstaller.Download, cancellation))
                {
                    await recheck.WaitAsync(cancellation);
                    continue;
                }
            }
            catch (Exception e) when (ExpectedFailure(e))
            {
                if (cancellation.IsCancellationRequested) return;
                status = "Update check unsuccessful. The companion will retry automatically.";
            }
            await Task.Delay(TimeSpan.FromHours(1), cancellation);
        }
    }

    internal async Task<bool> Prepare(JsonNode releases, string directory,
        Func<string, string, string, CancellationToken, Task<ReleaseInstaller.Verified>> download, CancellationToken cancellation)
    {
        var latest = LatestRelease(J.A(releases), Version);
        var version = J.S(latest, "version");
        availableNotes = version == null ? null : new(version, J.S(latest, "notes") ?? "");
        var package = version == null ? null : Package?.Invoke();
        if (version == null || package == null)
        {
            status = version == null ? null : $"Version {version} is available from the release page or your package manager.";
            return false;
        }
        status = $"Downloading version {version}.";
        var verified = await download(version, directory, package, cancellation);
        cancellation.ThrowIfCancellationRequested();
        lock (gate)
        {
            offer = (version, verified);
            status = $"Version {version} is ready to install.";
        }
        return true;
    }

    internal static bool ExpectedFailure(Exception e) => e is IOException or HttpRequestException or UnauthorizedAccessException or
        System.Text.Json.JsonException or TaskCanceledException or InventoryException or System.ComponentModel.Win32Exception or InvalidDataException or InvalidOperationException;

    public void RequestRestart(string version)
    {
        lock (gate)
        {
            if (offer is not { } current || current.Version != version || requested != null)
                throw new InventoryException("This update is no longer available.");
            try
            {
                if (Apply == null || Package?.Invoke() != current.File.Package || !current.File.Matches())
                    throw new InventoryException("The update could not be verified.");
            }
            catch (Exception e) when (ExpectedFailure(e))
            {
                offer = null;
                status = "Checking for a usable update again.";
                if (recheck.CurrentCount == 0) recheck.Release();
                throw new InventoryException("The update is unavailable. The companion will check again.");
            }
            requested = current.File;
            offer = null;
            status = $"Restarting to install version {version}.";
        }
    }

    public void ApplyOnExit()
    {
        ReleaseInstaller.Verified? update;
        lock (gate) { update = requested; requested = null; }
        if (update == null) return;
        if (Package?.Invoke() != update.Package || Apply is not { } apply)
            throw new InventoryException("The installation is no longer writable.");
        update.Use(path => apply(update.Package, path));
    }
}
