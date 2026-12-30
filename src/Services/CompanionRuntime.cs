using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using WarframeCompanion.Core;
using WarframeCompanion.Persistence;

namespace WarframeCompanion.Services;

public sealed class RegistryState
{
    public string? Active { get; set; }
    public double Switched { get; set; }
    public List<AccountState> Accounts { get; set; } = [];
}

public sealed partial class CompanionRuntime : IAsyncDisposable
{
    private readonly object sync = new();
    private readonly StateStore store;
    private readonly SnapshotStore snapshots;
    private readonly CachedJson cache;
    private readonly CatalogLoader loader;
    private readonly CancellationTokenSource stop = new();
    private readonly SemaphoreSlim reload = new(1);
    private readonly HttpClient profileClient;
    private readonly SemaphoreSlim profileGate = new(1);
    private DateTimeOffset nextProfile;
    private RegistryState registry;
    private JsonObject settings;
    private readonly List<JsonNode> events = [];
    private Task? background, updateChecks;
    private int kimScreenshotActive;
    public const int KimScreenshotRequestLimit = KimScreenshot.MaxRequestBytes;
    public Catalog Catalog { get; private set; } = new();
    public MarketService Market { get; private set; }
    // Settings permit four platforms. Keep one client per platform so in-flight views
    // remain valid when the user changes platform, without retaining unbounded clients.
    private readonly Dictionary<string, MarketService> platformMarkets = [];
    public WorldService World { get; private set; }
    public ArbitrationService Arbitrations { get; }
    public RivenService Rivens { get; }
    public ArtService Art { get; }
    public RewardHistory History { get; }
    public UpdateService Updates { get; }
    public OcrInstallation Ocr { get; }
    public string? DataError { get; private set; }
    public double Started { get; } = J.Now;
    public bool Desktop { get; set; }
    public bool Offline { get; }
    public string DataDirectory { get; }
    public event Action? ShowRequested;
    public event Action? QuitRequested;
    public CompanionRuntime(string directory, bool offline, bool migrateLegacy = false)
        : this(directory, offline, migrateLegacy, null) { }
    internal CompanionRuntime(string directory, bool offline, bool migrateLegacy, HttpMessageHandler? profileHandler, HttpMessageHandler? marketHandler = null)
    {
        profileClient = profileHandler == null ? new(new HttpClientHandler { AllowAutoRedirect = false }) : new(profileHandler);
        profileClient.Timeout = TimeSpan.FromSeconds(20);
        DataDirectory = Path.GetFullPath(directory); Offline = offline;
        Directory.CreateDirectory(DataDirectory);
        store = new(Path.Combine(DataDirectory, "state.sqlite")); snapshots = new(Path.Combine(DataDirectory, "companion.sqlite"));
        nextProfile = store.Read<DateTimeOffset?>("profile-request-after") ?? DateTimeOffset.MinValue;
        registry = store.Read<RegistryState>("registry") ?? new(); settings = Settings.WithDefaults(store.Read<JsonObject>("settings"));
        if (migrateLegacy && store.Read<RegistryState>("registry") == null)
        {
            var paths = LegacyMigration.DefaultPaths(); var migrated = LegacyMigration.Load(paths.Data, paths.Config, snapshots);
            if (migrated is { } data) { registry = data.Registry; settings = Settings.WithDefaults(data.Settings); store.Write("registry", registry); store.Write("settings", settings); Event("Copied existing Rust accounts and settings. Original files were preserved.", "info"); }
        }
        RepairAccountNames();
        overlayContext = (gameSession, playingKey ?? registry.Active);
        History = new(store);
        if (migrateLegacy) History.ImportLegacy(Path.Combine(LegacyMigration.DefaultPaths().Data, "rewards.jsonl"));
        cache = new(Path.Combine(DataDirectory, "cache"), offline); loader = new(cache);
        Updates = new(cache);
        Ocr = new(DataDirectory);
        Art = new(Path.Combine(DataDirectory, "cache", "art"), offline);
        Arbitrations = new(cache);
        Market = new(Path.Combine(DataDirectory, "cache"), J.S(settings, "platform") ?? "pc", offline, marketHandler); World = new(cache, J.S(settings, "platform") ?? "pc"); Rivens = new(cache);
        platformMarkets[J.S(settings, "platform") ?? "pc"] = Market;
        Rivens.SetPlatform(J.S(settings, "platform") ?? "pc");
    }
    public JsonObject GetSettings() { lock (sync) return (JsonObject)settings.DeepClone(); }
    public void Start(bool watchGame = true)
    {
        background ??= Task.Run(Background);
        if (Desktop && !Offline) updateChecks ??= Task.Run(() => Updates.Watch(Path.Combine(DataDirectory, "cache", "updates"), stop.Token));
        // Cached catalog parsing and historical log replay can run synchronously
        // before their first await. Keep both off the desktop startup thread.
        if (watchGame) gameLoop ??= Task.Run(GameLoop);
        if (watchGame && Desktop && OperatingSystem.IsWindows()) kimWatcher ??= Task.Run(WatchKim);
    }
    internal void StartGameWatcher() => gameLoop ??= GameLoop();
    private async Task Background()
    {
        async Task LoadMarket()
        {
            try { await Market.Load(stop.Token); }
            catch (Exception e) when (!stop.IsCancellationRequested && e is IOException or HttpRequestException or JsonException or TaskCanceledException)
            { Event("Market metadata is unavailable; prices remain unknown.", "error"); }
        }
        try
        {
            await Task.WhenAll(Reload(stop.Token), LoadMarket());
            while (!stop.IsCancellationRequested)
            {
                await Task.WhenAll(World.Refresh(stop.Token), Rivens.Refresh(J.S(GetSettings(), "platform") ?? "pc", stop.Token));
                NotificationTick();
                await Task.Delay(TimeSpan.FromSeconds(60), stop.Token);
            }
        }
        catch (Exception e) when (stop.IsCancellationRequested && e is OperationCanceledException or IOException or HttpRequestException or JsonException)
        {
            // A cache or network read can report its own failure while shutdown cancels it.
        }
    }
    public async Task Reload(CancellationToken cancellation = default, bool force = false)
    {
        await reload.WaitAsync(cancellation);
        try
        {
            var arbitration = Arbitrations.Refresh(force, cancellation);
            var loaded = await loader.Load(force, cancellation); await arbitration; lock (sync) { Catalog = loaded; DataError = loader.Warnings.Count > 0 ? string.Join(" ", loader.Warnings) : null; }
            Event("Game catalog loaded.", "info");
        }
        catch (Exception e) when (!cancellation.IsCancellationRequested && e is IOException or HttpRequestException or JsonException or TaskCanceledException)
        { DataError = "Game data could not be loaded. Check the network or populate the offline cache, then reload data."; Event(DataError, "error"); }
        finally { reload.Release(); }
    }
    public void Event(string message, string kind)
    {
        lock (sync) { events.Add(J.Node(new { t = J.Now, text = message, kind })); if (events.Count > 100) events.RemoveRange(0, events.Count - 100); }
    }
    private AccountState? Active => registry.Accounts.FirstOrDefault(a => a.Key == registry.Active);
    public GameView View() => View(false, out _, out _);
    private GameView View(bool compare, out InventorySnapshot? previous, out string? accountKey, bool syncedCountsOnly = false)
    {
        lock (sync)
        {
            accountKey = Active?.Key;
            return ViewOf(Active, compare, out previous, syncedCountsOnly);
        }
    }
    private GameView ViewOf(AccountState? account, bool compare, out InventorySnapshot? previous, bool syncedCountsOnly = false)
    {
        previous = null;
        if (account == null) return new(Catalog, null, null, new(), Market);
        var copy = JsonSerializer.Deserialize<AccountState>(JsonSerializer.Serialize(account, J.Options), J.Options)!;
        var identity = copy.Id ?? copy.Key;
        if (compare)
        {
            var pair = snapshots.ConfirmedPair(identity);
            previous = pair.Previous;
            return new(Catalog, pair.Current, copy.Profile, copy.Manual, Market) { Owner = copy.Key };
        }
        var working = snapshots.Working(copy.Key, identity);
        // Inventory reports use synced quantities. Only this detached view drops older count overrides.
        if (syncedCountsOnly) copy.Manual.Counts.Clear();
        return new(Catalog, syncedCountsOnly ? working.Snapshot : GameView.ApplyPending(working, copy.Manual), copy.Profile, copy.Manual, Market) {
            Owner = copy.Key, OwnerName = copy.Name, Baseline = working.Baseline, ConfirmedJobs = working.Snapshot?.Foundry ?? [],
            Pending = working.Pending, CaveRoll = copy.Duviri,
            SpiralStart = World.SpiralBegan, SpiralEnd = World.SpiralEnds
        };
    }
    public JsonNode Summary()
    {
        lock (sync)
        {
            // Keep identity and inventory from the same account even during a switch.
            var view = View();
            var account = Active; var inv = view.Inventory; var profile = account?.Profile;
            var mastery = view.MasteryProgress();
            var sources = new {
                kimOverlay = new { enabled = J.B(settings["kim_overlay_enabled"]), readerReady = kimWatcher is { IsCompleted: false } && KimMenuObserved != null, lastRead = kimLastRead },
                eeLog = new { path = Log.Path, active = GameProcess != null, searching = Log.Path == null },
                profile = new { fetched = profile?.Fetched, source = profile?.Source, error = account?.ProfileError, items = profile?.Xp.Count ?? 0 },
                inventory = new { source = inv?.Provider, imported = inv?.ReadAt.ToUnixTimeMilliseconds() / 1000.0, synced = inv?.SourceTimestamp, baseline = view.Baseline, pending = view.Pending.Count, pendingSig = view.PendingSignature(), stacks = inv?.Counts.Count ?? 0 },
                manual = new { counts = view.Manual.Counts.Count, mastered = view.Manual.Mastered.Count },
                memscan = new { enabled = J.B(settings["memory_scan_enabled"]), running = ScanRunning, error = ScanError, state = !J.B(settings["memory_scan_enabled"]) ? "off" : ScanRunning ? "scanning" : ScanError != null ? "error" : lastSuccessfulScan != null ? "ok" : "idle", detail = ScanError, last = lastSuccessfulScan, canRead = GameProcess != null && account?.Id != null && account.Key == playingKey },
                tools = new Dictionary<string, object?> { ["tesseract"] = Ocr.Executable != null, ["ocr"] = Ocr.Status(), ["screenshot"] = ScreenCapture.ScreenshotTool(J.S(settings, "screenshot_tool") ?? "auto"), ["notify-send"] = OperatingSystem.IsWindows() || ScreenCapture.Which("notify-send") != null }, market = new { error = Market.Error, queued = Market.Pending }
            };
            return J.Node(new { ready = Catalog.LoadedAt != null, dataError = DataError, version = UpdateService.Version, os = OperatingSystem.IsWindows() ? "windows" : "linux", desktop = Desktop, updateStatus = Updates.Status, updateVersion = Updates.ReadyVersion, availableVersion = Updates.AvailableVersion,
                appearance = new { theme = J.S(settings, "ui_theme"), layout = J.S(settings, "ui_layout") },
                account = new { key = account?.Key, id = account?.Id, name = account?.Name, source = account?.Source, playing = GameProcess != null && account != null && account.Key == playingKey, logName = GameProcess != null ? Log.Player : null, evidence = account?.Evidence ?? [], profileError = account?.ProfileError },
                accounts = registry.Accounts.Select(a => {
                    var saved = a.Key == registry.Active
                        ? inv == null ? null : new SnapshotMetadata(inv.MasteryRank, inv.SourceTimestamp)
                        : snapshots.CurrentMetadata(a.Id ?? a.Key);
                    return new { key = a.Key, name = a.Name, id = a.Id, source = a.Source, active = a.Key == registry.Active, playing = GameProcess != null && a.Key == playingKey, masteryRank = a.Profile?.MasteryRank ?? saved?.MasteryRank ?? a.Badge, masteryRankMax = a.Profile?.MasteryRank == null && saved?.MasteryRank == null ? a.BadgeMax : null,
                        profile = a.Profile?.Fetched, profileError = a.ProfileError, inventory = saved?.SourceTimestamp, seen = a.Seen, evidence = a.Evidence }; }),
                masteryRank = profile?.MasteryRank ?? inv?.MasteryRank ?? account?.Badge, masteryRankMax = profile?.MasteryRank == null && inv?.MasteryRank == null ? account?.BadgeMax : null, mastered = J.N(mastery, "mastered"), total = Catalog.Items.Count, mastery, currencies = inv?.Currencies,
                foundry = view.PendingFoundry(includeBuildOffers: false), foundryKnown = view.FoundryKnown, collection = view.Collection(), pinned = view.Pinned(), tasks = new FarmingPlanner(view).Board(true), session = History.LastDay(registry.Active, J.Now), sources,
                events = events.TakeLast(15), logLines = Array.Empty<string>() });
        }
    }
    public JsonNode Get(string path, IReadOnlyDictionary<string, string> query)
    {
        if (path == "state") return Summary(); if (path == "settings") return GetSettings();
        if (path == "changelog") return Updates.Changelog();
        if (path == "rewards/samples") return RewardSampleStatus();
        if (path == "rewards/name-samples") return RewardSampleStatus(namesOnly: true);
        if (path == "farming/hud") { lock (sync) return FarmingHudChoices(); }
        if (path == "fissures/rotation") return World.Rotation(Catalog, FissureFilter.Read(GetSettings()["fissure_filter"]));
        string Q(string key) => query.GetValueOrDefault(key) ?? "";
        var view = View(path == "inventory/changes", out var previous, out var accountKey,
            syncedCountsOnly: path is "primes/overview" or "overview/details" or "mastery/overview" or "relics/guide" or "relics" or "fissures" or "standing" or "syndicate" or "world"
                || path == "item" && Catalog.FindRelic(Q("key")) != null);
        var farming = new FarmingPlanner(view);
        return path switch
        {
            "mastery" => view.Mastery(), "primes" => view.Primes(), "inventory" => view.InventoryRows(),
            "mastery/overview" => J.Node(new { accountKey, items = view.Mastery(), inventoryKnown = view.Inventory?.Complete == true, masteryKnown = view.MasteryKnown }),
            "overview/details" => J.Node(new { accountKey, inventoryKnown = view.Inventory?.Complete == true, currencies = view.Inventory?.Currencies, collection = view.Collection(), pinned = view.Pinned(),
                foundry = view.PendingFoundry(includeBuildOffers: false), foundryKnown = view.FoundryKnown, fissures = World.Fissures(view, GetSettings()),
                world = WorldSummary(view), history = RewardSelections(accountKey, view.Inventory, lastDay: true), standing = Standing(view) }),
            "primes/overview" => J.Node(new { accountKey, sets = view.Primes(), heldRelics = view.PrimeRelicPicks(), inventoryKnown = view.Inventory?.Complete == true,
                synced = view.Inventory?.SourceTimestamp, masteryKnown = view.Profile != null || view.Inventory?.Complete == true,
                tracked = view.Manual.Tasks.Select(t => t.Uid), pending = view.Pending.Count }),
            "inventory/copies" => view.CopiesToKeep(accountKey),
            "inventory/changes" => view.InventoryChanges(previous),
            "foundry" => J.Node(new { accountKey, foundryKnown = view.FoundryKnown, synced = view.Inventory?.SourceTimestamp,
                inventoryKnown = view.Inventory?.Complete == true && view.Pending.Count == 0, masteryKnown = view.MasteryKnown,
                pending = view.PendingFoundry(Q("actions") != "0"), items = J.A(view.Craftable()).Concat(J.A(view.Crafts())) }),
            "relics" => view.Relics(Q("owned") == "1"), "trade" => view.TradeReview(onlyExtras: true),
            "trade/review" => view.TradeReview(),
            "relics/guide" => J.Node(new { accountKey, inventoryKnown = view.Inventory?.Complete == true, frames = view.RelicFrames(), pending = view.Pending.Count,
                equipment = view.RelicEquipment(Q("equipment")),
                relics = view.Relics(Q("owned") == "1" && view.Inventory?.Complete == true, sources: true), coverage = view.Coverage, rotation = World.Rotation(view.Catalog, FissureFilter.Read(GetSettings()["fissure_filter"])) }),
            "find" => view.Find(Q("q"), Q("kind")), "find-task" => farming.Find(Q("q")), "tasks" => farming.Board(),
            "tasks/relics" => view.FarmingRelics(),
            "task" => farming.Detail(Q("uid"), World.OpenEras) ?? throw new InventoryException("Unknown farming task."),
            "item" => view.Detail(Q("key"), World.OpenEras, Q("actions") != "0") ?? throw new InventoryException("Unknown item."),
            "search" => Market.Search(Q("q")), "world" => WorldSummary(view), "fissures" => World.Fissures(view, GetSettings()),
            "rivens" => Rivens.Rows(Catalog), "riven" => RivenService.Table(Catalog, Q("weapon"), ParseCount(Q("pos"), 3), ParseCount(Q("neg"), 1)),
            "history" => RewardSelections(accountKey, view.Inventory, lastDay: Q("hours") == "24"),
            "rewards" => RewardResult(accountKey), "riven/result" => RivenResult(accountKey), "hotkeys" => HotkeyStatus?.Invoke() ?? J.Node(new { compositor = (string?)null, lines = Array.Empty<string>(), note = "Open the desktop app to register global hotkeys." }),
            "standing" => Standing(view), "syndicate" => new StandingService(view).Detail(Q("tag"), view.Profile?.MasteryRank ?? view.Inventory?.MasteryRank) ?? throw new InventoryException("Unknown syndicate."),
            _ => throw new NotSupportedException("This service is not attached: " + path)
        };
    }
    private JsonNode Standing(GameView view)
    {
        var row = new StandingService(view).Summary(view.Profile?.MasteryRank ?? view.Inventory?.MasteryRank, World.NightwaveTag);
        row["account"] = view.OwnerName; row["accountKey"] = view.Owner;
        return row;
    }
    private JsonNode WorldSummary(GameView view)
    {
        var world = World.Summary(view.Catalog); world["accountKey"] = view.Owner; world["arbitration"] = Arbitrations.Summary(view.Catalog, J.Now);
        world["duviri"] = view.CaveRoll is { } offers ? WorldService.Duviri(view, offers, view.SpiralStart) : null;
        if (world["nightwave"] is JsonObject nightwave) nightwave["mine"] = J.A(new StandingService(view).Summary(view.Profile?.MasteryRank ?? view.Inventory?.MasteryRank, World.NightwaveTag), "syndicates").FirstOrDefault(s => J.S(s, "kind") == "nightwave")?.DeepClone(); return world;
    }
    private long accountSelectionVersion;
    private void SaveRegistry(RegistryState next)
    {
        store.Write("registry", next);
        if (registry.Active != next.Active)
        {
            accountSelectionVersion++;
            rewardSampleSession = null;
        }
        registry = next;
        RefreshScanContext();
        RefreshFarmingHud();
    }
    private void EditAccount(Action<AccountState> edit)
    {
        lock (sync)
        {
            var next = JsonSerializer.Deserialize<RegistryState>(JsonSerializer.Serialize(registry, J.Options), J.Options)!;
            var account = next.Accounts.FirstOrDefault(a => a.Key == next.Active);
            if (account == null) { account = new() { Key = "account-" + Guid.NewGuid().ToString("N"), Name = "Account 1", Source = "local" }; next.Accounts.Add(account); next.Active = account.Key; }
            edit(account);
            if (account.Manual.FarmingHudSelection is { Count: > 0 } selected && Active is { } previous &&
                (!previous.Manual.Pinned.SequenceEqual(account.Manual.Pinned) || !previous.Manual.Tasks.SequenceEqual(account.Manual.Tasks)))
            {
                var view = new GameView(Catalog, null, null, account.Manual, Market);
                var removed = view.HudGoalKeys(previous.Manual).Except(view.HudGoalKeys(account.Manual)).ToHashSet();
                selected.RemoveAll(key => removed.Contains(view.HudGoalKey(key)));
            }
            SaveRegistry(next);
        }
    }
    public async Task<JsonNode> Post(string path, JsonNode body, CancellationToken cancellation)
    {
        void RequireReviewedAccount()
        {
            if (body is not JsonObject request || !request.TryGetPropertyValue("accountKey", out var key) ||
                !JsonNode.DeepEquals(key, JsonValue.Create(Active?.Key)))
                throw new InventoryException("The selected account changed. Review the action again.");
        }
        void EditReviewedAccount(Action<AccountState> edit)
        {
            lock (sync) { RequireReviewedAccount(); EditAccount(edit); }
        }
        string Uid() => J.S(body, "uid") ?? throw new InventoryException("uid is required.");
        switch (path)
        {
            case "farming/hud":
                lock (sync) { RequireReviewedAccount(); return SetFarmingHudChoices(body); }
            case "settings":
                MarketService? oldMarket = null;
                lock (sync)
                {
                    var updated = Settings.Patch(settings, body);
                    bool TurnedOff(string key) => J.B(settings[key]) && !J.B(updated[key]);
                    var stopReading = TurnedOff("ocr_enabled");
                    var forgetOwners = stopReading || TurnedOff("reward_owner_hints") || TurnedOff("overlay_enabled");
                    if (J.S(updated, "platform") != J.S(settings, "platform"))
                    {
                        var platform = J.S(updated, "platform")!;
                        if (!platformMarkets.TryGetValue(platform, out var nextMarket))
                            platformMarkets[platform] = nextMarket = new MarketService(Path.Combine(DataDirectory, "cache"), platform, Offline);
                        store.Write("settings", updated); oldMarket = Market; Market = nextMarket; World = new(cache, platform); Rivens.SetPlatform(platform);
                    }
                    if (oldMarket == null) store.Write("settings", updated); settings = updated;
                    if (stopReading)
                    {
                        rewardSampleSession = null;
                        rewardScanDue = null;
                        if (activeRewardRead != null || rewardScreenId != null) InvalidateRewardScan();
                    }
                    if (forgetOwners)
                    {
                        // Opting back in must not revive a queued frame or an
                        // in-flight read from before the setting was disabled.
                        ownerGeneration++;
                        ClearOpeningPicks();
                        ScanContextChanged?.Invoke();
                    }
                    if (J.Get(body, "farming_overlay_enabled") != null || J.Get(body, "farming_overlay_anchor") != null ||
                        J.Get(body, "farming_overlay_display") != null || J.Get(body, "fissure_filter") != null || oldMarket != null) RefreshFarmingHud();
                    if (!J.B(settings["memory_scan_enabled"]))
                    {
                        pendingMemory = null;
                        memoryCancellation?.Cancel();
                    }
                }
                if (oldMarket != null) { try { await Market.Load(cancellation); } catch (Exception e) when (e is IOException or HttpRequestException or JsonException) { Event("Market metadata is unavailable on the selected platform.", "error"); } await World.Refresh(cancellation); await Rivens.Refresh(J.S(GetSettings(), "platform")!, cancellation); }
                if (J.Get(body, "hotkey_rewards") != null || J.Get(body, "hotkey_riven") != null) { try { if (OperatingSystem.IsWindows()) RegisterHotkeys?.Invoke(); } catch (InventoryException e) { Event(e.Message, "error"); } }
                break;
            case "account/set":
                var id = (J.S(body, "id") ?? "").Trim(); if (!Regex.IsMatch(id, "^[a-fA-F0-9]{24}$")) throw new InventoryException("Enter a 24-character Warframe account ID.");
                id = id.ToLowerInvariant();
                lock (sync)
                {
                    var next = JsonSerializer.Deserialize<RegistryState>(JsonSerializer.Serialize(registry, J.Options), J.Options)!;
                    if (body is JsonObject link && link.ContainsKey("accountKey")) RequireReviewedAccount();
                    var requested = J.S(body, "key") ?? next.Active; var account = next.Accounts.FirstOrDefault(a => a.Key == requested);
                    if (account == null && requested != null) throw new InventoryException("Unknown account.");
                    if (account == null) { account = new() { Key = "account-" + Guid.NewGuid().ToString("N"), Name = "Account " + (next.Accounts.Count + 1) }; next.Accounts.Add(account); next.Active = account.Key; }
                    if (next.Accounts.Any(a => a.Key != account.Key && a.Id == id)) throw new InventoryException("That ID is already linked to another account.");
                    if (account.Id != null && account.Id != id || account.Profile?.Id != null && account.Profile.Id != id) throw new InventoryException("This account is already associated with another ID.");
                    if (account.Id == null) snapshots.SeedLinkedAccount(account.Key, id);
                    account.Id = id; account.Source = "entered by you"; SaveRegistry(next);
                }
                break;
            case "account/switch":
                lock (sync) { var key = J.S(body, "key"); if (!registry.Accounts.Any(a => a.Key == key)) throw new InventoryException("Unknown account."); var next = new RegistryState { Active = key, Accounts = registry.Accounts, Switched = J.Now }; if (registry.Active != key) { pendingMemory = null; memoryCancellation?.Cancel(); ScanError = null; lastSuccessfulScan = null; } SaveRegistry(next); } break;
            case "account/forget":
                lock (sync)
                {
                    RequireReviewedAccount();
                    var key = J.S(body, "key");
                    if (!registry.Accounts.Any(a => a.Key == key)) throw new InventoryException("Unknown account.");
                    if (key == playingKey) { pendingMemory = null; memoryCancellation?.Cancel(); ScanError = null; lastSuccessfulScan = null; }
                    var accounts = registry.Accounts.Where(a => a.Key != key).ToList();
                    SaveRegistry(new() { Accounts = accounts, Active = registry.Active == key ? accounts.FirstOrDefault()?.Key : registry.Active, Switched = J.Now });
                }
                break;
            case "sources/profile":
            case "profile/import":
                var profile = StateStore.ParseProfile(path == "sources/profile" ? body["file"] ?? throw new InventoryException("Choose a profile file.") : body);
                EditAccount(a => {
                    if (path == "sources/profile") RequireReviewedAccount();
                    if (a.Id != null && profile.Id != null && a.Id != profile.Id) throw new InventoryException("Profile belongs to a different account.");
                    if (profile.Id != null && registry.Accounts.Any(other => other.Key != a.Key && other.Id == profile.Id)) throw new InventoryException("That ID is already linked to another account.");
                    if (a.Id == null && profile.Id != null) snapshots.SeedLinkedAccount(a.Key, profile.Id);
                    a.Id ??= profile.Id; a.Name = profile.Name ?? a.Name; a.Profile = profile; a.ProfileError = null;
                }); break;
            case "profile/refresh": await RefreshProfile(cancellation, body); break;
            case "sources/inventory":
            case "inventory/import":
                var payload = path == "sources/inventory" ? body["file"] ?? throw new InventoryException("Choose an inventory file.") : body;
                string accountId;
                lock (sync)
                {
                    if (path == "sources/inventory") RequireReviewedAccount();
                    if (Active is not { } selected)
                    {
                        JsonNode result = null!;
                        EditAccount(created => result = ImportInventory(payload, created.Key, cancellation));
                        return result;
                    }
                    accountId = selected.Id ?? selected.Key;
                }
                return ImportInventory(payload, accountId, cancellation);
            case "inventory/clear":
                lock (sync)
                {
                    RequireReviewedAccount();
                    var active = Active ?? throw new InventoryException("Choose an account first.");
                    var view = View();
                    if (!JsonNode.DeepEquals(body["pendingSig"], JsonValue.Create(view.PendingSignature())) || body["baseline"] is not JsonValue value ||
                        !value.TryGetValue<long>(out var baseline) || baseline <= 0)
                        throw new InventoryException("Inventory changed. Review the current snapshot again.");
                    snapshots.ClearCurrent(active.Id ?? active.Key, baseline);
                    RefreshFarmingHud();
                }
                break;
            case "riven/grade": return RivenService.GradeBody(Catalog, body);
            case "riven/read-fingerprint":
                var capture = BeginRivenRead(false);
                var directRiven = FingerprintRivenReader.Read(Catalog, body); directRiven["traded"] = Rivens.Traded(J.S(directRiven, "weapon")!);
                StoreRiven(capture, directRiven); return directRiven;
            case "memory/read":
                await CaptureMemory(cancellation);
                cancellation.ThrowIfCancellationRequested();
                lock (sync) return J.Node(new { error = ScanError, last = lastSuccessfulScan });
            case "rewards/scan": return await ScanRewards(false, cancellation);
            case "rewards/samples": return RewardSampleStatus(body);
            case "rewards/name-samples": return RewardSampleStatus(body, namesOnly: true);
            case "rewards/pick":
            case "foundry/built":
                lock (sync) { var action = RecordInventoryAction(path, body); RefreshFarmingHud(); return action; }
            case "riven/scan": return await ScanRiven(cancellation);
            case "kim/transcript": return await KimTranscript(body, cancellation);
            case "kim/menu": return KimMenu(J.S(body, "id"));
            case "kim/hint": PresentKimHint(body); return new JsonObject();
            case "kim/scan":
                var executable = Ocr.Executable ?? throw new InventoryException("Install OCR in Settings to read a screenshot.");
                if (Interlocked.CompareExchange(ref kimScreenshotActive, 1, 0) != 0)
                    throw new InventoryException("A KIM screenshot is already being read.");
                try
                {
                    using var scan = CancellationTokenSource.CreateLinkedTokenSource(cancellation, stop.Token);
                    return J.Node(await KimScreenshot.Read(J.S(body, "image"), executable, scan.Token));
                }
                finally { Volatile.Write(ref kimScreenshotActive, 0); }
            case "ocr/install":
                if (Offline) throw new InventoryException("Go online to download OCR files.");
                using (var installCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellation, stop.Token)) await Ocr.Install(installCancellation.Token);
                return J.Node(Ocr.Status());
            case "overlay/test": await TestOverlay(cancellation); break;
            case "notifications/test":
                if (NotificationRequested is not { } notificationHandler) throw new InventoryException("Open the desktop app to test notifications.");
                try { notificationHandler("Warframe Companion", "Notifications are ready. Foundry builds, watched fissures and reward reminders will appear here."); }
                catch (IOException) { throw new InventoryException("The desktop notification service could not accept the notification. Check that it is available and try again."); }
                break;
            case "hotkeys/register": return RegisterHotkeys?.Invoke() ?? throw new InventoryException("Open the desktop app to register hotkeys.");
            case "manual/count":
                var uid = Uid(); var count = J.Get(body, "count"); if (count != null && J.N(count, -1) < 0) throw new InventoryException("Count must be a nonnegative integer.");
                EditReviewedAccount(a => {
                    if (body is JsonObject fields && fields.TryGetPropertyValue("expected", out var before))
                    {
                        var current = View();
                        if (before is not JsonValue n || !n.TryGetValue<long>(out var expected) ||
                            (current.HandCount(uid) ?? current.HeldStack(uid)) != expected)
                            throw new InventoryException("The item count changed. Review the updated count.");
                    }
                    if (count == null) a.Manual.Counts.Remove(uid); else a.Manual.Counts[uid] = new(J.N(count), J.Now);
                }); break;
            case "inventory/keep":
                var keepUid = Uid();
                if (keepUid.Length is 0 or > 1024 || string.IsNullOrWhiteSpace(keepUid) ||
                    J.Get(body, "minimum") is not JsonValue minimum || !minimum.TryGetValue<int>(out var keep) || keep < 0)
                    throw new InventoryException("Enter a whole number of copies to keep, zero or greater.");
                lock (sync)
                {
                    if (Active == null || J.S(body, "accountKey") != Active.Key)
                        throw new InventoryException("The selected account changed. Reopen Inventory before saving.");
                    EditAccount(a => {
                        if (J.Get(body, "expected") is { } previous && (previous is not JsonValue number || !number.TryGetValue<int>(out var saved) ||
                            saved != a.Manual.KeepCopies.GetValueOrDefault(keepUid)))
                            throw new InventoryException("The personal minimum changed. Reopen the editor to see its current value.");
                        if (keep == 0) a.Manual.KeepCopies.Remove(keepUid); else a.Manual.KeepCopies[keepUid] = keep;
                    });
                }
                break;
            case "manual/mastered": var masteredUid = Uid(); EditReviewedAccount(a => { if (J.B(J.Get(body, "mastered"))) a.Manual.Mastered[masteredUid] = J.Now; else a.Manual.Mastered.Remove(masteredUid); }); break;
            case "manual/pin": var pinUid = Uid(); EditReviewedAccount(a => { a.Manual.Pinned.Remove(pinUid); if (J.B(J.Get(body, "pinned"))) a.Manual.Pinned.Add(pinUid); }); break;
            case "manual/task":
                var taskUid = Uid(); if (new FarmingPlanner(View()).Thing(taskUid) == null) throw new InventoryException("This item cannot be added to the farming board.");
                var target = J.Get(body, "target"); if (target != null && J.N(target, -1) < 1) throw new InventoryException("Target must be a positive integer.");
                EditReviewedAccount(a => { var existing = a.Manual.Tasks.FirstOrDefault(t => t.Uid == taskUid);
                    if (existing == null && J.Get(body, "onBoard") == null)
                        throw new InventoryException("This goal is no longer on the farming board.");
                    var wanted = J.Get(body, "onBoard") == null ? existing != null : J.B(J.Get(body, "onBoard"));
                    var updated = new FarmingTask(taskUid, body is JsonObject obj && obj.ContainsKey("target") ? target == null ? null : J.N(target) : existing?.Target, existing?.Added ?? J.Now);
                    if (!wanted) a.Manual.Tasks.RemoveAll(t => t.Uid == taskUid); else if (existing == null) a.Manual.Tasks.Add(updated); else a.Manual.Tasks[a.Manual.Tasks.IndexOf(existing)] = updated; }); break;
            case "tasks/clear":
                lock (sync)
                {
                    if (Active == null || J.S(body, "accountKey") != Active.Key)
                        throw new InventoryException("The selected account changed. Review its finished goals first.");
                    var board = new FarmingPlanner(View()).Board();
                    if (J.S(body, "sig") != J.S(board, "sig"))
                        throw new InventoryException("The farming board changed. Review its finished goals again.");
                    var done = J.A(board, "tasks").Where(t => J.S(t, "state") == "done").Select(t => J.S(t, "uid")).ToHashSet();
                    if (done.Count > 0) EditAccount(a => a.Manual.Tasks.RemoveAll(t => done.Contains(t.Uid)));
                    return J.Node(new { removed = done.Count });
                }
            case "data/reload": await Reload(cancellation, true); if (Catalog.LoadedAt == null) throw new InventoryException(DataError ?? "Catalog is unavailable."); break;
            case "window/show":
                var shown = Desktop && ShowRequested != null;
                if (shown) ShowRequested?.Invoke();
                return J.Node(new { ok = true, shown });
            case "quit": QuitRequested?.Invoke(); break;
            case "update/restart":
                if (!Desktop || Offline || QuitRequested == null) throw new InventoryException("Desktop update unavailable.");
                Updates.RequestRestart(J.S(body, "version") ?? "");
                QuitRequested.Invoke();
                break;
            default: throw new NotSupportedException("This service is not attached: " + path);
        }
        return J.Node(new { ok = true });
    }
    private JsonNode ImportInventory(JsonNode body, string accountId, CancellationToken cancellation, WatchedExport? export = null)
    {
        var snapshot = InventoryParser.Parse(JsonSerializer.SerializeToUtf8Bytes(body), accountId, complete: false);
        var payload = body["InventoryJson"] ?? body;
        if (payload is JsonValue val && val.TryGetValue<string>(out var raw)) payload = JsonNode.Parse(raw)!;
        var complete = new[] { "MiscItems", "Suits", "Recipes", "XPInfo" }.All(k => payload[k] is JsonArray);
        snapshot = snapshot with { Complete = complete, Provider = "imported file", Warnings = complete ? snapshot.Warnings.Where(w => !w.StartsWith("Partial observation", StringComparison.Ordinal)).ToArray() : snapshot.Warnings };
        var result = CommitInventory(snapshot, cancellation, export);
        FarmingInventoryObserved(snapshot, result);
        if (result.Recorded) Event(result.Reason, result.Promoted ? "info" : "error");
        return J.Node(new { ok = true, promoted = result.Promoted, message = result.Reason });
    }
    private async Task RefreshProfile(CancellationToken cancellation, JsonNode? request = null)
    {
        if (Offline) throw new InventoryException("Offline mode is enabled.");
        string key, id; lock (sync) {
            if (request is JsonObject fields && fields.ContainsKey("accountKey") && J.S(fields, "accountKey") != Active?.Key)
                throw new InventoryException("The selected account changed. Review the action again.");
            key = Active?.Key ?? throw new InventoryException("Add an account first."); id = Active?.Id ?? throw new InventoryException("Enter an account ID first."); }
        await profileGate.WaitAsync(cancellation);
        try
        {
            if (DateTimeOffset.UtcNow < nextProfile) throw new InventoryException("Please wait before requesting another public profile.");
            nextProfile = DateTimeOffset.UtcNow.AddSeconds(300);
            store.Write("profile-request-after", nextProfile);
            var host = J.S(GetSettings(), "platform") switch { "ps4" => "api-ps4", "xb1" => "api-xb1", "swi" => "api-swi", _ => "api" };
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation); timeout.CancelAfter(TimeSpan.FromSeconds(20)); cancellation = timeout.Token;
            using var response = await profileClient.GetAsync($"https://{host}.warframe.com/cdn/getProfileViewingData.php?playerId={Uri.EscapeDataString(id)}", HttpCompletionOption.ResponseHeadersRead, cancellation);
            var retry = response.Headers.RetryAfter;
            var retryAt = retry?.Date ?? (retry?.Delta is { } delay ? DateTimeOffset.UtcNow.AddSeconds(Math.Clamp(delay.TotalSeconds, 0, (DateTimeOffset.MaxValue - DateTimeOffset.UtcNow).TotalSeconds - 1)) : (DateTimeOffset?)null);
            if (retryAt > nextProfile) { nextProfile = retryAt.Value; store.Write("profile-request-after", nextProfile); }
            if (!response.IsSuccessStatusCode) throw new InventoryException("Profile service refused the request. Wait before retrying, or import a saved profile.");
            var parsed = StateStore.ParseProfile(JsonNode.Parse(await LimitedRead.Bytes(await response.Content.ReadAsStreamAsync(cancellation), InventoryParser.MaxBytes, cancellation)) ?? throw new InventoryException("Profile service returned no data."));
            if (parsed.Id != null && parsed.Id != id) throw new InventoryException("Profile service returned another account.");
            lock (sync)
            {
                var next = JsonSerializer.Deserialize<RegistryState>(JsonSerializer.Serialize(registry, J.Options), J.Options)!; var account = next.Accounts.FirstOrDefault(a => a.Key == key && a.Id == id);
                if (account != null) { account.Profile = parsed with { Source = "DE profile" }; account.Name = parsed.Name ?? account.Name; account.ProfileError = null; SaveRegistry(next); }
            }
        }
        finally { profileGate.Release(); }
    }
    private static int ParseCount(string value, int fallback) => value.Length == 0 ? fallback : int.TryParse(value, out var count) && count >= 0 ? count : throw new InventoryException("Riven count must be a nonnegative integer.");
    private static async Task Drain(Task? worker)
    {
        if (worker == null) return;
        try { await worker; }
        catch (OperationCanceledException) { }
        catch (Exception e) when (NativeEngineFailure(e))
        {
            System.Diagnostics.Trace.TraceWarning("Native component unavailable at shutdown: {0}", e.GetType().Name);
        }
    }

    private static bool NativeEngineFailure(Exception error) => error is DllNotFoundException or
        EntryPointNotFoundException or BadImageFormatException ||
        error is TypeInitializationException { InnerException: { } inner } && NativeEngineFailure(inner);

    public async ValueTask DisposeAsync()
    {
        lock (sync) { farmingMission = null; farmingRevision++; rewardSampleSession = null; }
        stop.Cancel();
        // Wait for producers before reading their last scheduled tasks. A failed
        // native read must not stop disposal or block an update that repairs it.
        await Drain(background);
        await Drain(updateChecks);
        await Drain(gameLoop);
        await Drain(kimWatcher);
        await Drain(automaticProfile);
        await Drain(memoryScan);
        await Drain(automaticOcr);
        lock (sync) ClearOpeningPicks();
        foreach (var market in platformMarkets.Values) await market.DisposeAsync();
        Ocr.Dispose(); Art.Dispose(); cache.Dispose(); profileClient.Dispose(); stop.Dispose(); reload.Dispose(); profileGate.Dispose();
    }
}
