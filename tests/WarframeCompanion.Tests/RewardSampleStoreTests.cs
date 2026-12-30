using System.Security.Cryptography;
using System.Text.Json.Nodes;
using SkiaSharp;
using WarframeCompanion.Services;

internal static class RewardSampleStoreTests
{
    public static void Register(Action<string, Action> test)
    {
        test("Reward samples reject obscured or unknown window bounds on either monitor", () =>
        {
            foreach (var x in new[] { -1920, 0 })
            {
                var game = SKRectI.Create(x, 0, 1920, 1080);
                Check(!ScreenCapture.ClearForSampling(game, SKRectI.Create(x + 750, 430, 60, 30)), "Covered label accepted");
                Check(!ScreenCapture.ClearForSampling(game, SKRectI.Create(x - 9, 0, 10, 10)), "One-pixel overlap accepted");
                Check(!ScreenCapture.ClearForSampling(game, null), "Unknown bounds accepted");
                Check(ScreenCapture.ClearForSampling(game, SKRectI.Create(x + 1920, 0, 600, 400)), "Adjacent window blocked sampling");
            }
        });
        test("Reward history keeps independent snapshots and account prices across the 300-screen limit", () => Run(root =>
        {
            var store = new StateStore(Path.Combine(root, "fixture.db"));
            const string key = "reward-history";
            var history = new RewardHistory(store);
            JsonNode Screen(string screenId, int price) => J.Node(new
            {
                screenId, t = 500, items = new[] { new { uid = "part", name = "Prime Part", price } }
            });
            history.Record(Screen("same", 11), "first");
            history.Record(Screen("same", 23), "second");
            var previous = history.Entries;
            history.Record(Screen("same", 40), "first");
            long Price(JsonNode? screen) => J.N(J.A(screen, "drops").Single(), "price");
            Check(Price(previous[0]) == 11 && Price(history.Screen("second", "same")) == 23,
                "A price refresh changed an old snapshot or another account");
            history.Entries.Clear();
            var reloaded = new RewardHistory(store);
            Check(history.Entries.Count == 2 && Price(reloaded.Screen("first", "same")) == 40,
                "Snapshot mutation changed the history or price update was lost");
            var full = Enumerable.Range(0, 300).Select(i => new { id = "id" + i, account = "first", t = 600 + i, drops = new[] { new { uid = "part", price = i } } }).ToArray();
            store.Write(key, full);
            history = new RewardHistory(store);
            history.Record(Screen("newest", 77), "first");
            history.Record(Screen("id1", 42), "first");
            reloaded = new RewardHistory(store);
            Check(reloaded.Entries.Count == 300 && reloaded.Screen("first", "id0") == null &&
                Price(reloaded.Screen("first", "id1")) == 42 && Price(reloaded.Screen("first", "newest")) == 77,
                "History did not evict only the oldest row and refresh the matching screen");
            Check(reloaded.Offers("first", "account", 900) == null,
                "Delayed inventory sync used offers from a pruned interval");
        }));
        test("The hard history limit keeps the oldest uncertain reward out of automatic matching", () => Run(root =>
        {
            var store = new StateStore(Path.Combine(root, "fixture.db"));
            var now = Math.Floor(J.Now);
            var oldest = now - 2048;
            store.Write("reward-history", Enumerable.Range(0, 2048).Select(i => new
            {
                id = "run" + i, account = "first", t = oldest + i, drops = new[] { new { uid = "/Part" } }
            }).ToArray());
            var window = new RewardHistory(store).Offers("first", "account", now);
            Check(window != null && window.After == oldest && window.Screens.Length == 2047,
                "A sync could claim an item from outside the retained history");
        }));
        test("A busy day keeps more than 300 reward screens and expires each at the rolling cutoff", () => Run(root =>
        {
            var store = new StateStore(Path.Combine(root, "fixture.db"));
            var now = Math.Floor(J.Now);
            var cutoff = now - 86400;
            store.Write("reward-history", Enumerable.Range(0, 300).Select(i => new
            {
                id = "day" + i, account = "first", t = cutoff + i + 30, drops = new[] { new { uid = "/Part" } }
            }).ToArray());
            var history = new RewardHistory(store);
            history.Record(J.Node(new { t = now, screenId = "new", items = new[] { new { uid = "/Part" } } }), "first");
            history = new RewardHistory(store);
            Check(J.N(history.LastDay("first", now + 30), "screens") == 301 &&
                J.N(history.LastDay("first", now + 31), "screens") == 300 &&
                J.A(history.Read("first", cutoff + 31, now + 31), "entries").Count() == 300,
                "The old screen limit or day boundary dropped a recent reward");
        }));
        test("PNG counting sees files added or moved between calls and ignores unfinished samples", () => Run(root =>
        {
            var directory = Directory.CreateDirectory(Path.Combine(root, "ocr-reward-names")).FullName;
            var target = Path.Combine(directory, "test.png");
            File.WriteAllText(target, "synthetic");
            File.WriteAllText(target + ".tmp", "unfinished");
            File.WriteAllText(Path.Combine(directory, "other.PNG"), "synthetic");
            var expected = Directory.EnumerateFileSystemEntries(directory, "*.png").Count();
            Check(RewardSampleStore.Count(root, true) == expected, "Sample count differs from the folder");
            File.Move(target, Path.Combine(root, "moved.png"));
            Check(RewardSampleStore.Count(root, true) == expected - 1, "The removed sample still counts toward the limit");
        }));
        test("Reward name crops exclude player rows, deduplicate and honor cancellation and limits", () => Run(root =>
        {
            using var frame = new SKBitmap(1920, 1080, SKColorType.Bgra8888, SKAlphaType.Opaque);
            frame.Erase(SKColors.Red);
            bool Save(Func<bool>? current = null) => RewardSampleStore.Save(root, frame, 2, 1, current, namesOnly: true);
            Check(!Save(), "Saved uniform labels");
            for (var y = 408; y < 462; y++)
                for (var x = 718; x < 1202; x++)
                    frame.SetPixel(x, y, (x % 6 < 3) ? SKColors.Black : x < 960 ? SKColors.Gold : SKColors.White);
            Check(!Save(() => false), "Saved cancelled crops");
            Check(Save(), "Missing name crops");
            var directory = Path.Combine(root, "ocr-reward-names");
            var files = Directory.GetFiles(directory);
            Check(files.Length == 2 && Samples(root).Length == 0, "Crops mixed with full samples");
            foreach (var file in files)
            {
                using var crop = SKBitmap.Decode(file);
                Check(crop.Width == 242 && crop.Height == 54, "Unexpected crop dimensions");
                Check(!crop.Pixels.Contains(SKColors.Red), "Non-label pixels leaked");
            }
            frame.SetPixel(900, 507, SKColors.Blue);
            Check(!Save(), "Player row changed the crop hash");
            for (var i = 2; i < 200; i++)
                File.WriteAllText(Path.Combine(directory, i + ".png"), "placeholder");
            frame.SetPixel(900, 435, SKColors.Blue);
            Check(Save() && RewardSampleStore.Count(root, namesOnly: true) == 201 && files.All(File.Exists),
                "Could not continue collecting from the previous 200-crop limit");
            for (var i = 201; i < RewardSampleStore.NameLimit - 1; i++)
                File.WriteAllText(Path.Combine(directory, i + ".png"), "placeholder");
            frame.SetPixel(900, 435, SKColors.Green);
            frame.SetPixel(1100, 435, SKColors.Blue);
            Check(Save() && Directory.GetFiles(directory).Length == RewardSampleStore.NameLimit && !Save(),
                "A multi-card save exceeded the crop limit");
        }));
        test("Reward sample blacks out every pixel outside the reward band", () => Run(root =>
        {
            using var frame = new SKBitmap(1000, 600, SKColorType.Bgra8888, SKAlphaType.Opaque);
            frame.Erase(SKColors.Red);
            // GDI may leave zero alpha bytes even while the frame is declared opaque.
            System.Runtime.InteropServices.Marshal.WriteInt32(frame.GetPixels(), 220 * frame.RowBytes + 500 * 4, 0x0000ff00);
            Check(RewardSampleStore.Save(root, frame, 4, 1), "Could not save sample");
            var file = Samples(root).Single();
            using var replay = ScreenCapture.ReadSaved(file);
            Check(replay.Bitmap.Width == 1000 && replay.Bitmap.Height == 600, "Screen dimensions changed");
            for (var y = 0; y < 600; y++)
                for (var x = 0; x < 1000; x++)
                {
                    var expected = x >= 16 && x < 984 && y >= 149 && y < 287
                        ? x == 500 && y == 220 ? SKColors.Lime : SKColors.Red
                        : SKColors.Black;
                    if (replay.Bitmap.GetPixel(x, y) != expected)
                        throw new Exception($"Unexpected pixel at {x},{y}");
                }
            Check(frame.GetPixel(0, 0) == SKColors.Red, "Source capture was modified");
            var hash = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
            Check(Path.GetFileName(file) == hash + ".png", "Filename does not match redacted image hash");
        }));
        test("Reward sample preserves rarity layout for saved-image replay", () => Run(root =>
        {
            using var frame = new SKBitmap(1920, 1080, SKColorType.Bgra8888, SKAlphaType.Opaque);
            for (var cards = 1; cards <= 4; cards++)
            {
                frame.Erase(SKColors.Black);
                var left = 960 - cards * 242 / 2;
                for (var slot = 0; slot < cards; slot++)
                    for (var y = 476; y <= 479; y++)
                        for (var x = left + slot * 242 + 5; x < left + (slot + 1) * 242 - 5; x++)
                            frame.SetPixel(x, y, new SKColor(110, 110, 110));
                var layout = NativeEngine.Layout(frame, 1);
                Check(layout?.Cards == cards, "Invalid synthetic reward layout");
                var before = Samples(root);
                Check(RewardSampleStore.Save(root, frame, cards, 1), "Could not save layout");
                using var replay = ScreenCapture.ReadSaved(Samples(root).Except(before).Single());
                Check(NativeEngine.Layout(replay.Bitmap, 1) == layout, "Replay layout differs");
            }
        }));
        test("Reward samples deduplicate redacted pixels and stop at 20 files", () => Run(root =>
        {
            using var frame = new SKBitmap(640, 360, SKColorType.Bgra8888, SKAlphaType.Opaque);
            Check(RewardSampleStore.Count(root) == 0, "Missing sample directory has a nonzero count");
            Check(!Directory.Exists(Path.Combine(root, "ocr-samples")), "Counting samples created a directory");
            frame.Erase(SKColors.Black);
            frame.SetPixel(320, 130, SKColors.Red);
            Check(!RewardSampleStore.Save(root, frame, 2, .5, () => false) && Samples(root).Length == 0,
                "A cancelled sample left an image or temporary file");
            Check(RewardSampleStore.Save(root, frame, 2, .5), "Could not save first sample");
            var first = Samples(root).Single();
            var initial = File.ReadAllBytes(first);
            frame.SetPixel(0, 0, SKColors.Blue);
            Check(!RewardSampleStore.Save(root, frame, 2, .5), "Outside pixels changed the deduplication hash");
            for (var i = 1; i < 20; i++)
            {
                frame.SetPixel(320, 130, new SKColor((byte)i, 120, 80));
                Check(RewardSampleStore.Save(root, frame, 2, .5), $"Could not save distinct sample {i}");
            }
            frame.SetPixel(320, 130, SKColors.White);
            Check(!RewardSampleStore.Save(root, frame, 2, .5), "Exceeded sample limit");
            Check(Samples(root).Length == 20, "Incorrect sample count");
            Check(RewardSampleStore.Count(root) == RewardSampleStore.Limit, "Displayed sample count differs");
            Check(initial.SequenceEqual(File.ReadAllBytes(first)), "Previously saved sample was replaced");
        }));
        test("Reward samples reject invalid geometry and inaccessible destinations", () => Run(root =>
        {
            using var frame = new SKBitmap(640, 360, SKColorType.Bgra8888, SKAlphaType.Opaque);
            using var empty = new SKBitmap();
            using var extremelyWide = new SKBitmap(8193, 2, SKColorType.Bgra8888, SKAlphaType.Opaque);
            Check(!RewardSampleStore.Save(root, empty, 1, .5), "Empty bitmap accepted");
            Check(!RewardSampleStore.Save(root, extremelyWide, 1, .5), "Excessive width accepted");
            Check(!RewardSampleStore.Save(root, frame, 0, .5), "Missing cards accepted");
            Check(!RewardSampleStore.Save(root, frame, 5, .5), "Too many cards accepted");
            Check(!RewardSampleStore.Save(root, frame, 1, double.NaN), "NaN scale accepted");
            Check(!RewardSampleStore.Save(root, frame, 1, double.PositiveInfinity), "Infinite scale accepted");
            Check(!RewardSampleStore.Save(root, frame, 4, 6), "Out-of-bounds band accepted");
            Check(!Directory.Exists(Path.Combine(root, "ocr-samples")), "Invalid input created output directory");
            File.WriteAllText(Path.Combine(root, "ocr-samples"), "fixture");
            Check(RewardSampleStore.Count(root) == -1, "Invalid destination count succeeded");
            Check(!RewardSampleStore.Save(root, frame, 1, .5), "File destination accepted as directory");
            Check(File.ReadAllText(Path.Combine(root, "ocr-samples")) == "fixture", "Existing file changed");
        }));
    }

    private static string[] Samples(string root)
    {
        var directory = Path.Combine(root, "ocr-samples");
        if (!Directory.Exists(directory)) return [];
        var entries = Directory.GetFileSystemEntries(directory);
        Check(entries.All(path => Path.GetExtension(path) == ".png"), "Unexpected temporary file");
        return entries;
    }

    private static void Check(bool value, string message)
    {
        if (!value) throw new Exception(message);
    }

    private static void Run(Action<string> action)
    {
        var root = Path.Combine(Path.GetTempPath(), "wfc-reward-sample-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try { action(root); }
        finally { Directory.Delete(root, true); }
    }
}
