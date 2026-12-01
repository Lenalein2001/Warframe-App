using System.Text.Json.Nodes;
using WarframeCompanion.Services;

namespace WarframeCompanion.Desktop;

// Only discovery and transport use fixtures. The UI, checksum, shutdown, replacement and restart are real.
internal static class LinuxUpdateFixture
{
    [STAThread]
    private static int Main(string[] args) => Program.Run(args, runtime => Task.Run(() => Offer(runtime)).GetAwaiter().GetResult());

    private static async Task Offer(CompanionRuntime runtime)
    {
        var path = Environment.GetEnvironmentVariable("WFC_FIXTURE_ARCHIVE")!;
        var version = Environment.GetEnvironmentVariable("WFC_FIXTURE_VERSION")!;
        var checksum = Environment.GetEnvironmentVariable("WFC_FIXTURE_SHA256")!;
        const string package = ReleaseInstaller.LinuxPortable;
        const string releases = "https://github.com/Lenalein2001/Warframe-App/releases/";
        var release = J.Node(new { tag_name = "v" + version, html_url = releases + "tag/v" + version, body = "Fixture release notes before restart.",
            assets = new[] { new { name = package, digest = "sha256:" + checksum, size = new FileInfo(path).Length,
                browser_download_url = releases + "download/v" + version + "/" + package } } });
        var ready = await runtime.Updates.Prepare(new JsonArray(release), Path.Combine(runtime.DataDirectory, "cache", "updates"),
            async (offered, directory, edition, token) =>
            {
                var asset = ReleaseInstaller.Asset(release, offered, edition) ?? throw new InvalidDataException("Unexpected fixture release");
                using var archive = File.OpenRead(path);
                return await ReleaseInstaller.Stage(archive, asset, directory, edition, token);
            }, CancellationToken.None);
        if (!ready) throw new InvalidOperationException("No portable update offered.");
    }
}
