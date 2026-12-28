namespace WarframeCompanion.Services;

// Notifications wake the single game loop. File cursors and confirmed syncs remain
// authoritative when the OS combines, duplicates or drops notifications.
internal sealed class FileChangeWake : IDisposable
{
    private readonly SemaphoreSlim wake = new(0, 1);
    private readonly object gate = new();
    private FileSystemWatcher? log;
    private FileSystemWatcher? inventory;
    private int failed;
    private int inventoryChanged;
    private long lastLogWake = -200;
    private bool disposed;

    internal void Watch(string? logPath, string? inventoryPath)
    {
        if (Interlocked.Exchange(ref failed, 0) != 0)
        {
            log?.Dispose(); log = null;
            inventory?.Dispose(); inventory = null;
        }
        Configure(ref log, logPath, false);
        Configure(ref inventory, inventoryPath, true);
    }

    private void Configure(ref FileSystemWatcher? watcher, string? path, bool isInventory)
    {
        try
        {
            var full = string.IsNullOrWhiteSpace(path) ? null : Path.GetFullPath(path);
            if (watcher != null && Path.Combine(watcher.Path, watcher.Filter) == full && Directory.Exists(watcher.Path)) return;
            watcher?.Dispose();
            watcher = null;
            if (full == null || Path.GetDirectoryName(full) is not { } directory || !Directory.Exists(directory)) return;
            watcher = new(directory, Path.GetFileName(full)) {
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size
            };
            watcher.Changed += (_, _) => Signal(isInventory);
            watcher.Created += (_, _) => Signal(isInventory);
            watcher.Deleted += (_, _) => Signal(isInventory);
            watcher.Renamed += (_, _) => Signal(isInventory);
            watcher.Error += (_, _) => { Interlocked.Exchange(ref failed, 1); Signal(isInventory); };
            watcher.EnableRaisingEvents = true;
        }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            watcher?.Dispose();
            watcher = null;
        }
    }

    internal void RequestPoll() => Signal(false);

    private void Signal(bool isInventory)
    {
        if (isInventory) Interlocked.Exchange(ref inventoryChanged, 1);
        lock (gate)
        {
            if (!disposed && wake.CurrentCount == 0) wake.Release();
        }
    }

    internal bool TakeInventoryChange() => Interlocked.Exchange(ref inventoryChanged, 0) != 0;

    internal async Task Wait(TimeSpan timeout, CancellationToken token, bool revealingRewards = false,
        GameLog? rewardLog = null)
    {
        // A writer can keep EE.log open for the entire mission. In that case
        // Windows may report no change until it closes. Check just the length
        // between normal polls, without rerunning process or inventory checks.
        const int probeMs = 100;
        var deadline = Environment.TickCount64 + (long)timeout.TotalMilliseconds;
        while (true)
        {
            var remaining = Math.Max(0, deadline - Environment.TickCount64);
            if (rewardLog == null || remaining <= probeMs)
            {
                if (!await wake.WaitAsync(TimeSpan.FromMilliseconds(remaining), token)) return;
                break;
            }
            if (await wake.WaitAsync(probeMs, token) || rewardLog.LengthChanged()) break;
        }
        // Read the first log event after idle immediately. The log reader keeps
        // unfinished lines. Still give inventory writers time to finish a file.
        // Briefly coalesce less during the reveal.
        var delay = Volatile.Read(ref inventoryChanged) != 0 ? 200 :
            lastLogWake + (revealingRewards ? 60 : 200) - Environment.TickCount64;
        if (delay > 0) await Task.Delay(TimeSpan.FromMilliseconds(delay), token);
        lastLogWake = Environment.TickCount64;
        wake.Wait(0);
    }

    public void Dispose()
    {
        lock (gate) disposed = true;
        log?.Dispose();
        inventory?.Dispose();
        wake.Dispose();
    }
}
