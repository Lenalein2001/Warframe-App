#include "native.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <limits>
#include <vector>
#include <unordered_map>
#include <cstdlib>
#include "vendor/lzma/LzmaDec.h"

int wfc_abi_version() noexcept { return 1; }
int wfc_bgra_to_rgb(const std::uint8_t* pixels, int width, int height, int stride, std::uint8_t* output, std::size_t capacity) noexcept {
    if (!pixels || !output || width <= 0 || height <= 0 || width > 32768 || height > 32768 || stride < width * 4) return 0;
    const auto count = static_cast<std::size_t>(width) * height;
    if (count > 40000000 || capacity < count * 3) return 0;
    for (int y = 0; y < height; ++y) {
        const auto row = pixels + static_cast<std::size_t>(y) * stride;
        auto dest = output + static_cast<std::size_t>(y) * width * 3;
        for (int x = 0; x < width; ++x) {
            dest[x * 3] = row[x * 4 + 2]; dest[x * 3 + 1] = row[x * 4 + 1]; dest[x * 3 + 2] = row[x * 4];
        }
    }
    return 1;
}
std::int64_t wfc_unlzma(const std::uint8_t* data, std::size_t size, std::uint8_t* output, std::size_t capacity) noexcept {
    if (!data || !output || size < 13 || capacity == 0 || capacity > 32 * 1024 * 1024 || size > 32 * 1024 * 1024) return -1;
    std::uint64_t declared = 0; for (int i=0; i<8; ++i) declared |= std::uint64_t(data[5+i]) << (i*8);
    const bool unknown = declared == std::numeric_limits<std::uint64_t>::max();
    if (!unknown && declared > capacity) return -1;
    SizeT dest = unknown ? capacity : static_cast<SizeT>(declared); SizeT source = size - 13; ELzmaStatus status;
    ISzAlloc allocator{ [](ISzAllocPtr, size_t n) -> void* { return n <= 32 * 1024 * 1024 ? std::malloc(n) : nullptr; }, [](ISzAllocPtr, void* p) { std::free(p); } };
    auto result = LzmaDecode(output, &dest, data+13, &source, data, 5, LZMA_FINISH_END, &status, &allocator);
    if (result != SZ_OK || (unknown ? status != LZMA_STATUS_FINISHED_WITH_MARK : dest != declared)) return -1;
    return static_cast<std::int64_t>(dest);
}
std::int64_t wfc_find(const std::uint8_t* data, std::size_t size, const std::uint8_t* needle, std::size_t count) noexcept {
    if (!data || !needle || count == 0 || count > size) return -1;
    const auto end = data + size - count + 1;
    for (auto p = data; p < end;) {
        p = static_cast<const std::uint8_t*>(std::memchr(p, needle[0], static_cast<std::size_t>(end - p)));
        if (!p) return -1;
        if (std::memcmp(p, needle, count) == 0) return p - data;
        ++p;
    }
    return -1;
}
static bool valid(const void* p, int w, int h, int stride) noexcept {
    return p && w > 0 && h > 0 && w <= 16384 && h <= 16384 && stride >= w * 4 && stride <= 262144 && std::int64_t(w) * h <= 40000000;
}
// Match only isolated, full-height numerals on a teammate's gold name.
// Low bits mark ones, high bits mark zeroes. A fused glyph, a clipped
// character or stray foreground usually invalidates the entire alignment.
struct OwnerGlyphSpan { int left, right; };
struct OwnerSpelling { std::uint32_t stems, loops, zeros; };
static std::uint64_t owner_digits(const std::uint8_t* pixels, int w, int h, int stride, int count, int threshold, int min_red,
    std::array<OwnerGlyphSpan, 32>& spans, bool verify, const OwnerSpelling* check=nullptr) noexcept {
    auto ink = [&](int x, int y) {
        const auto p = pixels + std::size_t(y)*stride + x*4;
        return p[2] > p[1] && p[1]-p[0] >= threshold && p[2] >= min_red;
    };
    auto blank = [&](int x) {
        for (int y=0; y<h; ++y) if (ink(x,y)) return false;
        return true;
    };
    std::uint64_t result = 0;
    int index = 0;
    for (int x=0; x<w;) {
        if (blank(x)) { ++x; continue; }
        if (index >= count || x == 0) return 0;
        const int left = x;
        while (x<w && !blank(x)) ++x;
        if (x==w) return 0;
        const int slot = index++, width = x-left;
        // The stronger mask is a subset of the first one. Equal character
        // counts alone cannot establish alignment: a faint bridge can vanish
        // and split one glyph while an entire dim glyph disappears elsewhere.
        if (verify) {
            if (left < spans[slot].left || x > spans[slot].right) return 0;
        } else spans[slot] = {left, x};
        int top=h, bottom=-1;
        for (int u=left; u<x; ++u) for (int y=0; y<h; ++y) if (ink(u,y)) {
            top=std::min(top,y);
            bottom=std::max(bottom,y);
        }
        const int height=bottom-top+1;
        if (check) {
            // This pass can only reject an OCR spelling. A fused pair later
            // in the tag need not hide a tall digit where OCR saw a letter.
            // On tiny strips a run this wide covers several glyphs, so
            // even two readers can agree on a different numbered alias.
            if (h<=23 && width>=h) return 1;
            const auto bit = std::uint32_t(1)<<slot;
            if (height*100>=h*44 && height*100<=h*58 && width*100<=height*65) {
                if ((check->stems & bit) && width*100>=height*38) return 1;
                if ((check->loops & bit) && width*100>=height*47) return 1;
            }
            // A short, wide lowercase o is not a full-height zero. Only
            // trust this negative evidence on a completely segmented row.
            if ((check->zeros & bit) && height*100>=h*32 && height*100<=h*40 &&
                width*100>=height*72 && width<=height) result=1;
            continue;
        }
        // A 19 px font on a 27 px strip can leave just 12 rows of
        // ink. Still require full-sized stems or a narrow closed ring.
        if (height<9 || height*100<h*42 || height*100>h*58 || width*100<height*39 || width*100>height*64) continue;
        // A 1 has a central stem, a left flag and a wide foot. An i has
        // a gap, and a capital I either has two bars or no foot.
        int foot=0, flag=0;
        bool stem=true, ring=true;
        for (int y=0; y<height; ++y) {
            int first=width, last=-1, filled=0;
            for (int u=0; u<width; ++u) if (ink(left+u,top+y)) {
                first=std::min(first,u);
                last=u;
                ++filled;
            }
            if (!filled) { stem=ring=false; break; }
            if (y<height/3) {
                if (last*4>=width*3) stem=false;
                flag=std::max(flag,last-first+1);
            }
            if (y>=height-height/5) foot=std::max(foot,filled);
            if (y>=height/3 && y<height-height/5 &&
                (first<width/4 || last*4>=width*3 || filled*2>width)) stem=false;
            if (y>=height/4 && y<height-height/4 &&
                (first>width/5 || last<width-1-width/5 || filled*4>width*3 || ink(left+width/2,top+y))) ring=false;
            // A rounded tip can be a single antialiased pixel on small
            // text. Only accept it on the centerline of a closed ring.
            if ((y==0 || y==height-1) && (first==0 || last==width-1 ||
                (filled<2 && (height>14 || std::abs(2*first-width+1)>1)))) ring=false;
        }
        if (stem && flag*3>=width && foot*5>=width*4) result |= std::uint64_t(1)<<slot;
        if (ring && width*100>=height*48) result |= std::uint64_t(1)<<(32+slot);
    }
    return index==count ? result : 0;
}

