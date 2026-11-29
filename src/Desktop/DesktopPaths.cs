namespace WarframeCompanion.Desktop;

internal static class DesktopPaths
{
    internal static bool IsInstalledEdition()
    {
        if (!OperatingSystem.IsWindows() || Environment.ProcessPath is not { } exe) return false;
        try
        {
            using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\{6D29E832-E0CD-4E76-BA73-A379438BFB5C}_is1");
            return key?.GetValue("InstallLocation") is string folder && Path.IsPathFullyQualified(folder) &&
                string.Equals(Path.GetFullPath(Path.Combine(folder, "WarframeCompanion.Desktop.exe")), exe, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException or ArgumentException) { return false; }
    }
    internal static string UserDirectory => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WarframeCompanion");
    internal static string DefaultDirectory(bool portable = false)
    {
        var adjacent = Path.Combine(AppContext.BaseDirectory, "data");
        return portable || File.Exists(Path.Combine(adjacent, "state.sqlite")) || File.Exists(Path.Combine(adjacent, "companion.sqlite"))
            ? adjacent : UserDirectory;
    }
}
