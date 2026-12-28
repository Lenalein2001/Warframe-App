using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace WarframeCompanion.Services;

public sealed record LogSignal(string Kind, string? Value = null, string? Id = null, int? Rank = null, int? RankMax = null, double? Time = null, bool Sure = false, bool Historical = false, bool NameNotice = false, bool CatchUp = false);
public sealed class GameLog
{
    public string? Path { get; private set; }
    public bool Active { get; private set; }
    public string? Player { get; private set; }
    public string? AccountId { get; private set; }
    public double? Scale { get; private set; }
    private long offset;
    private string pending = "";
    private (ulong Device, ulong File) identity;
    private long historicalUntil;
    private DateTimeOffset? logStarted;
    private double? loginTime;
    internal bool LoginMatchesProcess(DateTimeOffset? processStart) =>
        Player != null && processStart.HasValue && loginTime >= processStart.Value.ToUnixTimeMilliseconds() / 1000.0;
    private readonly Decoder decoder = Encoding.UTF8.GetDecoder();
    private bool skipPartialLine;
    private bool pendingHistorical;
    private bool rewardOpen;
    private string? lastOpenedPath;
    private string? restartPath;
    private bool skipOldHistory;
    private bool restartedLog;
    internal bool ReadingRestartHistory => restartedLog && offset < historicalUntil;
    private readonly byte[] tail = new byte[64];
    private int tailLength;
    private (string Path, DateTime Modified, long Length)? configStamp;
    public event Action<LogSignal>? Signal;
    public event Action? Reset;
    public static string StripGlyphs(string text) => new(text.Where(c => c is < '\ue000' or > '\uf8ff').ToArray());
    public static string? PlayerName(string? text) => text == null ? null : StripGlyphs(text).Trim();
    public static IEnumerable<LogSignal> Candidates(string line, string? player)
    {
        var playerName = string.IsNullOrWhiteSpace(player) ? null : StripGlyphs(player);
        var named = !string.IsNullOrEmpty(playerName) && line.Contains(playerName, StringComparison.Ordinal)
            && Regex.IsMatch(line, @"(?<![\p{L}\p{N}_])" + Regex.Escape(playerName) + @"(?![\p{L}\p{N}_])");
        var ownReward = line.Contains("VoidProjections: Sending reward info from", StringComparison.Ordinal) && line.Contains("to host!", StringComparison.Ordinal);
        if (!named && !ownReward) yield break;
        var ids = Regex.Matches(line, @"(?<![0-9a-f])[0-9a-f]{24}(?![0-9a-f])").Select(m => m.Value).Where(id => id.Any(c => c != '0')).ToArray();
        foreach (var id in ids)
            yield return new("candidate", ownReward ? "Local client sent relic reward information to the host." : "Game log names the local player alongside this account ID.", id, Sure: ownReward && ids.Length == 1);
    }
    public static IEnumerable<LogSignal> Parse(string line)
    {
        var name = Regex.Match(line, @"(?:Sys \[Info\]: Logged in (\S+)\s*$|Logged in (\S+) \(|Player name changed to (\S+))");
        var id = Regex.Match(line, @"(?:AccountId:\s*|Logged in \S+ \()([0-9a-f]{24})\b");
        if (name.Success) yield return new("login", StripGlyphs(name.Groups.Cast<Group>().Skip(1).First(g => g.Success).Value), id.Success ? id.Groups[1].Value : null, NameNotice: name.Groups[3].Success);
        else if (id.Success) yield return new("identity", Id: id.Groups[1].Value);
        var badge = Regex.Match(line, @"OnMasteryIconReady1\(Loaded:[^)]*?/Rank(\d+)(?:to(\d+))?_");
        if (badge.Success && int.TryParse(badge.Groups[1].Value, out var rank) && (!badge.Groups[2].Success || int.TryParse(badge.Groups[2].Value, out _)))
            yield return new("badge", Rank: rank, RankMax: badge.Groups[2].Success ? int.Parse(badge.Groups[2].Value, CultureInfo.InvariantCulture) : null);
        if (line.Contains("OpenVoidProjectionRewardScreen", StringComparison.Ordinal)) yield return new("rewards", "open");
        else if (line.Contains("ProjectionRewardChoice.lua: Got rewards", StringComparison.Ordinal)) yield return new("rewards", "ready");
        else if (line.Contains("ProjectionRewardChoice.lua: Pause countdown done", StringComparison.Ordinal) || line.Contains("VoidProjections: GetVoidProjectionRewards", StringComparison.Ordinal)) yield return new("rewards");
        if (line.Contains("Relic reward screen shut down", StringComparison.Ordinal)) yield return new("rewards-closed");
        if (line.Contains("Inventory updated", StringComparison.OrdinalIgnoreCase)) yield return new("sync", "inventory");
        else if (new[] { "MissionSucceeded", "MissionFailed", "EndOfMatch.lua: Mission Succeeded", "EndOfMatch.lua: Mission Failed", "ExitLevel" }
            .Any(s => line.Contains(s, StringComparison.OrdinalIgnoreCase))) yield return new("sync", line.Contains("ExitLevel", StringComparison.OrdinalIgnoreCase) ? "exit" : null);
        if (line.Contains("RollDuviriOffers", StringComparison.Ordinal) || line.Contains("Cave selection for category:", StringComparison.Ordinal))
        {
            if (line.Contains("Generating new Duviri offers", StringComparison.Ordinal)) yield return new("duviri-start");
            if (line.Contains("Using cached duviri offers", StringComparison.OrdinalIgnoreCase)) yield return new("duviri-cached");
            var offer = Regex.Match(line, @"(/Lotus/\S+) generated as an (owned|unowned) Cave selection for category:\s*(\d+)");
            if (offer.Success && int.TryParse(offer.Groups[3].Value, out var category)) yield return new("duviri-item", offer.Groups[1].Value, offer.Groups[2].Value, category);
            if (line.Contains("Duviri Seed:", StringComparison.Ordinal)) yield return new("duviri-done");
        }
    }
    public static string? Discover()
    {
        if (OperatingSystem.IsWindows()) { var p = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Warframe", "EE.log"); return File.Exists(p) ? p : null; }
        return ProtonPaths.FindLog(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Environment.GetEnvironmentVariable("STEAM_COMPAT_DATA_PATH"));
    }
    internal void ProcessChanged(bool running)
    {
        restartPath = running ? lastOpenedPath : null;
        skipOldHistory = true;
        restartedLog = false;
        Player = null;
        AccountId = null;
        loginTime = null;
        logStarted = null;
        rewardOpen = false;
        decoder.Reset();
        pending = "";
        pendingHistorical = false;
        skipPartialLine = tailLength > 0 && tail[tailLength - 1] != '\n';
    }

    public void Poll(string? configured, bool deferReplacement = false) =>
        PollPath(string.IsNullOrWhiteSpace(configured) ? Discover() : configured, deferReplacement);

    // A length change is only a wake-up hint. PollPath still owns the
    // cursor, checks file identity and discards stale session history.
    internal bool LengthChanged()
    {
        if (!Active || Path == null) return false;
        try
        {
            var file = new FileInfo(Path);
            return file.Exists && file.Length != offset;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    internal void PollPath(string? path, bool deferReplacement)
    {
        Active = false;
        if (path == null || !File.Exists(path))
        {
            if (Path != null) { Path = null; Player = null; AccountId = null; Scale = null; configStamp = null; Reset?.Invoke(); }
            return;
        }
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var fileIdentity = NativeEngine.FileIdentity(stream.SafeFileHandle);
        var length = stream.Length;
        var replacement = length < offset || fileIdentity != identity;
        if ((restartPath == path || (deferReplacement && lastOpenedPath == path && length != offset)) &&
            !replacement && tailLength > 0)
        {
            // The restarted game can truncate and regrow the same file between polls.
            Span<byte> previous = stackalloc byte[tail.Length];
            stream.Position = offset - tailLength;
            stream.ReadExactly(previous[..tailLength]);
            replacement = !previous[..tailLength].SequenceEqual(tail.AsSpan(0, tailLength));
        }
        // A new log can arrive one poll before its process is visible. Leave its
        // first login and mission in the file until they can be bound to that process.
        if (deferReplacement && replacement && lastOpenedPath == path) return;
        if (path != Path || replacement)
        {
            restartedLog = restartPath == path && replacement;
            restartPath = null;
            Path = lastOpenedPath = path;
            identity = fileIdentity;
            offset = Math.Max(0, length - 64 * 1024 * 1024);
            historicalUntil = length;
            pending = ""; pendingHistorical = false; Player = null; AccountId = null; logStarted = null;
            decoder.Reset(); skipPartialLine = offset > 0; tailLength = 0; rewardOpen = false;
            Reset?.Invoke();
        }
        else if (skipOldHistory && offset < historicalUntil)
        {
            offset = Math.Min(length, historicalUntil);
            // Never finish a line or replay a login left behind by the old process.
            if (offset > 0) { stream.Position = offset - 1; skipPartialLine = stream.ReadByte() != '\n'; }
            tailLength = 0;
        }
        skipOldHistory = false;
        var historical = offset < historicalUntil;
        stream.Seek(offset, SeekOrigin.Begin);
        // Do not mix historical and newly appended events in one batch.
        var available = (historical ? Math.Min(historicalUntil, stream.Length) : stream.Length) - offset;
        var bytes = new byte[(int)Math.Max(0, Math.Min(8 * 1024 * 1024, available))]; var count = stream.Read(bytes); offset += count;
        if (count > 0)
        {
            var added = Math.Min(tail.Length, count);
            var retained = Math.Min(tailLength, tail.Length - added);
            tail.AsSpan(tailLength - retained, retained).CopyTo(tail);
            bytes.AsSpan(count - added, added).CopyTo(tail.AsSpan(retained));
            tailLength = retained + added;
        }
        var chars = new char[Encoding.UTF8.GetMaxCharCount(count)];
        var decoded = decoder.GetChars(bytes, 0, count, chars, 0, false);
        var lines = (pending + new string(chars, 0, decoded)).Split('\n'); pending = "";
        for (var index = 0; index < lines.Length - 1; index++)
        {
            var line = lines[index];
            // A pre-existing line remains historical even if its newline arrives later.
            var lineHistorical = historical || (index == 0 && pendingHistorical);
            if (skipPartialLine) { skipPartialLine = false; continue; }
            if (line.Length > 65536) continue;
            var header = Regex.Match(line, @"\[UTC:\s*(.*?)\]");
            if (header.Success && DateTimeOffset.TryParseExact(Regex.Replace(header.Groups[1].Value, @"\s+", " "), ["ddd MMM d HH:mm:ss yyyy", "ddd MMM dd HH:mm:ss yyyy"], CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var began)) logStarted = began;
            var prefix = Regex.Match(line, @"^\s*(\d+(?:\.\d+)?)");
            double? time = lineHistorical ? null : J.Now;
            if (logStarted != null && prefix.Success && double.TryParse(prefix.Value, CultureInfo.InvariantCulture, out var elapsed))
            {
                var candidateTime = logStarted.Value.ToUnixTimeMilliseconds() / 1000.0 + elapsed;
                if (double.IsFinite(candidateTime) && candidateTime >= 0 && candidateTime <= DateTimeOffset.MaxValue.ToUnixTimeSeconds()) time = candidateTime;
            }
            foreach (var signal in Parse(line.TrimEnd('\r')))
            {
                if (!lineHistorical && signal.Kind == "rewards") { if (rewardOpen && signal.Value == null) continue; rewardOpen = true; }
                if (!lineHistorical && signal.Kind == "rewards-closed") rewardOpen = false;
                if (signal.Kind == "login")
                {
                    // For timestamp-free history the file's creation is a conservative
                    // lower bound. Its last write might belong to a different session.
                    var earliest = time ?? (logStarted ?? File.GetCreationTimeUtc(stream.SafeFileHandle)).ToUnixTimeMilliseconds() / 1000.0;
                    loginTime = Math.Min(earliest, J.Now);
                    if (!signal.NameNotice || signal.Id != null || !string.Equals(Player, signal.Value, StringComparison.OrdinalIgnoreCase))
                        AccountId = signal.Id;
                    Player = signal.Value;
                    if (!lineHistorical) restartPath = null;
                }
                if (signal.Kind == "identity") AccountId = signal.Id;
                // Only login and inventory events from a verified replacement log catch up.
                // Existing reward screens and signals from the initial attachment stay historical.
                var replay = lineHistorical && !(restartedLog && signal.Kind is ("login" or "sync"));
                if (!replay || signal.Kind is "login" or "identity" or "badge" || signal.Kind.StartsWith("duviri-", StringComparison.Ordinal)) Signal?.Invoke(signal with { Time = time, Historical = replay, CatchUp = lineHistorical && !replay });
            }
            foreach (var candidate in Candidates(line, Player)) Signal?.Invoke(candidate with { Time = time, Historical = lineHistorical });
        }
        if (count > 0)
            pendingHistorical = bytes[count - 1] != '\n' && (historical || (pendingHistorical && lines.Length == 1));
        if (lines[^1].Length > 65536) skipPartialLine = true;
        if (!skipPartialLine) pending = lines[^1];
        Active = true;
        var cfg = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(path)!, "EE.cfg");
        var configInfo = new FileInfo(cfg);
        if (!configInfo.Exists) { configStamp = null; Scale = null; }
        else if (configInfo.Length < 2 * 1024 * 1024)
        {
            var stamp = (cfg, configInfo.LastWriteTimeUtc, configInfo.Length);
            if (configStamp == stamp) return;
            using var file = new FileStream(cfg, FileMode.Open, FileAccess.Read, FileShare.ReadWrite); using var reader = new StreamReader(file);
            var match = Regex.Match(reader.ReadToEnd(), @"Flash\.FlashDrawScale\s*=\s*([0-9.]+)");
            Scale = match.Success && double.TryParse(match.Groups[1].Value, CultureInfo.InvariantCulture, out var scale) && scale is >= .3 and <= 2 ? scale : null;
            configStamp = stamp;
        }
    }
}
