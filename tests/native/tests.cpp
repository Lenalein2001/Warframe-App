#include "native.h"
#include "reward_geometry.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>
#include <chrono>
#include <cstring>
#include <source_location>
#include <string>
#ifdef _WIN32
#include <windows.h>
#else
#include <unistd.h>
#include <sys/wait.h>
#include <signal.h>
#endif
static void check(bool ok, const std::source_location where = std::source_location::current()) {
    if (!ok) {
        std::cerr << "Native regression failed at line " << where.line() << std::endl;
        throw std::runtime_error("Native regression failed");
    }
}
static void memory_test() {
    // Heap allocation exercises real OS reads without inspecting another application's data.
    const char* fixture = "{\"LastInventorySync\":123,\"MiscItems\":[],\"nativeFixture\":\"wfc-regression-7d91\"}";
    std::vector<std::uint8_t> allocation(std::strlen(fixture) + 2, 0);
    std::memcpy(allocation.data() + 1, fixture, std::strlen(fixture));
#ifndef _WIN32
    // The OS reader observes this allocation without a C++ pointer argument. Make its
    // contents escape so optimizing compilers cannot elide or delay the fixture stores.
    asm volatile("" : : "r"(allocation.data()) : "memory");
#endif
    bool found = false;
    const auto candidate = [](const std::uint8_t* bytes, std::size_t size, std::size_t marker, void* context) -> int {
        const char expected[] = "wfc-regression-7d91";
        if (marker < size && wfc_find(bytes, size, reinterpret_cast<const std::uint8_t*>(expected), sizeof(expected) - 1) >= 0) {
            *static_cast<bool*>(context) = true;
            return 0;
        }
        return 1;
    };
    const auto progress = [](std::uint64_t, void*) -> int { return 1; };
#ifdef _WIN32
    const auto pid = static_cast<int>(GetCurrentProcessId());
#else
    const auto pid = static_cast<int>(getpid());
#endif
    const auto result = wfc_scan_memory(pid, candidate, progress, &found);
    std::cout << "Process reader fixture: status " << result << ", found " << found << std::endl;
    check(result == 1 && found);
    check(std::memcmp(allocation.data() + 1, fixture, std::strlen(fixture)) == 0);
    const auto cancel = [](std::uint64_t, void*) -> int { return 0; };
    check(wfc_scan_memory(pid, candidate, cancel, &found) == 1);
    check(wfc_scan_memory(-1, candidate, progress, &found) == -2);
}
static void reject_other_process() {
    bool read = false;
    const auto candidate = [](const std::uint8_t*, std::size_t, std::size_t, void* context) -> int { *static_cast<bool*>(context) = true; return 0; };
    const auto progress = [](std::uint64_t, void*) -> int { return 1; };
#ifdef _WIN32
    wchar_t executable[32768]{}; check(GetModuleFileNameW(nullptr, executable, 32768) != 0);
    std::wstring command = L"\"" + std::wstring(executable) + L"\" --wait";
    STARTUPINFOW startup{}; startup.cb = sizeof(startup); PROCESS_INFORMATION child{};
    check(CreateProcessW(executable, command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &startup, &child));
    const auto result = wfc_scan_memory(static_cast<int>(child.dwProcessId), candidate, progress, &read);
    TerminateProcess(child.hProcess, 0); WaitForSingleObject(child.hProcess, 5000);
    CloseHandle(child.hThread); CloseHandle(child.hProcess);
#else
    const auto child = fork(); check(child >= 0);
    if (child == 0) { sleep(30); _exit(0); }
    const auto result = wfc_scan_memory(static_cast<int>(child), candidate, progress, &read);
    kill(child, SIGTERM); waitpid(child, nullptr, 0);
#endif
    check(result == -1 && !read);
}
int main(int argc, char** argv) {
    {
        std::array<std::uint8_t, 120 * 60> sheet;
        sheet.fill(255);
        auto missing = [&](int next) { return reward_ocr::missing_word(sheet, 120, 45, 5, 15, next); };
        check(!missing(28));
        for (int x = 56; x < 97; ++x) sheet[8 * 120 + x] = 0;
        check(!missing(28)); // Thin noise is not a word.
        for (int x = 56; x < 97; x += 2)
            for (int y = 7; y < 19; ++y) sheet[y * 120 + x] = 0;
        check(missing(28));
        check(!missing(6)); // A single line already accounts for the ink.
        check(!reward_ocr::missing_word(sheet, 120, 45, 55, 15, 80));
    }
#ifdef _WIN32
    if (argc == 2 && std::strcmp(argv[1], "--wait") == 0) { Sleep(30000); return 0; }
#else
    (void)argc; (void)argv;
#endif
    reject_other_process();
    const std::uint8_t color_rows[] = {1,2,3,255,4,5,6,255,99,99,99,99,7,8,9,255,10,11,12,255,99,99,99,99};
    std::uint8_t rgb[12]{};
    check(wfc_bgra_to_rgb(color_rows, 2, 2, 12, rgb, sizeof(rgb)) == 1);
    const std::uint8_t expected_rgb[] = {3,2,1,6,5,4,9,8,7,12,11,10};
    check(std::memcmp(rgb, expected_rgb, sizeof(rgb)) == 0);
    check(wfc_bgra_to_rgb(color_rows, 2, 2, 12, rgb, 11) == 0);
    check(wfc_bgra_to_rgb(color_rows, 2, 2, 7, rgb, sizeof(rgb)) == 0);
    check(wfc_bgra_to_rgb(nullptr, 2, 2, 12, rgb, sizeof(rgb)) == 0);
    memory_test();
    check(wfc_abi_version() == 1);
    const std::uint8_t data[]{1,2,1,2,3}; const std::uint8_t needle[]{1,2,3};
    check(wfc_find(data, 5, needle, 3) == 2); check(wfc_find(data, 2, needle, 3) == -1); check(wfc_find(nullptr, 0, needle, 3) == -1);
    check(std::abs(wfc_similarity("abc", 3, "axc", 3) - 2.0/3) < 1e-9); check(wfc_similarity("", 0, "", 0) == 1);
    std::vector<std::uint8_t> pixels(1920*1080*4, 0); double scale = 0;
    check(wfc_reward_layout(pixels.data(), 1920, 1080, 7680, 1, &scale) == 0);
    for (int cards=1; cards<=4; ++cards) {
        std::fill(pixels.begin(), pixels.end(), 0);
        int left = 960 - cards * 242 / 2;
        for (int k=0; k<cards; ++k) for (int y=476; y<=479; ++y) for (int x=left+k*242+5; x<left+(k+1)*242-5; ++x) {
            auto p = pixels.data() + (y*1920+x)*4; p[0]=p[1]=p[2]=110; p[3]=255;
        }
        check(wfc_reward_layout(pixels.data(), 1920, 1080, 7680, 1, &scale) == cards); check(scale == 1);
    }
    // At 1536x864 the rail can span four rows including its antialiased
    // edges. A continuous HUD bar with the same outer bounds is not a row.
    constexpr int width = 1536, height = 864;
    std::vector<std::uint8_t> smallFrame(width * height * 4);
    auto rails = [&](int cards, int gap, int omit) {
        std::fill(smallFrame.begin(), smallFrame.end(), 0);
        const double unit = .8 * .85, pitch = 242 * unit, left = width / 2 - cards * pitch / 2;
        for (int y=388; y<=391; ++y) for (int x=int(left)+4; x<int(left+cards*pitch)-4; ++x) {
            int level = (y == 388 || y == 391) ? 92 : 108;
            for (int i=1; i<cards; ++i)
                if (i != omit && std::abs(x-left-i*pitch)<4) level = gap;
            auto p = smallFrame.data() + (y*width+x)*4;
            p[0]=p[1]=p[2]=static_cast<std::uint8_t>(level); p[3]=255;
        }
        return wfc_reward_layout(smallFrame.data(), width, height, width*4, .85, &scale);
    };
    for (int cards : {3, 4}) {
        check(rails(cards, 0, 0)==cards);
        check(rails(cards, 76, 0)==cards);
        check(rails(cards, 76, 1)==0);
        check(rails(cards, 108, 0)==0);
    }
    // At 540p the two outside edges blend into the card artwork.
    // A single dark speck must not count as a second separator.
    auto narrow = [&](int rows, bool other) {
        std::vector<std::uint8_t> image(960*540*4);
        for (int y=241; y<243; ++y) for (int x=327; x<633; ++x) {
            const bool gap = (x==426 && y<241+rows) || (other && x>=533 && x<=535);
            auto p = image.data() + (y*960+x)*4;
            p[0]=p[1]=p[2]=gap ? 38 : 76;
        }
        return wfc_reward_layout(image.data(), 960, 540, 960*4, .9, &scale);
    };
    check(narrow(2, true)==3);
    check(narrow(1, true)==0);
    check(narrow(2, false)==0);
    // At small scales, accept one compressed gap alongside a thin one
    // only when both rows agree and the outer edges are visible.
    auto compressed = [&](int rows, bool outside) {
        std::vector<std::uint8_t> image(1024*576*4);
        for (int y=259; y<=260; ++y) for (int x=outside ? 350 : 300; x<674; ++x) {
            int level = 72;
            if (x==457) level = 45;
            if (y < 259+rows && x>=565 && x<=567) level = x==566 ? 46 : 51;
            auto p = image.data() + (y*1024+x)*4;
            p[0]=p[1]=p[2]=static_cast<std::uint8_t>(level);
        }
        return wfc_reward_layout(image.data(), 1024, 576, 4096, .85, &scale);
    };
    check(compressed(2, true)==3);
    check(compressed(1, true)==0);
    check(compressed(2, false)==0);
    // A plausible solo rail at the configured scale must not obscure
    // the three actual cards at the game's current scale.
    std::vector<std::uint8_t> overlapping(pixels.size());
    auto draw = [&](int count, double u) {
        for (int k=0; k<count; ++k) {
            const double x0 = 960 + (k-count*.5)*242*u;
            const int row = int(std::round(540 - 62.5*u));
            for (int y=row-1; y<=row+1; ++y) for (int x=int(x0)+3; x<int(x0+242*u)-3; ++x) {
                auto p = overlapping.data() + (y*1920+x)*4;
                p[0]=p[1]=p[2]=105;
            }
        }
    };
    draw(1, 1);
    check(wfc_reward_layout(overlapping.data(),1920,1080,7680,1,&scale)==1);
    draw(3, .85);
    check(wfc_reward_layout(overlapping.data(),1920,1080,7680,1,&scale)==3);
    std::uint8_t gray[]{40,100,200,0, 20,30,40,0};
    check(wfc_prepare_bgra(gray, 2, 1, 8, 1)==1 && gray[0]==0 && gray[4]==255 && gray[3]==255);
    check(wfc_prepare_bgra(gray, 2, 1, 7, 0)==0);
    std::uint8_t strip[]{10,10,10,255,10,10,10,0,94, 10,10,10,255,10,10,10,255,75};
    check(wfc_label_kind(nullptr, 2, 2, 9)==-1 && wfc_label_kind(strip, 2, 2, 7)==-1);
    check(wfc_label_kind(strip, 2, 2, 9)==0); // Ignore alpha and row padding.
    strip[13] = 11;
    check(wfc_label_kind(strip, 2, 2, 9)==1); // Last pixel, one level of contrast.
    strip[15] = 196;
    check(wfc_label_kind(strip, 2, 2, 9)==2 && strip[15]==196);
    {
        std::array<std::uint8_t, 4*16*16> dark{};
        dark[0] = 78; dark[1] = 182; dark[2] = 220;
        check(wfc_label_kind(dark.data(), 16, 16, 64)==3);
        for (std::size_t i = 4; i < dark.size(); i += 4) {
            dark[i] = 50; dark[i+1] = 150; dark[i+2] = 200;
        }
        check(wfc_label_kind(dark.data(), 16, 16, 64)==2);
    }
    {
        constexpr int stride = 24*4 + 8;
        std::array<std::uint8_t, stride*27> name{};
        auto gold = [&](int x, int y) {
            auto p = name.data() + (y+5)*stride + x*4;
            p[0]=92; p[1]=169; p[2]=196;
        };
        // A 1 and a narrow 0. Check padding, ambiguous shapes and segmentation.
        for (int y=0; y<14; ++y) gold(5,y);
        for (int x=3; x<9; ++x) gold(x,13);
        gold(3,0); gold(4,0);
        for (int x=13; x<19; ++x) { gold(x,0); gold(x,13); }
        for (int y=1; y<13; ++y) { gold(12,y); gold(19,y); }
        const auto before = name;
        auto scan = [&]{ return wfc_owner_digits(name.data(),24,27,stride,2); };
        check(scan()==(1ull | (1ull<<33)) && before==name);
        // A faded small HUD still needs two aligned masks. A count mismatch
        // may only signal a possible zero, never supply a replacement.
        auto reduced = name;
        for (int y=0; y<27; ++y) for (int x=0; x<24; ++x) {
            auto p = reduced.data()+y*stride+x*4;
            if (p[2]) { p[0]=59; p[1]=87; p[2]=96; }
        }
        const auto faded = reduced;
        check(wfc_owner_digits(reduced.data(),24,27,stride,2)==(1ull | (1ull<<33)) && reduced==faded);
        check(!wfc_owner_digits(reduced.data(),24,27,stride,3));
        check(wfc_owner_digit_conflict(name.data(),24,27,stride,3,0,2,0) && before==name);
        check(wfc_owner_digit_conflict(name.data(),24,27,stride,2,1,0,0));
        check(!wfc_owner_digit_conflict(name.data(),24,27,stride,2,0,0,2));
        check(!wfc_owner_digit_conflict(nullptr,24,27,stride,3,1,2,0));
        check(!wfc_owner_digit_conflict(name.data(),24,27,90,3,1,2,0));
        check(!wfc_owner_digit_conflict(name.data(),24,27,stride,33,1,2,0));
        auto joined = name;
        for (int x=1; x<=22; ++x) {
            auto p = joined.data()+10*stride+x*4;
            p[0]=92; p[1]=169; p[2]=196;
        }
        check(wfc_owner_digit_conflict(joined.data(),24,22,stride,4,0,2,0));
        check(!wfc_owner_digits(joined.data(),24,22,stride,4));
        // A lowercase o beside a full-height digit can't be trusted as 0.
        auto shorter = name;
        for (int y=5; y<9; ++y)
            for (int x=12; x<20; ++x) shorter[y*stride+x*4+2]=0;
        check(wfc_owner_digit_conflict(shorter.data(),24,27,stride,2,0,0,2));
        check(!wfc_owner_digit_conflict(shorter.data(),24,27,stride,3,0,0,2));
        // Warm artwork plus a dim bridge between adjacent glyphs must not
        // merge the digits. A bridge as bright as the text is ambiguous.
        for (int y=0; y<27; ++y) for (int x=0; x<24; ++x) {
            auto p = name.data()+y*stride+x*4;
            if (!p[2]) { p[0]=42; p[1]=69; p[2]=89; }
        }
        for (int x=9; x<13; ++x) {
            auto p = name.data()+18*stride+x*4;
            p[0]=47; p[1]=90; p[2]=115;
        }
        check(scan()==(1ull | (1ull<<33)));
        for (int x=9; x<13; ++x) gold(x,13);
        check(!scan());
        name=before;
        check(!wfc_owner_digits(nullptr,24,27,stride,2) && !wfc_owner_digits(name.data(),24,27,90,2));
        check(!wfc_owner_digits(name.data(),24,27,stride,3) && !wfc_owner_digits(name.data(),24,27,stride,33));
        gold(7,0); gold(8,0); // capital I
        check(scan()==(1ull<<33));
        gold(16,6);
        check(!scan());
        name=before;
        gold(1,1);
        check(!scan());
        // A broad capital O or a shorter lowercase o is not a narrow zero.
        name=before;
        for (int y=0; y<14; ++y) {
            for (int x=12; x<23; ++x) std::fill_n(name.data()+(y+5)*stride+x*4,4,0);
        }
        for (int x=13; x<21; ++x) { gold(x,0); gold(x,13); }
        for (int y=1; y<13; ++y) { gold(12,y); gold(21,y); }
        check(scan()==1);
        for (int y=0; y<14; ++y) {
            for (int x=12; x<23; ++x) std::fill_n(name.data()+(y+5)*stride+x*4,4,0);
        }
        for (int x=13; x<18; ++x) { gold(x,6); gold(x,13); }
        for (int y=7; y<13; ++y) { gold(12,y); gold(18,y); }
        check(scan()==1);
    }
    {
        constexpr int width=46, height=27, stride=width*4;
        std::array<std::uint8_t, stride*height> name{};
        auto gold = [&](int x, int y, bool faint=false) {
            auto p = name.data() + (y+5)*stride + x*4;
            p[0]=faint ? 130 : 92; p[1]=faint ? 158 : 169; p[2]=faint ? 190 : 196;
        };
        auto one = [&](int x, bool faint=false) {
            for (int y=0; y<14; ++y) gold(x+2,y,faint);
            for (int i=0; i<6; ++i) gold(x+i,13,faint);
            gold(x,0,faint); gold(x+1,0,faint);
        };
        one(2); one(9);
        // The low threshold merges these two glyphs and sees the dim
        // glyph at x=19. At the high threshold the merge and dim glyph
        // disappear. Both masks see three runs, but slots do not align.
        gold(8,13,true);
        one(19,true);
        for (int x=32; x<38; ++x) { gold(x,0); gold(x,13); }
        for (int y=1; y<13; ++y) { gold(31,y); gold(38,y); }
        const auto before=name;
        check(wfc_owner_digits(name.data(),width,height,stride,3)==0 && name==before);
        // Recover the genuine same-slot digits when both masks split the
        // bridge and omit the dim glyph.
        std::fill_n(name.data()+(13+5)*stride+8*4,4,0);
        for (int y=0; y<14; ++y) {
            for (int x=19; x<25; ++x) std::fill_n(name.data()+(y+5)*stride+x*4,4,0);
        }
        check(wfc_owner_digits(name.data(),width,height,stride,3)==(3ull | (1ull<<34)));
        // Antialiased edges may shrink between masks without changing slots.
        gold(1,0,true);
        check(wfc_owner_digits(name.data(),width,height,stride,3)==(3ull | (1ull<<34)));
    }
    std::uint8_t strokes[]{92,169,196,0, 32,109,136,0, 155,155,155,0, 0,0,255,0, 23};
    check(wfc_prepare_bgra(strokes, 4, 1, 17, 7)==1);
    check(strokes[0]==0 && strokes[3]==255 && strokes[4]==0 && strokes[8]==255 && strokes[12]==255 && strokes[16]==23);
    check(wfc_prepare_bgra(strokes, 4, 1, 17, 11)==0);
    std::array<std::uint8_t, 9*65> columns{};
    for (int y=0; y<4; ++y) {
        std::fill_n(columns.data()+9*y, 3, 40);
        std::fill_n(columns.data()+9*y+4, 3, 120);
        columns[9*y+8] = 17;
    }
    columns[10] = columns[11] = 140;
    columns[14] = columns[15] = 220;
    check(wfc_prepare_bgra(columns.data(), 2, 65, 9, 10)==0);
    check(wfc_prepare_bgra(columns.data(), 2, 4, 9, 10)==1);
    check(columns[0]==255 && columns[4]==255 && columns[9]==0 && columns[13]==0 && columns[17]==17);
    std::uint8_t alias[]{173,227,245,0, 146,145,141,0, 170,198,204,0, 255,255,255,0};
    check(wfc_prepare_bgra(alias, 4, 1, 16, 9)==1);
    check(alias[0]==0 && alias[3]==255 && alias[4]==255 && alias[8]==96 && alias[12]==0);
    // The same muted stroke has more contrast on a dark field. A cropped
    // row may have padding and be smaller than the neighborhood radius.
    std::uint8_t muted[]{0,0,0,0, 0,0,0,0, 72,149,176,0, 0,0,0,0, 0,0,0,0, 31};
    auto dark = std::to_array(muted);
    check(wfc_prepare_bgra(dark.data(), 5, 1, 21, 8)==1 && dark[8]==0 && dark[0]==255 && dark[20]==31);
    muted[0]=35; // Tinted art should retain the local contrast filter.
    std::uint8_t flat[]{72,149,176,0};
    check(wfc_prepare_bgra(muted, 5, 1, 21, 8)==1 && wfc_prepare_bgra(flat, 1, 1, 4, 8)==1);
    check(muted[8]<flat[0] && muted[8]==muted[9] && muted[9]==muted[10] && muted[20]==31);
    check(muted[3]==255 && muted[11]==255 && muted[19]==255 && flat[3]==255);
    for (int variant : {5, 6}) {
        std::uint8_t gold[]{92,169,196,0, 102,179,206,0, 255,255,255,0};
        check(wfc_prepare_bgra(gold, 3, 1, 12, variant)==1);
        check(gold[0]==0 && gold[3]==255 && gold[4]==(variant==5 ? 60 : 30) && gold[8]==255);
    }
#ifdef _WIN32
    char output[128]{};
    check(wfc_read_reward_labels(gray, sizeof(gray), 400, 100, 4, output, sizeof(output))==0);
    check(wfc_read_reward_labels(nullptr, 0, 16, 16, 1, output, sizeof(output))==0);
#endif
    auto start=std::chrono::steady_clock::now();
    for (int i=0;i<100;++i) check(wfc_reward_layout(pixels.data(),1920,1080,7680,1,&scale)==4);
    std::cout << "Native regressions passed; 100 1080p layout reads: " << std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count() << " ms\n";
}
