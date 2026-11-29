using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using WarframeCompanion.Services;

namespace WarframeCompanion.Desktop;

internal static class DesktopUpdates
{
    private const string RestartOptions = "WFC_UPDATE_RESTART_OPTIONS";
    internal static string[] ResumeOptions()
    {
        var value = Environment.GetEnvironmentVariable(RestartOptions);
        Environment.SetEnvironmentVariable(RestartOptions, null);
        return JsonSerializer.Deserialize<string[]>(value ?? "") ?? throw new InvalidDataException("Missing restart options.");
    }

    internal static void Relaunch(string executable, IReadOnlyList<string> arguments)
    {
        var start = new ProcessStartInfo(executable) { UseShellExecute = false };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        using var process = Process.Start(start) ?? throw new IOException("The companion could not restart.");
    }

    private static bool SingleFile => typeof(DesktopUpdates).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .Any(value => value.Key == "SingleFilePortable" && value.Value == "true");

    internal static string? Package()
    {
        if (Environment.ProcessPath is not { } executable) return null;
        if (DesktopPaths.IsInstalledEdition()) return ReleaseInstaller.Setup;
        var directory = Path.GetDirectoryName(executable)!;
        if (OperatingSystem.IsLinux() && LinuxPortableUpdate.IsPortable(directory))
            return Writable(Path.GetDirectoryName(directory)!) ? ReleaseInstaller.LinuxPortable : null;
        if (OperatingSystem.IsWindows() && SingleFile && !Linked(executable) && Writable(directory))
            return ReleaseInstaller.WindowsPortable;
        return null;
    }

    private static bool Writable(string directory)
    {
        try
        {
            using var probe = new FileStream(Path.Combine(directory, ".wfc-" + Guid.NewGuid().ToString("N")),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    internal static void Apply(string package, string file, IReadOnlyList<string> arguments)
    {
        var executable = Environment.ProcessPath!;
        if (package == ReleaseInstaller.LinuxPortable)
        {
            LinuxPortableUpdate.Apply(Path.GetDirectoryName(executable)!, file);
            Relaunch(executable, arguments);
            return;
        }
        var start = new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true };
        start.Environment[RestartOptions] = JsonSerializer.Serialize(arguments);
        if (package == ReleaseInstaller.Setup)
        {
            foreach (var option in new[] { "/VERYSILENT", "/SUPPRESSMSGBOXES", "/SP-", "/NORESTART", "/NOCLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS", "/COMPANIONRESTART=1", "/COMPANIONWAIT=" + Environment.ProcessId })
                start.ArgumentList.Add(option);
        }
        else if (package == ReleaseInstaller.WindowsPortable)
        {
            foreach (var argument in new[] { "--finish-portable-update", Environment.ProcessId.ToString(), executable, Hash(executable), "--restart" })
                start.ArgumentList.Add(argument);
        }
        else throw new InvalidDataException("Unrecognized update package.");
        using var child = Process.Start(start) ?? throw new IOException("The update process could not start.");
    }

    private static string Hash(string file)
    {
        using var input = File.OpenRead(file);
        return Convert.ToHexString(SHA256.HashData(input));
    }

    private static bool Linked(string path) => (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;

    internal static int FinishPortable(string[] args)
    {
        try
        {
            // Four arguments are the original 0.2.2 apply-on-exit handoff.
            var restart = args.Length == 5 && args[4] == "--restart";
            if (!OperatingSystem.IsWindows() || !SingleFile || (args.Length != 4 && !restart) || !int.TryParse(args[1], out var pid) || pid <= 0 ||
                !Path.IsPathFullyQualified(args[2]) || !args[2].EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
                args[3].Length != 64 || !args[3].All(Uri.IsHexDigit)) return 1;
            var target = Path.GetFullPath(args[2]);
            var source = Environment.ProcessPath!;
            if (string.Equals(source, target, StringComparison.OrdinalIgnoreCase) || Linked(target)) return 1;
            try
            {
                using var parent = Process.GetProcessById(pid);
                if (!parent.WaitForExit(30000)) return 2;
            }
            catch (ArgumentException) { } // The parent can finish before this bundle starts.
            if (FileVersionInfo.GetVersionInfo(target).OriginalFilename != "WarframeCompanion.Desktop.dll" ||
                !Hash(target).Equals(args[3], StringComparison.OrdinalIgnoreCase)) return 3;
            var copy = Path.Combine(Path.GetDirectoryName(target)!, ".wfc-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.Copy(source, copy);
                if (Hash(copy) != Hash(source)) return 4;
                var wait = Stopwatch.StartNew();
                while (true)
                {
                    if (Linked(target) || !Hash(target).Equals(args[3], StringComparison.OrdinalIgnoreCase)) return 3;
                    try { File.Replace(copy, target, null); break; }
                    catch (Exception e) when (e is IOException or UnauthorizedAccessException &&
                        (e.HResult & 0xFFFF) is 5 or 32 or 33 && wait.Elapsed < TimeSpan.FromSeconds(12))
                    {
                        // Windows can release the image section after the process handle signals.
                        Thread.Sleep(200);
                    }
                }
            }
            finally { File.Delete(copy); }
            if (restart) Relaunch(target, ["--resume-update"]);
            return 0;
        }
        catch (Exception e) when (UpdateService.ExpectedFailure(e)) { return 5; }
    }
}
