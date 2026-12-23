#include "native.h"
#include "reward_geometry.h"
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Globalization.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Storage.Streams.h>
#include <array>
#include <chrono>
#include <cmath>
#include <cstring>
#include <string>

namespace {
using namespace winrt::Windows;
using namespace Media::Ocr;

OcrEngine english_engine() {
    for (auto const& language : OcrEngine::AvailableRecognizerLanguages()) {
        if (language.LanguageTag().starts_with(L"en-"))
            return OcrEngine::TryCreateFromLanguage(language);
    }
    return nullptr;
}
}

WFC_API int wfc_read_reward_labels(const std::uint8_t* pixels, std::size_t size, int width, int strip_height,
    int cards, char* output, std::size_t capacity) noexcept {
    if (!pixels || !output || cards < 1 || cards > 4 || width < 16 || width > 1024 ||
        strip_height < 16 || strip_height > 512 || size != static_cast<std::size_t>(width * strip_height * cards))
        return 0;
    try {
        winrt::init_apartment(winrt::apartment_type::multi_threaded);
        struct apartment_guard { ~apartment_guard() { winrt::uninit_apartment(); } } guard;
        const auto engine = english_engine();
        if (!engine) return 0;
        using namespace Graphics::Imaging;
        Storage::Streams::Buffer buffer(static_cast<uint32_t>(size));
        buffer.Length(static_cast<uint32_t>(size));
        std::memcpy(buffer.data(), pixels, size);
        auto bitmap = SoftwareBitmap::CreateCopyFromBuffer(buffer, BitmapPixelFormat::Gray8, width, strip_height * cards);
        const auto operation = engine.RecognizeAsync(bitmap);
        if (operation.wait_for(std::chrono::milliseconds(160)) != Foundation::AsyncStatus::Completed) {
            operation.Cancel();
            return 0;
        }
        std::array<std::string, 4> labels;
        std::array<Foundation::Rect, 4> previous{};
        std::array<bool, 4> incomplete{};
        for (auto const& line : operation.GetResults().Lines()) {
            for (auto const& word : line.Words()) {
                const auto box = word.BoundingRect();
                if (!std::isfinite(box.X) || !std::isfinite(box.Width) || box.X < 0 || box.Width <= 0 ||
                    box.X + box.Width > static_cast<float>(width) ||
                    !std::isfinite(box.Y) || !std::isfinite(box.Height) || box.Y < 0 ||
                    box.Y >= static_cast<float>(cards * strip_height) || box.Height <= 0) return 0;
                const int slot = static_cast<int>(box.Y) / strip_height;
                if (box.Y + box.Height > static_cast<float>((slot + 1) * strip_height)) return 0;
                auto& label = labels[slot];
                const auto token = winrt::to_string(word.Text());
                const auto& last = previous[slot];
                if ((token == "Blueprint" || token == "blueprint") &&
                    (label.ends_with("Prime") || label.ends_with("prime")) &&
                    reward_ocr::missing_word({pixels, size}, width, static_cast<int>(last.X + last.Width),
                        static_cast<int>(last.Y), static_cast<int>(last.Height), static_cast<int>(box.Y)))
                    incomplete[slot] = true;
                previous[slot] = box;
                if (!label.empty()) label += ' ';
                label += token;
                if (label.size() > 512 || label.find_first_of("\r\n") != std::string::npos) return 0;
            }
        }
        std::string text;
        for (int i = 0; i < cards; ++i) {
            if (i) text += '\n';
            if (!incomplete[i]) text += labels[i];
        }
        if (text.size() > capacity) return 0;
        std::memcpy(output, text.data(), text.size());
        return static_cast<int>(text.size());
    } catch (...) {
        // Windows OCR is optional. This also covers absent language packs.
        return 0;
    }
}
