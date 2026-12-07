#pragma once

#include "worker-api.h"
#include "mtmd-helper.h"

#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>

namespace sapifortis {

constexpr uint32_t vision_max_bytes = 2u * 1024 * 1024;
constexpr uint32_t vision_max_dimension = 1024;

inline bool bounded_png(const std::string & image) {
    static constexpr unsigned char header[] = { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R' };
    if (image.size() < 33 || image.size() > vision_max_bytes || std::memcmp(image.data(), header, sizeof(header))) return false;
    const auto * data = reinterpret_cast<const unsigned char *>(image.data());
    const auto dimension = [data](int offset) {
        return uint32_t(data[offset]) << 24 | uint32_t(data[offset + 1]) << 16 |
               uint32_t(data[offset + 2]) << 8 | uint32_t(data[offset + 3]);
    };
    const auto width = dimension(16);
    const auto height = dimension(20);
    return width && height && width <= vision_max_dimension && height <= vision_max_dimension;
}

#define SAPIFORTIS_VISION_SYMBOLS(X) \
    X(mtmd_context_params_default) X(mtmd_init_from_file) X(mtmd_free) X(mtmd_support_vision) X(mtmd_support_audio) \
    X(mtmd_helper_init_opt_default) X(mtmd_helper_bitmap_init_from_buf) X(mtmd_bitmap_free) \
    X(mtmd_input_chunks_init) X(mtmd_input_chunks_free) X(mtmd_tokenize_from_parts) \
    X(mtmd_helper_get_n_tokens) X(mtmd_helper_get_n_pos) X(mtmd_helper_eval_chunks) X(mtmd_helper_log_set)

class WorkerVision {
#ifdef SAPIFORTIS_VULKAN_WORKER
#define DECLARE(name) decltype(&::name) name = nullptr;
#else
#define DECLARE(name) decltype(&::name) name = &::name;
#endif
    SAPIFORTIS_VISION_SYMBOLS(DECLARE)
#undef DECLARE
    mtmd_context * projector = nullptr;

public:
    enum class Result { ready, invalid_image, context_limit, evaluation_failed };

    ~WorkerVision() { if (projector) mtmd_free(projector); }

    bool initialize(const WorkerApi & api, const llama_model * model, const std::string & path, int threads) {
#ifdef SAPIFORTIS_VULKAN_WORKER
        constexpr DWORD search = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32;
        const auto module = LoadLibraryExW((api.bundle_directory / L"mtmd.dll").c_str(), nullptr, search);
        if (!module) return false;
#define RESOLVE(name) name = reinterpret_cast<decltype(name)>(GetProcAddress(module, #name)); if (!name) return false;
        SAPIFORTIS_VISION_SYMBOLS(RESOLVE)
#undef RESOLVE
#else
        (void) api;
#endif
        mtmd_helper_log_set([](ggml_log_level, const char *, void *) {}, nullptr);
        auto params = mtmd_context_params_default();
#ifdef SAPIFORTIS_VULKAN_WORKER
        params.device = api.devices[0];
        params.use_gpu = true;
#else
        params.device = nullptr;
        params.use_gpu = false;
#endif
        params.n_threads = threads;
        params.warmup = false;
        params.print_timings = false;
        params.image_max_tokens = 256;
        projector = mtmd_init_from_file(path.c_str(), model, params);
        return projector && mtmd_support_vision(projector) && !mtmd_support_audio(projector);
    }

    Result prefill(llama_context * context, const std::array<std::string, 3> & segments, const std::string & image,
                   uint32_t limit, uint32_t context_size, int batch, llama_pos & position) const {
        if (!projector || !bounded_png(image)) return Result::invalid_image;
        const auto options = mtmd_helper_init_opt_default();
        const auto wrapper = mtmd_helper_bitmap_init_from_buf(projector, reinterpret_cast<const unsigned char *>(image.data()),
                                                             image.size(), false, options);
        std::unique_ptr<mtmd_bitmap, decltype(mtmd_bitmap_free)> bitmap(wrapper.bitmap, mtmd_bitmap_free);
        if (!bitmap || wrapper.video_ctx) return Result::invalid_image;
        const mtmd_input_text prefix{ segments[0].data(), segments[0].size(), false, true };
        const mtmd_input_text user{ segments[1].data(), segments[1].size(), false, false };
        const mtmd_input_text suffix{ segments[2].data(), segments[2].size(), false, true };
        const std::array<mtmd_input_part, 4> inputs{{ { &prefix, nullptr }, { nullptr, bitmap.get() }, { &user, nullptr }, { &suffix, nullptr } }};
        const std::array<const mtmd_input_part *, 4> parts{{ &inputs[0], &inputs[1], &inputs[2], &inputs[3] }};
        std::unique_ptr<mtmd_input_chunks, decltype(mtmd_input_chunks_free)> chunks(mtmd_input_chunks_init(), mtmd_input_chunks_free);
        if (!chunks || mtmd_tokenize_from_parts(projector, chunks.get(), parts.data(), parts.size(), true) != 0) {
            return Result::invalid_image;
        }
        const auto tokens = mtmd_helper_get_n_tokens(chunks.get());
        const auto positions = mtmd_helper_get_n_pos(chunks.get());
        if (!tokens || positions <= 0 || tokens + limit > context_size || uint32_t(positions) + limit > context_size) {
            return Result::context_limit;
        }
        return mtmd_helper_eval_chunks(projector, context, chunks.get(), 0, 0, batch, true, &position) == 0
            ? Result::ready : Result::evaluation_failed;
    }
};

#undef SAPIFORTIS_VISION_SYMBOLS
} // namespace sapifortis
