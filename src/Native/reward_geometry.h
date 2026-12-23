#pragma once
#include <cstdint>
#include <span>

namespace reward_ocr {
// A wrapped component can be skipped entirely by the word recognizer.
// Check the "Prime" line for a word-sized band of ink beyond its last box.
// Input is a tightly packed, dark-on-white strip sheet.
inline bool missing_word(std::span<const std::uint8_t> pixels, int width, int right,
                         int top, int height, int next_top) noexcept {
    if (width <= 0 || right < 0 || right >= width || top < 0 || height < 4 ||
        static_cast<std::size_t>(top) + height > pixels.size() / width ||
        next_top < top || next_top - top < height) return false;
    int columns = 0;
    const auto start = static_cast<std::size_t>(top) * width;
    for (int x = right; x < width; ++x) {
        if (x - right < height / 6) continue;
        int ink = 0;
        for (int y = 0; y < height; ++y) {
            if (pixels[start + static_cast<std::size_t>(y) * width + x] < 128 && ++ink >= height / 10 + 1) {
                if (++columns >= height) return true;
                break;
            }
        }
    }
    return false;
}
}
