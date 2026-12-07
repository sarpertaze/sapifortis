import type { AiArtifactModelId, AiModelId, AiTask } from '../../shared/ai.js';
import { aiTaskModels, type legacyAiModelIds } from '../../shared/ai.js';
import type { ModelArtifactInfo } from '../../shared/model-hub.js';

export type ModelChatFormat = 'gemma3' | 'apertus' | 'qwen35' | 'granite' | 'chatml';
export type LegacyModelId = typeof legacyAiModelIds[number];
export interface ModelArtifact extends ModelArtifactInfo {
  chatFormat?: ModelChatFormat;
  legacyPath?: string;
}

type RepositoryArtifact = Omit<ModelArtifact, 'artifactId' | 'integrity'> & {
  repository: string;
  revision: string;
};

export function publisherArtifact(artifact: RepositoryArtifact): ModelArtifact {
  return {
    ...artifact,
    artifactId: `hf:${artifact.repository}@${artifact.revision}/${artifact.file}#${artifact.sha256}`,
    integrity: 'publisher-sha256',
  };
}

const gemmaTerms = 'https://gemma.ai/resources/terms/';
const apacheTerms = 'https://www.apache.org/licenses/LICENSE-2.0';
const falconTerms = 'https://falconllm.tii.ae/falcon-terms-and-conditions.html';
const previousLightSha256 = 'd4b9a894a585f1095e7de83e80e8f28b96c5abc514b91cf5ef9205f619d68cf2';
const previousProSha256 = '57a1085840f497d764a7fc5d346922dbde961efb54cc792ea81d694fd846a1d8';
const falconSha256 = '70c9d6393e0611a3f8f566f88806bb508ee758a75ab9143ca97488c29783788c';
const gemma1bSha256 = '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135';

// Sizes and hashes match LFS metadata at each immutable conversion revision.
// Upstream revisions are separately recorded. Model names may round parameter counts.
export const modelRegistry: Record<AiModelId, ModelArtifact> = {
  nano: publisherArtifact({
    origin: 'official', title: 'Nano AI', upstream: 'google/gemma-3-270m-it',
    upstreamRevision: 'ac82b4e820549b854eebf28ce6dedaf9fdfa17b3',
    repository: 'second-state/gemma-3-270m-it-GGUF', revision: '5ac77b3c443cfd6ed0d1e3d83c2aaf2f72897c7d',
    file: 'gemma-3-270m-it-Q4_K_M.gguf', sizeBytes: 253114880,
    sha256: '57bbce8f2095939bde118bafbb65279c6e36ee8bcb09ee258f7f5d6a7b8e7f39',
    license: 'Gemma Terms of Use', termsUrl: gemmaTerms, quantization: 'Q4_K_M',
    defaultContext: 1024, architecture: 'gemma3', chatFormat: 'gemma3', parameterCount: 270000000,
  }),
  light: publisherArtifact({
    origin: 'official', title: 'Light AI', upstream: 'Qwen/Qwen3.5-0.8B',
    upstreamRevision: '2fc06364715b967f1860aea9cf38778875588b17',
    repository: 'unsloth/Qwen3.5-0.8B-GGUF', revision: '6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',
    file: 'Qwen3.5-0.8B-Q4_K_M.gguf', sizeBytes: 532517120,
    sha256: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q4_K_M',
    defaultContext: 2048, architecture: 'qwen35', chatFormat: 'qwen35', parameterCount: 800000000,
  }),
  medium: publisherArtifact({
    origin: 'official', title: 'Medium AI', upstream: 'Qwen/Qwen3.5-2B',
    upstreamRevision: '15852e8c16360a2fea060d615a32b45270f8a8fc',
    repository: 'bartowski/Qwen_Qwen3.5-2B-GGUF', revision: '7d26695454df6de5fbcce2e58681e62dae06ce43',
    file: 'Qwen_Qwen3.5-2B-Q5_K_S.gguf', sizeBytes: 1489112160,
    sha256: '349ae2ac6f27bc0b77577f03be943b0f14ae51f32540606df7687f1ccac03eac',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q5_K_S',
    defaultContext: 4096, architecture: 'qwen35', chatFormat: 'qwen35', parameterCount: 2000000000,
  }),
  pro: publisherArtifact({
    origin: 'official', title: 'Pro AI', upstream: 'Qwen/Qwen3.5-4B',
    upstreamRevision: '851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a',
    repository: 'bartowski/Qwen_Qwen3.5-4B-GGUF', revision: '4168f45a16a1290d65a4ec0fa312ae917a4c15d6',
    file: 'Qwen_Qwen3.5-4B-Q5_K_S.gguf', sizeBytes: 3256412128,
    sha256: 'e4b59fdb8cd1dedb2591dc4eb368b63cb8c321447ff9512e33b7d42fd3f35e12',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q5_K_S',
    defaultContext: 4096, architecture: 'qwen35', chatFormat: 'qwen35', parameterCount: 4000000000,
  }),
  ultra: publisherArtifact({
    origin: 'official', title: 'Ultra AI', upstream: 'Qwen/Qwen3.8-27B',
    upstreamRevision: '37561816e66b5b9153b1b64c10968c18c1e6f4a0',
    repository: 'unsloth/Qwen3.8-27B-GGUF', revision: '4af51b3542f775b0a8e4b310bfb3f17e01c306c9',
    file: 'Qwen3.8-27B-UD-IQ2_XXS.gguf', sizeBytes: 7206043648,
    sha256: 'f51f7340110329e897623338c9458544a88a76bfbc360808c847b8d8d0277a6c',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'UD-IQ2_XXS',
    defaultContext: 4096, architecture: 'qwen35', chatFormat: 'qwen35', parameterCount: 27000000000,
  }),
};

