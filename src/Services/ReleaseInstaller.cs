using System.Security.Cryptography;
using System.Text.Json.Nodes;
using WarframeCompanion.Core;

namespace WarframeCompanion.Services;

internal static class ReleaseInstaller
{
    internal const string Setup = "WarframeCompanion-win-x64-Setup.exe";
    internal const string WindowsPortable = "WarframeCompanion-win-x64.exe";
    internal const string LinuxPortable = "WarframeCompanion-linux-x64-portable.tar.gz";
    private const string Repository = "Lenalein2001/Warframe-App";
    internal sealed record DownloadAsset(Uri Url, long Size, string Digest);

    internal static DownloadAsset? Asset(JsonNode? release, string version, string package = Setup)
    {
        if (package is not (Setup or WindowsPortable or LinuxPortable)) return null;
        if (!Version.TryParse(version, out var parsed) || parsed.Build < 0 || parsed.Revision >= 0 || parsed.ToString() != version || J.S(release, "tag_name") != "v" + version ||
            J.B(release?["draft"]) || J.B(release?["prerelease"])) return null;
        var url = new Uri($"https://github.com/{Repository}/releases/download/v{version}/{package}");
        var asset = J.A(release, "assets").FirstOrDefault(a => J.S(a, "name") == package && J.S(a, "browser_download_url") == url.AbsoluteUri);
        var digest = J.S(asset, "digest");
        var size = J.N(asset, "size");
        if (size is <= 0 or > 128 * 1024 * 1024 || digest is not { Length: 71 } || !digest.StartsWith("sha256:", StringComparison.Ordinal) ||
            !digest[7..].All(Uri.IsHexDigit)) return null;
        return new(url, size, digest[7..]);
    }

    internal static async Task<Verified> Download(string version, string directory, string package, CancellationToken cancellation)
    {
        using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { MaxResponseContentBufferSize = 2 * 1024 * 1024 };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("WarframeCompanion/" + UpdateService.Version);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        timeout.CancelAfter(TimeSpan.FromMinutes(2));
        // Re-read the tagged release from GitHub. Cached notices never authorize executable bytes.
        var metadata = JsonNode.Parse(await client.GetByteArrayAsync($"https://api.github.com/repos/{Repository}/releases/tags/v{version}", timeout.Token));
        var asset = Asset(metadata, version, package) ?? throw new InventoryException("GitHub has no verified installer for this version.");
        var cached = new Verified(package, Path.Combine(directory, package), asset);
        if (File.Exists(cached.Path) && cached.Matches()) return cached;
        var url = asset.Url;
        for (var i = 0; i <= 5; i++)
        {
            if (url.Scheme != "https" || !url.IsDefaultPort || url.UserInfo.Length != 0 ||
                url.Host is not ("github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com"))
                throw new InventoryException("Unrecognized installer download location.");
            using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if ((int)response.StatusCode is >= 300 and < 400 && response.Headers.Location is { } next) { url = new(url, next); continue; }
            response.EnsureSuccessStatusCode();
            if (response.Content.Headers.ContentLength is { } size && size != asset.Size) throw new InventoryException("Installer size changed.");
            using var input = await response.Content.ReadAsStreamAsync(timeout.Token);
            return await Stage(input, asset, directory, package, timeout.Token);
        }
        throw new InventoryException("Too many installer redirects.");
    }

    internal static async Task<Verified> Stage(Stream input, DownloadAsset asset, string directory, string package, CancellationToken cancellation)
    {
        Directory.CreateDirectory(directory);
        var stage = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".partial");
        var installer = Path.Combine(directory, package);
        try
        {
            await using (var output = new FileStream(stage, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true))
            {
                using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                var buffer = new byte[65536];
                int count;
                while ((count = await input.ReadAsync(buffer, cancellation)) > 0)
                {
                    if (output.Position + count > asset.Size) throw new InventoryException("Installer size exceeded.");
                    digest.AppendData(buffer, 0, count);
                    await output.WriteAsync(buffer.AsMemory(0, count), cancellation);
                }
                if (output.Position != asset.Size) throw new InventoryException("Incomplete installer download.");
                if (!Convert.ToHexString(digest.GetHashAndReset()).Equals(asset.Digest, StringComparison.OrdinalIgnoreCase))
                    throw new InventoryException("Installer checksum verification failed.");
            }
            if (OperatingSystem.IsWindows())
                await File.WriteAllTextAsync(stage + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=" + asset.Url.AbsoluteUri + "\r\n", cancellation);
            cancellation.ThrowIfCancellationRequested();
            File.Move(stage, installer, true);
            return new Verified(package, installer, asset);
        }
        finally { File.Delete(stage); }
    }

    internal sealed record Verified(string Package, string Path, DownloadAsset Asset)
    {
        private bool Matches(Stream file) => file.Length == Asset.Size &&
            Convert.ToHexString(SHA256.HashData(file)).Equals(Asset.Digest, StringComparison.OrdinalIgnoreCase);
        internal bool Matches()
        {
            using var file = File.Open(Path, FileMode.Open, FileAccess.Read, FileShare.Read);
            return Matches(file);
        }
        internal void Use(Action<string> apply)
        {
            using var file = File.Open(Path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (!Matches(file)) throw new InventoryException("Update checksum verification failed.");
            apply(Path);
        }
    }
}
