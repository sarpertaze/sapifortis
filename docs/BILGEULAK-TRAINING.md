# Sapifortis Bilgeulak v1.0 model source

This snapshot contains Sapifortis-authored model code under the [MIT License](../LICENSE). It includes the training recipe, tokenizer implementation, supervised fine-tuning (SFT) generators, correction stage, export and native inference sources. The [training source notices](BILGEULAK-SOURCES.md), [additional translation credits](BILGEULAK-TRANSLATION-CREDITS.md) and [offline attribution index](Bilgeulak-sources-v1.zip) document third-party works under their own terms. No rights to third-party materials are granted by the project license.

## What can be reproduced

The small synthetic CPU exercise is designed to test the pipeline after the external tools below have been provisioned. The [model folder](../models/bilgeulak-v1/) contains the selected weights, vocabulary and protocol. The training corpus, private review records and training checkpoints are excluded. The source alone cannot reproduce the original weights byte for byte. The checksums in `training/bilgeulak/product-selection.json` and `product-export.lock.json` identify historical outputs. The selected Q4_K_M file has 41,083,008 bytes and SHA-256 `51fd2cb8337095c01670cb4ec264bea12f79d1ecc1e4ede91f8ccaf13ce30040`.

The full decoder in `model.py` has eight layers, width 768, feed-forward width 2,048, 12 attention heads, four key/value heads, tied embeddings and a 2,048-token context. The byte-level BPE vocabulary contains 16,384 entries. See `train.py` for tokenizer fitting, `dataset.py` for deterministic input selection and validation, and `workers.py` for batch ordering. The 200M plan names the pretraining token budget.

## CPU exercise on Windows x64

Use a clean working copy, CPython 3.13, PowerShell and Visual Studio x64 C++ build tools. Run from the snapshot root. Setup fetches third-party dependencies. Inspect scripts and licenses before use. Stop on any failed command.

~~~powershell
py -3.13 -m venv .cache/bilgeulak-env
$p = '.cache/bilgeulak-env/Scripts/python.exe'
$t = 'training/bilgeulak'
& $p -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0+cpu
& $p -m pip install -r "$t/requirements-cpu.lock"
& $p -m pip check
pwsh -NoProfile -File tests/services/provision-llama.ps1
pwsh -NoProfile -File "$t/build-worker.ps1" -ProvisionHeaders
~~~

The CPU runtime and matching quantizer come from [llama.cpp b12977](https://github.com/ggml-org/llama.cpp/releases/tag/b12977). Verify the Windows CPU archive against the SHA-256 in `tests/services/provision-llama.ps1`. The provisioning script stages runtime files. Separately place the matching `llama-quantize.exe` and its dependencies in `.local-services-test/llama-cpu` before export. Header digests and the expected worker identity are in `headers.lock.json` and `worker.lock.json`. A different compiler may change binary identity.

~~~powershell
& $p -B "$t/train.py"
& $p -B "$t/test_pipeline.py"
& $p -B "$t/train.py" --run smoke2
~~~

The default run creates a tiny random-initialization fixture under `.cache/bilgeulak-training/smoke`. Compare the two runs' output hashes. Use fresh directories. The exercise is separate from full model training and was not executed during snapshot assembly.

## Historical model recipe and missing inputs

1. Source selection and filtering use `corpus.py`, the candidate scripts, overlap and privacy checks, and `review_selection.py`. Reacquisition requires the original source revisions, external data archives and a separate PyArrow 26.0.1 reader. The notices index contains credits and references only. Fresh inputs require independent review.
2. SFT generation uses `candidates.mjs`, `expand-sft.mjs` and the SFT modules. Target checks use `check-targets.mjs`. These steps depend on the [browser project](https://github.com/sarpertaze/sapifortis), its package metadata, Node 24, esbuild 0.28.2, command broker, Help index, locale files and separate test fixtures. The exact historical broker, review records and splits are absent. Current browser revisions may produce different proposals.
3. For CUDA, use a separate Python 3.13 environment. Install the CPU lock entries except torch, then install `requirements-cu132.lock` with `--no-deps --require-hashes` and run pip check. The lock pins the CUDA torch wheel. External tools and all transitive artifacts are not fully hash-locked.
4. `plan_200m.py` takes a reviewed corpus via `--manifest`. Its stages are `status`, `prepare`, `50000000`, `100000000`, `200000000`, `attach-sft`, `sft` and `evaluate`. The latter three require `--sft-manifest` with 100,000 supervised training examples and separate validation and test splits. Training and evaluation require explicit `--local-training`. The preparation and readiness checks depend on verified inventories and earlier proof artifacts. Follow the checks in `pilot.py`.
5. The selected lineage branches from SFT epoch one. `prepare_correction.py` uses `correction_data.py` for 18,000 synthetic prompts and 2,000 replay examples. `corrective_train.py` uses a fresh AdamW optimizer at 0.00001. The selected cursor is 15,000 examples. `product-base.json` identifies that checkpoint. The original review bindings, reserved examples, assessment evidence and checkpoints are unavailable here. Do not substitute guessed hashes or disable validation.
6. `product_export.py` validates the historical inputs and invokes the export and parity logic in `export.py`. It requires the original checkpoint, tokenizer, manifest, assessment, native tools and matching worker. It produces F16, Q4_K_M, Q5_K_M and Q8_0 GGUF artifacts. New experiments need their own provenance and evaluation.

## Inference boundary

The C++ worker in `worker.cpp` reads one UTF-8 request frame on standard input through EOF. See `model.py` for exact prompt formatting. The production `--generate` mode requires an absolute path to a verified full GGUF. The tiny fixture works only with the diagnostic `--probe` interface. Treat generated text as an untrusted proposal. The separate browser is responsible for package verification, action validation, user confirmation and source checks.
