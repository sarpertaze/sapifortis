import { bookmarkSources, downloadEngines, historySources, isDownloadLimit, passwordSources, searchEngines, widgetIds, type Action, type Layout, type Panel, type SearchEngine } from '../shared/contracts';
import { aiBackends, aiGenerationModes, aiLimits, aiRoutingModes, aiTasks, isAiArtifactModelId } from '../shared/ai';
import { coreDisplayLocales, isDisplayLocale, isOptionalDisplayLocale } from '../shared/language-packs';
import { isBraveSearchKey, researchDepths, researchEndpoint, researchModes, researchProviders, researchRequestLimit } from '../shared/research';
import { isTranslationRoute, offlineTranslationTextLimit, translationPairIds } from '../shared/translation-packs';
import { isHelpTarget, isHelpTopic, terminalPanelCommands } from '../shared/help';

const engines: Record<SearchEngine, string> = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
};

export const panels: ReadonlySet<Panel> = new Set([
  'browse', 'history', 'bookmarks', 'downloads', 'settings', 'workspaces', 'tabs',
  'privacy', 'extensions', 'resources', 'reader', 'pdf', 'help', 'ai', 'ai-models', 'languages',
]);

const internalRoutes = new Map<string, Panel>([
  ['sapifortis://settings', 'settings'], ['sapifortis://extensions', 'extensions'],
  ['sapifortis://history', 'history'], ['sapifortis://bookmarks', 'bookmarks'], ['sapifortis://downloads', 'downloads'],
  ['sapifortis://resources', 'resources'], ['sapifortis://help', 'help'], ['sapifortis://ai', 'ai'],
  ['sapifortis://settings/ai', 'ai'], ['sapifortis://ai/models', 'ai-models'], ['sapifortis://settings/languages', 'languages'],
]);

export function internalRoute(input: string): Panel | undefined {
  return internalRoutes.get(input.trim().replace(/\/$/u, '').toLowerCase());
}