int wfc_owner_digit_conflict(const std::uint8_t* pixels, int w, int h, int stride, int count,
    std::uint32_t stems, std::uint32_t loops, std::uint32_t zeros) noexcept {
    if (!valid(pixels,w,h,stride) || count<2 || count>32 || h<18 || h>64 || w>1536) return 0;
    std::array<OwnerGlyphSpan, 32> spans{};
    const OwnerSpelling spelling{stems,loops,zeros};
    return owner_digits(pixels,w,h,stride,count,25,100,spans,false,&spelling) != 0;
}

std::uint64_t wfc_owner_digits(const std::uint8_t* pixels, int w, int h, int stride, int count) noexcept {
    if (!valid(pixels,w,h,stride) || count<2 || count>32 || h<20 || h>168 || w>1536) return 0;
    // On warm backgrounds, dim pixels at the edges of a zero can join
    // it to its neighbor. Scale the brightness floor to the gold lettering,
    // leaving fine strokes on a plain dark panel alone.
    int min_red = 100;
    if (wfc_label_kind(pixels,w,h,stride)==2) {
        int peak = 0;
        for (int y=0; y<h; ++y) {
            auto p = pixels + std::size_t(y)*stride;
            for (int x=0; x<w; ++x, p+=4)
                if (p[2]>p[1] && p[1]-p[0]>=32) peak = std::max(peak,int(p[2]));
        }
        // On downscaled names even the brightest stroke is blended.
        const int percent = h < 25 ? 70 : 64;
        min_red = std::clamp((peak*percent+99)/100,100,126);
    }
    // Keep the antialiased edges of fine strokes, but require agreement
    // when the foreground threshold moves from roughly 1/3 to 2/5 of gold.
    std::array<OwnerGlyphSpan, 32> spans{};
    const auto shapes = owner_digits(pixels,w,h,stride,count,25,min_red,spans,false);
    if (shapes) return shapes & owner_digits(pixels,w,h,stride,count,32,min_red,spans,true);
    // A reduced HUD can leave holes in thin curves. Only retry if
    // the primary mask found no digits, never after conflicting spans.
    if (h>38) return 0;
    const auto dim = owner_digits(pixels,w,h,stride,count,15,90,spans,false);
    return dim ? dim & owner_digits(pixels,w,h,stride,count,25,90,spans,true) : 0;
}

