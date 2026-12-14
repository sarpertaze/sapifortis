#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <psapi.h>
#include <cstdio>
#include <io.h>
#include <fcntl.h>
#include <string>
#include <vector>
#include <filesystem>
#include <algorithm>
#include <cmath>
#include "llama.h"

// The parent verifies the private CPU runtime directory, worker and weights before spawning.
// No server, plugin directory search, persistent session, user-provided sampler or script hooks.
template <typename T> T bind_symbol(HMODULE mod, const char *name) {
    auto p = GetProcAddress(mod, name);
    if (!p) throw 4;
    return reinterpret_cast<T>(p);
}

template <typename T> void array_json(const T *p, int n, const char *fmt) {
    std::putchar('[');
    for (int i = 0; i < n; ++i) {
        if (i) std::putchar(',');
        std::printf(fmt, p[i]);
    }
    std::putchar(']');
}

int wmain(int argc, wchar_t **argv) try {
    if (argc != 3) return 2;
    bool probe = std::wstring(argv[1]) == L"--probe";
    if (!probe && std::wstring(argv[1]) != L"--generate") return 2;
    std::filesystem::path path(argv[2]);
    if (!path.is_absolute() || path.extension() != ".gguf") return 2;
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    char input[16385];
    auto len = std::fread(input, 1, sizeof input, stdin);
    if (!len || len >= sizeof input || std::ferror(stdin)) return 3;
    std::string text(input, len);
    if (text.find("<|") != std::string::npos || text.find("|>") != std::string::npos ||
        text.find('\0') != std::string::npos || !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, input, int(len), nullptr, 0)) return 3;
    if (!probe && (text.rfind("Request: {", 0) != 0 || text.size() < 23 ||
                   text.substr(text.size() - 11) != "\nProposal: " || text.find('\n') != len - 11)) return 3;
    auto root = std::filesystem::current_path();
    if (!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS) ||
        !AddDllDirectory(root.c_str())) return 4;
    auto llama = LoadLibraryW((root / L"llama.dll").c_str());
    auto ggml = LoadLibraryW((root / L"ggml.dll").c_str());
    if (!llama || !ggml) return 4;
#define API(fn) auto fn = bind_symbol<decltype(&::fn)>(llama, #fn)
    API(llama_backend_init);
    API(llama_backend_free);
    API(llama_model_default_params);
    API(llama_model_load_from_file);
    API(llama_model_free);
    API(llama_model_n_ctx_train);
    API(llama_context_default_params);
    API(llama_init_from_model);
    API(llama_free);
    API(llama_model_get_vocab);
    API(llama_vocab_n_tokens);
    API(llama_tokenize);
    API(llama_token_to_piece);
    API(llama_decode);
    API(llama_get_logits_ith);
    API(llama_log_set);
#undef API
    llama_log_set([](ggml_log_level, const char*, void*){}, nullptr);
    // Only the explicitly supplied, verified CPU libraries can be loaded.
    auto load = bind_symbol<decltype(&::ggml_backend_load_all_from_path)>(ggml, "ggml_backend_load_all_from_path");
    load(root.u8string().c_str());
    llama_backend_init();
    auto mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    auto model = llama_model_load_from_file(path.u8string().c_str(), mp);
    if (!model) return 5;
    auto vocab = llama_model_get_vocab(model);
    int n = llama_model_n_ctx_train(model);
    int size = llama_vocab_n_tokens(vocab);
    if (n < 64 || n > 2048 || size < 258 || size > 16384) return 5;
    if (!probe && (n != 2048 || size != 16384)) return 5;
    std::vector<llama_token> ids(n);
    int count = llama_tokenize(vocab, input, int(len), ids.data(), n, true, false);
    int budget = probe ? 8 : 192;
    if (count <= 0 || count > n - budget || ids[0] != 0) return 6;
    auto cp = llama_context_default_params();
    cp.n_ctx = n;
    cp.n_batch = n;
    cp.n_threads = cp.n_threads_batch = 4;
    auto ctx = llama_init_from_model(model, cp);
    if (!ctx) return 7;
    if (probe) {
        std::printf("{\"tokens\":");
        array_json(ids.data(), count, "%d");
    }
    std::vector<llama_token> continuation;
    std::string output;
    llama_batch batch{};
    batch.n_tokens = count;
    batch.token = ids.data();
    llama_token token = -1;
    for (int i = 0; i < budget; ++i) {
        if (llama_decode(ctx, batch) != 0) return 8;
        auto scores = llama_get_logits_ith(ctx, -1);
        if (!scores || !std::all_of(scores, scores+size, [](float x){return std::isfinite(x);})) return 8;
        if (probe && !i) {
            std::printf(",\"logits\":");
            array_json(scores, size, "%.9g");
        }
        token = int(std::max_element(scores, scores+size) - scores);
        continuation.push_back(token);
        if (token == 1) break;
        if (!probe) {
            char piece[4096];
            int bytes = llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, false);
            if (token == 0 || bytes <= 0 || output.size()+bytes > 8192) return 9;
            output.append(piece, bytes);
        }
        batch.token = &token;
        batch.n_tokens = 1;
    }
    if (probe) {
        PROCESS_MEMORY_COUNTERS memory{};
        if (!GetProcessMemoryInfo(GetCurrentProcess(), &memory, sizeof(memory))) return 10;
        std::printf(",\"continuation\":");
        array_json(continuation.data(), int(continuation.size()), "%d");
        std::printf(",\"peak_working_set\":%llu}", static_cast<unsigned long long>(memory.PeakWorkingSetSize));
    } else {
        if (token != 1 || output.empty() || output.find('\0') != std::string::npos ||
            !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, output.data(), int(output.size()), nullptr, 0)) return 9;
        std::fwrite(output.data(), 1, output.size(), stdout);
    }
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
    return 0;
} catch (...) {
    return 11;
}