export function webUrl(input: string): string | null {
  if (typeof input !== 'string' || input.length > 8_192 || /[\u0000-\u0020\u007F]/u.test(input)) return null;
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function address(input: string, engine: SearchEngine): string | null {
  const value = input.trim();
  if (!value || value.length > 8_192 || /[\u0000-\u001f\u007F]/u.test(value)) return null;
  if (/^https?:/i.test(value)) return webUrl(value);
  const loopback = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i.test(value);
  const looksLikeHost = /^(?:[^\s./:@?#]+\.)+[^\s./:@?#]+(?=[:/?#]|$)/u.test(value) && !/\s/u.test(value);
  if (loopback || looksLikeHost) return webUrl(`${loopback ? 'http' : 'https'}://${value}`);
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || /^[/\\]/.test(value)) return null;
  return engines[engine] + encodeURIComponent(value);
}

export function originOf(input: string): string | null {
  const allowed = webUrl(input);
  return allowed ? new URL(allowed).origin : null;
}

export function subframeAllowed(input: string): boolean {
  if (webUrl(input) || input === 'about:blank' || input === 'about:srcdoc') return true;
  return input.startsWith('data:') || input.startsWith('blob:https:') || input.startsWith('blob:http:');
}

const commandPanels = new Set<string>(terminalPanelCommands);
const themeNames: Record<string, 'midnight' | 'matrix' | 'nordic' | 'silicon' | 'adaptive'> = {
  midnight: 'midnight', 'midnight intelligence': 'midnight', matrix: 'matrix', 'matrix classic': 'matrix',
  nordic: 'nordic', 'nordic light': 'nordic', silicon: 'silicon', 'silicon black': 'silicon', adaptive: 'adaptive',
};

export function terminal(input: string, engine: SearchEngine, workspaces: { id: string; name: string }[]): Action | null {
  const text = input.trim();
  if (text.length > 4_096 || !text) return null;
  const requestedCommand = text.startsWith('/');
  const [word, ...parts] = (requestedCommand ? text.slice(1) : text).split(/\s+/);
  const command = word.toLowerCase();
  const args = parts.join(' ');
  if (commandPanels.has(command) && !args) return { type: 'panel', panel: command as Panel };
  if (command === 'help' && !args) return { type: 'help:open', topic: 'browser-commands' };
  if (command === 'memory' && !args) return { type: 'panel', panel: 'resources' };
  if (command === 'open') {
    const target = address(args, engine);
    if (!target || target.startsWith(engines[engine])) return null;
    return { type: 'navigate', input: target };
  }
  if (command === 'search') return args ? { type: 'navigate', input: engines[engine] + encodeURIComponent(args) } : null;
  if (command === 'workspace') {
    const workspace = workspaces.find((entry) => entry.name.toLowerCase() === args.toLowerCase());
    return workspace ? { type: 'workspace:select', id: workspace.id } : null;
  }
  if (command === 'theme') {
    const name = args.toLowerCase();
    return Object.hasOwn(themeNames, name) ? { type: 'settings', patch: { theme: themeNames[name] } } : null;
  }
  return requestedCommand ? null : { type: 'navigate', input: text };
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
const str = (value: unknown, max = 128): value is string =>
  typeof value === 'string' && value.length <= max && !/[\u0000\u007F]/u.test(value);
const optionalString = (value: unknown, max?: number) => value === undefined || str(value, max);
const bool = (value: unknown): value is boolean => typeof value === 'boolean';
const oneOf = (value: unknown, items: readonly unknown[]) => items.includes(value);
const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z\d:._-]{1,128}$/.test(value);
const optionalId = (value: unknown) => value === undefined || id(value);
const slotKey = (value: unknown) => typeof value === 'string' && /^(saved|live|private)\/[A-Za-z\d:._-]{1,128}\/[A-Za-z\d:._-]{1,128}$/.test(value);
const directions = [-1, 1] as const;
const permissions = ['media', 'notifications', 'geolocation'] as const;
const backupSections = ['settings', 'bookmarks', 'history', 'workspaces', 'themes', 'home', 'extensions'] as const;
const integer = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const modelChoice = (value: unknown) => value === 'auto' || isAiArtifactModelId(value);
const aiSettingChecks: Record<string, (value: unknown) => boolean> = {
  enabled: bool, onboarded: bool, followProfile: bool, preferred: modelChoice,
  routingMode: value => oneOf(value, aiRoutingModes), generationMode: value => oneOf(value, aiGenerationModes),
  preferredBackend: value => oneOf(value, aiBackends),
  responseLanguage: value => value === 'auto' || isDisplayLocale(value),
  threads: value => integer(value, 1, aiLimits.maxThreads),
  maxTokens: value => integer(value, aiLimits.minTokens, aiLimits.maxTokens),
  context: value => integer(value, aiLimits.minContext, aiLimits.maxContext),
  idleSeconds: value => integer(value, 0, aiLimits.maxIdleSeconds),
};
const researchSettingChecks: Record<string, (value: unknown) => boolean> = {
  mode: value => oneOf(value, researchModes), provider: value => oneOf(value, researchProviders),
  endpoint: value => typeof value === 'string' && (value === '' || Boolean(researchEndpoint(value))),
  maxSources: value => integer(value, 1, 20), maxRequests: value => integer(value, 1, researchRequestLimit),
};

export function parseAction(value: unknown): Action | null {
  if (!isObject(value) || Object.keys(value).length > 10) return null;
  let valid: boolean;
  switch (value.type) {
    case 'navigate':
      valid = str(value.input, 8_192) && optionalId(value.id) && (value.newTab === undefined || bool(value.newTab)); break;
    case 'home:search':
      valid = str(value.input, 8_192) && (value.engine === undefined || oneOf(value.engine, searchEngines)) &&
        (value.newTab === undefined || bool(value.newTab)); break;
    case 'ai:settings': valid = isObject(value.patch) && Object.entries(value.patch).every(([key, entry]) =>
      Object.hasOwn(aiSettingChecks, key) && aiSettingChecks[key](entry)); break;
    case 'ai:component': valid = oneOf(value.task, aiTasks) && bool(value.enabled); break;
    case 'ai:model': {
      const token = typeof value.consent === 'string' &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.consent);
      const confirmed = oneOf(value.operation, ['install', 'repair', 'update', 'remove']);
      valid = isAiArtifactModelId(value.id) &&
        ((confirmed && (value.consent === undefined || token)) ||
          (value.operation === 'decline-consent' && token) ||
          (oneOf(value.operation, ['cancel', 'check-update', 'load', 'unload', 'verify']) && value.consent === undefined));
      break;
    }
    case 'ai:run': valid = id(value.requestId) && oneOf(value.task, aiTasks) && str(value.prompt, aiLimits.promptChars) &&
      (value.model === undefined || modelChoice(value.model)) && (value.context === undefined || bool(value.context)) &&
      (value.generationMode === undefined || oneOf(value.generationMode, aiGenerationModes)) &&
      (value.vision === undefined || (typeof value.vision === 'string' && /^[a-f0-9-]{36}$/.test(value.vision) &&
        value.task === 'assistant' && value.model === 'pro' && value.generationMode === 'fast' &&
        value.context === undefined && value.conversation === undefined && value.web === undefined && value.pageTranslation === undefined)) &&
      (value.pageTranslation === undefined || (value.task === 'translation' && value.context === true && value.prompt === '' &&
        value.web === undefined && value.conversation === undefined && oneOf(value.pageTranslation, coreDisplayLocales))) &&
      (value.web === undefined || (oneOf(value.task, ['assistant', 'research']) && isObject(value.web) &&
        Object.keys(value.web).every(key => ['explicit', 'depth', 'approvedUrl'].includes(key)) &&
        bool(value.web.explicit) && oneOf(value.web.depth, researchDepths) && (value.web.approvedUrl === undefined ||
          (value.web.explicit === true && str(value.web.approvedUrl, 512) && Boolean(researchEndpoint(value.web.approvedUrl)))))) &&
      (value.conversation === undefined || (value.task === 'assistant' && Array.isArray(value.conversation) &&
        value.conversation.length <= aiLimits.conversationTurns && value.conversation.every(turn =>
          isObject(turn) && Object.keys(turn).length === 2 && str(turn.prompt, aiLimits.conversationFieldChars) &&
          str(turn.response, aiLimits.conversationFieldChars)))); break;
    case 'ai:cancel': case 'ai:apply': valid = id(value.requestId); break;
    case 'ai:researchSettings': valid = isObject(value.patch) && Object.entries(value.patch).every(([key, entry]) =>
      Object.hasOwn(researchSettingChecks, key) && researchSettingChecks[key](entry)); break;
    case 'ai:braveKey': valid = Object.keys(value).length === 2 && (value.key === null || isBraveSearchKey(value.key)); break;
    case 'translate:install': case 'translate:verify': case 'translate:remove':
      valid = oneOf(value.pair, translationPairIds); break;
    case 'translate:run':
      valid = isTranslationRoute(value.pair) && id(value.requestId) &&
        ((value.context === true && value.text === undefined) ||
          (value.context === undefined && typeof value.text === 'string' && value.text.length <= offlineTranslationTextLimit &&
            Boolean(value.text.trim()) && !/\u0000/u.test(value.text)));
      break;
    case 'translate:cancel': valid = id(value.requestId); break;
    case 'ai:catalog': valid = str(value.query, 128) && optionalString(value.cursor, 512); break;
    case 'ai:community': valid = str(value.url, 1024) && URL.parse(value.url)?.origin === 'https://huggingface.co'; break;
    case 'ai:import': case 'ai:hardware': case 'ai:openFolder': case 'ai:modelsRefresh': case 'ai:catalogCancel':
    case 'language:install': valid = true; break;
    case 'language:select': valid = isDisplayLocale(value.locale); break;
    case 'language:verify': case 'language:remove': valid = isOptionalDisplayLocale(value.locale); break;
    case 'back': case 'forward': case 'reload': case 'stop': case 'home':
      valid = optionalId(value.id); break;
    case 'tabs:new': valid = optionalString(value.url, 8_192); break;
    case 'tabs:close': case 'tabs:select': case 'tabs:pin': case 'tabs:duplicate':
    case 'tabs:split': case 'tabs:discard': case 'tabs:restoreRecent': case 'workspace:select': case 'workspace:remove':
    case 'bookmark:remove': case 'theme:delete': case 'theme:export': case 'https:allow':
      valid = id(value.id); break;
    case 'tabs:mute': valid = Object.keys(value).length === 3 && id(value.id) && bool(value.muted); break;
    case 'tabs:move': valid = id(value.id) && id(value.before); break;
    case 'tabs:group': case 'workspace:rename': valid = id(value.id) && str(value.name, 80); break;
    case 'tabs:parent': valid = id(value.id) && (value.parentId === null || id(value.parentId)); break;
    case 'workspace:create': valid = str(value.name, 80) && bool(value.isolated); break;
    case 'workspace:move': valid = id(value.id) && oneOf(value.direction, directions); break;
    case 'bookmark:toggle': valid = optionalId(value.id) && optionalString(value.folder, 80); break;
    case 'bookmark:move': valid = id(value.id) && str(value.folder, 100) && optionalId(value.folderId); break;
    case 'bookmark:folder': valid = str(value.name, 80); break;
    case 'bookmark:importBrowser': valid = oneOf(value.source, bookmarkSources); break;
    case 'history:import': valid = oneOf(value.source, historySources); break;
    case 'passwords:import': valid = oneOf(value.source, passwordSources); break;
    case 'tabs:protect': valid = id(value.id) && bool(value.enabled); break;
    case 'tabs:keepActive':
      valid = id(value.id) && bool(value.enabled) && (value.replace === undefined || slotKey(value.replace)); break;
    case 'tabs:releaseKeepActive': case 'tabs:prioritizeKeepActive': valid = slotKey(value.key); break;
    case 'tabs:protectOrigin': valid = id(value.id) && str(value.origin, 512) && bool(value.enabled); break;
    case 'memory:hint': valid = id(value.id) && oneOf(value.source, ['shortcut', 'bookmark']) && bool(value.enabled); break;
    case 'tabs:reopen': case 'tabs:unsplit': case 'window:new': case 'window:private':
    case 'bookmark:import': case 'bookmark:export': case 'history:clear': case 'history:export': case 'passwords:export': case 'extension:add':
    case 'reader:open': case 'pdf:open': case 'pdf:current': case 'pdf:save': case 'theme:import':
    case 'download:clear': case 'privacy:clearSiteData':
    case 'backup:restore': case 'resources:refresh': case 'update:check': case 'update:open': valid = true; break;
    case 'panel': valid = panels.has(value.panel as Panel); break;
    case 'help:open': valid = Object.keys(value).every(key => key === 'type' || key === 'topic') &&
      (value.topic === undefined || isHelpTopic(value.topic)); break;
    case 'help:target': valid = Object.keys(value).length === 2 && isHelpTarget(value.target); break;
    case 'find': valid = str(value.query, 250) && (value.forward === undefined || bool(value.forward)); break;
    case 'zoom': valid = oneOf(value.delta, [-1, 0, 1]); break;
    case 'settings': valid = isObject(value.patch) && Object.keys(value.patch).length <= 24 &&
      (!Object.hasOwn(value.patch, 'downloadEngine') || oneOf(value.patch.downloadEngine, downloadEngines)) &&
      (!Object.hasOwn(value.patch, 'downloadLimitKiB') || isDownloadLimit(value.patch.downloadLimitKiB)) &&
      (!Object.hasOwn(value.patch, 'siteLanguage') || isDisplayLocale(value.patch.siteLanguage)) &&
      (!Object.hasOwn(value.patch, 'spellcheckEnabled') || bool(value.patch.spellcheckEnabled)) &&
      (!Object.hasOwn(value.patch, 'spellcheckLanguages') || (Array.isArray(value.patch.spellcheckLanguages) &&
        value.patch.spellcheckLanguages.length <= 5 && value.patch.spellcheckLanguages.every(isDisplayLocale))) &&
      !Object.hasOwn(value.patch, 'displayLocale') &&
      !Object.hasOwn(value.patch, 'memoryMode') &&
      !Object.hasOwn(value.patch, 'heavyKeepActive') &&
      !Object.hasOwn(value.patch, 'ultraHeavyKeepActive'); break;
    case 'privacy:toggle': case 'privacy:exception': valid = bool(value.enabled); break;
    case 'privacy:removeException': valid = str(value.hostname, 255); break;
    case 'permission:resolve':
      valid = id(value.id) && oneOf(value.decision, ['once', 'allow', 'deny', 'deny-always']); break;
    case 'permission:revoke':
      valid = str(value.origin, 512) && oneOf(value.permission, permissions); break;
    case 'extension:toggle': valid = id(value.key) && bool(value.enabled); break;
    case 'extension:remove': valid = id(value.key); break;
    case 'download': valid = id(value.id) && oneOf(value.operation, ['pause', 'resume', 'cancel', 'reveal']); break;
    case 'download:saveLink': valid = typeof value.url === 'string' && value.url.length <= 1024 && typeof value.automatic === 'boolean'; break;
    case 'theme:save': valid = isObject(value.theme) && Object.keys(value.theme).length <= 4; break;
    case 'widgets': valid = Array.isArray(value.widgets) && value.widgets.length <= widgetIds.length; break;
    case 'shortcuts': valid = Array.isArray(value.shortcuts) && value.shortcuts.length <= 24; break;
    case 'notes': valid = str(value.text, 20_000); break;
    case 'backup:export':
      valid = value.sections === undefined || (
        Array.isArray(value.sections) && value.sections.length <= backupSections.length &&
        value.sections.every((section: unknown) => oneOf(section, backupSections))
      ); break;
    case 'terminal': valid = str(value.input, 4_096); break;
    default: return null;
  }
  return valid ? value as unknown as Action : null;
}

export function parseLayout(value: unknown): Layout | null {
  if (!isObject(value)) return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 32_768)) return null;
  return { x, y, width, height } as Layout;
}
