# Sapifortis Bilgeulak v1.0 model card

Bilgeulak is an English Nano LLM for local browser commands and help in Sapifortis Browser. It produces structured proposals for a limited set of tasks. It has no general-purpose chatbot mode.

## License and scope

Copyright (c) 2026 Sarper Hikmet Taze. The copyright holder grants the permissions in the [MIT License](BILGEULAK-MIT-LICENSE.txt) for the model weights, including the Q4_K_M export identified below, training and inference code, model configurations, tokenizer and documentation, to the extent that he holds rights in those components. The license file reproduces the project MIT text unchanged.

This grant covers only rights held by Sarper Hikmet Taze. Third-party training materials, translations, libraries, runtimes and other external components retain their respective terms. This card grants no additional rights to distribute those materials. See the [source notices](BILGEULAK-SOURCES.md), [offline attribution index](Bilgeulak-sources-v1.zip) and [third-party notices](THIRD_PARTY_NOTICES.md).

The licensing decision is separate from release approval. This card describes a locally evaluated artifact. It makes no claim that a public upload, distribution review or installer qualification has taken place. Individual packages may contain only a subset of the components listed above.

## Model identity

| Property | Value |
| --- | --- |
| Model ID | `bilgeulak-v1` |
| Architecture | Decoder-only Transformer with rotary position embeddings, grouped-query attention and tied input and output embeddings |
| Parameters | 62,927,616 |
| Layers and width | 8 layers, 768 hidden units, 2,048 feed-forward units, 12 query heads and 4 key/value heads |
| Tokenizer and context | Byte-pair encoding, 16,384 vocabulary entries, 2,048 model positions |
| Selected checkpoint | Correction run 1, example cursor 15,000 |
| Inference artifact | GGUF v3, Q4_K_M, 41,083,008 bytes |

SHA-256 identifiers distinguish the trained checkpoint, tokenizer and quantized inference artifact.

| Artifact | SHA-256 |
| --- | --- |
| Checkpoint | `f58102fc16ae8da5551d3e32f52e16782a63e1fd9e0f255355f9bc76adc902e5` |
| Tokenizer | `299b32057e0b2f4713ecfd77913864081f127792ca1b52279097229065f9fdce` |
| Q4_K_M weights | `51fd2cb8337095c01670cb4ec264bea12f79d1ecc1e4ede91f8ccaf13ce30040` |

## Training and selection

The project pretrained an English decoder on 200 million tokens, then used supervised fine-tuning and a corrective training pass. The training mix included selected English passages from books, Wikipedia, MDN, .NET and Python documentation, alongside Sapifortis help content and synthetic browser tasks. Preparation included filtering, segmentation, normalization and tokenization. The source index lists attribution metadata. Reproducing training also requires the actual data selections, preprocessing decisions and training environment.

The selected checkpoint matched 220 of 240 English development commands. This result informed checkpoint selection and is excluded from the acceptance results below. The project exported the trained checkpoint to GGUF and selected Q4_K_M for local inference. Quantization and runtime differences can affect proposals.

## How the browser uses the model

The browser can open settings or help, bookmark the active page, group matching tabs, and preview closing or muting sets of tabs. Language-specific rules check the request and its scope. For supported non-English commands, local translation supplies English input to the same model. The browser checks the proposal against the original request and resolves targets from the current window. The user can inspect and cancel a preview before confirming any action.

Help draws on built-in articles. Some requests use local retrieval directly. Others use the model with selected passages and validate the cited source. A successful help response therefore need not involve inference.

## Evaluation

Each historical language trial used 200 command cases and 100 cases requiring refusal. The table reports browser-level results for the indicated revisions. These measurements include language handling and validation. They do not isolate model accuracy. The revisions used different test sets and should not be ranked as a common benchmark.

| Language | Historical evaluation | Correct commands | Correct refusals | Wrong previews |
| --- | --- | ---: | ---: | ---: |
| English | V24 frozen baseline | 194/200 | 100/100 | 0 |
| Turkish | V63 accepted primary | 183/200 | 100/100 | 0 |
| Swedish | V24 accepted reference | 179/200 | 99/100 | 1 |
| Swedish | V66 primary candidate used in integration | 191/200 | 100/100 | 0 |
| French | V29 accepted reference | 196/200 | 100/100 | 0 |
| Spanish | V58 accepted reference | 189/200 | 100/100 | 0 |

**Separate integration check.** A local Electron run combined English V24, Turkish V63, Swedish V66, French V29 and Spanish V58 logic. Each language had five existing commands and one download-help request, repeated twice. The first run passed 58/60. Both misses involved the same French command to close other tabs. After a translation wording correction, the recorded repeat passed 12/12 in each language, or 60/60 overall. The worker responded to 56 requests. All 50 previews were canceled, and the tab snapshots stayed unchanged.

This small check reused examples. It did not repeat the historical acceptance trials or test confirmed actions in a user's profile. The Swedish candidate result remains separate from the accepted reference. A single successful run cannot establish reliable behavior across websites, devices or future software revisions.

## Limitations and precautions

The model can miss valid requests, produce invalid proposals or misinterpret exceptions. Local translation can alter the intended scope. The earlier Swedish trial recorded a wrong preview. Check the selected and retained tabs before confirming, especially for bulk actions. Cancel if the proposed targets differ from your intent.

The training selection reflects English-language sources, historical writing and synthetic examples. It can carry biases, outdated information and gaps in everyday phrasing. The measured tasks cover a small part of natural language use. Use the model within the browser's validation and confirmation flow. Raw output alone provides no authorization to act.