export const legacyModelRegistry: Record<LegacyModelId, ModelArtifact> = {
  'legacy-falcon': publisherArtifact({
    origin: 'legacy', title: 'Falcon-H1-0.5B-Instruct (Previous Light)', upstream: 'tiiuae/Falcon-H1-0.5B-Instruct',
    upstreamRevision: '8f2587ca06bff78d8fa1adfccbe8c24d5f86b368',
    repository: 'tiiuae/Falcon-H1-0.5B-Instruct-GGUF', revision: '9bf0c2d4391cf4850aa62bfee1d8fe71afba8be2',
    file: 'Falcon-H1-0.5B-Instruct-Q5_K_M.gguf', sizeBytes: 370723104,
    sha256: falconSha256, legacyPath: `light-${falconSha256}.gguf`,
    license: 'Falcon-LLM License', termsUrl: falconTerms, quantization: 'Q5_K_M',
    defaultContext: 2048, architecture: 'falcon-h1', chatFormat: 'chatml', parameterCount: 500000000,
  }),
  'legacy-gemma-1b': publisherArtifact({
    origin: 'legacy', title: 'Gemma 3 1B IT (Previous Medium)', upstream: 'google/gemma-3-1b-it',
    upstreamRevision: 'dcc83ea841ab6100d6b47a070329e1ba4cf78752',
    repository: 'second-state/gemma-3-1b-it-GGUF', revision: 'adf63e1c7c1afa7ee9b263fe4910f462189cec39',
    file: 'gemma-3-1b-it-Q4_K_M.gguf', sizeBytes: 806058240,
    sha256: gemma1bSha256, legacyPath: `medium-${gemma1bSha256}.gguf`,
    license: 'Gemma Terms of Use', termsUrl: gemmaTerms, quantization: 'Q4_K_M',
    defaultContext: 4096, architecture: 'gemma3', chatFormat: 'gemma3', parameterCount: 1000000000,
  }),
  'legacy-apertus': publisherArtifact({
    origin: 'legacy', title: 'Apertus v1.1 0.5B Instruct', upstream: 'swiss-ai/Apertus-v1.1-0.5B-Instruct',
    upstreamRevision: 'a140fd61fb57422c36a26301caea17edee799874',
    repository: 'mradermacher/Apertus-v1.1-0.5B-Instruct-GGUF', revision: '31edc86ab60e89f4f9ce18a0549ab6f2fc0cf7dc',
    file: 'Apertus-v1.1-0.5B-Instruct.Q4_K_M.gguf', sizeBytes: 381599296,
    sha256: previousLightSha256, legacyPath: `light-${previousLightSha256}.gguf`,
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q4_K_M',
    defaultContext: 2048, architecture: 'apertus', chatFormat: 'apertus', parameterCount: 400000000,
  }),
  'legacy-pro': publisherArtifact({
    origin: 'legacy', title: 'Qwen3.5-2B (Previous Pro)', upstream: 'Qwen/Qwen3.5-2B',
    upstreamRevision: '15852e8c16360a2fea060d615a32b45270f8a8fc',
    repository: 'bartowski/Qwen_Qwen3.5-2B-GGUF', revision: '7d26695454df6de5fbcce2e58681e62dae06ce43',
    file: 'Qwen_Qwen3.5-2B-Q4_K_M.gguf', sizeBytes: 1396198496,
    sha256: previousProSha256, legacyPath: `pro-${previousProSha256}.gguf`,
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q4_K_M',
    defaultContext: 4096, architecture: 'qwen35', chatFormat: 'qwen35', parameterCount: 2000000000,
  }),
  'legacy-nano': publisherArtifact({
    origin: 'legacy', legacyPath: 'nano.gguf', title: 'SmolLM2 135M Instruct (Legacy)',
    upstream: 'HuggingFaceTB/SmolLM2-135M-Instruct', repository: 'bartowski/SmolLM2-135M-Instruct-GGUF',
    revision: '09816acd5d99df7be770d85ea30822623dab342c',
    file: 'SmolLM2-135M-Instruct-Q4_K_M.gguf', sizeBytes: 105454432,
    sha256: '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q4_K_M', defaultContext: 1024,
    architecture: 'llama', chatFormat: 'chatml', parameterCount: 135000000,
  }),
  'legacy-light': publisherArtifact({
    origin: 'legacy', legacyPath: 'light.gguf', title: 'Granite 4.0 350M (Legacy)',
    upstream: 'ibm-granite/granite-4.0-350m', repository: 'ibm-granite/granite-4.0-350m-GGUF',
    revision: 'e9eb7109c8415b16669bb0a2207c151babc4d18a',
    file: 'granite-4.0-350m-Q4_K_M.gguf', sizeBytes: 236985760,
    sha256: '771c588a49607f274a2bba3185733607ebe6f74b996ab90e2d6bee0d98bcec52',
    license: 'Apache-2.0', termsUrl: apacheTerms, quantization: 'Q4_K_M', defaultContext: 2048,
    chatFormat: 'granite', parameterCount: 350000000,
  }),
  'legacy-advanced': {
    ...modelRegistry.light,
    origin: 'legacy', legacyPath: 'advanced.gguf', title: 'Qwen3.5 0.8B (Legacy)', defaultContext: 4096,
  },
};

export function artifactUrl(id: AiArtifactModelId | ModelArtifact): URL {
  const artifact = typeof id === 'string'
    ? ({ ...modelRegistry, ...legacyModelRegistry } as Record<string, ModelArtifact>)[id] : id;
  if (!artifact?.repository || !artifact.revision) throw new Error('This artifact does not have a publisher download URL.');
  return new URL(`https://huggingface.co/${artifact.repository}/resolve/${artifact.revision}/${encodeURIComponent(artifact.file)}`);
}

export function routableModels(task: AiTask): readonly AiArtifactModelId[] {
  return aiTaskModels[task];
}
