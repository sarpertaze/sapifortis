import { publicHttpsUrl } from './transport.js';

export type ModelPin = {
  id: string;
  name: string;
  tier: string;
  repository?: string;
  revision?: string;
  filename: string;
  bytes: number;
  sha256: string;
  license: string;
  architecture: string;
  context: number;
  source: 'official' | 'community' | 'local' | 'legacy';
  optional?: boolean;
  projector?: string;
  thinking?: boolean;
};

// Keep retired models and the bundled command assistant out of chat even
// when an old profile or a renamed GGUF supplies a different display name.
const excludedDigests = new Set([
  'e75f83268de11b2a1bcfab5f3b5c5c0c97569ddbbc0990aad88437e45b8ba292',
  '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d',
  '51fd2cb8337095c01670cb4ec264bea12f79d1ecc1e4ede91f8ccaf13ce30040',
]);
export function excludedFromLocalAI(value: string) {
  return excludedDigests.has(value.toLowerCase()) ||
    /^(?:legacy-)?nano$|bilgeulak|lfm2[.]5-230m|^nano ai$/iu.test(value);
}

const qwenMedium = 'unsloth/Qwen3.5-2B-GGUF';
const qwenMediumRevision = 'f6d5376be1edb4d416d56da11e5397a961aca8ae';
const nanbeige = 'Nanbeige/Nanbeige4.3-3B-GGUF';
const nanbeigeRevision = 'fe50591c889c2beeb957f0bc39a9bec23783846f';

// Length and LFS SHA-256 from the publisher Hub APIs at these exact revisions.
export const OFFICIAL_MODELS: readonly ModelPin[] = [
  { id: 'light', name: 'Light AI', tier: 'Light', repository: 'unsloth/Qwen3.5-0.8B-GGUF',
    revision: '6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',
    filename: 'Qwen3.5-0.8B-Q5_K_M.gguf', bytes: 590057728, context: 2048,
    sha256: 'c3ef5827b322c4be08a3a26ce424460d8b37daf593356c2cc1f4e40a7ab0581b',
    license: 'Apache-2.0', architecture: 'qwen35', source: 'official' },
  { id: 'medium', name: 'Medium AI', tier: 'Medium', repository: qwenMedium, revision: qwenMediumRevision,
    filename: 'Qwen3.5-2B-Q8_0.gguf', bytes: 2012012800, context: 4096,
    sha256: '1b04acba824817554f4ce23639bc8495ff70453b8fcb047900c731521021f2c1',
    license: 'Apache-2.0', architecture: 'qwen35', source: 'official', projector: 'medium-projector' },
  { id: 'medium-projector', name: 'Medium PNG projector', tier: 'Medium', repository: qwenMedium,
    revision: qwenMediumRevision, filename: 'mmproj-F16.gguf', bytes: 668227264, context: 4096,
    sha256: '7035e9cb8d7c6a9681d07eef9a364783e86ea4cd73faab2eabb4f43a101830c7',
    license: 'Apache-2.0', architecture: 'clip', source: 'official', optional: true },
  { id: 'pro', name: 'Pro AI', tier: 'Pro', repository: nanbeige, revision: nanbeigeRevision,
    filename: 'Nanbeige4.3-3B-Q8_0.gguf', bytes: 4434786912, context: 4096,
    sha256: 'ce7e36fe9782fbe45d960d3dcca0fce46026b7cffdc7c209ddb8b10b75aad097',
    license: 'Apache-2.0', architecture: 'nanbeige', source: 'official', thinking: true },
  { id: 'pro-q6', name: 'Pro AI Q6_K', tier: 'Pro', repository: nanbeige, revision: nanbeigeRevision,
    filename: 'Nanbeige4.3-3B-Q6_K.gguf', bytes: 3722832480, context: 4096,
    sha256: '5d89fb9600b8ffa82a5291f13b5f1f7f6a3ff38d1c6158668621fbbff4bfca1c',
    license: 'Apache-2.0', architecture: 'nanbeige', source: 'official', optional: true, thinking: true },
  { id: 'ultra', name: 'Ultra AI', tier: 'Ultra', repository: nanbeige, revision: nanbeigeRevision,
    filename: 'Nanbeige4.3-3B-BF16.gguf', bytes: 8343845472, context: 4096,
    sha256: 'dabbb25b4fb947d991e4a2071fe89216ac7784f0bd6f4058ea75ca8874db350b',
    license: 'Apache-2.0', architecture: 'nanbeige', source: 'official', optional: true },
];

export const LEGACY_RECOGNITION = new Map<string, { id: string; name: string }>([
  ['771c588a49607f274a2bba3185733607ebe6f74b996ab90e2d6bee0d98bcec52', { id: 'legacy-light', name: 'Granite 4.0 350M' }],
  ['bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517', { id: 'legacy-advanced', name: 'Qwen3.5 0.8B Q4_K_M' }],
  ['70c9d6393e0611a3f8f566f88806bb508ee758a75ab9143ca97488c29783788c', { id: 'legacy-falcon', name: 'Falcon H1 0.5B Q5' }],
  ['8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135', { id: 'legacy-gemma-1b', name: 'Gemma 3 1B IT' }],
  ['d4b9a894a585f1095e7de83e80e8f28b96c5abc514b91cf5ef9205f619d68cf2', { id: 'legacy-apertus', name: 'Apertus 0.5B' }],
  ['57a1085840f497d764a7fc5d346922dbde961efb54cc792ea81d694fd846a1d8', { id: 'legacy-pro', name: 'Qwen3.5 2B Q4_K_M' }],
]);

export function modelSource(model: ModelPin): URL {
  if (!model.repository || !model.revision ||
      !/^[\w.-]+\/[\w.-]+$/u.test(model.repository) || !/^[a-f0-9]{40}$/u.test(model.revision) ||
      !/^[\w.+-]+\.gguf$/iu.test(model.filename)) {
    throw new Error('The model does not have an immutable publisher address.');
  }
  return new URL(`https://huggingface.co/${model.repository}/resolve/${model.revision}/${encodeURIComponent(model.filename)}`);
}

export function modelDownloadRedirect(current: URL, location: string): URL {
  const target = publicHttpsUrl(new URL(location, current).href);
  const host = target.hostname;
  // Hugging Face's documented CDN edges supplement its Xet bridge and LFS hosts.
  if (host === 'huggingface.co' || host === 'cas-bridge.xethub.hf.co' ||
      host === 'us.aws.cdn.hf.co' || host === 'us.gcp.cdn.hf.co' ||
      /^cdn-lfs(?:-[a-z\d-]+)?\.(?:huggingface\.co|hf\.co)$/u.test(host)) return target;
  throw new Error('The publisher redirected to an unsupported model CDN.');
}
