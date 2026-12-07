import type { AiArtifactModelId, AiModelChoice, AiRoutingMode, AiRuntimeModel, AiSnapshot, AiTask } from '../shared/ai';
import { aiTaskModels, requiresExplicitModelSelection, supportsResearchDepth } from '../shared/ai';
import type { Panel } from '../shared/contracts';
import { isHelpTopic, type HelpTopic } from '../shared/help';
import type { MemoryMode } from '../shared/memory-profiles';
import type { ResearchDepth } from '../shared/research';
import type { MessageKey } from './messages';

const profileIdleMs: Record<MemoryMode, number> = {
  'epic-light': 0, 'ultra-light': 0, light: 15_000, balanced: 30_000, fast: 60_000, 'ultra-fast': 300_000,
};

export function aiIdleMs(mode: MemoryMode, state: Pick<AiSnapshot, 'followProfile' | 'idleSeconds'>): number {
  return state.followProfile ? profileIdleMs[mode] : state.idleSeconds * 1_000;
}

export function aiMayRun(mode: MemoryMode, low: boolean, state: Pick<AiSnapshot, 'enabled' | 'followProfile'>): boolean {
  return state.enabled && !low && (!state.followProfile || mode !== 'ultra-light');
}

export function modelReady(state: AiSnapshot, task: AiTask, model: AiSnapshot['preferred']): boolean {
  return state.models.some(entry => (model === 'auto' || entry.id === model) && modelEligible(entry, task));
}

const importedTasks = new Set<AiTask>(['assistant', 'summary', 'writing', 'translation', 'research']);

function modelEligible(entry: AiRuntimeModel, task: AiTask): boolean {
  return ['installed', 'active', 'update-available'].includes(entry.state) && (aiTaskModels[task].includes(entry.id) ||
    (importedTasks.has(task) && (entry.id.startsWith('local-') || entry.id.startsWith('community-'))));
}

interface RouteInput {
  models: readonly AiRuntimeModel[];
  task: AiTask;
  routingMode: AiRoutingMode;
  preferred: AiModelChoice;
  requested?: AiModelChoice;
  active?: AiArtifactModelId;
  thinking?: boolean;
  researchDepth?: ResearchDepth;
}

type RouteReason = 'selected' | 'locked' | 'task' | 'fallback';
type RouteFailure = 'no-eligible-model' | 'selection-required' | 'locked-model-unavailable';
export type AiRoute = { kind: 'ready' | 'confirm'; model: AiArtifactModelId; reason: RouteReason }
  | { kind: 'denied'; reason: RouteFailure };

export function resolveAiRoute({ models, task, routingMode, preferred, requested = 'auto', active, thinking, researchDepth = 'quick' }: RouteInput): AiRoute {
  const eligible = new Set(models.filter(entry => modelEligible(entry, task) && (!thinking || entry.id === 'pro') &&
    (!requiresExplicitModelSelection(entry.id) || requested === entry.id || preferred === entry.id) &&
    (task !== 'research' || supportsResearchDepth(entry.id, researchDepth)))
    .map(entry => entry.id));
  if (routingMode === 'always') {
    return preferred !== 'auto' && eligible.has(preferred) && (requested === 'auto' || requested === preferred)
      ? { kind: 'ready', model: preferred, reason: 'locked' }
      : { kind: 'denied', reason: 'locked-model-unavailable' };
  }
  if (routingMode === 'manual' && requested === 'auto') return { kind: 'denied', reason: 'selection-required' };
  if (requested !== 'auto' && !eligible.has(requested)) return { kind: 'denied', reason: 'no-eligible-model' };

  const selected = requested !== 'auto' ? requested : preferred !== 'auto' && eligible.has(preferred) ? preferred : undefined;
  const model = selected ?? aiTaskModels[task].find(candidate => eligible.has(candidate)) ??
    [...eligible].sort()[0];
  if (!model) return { kind: 'denied', reason: 'no-eligible-model' };
  const reason = selected ? 'selected' : preferred === 'auto' ? 'task' : 'fallback';
  const reference = active ?? (preferred === 'auto' ? undefined : preferred);
  return { kind: routingMode === 'ask' && reference !== undefined && reference !== model ? 'confirm' : 'ready', model, reason };
}

export const browserControlHelp = {
  settings: 'aiNanoSettings', tabs: 'aiNanoTabs', bookmarks: 'aiNanoBookmarks',
  history: 'aiNanoHistory', downloads: 'aiNanoDownloads', resources: 'aiNanoResources',
} as const satisfies Partial<Record<Panel, MessageKey>>;
type AiPanel = keyof typeof browserControlHelp;
export const nanoHelpMessages = {
  'display-language': { text: 'aiNanoHelpLanguage', suggestion: 'aiNanoOpenHelpLanguage' },
  'download-center': { text: 'aiNanoHelpDownloads', suggestion: 'aiNanoOpenHelpDownloads' },
} as const satisfies Partial<Record<HelpTopic, { text: MessageKey; suggestion: MessageKey }>>;
type NanoHelpTopic = keyof typeof nanoHelpMessages;
type ModelProposal = { panel: AiPanel } | { group: string };
export type AiProposal = ModelProposal | { helpTopic: NanoHelpTopic };

const nanoHelpQuestions: Record<NanoHelpTopic, RegExp> = {
  'display-language': /^(?:tarayıcı dilini (?:nereden|nasıl) (?:değiştiririm|değiştirebilirim)|(?:where|how) (?:do|can) i change (?:the |my )?(?:browser|display) language|(?:var|hur) (?:ändrar jag|byter jag|kan jag (?:ändra|byta)) (?:webbläsarens språk|webbläsarspråk(?:et)?|visningsspråk(?:et)?))$/u,
  'download-center': /^(?:indirmeler nerede|indirilenler nerede|indirmelerimi nerede bulabilirim|where (?:are|(?:do|can) i find) (?:my |the )?downloads|var (?:är|finns|hittar jag) (?:mina )?(?:nedladdningar(?:na)?|hämtningar(?:na)?))$/u,
};

function isNanoHelpTopic(topic: string): topic is NanoHelpTopic {
  return isHelpTopic(topic) && Object.hasOwn(nanoHelpMessages, topic);
}

export function nanoHelpProposal(model: AiArtifactModelId, task: AiTask, prompt: string): { helpTopic: NanoHelpTopic } | null {
  if (model !== 'nano' || task !== 'control') return null;
  const question = prompt.trim().normalize('NFC').toLowerCase().replace(/i\u0307/gu, 'i')
    .replace(/\s+/gu, ' ').replace(/\s*\?$/u, '');
  for (const [helpTopic, intent] of Object.entries(nanoHelpQuestions)) {
    if (isNanoHelpTopic(helpTopic) && intent.test(question)) {
      return { helpTopic };
    }
  }
  return null;
}

export function parseAiProposal(task: AiTask, output: string): ModelProposal | null {
  if ((task !== 'control' && task !== 'tabs') || output.length > 256) return null;
  try {
    const value: unknown = JSON.parse(output);
    if (typeof value !== 'object' || !value || Array.isArray(value) || Object.keys(value).length !== 1) return null;
    if (task === 'control' && 'action' in value && typeof value.action === 'string' && Object.hasOwn(browserControlHelp, value.action)) {
      return { panel: value.action as AiPanel };
    }
    if (task === 'tabs' && 'group' in value && typeof value.group === 'string') {
      const group = value.group.trim();
      if (group && group.length <= 48 && /^[\p{L}\p{N} _.-]+$/u.test(group)) return { group };
    }
  } catch { /* Inference can return incomplete or unsupported output. */ }
  return null;
}
