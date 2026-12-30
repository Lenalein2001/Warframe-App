using System.Drawing;
using Photino.NET;
using WarframeCompanion.Host;

namespace WarframeCompanion.Desktop;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args) => Run(args);

    internal static int Run(string[] args, Action<WarframeCompanion.Services.CompanionRuntime>? startServices = null)
    {
        if (args.FirstOrDefault() == "--finish-portable-update") return DesktopUpdates.FinishPortable(args);
        var timing = new StartupTiming();
        string? dataDirectory = null;
        var phase = StartupFailure.Phase.Starting;
        try
        {
            if (args is ["--help"] or ["-h"])
            {
                Console.WriteLine("WarframeCompanion.Desktop [run] [--offline] [--headless | --browser] [--portable | --data-dir PATH] [--no-game] [--port NUMBER]\nWarframeCompanion.Desktop trigger|riven|quit [--port NUMBER] [--data-dir PATH]\nWarframeCompanion.Desktop replay IMAGE... [--riven] [--scale PERCENT] [--offline] [--data-dir PATH] [--output JSONL]");
                return 0;
            }
            if (DesktopCommands.Execute(args).GetAwaiter().GetResult() is { } commandResult) return commandResult;
            if (args is ["--resume-update"]) args = DesktopUpdates.ResumeOptions();
            if (args.FirstOrDefault() == "run") args = args[1..];
            var options = new Dictionary<string, string?>();
            for (var i = 0; i < args.Length; i++)
            {
                var key = args[i];
                if (options.ContainsKey(key)) throw new ArgumentException("Duplicate option.");
                if (key is "--offline" or "--portable" or "--headless" or "--browser" or "--no-game" or "--migrate-legacy") options[key] = null;
                else if (key is "--data-dir" or "--port" && i + 1 < args.Length) options[key] = args[++i];
                else throw new ArgumentException("Usage: WarframeCompanion.Desktop [--portable | --data-dir PATH] [--offline] [--headless] [--no-game] [--migrate-legacy] [--port NUMBER]");
            }
            if (options.ContainsKey("--portable") && options.ContainsKey("--data-dir")) throw new ArgumentException("Choose one data location.");
            var directory = options.GetValueOrDefault("--data-dir") ?? DesktopPaths.DefaultDirectory(options.ContainsKey("--portable"));
            dataDirectory = Path.GetFullPath(directory);
            // Pin the resolved profile even when the original launch inferred it from an adjacent folder.
            List<string> restartArgs = ["--data-dir", dataDirectory];
            foreach (var (key, value) in options)
            {
                if (key is "--portable" or "--data-dir") continue;
                restartArgs.Add(key);
                if (value != null) restartArgs.Add(value);
            }
            var port = options.GetValueOrDefault("--port") is { } p ? int.Parse(p) : (int?)null;
            var interactive = !options.ContainsKey("--headless") && !options.ContainsKey("--browser");
            timing.Mark("options-parsed");
            CompanionServer server;
            try { server = CompanionServer.Start(directory, options.ContainsKey("--offline"), port, migrateLegacy: options.ContainsKey("--migrate-legacy") || !options.ContainsKey("--portable") && !options.ContainsKey("--data-dir") && directory == DesktopPaths.UserDirectory, watchGame: !options.ContainsKey("--no-game"), deferRuntimeStart: interactive, startupStage: timing.Mark).GetAwaiter().GetResult(); }
            catch (ProfileInUseException) when (!options.ContainsKey("--headless") && !options.ContainsKey("--browser"))
            {
                if (ProfileInstance.TryShow(directory, port).GetAwaiter().GetResult()) return 0;
                throw;
            }
            timing.Mark("local-server-ready");
            timing.Attach(directory);
            try
            {
                if (options.ContainsKey("--browser")) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(server.LaunchUrl) { UseShellExecute = true });
                if (options.ContainsKey("--headless") || options.ContainsKey("--browser"))
                {
                    server.WaitForShutdown().GetAwaiter().GetResult();
                    phase = StartupFailure.Phase.Closing;
                    return 0;
                }
                timing.Mark("window-configuration-start");
                server.Runtime.Updates.Package = DesktopUpdates.Package;
                server.Runtime.Updates.Apply = (package, file) => DesktopUpdates.Apply(package, file, restartArgs);
                var window = new PhotinoWindow { LogVerbosity = 0 }.SetIconFile(DesktopAssets.Icon(directory)).SetTitle("Warframe Companion").SetUseOsDefaultSize(false).SetSize(new Size(1280, 860)).Center()
                    .SetContextMenuEnabled(false).SetDevToolsEnabled(false).SetTemporaryFilesPath(Path.Combine(directory, "webview")).Load(server.LaunchUrl);
                timing.Mark("window-configured");
                int windowClosed = 0;
                void SendKimMenu(System.Text.Json.Nodes.JsonNode message) => _ = Task.Run(() =>
                {
                    if (Volatile.Read(ref windowClosed) != 0) return;
                    try { window.Invoke(() => { if (Volatile.Read(ref windowClosed) == 0) window.SendWebMessage(message.ToJsonString()); }); }
                    catch (InvalidOperationException) { }
                });
                window.RegisterWebMessageReceivedHandler((_, message) =>
                {
                    if (message == "companion-ui-ready")
                    {
                        timing.Mark("ui-script-ready");
                        server.Runtime.KimMenuObserved -= SendKimMenu;
                        server.Runtime.KimMenuObserved += SendKimMenu;
                    }
                });
                using var overlay = new NativeOverlay(window, server.Url, Path.GetFullPath(directory), server.Runtime, message => server.Runtime.Event(message, "error"));
                using var hotkeys = new NativeHotkeys(server.Runtime, server.Url);
                server.Runtime.OverlayRequested += overlay.Show; server.Runtime.OverlayHidden += overlay.Hide;
                server.Runtime.OverlayUpdated += overlay.Update;
                server.Runtime.RewardScreenClosed += overlay.HideRewards;
                server.Runtime.FarmingHudChanged += overlay.RefreshFarming;
                server.Runtime.ScanContextChanged += overlay.RefreshScan;
                server.Runtime.RegisterHotkeys = hotkeys.Register; server.Runtime.HotkeyStatus = hotkeys.Status;
                using var notifications = new NativeNotifications();
                server.Runtime.NotificationRequested += notifications.Show;
                window.RegisterWindowCreatedHandler((_, _) =>
                {
                    timing.Mark("native-window-created");
                    if (startServices == null) server.Runtime.Start(!options.ContainsKey("--no-game"));
                    else startServices(server.Runtime);
                    timing.Mark("background-started");
                    // Registration must not gate creation or painting of the window.
                    // NativeHotkeys serializes registration with disposal on early exit.
                    if (OperatingSystem.IsWindows()) _ = Task.Run(() =>
                    {
                        timing.Mark("hotkeys-start");
                        try { hotkeys.Register(); timing.Mark("hotkeys-ready"); }
                        catch (ObjectDisposedException) { }
                        catch (Exception e) { timing.Mark("hotkeys-failed"); server.Runtime.Event(e.Message, "error"); }
                    });
                });
                server.Runtime.Desktop = true;
                server.Runtime.ShowRequested += () => window.Invoke(() => { window.SetMinimized(false); window.SetTopMost(true); window.SetTopMost(false); });
                server.Runtime.QuitRequested += () => window.Invoke(window.Close);
                timing.Mark("enter-native-window-creation");
                try
                {
                    window.WaitForClose();
                    phase = StartupFailure.Phase.Closing;
                }
                finally
                {
                    Volatile.Write(ref windowClosed, 1);
                    server.Runtime.KimMenuObserved -= SendKimMenu;
                }
            }
            finally { server.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            // Database writers and the local server are closed before any program files change.
            phase = StartupFailure.Phase.Updating;
            try { server.Runtime.Updates.ApplyOnExit(); }
            catch (Exception e) when (WarframeCompanion.Services.UpdateService.ExpectedFailure(e))
            {
                System.Diagnostics.Trace.TraceWarning("Update deferred: {0}", e.GetType().Name);
                DesktopUpdates.Relaunch(Environment.ProcessPath!, restartArgs);
            }
            return 0;
        }
        catch (Exception e)
        {
            // Startup diagnostics never contain payloads or account identifiers.
            StartupFailure.Report(e, dataDirectory, !args.Contains("--headless") && !args.Contains("--browser") &&
                !args.Any(a => a is "quit" or "trigger" or "riven" or "replay" or "--resume-update"), phase);
            if (Environment.GetEnvironmentVariable("WFC_STARTUP_DIAGNOSTICS") == "1") Console.Error.WriteLine(e);
            return 1;
        }
    }
}
