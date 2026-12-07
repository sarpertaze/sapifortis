#pragma once

#include "llama.h"
#include <string>

#ifdef SAPIFORTIS_VULKAN_WORKER
#include "ggml-backend.h"
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <iterator>
#include <windows.h>
#endif

#define SAPIFORTIS_LLAMA_SYMBOLS(X) \
    X(llama_backend_init) X(llama_log_set) X(llama_model_default_params) X(llama_model_load_from_file) \
    X(llama_model_free) X(llama_model_get_vocab) X(llama_context_default_params) X(llama_init_from_model) X(llama_free) \
    X(llama_batch_ext_init) X(llama_batch_ext_free) X(llama_batch_ext_clear) X(llama_batch_ext_add_token) \
    X(llama_batch_ext_set_pos) X(llama_batch_ext_set_output_logits) X(llama_process) X(llama_n_ctx) \
    X(llama_get_memory) X(llama_memory_clear) X(llama_sampler_chain_init) X(llama_sampler_free) \
    X(llama_sampler_chain_default_params) X(llama_sampler_chain_add) X(llama_sampler_init_grammar) \
    X(llama_sampler_init_greedy) X(llama_sampler_init_top_k) X(llama_sampler_init_top_p) X(llama_sampler_init_temp) \
    X(llama_sampler_init_dist) X(llama_sampler_init_penalties) X(llama_sampler_sample) X(llama_sampler_accept) \
    X(llama_sampler_init_logit_bias) \
    X(llama_token_to_piece) X(llama_tokenize) X(llama_vocab_bos) X(llama_vocab_get_add_bos) \
    X(llama_vocab_is_eog) X(llama_vocab_n_tokens)

struct WorkerApi {
#ifdef SAPIFORTIS_VULKAN_WORKER
#define DECLARE(name) decltype(&::name) name = nullptr;
    SAPIFORTIS_LLAMA_SYMBOLS(DECLARE)
#undef DECLARE
    ggml_backend_dev_t devices[2]{};
    std::filesystem::path bundle_directory;
    unsigned offloaded_layers = 0;

    bool initialize(const std::string &model_path, const std::string &projector_path) {
        wchar_t executable[32768];
        const auto count = GetModuleFileNameW(nullptr, executable, static_cast<DWORD>(std::size(executable)));
        if (!count || count == std::size(executable)) return false;
        const auto dir = std::filesystem::path(executable).parent_path();
        bundle_directory = dir;
        if (!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS) ||
            !AddDllDirectory(dir.c_str())) return false;
        constexpr DWORD search = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32;
        const auto ggml = LoadLibraryExW((dir / L"ggml.dll").c_str(), nullptr, search);
        const auto base = LoadLibraryExW((dir / L"ggml-base.dll").c_str(), nullptr, search);
        const auto module = LoadLibraryExW((dir / L"llama.dll").c_str(), nullptr, search);
        if (!ggml || !base || !module) return false;

        const auto load = reinterpret_cast<decltype(&ggml_backend_load)>(GetProcAddress(ggml, "ggml_backend_load"));
        const auto count_devices = reinterpret_cast<decltype(&ggml_backend_reg_dev_count)>(GetProcAddress(base, "ggml_backend_reg_dev_count"));
        const auto get_device = reinterpret_cast<decltype(&ggml_backend_reg_dev_get)>(GetProcAddress(base, "ggml_backend_reg_dev_get"));
        const auto memory = reinterpret_cast<decltype(&ggml_backend_dev_memory)>(GetProcAddress(base, "ggml_backend_dev_memory"));
        if (!load || !count_devices || !get_device || !memory || !load((dir / L"ggml-cpu-sse42.dll").u8string().c_str())) return false;
        const auto backend = load((dir / L"ggml-vulkan.dll").u8string().c_str());
        if (!backend) return false;

        std::error_code error;
        auto model_bytes = std::filesystem::file_size(std::filesystem::u8path(model_path), error);
        if (error) return false;
        if (!projector_path.empty()) {
            const auto projector_bytes = std::filesystem::file_size(std::filesystem::u8path(projector_path), error);
            if (error) return false;
            model_bytes += projector_bytes;
        }
        std::size_t best_available = 0;
        for (size_t i = 0; i < count_devices(backend); ++i) {
            const auto device = get_device(backend, i);
            size_t available = 0, total = 0;
            if (!device) continue;
            memory(device, &available, &total);
            if (available > best_available && available > model_bytes && available - model_bytes >= 768ULL * 1024 * 1024) {
                devices[0] = device;
                best_available = available;
            }
        }
        if (!devices[0]) return false;

#define RESOLVE(name) name = reinterpret_cast<decltype(name)>(GetProcAddress(module, #name)); if (!name) return false;
        SAPIFORTIS_LLAMA_SYMBOLS(RESOLVE)
#undef RESOLVE
        llama_log_set([](ggml_log_level, const char *text, void *owner) {
            auto &api = *static_cast<WorkerApi *>(owner);
            const auto marker = text ? std::strstr(text, "offloaded ") : nullptr;
            unsigned active = 0, total = 0;
            if (marker && sscanf_s(marker, "offloaded %u/%u layers to GPU", &active, &total) == 2 &&
                active > 0 && active <= total && total <= 512) api.offloaded_layers = active;
        }, this);
        return true;
    }

    void configure(llama_model_params &params) { params.devices = devices; params.n_gpu_layers = 512; }
    std::string readiness(bool vision) const {
        return offloaded_layers ? "sapifortis-ai/5;vulkan;" + std::to_string(offloaded_layers) + (vision ? ";vision" : ";text") : std::string{};
    }
#else
#define DECLARE(name) decltype(&::name) name = &::name;
    SAPIFORTIS_LLAMA_SYMBOLS(DECLARE)
#undef DECLARE
    bool initialize(const std::string &, const std::string &) {
        llama_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
        return true;
    }
    void configure(llama_model_params &params) { params.n_gpu_layers = 0; }
    std::string readiness(bool vision) const { return vision ? "sapifortis-ai/5;cpu;0;vision" : "sapifortis-ai/5;cpu;0;text"; }
#endif
};

#undef SAPIFORTIS_LLAMA_SYMBOLS
