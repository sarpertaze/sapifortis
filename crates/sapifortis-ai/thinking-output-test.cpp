#include "thinking-output.h"

#include <cstdio>
#include <string>
#include <string_view>

int main() {
    using sapifortis::thinking_answer;
    using sapifortis::thinking_final_answer;
    using sapifortis::thinking_scalar;
    constexpr std::string_view recovered = "[Reasoning]\n9 + 7 - 4 = 12\n[Answer]\n12\n</think>\n\n12";
    constexpr std::string_view control = "uncounted reasoning output</think>\nParis";
    const std::string oversized = "</think>\n" + std::string(sapifortis::max_final_bytes + 1, 'x');
    const bool passes[] = {
        thinking_answer(recovered) == "12",
        thinking_answer("hidden\n </THINK> \r\n Paris. \n") == "Paris.",
        thinking_answer(control, control.find('\n')) == "Paris",
        !thinking_answer(control),
        !thinking_answer("Paris"),
        !thinking_answer("hidden\n</think>\n"),
        !thinking_answer("hidden\n</think>\n<think>resumed reasoning"),
        !thinking_answer("hidden\n</think>\n[Reasoning]resumed reasoning"),
        !thinking_answer("hidden\n</think>\n&lt;think>resumed reasoning"),
        !thinking_answer("reasoning quotes code:\n```xml\n</think>\n```\nnot a final response"),
        thinking_answer("first phase\n</think>\n[reasoning]\n</think>\nlast answer") == "last answer",
        !thinking_answer(oversized),
        thinking_final_answer(" \r\n 12\n") == "12",
        !thinking_final_answer("private words\n</think>\n12"),
        !thinking_final_answer("&LT;/analysis>result"),
        !thinking_final_answer("<|im_start|>assistant\nanswer"),
        thinking_scalar(" -12,25\n", "Unrelated") == "-12,25",
        thinking_scalar(u8"Gr\u00f6n", u8"Boken \u00e4r gr\u00f6n.") == u8"Gr\u00f6n",
        !thinking_scalar("Bora follows", "Bora follows"),
        !thinking_scalar("Bora", "Boracay or Ali"),
        !thinking_scalar("Bora", "name_Bora"),
        !thinking_scalar("12e4", "12e4"),
        !thinking_scalar("?", "?"),
    };
    for (std::size_t index = 0; index < sizeof(passes) / sizeof(passes[0]); ++index) {
        if (!passes[index]) {
            std::fprintf(stderr, "Thinking output case %zu failed.\n", index + 1);
            return 1;
        }
    }
    std::printf("%zu native Thinking output cases passed.\n", sizeof(passes) / sizeof(passes[0]));
    return 0;
}