int wfc_label_kind(const std::uint8_t* pixels, int w, int h, int stride) noexcept {
    if (!valid(pixels, w, h, stride)) return -1;
    // Only skip a strip if every RGB pixel is identical. A single faint
    // stroke still deserves a read. Neutral themes need luminance first.
    bool varied = false, neutral = true, gold = false;
    // A mostly dark strip can use luminance without losing antialiased gold
    // strokes to a narrow color mask. Textured strips still need gold isolation.
    const int limit = w * h / 5;
    int foreground = 0;
    for (int y = 0; y < h; ++y) {
        auto p = pixels + std::size_t(y) * stride;
        for (int x = 0; x < w; ++x, p += 4) {
            varied |= p[0] != pixels[0] || p[1] != pixels[1] || p[2] != pixels[2];
            if (std::abs(p[2] - p[0]) > 24 || std::abs(p[1] - p[0]) > 24) neutral = false;
            gold |= p[1] > p[0] + 30 && p[2] > p[0] + 48;
            if (foreground <= limit &&
                (p[1] > 64 || std::abs(p[2]-p[0]) > 12 || std::abs(p[1]-p[0]) > 12)) ++foreground;
            if (varied && !neutral && foreground > limit) return 2;
        }
    }
    return !varied ? 0 : neutral ? 1 : foreground <= limit && gold ? 3 : 2;
}
// On plain dark panels, red minus blue already isolates the lettering.
// Sharpening against the background can erase antialiased stroke edges.
static bool plain_dark_panel(const std::uint8_t* pixels, int w, int h, int stride) noexcept {
    const int limit = w * h / 5;
    int foreground = 0;
    bool gold = false;
    for (int y = 0; y < h; ++y) {
        auto p = pixels + std::size_t(y) * stride;
        for (int x = 0; x < w; ++x, p += 4) {
            if (p[1] > 64 || std::abs(p[2]-p[0]) > 12 || std::abs(p[1]-p[0]) > 12) {
                if (++foreground > limit) return false;
                gold |= p[2]-p[0] > 48;
            }
        }
    }
    return gold;
}
int wfc_prepare_bgra(std::uint8_t* pixels, int w, int h, int stride, int threshold) noexcept {
    if (!valid(pixels, w, h, stride) || threshold<0 || threshold>10) return 0;
    if (threshold == 10) {
        // Tiny gold letters can share the same hue as the art. Subtract
        // each column's lower quartile before enlarging the text strip.
        std::array<int, 64> column;
        if (h > static_cast<int>(column.size())) return 0;
        const auto light = [](const std::uint8_t* p) { return (p[2] + 2*p[1]) / 3; };
        for (int x = 0; x < w; ++x) {
            for (int y = 0; y < h; ++y)
                column[y] = light(pixels + std::size_t(y)*stride + x*4);
            std::nth_element(column.begin(), column.begin() + h/4, column.begin() + h);
            const int background = column[h/4] + 5;
            for (int y = 0; y < h; ++y) {
                auto p = pixels + std::size_t(y)*stride + x*4;
                const int ink = std::clamp((light(p) - background)*3, 0, 255);
                p[0] = p[1] = p[2] = static_cast<std::uint8_t>(255 - ink);
                p[3] = 255;
            }
        }
        return 1;
    }
    if (threshold == 9) {
        // The local pick is cream or white. Stretch just the highlights so
        // a bright scene behind the name doesn't turn into a block of ink.
        for (int y = 0; y < h; ++y) {
            auto p = pixels + std::size_t(y) * stride;
            for (int x = 0; x < w; ++x, p += 4) {
                const int light = (p[2] + 2*p[1]) / 3;
                p[0] = p[1] = p[2] = static_cast<std::uint8_t>(std::clamp((224-light)*4, 0, 255));
                p[3] = 255;
            }
        }
        return 1;
    }
    if (threshold == 8 && plain_dark_panel(pixels, w, h, stride)) threshold = 4;
    if (threshold == 8) {
        // A thin gold stroke stands out against its neighbors even where the
        // art is nearly the same color. Use the disposable crop's alpha byte
        // for luminance so the four samples need no extra image allocation.
        const int radius = std::max(2, int(std::round(3.0 * w / 242)));
        for (int y = 0; y < h; ++y) {
            auto p = pixels + std::size_t(y) * stride;
            for (int x = 0; x < w; ++x, p += 4)
                p[3] = static_cast<std::uint8_t>((3 * p[2] + 6 * p[1] + p[0]) / 10);
        }
        for (int y = 0; y < h; ++y) {
            auto row = pixels + std::size_t(y) * stride;
            const auto above = pixels + std::size_t(std::max(0, y-radius)) * stride;
            const auto below = pixels + std::size_t(std::min(h-1, y+radius)) * stride;
            for (int x = 0; x < w; ++x) {
                auto p = row + x * 4;
                const int near_luma = (row[4 * std::max(0, x-radius) + 3] + row[4 * std::min(w-1, x+radius) + 3] +
                    above[4*x+3] + below[4*x+3]) / 4;
                const int distance = std::abs(p[2]-196) + std::abs(p[1]-169) + std::abs(p[0]-92);
                p[0] = p[1] = p[2] = static_cast<std::uint8_t>(std::clamp(2 * distance + near_luma - p[3], 0, 255));
            }
        }
        for (int y = 0; y < h; ++y) {
            auto row = pixels + std::size_t(y) * stride;
            for (int x = 0; x < w; ++x) row[4*x+3] = 255;
        }
        return 1;
    }
    if (threshold == 7) {
        // Isolate gold by its channel differences, independent of brightness.
        // This keeps thin strokes visible over both pale and dark card art.
        for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) {
            auto p = pixels + std::size_t(y) * stride + x * 4;
            const int gold = p[1] - p[0] - std::abs(p[2] - p[1] - 25);
            p[0] = p[1] = p[2] = static_cast<std::uint8_t>(std::clamp(255 - 4 * gold, 0, 255));
            p[3] = 255;
        }
        return 1;
    }
    if (threshold >= 5) {
        // Isolate the default gold lettering from similarly bright artwork.
        // A wider color range retains antialiased strokes at low resolutions.
        const int contrast = threshold == 5 ? 2 : 1;
        for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) {
            auto p = pixels + std::size_t(y) * stride + x * 4;
            const auto distance = std::abs(p[2] - 196) + std::abs(p[1] - 169) + std::abs(p[0] - 92);
            p[0] = p[1] = p[2] = static_cast<std::uint8_t>(std::min(255, distance * contrast));
            p[3] = 255;
        }
        return 1;
    }
    int low=255,high=0;
    for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) {
        auto p = pixels + std::size_t(y) * stride + x * 4;
        int v = threshold==2 ? std::max(0,int(p[0])-p[2]) : threshold==3 ? std::max(0,int(p[2])-std::max(p[1],p[0])) : threshold==4 ? std::max(0,int(p[2])-p[0]) : (p[2]*19595+p[1]*38470+p[0]*7471+0x8000)>>16;
        low=std::min(low,v); high=std::max(high,v); p[0]=p[1]=p[2]=static_cast<std::uint8_t>(v); p[3]=255;
    }
    std::array<std::uint8_t,256> lut{}; const auto scale=high>low ? 255.0/(high-low) : 1.0;
    for (int i=0;i<256;++i) { auto v=high>low ? std::clamp(int(i*scale-low*scale),0,255) : i; if (threshold==1) v=v>110 ? 255 : 0; lut[std::size_t(i)]=static_cast<std::uint8_t>(255-v); }
    for (int y=0;y<h;++y) for (int x=0;x<w;++x) {
        auto p=pixels+std::size_t(y)*stride+x*4; p[0]=p[1]=p[2]=lut[p[0]];
    }
    return 1;
}
double wfc_similarity(const char* a, std::size_t na, const char* b, std::size_t nb) noexcept {
    if ((!a && na) || (!b && nb) || na > 4096 || nb > 4096) return -1;
    if (na + nb == 0) return 1;
    try {
        auto unicode = [](const char* text, std::size_t size) {
            std::vector<std::uint32_t> out;
            for (std::size_t p=0; p<size;) {
                auto first = static_cast<unsigned char>(text[p++]); std::uint32_t cp=first; int extra=0;
                if (first >= 0xf0) { cp=first&7; extra=3; } else if (first >= 0xe0) { cp=first&15; extra=2; } else if (first >= 0xc0) { cp=first&31; extra=1; }
                for (int j=0;j<extra;++j) { if (p>=size || (static_cast<unsigned char>(text[p])&0xc0)!=0x80) { cp=0xfffd; break; } cp=(cp<<6)|(static_cast<unsigned char>(text[p++])&63); }
                out.push_back(cp);
            }
            return out;
        };
        auto aa=unicode(a,na), bb=unicode(b,nb);
        std::unordered_map<std::uint32_t,std::vector<std::size_t>> index;
        for (std::size_t j=0;j<bb.size();++j) index[bb[j]].push_back(j);
        if (bb.size()>=200) for (auto it=index.begin();it!=index.end();) { if (it->second.size()>bb.size()/100+1) it=index.erase(it); else ++it; }
        std::vector<std::array<std::size_t,4>> queue{{0,aa.size(),0,bb.size()}}; std::size_t total=0;
        while (!queue.empty()) {
            auto range=queue.back(); queue.pop_back(); auto [alo,ahi,blo,bhi]=range;
            std::size_t best_i=alo,best_j=blo,best_size=0; std::vector<std::size_t> row(bb.size()+1),next(bb.size()+1);
            for (auto i=alo;i<ahi;++i) {
                std::fill(next.begin(),next.end(),0);
                auto found=index.find(aa[i]); if (found!=index.end()) for (auto j:found->second) {
                    if (j<blo) continue;
                    if (j>=bhi) break;
                    auto k=row[j]+1; next[j+1]=k; if (k>best_size) { best_i=i+1-k; best_j=j+1-k; best_size=k; }
                }
                row.swap(next);
            }
            while (best_i>alo && best_j>blo && aa[best_i-1]==bb[best_j-1]) { --best_i; --best_j; ++best_size; }
            while (best_i+best_size<ahi && best_j+best_size<bhi && aa[best_i+best_size]==bb[best_j+best_size]) ++best_size;
            if (best_size) { total+=best_size; if (alo<best_i && blo<best_j) queue.push_back({alo,best_i,blo,best_j}); if (best_i+best_size<ahi && best_j+best_size<bhi) queue.push_back({best_i+best_size,ahi,best_j+best_size,bhi}); }
        }
        return 2.0 * static_cast<double>(total) / static_cast<double>(aa.size()+bb.size());
    } catch (...) { return -1; }
}
namespace {
struct Frame {
    const std::uint8_t* data; int w, h, stride;
    int minimum_edge = 2;
    int luma(int x, int y) const { auto p = data + std::size_t(y) * stride + x * 4; return (p[2] * 299 + p[1] * 587 + p[0] * 114) / 1000; }
    std::pair<double, int> bar(double u, double x0, double x1) const {
        auto inset = (x1 - x0) * .1; auto a = std::max(0, int(x0 + inset)); auto b = std::min(w, int(x1 - inset));
        if (b <= a) return {0, -1};
        auto edge = std::max(minimum_edge, int(std::round(3.2 * u))); auto centre = h / 2.0 - 62.5 * u;
        std::pair<double, int> best{0, -1}; int previous = -1;
        for (int s = -8; s <= 8; ++s) {
            auto y = int(std::round(centre + s * .5 * u)); if (y == previous || y < edge || y + edge >= h) continue; previous = y;
            int lit = 0; for (int x = a; x < b; ++x) if (luma(x, y) - std::max(luma(x, y - edge), luma(x, y + edge)) >= 25) ++lit;
            auto coverage = double(lit) / (b - a); if (coverage > best.first) best = {coverage, y};
        }
        return best;
    }
    bool edges(int y, double left, double c, int cards) const {
        auto reach = std::max(4.0, c * .05); int judged = 0, breaks = 0, inner_judged = 0, inner_breaks = 0, faint_inner = 0;
        int thin_inner = 0;
        for (int j = 0; j <= cards; ++j) {
            auto edge = left + j * c; std::vector<int> beside;
            auto append = [&](double a, double b) { for (int x = std::max(0, int(a)); x < std::min(w, int(b)); ++x) beside.push_back(luma(x, y)); };
            if (j > 0) append(edge - 3 * reach, edge - reach);
            if (j < cards) append(edge + reach, edge + 3 * reach);
            if (beside.empty()) continue;
            std::sort(beside.begin(), beside.end()); auto level = beside[beside.size() / 2];
            auto even = std::count_if(beside.begin(), beside.end(), [level](int v) { return v * 4 >= level * 3; });
            if (level < 50 || std::size_t(even) * 5 < beside.size() * 4) continue;
            int dark = 0, faint = 0, dark_x = -1;
            for (int x = std::max(0, int(edge - reach)); x < std::min(w, int(edge + reach)); ++x) {
                const int value = luma(x, y);
                if (value * 20 < level * 13) { ++dark; dark_x = x; }
                if (level - value >= 25 && value * 4 <= level * 3) ++faint;
            }
            ++judged; if (dark >= 2) ++breaks;
            if (j > 0 && j < cards) {
                ++inner_judged;
                if (dark >= 2) { ++inner_breaks; continue; }
                if (faint >= 2) { ++faint_inner; continue; }
                if (c >= 128) continue;
                // Either row can carry the strongest contrast. A single
                // pixel gap must persist on a neighboring row with lit pixels
                // on both sides, so a black background or a speck cannot pass.
                if (dark != 1 || dark_x <= 0 || dark_x+1 >= w) continue;
                for (int other : {y-1, y+1}) {
                    if (other < 0 || other >= h || luma(dark_x, other)*20 >= level*13) continue;
                    if (std::min(luma(dark_x-1, other), luma(dark_x+1, other))*10 >= level*7) {
                        ++thin_inner;
                        break;
                    }
                }
            }
        }
        // Glare lifts the black level. Accept softer internal gaps only
        // with both outer edges strong and every predicted gap present.
        if (judged == cards + 1 && breaks - inner_breaks == 2 && inner_breaks + faint_inner == cards - 1) return true;
        // A downsampled gap can be one pixel wide. Require it on both
        // rows, plus a regular break at every other interior boundary.
        if (c < 128 && cards >= 3 && inner_judged == cards - 1) {
            if (thin_inner == 1 && inner_breaks == cards - 2) return true;
            if (judged == cards+1 && breaks-inner_breaks == 2 && thin_inner+inner_breaks == cards-1) return true;
            // A neighboring scale may align with both outside edges but
            // cannot explain a continuous bar at an interior boundary.
            if (inner_breaks + faint_inner < inner_judged) return false;
        }
        return judged >= 2 && breaks * 5 >= judged * 3 && (inner_judged == 0 || inner_breaks > 0);
    }
};
}
int wfc_reward_layout(const std::uint8_t* pixels, int w, int h, int stride, double configured, double* scale) noexcept {
    if (!valid(pixels, w, h, stride) || !scale || !std::isfinite(configured)) return -1;
    try {
        Frame frame{pixels, w, h, stride}; std::vector<double> scales{1, .95, 1.05, .9, 1.1, .85, 1.15, .8, 1.2, .75, 1.25, .7, .65, .6, .55, .5};
        if (configured > 0) { if (configured < .3 || configured > 2) return -1; std::erase(scales, configured); scales.insert(scales.begin(), configured); }
        // Keep the original thin-rail check first. A downsampled four-pixel
        // rail may bleed into both rows used for contrast at small scales.
        double solo = 0;
        for (int edge : {2, 3}) for (auto s : scales) {
            auto u = std::min(w / 1920.0, h / 1080.0) * s; auto c = 242 * u; auto mid = w / 2.0;
            if (edge == 3 && std::round(3.2 * u) >= 3) continue;
            frame.minimum_edge = edge;
            auto seen = [&](double from) { return frame.bar(u, mid + from * c, mid + (from + 1) * c).first >= .6; };
            int cards = seen(-2) || seen(1) ? 4 : seen(-1.5) || seen(.5) ? 3 : seen(-1) || seen(0) ? 2 : seen(-.5) ? 1 : 0;
            if (!cards) continue;
            auto left = mid - cards * c / 2; auto row = frame.bar(u, left, left + cards * c).second;
            if (row < 0 || !frame.edges(row, left, c, cards)) continue;
            // A bright middle card can pass the solo check before the
            // neighboring rails resolve at their actual scale.
            if (cards == 1) {
                if (!solo) solo = s;
                continue;
            }
            *scale = s;
            return cards;
        }
        if (solo) { *scale = solo; return 1; }
        return 0;
    } catch (...) { return -1; }
}
