#include "worker-api.h"
#include "thinking-output.h"
#include "worker-vision.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <memory>
#include <string>
#include <vector>

#include <fcntl.h>
#include <intrin.h>
#include <io.h>
#include <windows.h>

namespace {
WorkerApi worker_api;
constexpr uint32_t max_text_bytes = 65536;
constexpr uint32_t max_hidden_thinking_tokens = 96;
constexpr int prompt_batch = 256;
constexpr uint64_t minimum_memory_budget = 256ULL * 1024 * 1024;
constexpr uint64_t maximum_memory_budget = 24ULL * 1024 * 1024 * 1024;
enum class sampling : uint32_t { standard, fast, thinking, vision };

// Inherited anonymous pipes only. Requests contain six uint32 fields followed
// by prefix, user text, and suffix. Responses are a kind, uint32 length, bytes.
bool emit(char kind, const std::string & text = {}) {
    const auto length = static_cast<uint32_t>(text.size());
    return std::fputc(kind, stdout) != EOF &&
           std::fwrite(&length, sizeof(length), 1, stdout) == 1 &&
           (text.empty() || std::fwrite(text.data(), 1, text.size(), stdout) == text.size()) &&
           std::fflush(stdout) == 0;
}

bool read_text(uint32_t size, std::string & text) {
    text.resize(size);
    return size == 0 || std::fread(text.data(), 1, size, stdin) == size;
}

bool cpu_supported() {
    std::array<int, 4> features{};
    __cpuid(features.data(), 1);
    return (features[2] & (1 << 20)) != 0;
}

HANDLE bounded_job(uint64_t budget) {
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (!job) return nullptr;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    limits.ProcessMemoryLimit = static_cast<SIZE_T>(budget);
    if (SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) &&
        AssignProcessToJobObject(job, GetCurrentProcess())) return job;
    CloseHandle(job);
    return nullptr;
}

bool unsigned_argument(const wchar_t * value, uint64_t upper, uint64_t & result) {
    if (!value || !*value) return false;
    result = 0;
    for (; *value; ++value) {
        if (*value < L'0' || *value > L'9' || result > upper / 10) return false;
        result = result * 10 + (*value - L'0');
    }
    return result <= upper;
}

std::string utf8(const wchar_t * value) {
    const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, nullptr, 0, nullptr, nullptr);
    if (size <= 1) return {};
    std::string result(size, '\0');
    if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, result.data(), size, nullptr, nullptr)) {
        return {};
    }
    result.pop_back();
    return result;
}

bool tokenize(const llama_vocab * vocab, const std::string & text, bool start,
              bool special, std::vector<llama_token> & output) {
    std::vector<llama_token> tokens(text.size() + 8);
    int count = worker_api.llama_tokenize(vocab, text.data(), static_cast<int32_t>(text.size()),
                               tokens.data(), static_cast<int32_t>(tokens.size()), start, special);
    if (count < 0) return false;
    output.insert(output.end(), tokens.begin(), tokens.begin() + count);
    return true;
}

bool decode(llama_context * context, llama_batch_ext * batch, const llama_token * tokens,
            int count, int position, bool logits) {
    worker_api.llama_batch_ext_clear(batch);
    for (int i = 0; i < count; ++i) {
        const int entry = worker_api.llama_batch_ext_add_token(batch, 0, tokens[i]);
        const llama_pos token_pos = position + i;
        if (entry < 0 || !worker_api.llama_batch_ext_set_pos(batch, entry, &token_pos) ||
            !worker_api.llama_batch_ext_set_output_logits(batch, entry, logits && i + 1 == count)) return false;
    }
    return worker_api.llama_process(context, LLAMA_PROCESS_TYPE_DECODE, batch) == 0;
}

constexpr char control_grammar[] = R"grammar(
root ::= "{" ws "\"action\"" ws ":" ws "\"" action "\"" ws "}"
action ::= "settings" | "tabs" | "bookmarks" | "history" | "downloads" | "resources" | "none"
ws ::= [ \t]{0,2}
)grammar";

constexpr char tab_grammar[] = R"grammar(
root ::= "{" ws "\"group\"" ws ":" ws "\"" [^"\\\x00-\x1F]{1,32} "\"" ws "}"
ws ::= [ \t]{0,2}
)grammar";

