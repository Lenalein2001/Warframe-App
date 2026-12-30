using System.Runtime.InteropServices;
using WarframeCompanion.Host;

namespace WarframeCompanion.Desktop;

internal static class StartupFailure
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr window, string text, string caption, uint type);

    internal enum Phase { Starting, Closing, Updating }

    internal static string Message(Exception error, Phase phase)
    {
        if (error is ProfileInUseException)
            return "This profile is already open. Wait for the companion to finish starting, or close its other instance before trying again.";
        if (error.GetBaseException() is DllNotFoundException or EntryPointNotFoundException or BadImageFormatException)
            return "A companion component is missing or incompatible. Close the app and reinstall the latest version or extract the full portable package.";
        return phase switch
        {
            Phase.Closing => "Warframe Companion couldn't finish closing. Reopen it and try again.",
            Phase.Updating => "Warframe Companion couldn't restart for the update. Close the app and run the latest installer or replace the portable copy.",
            _ => "Warframe Companion could not start. Check that the entire package was extracted, its required runtimes are installed, and the selected data folder and port are available."
        };
    }

    public static void Report(Exception error, string? directory, bool interactive, Phase phase)
    {
        var message = Message(error, phase);
        var diagnostic = $"{DateTimeOffset.UtcNow:O} {error.GetType().Name}: {phase}. {message}";
        Console.Error.WriteLine(diagnostic);
        if (directory != null && error is not ProfileInUseException)
        {
            try { File.WriteAllText(Path.Combine(directory, "startup-error.log"), diagnostic + Environment.NewLine); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        if (interactive && OperatingSystem.IsWindows()) MessageBoxW(IntPtr.Zero, message, "Warframe Companion", 0x10);
    }
}
