using System.Text;
using System.Text.Json.Nodes;
using WarframeCompanion.Core;
using WarframeCompanion.Services;

public static class ServiceTests
{
    private static void Equal<T>(T expected, T actual) { if (!EqualityComparer<T>.Default.Equals(expected, actual)) throw new Exception($"Expected {expected}, got {actual}"); }
    private static JsonNode Json(string value) => JsonNode.Parse(value)!;
    public static void Register(Action<string, Action> test)
    {
        test("Relic owner hints are opt-in and ignore weak teammate name reads", () =>
        {
            Equal(false, J.B(Settings.Defaults()["reward_owner_hints"]));
            const string weak = "5\t1\t1\t1\t1\t1\t0\t5\t40\t9\t35\tAlias\n";
            Equal("", RewardOcr.SplitLabels(weak, 1, 100, 65)[0]);
            Equal("Alias", RewardOcr.SplitLabels(weak, 1, 100)[0]);
        });
        test("Lookalike numeric tags need an independent read, including letter-only misreads", () =>
        {
            foreach (var tag in new[] { "Pilot-ll", "Pilot-II", "Player_2O01", "Blaze.I0", "Pilot-11", "S0199" })
                Equal(true, RewardOcr.AmbiguousSuffix(tag));
            foreach (var tag in new[] { "Pilot-77", "Apollo", "Pilot-River", "Alder_", "" })
                Equal(false, RewardOcr.AmbiguousSuffix(tag));
            Equal("You||Snow", string.Join('|', RewardOcr.OwnerNames(
                [["River", "Pilot-ll", "Snow"], ["River", "Pilot-ll", "Snow"], ["", "Pilot-11", "Snow"]], "River")!));
            Equal("You||Snow", string.Join('|', RewardOcr.OwnerNames(
                [["River", "Pilot-11", "Snow"], ["River", "Pilot-11", "Snow"], ["", "Pilot-ll", "Snow"]], "River")!));
            Equal("You|Sky474", string.Join('|', RewardOcr.OwnerNames(
                [["River", "sky474"], ["River", "Sky474"], ["", "Sky474"]], "River")!));
        });
        test("Short and mixed numeric aliases get an independent spelling check", () =>
        {
            foreach (var tag in new[] { "Skyn", "Skyll", "SkyII", "COmet26", "C0met26", "R1der77", "Hero_01" })
                Equal(true, RewardOcr.NeedsNameCheck(tag));
            foreach (var tag in new[] { "", "Atlas417", "River", "Willow", "Silver-27" })
                Equal(false, RewardOcr.NeedsNameCheck(tag));
        });
        test("Only confirmed numeral shapes reconcile otherwise conflicting owner votes", () =>
        {
            string[] windows = ["Local", RewardOcr.RestoreDigits("Rider77", 2)];
            string[] other = ["", "R1der77"];
            Equal("You|R1der77", string.Join('|', RewardOcr.OwnerNames([windows, other], "Local")!));
            Equal(true, RewardOcr.OwnerNames([windows, other], "Rider77") == null);
            Equal(true, RewardOcr.OwnerNames([["Local", "Rider77"], other], "Local") == null);
        });
        test("Unresolved letter endings and competing digit readings never invent a teammate", () =>
        {
            foreach (var tag in new[] { "BeachlO", "SaltIOI", "Pilotl0" })
                Equal(true, RewardOcr.OwnerNames([["Local", tag], ["Local", tag]], "Local") == null);
            foreach (var tag in new[] { "Beach10", "Salt101", "Pilot-10", "Apollo", "Iris" })
                Equal("You|" + tag, string.Join('|', RewardOcr.OwnerNames(
                    [["Local", tag], ["Local", tag]], "Local")!));
            Equal("You||Snow", string.Join('|', RewardOcr.OwnerNames(
                [["", "Moon", "Snow"], ["", "Mcon", "Snow"], ["", "Mcon", "Snow"], ["", "Mcon", "Snow"]], "Player")!));
            Equal(true, RewardOcr.OwnerNames([["Local", "Willows"], ["", "Willows"], ["", "Willow8"]], "Local") == null);
            Equal(true, RewardOcr.OwnerNames([["Local", "NIght"], ["Local", "Night"]], "Local") == null);
            Equal("You|Night", string.Join('|', RewardOcr.OwnerNames(
                [["Local", "NIght"], ["", "Night"], ["", "Night"]], "Local")!));
        });
        test("Numbered aliases need stronger evidence for ambiguous endings and small capitals", () =>
        {
            string[] row = ["", "R0oks", "Sky"];
            Equal("You||Sky", string.Join('|', RewardOcr.OwnerNames([row, row], "Local")!));
            Equal("You|R0oks|Sky", string.Join('|', RewardOcr.OwnerNames([row, row, row], "Local")!));
            Equal(true, RewardOcr.NeedsNameCheck("R0oks"));
            bool[] verify = [false, true, true];
            string[] fallback = ["", "MOon88", "Sky"];
            Equal("You||Sky", string.Join('|', RewardOcr.ConfirmOwners(["You", "MOon88", "Sky"], verify, [fallback], small: true)!));
            Equal("You|MOon88|Sky", string.Join('|', RewardOcr.ConfirmOwners(
                ["You", "MOon88", "Sky"], verify, [fallback, fallback], small: true)!));
        });
        test("Competing separators, small spellings and internal zero stems veto only the affected teammate", () =>
        {
            foreach (var (candidate, competing) in new[] {
                ("Stone218", "Stone-218"), ("Stone_218", "Stone218"), ("Stone.218", "Stone218"),
                ("Stone-42", "Stove-42"), ("F0It29", "F0It29"), ("F0lt29", "F0lt29") })
            {
                string[] row = ["", candidate, "Sky"];
                Equal("You||Sky", string.Join('|', RewardOcr.OwnerNames(
                    [row, row, row, ["", competing, "Sky"]], "Local", small: true)!));
            }
        });
        test("Tiny owner labels require three consistent reads across both engines", () =>
        {
            Equal(true, RewardOcr.TinyOwnerAgrees("L0ki", 1, [["", "L0ki"], ["", "l0ki"], ["", ""], ["", "L0ki"]], 2));
            Equal(false, RewardOcr.TinyOwnerAgrees("L0ki", 1, [["", "L0ki"], ["", "L0ki"], ["L0ki", ""]], 2));
            Equal(false, RewardOcr.TinyOwnerAgrees("L0ki", 0, [[""], ["L0ki"], ["L0ki"], ["L0ki"]], 1));
            Equal(false, RewardOcr.TinyOwnerAgrees("L0ki", 0, [["L0ki"], ["L0ki"], ["L0ki"], [""]], 3));
            foreach (var other in new[] { "Loki", "L0ki!", "L0k" })
                Equal(false, RewardOcr.TinyOwnerAgrees("L0ki", 0, [["L0ki"], [other], ["L0ki"], ["L0ki"]], 2));
        });
        test("Uncertain owners need independent evidence in their own slots", () =>
        {
            bool[] verify = [false, true, true, false];
            string[] names = ["You", "Rider", "Moon", "Sky"];
            Equal("You||Moon|Sky", string.Join('|', RewardOcr.ConfirmOwners(names, verify,
                [["", "R1der", "moon", "Rider"]])!));
            Equal("You|||Sky", string.Join('|', RewardOcr.ConfirmOwners(names, verify, [])!));
            Equal(true, RewardOcr.ConfirmOwners(["You", "Moon"], [false, true], []) == null);
            Equal(true, RewardOcr.ConfirmOwners(null, verify, []) == null);
        });
        test("Owner votes skip the local slot and reject misplaced or overlapping names", () =>
        {
            var passes = new List<string[]> {
                new[] { "", "River", "Snow", "Lake" }, new[] { "", "River", "Snovv", "" }
            };
            Equal("You|River||", string.Join('|', RewardOcr.OwnerNames(passes, "Player-1")!));
            Equal(true, RewardOcr.OwnerNames(passes, "River") == null);
            passes.Add(["", "River", "Snow", "<i>"]);
            passes.Add(["", "River", "Snovv", "<i>"]);
            Equal("You|River||", string.Join('|', RewardOcr.OwnerNames(passes, "Player-1")!));
            Equal(true, RewardOcr.OwnerNames([["", "You"], ["", "you"]], "Local") == null);
            Equal(true, RewardOcr.OwnerNames([["", "Local"], ["", "Local"]], "Local") == null);
            string[] collision = ["", "River", "river", "Snow"];
            Equal("You|||Snow", string.Join('|', RewardOcr.OwnerNames([collision, collision], "Player")!));
            string[] similar = ["", "River", "R1ver", "Snow"];
            Equal("You|||Snow", string.Join('|', RewardOcr.OwnerNames([similar, similar], "Player")!));
            Equal("You|||Snow", string.Join('|', RewardOcr.OwnerNames([collision, similar], "Player")!));
            Equal("You|||Snow", string.Join('|', RewardOcr.OwnerNames(
                [collision, ["", "R1ver", "River", "Snow"]], "Player")!));
            Equal("You|River||Snow", string.Join('|', RewardOcr.OwnerNames(
                [similar, ["", "River", "", "Snow"]], "Player")!));
            Equal("You|||Snow", string.Join('|', RewardOcr.OwnerNames(
                [collision, collision, ["", "R1ver", "Rlver", "Snow"]], "Player")!));
            Equal("You||Snow", string.Join('|', RewardOcr.OwnerNames(
                [["Player", "River", "Snow"], ["Player", "River", "Snow"], ["", "R!1ver", "Sn ow"]], "Player")!));
            Equal("You||Snow", string.Join('|', RewardOcr.OwnerNames(
                [["Player", "River", "Snow"], ["Player", "River", "Snow"], ["", "River", "Snow"], ["", "R1ver", "Sno,v"]], "Player")!));
        });
        test("Only matching numeral shapes refine a confirmed owner spelling", () =>
        {
            Equal("R1ver", RewardOcr.RestoreDigits("River", 1UL << 1));
            Equal("B00m", RewardOcr.RestoreDigits("BOom", 6UL << 32));
            Equal("Flux-01", RewardOcr.RestoreDigits("Flux-Ol", (1UL << 37) | (1UL << 6)));
            Equal("Lily", RewardOcr.RestoreDigits("Lily", 15UL << 32));
            Equal("Moon", RewardOcr.RestoreDigits("Moon", 15UL));
            Equal("River", RewardOcr.RestoreDigits("River", 0));
            Equal("Rider-22", RewardOcr.RestoreDigits("Rider-22", 0b11000000));
            Equal(new string('a', 31) + '0', RewardOcr.RestoreDigits(new string('a', 31) + 'o', 1UL << 63));
            Equal(true, RewardOcr.OwnerNames([["", "River"], ["", "River"]], "R1ver") == null);
        });
        test("The last letter before a split badge stays in the owner crop", () =>
        {
            using var frame = new SkiaSharp.SKBitmap(160, 32);
            using var canvas = new SkiaSharp.SKCanvas(frame);
            using var paint = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
            canvas.Clear(SkiaSharp.SKColors.Black);
            canvas.DrawRect(54, 6, 2, 18, paint);
            canvas.DrawRect(60, 6, 6, 18, paint);
            canvas.DrawRect(70, 6, 6, 18, paint);
            Equal((59, true), RewardOcr.OwnerBadge(frame, 0, 15, 1));
        });
        test("Reward OCR keeps the multiplier and rejects conflicting or unknown quantities", () =>
        {
            const string two = "2X Forma Blueprint";
            const string one = "Forma Blueprint";
            var matcher = new RewardMatcher([one, two, "1200X Kuva"]);
            Equal(two, matcher.ExactName("2 X Forma Blueprint"));
            Equal(two, matcher.Match("ee 2 X Forma Blueprint |").Name);
            Equal("1200X Kuva", matcher.Match("1200 x Kuva").Name);
            Equal(null, matcher.Match("3 X Forma Blueprint").Name);
            Equal(null, matcher.Match("2 Forma Blueprint").Name);
            Equal(null, matcher.Match("X Forma Blueprint").Name);
            Equal(null, matcher.MatchRow([one, "2 X Forma Blueprint"]).Best.Name);
            Equal(null, new RewardMatcher([one]).Match("2 X Forma Blueprint").Name);
            Equal(one, matcher.Match(one).Name);
        });
        test("Slow Windows OCR yields to fallback and never reuses a late result", () =>
        {
            using var release = new ManualResetEventSlim();
            using var sheet = new SkiaSharp.SKBitmap(64, 32, SkiaSharp.SKColorType.Gray8, SkiaSharp.SKAlphaType.Opaque);
            sheet.Erase(SkiaSharp.SKColors.White);
            var oldPixel = new TaskCompletionSource<byte>(TaskCreationOptions.RunContinuationsAsynchronously);
            var calls = 0;
            var reader = new RewardOcr.WindowsReader((labels, _) =>
            {
                if (Interlocked.Increment(ref calls) != 1) return ["new"];
                release.Wait(TimeSpan.FromSeconds(5));
                oldPixel.SetResult(labels.GetPixel(0, 0).Red);
                return ["late"];
            });
            string[]? Read() => reader.Read(sheet, 1, default).WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
            try
            {
                Equal(true, Read() == null);
                sheet.Erase(SkiaSharp.SKColors.Black);
                Equal(true, Read() == null);
            }
            finally { release.Set(); }
            Equal((byte)255, oldPixel.Task.WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult());
            Equal(true, SpinWait.SpinUntil(() => Read() is ["new"], 2000));
            Equal(2, calls);
        });
        test("One unreadable reward keeps its slot and two gaps keep the entire fallback sheet", () =>
        {
            string[][] rows = [[], [], [], []];
            var pending = RewardOcr.PendingSlots(rows, [0, 2, 3], ["Same", null, "Same"]);
            Equal("2", string.Join(',', pending));
            Equal("Same|||Same", string.Join('|', rows.Select(r => string.Join(',', r))));
            rows = [[], [], [], []];
            Equal("0,2,3", string.Join(',', RewardOcr.PendingSlots(rows, [0, 2, 3], ["Known", "", ""])));
            Equal(true, rows.All(row => row.Length == 0));
            Equal(0, RewardOcr.PendingSlots(rows, [0, 2], ["A", "B"]).Length);
            Equal("A||B|", string.Join('|', rows.Select(r => string.Join(',', r))));
        });
        test("Reward OCR keeps empty slots, multiline text and duplicate rewards in screen order", () =>
        {
            static string Word(int y, int h, string text) => $"5\t1\t1\t1\t1\t1\t15\t{y}\t28\t{h}\t90\t{text}\n";
            var tsv = Word(8, 24, "Lavos Prime") + Word(45, 24, "Blueprint") + Word(220, 22, "Lavos Prime Blueprint");
            Equal("Lavos Prime Blueprint||Lavos Prime Blueprint|", string.Join('|', RewardOcr.SplitLabels(tsv, 4, 100)));
            Equal("||Lavos Prime Blueprint|", string.Join('|', RewardOcr.SplitLabels(tsv + Word(93, 18, "noise"), 4, 100)));
            Equal("|||", string.Join('|', RewardOcr.SplitLabels(tsv + Word(-5, 1, "bad"), 4, 100)));
        });
        test("Portable OCR reconciles partial Windows reads without assigning an adjacent slot", () =>
        {
            const string barrel = "Bronco Prime Barrel", receiver = "Bronco Prime Receiver";
            var matcher = new RewardMatcher([barrel, receiver]);
            string[][] rows = [[], [], [], []];
            string?[] exact = [barrel, null, null];
            var slots = RewardOcr.PendingSlots(rows, [0, 2, 3], exact);
            RewardOcr.ApplyPortableReads(rows, slots, exact, [[receiver], [""], [barrel]]);
            var conflict = matcher.MatchRow(rows[0]);
            Equal(null, conflict.Best.Name);
            Equal(false, conflict.NeedsCrop);
            Equal(0, rows[1].Length);
            Equal("", rows[2].Single());
            Equal(barrel, rows[3].Single());
            rows = [[], [], [], []];
            RewardOcr.ApplyPortableReads(rows, [0, 2, 3], exact, [[""], [""], [receiver]]);
            Equal(barrel, matcher.MatchRow(rows[0]).Best.Name);

            rows = [[], [], [], []];
            exact = [barrel, null, receiver];
            slots = RewardOcr.PendingSlots(rows, [0, 2, 3], exact);
            RewardOcr.ApplyPortableReads(rows, slots, exact, [[receiver]]);
            Equal(barrel, rows[0].Single());
            Equal(receiver, rows[2].Single());
            Equal(receiver, rows[3].Single());
        });
        test("Small reward retries fill nonadjacent gaps without guessing on conflict", () =>
        {
            const string barrel = "Bronco Prime Barrel", receiver = "Bronco Prime Receiver";
            var matcher = new RewardMatcher([barrel, receiver]);
            string?[] slots = [null, barrel, null, receiver];
            Equal(false, RewardOcr.MergeGapReads(slots, [0, 2], [barrel, receiver, receiver, ""], matcher));
            Equal(false, RewardOcr.MergeGapReads(slots, [0, 2], [barrel, receiver], matcher));
            Equal($"|{barrel}||{receiver}", string.Join('|', slots));
            Equal(true, RewardOcr.MergeGapReads(slots, [0, 2], ["", barrel, receiver, "Bronco Prime Barrei"], matcher));
            Equal($"{receiver}|{barrel}|{barrel}|{receiver}", string.Join('|', slots));
            string?[] solo = [null];
            Equal(false, RewardOcr.MergeGapReads(solo, [0], [barrel, "", "", receiver], matcher));
            Equal(null, solo[0]);
            Equal(true, RewardOcr.MergeGapReads(solo, [0], ["", "", barrel, barrel], matcher));
            Equal(barrel, solo[0]);
        });
        test("Reward OCR merges complete names only within the same slot and frame", () =>
        {
            const string barrel = "Bronco Prime Barrel", receiver = "Bronco Prime Receiver";
            var matcher = new RewardMatcher([barrel, receiver]);
            var slots = new string?[3];
            Equal(true, RewardOcr.MergeExact(slots, [barrel, "", "Bronco Prime Barrei"], matcher));
            Equal(barrel + "||", string.Join('|', slots));
            Equal(true, RewardOcr.MergeExact(slots, ["BroncoPrimeBarrel", receiver, barrel], matcher));
            Equal($"{barrel}|{receiver}|{barrel}", string.Join('|', slots));
            Equal(false, RewardOcr.MergeExact(slots, [receiver, "", ""], matcher));
            Equal(false, RewardOcr.MergeExact(slots, [barrel], matcher));
        });
        test("Reward OCR batches contrast passes without pooling separate cards or guessing on conflicts", () =>
        {
            const string barrel = "Bronco Prime Barrel", receiver = "Bronco Prime Receiver";
            var matcher = new RewardMatcher([barrel, receiver]);
            var rows = RewardOcr.GroupBySlot(["Bronco Prime Barrei", "", receiver,
                "Bronco Prime Barret", "", barrel, "", "", receiver], 3);
            Equal(barrel, matcher.MatchRow(rows[0]).Best.Name);
            Equal(false, matcher.MatchRow(rows[0]).NeedsCrop);
            Equal(true, matcher.MatchRow(["Bronco Prime Barrei", "Bronco Prime Barrei", ""]).NeedsCrop);
            Equal<string?>(null, matcher.MatchRow(rows[1]).Best.Name);
            Equal<string?>(null, matcher.MatchRow(rows[2]).Best.Name);
            Equal(false, matcher.MatchRow(rows[2]).NeedsCrop);
            Equal(true, matcher.MatchRow(["Bronco Prime Barrei"]).NeedsCrop);
            Equal(false, matcher.MatchRow([barrel]).NeedsCrop);
        });
        test("Reward OCR leaves ambiguous labels blank instead of choosing the longest name", () =>
        {
            string[] names = ["Bronco Prime Barrel", "Akbronco Prime Barrel", "Bronco Prime Receiver", "Bronco Prime Blueprint"];
            Equal<string?>(null, OcrReader.Match("Kbronco Prime Barrel", names).Name);
            Equal<string?>(null, OcrReader.Match("Bronco Prime", names).Name);
            Equal<string?>(null, OcrReader.Match("Bronco Prime B", names).Name);
            Equal<string?>(null, OcrReader.Match("Bronco Prime R", names).Name);
            Equal<string?>(null, OcrReader.Match("Bronco Prime Xyz", names).Name);
            Equal("Bronco Prime Barrel", OcrReader.Match("Bronco Prime Barrei", names).Name);
            Equal("Bronco Prime Barrel", OcrReader.Match("Prime X Bronco Prime Barrel", names).Name);
            Equal<string?>(null, OcrReader.Match(new string('x', 5000), names).Name);
            Equal("Akbronco Prime Barrel", OcrReader.Match("Akbronco Prime\nBarrel", names).Name);
        });
        test("Reward OCR keeps split weapon prefixes and rejects conflicting parts", () =>
        {
            var matcher = new RewardMatcher(["Bronco Prime Barrel", "Bronco Prime Receiver", "Akbronco Prime Barrel",
                "Caliban Prime Chassis Blueprint", "Caliban Prime Systems Blueprint", "Caliban Prime Blueprint"]);
            foreach (var name in new[] { "Ak Bronco", "AK-BRONCO", "A kbronco", "Ak bro nco" })
            {
                Equal(false, matcher.IsExact(name + " Prime Barrel"));
                Equal("Akbronco Prime Barrel", matcher.Match(name + " Prime Barrel").Name);
            }
            Equal("Akbronco Prime Barrel", matcher.Match("Ak Bronco Prime Barrei").Name);
            Equal("Akbronco Prime Barrel", matcher.Match("art Ak Bronco Prime Barrel").Name);
            Equal<string?>(null, matcher.Match("Akbronco Prime Receiver").Name);
            Equal<string?>(null, matcher.Match("Ak Bronco Prime Receiver").Name);
            Equal<string?>(null, matcher.MatchVariants(["Ak Bronco Prime Barrel", "Bronco Prime Barrel"]).Name);
            Equal<string?>(null, matcher.Match("Bronco Prime Barrel Receiver").Name);
            Equal<string?>(null, matcher.Match("Bronco Prime Barrei Receiver").Name);
            Equal<string?>(null, matcher.Match("Caliban Prime Chassis Systems Blueprint").Name);
            Equal<string?>(null, matcher.Match("Caliban Prime Blueprint Chassis").Name);
            Equal<string?>(null, matcher.Match("Caliban Prirne Blueprint Chassis").Name);
            Equal<string?>(null, matcher.Match("Bronco Prirne Barrel Receiver").Name);
            Equal("Caliban Prime Chassis Blueprint", matcher.Match("Caliban Prirne Chassis Blueprint").Name);
            Equal("Caliban Prime Chassis Blueprint", matcher.Match("Calibah Prime Chassis Blueprint").Name);
            var multi = new RewardMatcher(["Dual Kamas Prime Blade", "Kavasa Prime Blade"]);
            Equal("Dual Kamas Prime Blade", multi.Match("Du al Kamas Prime Blade").Name);
            Equal("Dual Kamas Prime Blade", multi.Match("DualKamas Prime Blade").Name);
        });
        test("Long shared blueprint suffixes do not outweigh a damaged short name", () =>
        {
            var matcher = new RewardMatcher(["Ash Prime Systems Blueprint", "Gara Prime Systems Blueprint", "Ivara Prime Systems Blueprint",
                "Gara Prime Chassis Blueprint", "Ivara Prime Chassis Blueprint"]);
            Equal(null, matcher.Match("Nara Prime Systems Blueprint").Name);
            Equal("Ash Prime Systems Blueprint", matcher.Match("sh Prime Systems Blueprint").Name);
            Equal(null, matcher.MatchRow(["hara PrimeChasss Blueprint", "Nara |PrimeChasss | Blueprint"]).Best.Name);
            Equal("Gara Prime Chassis Blueprint", matcher.Match("Gara PrimeChasss Blueprint").Name);
            Equal("Ivara Prime Systems Blueprint", matcher.Match("Ivara Prime Systems Blueprint").Name);
        });
        test("Reward OCR restores split words only for unique complete labels", () =>
        {
            const string barrel = "Bronco Prime Barrel", blueprint = "Bronco Prime Blueprint";
            var matcher = new RewardMatcher([barrel, blueprint, "2X Forma Blueprint"]);
            Equal(blueprint, matcher.ExactName("Bronco Pri me Bl ueprint"));
            Equal(barrel, matcher.ExactName("Bronco Prime Bar rel"));
            Equal(false, matcher.IsExact("Bron co Prime Bar re"));
            Equal(false, matcher.IsExact("Bronco Pri.me Bl ueprint"));
            Equal(false, matcher.IsExact("2 X For ma Blueprint"));
            Equal(false, matcher.IsExact("Bronco Prime Bar rel Receiver"));
            Equal(false, new RewardMatcher([barrel, "Bronco Prime Bar Rel"]).IsExact("Bronco Prime Ba rrel"));
            Equal(false, RewardOcr.MergeExact([blueprint], ["Bronco Prime Bar rel"], matcher));
        });
        test("Reward OCR handles joined Prime labels and rejects conflicting contrast passes", () =>
        {
            var matcher = new RewardMatcher(["Bronco Prime Barrel", "Bronco Prime Blueprint", "Caliban Prime Chassis Blueprint", "Caliban Prime Blueprint"]);
            Equal("Caliban Prime Chassis Blueprint", matcher.Match("Caliban'PrimeChassis\nBlueprint").Name);
            Equal("Bronco Prime Barrel", matcher.Match("BroncoPrimeBarrel").Name);
            Equal(true, matcher.IsExact("Bronco Prime Barrel"));
            Equal(true, matcher.IsExact("Caliban Prime Chassis\nBlueprint"));
            Equal(false, matcher.IsExact("Bronco Prime Barrei"));
            Equal(false, matcher.IsExact("Noise Bronco Prime Barrel"));
            Equal(false, matcher.IsExact("Bronco Prime"));
            Equal(false, matcher.IsExact(""));
            Equal(false, new RewardMatcher(["Bronco Prime Barrel", "Bronco Prime-Barrel"]).IsExact("Bronco Prime Barrel"));
            Equal<string?>(null, matcher.Match("Bronco PrimeB").Name);
            Equal<string?>(null, matcher.MatchVariants(["Bronco Prime Barrel", "Bronco Prime Blueprint"]).Name);
            Equal("Bronco Prime Barrel", matcher.MatchVariants(["Bronco Prime Barrei", "Bronco Prime Barrel", "BroncoPrimeBarrel", ""]).Name);
            var grouped = matcher.Match("Calibah Prime Chassis Blueprint");
            Equal("Caliban Prime Chassis Blueprint", matcher.MatchVariants(["", "Blueprint"], grouped).Name);
            Equal<string?>(null, matcher.MatchVariants([""], matcher.Match("Caliban Prime Chassis")).Name);
            Equal<string?>(null, matcher.MatchVariants(["Bronco Prime Barrei"], grouped).Name);
            Equal<string?>(null, matcher.MatchVariants(["Caliban Prime Blueprint"], grouped).Name);
            Equal<string?>(null, matcher.MatchVariants(["Calibah Prime Chassis Blueprint", "Caliban Prime Blueprint"]).Name);
            var lavos = new RewardMatcher(["Lavos Prime Blueprint", "Lavos Prime Chassis Blueprint"]);
            string[] wrapped = ["Lavos Prime Bluepri", "_AW 0s Prime Chassis Zlueprint"];
            Equal<string?>(null, lavos.MatchVariants(wrapped).Name);
            Equal<string?>(null, lavos.MatchRow(["Lavos Prime Blueprint", wrapped[1]]).Best.Name);
            Equal("Lavos Prime Blueprint", lavos.MatchVariants(["Lavos Prime Blueprint", "Prime noise"]).Name);
        });
        test("Active fissures exclude expired and future missions and match held relics across modes", () => WithView((view, _) =>
        {
            const double now = 100;
            var feed = Json("""
              {"fissures":[
              {"id":"storm","node":"Proxima","tier":"Lith","isStorm":true,"missionType":"Skirmish","expiry":"1970-01-01T00:04:00Z"},
              {"id":"mixed","node":"Lua","tier":"Omnia","isHard":true,"missionType":"Survival","expiry":"1970-01-01T00:03:00Z"},
              {"id":"requiem","node":"Fortress","tier":"Requiem","expiry":"1970-01-01T00:05:00Z"},
              {"node":"Old","tier":"Neo","expiry":"1970-01-01T00:01:40Z"},
              {"node":"Future","tier":"Axi","activation":"1970-01-01T00:02:00Z","expiry":"1970-01-01T00:06:00Z"},
              {"node":"Bad","tier":"Meso","expiry":"invalid"},
              {"node":"Cancelled","tier":"Meso","expired":true,"expiry":"1970-01-01T00:06:00Z"}]}
              """);
            var requiem = new GameRelic("Requiem I"); requiem.Uids["Intact"] = "/Requiem";
            view.Catalog.Relics.Add(requiem.Name, requiem); view.Inventory!.Counts["/Requiem"] = 30;
            var schedule = WorldService.Fissures(view, null, feed, null, now);
            var rows = J.A(schedule, "fissures").ToList();
            Equal(3, rows.Count); Equal("mixed", J.S(rows[0], "id"));
            Equal("Lith,Meso,Neo,Axi", string.Join(",", J.A(rows[0], "eras").Select(J.S)));
            Equal(2L, J.N(rows[0]["relics"], "owned")); Equal(2L, J.N(rows[1]["relics"], "owned"));
            Equal(30L, J.N(rows[2]["relics"], "owned")); Equal("Lith|Skirmish|storm", J.S(rows[1], "watch"));
            Equal(false, J.B(WorldService.Fissures(view, null, null, null, now)["available"]));
            Equal(true, J.B(WorldService.Fissures(view, null, Json("""{"fissures":[]}"""), null, now)["available"]));
        }));
        test("Relic frame filters follow blueprint aliases and wait for confirmed shortages", () => WithView((view, manual) =>
        {
            var catalog = view.Catalog;
            var frame = catalog.Items["/Frame"];
            var part = frame.Components.Single();
            catalog.Items["/Weapon"] = new() { Uid = "/Weapon", Name = "Tool Prime", Category = "Primary",
                Kind = "Rifle", IsPrime = true, Components = [part] };
            JsonNode Drop(GameView v)
            {
                var target = J.A(v.RelicFrames()).Single();
                Equal("Test Prime", J.S(target, "name"));
                return J.A(target, "parts").Single();
            }
            var baseline = view.Inventory! with { Complete = true, FoundryCaptured = true };
            var confirmed = new GameView(catalog, baseline, null, manual, view.Market);
            Equal(part.Name, J.S(Drop(confirmed), "name"));
            Equal(J.S(J.A(confirmed.RelicRow(catalog.Relics["Lith T1"]), "rewards").Single(), "uid"), J.S(Drop(confirmed), "uid"));
            Equal(0L, J.N(Drop(confirmed), "missing", -1));
            baseline.Counts.Clear();
            Equal(1L, J.N(Drop(confirmed), "missing", -1));
            Equal(0, confirmed.Relics(true).Count);
            Equal(true, Drop(new(catalog, null, null, manual, view.Market))["missing"] == null);
            Equal(true, Drop(new(catalog, baseline with { FoundryCaptured = false }, null, manual, view.Market))["missing"] == null);
            Equal(true, Drop(new(catalog, baseline, null, manual, view.Market) { Pending = [new("pick", 105, part.Uid, [])] })["missing"] == null);
        }));
        test("Relic guide shows an obtainable location with the same rotation as the details", () => WithView((view, _) =>
        {
            view.Catalog.Drops = DropIndex.Build(new Dictionary<string,JsonNode> {
                ["missionRewards"] = Json("""{"missionRewards":{"Void":{"Hepit":{"gameMode":"Capture","rewards":{"A":[{"itemName":"Lith T1 Relic","chance":13.3}]}}}}}""")
            }, 11);
            var card = J.A(view.Relics(true, sources: true)).Single();
            var source = card["source"]!;
            Equal("A", J.S(source, "rotation")); Equal("Capture", J.S(source, "mode"));
            Equal(true, JsonNode.DeepEquals(source, J.A(view.Detail("Lith T1"), "drops").Single()));
            Equal(13.3, J.D(source["chance"])); Equal(1L, J.N(view.Coverage, "available"));
            Equal(1L, J.N(card, "sourceCount"));
            Equal(true, card["ev"]?["Radiant"] == null);
            var reward = J.A(card, "rewards").Single();
            Equal(1L, J.N(reward, "held")); Equal(2L, J.N(reward, "have"));
        }));
        test("Board relic planner ranks held refinements and spends shared stock only once", () => WithView((view, manual) =>
        {
            var cat = view.Catalog;
            var frame = cat.Items["/Frame"];
            var part = frame.Components.Single(c => c.Kind == "part");
            var shared = cat.Items["/Second"] = new() { Uid = "/Second", Name = "Second Prime", Kind = "Warframe", Category = "Warframes" };
            shared.Components.Add(part with { Count = 2 });
            manual.Tasks.AddRange([new("/Frame", null, 0), new("/Second", null, 0), new("/Frame", null, 0)]);
            manual.Counts[part.Uid] = new(100, 200); // Only synced stock is used.
            var inventory = view.Inventory!;
            inventory.Counts["/RelicRadiant"] = 3;
            var radiant = cat.Relics["Lith T1"];
            var extra = cat.Parts["/Extra"] = new("/Extra", "Extra part", null, null);
            extra.Relics.Add(new("Lith T1", "Common", 20, false));
            frame.Components.Add(new("/Extra", 1, "part", extra.Name));
            var reward = radiant.Rewards["/Extra"] = new("/Extra", extra.Name, null, "Common");
            reward.Chance["Radiant"] = 17; reward.Chance["Intact"] = 20;
            var other = cat.Relics["Axi V1"] = new("Axi V1");
            other.Uids["Intact"] = "/OtherRelic";
            other.Rewards[part.Uid] = new(part.Uid, part.Name, null, "Rare");
            cat.Parts[part.Uid].Relics.Add(new(other.Name, null, null, true));
            var plan = view.FarmingRelics();
            var runs = J.A(plan, "runs").ToArray();
            Equal(3, runs.Length);
            Equal("Radiant", J.S(runs[0], "refinement")); Equal(27d, J.D(runs[0]["chance"]));
            Equal(3L, J.N(runs[0], "owned")); Equal(2, J.A(runs[0], "parts").Count());
            Equal(22d, J.D(runs[1]["chance"]));
            Equal("Axi V1", J.S(runs[2], "name")); Equal(0L, J.N(runs[2], "owned"));
            Equal(true, J.B(runs[2]["vaulted"])); Equal<JsonNode?>(null, runs[2]["chance"]);
            var shortage = J.A(plan, "parts").Single(p => J.S(p, "uid") == part.Uid);
            Equal(1L, J.N(shortage, "need")); Equal(2, J.A(shortage, "goals").Count());
            inventory.Equipment["/Second"] = new(1, 0);
            Equal("/Extra", J.S(J.A(view.FarmingRelics(), "parts").Single(), "uid"));
        }));
        test("Board relic planner respects foundry output, unknown ownership and incomplete accounts", () => WithView((view, manual) =>
        {
            var item = view.Catalog.Items["/Frame"];
            var part = item.Components.Single(c => c.Kind == "part");
            manual.Tasks.Add(new("/Frame", null, 0));
            item.Components = [part with { Count = 4 }];
            var recipe = view.Catalog.Recipes[part.Uid];
            view.Catalog.Recipes[part.Uid] = recipe with { Quantity = 2 };
            var inv = view.Inventory! with { Foundry = [new(part.Uid, null)] };
            GameView Make(InventorySnapshot? snapshot) => new(view.Catalog, snapshot, null, manual, view.Market) { Owner = "one" };
            Equal(0, J.A(Make(inv).FarmingRelics(), "parts").Count());
            view.Catalog.Items["/Gun"] = new() { Uid = "/Gun", Name = "Gun Prime", Category = "Primary", Kind = "Rifle", Components = [part] };
            manual.Tasks.Add(new("/Gun", null, 0));
            Equal("Gun Prime", J.S(J.A(Make(inv).FarmingRelics(), "skipped").Single()));
            view.Catalog.Recipes["/Final"] = recipe with { Result = "/Frame" };
            Equal(0, J.A(Make(inv with { Foundry = [new("/Final", null)] }).FarmingRelics(), "parts").Count());
            Equal("one", J.S(Make(null).FarmingRelics(), "accountKey"));
            Equal("inventory", J.S(Make(inv with { Complete = false }).FarmingRelics(), "status"));
            var pending = new GameView(view.Catalog, inv, null, manual, view.Market) { Pending = [new("pick:screen", 1, part.Uid, [])] };
            Equal("pending", J.S(pending.FarmingRelics(), "status")); Equal<JsonNode?>(null, pending.FarmingRelics()["runs"]);
            var second = new GameView(view.Catalog, inv, null, new(), view.Market) { Owner = "two" };
            Equal("goals", J.S(second.FarmingRelics(), "status")); Equal("two", J.S(second.FarmingRelics(), "accountKey"));
            bool Coverage(string json) => InventoryParser.Parse(Encoding.UTF8.GetBytes(json), "one").FoundryCaptured;
            Equal(false, Coverage("""{"Suits":[]}""")); Equal(true, Coverage("""{"Suits":[],"PendingRecipes":[]}"""));
        }));
        test("Inventory crafting uses retain consumed weapons, counts, chains and unknown data", () => WithView((baseView, manual) =>
        {
            var raw = new Dictionary<string, JsonNode> {
                ["Secondary"] = Json("""[{"uniqueName":"/A","name":"Pistol","masterable":true},{"uniqueName":"/B","name":"Dual Pistol","masterable":true,"components":[{"uniqueName":"/A","itemCount":2}]},{"uniqueName":"/C","name":"Combined Weapon","masterable":true},{"uniqueName":"/D","name":"Standalone Weapon","masterable":true}]"""),
                ["ExportRecipes"] = Json("""{"/RecipeB":{"resultType":"/B","ingredients":[{"ItemType":"/A","ItemCount":2}]},"/RecipeC":{"resultType":"/C","ingredients":[{"ItemType":"/B","ItemCount":1}]}}""")
            };
            var catalog = Catalog.Build(raw);
            Equal(1, catalog.CraftingUses["/A"].Length); Equal(2L, catalog.CraftingUses["/A"][0].Count);
            Equal("/C", catalog.CraftingUses["/B"][0].Uid);
            var inventory = InventoryParser.Parse(Encoding.UTF8.GetBytes("""{"MiscItems":[],"Pistols":[{"ItemType":"/A","XP":450000},{"ItemType":"/D","XP":450000}]}"""), "fixture", true);
            var view = new GameView(catalog, inventory, null, manual, baseView.Market);
            var rows = J.A(view.InventoryRows(), "items").ToDictionary(n => J.S(n, "uid")!);
            Equal(true, J.B(rows["/A"]["isWeapon"])); Equal(true, J.B(rows["/A"]["mastered"]));
            Equal(1L, J.N(rows["/A"], "craftingUses")); Equal(0L, J.N(rows["/D"], "craftingUses"));
            Equal(true, J.B(rows["/D"]["craftingKnown"]));
            Equal(2L, J.N(J.A(view.Detail("/A"), "craftingUses").Single(), "count"));
            raw.Remove("ExportRecipes");
            var incomplete = new GameView(Catalog.Build(raw), inventory, null, manual, baseView.Market);
            Equal(false, J.B(J.A(incomplete.InventoryRows(), "items").First()["craftingKnown"]));
            // Mastered output weapons do not erase their ingredient requirements.
            manual.Mastered["/B"] = 1;
            Equal(1, J.A(view.Detail("/A"), "craftingUses").Count());
        }));
        test("Copies to keep allocate shared ingredients, batch outputs and queued jobs once", () => WithView((fixture, manual) =>
        {
            var catalog = Catalog.Build(new Dictionary<string, JsonNode> {
                ["Secondary"] = Json("""[{"uniqueName":"/A","name":"Single","masterable":true},{"uniqueName":"/B","name":"Dual","masterable":true},{"uniqueName":"/C","name":"Other","masterable":true},{"uniqueName":"/X","name":"Incomplete","masterable":true}]"""),
                ["ExportRecipes"] = Json("""{"/bpB":{"resultType":"/B","ingredients":[{"ItemType":"/A","ItemCount":2},{"ItemType":"/part","ItemCount":2}]},"/bpC":{"resultType":"/C","ingredients":[{"ItemType":"/A","ItemCount":1},{"ItemType":"/part","ItemCount":2}]},"/bpPart":{"resultType":"/part","num":2,"ingredients":[{"ItemType":"/ore","ItemCount":3}]}}""")
            });
            manual.Tasks.AddRange([new("/B", null, 1), new("/C", null, 2)]);
            manual.KeepCopies["/A"] = 1;
            var inventory = fixture.Inventory! with { Counts = new() { ["/part"] = 1 }, Equipment = new() { ["/A"] = new(5,450000) } };
            GameView View(InventorySnapshot? snapshot) => new(catalog, snapshot, null, manual, fixture.Market);
            JsonNode Row(InventorySnapshot? snapshot, string uid) => J.A(View(snapshot).CopiesToKeep("test"), "copies").Single(n => J.S(n, "uid") == uid);
            var weapon = Row(inventory, "/A");
            Equal(3L, J.N(weapon, "required")); Equal(1L, J.N(weapon, "spare")); Equal(true, J.B(weapon["masteredWeapon"]));
            Equal("2,1", string.Join(",", J.A(weapon, "goals").Select(g => J.N(g, "count"))));
            Equal(6L, J.N(Row(inventory, "/ore"), "required"));
            Equal(null, Row(inventory, "/bpPart")["spare"]);
            var queued = inventory with { Foundry = [new("/bpPart", null)] };
            Equal(3L, J.N(Row(queued, "/ore"), "required"));
            manual.KeepCopies["/part"] = 2;
            Equal(6L, J.N(Row(queued, "/ore"), "required"));
            manual.KeepCopies.Remove("/part");
            Equal(1L, J.N(Row(inventory with { Foundry = [new("/bpB", null)] }, "/A"), "required"));
            inventory.Equipment["/B"] = new(1, 0);
            Equal(1L, J.N(Row(inventory, "/A"), "required"));
            manual.Tasks.Add(new("/X", null, 3));
            Equal(false, J.B(View(inventory).CopiesToKeep("test")["complete"]));
            Equal(null, Row(inventory, "/A")["spare"]);
            Equal(null, Row(null, "/A")["owned"]);
            var absent = inventory with { Equipment = [], OptionalQuantitySections = [] };
            Equal(null, Row(absent, "/A")["owned"]);
            Equal(null, Row(absent with { OptionalQuantitySections = null }, "/A")["owned"]);
            Equal(0L, J.N(Row(absent with { OptionalQuantitySections = new() { ["Pistols"] = [] } }, "/A"), "owned", -1));
        }));
        test("Inventory comparison reports gains, losses, zero balances and affected goals", () => WithView((fixture, manual) =>
        {
            manual.Tasks.Add(new("/Cell", 10, 1));
            manual.Counts["/Cell"] = new(1000, J.Now);
            var before = fixture.Inventory! with { Counts = new() { ["/Cell"] = 2, ["/gone"] = 3, ["/mod"] = 2 },
                Currencies = new(null, 60, null, 0), Upgrades = new() { ["/mod"] = [0] } };
            var after = before with { SourceTimestamp = 200, Counts = new() { ["/Cell"] = 5, ["/new"] = 7 },
                Currencies = new(2, 0, null, 0), Upgrades = null };
            var view = new GameView(fixture.Catalog, after, null, manual, fixture.Market);
            var comparison = view.InventoryChanges(before);
            var rows = J.A(comparison, "items").ToDictionary(n => J.S(n, "uid")!);
            Equal(3, rows.Count); Equal(3L, J.N(rows["/Cell"], "delta")); Equal(-3L, J.N(rows["/gone"], "delta"));
            Equal(7L, J.N(rows["/new"], "delta")); Equal("/Cell", J.S(J.A(rows["/Cell"], "goals").Single(), "uid"));
            Equal(-60L, J.N(J.A(comparison, "currencies").Single(), "delta"));
            Equal(5L, J.N(J.A(comparison, "goals").Single(), "afterHave"));
            Equal(0, J.A(view.InventoryChanges(after), "items").Count());
            Equal(0, J.A(view.InventoryChanges(before with { AccountId = "elsewhere" }), "items").Count());
        }));
        test("Inventory comparison reports incomplete coverage even with no comparable changes", () => WithView((fixture, manual) =>
        {
            var before = fixture.Inventory!;
            JsonNode Compare(InventorySnapshot current) => new GameView(fixture.Catalog, current, null, manual, fixture.Market).InventoryChanges(before);
            var omitted = Compare(before with { Currencies = before.Currencies with { Platinum = null } });
            Equal(true, J.B(omitted["limited"]));
            Equal(0, J.A(omitted, "currencies").Count());
            var extra = new Dictionary<string, HashSet<string>>(before.OptionalQuantitySections!) { ["Pistols"] = [] };
            Equal(true, J.B(Compare(before with { OptionalQuantitySections = extra })["limited"]));
            Equal(false, J.B(Compare(before)["limited"]));
        }));
        test("Inventory comparison distinguishes a missing weapon section from an empty one", () => WithView((fixture, manual) =>
        {
            InventorySnapshot Parse(string json) => InventoryParser.Parse(Encoding.UTF8.GetBytes(json), "fixture", true);
            var before = Parse("""{"MiscItems":[{"ItemType":"/Cell","ItemCount":1}],"Pistols":[{"ItemType":"/pistol"}]}""");
            var missing = Parse("""{"MiscItems":[{"ItemType":"/Cell","ItemCount":2}]}""");
            var empty = Parse("""{"MiscItems":[],"Pistols":[]}""");
            JsonNode Changes(InventorySnapshot older, InventorySnapshot newer) =>
                new GameView(fixture.Catalog, newer, null, manual, fixture.Market).InventoryChanges(older);
            var uncertain = Changes(before, missing);
            Equal(true, J.B(uncertain["limited"]));
            Equal("/Cell", J.S(J.A(uncertain, "items").Single(), "uid"));
            Equal("/Cell", J.S(J.A(Changes(missing, before), "items").Single(), "uid"));
            Equal(-1L, J.N(J.A(Changes(before, empty), "items").Single(r => J.S(r, "uid") == "/pistol"), "delta"));
        }));
        test("Equipment links resolve only the selected Prime's distinct relic parts without a sync", () => WithView((view, manual) =>
        {
            var catalog = view.Catalog;
            var offline = new GameView(catalog, null, null, manual, view.Market);
            var frame = catalog.Items["/Frame"];
            var component = frame.Components.Single();
            frame.Components.Add(component with { Uid = catalog.Parts[component.Uid].Alt! });
            frame.Components.Add(component with { Uid = "/Cell" });
            var target = offline.RelicEquipment(frame.Uid);
            Equal(frame.Name, J.S(target, "name"));
            var targetPart = J.A(target, "parts").Single();
            Equal(component.Uid, J.S(targetPart, "uid"));
            Equal(catalog.Parts[component.Uid].Name, J.S(targetPart, "name"));
            Equal(true, targetPart["missing"] == null);
            Equal(true, offline.RelicEquipment(null) == null);
            Equal(true, offline.RelicEquipment("/Mech") == null);
            Equal(true, offline.RelicEquipment(frame.Name) == null);
            var planner = new FarmingPlanner(offline);
            Equal(true, J.B(planner.Row(new(frame.Uid, null, 1))["hasRelics"]));
            frame.Components.Clear();
            Equal(false, J.B(planner.Row(new(frame.Uid, null, 1))["hasRelics"]));
        }));
        test("Per-set quantities survive completed sets and unknown inventory without inventing a shortage", () => WithView((view, manual) =>
        {
            var frame = view.Catalog.Items["/Frame"];
            var c = frame.Components.Single() with { Count = 2 };
            frame.Components = [c];
            var part = view.Catalog.Parts[c.Uid];
            var full = new GameView(view.Catalog, view.Inventory! with { Complete = true, FoundryCaptured = true }, null, manual, view.Market);
            Equal(2L, full.PerSet(part));
            Equal(2L, J.N(J.A(full.InventoryRows(), "items").First(r => J.S(r, "uid") == c.Uid), "perSet"));
            Equal(0L, full.RewardCardBalance(part.Alt!, c.Uid, part).Needed);
            var offline = new GameView(view.Catalog, null, null, manual, view.Market);
            Equal(2L, offline.PerSet(part));
            Equal(null, offline.RewardCardBalance(part.Alt!, c.Uid, part).Needed);
            Equal(2L, J.N(J.A(offline.RelicRow(view.Catalog.Relics["Lith T1"]), "rewards").First(r => J.S(r, "uid") == c.Uid), "perSet"));
            Equal(null, full.PerSet(null));
            var other = new GameItem { Uid = "/Other", Name = "Other Prime", Category = "Melee", Kind = "weapon", IsPrime = true, Components = [c] };
            view.Catalog.Items.Add(other.Uid, other);
            part.Items.Add(other.Uid);
            Equal(2L, full.PerSet(part));
            other.Components = [c with { Count = 1 }];
            Equal(null, full.PerSet(part));
        }));
        test("Reward overlays count a part shortage once and keep incomplete syncs unknown", () => WithView((view, manual) =>
        {
            var frame = view.Catalog.Items["/Frame"];
            var component = frame.Components.Single();
            frame.Components = [component with { Count = 3 }];
            var part = view.Catalog.Parts[component.Uid];
            var confirmed = new GameView(view.Catalog, view.Inventory! with { Complete = true, FoundryCaptured = true }, null, manual, view.Market);
            Equal<(long?, long?)>((2, 1), confirmed.RewardBalance(component.Uid, part));
            Equal<(long?, long?)>((1, 1), confirmed.RewardCardBalance(part.Alt!, component.Uid, part));
            var relic = view.Catalog.Relics["Lith T1"];
            Equal(1L, J.N(confirmed.RelicRow(relic), "needsCount", -1));
            var cooking = new GameView(view.Catalog, confirmed.Inventory! with { Foundry = [new(component.Uid, null)] }, null, manual, view.Market);
            Equal<(long?, long?)>((1, 0), cooking.RewardCardBalance(part.Alt!, component.Uid, part));
            Equal(0L, J.N(cooking.RelicRow(relic), "needsCount", -1));
            Equal(0L, J.N(J.A(J.A(cooking.RelicFrames()).Single(), "parts").Single(), "missing", -1));
            var set = J.A(cooking.Primes()).Single();
            Equal(2L, J.N(set, "have"));
            Equal(1L, J.N(set["queued"], component.Uid));
            Equal(true, J.A(confirmed.Primes()).Single()["queued"] == null);
            Equal(1L, J.N(confirmed.RelicRow(relic), "needsCount", -1));
            var noQueue = new GameView(view.Catalog, confirmed.Inventory! with { FoundryCaptured = false }, null, manual, view.Market);
            Equal<(long?, long?)>((1, null), noQueue.RewardCardBalance(part.Alt!, component.Uid, part));
            Equal(true, noQueue.RelicRow(relic)["needsCount"] == null);
            var partial = new GameView(view.Catalog, view.Inventory! with { Complete = false }, null, manual, view.Market);
            Equal<(long?, long?)>((2, null), partial.RewardBalance(component.Uid, part));
            Equal<(long?, long?)>((null, null), partial.RewardCardBalance(part.Alt!, component.Uid, part));
            var missing = new GameView(view.Catalog, null, null, manual, view.Market);
            Equal<(long?, long?)>((null, null), missing.RewardBalance(component.Uid, part));
            var pending = new GameView(view.Catalog, confirmed.Inventory, null, manual, view.Market)
                { Pending = [new("pick", 105, component.Uid, [])] };
            Equal<(long?, long?)>((null, null), pending.RewardBalance(component.Uid, part));
            Equal(true, pending.RelicRow(relic)["needsCount"] == null);
        }));
        test("Shared Prime demand counts held and queued stock once across recipes", () => WithView((view, manual) =>
        {
            var catalog = view.Catalog;
            var frame = catalog.Items["/Frame"];
            var component = frame.Components.Single();
            var part = catalog.Parts[component.Uid];
            var other = new GameItem { Uid = "/Other", Name = "Other Prime", Category = frame.Category, Kind = frame.Kind,
                IsPrime = true, Components = [component] };
            catalog.Items.Add(other.Uid, other);
            part.Items.Add(other.Uid);
            manual.Pinned.Add(part.Uid);
            var relic = catalog.Relics["Lith T1"];
            var stock = view.Inventory! with { Complete = true, FoundryCaptured = true, IdentityVerified = true,
                Counts = new() { [part.Alt!] = 1 } };
            GameView Account(InventorySnapshot inv) => new(catalog, inv, null, manual, view.Market);
            JsonNode Drop(GameView v) => J.A(v.RelicRow(relic), "rewards").Single();
            void ExpectShortage(GameView v, long expected)
            {
                var drop = Drop(v);
                Equal(true, drop["needed"] != null);
                Equal(expected, Math.Max(0, J.N(drop, "needed") - J.N(drop, "have")));
                Equal(expected, v.RewardCardBalance(part.Alt!, part.Uid, part).Needed);
                var detail = v.Detail(part.Uid)!;
                Equal(true, detail["needed"] != null);
                Equal(expected, Math.Max(0, J.N(detail, "needed") - J.N(detail, "have")));
                var pin = J.A(v.Pinned()).Single(p => J.S(p, "key") == part.Uid);
                Equal(J.N(detail, "needed"), J.N(pin, "need", -1));
                Equal(expected > 0 ? 1L : 0L, J.N(v.RelicRow(relic), "needsCount", -1));
                Equal(1L, v.PerSet(part));
            }
            var holding = Account(stock);
            ExpectShortage(holding, 1);
            foreach (var item in new[] { frame, other })
                // Equipped-target planning is for that recipe, where one held copy is already enough.
                Equal(0L, J.N(J.A(holding.RelicEquipment(item.Uid), "parts").Single(), "missing", -1));
            foreach (var target in J.A(holding.RelicFrames()))
                Equal(0L, J.N(J.A(target, "parts").Single(), "missing", -1));
            ExpectShortage(Account(stock with { Foundry = [new(component.Uid, null)] }), 0);
            ExpectShortage(holding, 1);
            ExpectShortage(Account(stock with { Equipment = new() { [other.Uid] = new(1, 0) } }), 0);
            ExpectShortage(Account(stock with { Foundry = [new(other.Uid, null)] }), 0);
            ExpectShortage(Account(stock with { Xp = new() { [other.Uid] = (long)(other.MaxRank * other.MaxRank * other.XpFactor) } }), 0);
            foreach (var incomplete in new[] { stock with { FoundryCaptured = false }, stock with { Complete = false } })
            {
                var v = Account(incomplete);
                Equal<long?>(null, v.RewardCardBalance(part.Alt!, part.Uid, part).Needed);
                Equal(true, Drop(v)["needed"] == null);
                Equal(true, v.Detail(part.Uid)!["needed"] == null);
                Equal(true, J.A(v.RelicEquipment(frame.Uid), "parts").Single()["missing"] == null);
            }
            var pending = new GameView(catalog, stock, null, manual, view.Market) { Pending = [new("pick", 105, part.Uid, [])] };
            Equal<long?>(null, pending.RewardCardBalance(part.Alt!, part.Uid, part).Needed);
            Equal(true, Drop(pending)["needed"] == null);
            var unknownWeapon = new GameItem { Uid = "/Weapon", Name = "Unknown Prime", Category = "Primary", Kind = "Rifle",
                IsPrime = true, Components = [component] };
            catalog.Items.Add(unknownWeapon.Uid, unknownWeapon);
            part.Items.Add(unknownWeapon.Uid);
            var unknown = Account(stock with { OptionalQuantitySections = null });
            Equal<long?>(null, unknown.RewardBalance(part.Uid, part).Needed);
            Equal(true, Drop(unknown)["needed"] == null);
            Equal(true, unknown.RelicRow(relic)["needsCount"] == null);
            Equal(true, J.A(unknown.Pinned()).Single(p => J.S(p, "key") == part.Uid)["need"] == null);
            Equal(true, J.A(unknown.RelicEquipment(unknownWeapon.Uid), "parts").Single()["missing"] == null);
            // Unknown ownership of a different set does not erase the selected frame's known recipe.
            Equal(0L, J.N(J.A(unknown.RelicEquipment(frame.Uid), "parts").Single(), "missing", -1));
        }));
        test("Sets near count matches the confirmed Foundry-adjusted Prime filter", () => WithView((view, manual) =>
        {
            var frame = view.Catalog.Items["/Frame"];
            var component = frame.Components.Single();
            frame.Components = [component with { Count = 3 }];
            var stock = view.Inventory! with { Complete = true, FoundryCaptured = true, IdentityVerified = true,
                Counts = new() { [component.Uid] = 1 }, Foundry = [new(component.Uid, null)] };
            JsonNode Collection(InventorySnapshot inventory) => new GameView(view.Catalog, inventory, null, manual, view.Market).Collection();
            var confirmed = Collection(stock);
            Equal(true, J.B(confirmed["setsNearConfirmed"])); Equal(1L, J.N(confirmed, "setsNear"));
            Equal(1L, J.N(confirmed, "setsStarted")); Equal(0L, J.N(confirmed, "setsComplete"));
            foreach (var incomplete in new[] { stock with { IdentityVerified = false }, stock with { FoundryCaptured = false }, stock with { Complete = false } })
            {
                var raw = Collection(incomplete);
                Equal(false, J.B(raw["setsNearConfirmed"])); Equal(0L, J.N(raw, "setsNear"));
            }
            var pending = new GameView(view.Catalog, stock, null, manual, view.Market) { Pending = [new("pick", 105, component.Uid, [])] };
            Equal(false, J.B(pending.Collection()["setsNearConfirmed"])); Equal(0L, J.N(pending.Collection(), "setsNear"));
            Equal(0L, J.N(Collection(stock with { Foundry = [new(frame.Uid, null), new(component.Uid, null)] }), "setsNear"));
            Equal(0L, J.N(Collection(stock with { Equipment = new() { [frame.Uid] = new(1, 0) } }), "setsNear"));
        }));
        test("Prime recommendations compare held tiers outside the short source list and suppress uncertain progress", () => WithView((view, manual) =>
        {
            var cat = view.Catalog;
            var component = cat.Items["/Frame"].Components.Single();
            var part = cat.Parts[component.Uid];
            var stock = view.Inventory! with { IdentityVerified = true, Complete = true, FoundryCaptured = true,
                Counts = new() { ["/Relic"] = 4, ["/RelicRadiant"] = 2 } };
            GameView Account(InventorySnapshot inv) => new(cat, inv, null, manual, view.Market) { Owner = "first" };
            var current = Account(stock);
            for (int i = 0; i < 7; i++) part.Relics.Insert(0, new("Old " + i, "Rare", 2, true));
            var pick = current.PrimeRelicPicks()![part.Uid];
            Equal("Lith T1", pick.Relic); Equal("Radiant", pick.Refinement); Equal(10d, pick.Chance); Equal(2L, pick.Copies);
            var reward = cat.Relics[pick.Relic].Rewards.Values.Single();
            reward.Chance["Radiant"] = null;
            Equal("Intact", current.PrimeRelicPicks()![part.Uid].Refinement);
            stock.Counts.Remove("/Relic");
            Equal<double?>(null, current.PrimeRelicPicks()![part.Uid].Chance);
            Equal(true, current.RewardCompletesSet(part, "first"));
            Equal(1L, J.N(current.Collection(), "setsNear"));
            Equal(false, current.RewardCompletesSet(part, "other"));
            foreach (var incomplete in new[] { stock with { FoundryCaptured = false }, stock with { Complete = false }, stock with { IdentityVerified = false } })
            {
                Equal(true, Account(incomplete).PrimeRelicPicks() == null);
                Equal(false, Account(incomplete).RewardCompletesSet(part, "first"));
            }
            var pending = new GameView(cat, stock, null, manual, view.Market) { Owner = "first", Pending = [new("pick", 105, part.Uid, [])] };
            Equal(true, pending.PrimeRelicPicks() == null);
            Equal(false, pending.RewardCompletesSet(part, "first"));
            Equal(false, Account(stock with { Foundry = [new(part.Uid, null)] }).RewardCompletesSet(part, "first"));
            Equal(false, Account(stock with { Equipment = new() { ["/Frame"] = new(1, 0) } }).RewardCompletesSet(part, "first"));
            cat.Items["/Frame"].Components = [component with { Count = 2 }];
            Equal(false, current.RewardCompletesSet(part, "first"));
            stock.Counts[part.Alt!] = 1;
            Equal(true, current.RewardCompletesSet(part, "first"));
            stock.Counts[part.Uid] = 1;
            Equal(false, current.RewardCompletesSet(part, "first"));
        }));
        test("Equally good held relic recommendations keep stable availability, name and refinement ties", () => WithView((view, manual) =>
        {
            var catalog = view.Catalog;
            var part = catalog.Parts[catalog.Items["/Frame"].Components.Single().Uid];
            var first = catalog.Relics.Values.Single();
            first.Vaulted = true;
            var reward = first.Rewards.Values.Single();
            reward.Chance["Radiant"] = reward.Chance["Intact"];
            var second = new GameRelic("Lith T2") { Vaulted = false };
            second.Uids["Radiant"] = "/T2Radiant";
            second.Uids["Intact"] = "/T2Intact";
            second.Rewards[part.Uid] = reward;
            var tenth = new GameRelic("Lith T10") { Vaulted = false };
            tenth.Uids["Intact"] = "/T10Intact";
            tenth.Rewards[part.Uid] = reward;
            var stock = view.Inventory! with { Complete = true, FoundryCaptured = true, IdentityVerified = true,
                Counts = new() { ["/Relic"] = 1, ["/RelicRadiant"] = 1, ["/T2Intact"] = 1, ["/T2Radiant"] = 1, ["/T10Intact"] = 1 } };
            var current = new GameView(catalog, stock, null, manual, view.Market);
            void ExpectT2()
            {
                var pick = current.PrimeRelicPicks()![part.Uid];
                Equal("Lith T2", pick.Relic);
                Equal("Intact", pick.Refinement);
            }
            catalog.Relics.Add(tenth.Name, tenth);
            catalog.Relics.Add(second.Name, second);
            ExpectT2();
            catalog.Relics.Clear();
            catalog.Relics.Add(second.Name, second);
            catalog.Relics.Add(tenth.Name, tenth);
            catalog.Relics.Add(first.Name, first);
            second.Uids.Clear();
            second.Uids["Intact"] = "/T2Intact";
            second.Uids["Radiant"] = "/T2Radiant";
            ExpectT2();
            stock.Counts["/Relic"] = 2;
            Equal(first.Name, current.PrimeRelicPicks()![part.Uid].Relic);
        }));
        test("Frame owned requires the matching Prime suit in the playing account's verified inventory", () => WithView((view, manual) =>
        {
            var catalog = view.Catalog;
            var component = catalog.Items["/Frame"].Components.Single();
            var part = catalog.Parts[component.Uid];
            var owned = view.Inventory! with { Complete = true, IdentityVerified = true,
                Equipment = new() { ["/Frame"] = new(1, 0) } };
            GameView Account(InventorySnapshot? snapshot, string key = "first") =>
                new(catalog, snapshot, null, manual, view.Market) { Owner = key };
            var playing = Account(owned);
            Equal(true, playing.RewardFrameOwned(part, "first"));
            Equal(true, playing.RewardFrameOwned(catalog.Parts[catalog.Aliases[part.Alt!]], "first"));
            Equal(false, playing.RewardFrameOwned(part, null));
            Equal(false, playing.RewardFrameOwned(part, "second"));
            Equal(false, Account(owned, "second").RewardFrameOwned(part, "first"));
            Equal(false, Account(null).RewardFrameOwned(part, "first"));
            Equal(false, Account(owned with { Complete = false }).RewardFrameOwned(part, "first"));
            Equal(false, Account(owned with { IdentityVerified = false }).RewardFrameOwned(part, "first"));
            var pending = new GameView(catalog, owned, null, manual, view.Market)
                { Owner = "first", Pending = [new("pick", 105, component.Uid, [])] };
            Equal(false, pending.RewardFrameOwned(part, "first"));
            // A mastered and sold frame, a queued replacement, spare parts and a base suit are insufficient.
            var sold = Account(owned with { Equipment = new() { ["/Base"] = new(1, 0) },
                Xp = new() { ["/Frame"] = 900000 }, Foundry = [new("/Frame", null)], FoundryCaptured = true });
            Equal(0L, sold.RewardCardBalance(part.Uid, component.Uid, part).Needed);
            Equal(false, sold.RewardFrameOwned(part, "first"));
            Equal(false, playing.RewardFrameOwned(null, "first"));
            part.Items.Add("/Other");
            Equal(false, playing.RewardFrameOwned(part, "first"));
            part.Items.Remove("/Other");
            catalog.Items["/Frame"] = new() { Uid = "/Frame", Name = "Test Prime", Category = "Primary", Kind = "Rifle", IsPrime = true };
            Equal(false, playing.RewardFrameOwned(part, "first"));
            catalog.Items["/Frame"] = new() { Uid = "/Frame", Name = "Test", Category = "Warframes", Kind = "Warframe" };
            Equal(false, playing.RewardFrameOwned(part, "first"));
        }));
        test("Reward pins follow the playing profile and resolve both sets and component aliases without inventory", () => WithView((view, manual) =>
        {
            var part = view.Catalog.Parts[view.Catalog.Items["/Frame"].Components.Single().Uid];
            var offline = new GameView(view.Catalog, null, null, manual, view.Market) { Owner = "first" };
            manual.Tasks.Add(new("/Frame", null, 1));
            Equal(true, offline.RewardGoalIds("first").Contains(part.Uid));
            Equal(0, offline.RewardGoalIds(null).Count);
            Equal(0, offline.RewardGoalIds("second").Count);
            manual.Tasks.Clear();
            manual.Pinned.Add("lookup:" + part.Alt);
            Equal(part.Uid, offline.RewardGoalIds("first").Single());
        }));
        test("Farming HUD names missing ingredients, caps pins and distinguishes missing equipment coverage", () => WithView((view, _) =>
        {
            var checkedView = new GameView(view.Catalog, view.Inventory! with { Complete = true, FoundryCaptured = true }, null, new(), view.Market);
            var frame = view.Catalog.Items["/Frame"];
            frame.Components = [frame.Components.Single() with { Count = 3 }];
            view.Catalog.Items["/Gun"] = new() { Uid = "/Gun", Name = "Pinned rifle", Category = "Primary", Kind = "Primary" };
            var goals = new ManualState { Pinned = ["/Frame", "/Gun", "/Cell"], Tasks = [new("/Cell", 120, 1), new("/A", null, 1), new("/B", null, 1)] };
            var hud = checkedView.FarmingHudGoals(goals, true)!;
            var rows = J.A(hud, "rows").ToArray();
            Equal(4, rows.Length); Equal(1L, J.N(hud, "more"));
            Equal(true, J.S(rows[0], "detail")?.StartsWith("Need 1 ") == true);
            Equal("Equipment counts unavailable", J.S(rows[1], "detail"));
            Equal("20 still needed", J.S(rows[2], "detail"));
            goals.FarmingHudSelection = ["/Cell", "/Gun"];
            foreach (var confirmed in new[] { false, true })
            {
                var selected = J.A(checkedView.FarmingHudGoals(goals, confirmed), "rows").ToArray();
                Equal(2, selected.Length);
                Equal(J.S(rows[2], "name"), J.S(selected[0], "name"));
                Equal(J.S(rows[1], "name"), J.S(selected[1], "name"));
                Equal(confirmed ? "20 still needed" : "", selected[0]!["detail"]!.ToString());
            }
            Equal(true, checkedView.FarmingHudGoals(new(), true) == null);
            var box = OverlayLayout.Boxes(new("farming", hud, -1200, 60, 1200, 800, 1, 20, false)).Single();
            Equal(-386, box.X); Equal(76, box.Y); Equal(185, box.Height);
        }));
        test("Farming overlay positions respect work areas and select the display containing most of the companion", () =>
        {
            var primary = new System.Drawing.Rectangle(0, 20, 1000, 700);
            var left = new System.Drawing.Rectangle(-1000, -40, 1000, 760);
            var displays = new[] { (left, left with { Height = 720 }), (primary with { Y = 0, Height = 720 }, primary) };
            Equal(displays[0].Item2, OverlayLayout.FarmingDisplay(new(-600, 30, 800, 400), primary, displays));
            Equal(primary, OverlayLayout.FarmingDisplay(new(-400, 30, 800, 400), primary, displays));
            Equal(primary, OverlayLayout.FarmingDisplay(new(2100, 30, 80, 40), primary, displays));
            var request = new OverlayRequest("farming", Json("""{"confirmed":true,"rows":[{},{}]}"""), -1000, -40, 1000, 720, 1, 20, false);
            foreach (var (anchor, x, y) in new[] { ("top-left", -984, -24), ("top-center", -685, -24), ("top-right", -386, -24),
                ("bottom-left", -984, 569), ("bottom-center", -685, 569), ("bottom-right", -386, 569) })
            {
                var box = OverlayLayout.Boxes(request with { FarmingAnchor = anchor }).Single();
                Equal(new System.Drawing.Rectangle(x, y, 370, 95), box);
                var waiting = OverlayLayout.Boxes(request with { FarmingAnchor = anchor, Result = Json("""{"rows":[{},{}],"confirmed":false}""") }).Single();
                Equal(box, waiting);
                var small = OverlayLayout.Boxes(request with { Width = 140, Height = 70, Unit = 1.5, FarmingAnchor = anchor }).Single();
                Equal(new System.Drawing.Rectangle(-1000, -40, 140, 70), small);
            }
        });
        test("Overlay layout keeps four ordered panels aligned at game scale and monitor origin", () =>
        {
            var request = new OverlayRequest("rewards", Json("""{"cards":4}"""), -1920, 80, 1920, 1080, 1, 15, false);
            var boxes = OverlayLayout.Boxes(request);
            Equal(4, boxes.Length); Equal(-1440, boxes[0].X); Equal(568, boxes[0].Y);
            Equal(234, boxes[0].Width); Equal(86, boxes[0].Height);
            for (var i = 1; i < boxes.Length; i++) Equal(242, boxes[i].X - boxes[i - 1].X);
            Equal(true, boxes.SequenceEqual(OverlayLayout.Boxes(request with { RewardStyle = "collection" })));
            var compact = OverlayLayout.Boxes(request with { RewardStyle = "compact" });
            Equal(48, compact[0].Height); Equal(boxes[0].X, compact[0].X); Equal(boxes[0].Width, compact[0].Width);
            Equal(boxes[0].Y, compact[0].Y);
            var above = OverlayLayout.Boxes(request with { Above = true });
            var compactAbove = OverlayLayout.Boxes(request with { Above = true, RewardStyle = "compact" });
            Equal(208, above[0].Y); Equal(246, compactAbove[0].Y);
            Equal(168, compactAbove[1].Width); Equal(66, compactAbove[1].Height);
            Equal(140, compactAbove[2].Left - compactAbove[1].Right);
            Equal(compactAbove[0].Bottom, compactAbove[2].Bottom);
            request.Result["ownerSpace"] = true;
            var waiting = OverlayLayout.Boxes(request with { Above = true });
            Equal(above[0].Height + 18, waiting[0].Height);
            Equal(above[0].Bottom, waiting[0].Bottom);
            request.Result["ownerHints"] = J.Array(new[] { "You", "Ember", "Lotus", "Frost" });
            Equal(true, waiting.SequenceEqual(OverlayLayout.Boxes(request with { Above = true })));
            Equal(true, above.Zip(above.Skip(1)).All(pair => pair.First.Right <= pair.Second.Left));
        });
        test("Riven constants, count inference, negative grades and sign conflicts", () =>
        {
            Equal(50, RivenService.Data.Stats.Length); Equal(18, RivenService.Data.Stats.Count(s => s.Spliced)); Equal(50, RivenService.Data.Slugs.Count);
            var item = new GameItem { Uid = "/Gun", Name = "Gun", Kind = "Rifle", Category = "Primary", RivenClass = "rifle", Disposition = 1.4 };
            Equal((3, 0, 1), RivenService.Infer(item, [("Ammo Maximum", 56.9, false), ("Critical Chance", 167.4, false)]));
            Equal("A+", RivenService.Roll(item, "Zoom", -59.99 * 1.4 * .75 * .92, 3, 1, true)!.Grade);
            Equal(true, RivenService.Roll(item, "Damage", -100, 3, 1, true)!.SignConflict);
            Equal(true, RivenService.Roll(item, "Damage", 500, 2, 0, false)!.OutOfRange);
        });
        test("Riven OCR disambiguates wrapped stats, weapon boundaries and faction multipliers", () =>
        {
            Equal("Slide Critical Chance", OcrReader.StatAfter("Critical Chance for Slide Attack"));
            Equal("Magazine Capacity", OcrReader.StatAfter("Magazine . ~ v & Capacity"));
            var read = OcrReader.ParseRiven("Boltor Visi\n+165% Damage\nx1.45 Damage to Corpus\n-90% Recoil", ["Bo", "Bolto", "Boltor"]);
            Equal("Boltor", read.Weapon); Equal(3, read.Stats.Length); Equal(false, read.Stats[2].Negative); Equal(45.0, Math.Round(read.Stats[1].Value, 3));
        });
        test("Native bounded marker matching and image conversion agree with contracts", () =>
        {
            Equal(2, NativeEngine.Find([1, 2, 1, 2, 3], 5, [1, 2, 3])); Equal(-1, NativeEngine.Find([1, 2], 2, [1, 2, 3]));
            using var bitmap = new SkiaSharp.SKBitmap(1920, 1080, SkiaSharp.SKColorType.Bgra8888, SkiaSharp.SKAlphaType.Opaque); bitmap.Erase(SkiaSharp.SKColors.Black);
            Equal<RewardLayout?>(null, NativeEngine.Layout(bitmap, 1));
            for (var count = 1; count <= 4; count++)
            {
                bitmap.Erase(SkiaSharp.SKColors.Black); var left = 960 - count * 242 / 2;
                for (var slot = 0; slot < count; slot++) for (var y = 476; y <= 479; y++) for (var x = left + slot * 242 + 5; x < left + (slot + 1) * 242 - 5; x++) bitmap.SetPixel(x, y, new SkiaSharp.SKColor(110, 110, 110));
                Equal(count, NativeEngine.Layout(bitmap, 1)!.Cards); Equal(OcrReader.Layout(bitmap, 1), NativeEngine.Layout(bitmap, 1));
            }
        });
        test("Log parsing strips platform glyphs and does not invent identity", () =>
        {
            var signals = GameLog.Parse("0.1 Sys [Info]: Logged in Test\ue000").ToArray(); Equal("Test", signals.Single().Value); Equal<string?>(null, signals.Single().Id);
            Equal("0123456789abcdef01234567", GameLog.Parse("Logged in Test (0123456789abcdef01234567)").Single().Id);
            Equal(0, GameLog.Parse("Remote player 0123456789abcdef01234567 joined").Count());
            Equal("sync", GameLog.Parse("EndOfMatch.lua: Mission Succeeded").Single().Kind);
            Equal("duviri-item", GameLog.Parse("MapRedux.lua: /Lotus/Powersuits/Paladin/Paladin generated as an unowned Cave selection for category: 3").Single().Kind);
            Equal("rewards", GameLog.Parse("ProjectionRewardChoice.lua: Got rewards").Single().Kind);
            const string ownId = "0123456789abcdef01234567";
            Equal(false, GameLog.Candidates("Test\ue000 " + ownId, "Test").Single().Sure);
            Equal(0, GameLog.Candidates("Test2 " + ownId, "Test").Count());
            Equal(false, GameLog.Candidates("Test " + ownId + " abcdef0123456789abcdef01", "Test").First().Sure);
            Equal(true, GameLog.Candidates("VoidProjections: Sending reward info from " + ownId + " to host!", null).Single().Sure);
        });
        test("Memory JSON recovery never persists unrecognized secret fields", () =>
        {
            var bytes = Encoding.UTF8.GetBytes("\"MiscItems\":[],\"Suits\":[],\"LastInventorySync\":100,\"Token\":\"private-test\"}trailing"); var marker = bytes.AsSpan().IndexOf("\"LastInventorySync\""u8);
            var capture = MemoryProvider.Decode(bytes, marker, "fixture")!; Equal(100.0, capture.Snapshot.SourceTimestamp); Equal(false, capture.Snapshot.Complete);
            Equal(false, System.Text.Json.JsonSerializer.Serialize(capture.Snapshot).Contains("private-test", StringComparison.Ordinal));
            foreach (var invalid in new[] { "{\"Nested\":{\"MiscItems\":[],\"LastInventorySync\":123}}", "{\"MiscItems\":[],\"Nested\":{\"LastInventorySync\":123}}", "broken,\"MiscItems\":[],\"LastInventorySync\":123" })
            {
                var raw = Encoding.UTF8.GetBytes(invalid);
                Equal<MemoryCapture?>(null, MemoryProvider.Decode(raw, raw.AsSpan().IndexOf("\"LastInventorySync\""u8), "fixture"));
            }
            var suffixed = Encoding.UTF8.GetBytes(",\"LastInventorySync\":123,\"MiscItems\":[]}");
            Equal(123.0, MemoryProvider.Decode(suffixed, suffixed.AsSpan().IndexOf("\"LastInventorySync\""u8), "fixture")!.Snapshot.SourceTimestamp);
            Equal<MemoryCapture?>(null, MemoryProvider.Decode(suffixed, -1, "fixture"));
        });
        test("Artwork rejects arbitrary URLs and path traversal", () =>
        {
            Equal(true, ArtService.Allowed("https://cdn.warframestat.us/img/test.png")); Equal(false, ArtService.Allowed("https://cdn.warframestat.us.evil.test/img/test.png"));
            Equal(false, ArtService.Allowed("https://browse.wf/Lotus/Interface/%2e%2e/private.png")); Equal(false, ArtService.Allowed("http://127.0.0.1/private.png"));
            Equal("https://warframe.market/static/assets/sub_icons/warframe/generic_helmet_128x128.png", MarketService.SlotGlyph("Warframes", "/TenguHelmetComponent"));
            Equal("https://warframe.market/static/assets/sub_icons/blueprint_128x128.png", MarketService.SlotGlyph("Warframes", "/IronframeBlueprint"));
            Equal("Familial Debt-bond", CatalogLoader.Clean("FAMILIAL DEBT-BOND"));
            Equal(true, ArtService.AllowedRedirect("https://raw.githubusercontent.com/wfcd/warframe-items/master/data/img/GyrePrime.png"));
            Equal(false, ArtService.AllowedRedirect("https://raw.githubusercontent.com/other/repo/main/private.png"));
        });
        test("Catalog resolves equipment components, aliases, relic rewards and Plexus", () =>
        {
            var cat = Fixture(); Equal(3, cat.Items.Count); Equal(40L, cat.Items["/Mech"].MaxRank);
            Equal("/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint", cat.Aliases["/Lotus/Types/Recipes/WarframeRecipes/TestHelmetComponent"]);
            Equal("Test Prime Neuroptics", cat.Parts["/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint"].Name);
            Equal(10.0, cat.Relics["Lith T1"].Rewards.Values.Single().Chance["Radiant"]);
        });
        test("Vault status follows Kullervo Prime drops across relics, parts and sets", () => WithView((fixture, _) =>
        {
            var raw = new Dictionary<string, JsonNode>
            {
                ["Warframes"] = Json("""
                    [{"uniqueName":"/Kullervo","name":"Kullervo Prime","masterable":true,"isPrime":true,"vaulted":true,
                      "components":[{"uniqueName":"/Recipes/KullervoPrimeHelmetComponent"},{"uniqueName":"/Recipes/KullervoPrimeBlueprint"}]}]
                    """),
                ["Relics"] = Json("""
                    [
                      {"uniqueName":"/Old","name":"Axi K1 Intact","vaulted":true,
                       "rewards":[{"item":{"uniqueName":"/Recipes/KullervoPrimeHelmetBlueprint","name":"Kullervo Prime Neuroptics Blueprint"}}]},
                      {"uniqueName":"/Axi","name":"Axi K14 Intact","vaulted":true,"locations":[],
                       "drops":[{"location":"Void/Mithra","type":"Axi K14 Relic","chance":0.25}],
                       "rewards":[{"item":{"uniqueName":"/Recipes/KullervoPrimeHelmetBlueprint","name":"Kullervo Prime Neuroptics Blueprint"}}]},
                      {"uniqueName":"/Neo","name":"Neo A17 Intact","vaulted":true,
                       "rewards":[{"item":{"uniqueName":"/Recipes/KullervoPrimeBlueprint","name":"Kullervo Prime Blueprint"}}]}
                    ]
                    """)
            };
            // An already populated catalog must work without the optional export repair.
            CatalogLoader.RepairRelics(raw);
            var partial = Catalog.Build(raw);
            Equal(false, partial.Relics["Axi K14"].Vaulted);
            Equal(true, partial.Items["/Kullervo"].Vaulted);
            var drops = DropIndex.Build(new Dictionary<string, JsonNode>
            {
                ["missionRewards"] = Json("""
                    {"missionRewards":{"Void":{"Mot":{"rewards":[{"itemName":"Neo A17 Relic (Radiant)","chance":5}]}}}}
                    """)
            }, 11);
            var catalog = Catalog.Build(raw, drops);
            var view = new GameView(catalog, null, null, new(), fixture.Market);
            Equal("Neo A17 Relic (Radiant)", drops.RelicSources("Neo A17").Single().Item);
            Equal(false, view.RelicRow(catalog.Relics["Neo A17"])["vaulted"]!.GetValue<bool>());
            Equal(true, catalog.Relics["Axi K1"].Vaulted);
            var part = catalog.Parts[catalog.Aliases["/Recipes/KullervoPrimeHelmetComponent"]];
            Equal(false, part.Vaulted);
            Equal("Axi K14", part.Relics.First().Relic);
            Equal(false, view.Detail(part.Uid)!["vaulted"]!.GetValue<bool>());
            Equal(false, view.Primes().Single()!["vaulted"]!.GetValue<bool>());
            Equal(false, view.Mastery().Single(r => J.S(r, "uid") == "/Kullervo")!["vaulted"]!.GetValue<bool>());
        }));
        test("Vault status ignores stale, malformed, zero chance and unrelated reward listings", () =>
        {
            var raw = new Dictionary<string, JsonNode>
            {
                ["Relics"] = Json("""
                    [{"uniqueName":"/R","name":"Lith A1 Intact","vaulted":true,
                      "drops":[{"type":"Lith A14 Relic","chance":10,"location":"Earth"},{"type":"Lith A1 Relic","chance":0,"location":"Earth"}],
                      "rewards":[{"item":{"uniqueName":"/P","name":"Test Prime Part"}}]}]
                    """)
            };
            var tables = new Dictionary<string, JsonNode>
            {
                ["missionRewards"] = Json("""
                    {"missionRewards":{"Earth":{"Test":{"rewards":[
                      {"itemName":"Lith A14 Relic","chance":10},{"itemName":"Lith A1 Relic (Unknown)","chance":1},
                      {"itemName":"Lith A1 Relic","chance":0},{"itemName":"Lith A1 Relic","chance":110},{"itemName":"Lith A1 Relic","chance":"NaN"}]}}}}
                    """),
                ["cetusBountyRewards"] = Json("""{"cetusBountyRewards":[{"bountyLevel":"5 - 10","rewards":[{"itemName":"Lith A1 Relic","chance":10}]}]}""")
            };
            var stale = DropIndex.Build(tables, 11, new HashSet<string> { "cetusBountyRewards" });
            Equal(10d, stale.RelicSources("Lith A1").Single().Chance);
            Equal(true, Catalog.Build(raw, stale).Parts["/P"].Vaulted);
            Equal(false, Catalog.Build(raw, DropIndex.Build(tables, 11)).Parts["/P"].Vaulted);
        });
        test("Vault status retires old locations only when both feeds agree on all four eras and the set is vaulted", () =>
        {
            var raw = new Dictionary<string, JsonNode>
            {
                ["Warframes"] = Json("""
                    [{"uniqueName":"/Lavos","name":"Lavos Prime","masterable":true,"isPrime":true,"vaulted":true,
                      "components":[{"uniqueName":"/Recipes/LavosPrimeBlueprint"}]}]
                    """),
                ["Relics"] = Json("""
                    [
                      {"uniqueName":"/Old","name":"Axi P10 Intact","vaulted":false,"locations":[{"location":"Void/Mithra"}],
                       "rewards":[{"item":{"uniqueName":"/Recipes/LavosPrimeBlueprint","name":"Lavos Prime Blueprint"}}]},
                      {"uniqueName":"/New","name":"Axi K14 Intact","vaulted":true,
                       "drops":[{"type":"Axi K14 Relic","location":"Void/Mithra","chance":2}]}
                    ]
                    """)
            };
            var tables = new Dictionary<string, JsonNode>
            {
                ["missionRewards"] = Json("""{"missionRewards":{"Void":{"Mithra":{"rewards":[{"itemName":"Axi K14 Relic","chance":2}]}}}}""")
            };
            Equal(false, Catalog.Build(raw).Relics["Axi P10"].Vaulted);
            Equal(false, Catalog.Build(raw, DropIndex.Build(tables, 11)).Relics["Axi P10"].Vaulted);
            var rotation = tables["missionRewards"]["missionRewards"]!["Void"]!["Mithra"]!["rewards"]!.AsArray();
            foreach (var name in new[] { "Lith A14", "Meso S16", "Neo A17" })
            {
                var type = name + " Relic";
                raw["Relics"].AsArray().Add(J.Node(new { uniqueName = "/" + name, name = name + " Intact",
                    drops = new[] { new { type, location = "Void", chance = 2 } } }));
                rotation.Add(J.Node(new { itemName = type, chance = 2 }));
            }
            var drops = DropIndex.Build(tables, 11);
            var updated = Catalog.Build(raw, drops);
            Equal(true, updated.Relics["Axi P10"].Vaulted);
            Equal(true, updated.Parts["/Recipes/LavosPrimeBlueprint"].Vaulted);
            rotation.Add(J.Node(new { itemName = "Axi T1 Relic", chance = 3 }));
            Equal(false, Catalog.Build(raw, DropIndex.Build(tables, 11)).Relics["Axi P10"].Vaulted);
            raw.Remove("Warframes");
            Equal(false, Catalog.Build(raw, drops).Relics["Axi P10"].Vaulted);
        });
        test("Relic export repair reconstructs rewards when WFCD omits them", () =>
        {
            var raw = new Dictionary<string, JsonNode>
            {
                ["Relics"] = Json("""[{"uniqueName":"/Relic","name":"Lith T1 Intact"}]"""),
                ["ExportRelics"] = Json("""{"/Relic":{"era":"Lith","category":"T1","quality":"VPQ_BRONZE","rewardManifest":"/Table"}}"""),
                ["ExportRewards"] = Json("""{"/Table":[[{"type":"/Lotus/StoreItems/Recipes/FrameBlueprint","rarity":"RARE"}]]}"""),
                ["drops_relics"] = Json("""{"relics":[{"tier":"Lith","relicName":"T1","state":"Intact","rewards":[{"itemName":"Test Prime Blueprint","chance":2}]}]}""")
            };
            var mixed = raw.ToDictionary(entry => entry.Key, entry => entry.Value.DeepClone());
            mixed["Relics"]!.AsArray().Add(Json("""{"uniqueName":"/Other","name":"Meso V1 Intact","vaulted":false,"rewards":[{"item":{"uniqueName":"/Weapon","name":"Saved Prime Barrel"},"rarity":"Common","chance":25.33}]}"""));
            mixed["ExportRelics"]["/Other"] = Json("""{"era":"Meso","category":"V1","quality":"VPQ_BRONZE","rewardManifest":"/Table"}""");
            CatalogLoader.RepairRelics(raw); var cat = Catalog.Build(raw);
            Equal("Test Prime Blueprint", cat.Relics["Lith T1"].Rewards.Values.Single().Name);
            Equal(2.0, cat.Relics["Lith T1"].Rewards.Values.Single().Chance["Intact"]);
            CatalogLoader.RepairRelics(mixed);
            var repaired = Catalog.Build(mixed);
            Equal(1, repaired.Relics["Lith T1"].Rewards.Count);
            Equal("Saved Prime Barrel", repaired.Relics["Meso V1"].Rewards.Values.Single().Name);
            Equal(false, repaired.Relics["Meso V1"].Vaulted);
        });
        test("Mastery thresholds include Legendary ranks and negative XP is clamped", () =>
        {
            Equal((0L, 0L, 2500L), GameView.RankFor(0)); Equal((30L, 2250000L, 2397500L), GameView.RankFor(2250000));
            Equal((31L, 2397500L, 2545000L), GameView.RankFor(2397500));
        });
        test("Drop index retains mission rotation, bounty stage and conditional enemy chances", () =>
        {
            var drops = DropIndex.Build(new Dictionary<string, JsonNode>
            {
                ["missionRewards"] = Json("""{"missionRewards":{"Venus":{"Fossa":{"gameMode":"Assassination","rewards":{"A":[{"itemName":"Rhino Chassis Blueprint","chance":38.72}]}}}}}"""),
                ["modLocations"] = Json("""{"modLocations":[{"modName":"Vitality","enemies":[{"enemyName":"Lancer","enemyModDropChance":3,"chance":22}]}]}""")
            }, 11);
            var drop = drops.ForName("Rhino Chassis", true).Single(); Equal("Venus · Fossa", drop.Location); Equal("A", drop.Rotation);
            Equal(3.0, drops.ForName("vitality").Single().EnemyDropChance); Equal(2, drops.Available);
        });
        test("Market empty order sides remain unknown and corrupt prices fail", () =>
        {
            var price = MarketService.ParseOrders(Json("""{"data":{"sell":[{"platinum":20},{"platinum":10},{"platinum":30},{"platinum":100}],"buy":[]}}"""), 42);
            Equal<long?>(10, price.Sell); Equal<double?>(20, price.SellAvg); Equal<long?>(null, price.Buy);
            try { MarketService.ParseOrders(Json("""{"data":{"sell":[{"platinum":-1}],"buy":[]}}"""), 42); throw new Exception("Invalid price accepted"); } catch (IOException) { }
        });
        test("Manual timestamps, mastery, farming resources and details match source semantics", () => WithView((view, manual) =>
        {
            Equal(2L, view.Count("/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint"));
            manual.Counts["/Cell"] = new(999, 90); Equal(100L, view.Count("/Cell"));
            manual.Counts["/Cell"] = new(999, 110); Equal(999L, view.Count("/Cell"));
            Equal("mastered", view.Status(view.Catalog.Items["/Mech"]).Status);
            var detail = view.Detail("/Frame")!; Equal("item", J.S(detail, "kind")); Equal(1, J.A(detail, "parts").Count());
            var plan = new FarmingPlanner(view).Plan(view.Catalog.Items["/Frame"]);
            Equal(0L, plan.Parts[0].Builds); Equal(0, plan.Materials.Count); // crafted component is already present
            Equal(21L, FarmingPlanner.ArcaneCopies(5));
        }));
        test("Farming separates Chroma ingredients from their blueprints and queued builds", () => WithView((view, manual) =>
        {
            const string root = "/Lotus/Types/Recipes/WarframeRecipes/";
            const string systems = root + "ChromaSystemsComponent", volt = root + "VOLTHelmetComponent", saryn = root + "SarynSystemsComponent";
            const string systemsBp = root + "ChromaSystemsBlueprint", voltBp = root + "VOLTHelmetBlueprint", sarynBp = root + "SarynSystemsBlueprint";
            var cat = view.Catalog;
            cat.Items["/Chroma"] = new() { Uid = "/Chroma", Name = "Chroma", Category = "Warframes", Kind = "Warframe",
                Components = [new(systems, 1, "part", "Chroma Systems"), new(volt, 1, "part", "Volt Neuroptics")] };
            foreach (var (uid, name, bp) in new[] { (systems, "Chroma Systems", systemsBp), (volt, "Volt Neuroptics", voltBp), (saryn, "Saryn Systems", sarynBp) })
            {
                cat.Parts[uid] = new(uid, name, null, bp);
                cat.Aliases[uid] = cat.Aliases[bp] = uid;
            }
            cat.Recipes[sarynBp] = new(saryn, 1, 15000, 43200, []);
            cat.Recipes[systemsBp] = new(systems, 1, 15000, 43200, [new(saryn, "Saryn Systems", 1)]);
            cat.Recipes[voltBp] = new(volt, 1, 15000, 43200, [new("/Cell", "Orokin Cell", 2)]);
            var inv = view.Inventory! with { Complete = true, FoundryCaptured = true, Currencies = new(null, 50000, null, null),
                Counts = new() { [systemsBp] = 1, [sarynBp] = 1, ["/Cell"] = 2 } };
            JsonNode TaskFor(InventorySnapshot snapshot) =>
                new FarmingPlanner(new(cat, snapshot, null, manual, view.Market)).Detail("/Chroma")!;
            var task = TaskFor(inv);
            Equal("Get the Volt Neuroptics blueprint", J.S(task, "note"));
            JsonNode PendingTask(string id) => new FarmingPlanner(new GameView(cat, inv, null, manual, view.Market) {
                Pending = [new("reward:example", 1, id, [new("item", id, 1)])]
            }).Detail("/Chroma")!;
            Equal("pending", J.S(PendingTask(voltBp), "state"));
            Equal(true, PendingTask(saryn)["item"]?["parts"]?[0]?["recipe"]?["stock"] == null);
            Equal("missing", J.S(PendingTask("/Unrelated"), "state"));
            Equal(1L, J.N(PendingTask("/Unrelated")["item"]?["parts"]?[0]?["recipe"]?["stock"], "blueprints"));
            var part = task["item"]!["parts"]![0]!;
            Equal(0L, J.N(part["recipe"]?["stock"], "built", -1));
            Equal(1L, J.N(part["recipe"]?["stock"], "blueprints", -1));
            Equal(0L, J.N(part["recipe"]?["ingredients"]?[0], "have", -1));
            Equal(0L, J.N(J.A(task, "materials").Single(n => J.S(n, "uid") == saryn), "have", -1));
            inv.Counts[voltBp] = 1;
            Equal("resources", J.S(TaskFor(inv), "state"));
            Equal(false, J.B(TaskFor(inv)["item"]?["buildable"]));
            task = TaskFor(inv with { Foundry = [new(sarynBp, null)] });
            Equal("building", J.S(task, "state"));
            var queued = J.A(task, "materials").Single(n => J.S(n, "uid") == saryn);
            Equal("Chroma Systems", J.S(queued["forParts"]?[0]));
            Equal(1L, J.N(queued, "queued"));
            Equal(0L, J.N(queued, "have", -1));
            Equal(true, J.B(queued["component"]));
            inv.Counts[systems] = 1;
            task = TaskFor(inv);
            Equal("Craft Volt Neuroptics", J.S(task, "note"));
            Equal(false, J.A(task, "materials").Any(n => J.S(n, "uid") == saryn));
            Equal(15000L, J.N(task["credits"], "need"));
            inv.Counts.Remove(voltBp);
            task = TaskFor(inv with { Foundry = [new(voltBp, null)] });
            Equal("building", J.S(task, "state"));
            Equal(1L, J.N(task["item"]?["parts"]?[1]?["recipe"]?["stock"], "queued"));
            Equal(0, J.A(task, "materials").Count());
            var partial = TaskFor(inv with { Complete = false });
            Equal("pending", J.S(partial, "state"));
            Equal(true, partial["item"]?["parts"]?[0]?["recipe"]?["stock"] == null);
            Equal(true, TaskFor(inv with { FoundryCaptured = false })["item"]?["parts"]?[1]?["recipe"]?["stock"] == null);
            inv.Counts[volt] = 1;
            var ready = TaskFor(inv);
            Equal("Ready to build", J.S(ready, "note"));
            Equal(true, J.B(ready["item"]?["buildable"]));
            Equal(0, J.A(ready, "materials").Count());
        }));
        test("Farming counts batch output once and respects reusable blueprints", () => WithView((view, manual) =>
        {
            var item = view.Catalog.Items["/Frame"];
            var part = item.Components.Single();
            item.Components = [part with { Count = 5 }];
            var recipe = view.Catalog.Recipes[part.Uid] with { Quantity = 2, ConsumeOnUse = true };
            view.Catalog.Recipes[part.Uid] = recipe;
            var inv = view.Inventory! with { Complete = true, FoundryCaptured = true };
            FarmingPlan Plan(InventorySnapshot snapshot) =>
                new FarmingPlanner(new(view.Catalog, snapshot, null, manual, view.Market)).Plan(item);
            var unqueued = Plan(inv);
            Equal(2L, unqueued.Parts.Single().Builds);
            Equal(3L, unqueued.Parts.Single().Have);
            Equal(1L, unqueued.Parts.Single().ToCollect);
            var queued = Plan(inv with { Foundry = [new(part.Uid, null)] });
            Equal(2L, queued.Parts.Single().Crafting);
            Equal(1L, queued.Parts.Single().Builds);
            Equal(0L, queued.Parts.Single().ToCollect);
            Equal(2L, queued.Materials["/Cell"].Count);
            view.Catalog.Recipes[part.Uid] = recipe with { ConsumeOnUse = false };
            Equal(0L, Plan(inv).Parts.Single().ToCollect);
            Equal(2L, Plan(inv).Parts.Single().Builds);
        }));
        test("Item details distinguish absent inventory, partial stacks, known zero and saved counts", () => WithView((view, _) =>
        {
            var manual = new ManualState();
            var empty = new GameView(view.Catalog, null, null, manual, view.Market);
            var uid = view.Catalog.Items["/Frame"].Components.Single().Uid;
            Equal(true, empty.Detail(uid)!["exactHeld"] == null);
            Equal(false, J.B(new FarmingPlanner(empty).Detail("/Cell")!["held"]?["known"]));
            var partial = new GameView(view.Catalog, view.Inventory! with { Complete = false }, null, manual, view.Market);
            var relic = partial.Detail("Lith T1")!;
            Equal(2L, J.N(relic["counts"], "Intact"));
            Equal(true, relic["counts"]?["Radiant"] == null && relic["total"] == null);
            var full = new GameView(view.Catalog, view.Inventory! with { Complete = true }, null, manual, view.Market);
            Equal(0L, J.N(full.Detail("Lith T1")!["counts"], "Radiant", -1));
            Equal(2L, J.N(full.Detail("Lith T1"), "total"));
            manual.Counts[uid] = new(4, 90);
            Equal(4L, J.N(empty.Detail(uid), "exactHeld"));
            Equal(true, J.B(empty.Detail(uid)!["savedCount"]));
            Equal(false, J.B(full.Detail(uid)!["savedCount"]));
            Equal(1L, J.N(full.Detail(uid), "exactHeld"));
            Equal(4L, manual.Counts[uid].Count);
            view.Catalog.Lookup["/Mod"] = new("/Mod", "Fixture Mod", "Mods", null);
            var ranked = InventoryParser.Parse(Encoding.UTF8.GetBytes("""{"MiscItems":[],"Upgrades":[],"RawUpgrades":[{"ItemType":"/Mod","ItemCount":2}]}"""), "fixture", false);
            var mod = new GameView(view.Catalog, ranked, null, manual, view.Market);
            var held = new FarmingPlanner(mod).Detail("/Mod")!["held"];
            Equal(true, J.B(held?["known"])); Equal(2L, J.N(held, "count"));
            var incomplete = new GameView(view.Catalog, ranked with { OptionalQuantitySections = null }, null, manual, view.Market);
            Equal(false, J.B(new FarmingPlanner(incomplete).Detail("/Mod")!["held"]?["known"]));
        }));
        test("Search token prefixes and source-backed collection contracts", () => WithView((view, _) =>
        {
            Equal<int?>(2, GameView.MatchRank("Test Prime Neuroptics", "test neu"));
            Equal(1L, J.N(view.Collection(), "setsComplete")); Equal(1, J.A(view.Primes()).Count());
            Equal(1, J.A(view.Relics(true)).Count()); Equal(0L, J.N(view.InventoryRows()["currencies"], "platinum"));
        }));
    }
    private static Catalog Fixture() => Catalog.Build(new Dictionary<string, JsonNode>
    {
        ["Warframes"] = Json("""[{"uniqueName":"/Frame","name":"Test Prime","masterable":true,"isPrime":true,"components":[{"uniqueName":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetComponent"}]},{"uniqueName":"/Mech","name":"Test Mech","masterable":true,"type":"Necramech","maxLevelCap":30}]"""),
        ["Resources"] = Json("""[{"uniqueName":"/Cell","name":"Orokin Cell"}]"""),
        ["Relics"] = Json("""[{"uniqueName":"/Relic","name":"Lith T1 Intact","vaulted":false,"rewards":[{"item":{"uniqueName":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint","name":"Test Prime Neuroptics"},"rarity":"Rare","chance":2}]},{"uniqueName":"/RelicRadiant","name":"Lith T1 Radiant","rewards":[{"item":{"uniqueName":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint","name":"Test Prime Neuroptics"},"rarity":"Rare","chance":10}]}]"""),
        ["ExportRecipes"] = Json("""{"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint":{"resultType":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetComponent","num":1,"buildPrice":15000,"ingredients":[{"ItemType":"/Cell","ItemCount":2}]}}""")
    });
    private static void WithView(Action<GameView, ManualState> action)
    {
        var temp = Path.Combine(Path.GetTempPath(), "companion-services-" + Guid.NewGuid().ToString("N"));
        var market = new MarketService(temp, "pc", true);
        try
        {
            var inv = InventoryParser.Parse(Encoding.UTF8.GetBytes("""{"MiscItems":[{"ItemType":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetComponent","ItemCount":1},{"ItemType":"/Lotus/Types/Recipes/WarframeRecipes/TestHelmetBlueprint","ItemCount":1},{"ItemType":"/Cell","ItemCount":100},{"ItemType":"/Relic","ItemCount":2}],"Suits":[{"ItemType":"/Mech","XP":1600000}],"PremiumCredits":0,"LastInventorySync":100}"""), "fixture", true);
            var manual = new ManualState(); action(new(Fixture(), inv, null, manual, market), manual);
        }
        finally { market.DisposeAsync().AsTask().GetAwaiter().GetResult(); Directory.Delete(temp, true); }
    }
}