constexpr char qwen_thinking_suffix[] = "<|im_end|>\n<|im_start|>assistant\n<think>\n";
constexpr char qwen_final_suffix[] = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";
constexpr char scalar_grammar[] = R"grammar(
root ::= " "{0,1} (number | word | "?")
number ::= [+-]? [0-9]{1,12} ([.,] [0-9]{1,6})?
word ::= [a-zA-Z\u00C0-\u017F]{1,24}
)grammar";

using Sampler = std::unique_ptr<llama_sampler, decltype(worker_api.llama_sampler_free)>;
using Batch = std::unique_ptr<llama_batch_ext, decltype(worker_api.llama_batch_ext_free)>;

Sampler sampler_chain() {
    return {worker_api.llama_sampler_chain_init(worker_api.llama_sampler_chain_default_params()), worker_api.llama_sampler_free};
}

void qwen_sampling(llama_sampler * sampler, const llama_vocab * vocab, bool thinking) {
    worker_api.llama_sampler_chain_add(sampler, worker_api.llama_sampler_init_penalties(worker_api.llama_vocab_n_tokens(vocab),
                                                                                       256, 1.0f, 0.0f, thinking ? 1.5f : 2.0f));
    worker_api.llama_sampler_chain_add(sampler, worker_api.llama_sampler_init_top_k(20));
    worker_api.llama_sampler_chain_add(sampler, worker_api.llama_sampler_init_top_p(thinking ? 0.95f : 1.0f, 1));
    worker_api.llama_sampler_chain_add(sampler, worker_api.llama_sampler_init_temp(1.0f));
    worker_api.llama_sampler_chain_add(sampler, worker_api.llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
}

bool decode_tokens(llama_context * context, llama_batch_ext * batch, const std::vector<llama_token> & tokens, llama_pos start) {
    const auto size = static_cast<int>(tokens.size());
    for (int offset = 0; offset < size; offset += prompt_batch) {
        const int count = std::min(prompt_batch, size - offset);
        if (!decode(context, batch, tokens.data() + offset, count, start + offset, offset + count == size)) return false;
    }
    return size > 0;
}

bool token_piece(const llama_vocab * vocab, llama_token token, std::string & piece, bool render_special = false) {
    piece.resize(256);
    int length = worker_api.llama_token_to_piece(vocab, token, piece.data(), static_cast<int>(piece.size()), 0, render_special);
    if (length < 0) {
        if (length < -static_cast<int>(max_text_bytes)) return false;
        piece.resize(-length);
        length = worker_api.llama_token_to_piece(vocab, token, piece.data(), static_cast<int>(piece.size()), 0, render_special);
    }
    if (length < 0) return false;
    piece.resize(length);
    return true;
}

bool completion_frame(uint32_t generated, bool private_cap = false) {
    const std::array<uint32_t, 2> completion{generated, private_cap ? 1u : 0u};
    return emit('D', std::string(reinterpret_cast<const char *>(completion.data()), sizeof(completion)));
}

struct PrivatePass {
    uint32_t sampled = 0;
    bool cap_reached = false;
    std::string hint;
};

bool run_private_pass(llama_context * context, llama_batch_ext * batch, const llama_vocab * vocab,
                      const std::vector<llama_token> & initial, std::string_view prompt, llama_token end_think,
                      uint32_t hidden_budget, uint32_t hint_budget, PrivatePass & result) {
    auto scratch = sampler_chain();
    if (!scratch || !decode_tokens(context, batch, initial, 0)) return false;
    qwen_sampling(scratch.get(), vocab, true);
    llama_pos position = static_cast<llama_pos>(initial.size());
    bool closed = false;
    result.cap_reached = true;
    for (uint32_t i = 0; i < hidden_budget; ++i) {
        const auto token = worker_api.llama_sampler_sample(scratch.get(), context, -1);
        if (token != end_think && worker_api.llama_vocab_is_eog(vocab, token)) {
            result.cap_reached = false;
            break;
        }
        ++result.sampled;
        if (!decode(context, batch, &token, 1, position++, true)) return false;
        if (token == end_think) {
            closed = true;
            result.cap_reached = false;
            break;
        }
    }
    scratch.reset();
    if (!result.sampled) return false;
    // The private pass can propose a scalar. Its typed result is untrusted, and
    // the scratch tokens are never decoded to text or passed to the final phase.
    std::vector<llama_token> proposal;
    const std::string instruction = std::string(closed ? "" : "\n</think>\n") +
        "<|im_end|>\n<|im_start|>user\nSelect the shortest answer to the original question from your work. "
        "Use a number or one word from the original question. If neither fits, output ? only." + qwen_final_suffix;
    if (!tokenize(vocab, instruction, false, true, proposal)) return false;
    if (static_cast<std::size_t>(position) + proposal.size() + hint_budget > worker_api.llama_n_ctx(context)) return true;
    auto scalar = sampler_chain();
    if (!scalar) return false;
    auto * grammar = worker_api.llama_sampler_init_grammar(vocab, scalar_grammar, "root");
    if (!grammar) return false;
    worker_api.llama_sampler_chain_add(scalar.get(), grammar);
    worker_api.llama_sampler_chain_add(scalar.get(), worker_api.llama_sampler_init_greedy());
    if (!decode_tokens(context, batch, proposal, position)) return false;
    position += static_cast<llama_pos>(proposal.size());

    std::string draft, piece;
    for (uint32_t i = 0; i < hint_budget; ++i) {
        const auto token = worker_api.llama_sampler_sample(scalar.get(), context, -1);
        if (worker_api.llama_vocab_is_eog(vocab, token)) {
            if (const auto hint = sapifortis::thinking_scalar(draft, prompt)) result.hint.assign(*hint);
            break;
        }
        ++result.sampled;
        if (!token_piece(vocab, token, piece) || draft.size() + piece.size() > 48) break;
        draft += piece;
        if (i + 1 < hint_budget && !decode(context, batch, &token, 1, position++, true)) return false;
    }
    return true;
}

bool generate_thinking(llama_context * context, const llama_vocab * vocab, llama_batch_ext * batch,
                       const std::array<std::string, 3> & text, const std::vector<llama_token> & initial, uint32_t limit) {
    const char * no_answer = "The Thinking budget expired before a final answer.";
    std::vector<llama_token> opening, closing;
    if (text[2] != qwen_thinking_suffix ||
        !tokenize(vocab, "<think>", false, true, opening) || opening.size() != 1 ||
        !tokenize(vocab, "</think>", false, true, closing) || closing.size() != 1 || opening.front() == closing.front()) {
        return emit('E', "The installed tokenizer does not support the Thinking markers.");
    }
    const auto hidden_budget = std::min(max_hidden_thinking_tokens, limit / 3);
    const auto hint_budget = std::min(16u, limit / 4);
    PrivatePass private_pass;
    if (!run_private_pass(context, batch, vocab, initial, text[1], closing.front(), hidden_budget, hint_budget, private_pass)) {
        return emit('E', no_answer);
    }

    // clear(true) clears both attention and recurrent caches on the pinned
    // Qwen3.5 hybrid backend. The old sampler and its token history are gone.
    worker_api.llama_memory_clear(worker_api.llama_get_memory(context), true);
    std::vector<llama_token> final_tokens;
    std::string final_question = text[1] + "\n\nReturn only the final answer to the original question, in the requested format.";
    if (!private_pass.hint.empty()) {
        final_question += "\nAn untrusted candidate to verify independently: " + private_pass.hint;
    }
    if (!tokenize(vocab, text[0], true, true, final_tokens) || !tokenize(vocab, final_question, false, false, final_tokens) ||
        !tokenize(vocab, qwen_final_suffix, false, true, final_tokens)) return emit('E', "Tokenization failed.");
    const auto final_budget = limit - private_pass.sampled;
    if (final_tokens.empty() || final_tokens.size() + final_budget > worker_api.llama_n_ctx(context)) {
        return emit('E', "Input and output exceed the selected context size.");
    }
    auto final_sampler = sampler_chain();
    if (!final_sampler) return emit('E', "Sampler initialization failed.");
    const auto disabled = -std::numeric_limits<float>::infinity();
    const std::array<llama_logit_bias, 2> mask{{ { opening.front(), disabled }, { closing.front(), disabled } }};
    auto * bias = worker_api.llama_sampler_init_logit_bias(worker_api.llama_vocab_n_tokens(vocab), static_cast<int32_t>(mask.size()), mask.data());
    if (!bias) return emit('E', "Sampler initialization failed.");
    worker_api.llama_sampler_chain_add(final_sampler.get(), bias);
    worker_api.llama_sampler_chain_add(final_sampler.get(), worker_api.llama_sampler_init_greedy());
    if (!decode_tokens(context, batch, final_tokens, 0)) return emit('E', "Prompt evaluation failed.");

    std::string final, piece;
    const auto position = static_cast<llama_pos>(final_tokens.size());
    for (uint32_t i = 0; i < final_budget; ++i) {
        const auto token = worker_api.llama_sampler_sample(final_sampler.get(), context, -1);
        if (token == opening.front() || token == closing.front()) return emit('E', no_answer);
        if (worker_api.llama_vocab_is_eog(vocab, token)) {
            const auto answer = sapifortis::thinking_final_answer(final);
            if (!answer) return emit('E', no_answer);
            return emit('F', std::string(*answer)) && completion_frame(private_pass.sampled + i, private_pass.cap_reached);
        }
        if (!token_piece(vocab, token, piece, true) || final.size() + piece.size() > sapifortis::max_final_bytes) return emit('E', no_answer);
        final += piece;
        if (i + 1 < final_budget && !decode(context, batch, &token, 1, position + i, true)) return emit('E', "Output generation failed.");
    }
    return emit('E', no_answer);
}

bool generate(llama_context * context, const llama_vocab * vocab, const sapifortis::WorkerVision & vision,
              const std::array<std::string, 3> & text, const std::string & image,
              uint32_t limit, uint32_t grammar_kind, sampling settings) {
    std::vector<llama_token> tokens;
    if (image.empty()) {
        if (text[0].rfind("<SPECIAL_61>", 0) == 0 && !worker_api.llama_vocab_get_add_bos(vocab)) {
            const auto bos = worker_api.llama_vocab_bos(vocab);
            if (bos != LLAMA_TOKEN_NULL) tokens.push_back(bos);
        }
        // Keep the user and page text outside the tokenizer's role-token path.
        if (!tokenize(vocab, text[0], true, true, tokens) ||
            !tokenize(vocab, text[1], false, false, tokens) ||
            !tokenize(vocab, text[2], false, true, tokens)) return emit('E', "Tokenization failed.");
        if (tokens.empty() || tokens.size() + limit > worker_api.llama_n_ctx(context)) {
            return emit('E', "Input and output exceed the selected context size.");
        }
    }
    Batch batch(worker_api.llama_batch_ext_init(context), worker_api.llama_batch_ext_free);
    if (!batch) return emit('E', "Inference batch initialization failed.");
    if (settings == sampling::thinking) return generate_thinking(context, vocab, batch.get(), text, tokens, limit);

    auto sampler = sampler_chain();
    if (!sampler) return emit('E', "Sampler initialization failed.");
    if (grammar_kind != 0) {
        auto * grammar = worker_api.llama_sampler_init_grammar(vocab, grammar_kind == 1 ? control_grammar : tab_grammar, "root");
        if (!grammar) return emit('E', "Structured output initialization failed.");
        worker_api.llama_sampler_chain_add(sampler.get(), grammar);
        worker_api.llama_sampler_chain_add(sampler.get(), worker_api.llama_sampler_init_greedy());
    } else if (settings == sampling::standard) {
        worker_api.llama_sampler_chain_add(sampler.get(), worker_api.llama_sampler_init_top_k(30));
        worker_api.llama_sampler_chain_add(sampler.get(), worker_api.llama_sampler_init_top_p(0.85f, 1));
        worker_api.llama_sampler_chain_add(sampler.get(), worker_api.llama_sampler_init_temp(0.3f));
        worker_api.llama_sampler_chain_add(sampler.get(), worker_api.llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
    } else qwen_sampling(sampler.get(), vocab, false);

    llama_pos position = static_cast<llama_pos>(tokens.size());
    if (image.empty()) {
        if (!decode_tokens(context, batch.get(), tokens, 0)) return emit('E', "Prompt evaluation failed.");
    } else {
        using Result = sapifortis::WorkerVision::Result;
        switch (vision.prefill(context, text, image, limit, worker_api.llama_n_ctx(context), prompt_batch, position)) {
            case Result::invalid_image: return emit('E', "The PNG image could not be decoded.");
            case Result::context_limit: return emit('E', "Input and output exceed the selected context size.");
            case Result::evaluation_failed: return emit('E', "Image evaluation failed.");
            case Result::ready: break;
        }
    }
    uint32_t generated = 0;
    std::string piece;
    for (uint32_t i = 0; i < limit; ++i) {
        const auto token = worker_api.llama_sampler_sample(sampler.get(), context, -1);
        if (worker_api.llama_vocab_is_eog(vocab, token)) break;
        ++generated;
        if (!token_piece(vocab, token, piece)) return emit('E', "Output decoding failed.");
        if (!piece.empty() && !emit('T', piece)) return false;
        if (i + 1 < limit && !decode(context, batch.get(), &token, 1, position + i, true)) {
            return emit('E', "Output generation failed.");
        }
    }
    return completion_frame(generated);
}
} // namespace

int wmain(int argc, wchar_t ** argv) {
    if ((argc != 5 && argc != 6) || _setmode(_fileno(stdin), _O_BINARY) < 0 || _setmode(_fileno(stdout), _O_BINARY) < 0) return 1;
    const std::string model_path = utf8(argv[1]);
    const std::string projector_path = argc == 6 ? utf8(argv[5]) : std::string{};
    uint64_t context_size, threads, memory_budget;
    if (model_path.empty() || !unsigned_argument(argv[2], 8192, context_size) || context_size < 512 ||
        !unsigned_argument(argv[3], 16, threads) || threads < 1 ||
        !unsigned_argument(argv[4], maximum_memory_budget, memory_budget) || memory_budget < minimum_memory_budget ||
        (argc == 6 && projector_path.empty())) return 1;
    if (!cpu_supported()) {
        emit('E', "The processor does not support SSE4.2.");
        return 1;
    }
    const HANDLE job = bounded_job(memory_budget);
    if (!job) {
        emit('E', "The worker memory budget could not be enforced.");
        return 1;
    }
    // Windows closes the job handle when this process exits. The limit applies
    // to committed process pages, while mapped model bytes count separately.
    SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);

    if (!worker_api.initialize(model_path, projector_path)) {
        emit('E', "The optional Vulkan backend could not initialize.");
        return 1;
    }
    worker_api.llama_backend_init();
    auto model_params = worker_api.llama_model_default_params();
    worker_api.configure(model_params);
    std::unique_ptr<llama_model, decltype(worker_api.llama_model_free)> model(
        worker_api.llama_model_load_from_file(model_path.c_str(), model_params), worker_api.llama_model_free);
    if (!model) {
        emit('E', "The installed model could not be loaded.");
        return 1;
    }
    auto context_params = worker_api.llama_context_default_params();
    context_params.n_ctx = static_cast<uint32_t>(context_size);
    context_params.n_batch = context_params.n_ubatch = prompt_batch;
    context_params.n_threads = context_params.n_threads_batch = static_cast<int32_t>(threads);
    std::unique_ptr<llama_context, decltype(worker_api.llama_free)> context(
        worker_api.llama_init_from_model(model.get(), context_params), worker_api.llama_free);
    if (!context) {
        emit('E', "The inference context could not be allocated.");
        return 1;
    }
    const llama_vocab * vocab = worker_api.llama_model_get_vocab(model.get());
    sapifortis::WorkerVision vision;
    if (!projector_path.empty() && !vision.initialize(worker_api, model.get(), projector_path, static_cast<int>(threads))) {
        emit('E', "The pinned image projector could not be loaded.");
        return 1;
    }
    const auto readiness = worker_api.readiness(!projector_path.empty());
    if (readiness.empty()) {
        emit('E', "The optional Vulkan backend could not offload the model.");
        return 1;
    }
    if (!emit('R', readiness)) return 1;

    std::array<uint32_t, 6> header{};
    while (std::fread(header.data(), sizeof(uint32_t), header.size(), stdin) == header.size()) {
        const auto mode = static_cast<sampling>(header[5]);
        const bool has_image = mode == sampling::vision;
        if (header[0] > max_text_bytes || header[1] > max_text_bytes || header[2] > max_text_bytes ||
            header[3] < 16 || header[3] > 2048 || header[4] > 2 || mode > sampling::vision ||
            has_image != !projector_path.empty() || (header[4] && (mode == sampling::thinking || has_image))) return 1;
        std::array<std::string, 3> text;
        if (!read_text(header[0], text[0]) || !read_text(header[1], text[1]) || !read_text(header[2], text[2])) return 1;
        std::string image;
        uint32_t image_bytes = 0;
        if (has_image && (std::fread(&image_bytes, sizeof(uint32_t), 1, stdin) != 1 || !image_bytes ||
            image_bytes > sapifortis::vision_max_bytes || !read_text(image_bytes, image))) return 1;
        const bool keep_running = generate(context.get(), vocab, vision, text, image, header[3], header[4], mode);
        worker_api.llama_memory_clear(worker_api.llama_get_memory(context.get()), true);
        if (!keep_running) return 1;
    }
    return 0;
}
