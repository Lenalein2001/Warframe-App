using System.Formats.Tar;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace WarframeCompanion.Services;

internal static class LinuxPortableUpdate
{
    // RENAME_EXCHANGE switches both directories in one filesystem operation, including on a crash.
    [DllImport("libc", SetLastError = true)]
    private static extern int renameat2(int oldDir, string oldPath, int newDir, string newPath, uint flags);

    private static bool Plain(string path) => (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
    internal static bool IsPortable(string app) => Path.GetFileName(app) == "app" && Plain(app) &&
        File.Exists(Path.Combine(Path.GetDirectoryName(app)!, "Portable.sh")) && File.Exists(Path.Combine(app, "build-manifest.json"));

    internal static void Apply(string app, string archive)
    {
        if (!OperatingSystem.IsLinux() || !IsPortable(app)) throw new IOException("Unrecognized portable directory.");
        var oldFiles = VerifyTree(app);
        var next = Path.Combine(Path.GetDirectoryName(app)!, ".wfc-update-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(next, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        bool exchanged = false;
        try
        {
            Extract(archive, next);
            VerifyTree(next);
            if (renameat2(-100, app, -100, next, 2) != 0)
                throw new IOException("This filesystem could not switch the portable update atomically.");
            exchanged = true;
            // Remove only verified program files. Leave anything added concurrently in the old directory.
            foreach (var (relative, digest) in oldFiles)
            {
                var path = Path.Combine(next, relative);
                if (SafePath(next, relative) && File.Exists(path) && Digest(path) == digest) File.Delete(path);
            }
            foreach (var dir in oldFiles.Keys.SelectMany(Parents).Distinct().OrderByDescending(p => p.Length))
                if (SafePath(next, dir) && !Directory.EnumerateFileSystemEntries(Path.Combine(next, dir)).Any()) Directory.Delete(Path.Combine(next, dir));
            if (!Directory.EnumerateFileSystemEntries(next).Any()) Directory.Delete(next);
        }
        finally { if (!exchanged) Directory.Delete(next, true); }
    }

    private static IEnumerable<string> Parents(string relative)
    {
        for (var p = Path.GetDirectoryName(relative); !string.IsNullOrEmpty(p); p = Path.GetDirectoryName(p)) yield return p;
    }

    private static bool Valid(string relative) => relative.Length > 0 && !relative.Contains('\\') &&
        relative.Split('/').All(part => part.Length > 0 && part is not ("." or ".." or "data" or "webview") &&
            !part.EndsWith(".sqlite", StringComparison.OrdinalIgnoreCase));
    private static bool SafePath(string root, string relative) => Valid(relative) && Plain(root) &&
        Parents(relative).Append(relative).All(p => Plain(Path.Combine(root, p)));
    private static string Digest(string path)
    {
        using var input = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
    }

    private static Dictionary<string, string> VerifyTree(string root)
    {
        var manifest = Path.Combine(root, "build-manifest.json");
        if (!Plain(manifest) || new FileInfo(manifest).Length > 2_000_000) throw new IOException("Invalid program manifest.");
        var info = JsonNode.Parse(File.ReadAllText(manifest));
        if ((string?)info?["repository"] != "https://github.com/Lenalein2001/Warframe-App" ||
            (string?)info["runtime"] != "linux-x64" || info["files"] is not JsonObject entries ||
            !entries.ContainsKey("WarframeCompanion.Desktop")) throw new IOException("Unknown portable program files.");
        var files = new Dictionary<string, string> { ["build-manifest.json"] = Digest(manifest) };
        foreach (var (name, entry) in entries)
        {
            if (!SafePath(root, name) || (string?)entry?["sha256"] is not { } hash || Digest(Path.Combine(root, name)) != hash)
                throw new IOException("Portable program files were customized.");
            files.Add(name, hash);
        }
        var directories = files.Keys.SelectMany(Parents).ToHashSet();
        foreach (var dir in directories.Prepend(""))
            foreach (var file in Directory.EnumerateFileSystemEntries(Path.Combine(root, dir)))
            {
                var relative = Path.GetRelativePath(root, file);
                if (!files.ContainsKey(relative) && !directories.Contains(relative)) throw new IOException("Portable directory contains additional files.");
            }
        return files;
    }

    internal static void Extract(string archive, string destination)
    {
        using var compressed = File.OpenRead(archive);
        using var gzip = new GZipStream(compressed, CompressionMode.Decompress);
        using var reader = new TarReader(gzip);
        long total = 0;
        int count = 0;
        while (reader.GetNextEntry() is { } entry)
        {
            if (++count > 2048 || entry.Length > 256L * 1024 * 1024 - total) throw new InvalidDataException("Portable archive too large.");
            total += entry.Length;
            var name = entry.Name.TrimEnd('/');
            if (!Valid(name) || entry.EntryType is not (TarEntryType.Directory or TarEntryType.RegularFile or TarEntryType.V7RegularFile))
                throw new InvalidDataException("Invalid portable archive entry.");
            if (name is "Portable.sh" or "README.md" or "app") continue;
            if (!name.StartsWith("app/", StringComparison.Ordinal)) throw new InvalidDataException("Unexpected portable archive layout.");
            var path = Path.Combine(destination, name[4..]);
            if (entry.EntryType == TarEntryType.Directory) { Directory.CreateDirectory(path); continue; }
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var output = new FileStream(path, FileMode.CreateNew);
            entry.DataStream?.CopyTo(output);
            if (OperatingSystem.IsLinux()) File.SetUnixFileMode(path, entry.Mode & (UnixFileMode)0x1FF);
        }
    }
}
