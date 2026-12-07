import type { CoreDisplayLocale, DisplayLocale } from './language-packs';
import type { ResearchDepth, ResearchReport } from './research';

export const aiModelIds = ['nano', 'light', 'medium', 'pro', 'ultra'] as const;
export type AiModelId = typeof aiModelIds[number];
export const legacyAiModelIds = [
  'legacy-nano', 'legacy-light', 'legacy-advanced', 'legacy-pro', 'legacy-apertus', 'legacy-falcon', 'legacy-gemma-1b',
] as const;
export type AiArtifactModelId = AiModelId | typeof legacyAiModelIds[number] | `local-${string}` | `community-${string}`;
export type AiModelChoice = 'auto' | AiArtifactModelId;
export const aiModelChoices = ['auto', ...aiModelIds] as const;
export const aiRoutingModes = ['automatic', 'always', 'ask', 'manual'] as const;
export type AiRoutingMode = typeof aiRoutingModes[number];
export const aiGenerationModes = ['fast', 'thinking'] as const;
export type AiGenerationMode = typeof aiGenerationModes[number];
export const aiBackends = ['cpu', 'vulkan'] as const;
export type AiBackend = typeof aiBackends[number];

export function isAiArtifactModelId(value: unknown): value is AiArtifactModelId {
  return typeof value === 'string' && ([...aiModelIds, ...legacyAiModelIds].some(id => id === value) ||
    /^(?:local|community)-[a-z0-9-]{1,96}$/.test(value));
}

const manuallySelectedModels = ['ultra', 'legacy-pro', 'legacy-apertus', 'legacy-falcon', 'legacy-gemma-1b'] as const;

export function requiresExplicitModelSelection(id: AiArtifactModelId): boolean {
  return manuallySelectedModels.some(model => model === id);
}

export const aiTasks = ['assistant', 'tabs', 'summary', 'control', 'writing', 'translation', 'history', 'memory', 'bookmarks', 'research'] as const;
export type AiTask = typeof aiTasks[number];
export const aiTaskModels: Record<AiTask, readonly AiArtifactModelId[]> = {
  assistant: ['medium', 'pro', 'light', 'legacy-advanced', 'legacy-light', ...manuallySelectedModels],
  tabs: ['nano', 'light', 'medium', 'pro', 'legacy-nano', 'legacy-light', ...manuallySelectedModels],
  summary: ['medium', 'pro', 'light', 'legacy-advanced', ...manuallySelectedModels],
  control: ['nano', 'light', 'medium', 'pro', 'legacy-light', ...manuallySelectedModels],
  writing: ['medium', 'pro', 'light', 'legacy-advanced', ...manuallySelectedModels],
  translation: ['light', 'medium', 'pro', 'legacy-advanced', ...manuallySelectedModels],
  history: ['light', 'medium', 'pro', 'legacy-light', 'legacy-advanced', ...manuallySelectedModels],
  memory: ['light', 'medium', 'pro', 'legacy-light', ...manuallySelectedModels],
  bookmarks: ['nano', 'light', 'medium', 'pro', ...manuallySelectedModels],
  research: ['light', 'medium', 'pro', ...manuallySelectedModels],
};

export function supportsResearchDepth(model: AiArtifactModelId, depth: ResearchDepth): boolean {
  return depth === 'quick' || (model !== 'light' && model !== 'legacy-apertus' && model !== 'legacy-falcon');
}

export interface AiPreferences {
  enabled: boolean;
  preferred: AiModelChoice;
  routingMode: AiRoutingMode;
  generationMode: AiGenerationMode;
  preferredBackend: AiBackend;
  responseLanguage: 'auto' | DisplayLocale;
  components: Record<AiTask, boolean>;
  onboarded: boolean;
  threads: number;
  maxTokens: number;
  context: number;
  followProfile: boolean;
  idleSeconds: number;
}

export type AiSettingsPatch = Partial<Omit<AiPreferences, 'components'>>;

export function defaultAiPreferences(): AiPreferences {
  return {
    enabled: false, preferred: 'auto', routingMode: 'automatic', generationMode: 'fast', preferredBackend: 'cpu', responseLanguage: 'auto',
    onboarded: false, threads: 2, maxTokens: 256, context: 2048,
    followProfile: true, idleSeconds: 0,
    components: {
      assistant: true, tabs: false, summary: false, control: false,
      writing: false, translation: false, history: false, memory: false, bookmarks: false, research: false,
    },
  };
}

export const aiLimits = {
  promptChars: 4_000, maxThreads: 16, minContext: 512, maxContext: 8192,
  minTokens: 16, maxTokens: 2048, maxIdleSeconds: 300, conversationTurns: 2, conversationFieldChars: 600,
} as const;
export const pageTranslationExcerptLimit = 1_000;

export const aiVision = {
  imageMaxBytes: 2 * 1024 * 1024,
  imageMaxDimension: 1024,
  projector: {
    file: 'mmproj-Qwen_Qwen3.5-4B-f16.gguf', bytes: 672_423_488,
    sha256: '659b59dd44b73b1cd34af6cc424669484b06dc80f4340adf8ea84ad776eef813',
    source: 'https://huggingface.co/bartowski/Qwen_Qwen3.5-4B-GGUF/blob/4168f45a16a1290d65a4ec0fa312ae917a4c15d6/mmproj-Qwen_Qwen3.5-4B-f16.gguf',
    license: 'Apache-2.0',
  },
} as const;

export type AiVisionSelectionKind = 'image' | 'projector';
export interface AiVisionAttachment { token: string; name: string }

export interface PageTranslationInfo {
  language: CoreDisplayLocale;
  sourceTitle: string;
  excerptCharacters: number;
  truncated: boolean;
}

export interface AiTurn { prompt: string; response: string }

export type AiModelState = 'unavailable' | 'not-installed' | 'queued' | 'downloading' | 'paused' | 'verifying' |
  'installing' | 'installed' | 'loading' | 'active' | 'running' | 'unloading' | 'update-available' | 'incompatible' | 'corrupted' | 'failed' | 'removing';

export interface AiRuntimeModel {
  id: AiArtifactModelId;
  title: string;
  sizeBytes: number;
  license: string;
  upstream?: string;
  revision?: string;
  quantization?: string;
  defaultContext?: number;
  state: AiModelState;
  receivedBytes?: number;
  error?: string;
}

export interface AiRuntimeStatus {
  runtimeAvailable: boolean;
  models: AiRuntimeModel[];
  backend?: AiBackend;
  offloadedLayers?: number;
  vulkanBundlePresent?: boolean;
  vision?: { projectorReady: boolean };
}

export interface AiRuntimeEvent { type: 'token'; text: string }
export interface AiSnapshot extends AiPreferences, AiRuntimeStatus { allowed: boolean }
export interface AiToken { requestId: string; text: string }
export type AiSelectionTask = 'assistant' | 'writing' | 'translation';
export interface AiSelection { task: AiSelectionTask; text: string; workspaceId: string; tabId: string }
export interface AiResult {
  text: string;
  model: AiArtifactModelId;
  suggestion?: string;
  routingReason?: string;
  research?: ResearchReport;
  pageTranslation?: PageTranslationInfo;
  generation?: { mode: AiGenerationMode; thinkingBudgetReached: boolean };
  inferenceBackend?: { effective: AiBackend; offloadedLayers: number; fallback: boolean };
}
