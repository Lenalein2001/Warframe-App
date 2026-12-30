using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using WarframeCompanion.Core;
using WarframeCompanion.Host;
using WarframeCompanion.Persistence;
using WarframeCompanion.Services;

public static class IntegrationTests
{
    private const string UpdateVersion = "99.0.0";
    private static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static JsonArray UpdateRelease(string package) =>
        new(J.Node(new { tag_name = "v" + UpdateVersion, html_url = "https://github.com/Lenalein2001/Warframe-App/releases/tag/v" + UpdateVersion,
            assets = new[] { new { name = package } } }));
    private static Task<ReleaseInstaller.Verified> StageUpdate(string directory, string package, bool truncated, CancellationToken cancellation)
    {
        var bytes = "update"u8.ToArray();
        var asset = new ReleaseInstaller.DownloadAsset(new Uri("https://github.com/"), bytes.Length,
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)));
        return ReleaseInstaller.Stage(new MemoryStream(truncated ? [] : bytes), asset, directory, package, cancellation);
    }
    public static void Register(Action<string, Action> test)
    {
        test("Changelog includes offline history and read-only previews for eligible releases", () => InDirectory(directory =>
        {
            using var cache = new CachedJson(directory, true);
            var updates = new UpdateService(cache);
            var log = updates.Changelog();
            var versions = J.A(log, "history").Select(row => Version.Parse(J.S(row, "version")!)).ToArray();
            Check(versions.FirstOrDefault() == Version.Parse(UpdateService.Version) &&
                !string.IsNullOrWhiteSpace(J.S(J.A(log, "history").First(), "notes")), "Installed release notes missing");
            Check(versions.Contains(new Version("0.2.3")) && versions.SequenceEqual(versions.OrderDescending()) &&
                versions.All(v => v <= Version.Parse(UpdateService.Version)), "Bundled release order or coverage");
            Check(J.S(log, "installed") == UpdateService.Version && log["available"] == null, "Offline version");
            var release = UpdateRelease(OperatingSystem.IsWindows() ? ReleaseInstaller.WindowsPortable : ReleaseInstaller.LinuxPortable);
            release[0]!["body"] = "New features";
            void Discover() => updates.Prepare(release, directory, (_, _, _, _) => throw new Exception("Unexpected download"),
                CancellationToken.None).GetAwaiter().GetResult();
            Discover();
            Check(J.S(updates.Changelog()["available"], "notes") == "New features" && updates.AvailableVersion == UpdateVersion &&
                updates.ReadyVersion == null, "Preview should be readable without an installable update");
            release[0]!["draft"] = true;
            Discover();
            Check(updates.Changelog()["available"] == null, "Withdrawn release retained in changelog");
        }));
        test("A missing OCR export cannot block Update and restart during shutdown", () => InDirectory(directory =>
        {
            var runtime = new CompanionRuntime(directory, true);
            var update = runtime.Updates;
            var applied = 0;
            var package = OperatingSystem.IsWindows() ? ReleaseInstaller.Setup : ReleaseInstaller.LinuxPortable;
            update.Package = () => package;
            update.Apply = (name, path) => { Check(name == package && File.ReadAllText(path) == "update", "Unexpected update payload"); applied++; };
            var ready = update.Prepare(UpdateRelease(package), directory,
                (_, dir, name, token) => StageUpdate(dir, name, false, token), default).GetAwaiter().GetResult();
            Check(ready, "The fixture must offer an update for this platform");
            update.RequestRestart(UpdateVersion);
            // The desktop awaits the last reward scan before it hands off to the installer.
            typeof(CompanionRuntime).GetField("automaticOcr", System.Reflection.BindingFlags.Instance |
                System.Reflection.BindingFlags.NonPublic)!.SetValue(runtime, Task.FromException(
                    new EntryPointNotFoundException("wfc_owner_digit_conflict")));
            runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
            update.ApplyOnExit();
            update.ApplyOnExit();
            Check(applied == 1, "The update should run exactly once after the scanner stops");
        }));
        test("Installer updates bind the release, byte count and checksum before opening a file", () => InDirectory(directory =>
        {
            var bytes = "synthetic installer"u8.ToArray();
            var digest = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant();
            const string name = "WarframeCompanion-win-x64-Setup.exe";
            var release = J.Node(new { tag_name = "v1.2.3", assets = new[] { new { name, size = bytes.Length, digest = "sha256:" + digest,
                browser_download_url = "https://github.com/Lenalein2001/Warframe-App/releases/download/v1.2.3/" + name } } });
            var asset = ReleaseInstaller.Asset(release, "1.2.3") ?? throw new Exception("Missing installer");
            Check(ReleaseInstaller.Asset(release, "1.2.4") == null && ReleaseInstaller.Asset(release, "1.2") == null, "Tag mismatch accepted");
            release["assets"]![0]!["browser_download_url"] = "https://example.org/" + name;
            Check(ReleaseInstaller.Asset(release, "1.2.3") == null, "Foreign installer accepted");
            int opens = 0;
            void Stage(byte[] data) => ReleaseInstaller.Stage(new MemoryStream(data), asset, directory, name, CancellationToken.None).GetAwaiter().GetResult().Use(path =>
            { Check(File.ReadAllBytes(path).SequenceEqual(bytes), "Wrong installer opened"); opens++; });
            Stage(bytes);
            var receipt = new ReleaseInstaller.Verified(name, Path.Combine(directory, name), asset);
            File.WriteAllText(receipt.Path, "tampered while the companion was open");
            try { receipt.Use(_ => opens++); throw new Exception("A changed staged installer was applied"); } catch (InventoryException) { }
            File.WriteAllBytes(receipt.Path, bytes);
            foreach (var invalid in new[] { bytes[..^1], new byte[bytes.Length], new byte[bytes.Length + 1] })
            {
                try { Stage(invalid); throw new Exception("Invalid installer accepted"); } catch (InventoryException) { }
            }
            Check(opens == 1 && File.ReadAllBytes(Path.Combine(directory, name)).SequenceEqual(bytes) &&
                !Directory.EnumerateFiles(directory, "*.partial").Any(), "A failed download replaced the verified file or opened setup");
        }));
        test("Background updates require an explicit restart for the matching verified release", () => InDirectory(directory =>
        {
            using var cache = new CachedJson(directory, true);
            var package = OperatingSystem.IsWindows() ? ReleaseInstaller.WindowsPortable : ReleaseInstaller.LinuxPortable;
            var update = new UpdateService(cache);
            var releases = UpdateRelease(package);
            var downloads = 0;
            var applies = 0;
            var writable = false;
            var fail = false;
            update.Package = () => writable ? package : null;
            update.Apply = (name, file) => { Check(name == package && File.ReadAllText(file) == "update", "Wrong edition applied"); applies++; };
            Task<ReleaseInstaller.Verified> Download(string version, string dir, string name, CancellationToken token)
            {
                downloads++;
                Check(version == UpdateVersion && name == package, "Wrong release downloaded");
                return StageUpdate(dir, name, fail, token);
            }
            bool Prepare() => update.Prepare(releases, directory, Download, CancellationToken.None).GetAwaiter().GetResult();
            void RejectRestart(string version)
            {
                try { update.RequestRestart(version); throw new Exception("Unexpected restart accepted for " + version); }
                catch (InventoryException) { }
            }
            Check(!Prepare() && downloads == 0 && update.ReadyVersion == null, "A read-only edition offered a package");
            RejectRestart(UpdateVersion);
            writable = true;
            fail = true;
            try { Prepare(); throw new Exception("Accepted a truncated download"); } catch (InventoryException) { }
            Check(update.ReadyVersion == null, "A failed download advertised a restart");
            RejectRestart(UpdateVersion);
            update.ApplyOnExit();
            Check(applies == 0, "A failed download reached activation");
            fail = false;
            Check(Prepare() && update.ReadyVersion == UpdateVersion && applies == 0, "Verified update was not offered while the application remained open");
            RejectRestart("98.0.0");
            update.ApplyOnExit();
            Check(applies == 0, "Ordinary exit installed an update without confirmation");
            Check(Prepare(), "Verified update did not stage again");
            writable = false;
            RejectRestart(UpdateVersion);
            update.ApplyOnExit();
            Check(applies == 0, "Edition changed while an update was pending");
            writable = true;
            Check(Prepare(), "Update did not stage after the edition became writable");
            File.WriteAllText(Path.Combine(directory, package), "replaced after download");
            RejectRestart(UpdateVersion);
            update.ApplyOnExit();
            Check(applies == 0, "A modified package reached activation");
            Check(Prepare(), "Retry did not stage");
            update.RequestRestart(UpdateVersion);
            RejectRestart(UpdateVersion);
            Check(applies == 0, "Restart began installation before normal shutdown");
            update.ApplyOnExit(); update.ApplyOnExit();
            Check(applies == 1, "Requested restart missed or applied the same update twice");
        }));
        test("Authenticated desktop update requests shut down the host before applying", () => InDirectory(directory =>
            HttpUpdateTest(directory).GetAwaiter().GetResult()));
        test("Explicit PATH selects OCR ahead of the system-installation fallback", () => InDirectory(directory =>
        {
            var path = Environment.GetEnvironmentVariable("PATH");
            var executable = Path.Combine(directory, OperatingSystem.IsWindows() ? "tesseract.exe" : "tesseract");
            File.WriteAllText(executable, "fixture; never executed");
            try
            {
                Environment.SetEnvironmentVariable("PATH", directory + Path.PathSeparator + path);
                Check(ScreenCapture.Which("tesseract") == executable, "System OCR installation overrode the explicit test/tool path");
            }
            finally { Environment.SetEnvironmentVariable("PATH", path); }
        }));
        test("Catalog compaction retains region, standing and riven labels without unused exports", () =>
        {
            var catalog = new Catalog
            {
                Dictionary = JsonNode.Parse("""{"node":"Earth","faction":"Syndicate","rank":"Initiate","damage":"Damage","unused":"Discard"}"""),
                Regions = JsonNode.Parse("""{"SolNode1":{"name":"node"}}"""),
                SyndicateExport = JsonNode.Parse("""{"Faction":{"name":"faction","titles":[{"name":"rank"}]}}"""),
                UpgradeExport = JsonNode.Parse("""{"/Lotus/Upgrades/Mods/Randomized/Rifle":{"upgradeEntries":[{"upgradeValues":[{"locTag":"damage"}]}]},"/RegularMod":{"name":"unused"}}""")
            };
            CatalogLoader.CompactMetadata(catalog);
            Check(J.O(catalog.Dictionary).Count() == 4 && J.S(catalog.Dictionary?["damage"]) == "Damage" && J.S(catalog.Dictionary?["rank"]) == "Initiate", "Required labels were lost");
            Check(J.O(catalog.UpgradeExport).Count() == 1 && catalog.UpgradeExport?["/RegularMod"] == null, "Unused mod definitions were retained");
        });
        test("Automatic screenshots select tools for the active Linux desktop", () =>
        {
            Check(!ScreenCapture.ScreenshotCandidates("auto", false, "", false).Contains("grim"), "X11 selected a Wayland-only capture tool");
            Check(ScreenCapture.ScreenshotCandidates("auto", true, "KDE", false).SequenceEqual(["spectacle"]), "KDE selected a wlroots-only tool");
            Check(ScreenCapture.ScreenshotCandidates("auto", true, "GNOME", false).SequenceEqual(["gnome-screenshot"]), "GNOME selected a wlroots-only tool");
            Check(ScreenCapture.ScreenshotCandidates("auto", true, "", true).SequenceEqual(["grim"]), "wlroots capture changed");
            Check(ScreenCapture.ScreenshotCandidates("scrot", true, "KDE", false).SequenceEqual(["scrot"]), "Explicit user choice was overwritten");
        });
        test("Proton log discovery follows Steam libraries and chooses the active prefix", () => InDirectory(directory =>
        {
            var home = Path.Combine(directory, "home");
            var steam = Path.Combine(home, ".local", "share", "Steam", "steamapps"); Directory.CreateDirectory(steam);
            var library = Path.Combine(directory, "Games on another disk");
            File.WriteAllText(Path.Combine(steam, "libraryfolders.vdf"), "\"libraryfolders\" { \"1\" { \"path\" \"" + library.Replace("\\", "\\\\") + "\" } }");
            string WriteLog(string prefix)
            {
                var log = Path.Combine(prefix, "pfx", "drive_c", "users", "steamuser", "AppData", "Local", "Warframe", "EE.log");
                Directory.CreateDirectory(Path.GetDirectoryName(log)!); File.WriteAllText(log, "fixture"); return log;
            }
            var moved = WriteLog(Path.Combine(library, "steamapps", "compatdata", "230410"));
            Check(ProtonPaths.FindLog(home) == moved, "Secondary Steam library was missed");
            File.SetLastWriteTimeUtc(moved, DateTime.UtcNow.AddHours(-2));
            var custom = Path.Combine(directory, "custom-prefix"); var current = WriteLog(custom);
            Check(ProtonPaths.FindLog(home, custom) == current, "Explicit active Proton prefix was missed");
            File.WriteAllText(Path.Combine(steam, "libraryfolders.vdf"), "truncated manifest");
            Check(ProtonPaths.FindLog(home, custom) == current, "Broken library manifest hid the explicit prefix");
        }));
        test("Foundry notification callbacks release account locks and failures do not stop refresh", () => InDirectory(directory =>
        {
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture" }] });
            var settings = Settings.Defaults(); settings["notify_foundry"] = true; store.Write("settings", settings);
            new SnapshotStore(Path.Combine(directory, "companion.sqlite")).Commit(InventoryParser.Parse(
                Encoding.UTF8.GetBytes("""{"MiscItems":[],"PendingRecipes":[{"ItemType":"/Recipe","CompletionDate":{"$date":{"$numberLong":"1000"}}}],"LastInventorySync":123}"""), "fixture", true));
            var runtime = new CompanionRuntime(directory, true);
            var lockReleased = false;
            runtime.NotificationRequested += (_, _) =>
            {
                lockReleased = Task.Run(runtime.GetSettings).Wait(TimeSpan.FromSeconds(2));
                throw new InvalidOperationException("Simulated desktop notification failure");
            };
            try
            {
                runtime.Start(watchGame: false);
                Check(SpinWait.SpinUntil(() => J.A(runtime.Get("state", new Dictionary<string, string>()), "events")
                    .Any(e => J.S(e, "text")?.StartsWith("Notification delivery failed:", StringComparison.Ordinal) == true), TimeSpan.FromSeconds(10)), "Notification failure was not reported");
                Check(lockReleased, "Desktop callback ran while the account lock was held");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Platform changes reuse bounded market clients while existing views remain valid", () => InDirectory(directory =>
        {
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                var pc = runtime.View().Market;
                foreach (var platform in new[] { "ps4", "xb1", "swi", "pc", "ps4", "pc" })
                    runtime.Post("settings", new JsonObject { ["platform"] = platform }, CancellationToken.None).GetAwaiter().GetResult();
                Check(ReferenceEquals(pc, runtime.View().Market), "Returning to a platform replaced its still-used market client.");
                Check(J.S(runtime.GetSettings(), "platform") == "pc", "Platform setting was not persisted.");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Compositor bindings normalize modifiers and replace only the managed Lua block", () =>
        {
            Check(CompositorBindings.Line("sway", "Win+Alt+F9", "curl") == "bindsym Mod4+Mod1+F9 exec curl", "Sway modifiers differ");
            Check(CompositorBindings.Line("hyprland", "Ctrl+F10", "curl") == "bind = CTRL, F10, exec, curl", "Hyprland modifiers differ");
            var line = CompositorBindings.Line("hyprland-lua", "Super+F9", "curl");
            Check(line == "hl.bind(\"SUPER + F9\", hl.dsp.exec_cmd(\"curl\"))", "Lua binding differs");
            var initial = CompositorBindings.MergeLua("-- User configuration\n", [line]);
            var again = CompositorBindings.MergeLua(initial.Text, [line]);
            Check(initial.Added && !again.Added && again.Text == initial.Text, "Lua installation is not idempotent");
            var updated = CompositorBindings.MergeLua(initial.Text + "-- User footer\n", []);
            Check(updated.Text.StartsWith("-- User configuration", StringComparison.Ordinal) && updated.Text.EndsWith("-- User footer\n", StringComparison.Ordinal) && !updated.Text.Contains("hl.bind"), "Disabling keys changed user configuration");
            try { CompositorBindings.MergeLua("-- >>> warframeproject hotkeys (managed)", []); throw new Exception("Broken managed block accepted"); } catch (InventoryException) { }
        });
        test("Oversized log continuations cannot become login events and timestamps stay finite", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log");
            File.WriteAllText(path, new string('x', 70000));
            var log = new GameLog(); var signals = new List<LogSignal>(); log.Signal += signals.Add;
            log.Poll(path);
            File.AppendAllText(path, "Sys [Info]: Logged in Spoof\n[UTC: Wed Nov 11 00:00:00 2026]\n" + new string('9', 400) + " Sys [Info]: Logged in Genuine\n");
            log.Poll(path);
            Check(signals.Count(s => s.Kind == "login") == 1 && log.Player == "Genuine", "Oversized continuation was interpreted as a separate login");
            Check(signals.All(s => s.Time == null || double.IsFinite(s.Time.Value)), "Invalid timestamp escaped into account state");
            File.AppendAllText(path, new string('x', 70000) + " Sys [Info]: Logged in AnotherSpoof\n");
            log.Poll(path); Check(log.Player == "Genuine", "Oversized complete line was parsed");
        }));
        test("Rotated logs cannot update the previous account before a new login", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log");
            File.WriteAllText(path, "Sys [Info]: Logged in First\nOnMasteryIconReady1(Loaded:/Rank14_icon)\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var runtime = new CompanionRuntime(directory, true) { FindGameProcess = () => 123 };
            try {
                runtime.StartGameWatcher();
                Check(J.B(runtime.Summary()["account"]?["playing"]), "Initial login was not detected");
                File.Move(path, path + ".old"); File.WriteAllText(path, "OnMasteryIconReady1(Loaded:/Rank29_icon)\n");
                Check(SpinWait.SpinUntil(() => !J.B(runtime.Summary()["account"]?["playing"]), TimeSpan.FromSeconds(8)), "Rotated log retained old account association");
                Check(store.Read<RegistryState>("registry")!.Accounts.Single().Badge == 14, "Orphan rank updated the previous account");
                File.AppendAllText(path, "Sys [Info]: Logged in Second\nOnMasteryIconReady1(Loaded:/Rank5_icon)\n");
                Check(SpinWait.SpinUntil(() => store.Read<RegistryState>("registry")!.Accounts.Any(a => a.Name == "Second" && a.Badge == 5), TimeSpan.FromSeconds(8)), "New login did not reconnect monitoring");
            } finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Drop tables recover from invalid refreshes and keep valid offline data", () => InDirectory(directory =>
        {
            const string table = "transientRewards";
            var handler = new DropTableHandler();
            using var cache = new CachedJson(directory, false, handler, TimeSpan.FromSeconds(2));
            var loader = new CatalogLoader(cache);
            CachedDocument Fetch() => loader.DropTable(table, true, CancellationToken.None).GetAwaiter().GetResult();
            Check(J.S(Fetch().Data[table]![0]) == "primary" && handler.MirrorCalls == 0, "Healthy primary contacted mirror");
            handler.InvalidPrimary = true;
            var recovered = Fetch();
            Check(!recovered.Stale && J.S(recovered.Data[table]![0]) == "mirror" && handler.MirrorCalls == 1, "Stale cache displaced fresh mirror");
            handler.MirrorDown = true;
            var saved = Fetch();
            Check(saved.Stale && J.S(saved.Data[table]![0]) == "mirror", "Invalid refresh displaced the latest saved drop data");
            using var offline = new CachedJson(directory, true);
            Check(J.A(new CatalogLoader(offline).DropTable(table, true, CancellationToken.None).GetAwaiter().GetResult().Data, table).Any(), "Offline data lost");
            try { loader.DropTable("relics", true, CancellationToken.None).GetAwaiter().GetResult(); throw new Exception("Unavailable table accepted"); }
            catch (IOException) { }
            try { loader.DropTable(table, true, new CancellationToken(true)).GetAwaiter().GetResult(); throw new Exception("Cancellation ignored"); }
            catch (OperationCanceledException) { }
        }));
        test("Malformed cached validators are not forwarded as HTTP headers", () => InDirectory(directory =>
        {
            const string url = "https://fixture.invalid/catalog";
            var path = Path.Combine(directory, Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(url))) + ".json");
            foreach (var invalid in new[] { "\"tag\"\r\nInjected: value", new string('x', 9000) })
            {
                File.WriteAllText(path, "{}"); File.WriteAllText(path + ".etag", invalid);
                var handler = new ValidatorHandler(); using var cache = new CachedJson(directory, false, handler, TimeSpan.FromSeconds(2));
                var result = cache.Get(url, TimeSpan.Zero, force: true).GetAwaiter().GetResult();
                Check(!handler.Forwarded && !result.Stale, "Malformed validator was forwarded or prevented refresh");
            }
        }));
        test("Stalled response bodies time out and retain valid cached data", () => InDirectory(directory =>
        {
            const string url = "https://fixture.invalid/catalog";
            var path = Path.Combine(directory, Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(url))) + ".json");
            File.WriteAllText(path, "{\"cached\":true}");
            var handler = new StalledBodyHandler();
            using var cache = new CachedJson(directory, false, handler, TimeSpan.FromSeconds(2));
            var result = cache.Get(url, TimeSpan.Zero, force: true).GetAwaiter().GetResult();
            Check(handler.BodyStarted && result.Stale && J.B(result.Data["cached"]), "Stalled body did not fall back to cache");
            Check(File.ReadAllText(path) == "{\"cached\":true}", "Timeout changed the cache");
            try { cache.Blob(url + "/blob", TimeSpan.Zero).GetAwaiter().GetResult(); throw new Exception("Stalled binary body completed"); } catch (OperationCanceledException) { }
            Check(!Directory.EnumerateFiles(directory, "*.bin").Any(), "Partial binary download was persisted");
        }));
        test("Profile Retry-After survives restart without another service request", () => InDirectory(directory =>
        {
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Id = "0123456789abcdef01234567" }] });
            var handler = new RefusedProfileHandler();
            for (var pass = 0; pass < 2; pass++)
            {
                var runtime = new CompanionRuntime(directory, false, false, handler);
                try { try { runtime.Post("profile/refresh", new JsonObject(), CancellationToken.None).GetAwaiter().GetResult(); throw new Exception("Refused profile accepted"); } catch (InventoryException) { } }
                finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            }
            Check(handler.Calls == 1, "Restart bypassed profile backoff");
            Check(new StateStore(Path.Combine(directory, "state.sqlite")).Read<DateTimeOffset>("profile-request-after") > DateTimeOffset.UtcNow.AddMinutes(30), "Retry-After was ignored");
        }));
        test("Late process detection retains the account already identified by the log", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["ocr_enabled"] = false;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            int? detected = null;
            var runtime = new CompanionRuntime(directory, true) {
                FindGameProcess = () => detected, GameStartedAt = _ => DateTimeOffset.UtcNow.AddMinutes(-1)
            };
            try {
                runtime.StartGameWatcher();
                Check(runtime.Summary()["account"]?["key"] != null, "Log account missing");
                detected = 123;
                Check(SpinWait.SpinUntil(() => J.B(runtime.Summary()["account"]?["playing"]), TimeSpan.FromSeconds(8)), "Late process discovery lost the logged-in account");
            } finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Account summaries keep identity and inventory consistent during switches", () => InDirectory(directory =>
        {
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("registry", new RegistryState { Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }] });
            var store = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            foreach (var key in new[] { "first", "second" })
                store.Commit(InventoryParser.Parse(Encoding.UTF8.GetBytes("{\"MiscItems\":[],\"LastInventorySync\":100}"), key, true) with { Provider = key });
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                Parallel.Invoke(
                    () => { for (var i = 0; i < 100; i++) runtime.Post("account/switch", J.Node(new { key = i % 2 == 0 ? "second" : "first" }), CancellationToken.None).GetAwaiter().GetResult(); },
                    () => { for (var i = 0; i < 100; i++) { var summary = runtime.Summary(); Check(J.S(summary["account"]!, "key") == J.S(summary["sources"]!["inventory"]!, "source"), "Summary mixed accounts"); } });
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Clearing finished goals requires the reviewed account and board", () => InDirectory(directory =>
        {
            AccountState Account(string key) => new() { Key = key, Manual = new() {
                Tasks = [new("/Cell", 1, 1), new("/Other", 2, 2)] } };
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("registry",
                new RegistryState { Active = "first", Accounts = [Account("first"), Account("second")] });
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                runtime.Catalog.Resources["/Cell"] = "Cell";
                runtime.Catalog.Resources["/Other"] = "Other";
                JsonNode Board() => runtime.Get("tasks", new Dictionary<string, string>());
                JsonNode Post(string route, object body) => runtime.Post(route, J.Node(body), default).GetAwaiter().GetResult();
                void Reject(object body)
                {
                    try { Post("tasks/clear", body); }
                    catch (InventoryException) { return; }
                    throw new Exception("A stale or unbound request cleared the board");
                }
                var snapshot = JsonNode.Parse("""{"LastInventorySync":100,"MiscItems":[{"ItemType":"/Cell","ItemCount":1}],"Suits":[],"Recipes":[],"XPInfo":[]}""")!;
                Post("inventory/import", snapshot);
                var board = Board();
                Check(J.S(board, "accountKey") == "first" && J.N(board, "done") == 1, "Wrong review snapshot");
                var review = new { accountKey = "first", sig = J.S(board, "sig") };
                Reject(new { });
                Post("account/switch", new { key = "second" });
                Post("inventory/import", snapshot);
                Check(J.S(Board(), "sig") == review.sig, "Fixture must have identical board signatures across accounts");
                Reject(review);
                Check(J.A(Board(), "tasks").Count() == 2, "Another account lost a goal");
                Post("account/switch", new { key = "first" });
                Post("manual/task", new { accountKey = "first", uid = "/Other", onBoard = true, target = 3 });
                Reject(review);
                board = Board();
                Check(J.A(board, "tasks").Count() == 2, "Stale review removed a goal");
                var latest = new { accountKey = "first", sig = J.S(board, "sig") };
                Check(J.N(Post("tasks/clear", latest), "removed") == 1, "Finished goal was not removed");
                Check(J.S(J.A(Board(), "tasks").Single(), "uid") == "/Other", "Unfinished goal was removed");
                Reject(latest);
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Account metadata follows confirmed snapshots without stale cached state", () => InDirectory(directory =>
        {
            var store = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            var first = InventoryParser.Parse(Encoding.UTF8.GetBytes("{\"MiscItems\":[],\"LastInventorySync\":100}"), "first", true) with { MasteryRank = 14 };
            Check(store.CurrentMetadata("first") == null, "Missing account invented metadata");
            store.Commit(first);
            Check(store.CurrentMetadata("first") == new SnapshotMetadata(14, 100), "Confirmed metadata missing");
            store.Commit(first with { MasteryRank = 20, SourceTimestamp = 200, Complete = false });
            Check(store.CurrentMetadata("first") == new SnapshotMetadata(14, 100), "Partial capture replaced metadata");
            new SnapshotStore(Path.Combine(directory, "companion.sqlite")).ClearCurrent("first");
            Check(store.CurrentMetadata("first") == null, "External clear left stale metadata");
        }));
        test("Inventory comparison and keep minimum follow an account through linking, switching and restart", () => InDirectory(directory =>
        {
            var state = new StateStore(Path.Combine(directory, "state.sqlite"));
            var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            state.Write("registry", new RegistryState { Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }] });
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                void Post(string route, object value) => runtime.Post(route, J.Node(value), CancellationToken.None).GetAwaiter().GetResult();
                JsonNode Get(string route) => runtime.Get(route, new Dictionary<string, string>());
                void Save(string key, object minimum) => Post("inventory/keep", new { uid = "/P", accountKey = key, minimum });
                const string linked = "0123456789abcdef01234567";
                foreach (var sync in new[] { 100, 200 })
                    runtime.Post("inventory/import", JsonNode.Parse($$"""{"MiscItems":[{"ItemType":"/P","ItemCount":{{sync / 10}}}],"Suits":[],"Recipes":[],"XPInfo":[],"LastInventorySync":{{sync}}}""")!, CancellationToken.None).GetAwaiter().GetResult();
                Save("first", 4);
                Post("account/set", new { id = linked });
                Check(J.N(J.A(Get("inventory/changes"), "items").Single(), "delta") == 10, "Linking lost the comparison baseline");
                snapshots.SeedLinkedAccount("first", linked);
                Check(snapshots.History(linked).Count == 2 && snapshots.ConfirmedPair(linked).Previous?.AccountId == linked, "Link replay duplicated or mislabeled snapshots");
                Post("account/switch", new { key = "second" });
                try { Save("first", 9); throw new Exception("Stale editor wrote to new account"); } catch (InventoryException) { }
                Check(!J.A(Get("inventory/copies"), "copies").Any() && Get("inventory/changes")["from"] == null, "Account B saw account A data");
                foreach (var invalid in new object[] { -1, 1.5, "4", 2147483648L })
                    try { Save("second", invalid); throw new Exception("Invalid keep minimum accepted"); } catch (InventoryException) { }
                Save("second", 8); Save("second", 0);
                Check(!J.A(Get("inventory/copies"), "copies").Any(), "Zero did not clear minimum");
                runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
                runtime = new CompanionRuntime(directory, true);
                Post("account/switch", new { key = "first" });
                var row = J.A(Get("inventory/copies"), "copies").Single();
                Check(J.N(row, "minimum") == 4 && J.N(row, "spare") == 16, "Minimum or ownership was lost on restart");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("File notifications suppress unchanged anonymous exports across restarts and account switches", () => InDirectory(directory =>
        {
            var state = new StateStore(Path.Combine(directory, "state.sqlite"));
            state.Write("registry", new RegistryState { Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }] });
            var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            const string partial = """{"MiscItems":[]}""";
            const string complete = """{"MiscItems":[],"Suits":[],"XPInfo":[],"Recipes":[],"LastInventorySync":100}""";
            void Read(string text, string? next = null)
            {
                var runtime = new CompanionRuntime(directory, true);
                try
                {
                    using var input = new MemoryStream(Encoding.UTF8.GetBytes(text));
                    runtime.ImportWatchedInventory(input, CancellationToken.None, Path.Combine(directory, "export.json")).GetAwaiter().GetResult();
                    if (next != null) runtime.Post("account/switch", J.Node(new { key = next }), CancellationToken.None).GetAwaiter().GetResult();
                }
                finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            }
            Read(partial); Read(partial); Read(complete); Read(complete + " ", "second"); Read(complete + " ");
            Check(snapshots.History("first").Count == 2, "Restart or repeat sync duplicated history");
            Check(snapshots.History("second").Count == 0, "An old anonymous file was applied to the new account");
        }));
        foreach (var switchBack in new[] { false, true })
        test("Watched inventory discards an interrupted export across restart" + (switchBack ? " after switching back" : ""), () => InDirectory(directory =>
        {
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("registry", new RegistryState {
                Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }]
            });
            var file = Path.Combine(directory, "inventory.json");
            const string export = """{"MiscItems":[],"Suits":[],"Recipes":[],"XPInfo":[],"LastInventorySync":100}""";
            var runtime = new CompanionRuntime(directory, true);
            bool Import(Stream input) => runtime.ImportWatchedInventory(input, CancellationToken.None, file).GetAwaiter().GetResult();
            void Switch(string key) => runtime.Post("account/switch", J.Node(new { key }), CancellationToken.None).GetAwaiter().GetResult();
            try
            {
                using var interrupted = new CallbackStream(Encoding.UTF8.GetBytes(export), () =>
                {
                    Switch("second");
                    if (switchBack) Switch("first");
                });
                Check(!Import(interrupted), "An interrupted export was accepted after switching back");
                runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
                runtime = new CompanionRuntime(directory, true);
                using var repeat = new MemoryStream(Encoding.UTF8.GetBytes(export));
                Check(!Import(repeat), "Restart imported an export discarded during a switch");
                var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
                Check(snapshots.History("first").Count == 0 && snapshots.History("second").Count == 0, "Discarded export changed inventory");
                var owner = switchBack ? "first" : "second";
                using var fresh = new CallbackStream(Encoding.UTF8.GetBytes(export.Replace("100", "101")), () => Switch(owner));
                Check(Import(fresh) && snapshots.History(owner).Count == 1, "A fresh export for a stable selection was lost");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Watched inventory cannot cross an account switch during reading", () => InDirectory(directory =>
        {
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("registry", new RegistryState { Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }] });
            var runtime = new CompanionRuntime(directory, true);
            var bytes = Encoding.UTF8.GetBytes("{\"MiscItems\":[],\"Suits\":[],\"Recipes\":[],\"XPInfo\":[],\"LastInventorySync\":100}");
            try {
                using var input = new CallbackStream(bytes, () => runtime.Post("account/switch", JsonNode.Parse("{\"key\":\"second\"}")!, CancellationToken.None).GetAwaiter().GetResult());
                Check(!runtime.ImportWatchedInventory(input, CancellationToken.None).GetAwaiter().GetResult(), "Changed account accepted watched file");
                var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
                Check(snapshots.History("first").Count == 0 && snapshots.History("second").Count == 0, "Discarded file modified inventory");
                using var stable = new MemoryStream(bytes);
                Check(runtime.ImportWatchedInventory(stable, CancellationToken.None).GetAwaiter().GetResult(), "Stable account could not import");
            } finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Bounded reads reject growth and malformed log integers do not stop parsing", () =>
        {
            using var exact = new MemoryStream(new byte[16]);
            Check(LimitedRead.Bytes(exact, 16, CancellationToken.None).GetAwaiter().GetResult().Length == 16, "Exact limit rejected");
            using var larger = new MemoryStream(new byte[100]);
            try { LimitedRead.Bytes(larger, 16, CancellationToken.None).GetAwaiter().GetResult(); throw new Exception("Oversized stream accepted"); } catch (InventoryException) { }
            Check(larger.Position == 17, "Reader consumed beyond the limit probe");
            Check(!GameLog.Parse("OnMasteryIconReady1(Loaded:/Rank99999999999999999999_icon)").Any(), "Overflow rank accepted");
            Check(!GameLog.Parse("RollDuviriOffers /Lotus/Item generated as an owned Cave selection for category: 99999999999999999999").Any(s => s.Kind == "duviri-item"), "Overflow category accepted");
        });
        test("Stalled hotkey registration times out and late completion cleans up safely", () => InDirectory(directory =>
        {
            if (!OperatingSystem.IsWindows()) return;
            var runtime = new CompanionRuntime(directory, true);
            var fake = new StalledHotkeys();
            var hotkeys = new WarframeCompanion.Desktop.NativeHotkeys(runtime, "http://127.0.0.1:8642", fake);
            try
            {
                var started = System.Diagnostics.Stopwatch.StartNew();
                try { hotkeys.Register(); throw new Exception("Stalled registration succeeded"); }
                catch (InventoryException e) { Check(e.Message.Contains("timed out"), "Wrong failure for stalled registration"); }
                Check(started.Elapsed < TimeSpan.FromSeconds(4), "Registration blocked indefinitely");
                fake.Release.Set();
                Check(fake.Cleaned.Wait(TimeSpan.FromSeconds(2)), "Late worker did not unregister keys");
                hotkeys.Dispose();
                try { hotkeys.Register(); throw new Exception("Registration started after disposal"); }
                catch (ObjectDisposedException) { }
            }
            finally { fake.Release.Set(); hotkeys.Dispose(); runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Deferred desktop startup serves the UI before game monitoring begins", () => InDirectory(directory =>
        {
            using var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
            var port = ((IPEndPoint)listener.LocalEndpoint).Port; listener.Stop();
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "Sys [Info]: Logged in DeferredFixture\n");
            var settings = Settings.Defaults(); settings["ee_log_path"] = log; settings["memory_scan_enabled"] = false;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            var server = CompanionServer.Start(directory, offline: true, port: port, watchGame: false, deferRuntimeStart: true).GetAwaiter().GetResult();
            try
            {
                using var client = new HttpClient(new HttpClientHandler { UseProxy = false });
                Check(client.GetStringAsync(server.Url).GetAwaiter().GetResult().Contains("<html"), "Deferred startup cannot serve UI assets");
                Check(server.Runtime.Log.Player == null, "Game log read before window creation");
                server.Runtime.Start(false);
                Check(server.Runtime.Log.Player == null, "No-game startup activated monitoring");
            }
            finally { server.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Profile ownership prevents duplicate writers and authenticates window activation", () => InDirectory(directory =>
        {
            using var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
            var port = ((IPEndPoint)listener.LocalEndpoint).Port; listener.Stop();
            var server = CompanionServer.Start(directory, offline: true, port: port, watchGame: false).GetAwaiter().GetResult();
            try
            {
                var credential = LocalApiCredential.Read(directory, port);
                try { using var duplicate = ProfileInstance.Acquire(directory); throw new Exception("Duplicate profile lock succeeded"); }
                catch (ProfileInUseException) { }
                Check(LocalApiCredential.Read(directory, port) == credential, "Duplicate startup replaced credentials");
                Check(!ProfileInstance.TryShow(directory, port).GetAwaiter().GetResult(), "Headless instance pretended to show a window");
                var shown = 0; server.Runtime.Desktop = true; server.Runtime.ShowRequested += () => shown++;
                Check(ProfileInstance.TryShow(directory, port).GetAwaiter().GetResult() && shown == 1, "Authenticated activation failed");
                File.WriteAllText(LocalApiCredential.PathFor(directory, port), "Authorization: Bearer " + new string('0', 64));
                Check(!ProfileInstance.TryShow(directory, port).GetAwaiter().GetResult() && shown == 1, "Invalid credential activated a window");
            }
            finally { server.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            using var reopened = ProfileInstance.Acquire(directory);
        }));
        test("Failed and cancelled host preparation release the profile lease", () => InDirectory(directory =>
        {
            try
            {
                CompanionServer.Start(directory, offline: true, port: 0, watchGame: false).GetAwaiter().GetResult();
                throw new Exception("Invalid port was accepted");
            }
            catch (ArgumentOutOfRangeException e) when (e.ParamName == "port") { }

            using var cancelled = new CancellationTokenSource();
            cancelled.Cancel();
            try
            {
                CompanionServer.Start(directory, offline: true, cancellation: cancelled.Token, watchGame: false).GetAwaiter().GetResult();
                throw new Exception("Cancelled startup completed");
            }
            catch (OperationCanceledException) { }
            using var lease = ProfileInstance.Acquire(directory);
        }));
        test("API credentials rotate, stay private and are removed on shutdown", () => InDirectory(directory =>
        {
            using var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
            var port = ((IPEndPoint)listener.LocalEndpoint).Port; listener.Stop();
            string? previous = null;
            for (var pass = 0; pass < 2; pass++)
            {
                var server = CompanionServer.Start(directory, offline: true, port: port, watchGame: false).GetAwaiter().GetResult();
                try
                {
                    var credential = LocalApiCredential.Read(directory, port);
                    Check(credential != previous, "Credential was reused after restart");
                    if (OperatingSystem.IsWindows())
                    {
                        var security = System.IO.FileSystemAclExtensions.GetAccessControl(new FileInfo(LocalApiCredential.PathFor(directory, port)));
                        var user = System.Security.Principal.WindowsIdentity.GetCurrent().User!;
                        var rules = security.GetAccessRules(true, true, typeof(System.Security.Principal.SecurityIdentifier)).Cast<System.Security.AccessControl.FileSystemAccessRule>().ToArray();
                        Check(security.AreAccessRulesProtected && rules.Length == 1 && rules[0].IdentityReference == user, "Credential ACL is not restricted to the current user");
                    }
                    if (!OperatingSystem.IsWindows()) Check(File.GetUnixFileMode(LocalApiCredential.PathFor(directory, port)) == (UnixFileMode.UserRead | UnixFileMode.UserWrite), "Credential permissions are not private");
                    using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
                    if (previous != null) {
                        client.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", previous);
                        using var rejected = client.GetAsync(server.Url + "/api/state").GetAwaiter().GetResult();
                        Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Previous session credential was accepted");
                    }
                    using var invalid = client.GetAsync(server.Url + "/session?token=wrong").GetAwaiter().GetResult();
                    Check(invalid.StatusCode == HttpStatusCode.Unauthorized, "Invalid session bootstrap accepted");
                    using var session = client.GetAsync(server.LaunchUrl).GetAwaiter().GetResult();
                    var cookie = string.Join(";", session.Headers.GetValues("Set-Cookie"));
                    Check(cookie.Contains("httponly", StringComparison.OrdinalIgnoreCase) && cookie.Contains("samesite=strict", StringComparison.OrdinalIgnoreCase), "Session cookie missing browser protections");
                    Check(session.Headers.Location?.OriginalString == "/", "Session did not remove credential from navigation URL");
                    previous = credential;
                }
                finally { server.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
                Check(!File.Exists(LocalApiCredential.PathFor(directory, port)), "Credential remained after clean shutdown");
            }
        }));
        test("Disabling memory capture cancels active work and discards a late result", () => InDirectory(directory =>
        {
            const string id = "0123456789abcdef01234567";
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Id = id }] });
            var settings = Settings.Defaults(); settings["memory_scan_enabled"] = true; store.Write("settings", settings);
            var runtime = new CompanionRuntime(directory, true);
            typeof(CompanionRuntime).GetField("playingKey", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.SetValue(runtime, "fixture");
            typeof(CompanionRuntime).GetProperty("GameProcess")!.SetValue(runtime, 123);
            using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
            CancellationToken observed = default;
            var failAfterCancellation = false;
            runtime.ReadMemory = (_, _, token, _) => {
                observed = token; entered.Set(); release.Wait(TimeSpan.FromSeconds(10));
                if (failAfterCancellation) throw new IOException("Fixture: target closed during cancellation.");
                return new(InventoryParser.Parse(Encoding.UTF8.GetBytes("{\"MiscItems\":[],\"LastInventorySync\":100}"), id), ["MiscItems"]);
            };
            Task? capture = null;
            try
            {
                capture = runtime.Post("memory/read", new JsonObject(), CancellationToken.None);
                Check(entered.Wait(TimeSpan.FromSeconds(5)), "Synthetic capture did not start");
                try { runtime.Post("memory/read", new JsonObject(), default).GetAwaiter().GetResult(); throw new Exception("Concurrent read was accepted"); }
                catch (InventoryException e) when (e.Message.Contains("already running")) { }
                runtime.Post("settings", JsonNode.Parse("{\"memory_scan_enabled\":false}")!, CancellationToken.None).GetAwaiter().GetResult();
                Check(observed.IsCancellationRequested, "Disabling did not cancel the active capture");
                release.Set(); capture.GetAwaiter().GetResult();
                Check(!runtime.ScanRunning, "Cancelled scanner stayed running");
                Check(new SnapshotStore(Path.Combine(directory, "companion.sqlite")).History(id).Count == 0, "Cancelled result was persisted");
                entered.Reset();
                release.Reset();
                failAfterCancellation = true;
                runtime.Post("settings", new JsonObject { ["memory_scan_enabled"] = true }, default).GetAwaiter().GetResult();
                capture = runtime.Post("memory/read", new JsonObject(), default);
                Check(entered.Wait(TimeSpan.FromSeconds(5)), "Second synthetic capture did not start");
                runtime.Post("settings", new JsonObject { ["memory_scan_enabled"] = false }, default).GetAwaiter().GetResult();
                release.Set();
                capture.GetAwaiter().GetResult();
                Check(!runtime.ScanRunning && runtime.ScanError == null, "Cancelled read reported a late I/O failure");
                using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
                try { MemoryProvider.Scan(int.MaxValue, id, cancelled.Token); throw new Exception("Cancelled scan proceeded"); } catch (OperationCanceledException) { }
            }
            finally { release.Set(); capture?.GetAwaiter().GetResult(); runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Manual memory capture rejects unverified inventory", () => InDirectory(directory =>
        {
            const string id = "0123456789abcdef01234567";
            var path = Path.Combine(directory, "EE.log");
            File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture", Id = id }] });
            var settings = Settings.Defaults();
            settings["ee_log_path"] = path;
            settings["memory_scan_enabled"] = true;
            store.Write("settings", settings);
            var runtime = new CompanionRuntime(directory, true);
            runtime.FindGameProcess = () => 123;
            var reads = 0;
            runtime.ReadMemory = (_, account, _, _) =>
            {
                Interlocked.Increment(ref reads);
                return new(InventoryParser.Parse("{\"MiscItems\":[],\"LastInventorySync\":100}"u8.ToArray(), account), ["MiscItems"]);
            };
            try
            {
                runtime.StartGameWatcher();
                Check(SpinWait.SpinUntil(() => J.B(runtime.Get("state", new Dictionary<string, string>())["account"]?["playing"]), TimeSpan.FromSeconds(5)), "Fixture did not establish a game session");
                Check(Volatile.Read(ref reads) == 0, "Historical login started a read");
                var result = runtime.Post("memory/read", new JsonObject(), default).GetAwaiter().GetResult();
                Check(Volatile.Read(ref reads) == 1 && J.S(result, "error")?.Contains("unverified") == true, "Explicit read did not reject unverified inventory");
                Check(new SnapshotStore(Path.Combine(directory, "companion.sqlite")).History(id).Count == 0, "Unverified result was persisted");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Mission bursts suppress late duplicates and preserve a later inventory sync", () => InDirectory(directory =>
        {
            const string id = "0123456789abcdef01234567";
            var path = Path.Combine(directory, "EE.log");
            File.WriteAllText(path, "Sys [Info]: Logged in Fixture\nMissionSucceeded\nInventory updated");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture", Id = id }] });
            var settings = Settings.Defaults();
            settings["ee_log_path"] = path;
            settings["memory_scan_enabled"] = true;
            store.Write("settings", settings);
            var runtime = new CompanionRuntime(directory, true);
            long clock = 1000;
            var polls = 0;
            runtime.FindGameProcess = () => { Interlocked.Increment(ref polls); return 123; };
            runtime.MemoryClock = () => Interlocked.Read(ref clock);
            var reads = 0;
            var syncs = 0;
            using var finishFirst = new ManualResetEventSlim();
            runtime.ReadMemory = (_, account, token, _) =>
            {
                if (Interlocked.Increment(ref reads) == 1) finishFirst.Wait(TimeSpan.FromSeconds(12), token);
                var snapshot = InventoryParser.Parse("{\"MiscItems\":[],\"LastInventorySync\":100}"u8.ToArray(), account);
                return new(snapshot with { IdentityVerified = true }, ["MiscItems", "Suits", "Recipes", "XPInfo"]);
            };
            try
            {
                void WaitFor(Func<bool> condition, string message) =>
                    Check(SpinWait.SpinUntil(condition, TimeSpan.FromSeconds(8)), message);
                void Tick(long now) => Interlocked.Exchange(ref clock, now);
                void AppendSyncs(int count, string lines)
                {
                    File.AppendAllText(path, lines);
                    WaitFor(() => Volatile.Read(ref syncs) >= count, "Fixture sync was not observed");
                    Check(Volatile.Read(ref syncs) == count, "Unexpected historical sync was emitted");
                }
                void WaitForPolls()
                {
                    var currentPolls = Volatile.Read(ref polls);
                    WaitFor(() => Volatile.Read(ref polls) >= currentPolls + 2, "Game watcher stopped polling");
                }
                runtime.StartGameWatcher();
                WaitFor(() => J.B(runtime.Summary()["account"]?["playing"]), "Fixture did not establish a game session");
                runtime.Log.Signal += signal => { if (signal.Kind == "sync") Interlocked.Increment(ref syncs); };
                AppendSyncs(3, "\nMissionSucceeded\nExitLevel\nInventory updated\n");
                Tick(4000);
                WaitFor(() => Volatile.Read(ref reads) == 1, "Live mission did not start a read");
                Tick(11000);
                AppendSyncs(6, "EndOfMatch.lua: Mission Succeeded\nExitLevel\nInventory updated\n");
                finishFirst.Set();
                var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
                WaitFor(() => snapshots.Current(id) != null, "Live mission sync did not save verified inventory");
                Tick(20000);
                WaitForPolls();
                Check(Volatile.Read(ref reads) == 1, "Late mission messages queued a duplicate read");
                AppendSyncs(7, "MissionFailed\n");
                Tick(27000);
                WaitFor(() => Volatile.Read(ref reads) == 2, "A later mission without an inventory message was missed");
                Tick(31000);
                AppendSyncs(8, "Inventory updated\n");
                Tick(38000);
                WaitFor(() => Volatile.Read(ref reads) == 3, "Late inventory update after a fallback read was missed");
                Tick(54000);
                AppendSyncs(9, "MissionSucceeded\n");
                foreach (var value in new[] { false, true })
                    runtime.Post("settings", new JsonObject { ["memory_scan_enabled"] = value }, default).GetAwaiter().GetResult();
                Tick(61000);
                WaitForPolls();
                Check(Volatile.Read(ref reads) == 3, "A queued read survived disabling");
                Check(snapshots.History(id).Count == 1, "Duplicate syncs grew snapshot history");
            }
            finally { finishFirst.Set(); runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Desktop startup does not wait for historical game log processing", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var settings = Settings.Defaults(); settings["ee_log_path"] = path;
            settings["memory_scan_enabled"] = false; settings["ocr_enabled"] = false; store.Write("settings", settings);
            using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
            var runtime = new CompanionRuntime(directory, true);
            runtime.Log.Signal += signal => { if (signal.Kind == "login") { entered.Set(); release.Wait(TimeSpan.FromSeconds(10)); } };
            var started = Task.Run(() => runtime.Start());
            try
            {
                Check(entered.Wait(TimeSpan.FromSeconds(5)), "Historical log processing did not start");
                Check(started.Wait(TimeSpan.FromSeconds(2)), "Historical log processing blocked desktop startup");
            }
            finally { release.Set(); started.GetAwaiter().GetResult(); runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Public profile timeout does not stop game log monitoring", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture", Id = "0123456789abcdef01234567" }] });
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["profile_auto_refresh"] = true;
            settings["memory_scan_enabled"] = false; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var handler = new TimeoutProfileHandler(); var runtime = new CompanionRuntime(directory, false, false, handler);
            try
            {
                runtime.StartGameWatcher();
                Check(handler.Called, "Profile request was not attempted");
                File.AppendAllText(path, "OnMasteryIconReady1(Loaded:/Rank18_icon)\n");
                Check(SpinWait.SpinUntil(() => store.Read<RegistryState>("registry")!.Accounts.Single().Badge == 18, TimeSpan.FromSeconds(8)), "Profile timeout stopped later log events");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Broken watched inventory does not block profiles and is retried after repair", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var inventory = Path.Combine(directory, "inventory.json"); File.WriteAllText(inventory, "{");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            const string id = "0123456789abcdef01234567";
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture", Id = id }] });
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["profile_auto_refresh"] = true;
            settings["inventory_json_path"] = inventory; settings["memory_scan_enabled"] = false; settings["ocr_enabled"] = false;
            store.Write("settings", settings);
            var handler = new PendingProfileHandler(); var runtime = new CompanionRuntime(directory, false, false, handler);
            try
            {
                runtime.StartGameWatcher();
                Check(SpinWait.SpinUntil(() => handler.Called, TimeSpan.FromSeconds(8)), "Broken inventory blocked automatic profile refresh");
                File.WriteAllText(inventory, """{"MiscItems":[],"Suits":[],"Recipes":[],"XPInfo":[],"LastInventorySync":123}""");
                var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
                Check(SpinWait.SpinUntil(() => snapshots.Current(id) != null, TimeSpan.FromSeconds(8)), "Repaired inventory file was not retried");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Delayed account identity starts automatic profile refresh without waiting an interval", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["profile_auto_refresh"] = true;
            settings["memory_scan_enabled"] = false; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var handler = new PendingProfileHandler(); var runtime = new CompanionRuntime(directory, false, false, handler);
            try
            {
                runtime.StartGameWatcher();
                Check(!handler.Called, "Unlinked account requested a public profile");
                File.AppendAllText(path, "AccountId: 0123456789abcdef01234567\n");
                Check(SpinWait.SpinUntil(() => handler.Called, TimeSpan.FromSeconds(8)), "Late account identity consumed the refresh interval before any request");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Slow public profiles do not delay game log detection", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "fixture", Accounts = [new() { Key = "fixture", Name = "Fixture", Id = "0123456789abcdef01234567" }] });
            var settings = Settings.Defaults(); settings["ee_log_path"] = path; settings["profile_auto_refresh"] = true;
            settings["memory_scan_enabled"] = false; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var handler = new PendingProfileHandler(); var runtime = new CompanionRuntime(directory, false, false, handler);
            try
            {
                runtime.StartGameWatcher(); Check(handler.Called, "Profile request was not started");
                File.AppendAllText(path, "OnMasteryIconReady1(Loaded:/Rank19_icon)\n");
                Check(SpinWait.SpinUntil(() => store.Read<RegistryState>("registry")!.Accounts.Single().Badge == 19, TimeSpan.FromSeconds(8)), "Pending HTTP request blocked game log polling");
                Check(!handler.Completed, "Profile request completed before polling was exercised");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            Check(handler.Completed, "Shutdown did not cancel and finish the profile request");
        }));
        test("Log identity resolution rejects incidental IDs and resolves delayed known IDs", () =>
        {
            const string firstId = "0123456789abcdef01234567", secondId = "abcdef0123456789abcdef01";
            foreach (var scenario in new[] { "incidental", "delayed", "conflict", "ambiguous" }) InDirectory(directory =>
            {
                var logPath = Path.Combine(directory, "EE.log");
                var login = scenario is "incidental" or "delayed" ? "Renamed" : "Known";
                var suffix = scenario == "incidental" ? $"Renamed {secondId}\n" : scenario == "delayed" ? $"AccountId: {firstId}\n" : scenario == "conflict" ? $"AccountId: {secondId}\n" : "";
                File.WriteAllText(logPath, $"Sys [Info]: Logged in {login}\n" + suffix + "OnMasteryIconReady1(Loaded:/Rank17_icon)\n");
                var store = new StateStore(Path.Combine(directory, "state.sqlite"));
                store.Write("registry", new RegistryState { Active = "first", Accounts = [
                    new() { Key = "first", Id = firstId, Name = "Known", Manual = new() { Pinned = ["/Keep"] } },
                    new() { Key = "second", Id = secondId, Name = scenario == "ambiguous" ? "Known" : "Other" }
                ] });
                var settings = Settings.Defaults(); settings["ee_log_path"] = logPath; settings["ocr_enabled"] = false; store.Write("settings", settings);
                var runtime = new CompanionRuntime(directory, true);
                try
                {
                    runtime.Start();
                    Check(SpinWait.SpinUntil(() => store.Read<RegistryState>("registry")!.Accounts.Any(a => a.Badge == 17), TimeSpan.FromSeconds(8)), "Log identity processing did not finish");
                    var saved = store.Read<RegistryState>("registry")!;
                    var active = saved.Accounts.Single(a => a.Badge == 17);
                    if (scenario is "incidental" or "ambiguous") Check(active.Id == null, "Unproven identity was assigned in " + scenario);
                    else Check(active.Id == firstId, "Known identity was lost in " + scenario);
                    if (scenario == "delayed") Check(saved.Accounts.Count == 2 && active.Name == "Renamed", "Delayed identity left an empty duplicate or stale player name");
                    Check(saved.Accounts.Single(a => a.Key == "first").Manual.Pinned.Single() == "/Keep", "Identity resolution lost manual state");
                }
                finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            });
        });
        test("Log scale cache refreshes changed and removed settings", () => InDirectory(directory =>
        {
            var path = Path.Combine(directory, "EE.log"); var cfg = Path.Combine(directory, "EE.cfg");
            File.WriteAllText(path, "Sys [Info]: Logged in Fixture\n"); File.WriteAllText(cfg, "Flash.FlashDrawScale=0.9");
            var log = new GameLog(); log.Poll(path); Check(log.Scale == .9, "Initial scale missing");
            using (var held = new FileStream(cfg, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                log.Poll(path); // An unchanged file must not be reopened each poll.
            File.WriteAllText(cfg, "Flash.FlashDrawScale=1.25"); log.Poll(path); Check(log.Scale == 1.25, "Changed scale was cached forever");
            File.Delete(cfg); log.Poll(path); Check(log.Scale == null, "Removed configuration left a stale scale");
        }));
        test("Platform glyphs repair empty duplicate accounts without losing linked inventory", () => InDirectory(directory =>
        {
            const string id = "0123456789abcdef01234567";
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var original = new RegistryState { Active = "duplicate", Accounts = [
                new() { Key = "linked", Id = id, Name = "FixturePlayer\ue000" },
                new() { Key = "duplicate", Name = "FixturePlayer" },
                new() { Key = "other", Id = "abcdef0123456789abcdef01", Name = "Other" },
                new() { Key = "edited", Name = "FixturePlayer", Manual = new() { Pinned = ["/Keep"] } }
            ] };
            store.Write("registry", original);
            Check(StateStore.ParseProfile(JsonNode.Parse("""{"DisplayName":"FixturePlayer\uE000","XPInfo":[]}""")!).Name == "FixturePlayer", "Profile refresh reintroduced the platform glyph");
            var logPath = Path.Combine(directory, "EE.log");
            File.WriteAllText(logPath, "Sys [Info]: Logged in FixturePlayer\n");
            var settings = Settings.Defaults(); settings["ee_log_path"] = logPath; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            snapshots.Commit(InventoryParser.Parse(Encoding.UTF8.GetBytes("""{"MiscItems":[{"ItemType":"/Fixture","ItemCount":7}],"LastInventorySync":123}"""), id, true));
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                runtime.Start();
                var repaired = store.Read<RegistryState>("registry")!;
                Check(repaired.Active == "linked" && repaired.Accounts.Count == 3, "Empty duplicate did not reconnect to the linked profile");
                Check(repaired.Accounts.Single(a => a.Key == "linked").Name == "FixturePlayer", "Platform glyph remains");
                Check(repaired.Accounts.Single(a => a.Key == "edited").Manual.Pinned.Single() == "/Keep", "User edits were lost");
                Check(snapshots.Current(id)?.Counts.GetValueOrDefault("/Fixture") == 7, "Confirmed inventory changed");
                Check(store.Read<RegistryState>("registry-before-name-repair")?.Accounts.Count == 4, "Original registry was not preserved");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Historical login preserves selected account and inferred identity retains inventory", () => InDirectory(directory =>
        {
            var logPath = Path.Combine(directory, "EE.log");
            File.WriteAllText(logPath, "Sys [Info]: Logged in FixturePlayer\nVoidProjections: Sending reward info from 0123456789abcdef01234567 to host!\n");
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "view", Switched = J.Now, Accounts = [new() { Key = "view", Name = "Viewed" }, new() { Key = "game", Name = "FixturePlayer" }] });
            var settings = Settings.Defaults(); settings["ee_log_path"] = logPath; settings["ocr_enabled"] = false; store.Write("settings", settings);
            var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            snapshots.Commit(InventoryParser.Parse(Encoding.UTF8.GetBytes("""{"MiscItems":[{"ItemType":"/Fixture","ItemCount":7}],"LastInventorySync":123}"""), "game", true));
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                runtime.Start();
                Check(SpinWait.SpinUntil(() => store.Read<RegistryState>("registry")!.Accounts.Any(a => a.Key == "game" && a.Id != null), TimeSpan.FromSeconds(8)), "Log identity processing did not finish");
                var state = runtime.Get("state", new Dictionary<string, string>());
                Check(J.S(state["account"], "key") == "view", "Historical login overwrote the selected account");
                var game = J.A(state, "accounts").Single(a => J.S(a, "key") == "game");
                Check(J.S(game, "id") == "0123456789abcdef01234567", "Certain log identity was not linked");
                Check(snapshots.Current("0123456789abcdef01234567")?.Counts.GetValueOrDefault("/Fixture") == 7, "Linking hid the previous inventory");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Log tail preserves split UTF-8 and suppresses historical reward events", () =>
        {
            var directory = Path.Combine(Path.GetTempPath(), "wfc-log-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            try
            {
                var path = Path.Combine(directory, "EE.log");
                File.WriteAllText(path, "OpenVoidProjectionRewardScreen\n");
                var log = new GameLog(); var signals = new List<LogSignal>(); log.Signal += signals.Add;
                log.Poll(path);
                Check(signals.Count == 0, "Historical reward screen was replayed");
                var login = Encoding.UTF8.GetBytes("Sys [Info]: Logged in Renée\n");
                var split = Array.IndexOf(login, (byte)0xc3) + 1;
                using (var append = new FileStream(path, FileMode.Append)) append.Write(login.AsSpan(0, split));
                log.Poll(path);
                Check(signals.Count == 0, "Incomplete line emitted a login");
                using (var append = new FileStream(path, FileMode.Append)) append.Write(login.AsSpan(split));
                log.Poll(path);
                Check(signals.Single().Value == "Renée", "Split UTF-8 player name was corrupted");
                File.AppendAllText(path, "OpenVoidProjectionRewardScreen\n"); log.Poll(path);
                Check(signals.Last().Kind == "rewards", "New reward screen was suppressed");
                var count = signals.Count;
                File.AppendAllText(path, "ProjectionRewardChoice.lua: Got rewards\n"); log.Poll(path);
                Check(signals.Count == count + 1 && signals.Last().Value == "ready", "The opened screen lost its ready marker");
                File.Move(path, path + ".old");
                File.WriteAllText(path, "Sys [Info]: Logged in Replacement\nOpenVoidProjectionRewardScreen\n" + new string(' ', 400) + "\n");
                log.Poll(path);
                Check(signals.Count == count + 2 && signals.Last().Value == "Replacement", "Replacement file identity was missed or historical rewards replayed");
            }
            finally { Directory.Delete(directory, true); }
        });
        test("Automatic reward scan waits for cards and reserves the scanner once per screen", () => InDirectory(directory =>
        {
            var runtime = new CompanionRuntime(directory, offline: true);
            using var scanner = new SemaphoreSlim(1, 1);
            try
            {
                var path = Path.Combine(directory, "EE.log");
                var opened = 0;
                runtime.RewardScreenOpened += () => opened++;
                runtime.Log.Signal += runtime.LogSignal;
                void Append(string lines)
                {
                    File.AppendAllText(path, lines + "\n");
                    runtime.Log.Poll(path);
                }
                bool Scan(long now)
                {
                    if (!runtime.TryReserveRewardScan(now, scanner)) return false;
                    scanner.Release();
                    return true;
                }
                const string open = "OpenVoidProjectionRewardScreen";
                const string ready = "ProjectionRewardChoice.lua: Got rewards";
                const string closed = "Relic reward screen shut down";
                Append(open + "\n" + ready);
                Check(!Scan(long.MaxValue), "Historical reward markers scheduled a capture");
                Append(open);
                Append("ProjectionRewardChoice.lua: Pause countdown done\nVoidProjections: GetVoidProjectionRewards");
                scanner.Wait();
                Check(!Scan(Environment.TickCount64), "An overlapping scan acquired the busy scanner");
                Append(ready);
                scanner.Release();
                Check(Scan(Environment.TickCount64), "The ready screen was lost while the scanner was busy");
                Append(ready + "\n" + open);
                Check(!Scan(long.MaxValue) && opened == 1, "Repeated markers scheduled a second scan");
                Append(closed + "\n" + open);
                Check(Scan(Environment.TickCount64), "Visible cards on an open-only screen must be checked immediately");
                Append(ready);
                Check(!Scan(long.MaxValue), "A late ready marker duplicated the fallback");
                Append(closed + "\n" + open + "\n" + ready + "\n" + closed);
                Check(!Scan(long.MaxValue), "A closed screen scheduled a stale capture");
                Append(ready);
                Check(Scan(Environment.TickCount64) && opened == 4, "Ready-only screen was missed");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Compositor geometry preserves negative monitor origins and nested Sway windows", () =>
        {
            var hypr = JsonNode.Parse("""[{"class":"steam_app_230410","title":"Game","at":[-1920,80],"size":[1920,1080]}]""")!;
            Check(LinuxCompositor.Hyprland(hypr) == new GameRectangle(-1920, 80, 1920, 1080), "Hyprland geometry changed");
            var sway = JsonNode.Parse("""{"nodes":[{"floating_nodes":[{"name":"Warframe","rect":{"x":200,"y":30,"width":1280,"height":720}}]}]}""")!;
            Check(LinuxCompositor.Sway(sway) == new GameRectangle(200, 30, 1280, 720), "Sway geometry missing");
        });
        test("Non-OCR riven reader decodes integer rolls using current export definitions", () =>
        {
            const string type = "/Lotus/Upgrades/Mods/Randomized/Test"; var catalog = new Catalog(); catalog.Items["/Gun"] = new GameItem { Uid = "/Gun", Name = "Test Gun", Kind = "Rifle", Category = "Primary", Disposition = 1 };
            catalog.UpgradeExport = new JsonObject { [type] = JsonNode.Parse("""{"baseDrain":10,"fusionLimit":8,"upgradeEntries":[{"tag":"Damage","canBeBuff":true,"upgradeValues":[{"value":0.01,"locTag":"damage"}]},{"tag":"Crit","canBeBuff":true,"upgradeValues":[{"value":0.01,"locTag":"crit"}]},{"tag":"Zoom","canBeCurse":true,"upgradeValues":[{"value":0.01,"locTag":"zoom"}]}]}""") };
            catalog.Dictionary = JsonNode.Parse("""{"damage":"Damage","crit":"Critical Chance","zoom":"Zoom"}""");
            var payload = new JsonObject { ["ItemType"] = type, ["UpgradeFingerprint"] = JsonNode.Parse("""{"compat":"/Gun","lvl":8,"buffs":[{"Tag":"Damage","Value":1073741823},{"Tag":"Crit","Value":0}],"curses":[{"Tag":"Zoom","Value":0}],"Token":"must-not-escape"}""") };
            var result = FingerprintRivenReader.Read(catalog, payload); var rows = J.A(result, "stats").ToArray();
            Check(rows.Length == 3 && J.S(result, "source") == "game fingerprint", "Direct riven result missing");
            Check(J.D(rows[0]["value"]) == 122.5 && J.D(rows[2]["value"]) == -40.1, "Decoded stat values differ");
            Check(J.S(rows[0], "grade") == "A+" && J.S(rows[2], "grade") == "A+", "Roll polarity grading differs");
            Check(!result.ToJsonString().Contains("must-not-escape"), "Unrecognized fingerprint fields escaped");
            payload["UpgradeFingerprint"]!["buffs"]![0]!["Value"] = -1;
            try { FingerprintRivenReader.Read(catalog, payload); throw new Exception("Invalid roll accepted"); } catch (InventoryException) { }
        });
        test("Memory selection prefers the complete owned capture and joins adjacent regions", () =>
        {
            var snapshot = InventoryParser.Parse(Encoding.UTF8.GetBytes("{\"MiscItems\":[],\"LastInventorySync\":100}"), "fixture");
            var whole = new MemoryCapture(snapshot, ["MiscItems", "Suits"]); var fragment = new MemoryCapture(snapshot with { SourceTimestamp = 200 }, ["MiscItems"]);
            Check(ReferenceEquals(whole, MemoryProvider.Prefer(whole, fragment, c => c.Sections.Contains("Suits"))), "Newer fragment displaced complete capture");
            Check(MemoryProvider.JoinRegions([(100, 50), (150, 20), (200, 30)]).SequenceEqual([(100L, 70L), (200L, 30L)]), "Adjacent regions were not joined");
        });
        test("Update discovery excludes Rust assets, drafts and older builds", () =>
        {
            var release = JsonNode.Parse("""{"tag_name":"v0.10.0","html_url":"https://github.com/Lenalein2001/Warframe-App/releases/tag/v0.10.0","assets":[{"name":"WarframeCompanion-win-x64.zip"}]}""")!;
            Check(UpdateService.NewerRelease(release, "0.9.0", "win-x64") != null, "New C# release missing");
            Check(UpdateService.NewerRelease(release, "0.11.0", "win-x64") == null, "Older release offered");
            Check(UpdateService.NewerRelease(release, "0.9.0", "linux-x64") == null, "Windows package offered on Linux");
            var linux = release.DeepClone(); linux["assets"] = JsonNode.Parse("""[{"name":"WarframeCompanion-linux-x64.deb"}]""");
            Check(UpdateService.NewerRelease(linux, "0.9.0", "linux-x64") != null, "Linux installer missing");
            linux["draft"] = true;
            Check(UpdateService.NewerRelease(linux, "0.9.0", "linux-x64") == null, "Draft release offered");
            var newer = release.DeepClone(); newer["tag_name"] = "v0.12.0";
            Check(UpdateService.NewerRelease(newer, "0.9.0", "win-x64") == null, "Link to a different tag offered");
            newer["html_url"] = "https://github.com/Lenalein2001/Warframe-App/releases/tag/v0.12.0";
            Check(J.S(UpdateService.LatestRelease([release, newer], "0.9.0", "win-x64")!, "version") == "0.12.0", "Chronology displaced newest version");
            newer["html_url"] = "https://github.com.evil.invalid/Lenalein2001/Warframe-App/releases/tag/v0.12.0";
            Check(UpdateService.NewerRelease(newer, "0.9.0", "win-x64") == null, "Foreign host offered");
            release["assets"] = new JsonArray(new JsonObject { ["name"] = "Warframe Companion.exe" });
            Check(UpdateService.NewerRelease(release, "0.9.0", "win-x64") != null, "Single-file Windows release missing");
            Check(UpdateService.NewerRelease(release, "0.9.0", "linux-x64") == null, "Single-file Windows release offered on Linux");
            release["assets"] = new JsonArray(new JsonObject { ["name"] = "WarframeCompanion-win-x64.exe" });
            Check(UpdateService.NewerRelease(release, "0.9.0", "win-x64") != null, "Release asset filename missing");
            release["assets"] = new JsonArray(); Check(UpdateService.NewerRelease(release, "0.9.0", "win-x64") == null, "Rust release offered");
        });
        test("Appearance preferences preserve older settings and survive account changes and restarts", () => InDirectory(directory =>
        {
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var saved = new JsonObject { ["hotkey_rewards"] = "F12" };
            store.Write("settings", saved);
            store.Write("registry", new RegistryState { Active = "first", Accounts = [new() { Key = "first" }, new() { Key = "second" }] });
            var runtime = new CompanionRuntime(directory, offline: true);
            JsonNode Read(string route) => runtime.Get(route, new Dictionary<string, string>());
            void Send(string route, JsonNode body) => runtime.Post(route, body, CancellationToken.None).GetAwaiter().GetResult();
            try
            {
                var initial = Read("settings");
                Check(J.S(initial, "ui_theme") == "orbiter" && J.S(initial, "ui_layout") == "sidebar" && J.S(initial, "reward_overlay_style") == "detailed", "Legacy defaults missing");
                Check(JsonNode.DeepEquals(saved, store.Read<JsonObject>("settings")), "Opening a profile rewrote its preferences");
                Check(J.S(initial, "farming_overlay_display") == "primary" && J.S(initial, "farming_overlay_anchor") == "top-right", "Legacy HUD placement changed");
                Check(J.S(initial, "reward_highlight") == "price", "Legacy reward highlight changed.");
                Send("settings", J.Node(new { ui_theme = "lotus", ui_layout = "deck", reward_overlay_style = "compact", reward_highlight = "ducats", farming_overlay_anchor = "bottom-center", farming_overlay_display = "companion" }));
                Send("settings", J.Node(new { ui_theme = "abyssal", ui_layout = "compact" }));
                Check(J.S(Read("state")["appearance"], "theme") == "abyssal" && J.S(Read("settings"), "ui_layout") == "compact", "Compact appearance did not reach the shell");
                Check(J.S(Read("settings"), "reward_overlay_style") == "compact", "Compact preference lost");
                Send("settings", J.Node(new { ui_theme = "verdigris", ui_layout = "dock", reward_overlay_style = "collection" }));
                foreach (var key in new[] { "ui_theme", "ui_layout", "reward_overlay_style", "reward_highlight", "farming_overlay_anchor", "farming_overlay_display" })
                {
                    try { Send("settings", new JsonObject { ["hotkey_rewards"] = "F8", [key] = "unknown" }); throw new Exception("Invalid appearance accepted"); }
                    catch (InventoryException) { }
                }
                Send("account/switch", J.Node(new { key = "second" }));
                runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
                runtime = new CompanionRuntime(directory, offline: true);
                var state = Read("state"); var settings = Read("settings");
                Check(J.S(state["account"], "key") == "second" && J.S(state["appearance"], "theme") == "verdigris" && J.S(state["appearance"], "layout") == "dock", "Shell preferences did not survive an account switch and restart");
                Check(J.S(settings, "hotkey_rewards") == "F12" && J.S(settings, "reward_overlay_style") == "collection", "Refused or unrelated preferences were applied");
                Check(J.S(settings, "reward_highlight") == "ducats", "Reward highlight lost after restart.");
                Check(J.S(settings, "farming_overlay_anchor") == "bottom-center" && J.S(settings, "farming_overlay_display") == "companion", "Global placement failed to persist");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Farming overlay choices survive restart and reject foreign, stale, and invalid selections", () => InDirectory(directory =>
        {
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            var app = new CompanionRuntime(directory, offline: true);
            JsonNode Read() => app.Get("farming/hud", new Dictionary<string, string>());
            JsonNode Send(string route, object value) => app.Post(route, J.Node(value), CancellationToken.None).GetAwaiter().GetResult();
            JsonNode Choose(JsonNode reviewed, string mode, params string[] keys) => Send("farming/hud",
                new { accountKey = J.S(reviewed, "accountKey"), revision = J.S(reviewed, "revision"), mode, keys });
            void Refuses(Action write)
            {
                try { write(); throw new Exception("Unsafe overlay change accepted"); }
                catch (InventoryException) { }
            }
            try
            {
                Refuses(() => Choose(Read(), "selected"));
                Check(!J.A(Read(), "goals").Any() && store.Read<RegistryState>("registry") == null, "No-account request created data");
                app.DisposeAsync().AsTask().GetAwaiter().GetResult();
                store.Write("registry", new RegistryState { Active = "a", Accounts = [
                    new() { Key = "a", Manual = new() { Pinned = ["lookup:/A", "/B", "/C", "/D"], Tasks = [new("/A", 3, 5), new("/E", 2, 10)] } },
                    new() { Key = "b", Manual = new() { Pinned = ["/Other"] } }] });
                app = new CompanionRuntime(directory, offline: true);
                var initial = Read();
                Check(J.S(initial, "mode") == "all" && J.A(initial, "goals").Count() == 5, "Legacy automatic mode or alias deduplication failed");
                Refuses(() => Choose(initial, "selected", "/A", "/B", "/C", "/D", "/E"));
                Refuses(() => Choose(initial, "selected", "/A", "/A"));
                Refuses(() => Choose(initial, "selected", "/Other"));
                Refuses(() => Choose(initial, "invalid"));
                var originalOrder = Choose(initial, "selected", "/A", "/E");
                var chosen = Choose(originalOrder, "selected", "/E", "/A");
                Refuses(() => Choose(originalOrder, "selected", "/A", "/E"));
                Refuses(() => Choose(initial, "all"));
                var manual = store.Read<RegistryState>("registry")!.Accounts[0].Manual;
                Check(manual.Pinned.Count == 4 && manual.Tasks.Count == 2 && manual.Tasks[0].Target == 3, "Choosing goals changed the farming board");
                Send("account/switch", new { key = "b" });
                Refuses(() => Choose(chosen, "all"));
                var other = Read();
                Check(J.S(other, "mode") == "all" && J.A(other, "goals").Single()?["key"]?.ToString() == "/Other", "First account leaked into second");
                Choose(other, "selected");
                Send("account/switch", new { key = "a" });
                Refuses(() => Choose(chosen, "all"));
                Check(J.A(Read(), "keys").Select(x => x!.ToString()).SequenceEqual(["/E", "/A"]), "Returning to account lost the saved order");
                var preEdit = Read();
                Send("manual/pin", new { accountKey = "a", uid = "/C", pinned = false });
                Refuses(() => Choose(preEdit, "selected", "/A"));
                Send("manual/pin", new { accountKey = "a", uid = "lookup:/A", pinned = false });
                Check(J.A(Read(), "keys").Count() == 2, "Unpinning also removed an active board goal");
                var preRestart = Choose(Read(), "selected", "/E", "/B");
                app.DisposeAsync().AsTask().GetAwaiter().GetResult();
                app = new CompanionRuntime(directory, offline: true);
                Refuses(() => Choose(preRestart, "all"));
                Check(J.A(Read(), "keys").Select(x => x!.ToString()).SequenceEqual(["/E", "/B"]), "Restart lost the saved order");
                Send("manual/pin", new { accountKey = "a", uid = "/B", pinned = false });
                Send("manual/pin", new { accountKey = "a", uid = "/B", pinned = true });
                Check(J.S(Read(), "mode") == "selected" && J.A(Read(), "keys").Single()!.ToString() == "/E", "A removed goal silently rejoined the overlay");
                Choose(Read(), "all");
                Send("account/switch", new { key = "b" });
                Check(J.S(Read(), "mode") == "selected" && !J.A(Read(), "keys").Any(), "Other account lost its empty selection");
            }
            finally { app.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Settings reject fractional values and allow disabling hotkeys", () =>
        {
            var settings = Settings.Patch(Settings.Defaults(), JsonNode.Parse("{\"hotkey_rewards\":\"\",\"hotkey_riven\":\"\"}")!);
            Check(J.S(settings, "hotkey_rewards") == null, "Blank binding was not retained");
            foreach (var value in new[] { "0.1", "-1", "4294967296", "true", "null" })
            {
                try { Settings.Patch(settings, JsonNode.Parse("{\"overlay_seconds\":" + value + "}")!); throw new Exception("Invalid setting accepted"); }
                catch (InventoryException) { }
            }
        });
        test("Native fuzzy matching preserves directional ties, Unicode and autojunk", () =>
        {
            Check(NativeEngine.Similarity("tide", "diet") == .25, "Directional tie changed");
            Check(NativeEngine.Similarity("diet", "tide") == .5, "Reverse tie changed");
            Check(NativeEngine.Similarity("é猫x", "é猫y") == 2.0 / 3, "UTF8 was counted as bytes");
            Check(NativeEngine.Similarity("b" + new string('a', 250), "c" + new string('a', 250)) == 0, "Autjunk was lost");
        });
        test("Legacy migration preserves identifiers, manual state and reward history", () => InDirectory(directory =>
        {
            var source = Path.Combine(directory, "old"); var folder = Path.Combine(source, "accounts", "player_key"); Directory.CreateDirectory(folder);
            File.WriteAllText(Path.Combine(source, "accounts.json"), """{"active":"player_key","accounts":[{"key":"player_key","name":"Fixture","badge":[13,15]}]}""");
            var inventory = """{"counts":{"/Item_With_Underscores":7},"equipment":{},"xp":{"/Weapon_With_Underscores":900000},"progress":{"nodes":{},"intrinsics":{"LPS_PILOTING":5}},"imported":100,"synced_at":90,"mastery_rank":13}""";
            File.WriteAllText(Path.Combine(folder, "inventory.json"), inventory);
            File.WriteAllText(Path.Combine(folder, "memscan_sections.json"), """{"captures":10,"seen":{"MiscItems":10,"Suits":9,"Upgrades":8,"privateField":10}}""");
            File.WriteAllText(Path.Combine(folder, "manual.json"), """{"counts":{"/Item_With_Underscores":[8,110]},"mastered":{},"pinned":["/Item_With_Underscores"],"tasks":[],"goals":["/Goal"]}""");
            var snapshots = new SnapshotStore(Path.Combine(directory, "snapshot.sqlite")); var migrated = LegacyMigration.Load(source, source, snapshots)!.Value;
            Check(migrated.Registry.Accounts.Single().Manual.Counts["/Item_With_Underscores"].Count == 8, "Manual count lost");
            Check(migrated.Registry.Accounts.Single().Manual.Tasks.Single().Uid == "/Goal", "Legacy goal lost");
            Check(migrated.Registry.Accounts.Single().ExpectedMemorySections.SequenceEqual(new[] { "MiscItems", "Suits" }), "Learned inventory completeness was lost or unrecognized fields retained");
            var current = snapshots.Current("player_key")!; Check(current.Counts["/Item_With_Underscores"] == 7 && current.Progress!.Intrinsics["LPS_PILOTING"] == 5, "Identifiers changed");
            Check(File.ReadAllText(Path.Combine(folder, "inventory.json")) == inventory, "Migration changed source");
            var historyPath = Path.Combine(source, "rewards.jsonl"); File.WriteAllText(historyPath, "broken\n" + """{"t":100,"account":"player_key","drops":[{"name":"Part","uid":"/Part","price":12,"needed":true}],"private":"discard"}""" + "\n");
            var state = new StateStore(Path.Combine(directory, "state.sqlite")); var history = new RewardHistory(state); history.ImportLegacy(historyPath);
            Check(J.A(history.Read("player_key", 0), "entries").Count() == 1, "History migration failed");
            Check(!history.Entries.ToJsonString().Contains("discard"), "Unrecognized history field retained");
            Check(J.A(history.Read("another", 0), "entries").Count() == 0, "History leaked across accounts");
            history.ImportLegacy(historyPath); Check(history.Entries.Count == 1, "History imported twice");
            history.Record(J.Node(new { t = 101, items = new[] { new { uid = "/Unassigned", name = "Unassigned" } } }), null);
            Check(J.A(history.Read(null, 0), "entries").Count() == 1 && J.A(history.Read("another", 0), "entries").Count() == 0 &&
                J.N(history.Read("player_key", 0)["session"], "screens") == 1, "Unassigned rewards entered an account's history or session count");

        }));
        test("Loopback HTTP serves preserved UI and enforces validation and persistence", () => InDirectory(directory => HttpTest(directory).GetAwaiter().GetResult()));
    }
    private sealed class DropTableHandler : HttpMessageHandler
    {
        public bool InvalidPrimary, MirrorDown;
        public int MirrorCalls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var mirror = request.RequestUri!.Host == "raw.githubusercontent.com";
            if (mirror) MirrorCalls++;
            var json = mirror ? """{"transientRewards":["mirror"]}""" : InvalidPrimary ? """{"error":"unavailable"}""" : """{"transientRewards":["primary"]}""";
            return Task.FromResult(new HttpResponseMessage(mirror && MirrorDown ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.OK) { Content = new StringContent(json) });
        }
    }
    private sealed class ValidatorHandler : HttpMessageHandler
    {
        public bool Forwarded;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Forwarded = request.Headers.Contains("If-None-Match");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") });
        }
    }
    private sealed class StalledBodyHandler : HttpMessageHandler
    {
        public bool BodyStarted;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new StalledBodyStream(() => BodyStarted = true)) });
    }
    private sealed class StalledBodyStream(Action started) : MemoryStream
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        { started(); await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken); return 0; }
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    }
    private sealed class RefusedProfileHandler : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++; var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            response.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(DateTimeOffset.UtcNow.AddHours(1));
            return Task.FromResult(response);
        }
    }
    private sealed class CallbackStream(byte[] bytes, Action beforeRead) : MemoryStream(bytes)
    {
        private bool called;
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        { if (!called) { called = true; beforeRead(); } return base.ReadAsync(buffer, cancellationToken); }
    }
    private sealed class TimeoutProfileHandler : HttpMessageHandler
    {
        public bool Called { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        { Called = true; return Task.FromException<HttpResponseMessage>(new TaskCanceledException("Synthetic profile timeout")); }
    }
    private sealed class PendingProfileHandler : HttpMessageHandler
    {
        public bool Called { get; private set; }
        public bool Completed { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Called = true;
            try { await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken); return new(HttpStatusCode.OK); }
            finally { Completed = true; }
        }
    }
    public static void RegisterOcr(Action<string, Action> test)
    {
        test("Relic owner hints reject stacked picks and the local name in a teammate slot", () =>
        {
            using var frame = RewardCards(["First", "Second"], owners: ["Fixture", "River"]);
            var exe = ScreenCapture.Which("tesseract")!;
            string[]? Read(string alias) => RewardOcr.ReadOwners(frame.Bitmap, 2, 1, alias, exe, default).GetAwaiter().GetResult();
            var hints = Read("Fixture");
            Check(hints is ["You", "River"], "Missing opening names.");
            Check(Read("River") == null, "The local name was assigned to a teammate.");
            using var canvas = new SkiaSharp.SKCanvas(frame.Bitmap);
            using var paint = new SkiaSharp.SKPaint { Color = new SkiaSharp.SKColor(196, 169, 92) };
            canvas.DrawRect(960 + 159, 530, 17, 18, paint);
            Check(Read("Fixture") == null, "Stacked picks were labelled as owners.");
        });
        test("Gold owner text stays readable on a bright patterned background", () =>
        {
            // Simulate a missing Windows language pack independently of the host.
            var unavailable = new RewardOcr.WindowsReader((_, _) => null);
            var exe = ScreenCapture.Which("tesseract")!;
            string[]? Read(int cards, RewardOcr.WindowsReader? reader)
            {
                string[] players = cards == 2 ? ["Player-1", "River"] : ["Player-1", "Snow", "River"];
                string[] rewards = cards == 2 ? ["First", "Second"] : ["First", "Second", "Third"];
                using var frame = RewardCards(rewards, owners: players, splitBadge: true);
                // Only the last name has a patterned background. A supplementary
                // strip for this name must not count towards the preceding one.
                var offset = (cards - 2) * 121;
                for (var y = 499; y < 526; y++)
                    for (var x = 961; x < 1117; x++)
                        if (frame.Bitmap.GetPixel(x + offset, y) == SkiaSharp.SKColors.Black)
                        {
                            byte light = (x + y) % 17 < 8 ? (byte)150 : (byte)185;
                            frame.Bitmap.SetPixel(x + offset, y, new SkiaSharp.SKColor(light, light, light));
                        }
                return RewardOcr.ReadOwners(frame.Bitmap, cards, 1, "Player-1", exe, default,
                    reader: reader).GetAwaiter().GetResult();
            }
            Check(Read(2, null) is ["You", "River"], "The textured crop or hyphenated alias suppressed the opening names.");
            Check(Read(2, unavailable) is ["You", "River"], "A patterned name required Windows OCR.");
            Check(Read(3, unavailable) is ["You", "Snow", "River"], "A patterned name shifted to another relic.");
        });
        test("Solo rewards skip name recognition entirely", () =>
        {
            using var frame = RewardCards(["First"]);
            string? reason = null;
            var names = RewardOcr.ReadOwners(frame.Bitmap, 1, 1, "Fixture", "unused", default,
                unavailable: status => reason = status).GetAwaiter().GetResult();
            Check(names == null && reason == null, "A solo card started an owner read.");
        });
        test("Only teammate badges are needed but stacked picks anywhere veto the opening", () =>
        {
            var exe = ScreenCapture.Which("tesseract")!;
            using var frame = RewardCards(["First", "Second"], owners: ["Fixture", "River"]);
            string? reason = null;
            string[]? Read() => RewardOcr.ReadOwners(frame.Bitmap, 2, 1, "Fixture", exe, default,
                unavailable: status => reason = status).GetAwaiter().GetResult();
            using var canvas = new SkiaSharp.SKCanvas(frame.Bitmap);
            using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.Black };
            canvas.DrawRect(718, 498, 242, 28, paint);
            Check(Read() is ["You", "River"], "A missing local name or badge suppressed a teammate.");
            canvas.DrawRect(960 + 159, 503, 17, 18, paint);
            Check(Read() == null && reason == "badges", "Missing teammate badge was ignored.");
            paint.Color = SkiaSharp.SKColors.White;
            canvas.DrawRect(718 + 159, 530, 17, 18, paint);
            Check(Read() == null && reason == "stacked", "A stack under the local relic went unnoticed.");
        });
        test("A highlight on another pick cannot move the local relic or identify teammates", () =>
        {
            var exe = ScreenCapture.Which("tesseract")!;
            foreach (var slot in new[] { 0, 1, 2 })
            {
                string[] players = ["Fixture", "Snow", "Lake"];
                using var frame = RewardCards(["A", "B", "C"], owners: players, localSlot: slot, splitBadge: true);
                string? reason = null;
                string[]? Read() => RewardOcr.ReadOwners(frame.Bitmap, 3, 1, "Fixture", exe, default,
                    unavailable: status => reason = status).GetAwaiter().GetResult();
                Check(slot == 0 ? Read() is ["You", "Snow", "Lake"] : Read() == null && reason == "moved",
                    "A moved selection was mistaken for a relic source.");
                using var canvas = new SkiaSharp.SKCanvas(frame.Bitmap);
                using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
                canvas.DrawRect(597 + 242 * ((slot + 1) % 3) + 159, 503, 17, 18, paint);
                Check(Read() == null, "Accepted two highlighted picks.");
            }
        });
        test("Owner recognition never assigns the same OCR alias to lookalike players", () =>
        {
            var exe = ScreenCapture.Which("tesseract")!;
            string[]? Read(string second, string third, CancellationToken token = default)
            {
                using var frame = RewardCards(["First", "Second", "Third"], owners: ["Fixture", second, third]);
                return RewardOcr.ReadOwners(frame.Bitmap, 3, 1, "Fixture", exe, token).GetAwaiter().GetResult();
            }
            Check(Read("R1ver", "River") is null or ["You", "R1ver" or "", "River" or ""], "Lookalike names confused.");
            Check(Read("River", "R1ver") is null or ["You", "River" or "", "R1ver" or ""], "Swapped names confused.");
            Check(Read("River", "River") == null, "Duplicate opening picks accepted.");
            Check(Read("", "") == null, "Badges alone generated owner hints.");
            Check(Read("", "River") is ["You", "", "River"], "A blank middle name hid or shifted the last player.");
            Check(Read("River", "") is ["You", "River", ""], "A blank last name hid the middle player.");
            Check(Read("River", "Snow", new CancellationToken(true)) == null, "Cancelled read escaped.");
            using var missing = RewardCards(["First", "Second", "Third"], owners: ["", "River", "Snow"]);
            Check(RewardOcr.ReadOwners(missing.Bitmap, 3, 1, "Fixture", exe, default).GetAwaiter().GetResult() is ["You", "River", "Snow"],
                "A blank local alias hid both teammates.");
        });
        test("Small antialiased owners cannot use repeated distorted spelling as proof", () =>
        {
            using var frame = RewardCards(["A", "B", "C", "D"], width: 1280,
                owners: ["Pilot-20", "River", "Moon", "Fox-27"], splitBadge: true, antialias: true);
            var hints = RewardOcr.ReadOwners(frame.Bitmap, 4, 1280 / 1920d, "Pilot-20",
                ScreenCapture.Which("tesseract")!, default).GetAwaiter().GetResult();
            Check(hints is ["You", "River" or "", "Moon" or "", "Fox-27" or ""], "Wrong 720p name or slot.");
        });
        test("Relic owners stay aligned on split badges from 720p through 4K", () =>
        {
            var exe = ScreenCapture.Which("tesseract")!;
            foreach (var width in new[] { 1280, 1600, 1920, 2560, 3840 })
            {
                using var frame = RewardCards(["A", "B", "C", "D"], width: width,
                    owners: ["Fixture", "River", "Snow", "Lake"], splitBadge: true);
                var hints = RewardOcr.ReadOwners(frame.Bitmap, 4, width / 1920d, "Fixture", exe, default).GetAwaiter().GetResult();
                Check(hints is ["You", "River", "Snow", "Lake"], $"Missing or shifted owners at {width}px.");
            }
        });
        test("Owner badges tolerate a widened center split but reject disconnected marks", () =>
        {
            var exe = ScreenCapture.Which("tesseract")!;
            foreach (var gap in new[] { 4, 6 })
            {
                using var frame = RewardCards(["A", "B"], owners: ["Fixture", "River"], splitBadge: true, gap: gap);
                var hints = RewardOcr.ReadOwners(frame.Bitmap, 2, 1, "Fixture", exe, default).GetAwaiter().GetResult();
                Check(gap == 4 ? hints is ["You", "River"] : hints == null, $"Unexpected owners for {gap}px split.");
            }
        });
        test("Reward OCR skips uniform strips and retries only uncertain slots in screen order", () =>
        {
            const string left = "Braton Prime Barrel", right = "Bronco Prime Barrel";
            var matcher = new RewardMatcher([left, right]);
            var rects = Enumerable.Range(0, 4).Select(i => new SkiaSharp.SKRectI(476 + i * 242, 390, 718 + i * 242, 462)).ToArray();
            using var empty = RewardCards([null, null, null, null]);
            var blank = RewardOcr.ReadCards(empty.Bitmap, rects, matcher, "invalid-executable", CancellationToken.None).GetAwaiter().GetResult();
            Check(blank.Rows.Length == 4 && blank.Rows.All(row => row.Length == 0), "Uniform strips requested OCR");
            var text = new List<string>();
            var none = RewardOcr.ResolveCards(empty.Bitmap, rects, blank, matcher, "invalid-executable", text, CancellationToken.None)
                .GetAwaiter().GetResult();
            Check(none.All(m => m.Name == null) && text.Count == 0, "Blank slots triggered a retry");

            var exe = ScreenCapture.Which("tesseract") ?? throw new Exception("Tesseract is required for --ocr");
            using var frame = RewardCards([left, null, left, right]);
            string[][] rows = [[""], [], [left], [""]];
            var found = RewardOcr.ResolveCards(frame.Bitmap, rects, new("fixture", rows), matcher, exe, text, CancellationToken.None).GetAwaiter().GetResult();
            Check(found.Select(m => m.Name).SequenceEqual(new string?[] { left, null, left, right }) &&
                text.Count == 11, "Retry changed a confirmed slot, lost a duplicate or shifted a name into a gap");
        });
        test("Reward OCR keeps a pale selection between two gold labels in the original slot", () =>
        {
            const string first = "Braton Prime Barrel", selected = "Bronco Prime Barrel";
            var matcher = new RewardMatcher([first, selected]);
            using var frame = RewardCards([first, null, first]);
            using var white = RewardCards([null, selected, null], gold: false);
            var labels = Enumerable.Range(0, 3).Select(i => new SkiaSharp.SKRectI(597 + i * 242, 390, 839 + i * 242, 462)).ToArray();
            using (var canvas = new SkiaSharp.SKCanvas(frame.Bitmap))
            {
                canvas.ClipRect(labels[1]);
                canvas.DrawBitmap(white.Bitmap, 0, 0, new SkiaSharp.SKSamplingOptions());
            }
            var exe = ScreenCapture.Which("tesseract")!;
            var scan = RewardOcr.ReadCards(frame.Bitmap, labels, matcher, exe, default).GetAwaiter().GetResult();
            var found = RewardOcr.ResolveCards(frame.Bitmap, labels, scan, matcher, exe, [], default).GetAwaiter().GetResult();
            Check(found.Select(m => m.Name).SequenceEqual([first, selected, first]), "Pale reward missing or shifted.");
        });
        test("A batched retry stays in its own card and does not launch a second reader", () =>
        {
            const string first = "Braton Prime Barrel", second = "Bronco Prime Barrel";
            const string main = "Mesa Prime Blueprint";
            var matcher = new RewardMatcher([first, second, main, "Mesa Prime Chassis Blueprint"]);
            using var frame = RewardCards([first, second, first]);
            var labels = Enumerable.Range(0, 3).Select(i => new SkiaSharp.SKRectI(597 + i * 242, 390, 839 + i * 242, 462)).ToArray();
            string?[] Resolve(RewardOcr.CardScan scan) => RewardOcr.ResolveCards(frame.Bitmap, labels, scan, matcher,
                "invalid-executable", [], default).GetAwaiter().GetResult().Select(m => m.Name).ToArray();
            RewardOcr.CardScan Gap(params string[] reads) => new("fixture", [[first], reads, [first]], 1);
            Check(Gap("", "").HasBlank, "Empty retry prevented a reveal rescan.");
            var filled = Gap("", second);
            Check(!filled.HasBlank, "An already recovered label triggered a reveal rescan.");
            Check(Resolve(filled) is [first, second, first], "The retry shifted a duplicate neighbor.");
            Check(Resolve(Gap(first, second)) is [first, null, first], "Conflicting retry picked a reward.");
            Check(Resolve(Gap(first, "", second, second)) is [first, null, first], "First pair suppressed a conflicting retry.");
            Check(Resolve(Gap(second, "", first, first)) is [first, null, first], "Reversed contrast order changed the result.");
            Check(Resolve(Gap(main, "", "Prime Chassis", "")) is [first, null, first], "Lost component became a main blueprint.");
            Check(Resolve(Gap("Prime Chassis", "", main, "")) is [first, null, first], "A late main blueprint suppressed a component.");
        });
        test("Disabling automatic OCR cancels a held capture and drops queued reward retries", () => InDirectory(directory =>
        {
            var runtime = new CompanionRuntime(directory, offline: true);
            using var scanner = new SemaphoreSlim(1);
            using var stop = new CancellationTokenSource();
            var capturing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var requests = 0;
            runtime.OverlayRequested += _ => requests++;
            runtime.CaptureRewardFrame = async (_, token) =>
            {
                capturing.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
                throw new Exception("Expected capture cancellation.");
            };
            runtime.LogSignal(new("rewards", "open"));
            var scan = runtime.ScanRewards(true, stop.Token);
            try
            {
                capturing.Task.WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
                runtime.Post("settings", J.Node(new { ocr_enabled = false }), default).GetAwaiter().GetResult();
                runtime.Post("settings", J.Node(new { ocr_enabled = true }), default).GetAwaiter().GetResult();
                runtime.LogSignal(new("rewards", "ready"));
                Check(SpinWait.SpinUntil(() => scan.IsCompletedSuccessfully, 1000), "Disabling OCR left the capture running.");
                Check(!runtime.TryReserveRewardScan(long.MaxValue, scanner) && requests == 0 &&
                    runtime.History.Entries.Count == 0, "A disabled read was revived on the same reward screen.");
                runtime.LogSignal(new("rewards-closed"));
                runtime.LogSignal(new("rewards", "open"));
                Check(runtime.TryReserveRewardScan(long.MaxValue, scanner), "A new screen was blocked after re-enabling OCR.");
            }
            finally
            {
                stop.Cancel();
                try { scan.GetAwaiter().GetResult(); } catch (OperationCanceledException) { }
                runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
            }
        }));
        test("Reward frame ownership follows the player across logins with zero spare blueprints", () => InDirectory(directory =>
        {
            const string first = "1234567890abcdef12345678", second = "abcdef1234567890abcdef12";
            const string suit = "/Lotus/Powersuits/Cowgirl/MesaPrime";
            const string blueprint = "/Lotus/Types/Recipes/WarframeRecipes/MesaPrimeBlueprint";
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("registry", new RegistryState { Active = "two", Accounts = [
                new() { Key = "one", Id = first, Name = "First" }, new() { Key = "two", Id = second, Name = "Second" }
            ] });
            var snapshots = new SnapshotStore(Path.Combine(directory, "companion.sqlite"));
            foreach (var id in new[] { first, second })
            {
                var data = new { AccountId = id, LastInventorySync = 100, MiscItems = Array.Empty<object>(),
                    Suits = new[] { new { ItemType = id == first ? suit : "/Mesa" } } };
                snapshots.Commit(InventoryParser.Parse(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(data), id, true));
            }
            var runtime = new CompanionRuntime(directory, offline: true);
            try
            {
                const string label = "Mesa Prime Blueprint";
                var relic = new GameRelic("Lith T1");
                relic.Rewards[blueprint] = new(blueprint, label, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                runtime.Catalog.Items[suit] = new() { Uid = suit, Name = "Mesa Prime", Category = "Warframes", Kind = "Warframe", IsPrime = true };
                runtime.Catalog.Items[suit].Components.Add(new(blueprint, 1, "part", label));
                runtime.Catalog.Parts[blueprint] = new(blueprint, label, null, null) { Items = { suit } };
                runtime.CaptureRewardFrame = (_, _) => Task.FromResult(RewardCards([label]));
                var shown = new List<OverlayRequest>();
                runtime.OverlayRequested += shown.Add;
                foreach (var id in new[] { first, second, first })
                {
                    runtime.LogSignal(new("login", id == first ? "First" : "Second", id, Historical: true));
                    if (shown.Count > 0) Check(!runtime.IsScanOverlayCurrent("rewards", shown[^1].Result), "Old overlay survived login.");
                    runtime.ScanRewards(false, default).GetAwaiter().GetResult();
                    var item = J.A(shown[^1].Result, "items").Single();
                    Check(J.N(item, "perSet") == 1, "A login change hid the blueprint recipe.");
                    Check(J.N(item, "have", -1) == 0 && J.B(item["frameOwned"]) == (id == first),
                        "Frame ownership followed spare blueprints or the selected profile.");
                }
                Check(shown.Count == 3, "Missing or duplicate reward overlay.");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Manual reward regions require clear text and never write unconfirmed results to history", () => InDirectory(directory =>
        {
            const string name = "Braton Prime Barrel";
            var runtime = new CompanionRuntime(directory, offline: true);
            try
            {
                var relic = new GameRelic("Lith T1");
                relic.Rewards["/Barrel"] = new("/Barrel", name, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                runtime.CaptureRewardFrame = (_, _) =>
                {
                    var frame = RewardCards([null], showCards: false);
                    using var canvas = new SkiaSharp.SKCanvas(frame.Bitmap);
                    using var stream = typeof(IntegrationTests).Assembly.GetManifestResourceStream("OcrTestFont.ttf")!;
                    using var typeface = SkiaSharp.SKTypeface.FromStream(stream);
                    using var font = new SkiaSharp.SKFont(typeface, 26);
                    using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
                    canvas.DrawText(name, 620, 442, SkiaSharp.SKTextAlign.Left, font, paint);
                    canvas.DrawText("Braton Pri", 1040, 442, SkiaSharp.SKTextAlign.Left, font, paint);
                    return Task.FromResult(frame);
                };
                int requests = 0;
                runtime.OverlayRequested += _ => requests++;
                var result = runtime.ScanRewards(false, CancellationToken.None).GetAwaiter().GetResult();
                var item = J.A(result, "items").Single();
                Check(J.S(item, "name") == name && item["slot"] == null && result["cards"] == null &&
                    J.S(result, "error") != null && requests == 0 && runtime.History.Entries.Count == 0,
                    "Unconfirmed text was treated as a confirmed reward");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Slow notifications and quotes do not block the next reward overlay", () => InDirectory(directory =>
        {
            const string name = "Braton Prime Barrel";
            const string marketItemsUrl = "https://api.warframe.market/v2/items";
            var marketDirectory = Path.Combine(directory, "cache", "market-pc");
            var marketItemsKey = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(marketItemsUrl)));
            CachedJson.AtomicWrite(Path.Combine(marketDirectory, marketItemsKey + ".json"),
                """{"data":[{"slug":"braton_prime_barrel","gameRef":"/Barrel","ducats":15}]}"""u8.ToArray());
            CachedJson.AtomicWrite(Path.Combine(marketDirectory, "prices.json"), System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new Dictionary<string, MarketPrice>
            {
                ["braton_prime_barrel"] = new(12, 12, null, J.Now - 3600)
            }, J.Options));
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            settings["notify"] = true;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            var handler = new RewardQuoteHandler();
            var runtime = new CompanionRuntime(directory, false, false, null, handler) { FindGameProcess = () => 123 };
            using var finishNotification = new ManualResetEventSlim();
            var firstShown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
            var secondShown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
            var notifying = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var repriced = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
            int notifications = 0, updates = 0;
            try
            {
                runtime.Market.Load().GetAwaiter().GetResult();
                var relic = new GameRelic("Lith T1");
                relic.Rewards["/Barrel"] = new("/Barrel", name, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                runtime.CaptureRewardFrame = (_, _) => Task.FromResult(RewardFrame(name));
                runtime.OverlayRequested += request =>
                {
                    if (!firstShown.TrySetResult(request)) secondShown.TrySetResult(request);
                };
                runtime.NotificationRequested += (_, _) =>
                {
                    if (Interlocked.Increment(ref notifications) != 1) return;
                    notifying.TrySetResult();
                    finishNotification.Wait(TimeSpan.FromSeconds(15));
                };
                runtime.OverlayUpdated += (_, result) => { Interlocked.Increment(ref updates); repriced.TrySetResult(result); };
                runtime.StartGameWatcher();
                const string ready = "ProjectionRewardChoice.lua: Got rewards\n";
                File.AppendAllText(log, ready);
                notifying.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
                Check(firstShown.Task.IsCompletedSuccessfully, "The notification delayed the first overlay");
                handler.Requested.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                File.AppendAllText(log, "Relic reward screen shut down\n" + ready);
                var second = secondShown.Task.WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
                Check(J.N(J.A(second.Result, "items").Single(), "price") == 12 && updates == 0, "A waiting quote prevented immediate use of a saved price");
                handler.Finish.TrySetResult();
                var updated = repriced.Task.WaitAsync(TimeSpan.FromSeconds(4)).GetAwaiter().GetResult();
                Check(J.S(updated, "screenId") == J.S(second.Result, "screenId") &&
                    J.N(J.A(updated, "items").Single(), "price") == 25, "The new quote did not reach the current overlay");
                finishNotification.Set();
            }
            finally
            {
                finishNotification.Set();
                handler.Finish.TrySetResult();
                runtime.DisposeAsync().AsTask().GetAwaiter().GetResult();
            }
            Check(updates == 1 && notifications == 2 && runtime.History.Entries.Select(row => J.N(J.A(row, "drops").Single(), "price")).SequenceEqual(new long[] { 12, 25 }),
                "A slow lookup rewrote an older screen or recorded a duplicate");
        }));
        test("Reward overlay follows a held-open log without file notifications or extra idle polls", () => InDirectory(directory =>
        {
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            settings["memory_scan_enabled"] = false;
            settings["ocr_enabled"] = true;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            const string label = "Braton Prime Barrel";
            int polls = 0, frames = 0, requests = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                FindGameProcess = () => { Interlocked.Increment(ref polls); return 123; },
                FileNotificationsEnabled = false,
                GamePollInterval = TimeSpan.FromSeconds(30),
                CaptureRewardFrame = (_, _) =>
                {
                    Interlocked.Increment(ref frames);
                    return Task.FromResult(RewardFrame(label));
                }
            };
            try
            {
                var relic = new GameRelic("Lith T1");
                relic.Rewards["/A"] = new("/A", label, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                var opened = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var shown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
                var closed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                runtime.RewardScreenOpened += () => opened.TrySetResult();
                runtime.RewardScreenClosed += () => closed.TrySetResult();
                runtime.OverlayRequested += request => { Interlocked.Increment(ref requests); shown.TrySetResult(request); };
                runtime.StartGameWatcher();
                using var writer = new FileStream(log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                Thread.Sleep(320);
                Check(Volatile.Read(ref polls) == 1, "Idle probes repeated the process lookup");
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                writer.Write("ProjectionRewardChoice.lua: Got rewards\n"u8);
                writer.Flush();
                opened.Task.WaitAsync(TimeSpan.FromSeconds(1)).GetAwaiter().GetResult();
                var detected = elapsed.ElapsedMilliseconds;
                var overlay = shown.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                Console.WriteLine($"Held-open log detected after {detected} ms, overlay requested after {elapsed.ElapsedMilliseconds} ms");
                writer.Write("ProjectionRewardChoice.lua: Got rewards\nRelic reward screen shut down\n"u8);
                writer.Flush();
                closed.Task.WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
                Check(frames == 1 && requests == 1 && runtime.History.Entries.Count == 1 &&
                    J.S(J.A(overlay.Result, "items").Single(), "name") == label &&
                    !runtime.IsScanOverlayCurrent("rewards", overlay.Result), "Duplicate or stale reward screen");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        foreach (var ready in new[] { "later", "absent", "early" })
        test($"An early reward frame with missing labels retries once (ready signal: {ready})", () => InDirectory(directory =>
        {
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            var runtime = new CompanionRuntime(directory, offline: true) { FindGameProcess = () => 123 };
            const string name = "Braton Prime Barrel";
            var relic = new GameRelic("Lith T1");
            relic.Rewards["/Barrel"] = new("/Barrel", name, null, null);
            runtime.Catalog.Relics.Add(relic.Name, relic);
            int frames = 0, requests = 0;
            try
            {
                runtime.CaptureRewardFrame = (_, _) =>
                {
                    var number = Interlocked.Increment(ref frames);
                    if (number == 2 && ready == "later") File.AppendAllText(log, "ProjectionRewardChoice.lua: Got rewards\n");
                    return Task.FromResult(RewardFrame(number >= 3 ? name : null, number >= 2));
                };
                var shown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
                runtime.OverlayRequested += request => { Interlocked.Increment(ref requests); shown.TrySetResult(request); };
                runtime.StartGameWatcher();
                File.AppendAllText(log, "OpenVoidProjectionRewardScreen\n" + (ready == "early" ? "ProjectionRewardChoice.lua: Got rewards\n" : ""));
                var overlay = shown.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                Check(frames == 3 && requests == 1 && J.S(J.A(overlay.Result, "items").Single(), "name") == name &&
                    runtime.History.Entries.Count == 1, "Early animation produced a missed or duplicate reward");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        foreach (var scenario in new[] { "solo gold", "two cards", "covered game", "1440p", "4K", "late label", "unreadable slot without ready event", "white text", "late ready event", "name crops", "owner hints", "partial owners" })
        test($"Reward cards preserve their slots and one history entry: {scenario}", () => InDirectory(directory =>
        {
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            settings["reward_owner_hints"] = scenario is "owner hints" or "partial owners" or "solo gold";
            settings["reward_highlight"] = "goals";
            var store = new StateStore(Path.Combine(directory, "state.sqlite"));
            store.Write("settings", settings);
            store.Write("registry", new RegistryState { Active = "one", Accounts = [
                new() { Key = "one", Name = "Fixture", Manual = new() { Pinned = ["/A"] } }
            ] });
            const string first = "Braton Prime Barrel", last = "Bronco Prime Barrel";
            var frames = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                FindGameProcess = () => 123,
                CaptureRewardFrame = (_, _) =>
                {
                    var number = Interlocked.Increment(ref frames);
                    if (scenario == "solo gold") return Task.FromResult(RewardCards([first]));
                    if (scenario is "owner hints" or "name crops") return Task.FromResult(RewardCards([first, last, first], owners: ["Fixture", "River", "Snow"]) with { ForegroundGame = true, UnobstructedGame = true });
                    if (scenario == "partial owners")
                    {
                        // The middle reward arrives after the opening picks.
                        // Players have since swapped, so only frame 1 is safe.
                        var frame = RewardCards([first, number > 2 ? last : "", first],
                            owners: number == 1 ? ["Fixture", "River", "Snow"] : ["Fixture", "Snow", "River"]);
                        return Task.FromResult(frame with { ForegroundGame = true });
                    }
                    if (scenario == "two cards") return Task.FromResult(RewardCards([first, last]));
                    if (scenario == "covered game") return Task.FromResult(RewardCards([first, last]) with { ForegroundGame = true });
                    if (scenario == "1440p") return Task.FromResult(RewardCards([first, last, first], width: 2560));
                    if (scenario == "4K") return Task.FromResult(RewardCards([first, last, first, last], width: 3840));
                    var middle = scenario switch
                    {
                        "white text" => last,
                        "late label" when number > 1 => last,
                        "late ready event" when number > 2 => last,
                        _ => null
                    };
                    return Task.FromResult(RewardCards([first, middle, first], gold: scenario != "white text"));
                }
            };
            try
            {
                var relic = new GameRelic("Lith T1");
                relic.Rewards["/A"] = new("/A", first, null, null);
                relic.Rewards["/B"] = new("/B", last, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                var shown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
                var updated = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
                int requests = 0, hidden = 0;
                runtime.OverlayRequested += request => { Interlocked.Increment(ref requests); shown.TrySetResult(request); };
                var completedOwners = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
                runtime.OverlayUpdated += (_, result) =>
                {
                    updated.TrySetResult(result);
                    if (scenario == "partial owners" && !J.B(result["checkingOwners"]) && J.A(result, "items").Count() == 3)
                        completedOwners.TrySetResult(result);
                };
                runtime.OverlayHidden += () => Interlocked.Increment(ref hidden);
                runtime.StartGameWatcher();
                if (scenario is "two cards" or "covered game" or "owner hints" or "name crops" or "partial owners") runtime.LogSignal(new("login", "Fixture", "1234567890abcdef12345678", Historical: true));
                var route = scenario is "name crops" or "covered game" ? "rewards/name-samples" : "rewards/samples";
                JsonNode SampleStatus() => runtime.Get(route, new Dictionary<string, string>());
                if (OperatingSystem.IsWindows() && scenario is ("two cards" or "covered game" or "owner hints" or "name crops"))
                {
                    runtime.Desktop = true;
                    Check(!J.B(SampleStatus()["enabled"]), "Sampling was on by default.");
                    JsonNode Toggle(string key, object enabled) => runtime.Post(route,
                        J.Node(new { accountKey = key, enabled }), default).GetAwaiter().GetResult();
                    foreach (var invalid in new (string key, object enabled)[] { ("other", true), ("one", "true") })
                    {
                        try { Toggle(invalid.key, invalid.enabled); throw new Exception("Invalid sample request succeeded."); }
                        catch (InventoryException) { }
                    }
                    Check(J.B(Toggle("one", true)["enabled"]) && !J.B(Toggle("one", false)["enabled"]) &&
                        J.B(Toggle("one", true)["enabled"]), "Couldn't start or stop sampling.");
                }
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                var partial = scenario is "unreadable slot without ready event" or "late ready event" or "partial owners";
                File.AppendAllText(log, partial ? "OpenVoidProjectionRewardScreen\n" : "ProjectionRewardChoice.lua: Got rewards\n");
                var overlay = shown.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                var items = J.A(overlay.Result, "items").ToArray();
                Check(J.S(overlay.Result, "highlight") == "goals", "Highlight did not reach the overlay.");
                Console.WriteLine($"Overlay requested after {elapsed.ElapsedMilliseconds} ms, {frames} captures, {items.Length} labels");
                string[] expected = scenario switch
                {
                    "solo gold" => [first],
                    "two cards" or "covered game" => [first, last],
                    "4K" => [first, last, first, last],
                    _ when partial => [first, first],
                    _ => [first, last, first]
                };
                var slots = partial ? [0L, 2L] : Enumerable.Range(0, expected.Length).Select(i => (long)i);
                Check(frames == (partial || scenario == "late label" ? 2 : 1) && runtime.History.Entries.Count == 1 &&
                    items.Select(i => J.S(i, "name")).SequenceEqual(expected) &&
                    items.Select(i => J.N(i, "slot", -1)).SequenceEqual(slots), "A reward was skipped, shifted, or recorded twice");
                Check(items.All(i => J.B(i["goal"]) == (scenario is "two cards" or "covered game" or "owner hints" or "name crops" or "partial owners" && J.S(i, "uid") == "/A")
                    && i["needed"] == null && i["have"] == null), "Reward goals or quantities leaked from an unconfirmed profile");
                if (OperatingSystem.IsWindows() && scenario == "name crops")
                {
                    Check(SpinWait.SpinUntil(() => J.N(SampleStatus(), "count") >= 2, 3000), "No automatic name crops.");
                    var strips = runtime.Get("rewards/samples", new Dictionary<string, string>());
                    Check(J.B(strips["busy"]) && !J.B(strips["enabled"]), "Other sampling mode active.");
                    try
                    {
                        runtime.Post("rewards/samples", J.Node(new { accountKey = "one", enabled = true }), default).GetAwaiter().GetResult();
                        throw new Exception("Diagnostic collection started with name crops.");
                    }
                    catch (InventoryException) { }
                    runtime.LogSignal(new("login", "Second", "abcdef1234567890abcdef12"));
                    Check(!J.B(SampleStatus()["enabled"]), "Name crops crossed accounts.");
                }
                if (scenario == "solo gold")
                    Check(J.B(overlay.Result["ownerSpace"]) && !J.B(overlay.Result["checkingOwners"]) &&
                        overlay.Result["ownerStatus"] == null, "A solo reward waited for a name or a login.");
                if (scenario == "owner hints")
                {
                    Check(overlay.Result["ownerHints"] == null && J.B(overlay.Result["ownerSpace"]) &&
                        J.B(overlay.Result["checkingOwners"]), "Names delayed the reward overlay.");
                    var annotated = updated.Task.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                    var hints = J.A(annotated, "ownerHints").Select(J.S).ToArray();
                    Check(hints is ["You", "River", "Snow"] && !J.B(annotated["checkingOwners"]) &&
                        frames == 1 && requests == 1, "Names shifted or required another capture.");
                    Check(runtime.Get("rewards", new Dictionary<string, string>())["ownerHints"] == null &&
                        runtime.History.Entries.Single()!["ownerHints"] == null, "Squad name escaped the overlay.");
                    if (OperatingSystem.IsWindows())
                    {
                        Check(SpinWait.SpinUntil(() => J.N(SampleStatus(), "count") == 1, 3000), "No automatic sample.");
                        using var replay = ScreenCapture.ReadSaved(Directory.GetFiles(Path.Combine(directory, "ocr-samples"), "*.png").Single());
                        Check(!replay.ForegroundGame && NativeEngine.Layout(replay.Bitmap, 1)?.Cards == 3, "Sample is not replayable.");
                    }
                    Check(runtime.IsScanOverlayCurrent("rewards", annotated), "Active owner hints were rejected.");
                    var invalidations = 0;
                    runtime.ScanContextChanged += () => invalidations++;
                    runtime.Post("settings", J.Node(new { reward_owner_hints = false }), default).GetAwaiter().GetResult();
                    Check(invalidations > 0 && !runtime.IsScanOverlayCurrent("rewards", annotated), "Names survived opt-out.");
                    runtime.Post("settings", J.Node(new { reward_owner_hints = true }), default).GetAwaiter().GetResult();
                    Check(!runtime.IsScanOverlayCurrent("rewards", annotated), "Re-enabling hints revived an old squad name.");
                    runtime.LogSignal(new("login", "Second", "abcdef1234567890abcdef12"));
                    Check(!runtime.IsScanOverlayCurrent("rewards", annotated), "Names survived a login.");
                    if (OperatingSystem.IsWindows()) Check(!J.B(SampleStatus()["enabled"]), "Sampling crossed accounts.");
                }
                else if (scenario == "partial owners")
                {
                    Check(J.B(overlay.Result["checkingOwners"]) && overlay.Result["ownerHints"] == null, "A gap delayed the first overlay.");
                    var annotated = updated.Task.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                    Check(J.A(annotated, "ownerHints").Select(h => h.GetValue<string>()).ToArray() is ["You", "", "Snow"] && frames == 2,
                        "Partial rewards lost their opening slots or exposed a hidden name.");
                    runtime.LogSignal(new("rewards", "ready"));
                    var completed = completedOwners.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                    Check(J.A(completed, "ownerHints").Select(J.S).ToArray() is ["You", "River", "Snow"] &&
                        frames == 3 && requests == 1, "Late reward labels lost the original opening owners.");
                    Check(runtime.History.Entries.Single()!["ownerHints"] == null &&
                        runtime.Get("rewards", new Dictionary<string, string>())["ownerHints"] == null,
                        "Partial owner hints escaped the overlay.");
                }
                else if (scenario == "late ready event")
                {
                    var hidesBefore = Volatile.Read(ref hidden);
                    File.AppendAllText(log, "ProjectionRewardChoice.lua: Got rewards\nProjectionRewardChoice.lua: Got rewards\n");
                    var result = updated.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                    Check(frames == 3 && requests == 1 && hidden == hidesBefore &&
                        J.D(result["t"]) == J.D(overlay.Result["t"]) && J.S(result, "screenId") == J.S(overlay.Result, "screenId") &&
                        J.A(result, "items").Select(i => J.S(i, "name")).SequenceEqual([first, last, first]) &&
                        J.A(runtime.History.Entries.Single(), "drops").Count() == 3,
                        "A late ready event lost the middle reward, duplicated history or reopened the overlay");
                }
                else if (partial)
                {
                    runtime.LogSignal(new("login", "Other fixture", "1234567890abcdef12345678", Historical: true));
                    using var scanner = new SemaphoreSlim(1);
                    Check(!runtime.IsScanOverlayCurrent("rewards", overlay.Result) && !runtime.TryReserveRewardScan(long.MaxValue, scanner) &&
                        !updated.Task.IsCompleted, "A pending completion crossed an account switch");
                }
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            if (scenario == "covered game") Check(RewardSampleStore.Count(directory, namesOnly: true) == 0, "Saved an obscured name crop.");
            if (scenario != "owner hints") Check(RewardSampleStore.Count(directory) == 0, "Saved a non-game or unrequested sample.");
        }));
        foreach (var reveal in new[] { "delayed cards", "late capture", "duplicate ready", "ready on first frame",
            "label retry", "blank reveal", "blank then late picks", "late swapped picks", "missing ready", "background", "disabled during retry" })
        test($"Opening owner window ignores stale picks: {reveal}", () => InDirectory(directory =>
        {
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            settings["reward_owner_hints"] = true;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            var runtime = new CompanionRuntime(directory, offline: true) { FindGameProcess = () => 123 };
            const string label = "Braton Prime Barrel";
            var relic = new GameRelic("Lith T1");
            relic.Rewards["/A"] = new("/A", label, null, null);
            runtime.Catalog.Relics.Add(relic.Name, relic);
            var frames = 0;
            var shown = new TaskCompletionSource<OverlayRequest>(TaskCreationOptions.RunContinuationsAsynchronously);
            var names = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
            try
            {
                runtime.CaptureRewardFrame = (_, _) =>
                {
                    frames++;
                    if (frames == 1 && reveal is "ready on first frame" or "background") runtime.LogSignal(new("rewards", "ready"));
                    var blank = reveal is "blank reveal" or "blank then late picks";
                    var retry = blank || reveal is "label retry" or "late swapped picks" or "disabled during retry";
                    if (frames == 1 && (retry || reveal is "delayed cards" or "duplicate ready" or "missing ready"))
                    {
                        if (reveal == "duplicate ready") runtime.LogSignal(new("rewards", "ready", Time: J.Now - 3));
                        if (reveal != "missing ready") runtime.LogSignal(new("rewards", "ready"));
                        return Task.FromResult(RewardFrame(null, false) with { ForegroundGame = true });
                    }
                    var first = frames == 2 && retry;
                    if (first && blank) return Task.FromResult(RewardCards([null, null]) with { ForegroundGame = true });
                    if (frames == 3 && reveal == "blank then late picks") Thread.Sleep(650);
                    if (frames == 3 && reveal == "disabled during retry")
                    {
                        runtime.Post("settings", J.Node(new { reward_owner_hints = false }), default).GetAwaiter().GetResult();
                        runtime.Post("settings", J.Node(new { reward_owner_hints = true }), default).GetAwaiter().GetResult();
                    }
                    var frame = RewardCards([label, first ? "" : label], owners: retry && !first && !blank ? ["Fixture", "Snow"] : ["Fixture", "River"]);
                    if (first && reveal == "late swapped picks")
                    {
                        using var canvas = new SkiaSharp.SKCanvas(frame.Bitmap);
                        using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
                        canvas.DrawRect(960 + 159, 530, 17, 18, paint);
                    }
                    return Task.FromResult(frame with { ForegroundGame = reveal != "background" });
                };
                runtime.OverlayRequested += request => shown.TrySetResult(request);
                runtime.OverlayUpdated += (_, data) => names.TrySetResult(data);
                runtime.StartGameWatcher();
                runtime.LogSignal(new("login", "Fixture", "1234567890abcdef12345678", Historical: true));
                runtime.LogSignal(new("rewards", "open", Time: J.Now - 4));
                File.AppendAllText(log, "OpenVoidProjectionRewardScreen\n");
                var overlay = shown.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                var expectedFrames = reveal switch { "late capture" or "ready on first frame" or "background" => 1,
                    "label retry" or "blank reveal" or "blank then late picks" or "late swapped picks" or "disabled during retry" => 3, _ => 2 };
                Check(frames == expectedFrames, $"Expected {expectedFrames} frames, got {frames}.");
                if (reveal == "disabled during retry")
                    Check(!J.B(overlay.Result["ownerSpace"]) && !J.B(overlay.Result["checkingOwners"]) &&
                        overlay.Result["ownerHints"] == null, "Re-enabling owner hints revived a discarded opening frame.");
                else if (reveal is "late capture" or "duplicate ready" || OperatingSystem.IsWindows() && reveal == "background")
                    Check(!J.B(overlay.Result["checkingOwners"]) && J.S(overlay.Result, "ownerStatus") == "missed", "An old selection started a new owner scan.");
                else
                {
                    var result = J.B(overlay.Result["checkingOwners"]) ?
                        names.Task.WaitAsync(TimeSpan.FromSeconds(4)).GetAwaiter().GetResult() : overlay.Result;
                    Check(reveal is "late swapped picks" or "blank then late picks" ? result["ownerHints"] == null :
                        J.A(result, "ownerHints").Select(J.S).ToArray() is ["You", "River"], "Lost opening names or read a later selection.");
                    Check(runtime.History.Entries.Count == 1 && runtime.History.Entries.Single()!["ownerHints"] == null &&
                        runtime.Get("rewards", new Dictionary<string, string>())["ownerHints"] == null, "Retry leaked names or duplicated history.");
                }
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        foreach (var boundary in new[] { "close", "switch" })
        test($"A delayed reward capture cannot outlive a screen {boundary}", () => InDirectory(directory =>
        {
            var frame = new TaskCompletionSource<CapturedScreen>(TaskCreationOptions.RunContinuationsAsynchronously);
            int captures = 0, requests = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                CaptureRewardFrame = (_, _) =>
                {
                    if (Interlocked.Increment(ref captures) != 1) throw new Exception("Stale capture retried");
                    return frame.Task;
                }
            };
            try
            {
                runtime.OverlayRequested += _ => Interlocked.Increment(ref requests);
                runtime.LogSignal(new("rewards", "open"));
                var scan = runtime.ScanRewards(true, CancellationToken.None);
                Check(captures == 1, "The test did not reach capture");
                if (boundary == "close") runtime.LogSignal(new("rewards-closed"));
                else runtime.LogSignal(new("login", "Second fixture", "1234567890abcdef12345678", Historical: true));
                frame.SetResult(RewardFrame(null, showCards: false));
                var result = scan.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                Check(result.AsObject().Count == 0 && requests == 0 && runtime.History.Entries.Count == 0,
                    "A delayed frame reached a different screen or account");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        foreach (var boundary in new[] { "close", "switch", "replacement", "caller" })
        test($"A blocked reward read releases the scanner on {boundary}", () => InDirectory(directory =>
        {
            const string name = "Braton Prime Barrel";
            using var caller = new CancellationTokenSource();
            int captures = 0, requests = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                CaptureRewardFrame = async (_, token) =>
                {
                    if (Interlocked.Increment(ref captures) == 1) await Task.Delay(TimeSpan.FromSeconds(15), token);
                    return RewardFrame(name);
                }
            };
            try
            {
                var relic = new GameRelic("Lith T1");
                relic.Rewards["/Barrel"] = new("/Barrel", name, null, null);
                runtime.Catalog.Relics.Add(relic.Name, relic);
                runtime.OverlayRequested += _ => Interlocked.Increment(ref requests);
                runtime.LogSignal(new("rewards", "open", Time: 1));
                var blocked = runtime.ScanRewards(true, caller.Token);
                Check(captures == 1 && !blocked.IsCompleted, "First capture was not blocked");
                if (boundary == "caller") caller.Cancel();
                if (boundary == "switch") runtime.LogSignal(new("login", "Next fixture", "1234567890abcdef12345678", Historical: true));
                if (boundary == "close") runtime.LogSignal(new("rewards-closed"));
                runtime.LogSignal(new("rewards", "open", Time: 30));
                try
                {
                    var result = blocked.WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
                    Check(boundary != "caller" && result.AsObject().Count == 0, "Cancellation was swallowed or returned stale rewards");
                }
                catch (OperationCanceledException) when (boundary == "caller") { }
                var next = runtime.ScanRewards(true, CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                Check(captures == 2 && requests == 1 && runtime.History.Entries.Count == 1 &&
                    J.S(J.A(next, "items").Single(), "name") == name, "The old read blocked or duplicated the next screen");
            }
            finally { caller.Cancel(); runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("A blank ready screen stops after one retry and writes no history", () => InDirectory(directory =>
        {
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            int frames = 0, requests = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                FindGameProcess = () => 123,
                CaptureRewardFrame = (_, _) =>
                {
                    Interlocked.Increment(ref frames);
                    return Task.FromResult(RewardFrame(null));
                }
            };
            try
            {
                runtime.OverlayRequested += _ => Interlocked.Increment(ref requests);
                runtime.StartGameWatcher();
                File.AppendAllText(log, "ProjectionRewardChoice.lua: Got rewards\n");
                var query = new Dictionary<string, string>();
                Check(SpinWait.SpinUntil(() => J.S(runtime.Get("rewards", query), "error") != null, TimeSpan.FromSeconds(15)),
                    "Unrecognized labels kept retrying");
                Check(frames == 2 && requests == 0 && runtime.History.Entries.Count == 0, "Blank screen was recorded or retried too often");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
        test("Installed Tesseract reads synthetic reward and riven images through native preprocessing", () =>
        {
            Check(ScreenCapture.Which("tesseract") != null, "Tesseract and English data are required for --ocr");
            using var bitmap = new SkiaSharp.SKBitmap(1000, 300, SkiaSharp.SKColorType.Bgra8888, SkiaSharp.SKAlphaType.Opaque);
            using var canvas = new SkiaSharp.SKCanvas(bitmap); canvas.Clear(SkiaSharp.SKColors.Black);
            // NoDependencies Skia has no system-font lookup on Linux. Use the shipped font
            // so the fixture contains actual glyphs on every platform.
            using var fontStream = typeof(IntegrationTests).Assembly.GetManifestResourceStream("OcrTestFont.ttf")!;
            using var typeface = SkiaSharp.SKTypeface.FromStream(fontStream); using var font = new SkiaSharp.SKFont(typeface, 38);
            using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White, IsAntialias = true };
            canvas.DrawText("Ash Prime Systems Blueprint", 20, 60, SkiaSharp.SKTextAlign.Left, font, paint);
            var text = ScreenCapture.Text(bitmap, new(0, 0, 1000, 100), 6, 0, CancellationToken.None).GetAwaiter().GetResult();
            Check(OcrReader.Match(text, ["Ash Prime Systems Blueprint", "Braton Prime Barrel"]).Name == "Ash Prime Systems Blueprint", "Reward image was not recognized: " + text);
            Check(bitmap.GetPixel(0, 0) == SkiaSharp.SKColors.Black, "Preprocessing mutated original frame");
            canvas.Clear(SkiaSharp.SKColors.Black); var lines = new[] { "Boltor Visi", "+165% Damage", "+120% Critical Chance", "-45% Zoom" };
            for (var i = 0; i < lines.Length; i++) canvas.DrawText(lines[i], 20, 55 + i * 60, SkiaSharp.SKTextAlign.Left, font, paint);
            text = ScreenCapture.Text(bitmap, new(0, 0, 1000, 300), 6, 0, CancellationToken.None).GetAwaiter().GetResult();
            var riven = OcrReader.ParseRiven(text, ["Boltor", "Braton"]); Check(riven.Weapon == "Boltor" && riven.Stats.Length == 3, "Riven image was not recognized");
        });
        test("KIM screenshot OCR reads reply rows from a local image", () =>
        {
            var executable = ScreenCapture.Which("tesseract") ?? throw new Exception("Tesseract is required for --ocr");
            using var bitmap = new SkiaSharp.SKBitmap(850, 200);
            using var canvas = new SkiaSharp.SKCanvas(bitmap);
            using var fontStream = typeof(IntegrationTests).Assembly.GetManifestResourceStream("OcrTestFont.ttf")!;
            using var typeface = SkiaSharp.SKTypeface.FromStream(fontStream);
            using var font = new SkiaSharp.SKFont(typeface, 34);
            using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.Black, IsAntialias = true };
            canvas.Clear(SkiaSharp.SKColors.White);
            canvas.DrawText("* Ask about tomorrow", 10, 60, SkiaSharp.SKTextAlign.Left, font, paint);
            canvas.DrawText("* Leave the chat", 10, 115, SkiaSharp.SKTextAlign.Left, font, paint);
            using var image = bitmap.Encode(SkiaSharp.SKEncodedImageFormat.Png, 100);
            var lines = KimScreenshot.Read(Convert.ToBase64String(image.AsSpan()), executable, CancellationToken.None).GetAwaiter().GetResult();
            Check(lines.Length == 2 && lines.All(line => line.Bullet.HasValue), "Did not identify both reply bullets");
            Check(lines.Select(line => line.Text).SequenceEqual(["Ask about tomorrow", "Leave the chat"]), "Reply text or order changed");
            Check(lines[0].Y < lines[1].Y, "OCR coordinates are out of order");
            try
            {
                KimScreenshot.Read("AAEC", executable, CancellationToken.None).GetAwaiter().GetResult();
                throw new Exception("Invalid image was accepted");
            }
            catch (InventoryException) { }
        });
    }
    private static CapturedScreen RewardFrame(string? name, bool showCards = true) => RewardCards([name], showCards, gold: false);

    private static CapturedScreen RewardCards(string?[] labels, bool showCards = true, bool gold = true, int width = 1920,
        string[]? owners = null, int localSlot = 0, bool splitBadge = false, int gap = 3, bool antialias = false)
    {
        var bitmap = new SkiaSharp.SKBitmap(width, width * 9 / 16, SkiaSharp.SKColorType.Bgra8888, SkiaSharp.SKAlphaType.Opaque);
        using var canvas = new SkiaSharp.SKCanvas(bitmap);
        canvas.Scale(width / 1920f);
        using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
        canvas.Clear(SkiaSharp.SKColors.Black);
        var left = (1920 - 242 * labels.Length) / 2;
        for (var i = 0; i < labels.Length; i++)
        {
            var x = left + 242 * i;
            paint.Color = SkiaSharp.SKColors.White;
            if (showCards) canvas.DrawRect(x + 5, 476, 232, 4, paint);
            if (labels[i] is not { } name) continue;
            if (gold) paint.Color = new SkiaSharp.SKColor(220, 182, 78);
            using var stream = typeof(IntegrationTests).Assembly.GetManifestResourceStream("OcrTestFont.ttf")!;
            using var typeface = SkiaSharp.SKTypeface.FromStream(stream);
            using var font = new SkiaSharp.SKFont(typeface, 21);
            canvas.DrawText(name, x + 16, 447, SkiaSharp.SKTextAlign.Left, font, paint);
            if (owners != null)
            {
                paint.IsAntialias = antialias;
                paint.Color = i == localSlot ? SkiaSharp.SKColors.White : new SkiaSharp.SKColor(196, 169, 92);
                canvas.DrawText(owners[i], x + 154, 521, SkiaSharp.SKTextAlign.Right, font, paint);
                canvas.DrawRect(x + 159, 503, 17, 18, paint);
                if (splitBadge)
                {
                    paint.Color = SkiaSharp.SKColors.Black;
                    canvas.DrawRect(x + 166, 503, gap, 18, paint);
                }
            }
        }
        return new(bitmap, 0, 0);
    }

    private sealed class RewardQuoteHandler : HttpMessageHandler
    {
        public TaskCompletionSource Requested { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Finish { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Check(request.RequestUri?.AbsolutePath == "/v2/orders/item/braton_prime_barrel/top", "Wrong price request");
            Requested.TrySetResult();
            await Finish.Task.WaitAsync(cancellationToken);
            return new(HttpStatusCode.OK) { Content = new StringContent("""{"data":{"sell":[{"platinum":25}],"buy":[]}}""") };
        }
    }

    public static void RegisterRewardImage(Action<string, Action> test, string path, string cachePath, string[]? expected, bool openOnly, int? width, int runs)
    {
        test("External reward screenshot through automatic log trigger, OCR, history and overlay", () => InDirectory(directory =>
        {
            using var cache = new CachedJson(cachePath, true); var catalog = new CatalogLoader(cache).Load().GetAwaiter().GetResult();
            var log = Path.Combine(directory, "EE.log");
            File.WriteAllText(log, "");
            var settings = Settings.Defaults();
            settings["ee_log_path"] = log;
            new StateStore(Path.Combine(directory, "state.sqlite")).Write("settings", settings);
            var frames = 0;
            var elapsed = new System.Diagnostics.Stopwatch();
            long captureStarted = 0;
            var runtime = new CompanionRuntime(directory, offline: true)
            {
                FindGameProcess = () => 123,
                CaptureRewardFrame = (_, _) =>
                {
                    Interlocked.Increment(ref frames);
                    captureStarted = elapsed.ElapsedMilliseconds;
                    if (width == null) return Task.FromResult(ScreenCapture.ReadSaved(path));
                    using var original = ScreenCapture.ReadSaved(path);
                    var bitmap = original.Bitmap;
                    if (width < 640 || width > bitmap.Width) throw new ArgumentOutOfRangeException(nameof(width));
                    var scaled = bitmap.Resize(bitmap.Info.WithSize(width.Value, bitmap.Height * width.Value / bitmap.Width),
                        new SkiaSharp.SKSamplingOptions(SkiaSharp.SKCubicResampler.Mitchell));
                    return Task.FromResult(new CapturedScreen(scaled, 0, 0));
                }
            };
            try
            {
                foreach (var relic in catalog.Relics) runtime.Catalog.Relics.Add(relic.Key, relic.Value);
                if (runs is < 1 or > 100) throw new ArgumentOutOfRangeException(nameof(runs));
                using var shown = new System.Collections.Concurrent.BlockingCollection<OverlayRequest>();
                runtime.OverlayRequested += shown.Add;
                runtime.StartGameWatcher();
                for (var run = 1; run <= runs; run++)
                {
                    var signal = (run > 1 ? "Relic reward screen shut down\n" : "") + "OpenVoidProjectionRewardScreen\n";
                    if (!openOnly) signal += "ProjectionRewardChoice.lua: Got rewards\nProjectionRewardChoice.lua: Got rewards\n";
                    elapsed.Restart();
                    File.AppendAllText(log, signal);
                    if (!shown.TryTake(out var overlay, TimeSpan.FromSeconds(20)))
                    {
                        var result = runtime.Get("rewards", new Dictionary<string, string>());
                        throw new TimeoutException($"No reward overlay after {frames} captures: {J.S(result, "error") ?? "scan pending"}");
                    }
                    var recognized = J.A(overlay.Result, "items").Select(item => J.S(item, "name")).ToArray();
                    Console.WriteLine($"Overlay requested after {elapsed.ElapsedMilliseconds} ms: " + string.Join(" | ", recognized));
                    Console.WriteLine($"Capture started after {captureStarted} ms, engine: {J.S(overlay.Result, "engine")}");
                    Check(overlay.Kind == "rewards" && overlay.Result["error"] == null, "Reward overlay requested with an error");
                    Check(runtime.History.Entries.Count == run && Volatile.Read(ref frames) == run, "Missed or duplicate capture or history entry");
                    if (expected == null) continue;
                    Check(recognized.SequenceEqual(expected), "Recognized rewards do not match expected slot order");
                    Check(J.N(overlay.Result, "cards") == expected.Length &&
                        J.A(overlay.Result, "items").Select(item => J.N(item, "slot", -1)).SequenceEqual(Enumerable.Range(0, expected.Length).Select(i => (long)i)),
                        "A recognized reward moved to the wrong card");
                }
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        }));
    }
    public static void RegisterLiveMemory(Action<string, Action> test, string directory)
    {
        test("Live native game-memory capture identifies the expected account", () =>
        {
            var runtime = new CompanionRuntime(directory, true);
            try
            {
                var view = runtime.View();
                var current = view.Inventory ?? throw new Exception("An isolated known inventory is required for ownership comparison.");
                var pid = MemoryProvider.GamePid() ?? throw new Exception("Warframe is not running.");
                using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(55));
                bool Accept(MemoryCapture capture) => (capture.Snapshot.IdentityVerified || LegacyMigration.SameOwner(capture.Snapshot.Xp, view.Profile?.Xp ?? current.Xp) == true)
                    && new[] { "MiscItems", "Suits", "Recipes", "XPInfo" }.All(capture.Sections.Contains);
                var watch = System.Diagnostics.Stopwatch.StartNew();
                var diagnostics = new HashSet<string>();
                var result = MemoryProvider.Scan(pid, current.AccountId, deadline.Token, Accept, message => { if (diagnostics.Count < 12 && diagnostics.Add(message)) Console.WriteLine(message); });
                Check(Accept(result), "Live capture lacks verified ownership or required inventory sections.");
                Console.WriteLine($"Live capture: {result.Snapshot.Counts.Count} stacks, {result.Sections.Length} sections, {watch.Elapsed.TotalSeconds:F2} seconds; no capture was persisted.");
            }
            finally { runtime.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        });
    }
    private static void InDirectory(Action<string> action)
    {
        var directory = Path.Combine(Path.GetTempPath(), "companion-integration-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(directory);
        try { action(directory); } finally { Directory.Delete(directory, true); }
    }
    private static async Task HttpUpdateTest(string directory)
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        var server = await CompanionServer.Start(directory, offline: false, port: port, watchGame: false, deferRuntimeStart: true);
        var quitRequests = 0;
        var applied = 0;
        var runtime = server.Runtime;
        await using (server)
        {
            runtime.Desktop = true;
            runtime.QuitRequested += () => Interlocked.Increment(ref quitRequests);
            using var client = new HttpClient { BaseAddress = new Uri(server.Url), Timeout = TimeSpan.FromSeconds(10) };
            client.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", LocalApiCredential.Read(directory, port));
            var package = OperatingSystem.IsWindows() ? ReleaseInstaller.WindowsPortable : ReleaseInstaller.LinuxPortable;
            runtime.Updates.Package = () => package;
            runtime.Updates.Apply = (name, path) =>
            {
                Check(quitRequests == 1 && name == package && File.ReadAllText(path) == "update", "Wrong update or shutdown state");
                applied++;
            };
            Check(await runtime.Updates.Prepare(UpdateRelease(package), directory,
                (_, files, name, token) => StageUpdate(files, name, false, token), CancellationToken.None), "Fixture update did not stage");
            var state = JsonNode.Parse(await client.GetStringAsync("/api/state"));
            Check(J.S(state, "updateVersion") == UpdateVersion, "Verified version missing from HTTP state");
            async Task<HttpResponseMessage> Request(string version)
            {
                using var body = new StringContent(J.Node(new { version }).ToJsonString(), Encoding.UTF8, "application/json");
                return await client.PostAsync("/api/update/restart", body);
            }
            using (var rejected = await Request("98.0.0"))
                Check(rejected.StatusCode == HttpStatusCode.BadRequest && quitRequests == 0 && applied == 0, "Stale request started shutdown");
            using (var accepted = await Request(UpdateVersion))
                Check(accepted.IsSuccessStatusCode && J.B(JsonNode.Parse(await accepted.Content.ReadAsStringAsync())?["ok"]) &&
                    quitRequests == 1 && applied == 0, "Valid request did not acknowledge shutdown before applying");
        }
        runtime.Updates.ApplyOnExit();
        Check(applied == 1, "The staged update was not handed off after host disposal");
    }
    private static async Task HttpTest(string directory)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start(); var port = ((IPEndPoint)listener.LocalEndpoint).Port; listener.Stop();
        await using var server = await CompanionServer.Start(directory, offline: true, port: port, watchGame: false);
        using var client = new HttpClient { BaseAddress = new Uri(server.Url), Timeout = TimeSpan.FromSeconds(10) };
        using (var rejected = await client.GetAsync("/api/state")) Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Anonymous inventory access accepted");
        using (var rejected = await client.PostAsync("/api/quit", null)) Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Anonymous action accepted");
        using (var rejected = await client.PostAsync("/api/update/restart", null)) Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Anonymous update accepted");
        using (var rejected = await client.PostAsync("/api/kim/menu", null)) Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Anonymous KIM frame access accepted");
        client.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", "Bearer wrong");
        using (var rejected = await client.GetAsync("/api/settings")) Check(rejected.StatusCode == HttpStatusCode.Unauthorized, "Invalid credential accepted");
        client.DefaultRequestHeaders.Remove("Authorization");
        client.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", LocalApiCredential.Read(directory, port));
        using (var request = new HttpRequestMessage(HttpMethod.Get, "/api/state")) { request.Headers.Add("Sec-Fetch-Site", "cross-site"); using var rejected = await client.SendAsync(request); Check(rejected.StatusCode == HttpStatusCode.Forbidden, "Cross-site authenticated request accepted"); }
        using (var browser = new HttpClient())
        {
            using var entry = await browser.GetAsync(server.LaunchUrl); Check(entry.IsSuccessStatusCode, "Browser session bootstrap failed");
            using var state = await browser.GetAsync(server.Url + "/api/state"); Check(state.IsSuccessStatusCode, "Browser session cookie failed");
        }
        async Task<JsonNode> Get(string path) => JsonNode.Parse(await client.GetStringAsync(path))!;
        async Task<JsonNode> Post(string path, string json, HttpStatusCode status = HttpStatusCode.OK)
        {
            using var response = await client.PostAsync("/api/" + path, new StringContent(json, Encoding.UTF8, "application/json"));
            Check(response.StatusCode == status, path + " returned " + response.StatusCode); return JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
        }
        foreach (var route in new[] { "state", "settings", "mastery", "primes", "inventory", "foundry", "relics", "trade", "find?q=foo", "find-task?q=foo", "tasks", "world", "fissures", "rivens", "history", "rewards", "riven/result", "hotkeys", "standing", "search?q=foo" }) await Get("/api/" + route);
        foreach (var theme in new[] { "lotus", "abyssal", "verdigris", "orokin", "orbiter" })
        {
            await Post("settings", new JsonObject { ["ui_theme"] = theme }.ToJsonString());
            foreach (var bridge in new[] { "photino", "native" })
            {
                var html = await client.GetStringAsync("/overlay.html?bridge=" + bridge);
                var expected = theme == "orbiter" ? "<html lang=\"en\">" : $"<html lang=\"en\" data-theme=\"{theme}\">";
                Check(html.Contains(expected, StringComparison.Ordinal), $"{bridge} overlay lost the {theme} theme");
            }
        }
        await Post("settings", """{"kim_overlay_enabled":true}""");
        Check(J.B((await Get("/api/settings"))["kim_overlay_enabled"]), "KIM overlay opt-in was not stored");
        Check(!J.A(await Post("kim/menu", """{"id":"expired"}""")).Any(), "Stale KIM frame was exposed");
        var kimShown = false;
        server.Runtime.OverlayRequested += _ => kimShown = true;
        await Post("kim/hint", """{"id":"expired","contact":"Test","replies":[{"number":1,"text":"First"}]}""");
        Check(!kimShown, "A stale KIM hint opened an overlay");
        await Post("update/restart", """{"version":"99.0.0"}""", HttpStatusCode.BadRequest);
        Check(J.A(await Get("/api/state"), "accounts").Count() == 0, "Isolated server observed the real game");
        await Post("sources/inventory", """{"accountKey":null,"file":{}}""", HttpStatusCode.BadRequest);
        Check(J.A(await Get("/api/state"), "accounts").Count() == 0, "An invalid first import created an empty account");
        var assembly = typeof(CompanionServer).Assembly;
        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.StartsWith("web/", StringComparison.Ordinal)))
        {
            await using var embedded = assembly.GetManifestResourceStream(name)!; using var memory = new MemoryStream(); await embedded.CopyToAsync(memory);
            Check((await client.GetByteArrayAsync("/" + name[4..])).SequenceEqual(memory.ToArray()), "UI asset differs: " + name);
        }
        using (var request = new HttpRequestMessage(HttpMethod.Get, "/api/state")) { request.Headers.Host = "evil.example:" + port; using var reply = await client.SendAsync(request); Check(reply.StatusCode == HttpStatusCode.Forbidden, "Foreign Host accepted"); }
        using (var request = new HttpRequestMessage(HttpMethod.Post, "/api/inventory/clear")) { request.Headers.Add("Origin", "https://evil.example"); using var reply = await client.SendAsync(request); Check(reply.StatusCode == HttpStatusCode.Forbidden, "Foreign Origin accepted"); }
        await Post("settings", "{\"port\":0.1}", HttpStatusCode.BadRequest);
        await Post("settings", "{\"memory_scan_enabled\":true,\"ocr_enabled\":false}");
        var settings = await Get("/api/settings"); Check(J.B(settings["memory_scan_enabled"]) && !J.B(settings["ocr_enabled"]), "Boolean settings could not be toggled");
        await Post("settings", "{\"memory_scan_enabled\":false,\"ocr_enabled\":true}");
        await Post("memory/read", "{}", HttpStatusCode.BadRequest);
        await Post("manual/count", "{\"uid\":\"/Part\",\"count\":1.2}", HttpStatusCode.BadRequest);
        await Post("account/set", "{\"id\":\"0123456789abcdef01234567\"}");
        await Post("account/set", "{\"key\":\"missing\",\"id\":\"0123456789abcdef01234567\"}", HttpStatusCode.BadRequest);
        await Post("profile/import", "{\"AccountId\":\"0123456789abcdef01234567\",\"DisplayName\":\"Fixture\",\"XPInfo\":[],\"PlayerLevel\":0}");
        await Post("profile/import", "{\"AccountId\":\"abcdef0123456789abcdef01\",\"XPInfo\":[]}", HttpStatusCode.BadRequest);
        var imported = await Post("inventory/import", "{\"MiscItems\":[{\"ItemType\":\"/Part\",\"ItemCount\":7}],\"Suits\":[],\"Recipes\":[],\"XPInfo\":[],\"LastInventorySync\":100}");
        Check(J.B(imported["promoted"]), "Complete import was not promoted");
        var tab = await Get("/api/inventory/copies");
        var account = J.S(tab, "accountKey");
        Check(account != null && J.N(J.A(tab, "copies").Single(), "owned") == 7, "Copies endpoint missed imported inventory");
        await Post("inventory/keep", J.Node(new { uid = "/Part", minimum = 2, accountKey = account }).ToJsonString());
        Check(J.N(J.A(await Get("/api/inventory/copies"), "copies").Single(), "spare") == 5, "Keep minimum was not reflected over HTTP");
        Check((await Get("/api/inventory/changes"))["from"] == null, "First sync invented a baseline");
        server.Runtime.History.Record(J.Node(new { t = 110, items = new[] { new { uid = "/Part", name = "Fixture part" } } }), account);
        var screen = J.A(await Get("/api/history"), "entries").Single();
        var pick = new JsonObject { ["accountKey"] = account, ["id"] = J.S(screen, "id"), ["uid"] = "/Part", ["previous"] = null };
        await Post("rewards/pick", pick.ToJsonString()); await Post("rewards/pick", pick.ToJsonString());
        Check(J.N(J.A(await Get("/api/inventory"), "items").Single(), "count") == 8, "HTTP reward retry miscounted the item");
        Check(J.S(J.A(await Get("/api/history"), "entries").Single(), "picked") == "/Part", "HTTP history lost the pick");
        var partial = await Post("inventory/import", "{\"MiscItems\":[],\"LastInventorySync\":101}"); Check(!J.B(partial["promoted"]), "Partial import erased confirmed data");
        var store = new SnapshotStore(Path.Combine(directory, "companion.sqlite")); Check(store.Current("0123456789abcdef01234567")!.Counts["/Part"] == 7, "Confirmed count lost");
        var beforeClear = await Get("/api/state");
        var review = beforeClear["sources"]!["inventory"]!;
        await Post("inventory/clear", J.Node(new { accountKey = account, baseline = review["baseline"], pendingSig = review["pendingSig"] }).ToJsonString()); Check(store.Current("0123456789abcdef01234567") == null, "Clear did not clear current pointer");
        Check(store.History("0123456789abcdef01234567").Count == 2, "Clear destroyed history");
        using var empty = await client.PostAsync("/api/window/show", null); Check(empty.IsSuccessStatusCode, "Empty hotkey POST failed");
    }
}

internal sealed class StalledHotkeys : WarframeCompanion.Desktop.IWindowsHotkeys
{
    public ManualResetEventSlim Release { get; } = new();
    public ManualResetEventSlim Cleaned { get; } = new();
    public uint CreateMessageQueue() => 1;
    public bool Register(int id, uint modifiers, uint key) { Release.Wait(); return true; }
    public void Unregister(int id) { if (id == 2) Cleaned.Set(); }
    public bool Next(out bool rewards) { rewards = false; return false; }
    public void Stop(uint id) { }
}
