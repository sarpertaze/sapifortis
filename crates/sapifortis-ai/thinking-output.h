#pragma once

#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>

namespace sapifortis {
constexpr std::string_view thinking_open = "<think>";
constexpr std::string_view thinking_close = "</think>";
constexpr std::size_t max_final_bytes = 32768;

inline std::string lowercase_ascii(std::string_view text) {
    std::string lower(text);
    for (auto & ch : lower) {
        if (ch >= 'A' && ch <= 'Z') ch += 'a' - 'A';
    }
    return lower;
}

inline std::string_view trim_thinking_text(std::string_view value) {
    const auto start = value.find_first_not_of(" \t\r\n");
    if (start == std::string_view::npos) return {};
    return value.substr(start, value.find_last_not_of(" \t\r\n") - start + 1);
}

inline std::optional<std::string_view> thinking_final_answer(std::string_view value) {
    const auto answer = trim_thinking_text(value);
    if (answer.empty() || answer.size() > max_final_bytes) return std::nullopt;
    const auto lower = lowercase_ascii(answer);
    for (const auto marker : {"<think", "</think", "<analysis", "</analysis", "<reasoning", "</reasoning",
                              "&lt;think", "&lt;/think", "&lt;analysis", "&lt;/analysis", "&lt;reasoning", "&lt;/reasoning",
                              "[thinking]", "[analysis]", "[reasoning]", "<|im_", "<tool_call"}) {
        if (lower.find(marker) != std::string::npos) return std::nullopt;
    }
    return answer;
}

inline bool thinking_word_byte(unsigned char value) {
    return value >= 128 || (value >= 'a' && value <= 'z') || (value >= 'A' && value <= 'Z');
}

inline std::optional<std::string_view> thinking_scalar(std::string_view draft, std::string_view prompt) {
    const auto value = trim_thinking_text(draft);
    if (value.empty() || value.size() > 48) return std::nullopt;
    const auto numeric = value.front() == '+' || value.front() == '-' ? value.substr(1) : value;
    const auto whole = numeric.find_first_not_of("0123456789");
    const auto whole_size = whole == std::string_view::npos ? numeric.size() : whole;
    if (whole_size && whole_size <= 12) {
        if (whole == std::string_view::npos) return value;
        const auto fraction = numeric.substr(whole + 1);
        if ((numeric[whole] == '.' || numeric[whole] == ',') && !fraction.empty() && fraction.size() <= 6 &&
            fraction.find_first_not_of("0123456789") == std::string_view::npos) return value;
    }
    for (const unsigned char ch : value) if (!thinking_word_byte(ch)) return std::nullopt;
    const auto lower = lowercase_ascii(prompt);
    const auto word = lowercase_ascii(value);
    for (auto start = lower.find(word); start != std::string::npos; start = lower.find(word, start + word.size())) {
        const auto end = start + word.size();
        const auto part_of_word = [](unsigned char ch) { return thinking_word_byte(ch) || ch == '_' || (ch >= '0' && ch <= '9'); };
        if ((!start || !part_of_word(lower[start - 1])) && (end == lower.size() || !part_of_word(lower[end]))) return value;
    }
    return std::nullopt;
}

inline std::optional<std::string_view> thinking_answer(std::string_view generated,
                                                      std::size_t control_boundary = std::string_view::npos) {
    const std::string lower = lowercase_ascii(generated);
    auto boundary = control_boundary;
    std::string_view fence;
    for (std::size_t start = 0; start < lower.size();) {
        const auto end = lower.find('\n', start);
        const auto line = std::string_view(lower).substr(start, end == std::string::npos ? end : end - start);
        const auto first = line.find_first_not_of(" \t\r");
        const auto trimmed = first == std::string_view::npos ? std::string_view{} :
            line.substr(first, line.find_last_not_of(" \t\r") - first + 1);
        const auto prefix = trimmed.substr(0, 3);
        if (prefix == "```" || prefix == "~~~") {
            if (fence.empty()) fence = prefix;
            else if (fence == prefix) fence = {};
        } else if (fence.empty() && trimmed == thinking_close && (boundary == std::string_view::npos || start > boundary)) {
            boundary = start + first + thinking_close.size();
        }
        if (end == std::string::npos) break;
        start = end + 1;
    }
    if (boundary == std::string::npos) return std::nullopt;

    if (boundary > generated.size()) return std::nullopt;
    return thinking_final_answer(generated.substr(boundary));
}
} // namespace sapifortis
