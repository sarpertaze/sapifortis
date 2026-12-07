import { isAbsolute } from 'node:path';
import {
  builtinThemes, defaultHomeSettings, defaultHomeWidgets, defaultSettings, downloadEngines, httpsModes, isDownloadLimit, searchEngines, secureDnsModes, secureDnsProviders,
  mainHomeWidgets, widgetIds, type AppData, type Bookmark, type BookmarkFolder, type HomeProfile, type HomeSettings,
  type CustomTheme, type DownloadRecord, type ExtensionRecord, type HistoryEntry,
  type HomeWidget, type PermissionRule, type SavedTab, type Settings, type Shortcut, type Workspace,
} from '../shared/contracts';
import { aiBackends, aiGenerationModes, aiLimits, aiRoutingModes, aiTasks, defaultAiPreferences, isAiArtifactModelId, type AiPreferences } from '../shared/ai';
import { coreLanguage, displayLocales } from '../shared/language-packs';
import { defaultResearchPreferences, researchEndpoint, researchModes, researchProviders, researchRequestLimit, type ResearchPreferences } from '../shared/research';
import { hasAccessibleThemeColors } from '../shared/theme-colors';
import { defaultMemoryMode, maxKeepActiveCapacity } from '../shared/memory-profiles';
import { savedSlotKeys } from './keep-active';
import { bookmarkLimits } from './bookmark-tree';
import { httpException } from '../shared/http-navigation';

export function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value as Record<string, unknown>;
}

export function assertKeys(value: Record<string, unknown>, expected: readonly string[], label: string): void {
  if (Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) {
    throw new Error(`Unexpected fields in ${label}.`);
  }
}

export function list<T>(value: unknown, limit: number, read: (entry: unknown) => T, label: string): T[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error(`Invalid ${label}.`);
  return Array.from(value, read);
}

export function unique<T>(entries: T[], key: (entry: T) => string, label: string): T[] {
  if (new Set(entries.map(key)).size !== entries.length) throw new Error(`Duplicate ${label}.`);
  return entries;
}

function string(value: unknown, limit: number, label: string): string {
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function label(value: unknown, limit: number, field: string, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > limit) throw new Error(`Invalid ${field}.`);
  const result = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!allowEmpty && !result) throw new Error(`Missing ${field}.`);
  return result;
}

export function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`Invalid ${label}.`);
  return value;
}

function number(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function integer(value: unknown, min: number, max: number, label: string): number {
  const result = number(value, min, max, label);
  if (!Number.isSafeInteger(result)) throw new Error(`Invalid ${label}.`);
  return result;
}

export function choice<T extends string | number>(value: unknown, choices: readonly T[], label: string): T {
  const match = choices.find(option => option === value);
  if (match === undefined) throw new Error(`Invalid ${label}.`);
  return match;
}

function identifier(value: unknown, field: string): string {
  const result = string(value, 100, field);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/u.test(result) || ['constructor', 'prototype'].includes(result.toLowerCase())) {
    throw new Error(`Invalid ${field}.`);
  }
  return result;
}

function profile(value: unknown): string {
  const result = identifier(value, 'profile');
  if (/^(?:persist:)?(?:private|incognito)/iu.test(result)) throw new Error('Private profiles cannot be saved.');
  return result;
}

function idOrNull(value: unknown, field: string): string | null {
  return value === null ? null : identifier(value, field);
}

function date(value: unknown, field: string): number {
  return integer(value, 0, 8_640_000_000_000_000, field);
}

export function httpUrl(value: unknown): URL {
  const text = string(value, 8192, 'web address');
  if (/\s/u.test(text)) throw new Error('Invalid web address.');
  const url = URL.parse(text);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 8192) {
    throw new Error('Only HTTP and HTTPS addresses without embedded credentials are supported.');
  }
  return url;
}

function origin(value: unknown): string {
  const url = httpUrl(value);
  if (url.href !== `${url.origin}/`) throw new Error('A site rule must target a web origin.');
  return url.origin;
}

function webAddress(value: unknown, portable: boolean, allowHome = false): string {
  if (allowHome && (value === '' || value === 'about:blank' || value === 'sapifortis://home')) return value;
  const url = httpUrl(value);
  if (portable) {
    url.search = '';
    url.hash = '';
  }
  return url.href;
}

function customThemeId(value: unknown): CustomTheme['id'] {
  if (typeof value !== 'string' || !value.startsWith('custom:')) throw new Error('Invalid custom theme ID.');
  return `custom:${identifier(value.slice(7), 'theme ID')}`;
}

export function validateHomeSettings(input: Partial<Record<keyof HomeSettings, unknown>>): HomeSettings {
  const defaults = defaultHomeSettings;
  return {
    minimalHome: boolean(input.minimalHome ?? defaults.minimalHome, 'minimal home'),
    homeMode: choice(input.homeMode ?? defaults.homeMode, ['web', 'ai'], 'home mode'),
    showAiHome: boolean(input.showAiHome ?? defaults.showAiHome, 'home AI controls'),
    homeSearchNewTab: boolean(input.homeSearchNewTab ?? defaults.homeSearchNewTab, 'home search destination'),
    homeShowProvider: boolean(input.homeShowProvider ?? defaults.homeShowProvider, 'home provider selector'),
    homeShowWidgets: boolean(input.homeShowWidgets ?? defaults.homeShowWidgets, 'home widget visibility'),
    homeWidgetColumns: choice(input.homeWidgetColumns ?? defaults.homeWidgetColumns, [1, 2, 3], 'home widget columns'),
    homeWidgetAlignment: choice(input.homeWidgetAlignment ?? defaults.homeWidgetAlignment, ['center', 'start'], 'home widget alignment'),
  };
}

export function validateAiPreferences(value: unknown): AiPreferences {
  const input = object(value, 'AI preferences');
  const defaults = defaultAiPreferences();
  const components = object(input.components ?? {}, 'AI components');
  for (const task of aiTasks) defaults.components[task] = boolean(components[task] ?? defaults.components[task], 'AI component');
  const preferred = input.preferred === 'advanced' ? 'medium' : input.preferred ?? defaults.preferred;
  if (preferred !== 'auto' && !isAiArtifactModelId(preferred)) throw new Error('Invalid AI model choice.');
  return {
    enabled: boolean(input.enabled ?? defaults.enabled, 'AI enablement'),
    preferred,
    routingMode: choice(input.routingMode ?? defaults.routingMode, aiRoutingModes, 'AI routing mode'),
    generationMode: choice(input.generationMode ?? defaults.generationMode, aiGenerationModes, 'AI generation mode'),
    preferredBackend: choice(input.preferredBackend ?? defaults.preferredBackend, aiBackends, 'AI inference backend'),
    responseLanguage: choice(input.responseLanguage ?? defaults.responseLanguage, ['auto', ...displayLocales] as const, 'AI response language'),
    onboarded: boolean(input.onboarded ?? defaults.onboarded, 'AI onboarding'),
    threads: integer(input.threads ?? defaults.threads, 1, aiLimits.maxThreads, 'AI threads'),
    maxTokens: integer(input.maxTokens ?? defaults.maxTokens, aiLimits.minTokens, aiLimits.maxTokens, 'AI token limit'),
    context: integer(input.context ?? defaults.context, aiLimits.minContext, aiLimits.maxContext, 'AI context'),
    followProfile: boolean(input.followProfile ?? defaults.followProfile, 'AI performance profile'),
    idleSeconds: integer(input.idleSeconds ?? defaults.idleSeconds, 0, aiLimits.maxIdleSeconds, 'AI idle unloading'),
    components: defaults.components,
  };
}

export function validateResearchPreferences(value: unknown): ResearchPreferences {
  const entry = object(value, 'research preferences');
  const defaults = defaultResearchPreferences;
  const endpoint = typeof entry.endpoint === 'string' ? researchEndpoint(entry.endpoint) : undefined;
  const provider = choice(entry.provider ?? defaults.provider, researchProviders, 'research provider');
  return {
    mode: entry.provider == null ? defaults.mode : choice(entry.mode ?? defaults.mode, researchModes, 'research mode'), provider,
    maxSources: integer(entry.maxSources ?? defaults.maxSources, 1, 20, 'research source limit'),
    maxRequests: integer(entry.maxRequests ?? defaults.maxRequests, 1, researchRequestLimit, 'research request limit'),
    ...((provider === 'searxng' || provider === 'rss') && endpoint ? { endpoint } : {}),
  };
}

export function validateSettings(value: unknown): Settings {
  const input = object(value, 'settings');
  const theme = typeof input.theme === 'string' && input.theme.startsWith('custom:')
    ? customThemeId(input.theme)
    : choice(input.theme, [...builtinThemes, 'adaptive'] as const, 'theme');
  const legacyLanguage = choice(input.language ?? defaultSettings.language, ['en', 'tr', 'sv'] as const, 'language');
  const legacyLocale = legacyLanguage === 'en' ? 'en-US' : legacyLanguage;
  const displayLocale = choice(input.displayLocale ?? legacyLocale, displayLocales, 'display locale');
  return {
    httpsMode: choice(input.httpsMode ?? defaultSettings.httpsMode, httpsModes, 'HTTPS mode'),
    httpExceptions: unique(list(input.httpExceptions ?? [], 100, entry => {
      const origin = httpException(entry);
      if (!origin) throw new Error('Invalid HTTP exception.');
      return origin;
    }, 'HTTP exceptions'), origin => origin, 'HTTP exception'),
    secureDnsMode: choice(input.secureDnsMode ?? defaultSettings.secureDnsMode, secureDnsModes, 'secure DNS mode'),
    secureDnsProvider: choice(input.secureDnsProvider ?? defaultSettings.secureDnsProvider, secureDnsProviders, 'secure DNS provider'),
    resourceAlerts: boolean(input.resourceAlerts ?? defaultSettings.resourceAlerts, 'resource alerts'),
    riskyDownloadWarnings: boolean(input.riskyDownloadWarnings ?? defaultSettings.riskyDownloadWarnings, 'download warnings'),
    downloadEngine: downloadEngines.find(engine => engine === input.downloadEngine) ?? defaultSettings.downloadEngine,
    downloadLimitKiB: isDownloadLimit(input.downloadLimitKiB) ? input.downloadLimitKiB : defaultSettings.downloadLimitKiB,
    sleepBackgroundTabs: boolean(input.sleepBackgroundTabs ?? defaultSettings.sleepBackgroundTabs, 'background tab sleep'),
    memoryMode: defaultMemoryMode,
    heavyKeepActive: integer(input.heavyKeepActive === undefined ? defaultSettings.heavyKeepActive : input.heavyKeepActive, 0, maxKeepActiveCapacity, 'Heavy keep-active capacity'),
    ultraHeavyKeepActive: integer(input.ultraHeavyKeepActive === undefined ? defaultSettings.ultraHeavyKeepActive : input.ultraHeavyKeepActive, 0, maxKeepActiveCapacity, 'Ultra Heavy keep-active capacity'),
    theme, language: coreLanguage(displayLocale), displayLocale,
    siteLanguage: choice(input.siteLanguage ?? legacyLocale, displayLocales, 'website language'),
    spellcheckEnabled: boolean(input.spellcheckEnabled ?? defaultSettings.spellcheckEnabled, 'spellcheck'),
    spellcheckLanguages: Array.from(new Set(list(input.spellcheckLanguages ?? defaultSettings.spellcheckLanguages, 5,
      entry => choice(entry, displayLocales, 'spellcheck language'), 'spellcheck languages'))),
    adaptiveLight: choice(input.adaptiveLight, builtinThemes, 'light theme'),
    adaptiveDark: choice(input.adaptiveDark, builtinThemes, 'dark theme'),
    verticalTabs: boolean(input.verticalTabs, 'vertical tabs'),
    density: choice(input.density, ['compact', 'comfortable'], 'UI density'),
    uiScale: integer(input.uiScale, 75, 150, 'UI scale'),
    motion: choice(input.motion, ['system', 'reduced', 'full'], 'motion preference'),
    background: boolean(input.background, 'background'),
    backgroundOpacity: integer(input.backgroundOpacity, 0, 100, 'background opacity'),
    animateBackground: boolean(input.animateBackground, 'background animation'),
    ...validateHomeSettings(input),
    searchEngine: choice(input.searchEngine, searchEngines, 'search engine'),
  };
}

export function validateTheme(value: unknown): CustomTheme {
  const theme = object(value, 'theme');
  const colors = object(theme.colors, 'theme colors');
  const color = (value: unknown) => {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/iu.test(value)) throw new Error('Enter colors as six-digit HEX values.');
    return value.toUpperCase();
  };
  const output: CustomTheme = {
    id: customThemeId(theme.id), name: label(theme.name, 100, 'theme name'),
    colors: {
      background: color(colors.background), surface: color(colors.surface), accent: color(colors.accent), text: color(colors.text),
    },
    radius: integer(theme.radius, 0, 24, 'corner radius'),
  };
  if (!hasAccessibleThemeColors(output.colors)) {
    throw new Error('Use at least 4.5:1 text contrast and 3:1 accent contrast on the background and surface.');
  }
  return output;
}

export function validateThemes(value: unknown): CustomTheme[] {
  return unique(list(value, 80, validateTheme, 'custom themes'), theme => theme.id, 'theme ID');
}

export function validateWidgets(value: unknown): HomeWidget[] {
  const widgets = unique(list(value, widgetIds.length, entry => {
    const widget = object(entry, 'widget');
    return {
      id: choice(widget.id === 'weather' ? 'web-store' : widget.id, widgetIds, 'widget ID'),
      visible: boolean(widget.visible, 'widget visibility'), span: choice(widget.span, [1, 2] as const, 'widget width'),
    };
  }, 'widgets'), widget => widget.id, 'widget ID');
  const present = new Set(widgets.map(widget => widget.id));
  const defaults = defaultHomeWidgets();
  const previousOrder = ['shortcuts', 'bookmarks', 'workspaces', 'notes', 'clock', 'privacy',
    'recent-tabs', 'recent-sites', 'performance', 'downloads', 'ai-status', 'ai-actions'];
  const previousVisible = ['shortcuts', 'bookmarks', 'workspaces', 'privacy'];
  if (widgets.length === previousOrder.length && widgets.every((widget, index) =>
    widget.id === previousOrder[index] && widget.span === 1 && widget.visible === previousVisible.includes(widget.id))) return defaults;
  return [...widgets, ...defaults.filter(widget => !present.has(widget.id)).map(widget => ({ ...widget, visible: mainHomeWidgets.has(widget.id) }))];
}

export function validateShortcuts(value: unknown, portable = false): Shortcut[] {
  return unique(list(value, 24, entry => {
    const shortcut = object(entry, 'shortcut');
    return {
      id: identifier(shortcut.id, 'shortcut ID'), name: label(shortcut.name, 100, 'shortcut name'),
      url: webAddress(shortcut.url, portable),
    };
  }, 'shortcuts'), shortcut => shortcut.id, 'shortcut ID');
}

function validateTab(value: unknown, portable: boolean): SavedTab {
  const tab = object(value, 'tab');
  return {
    id: identifier(tab.id, 'tab ID'), url: webAddress(tab.url, portable, true),
    title: label(tab.title, 1024, 'tab title', true), pinned: boolean(tab.pinned, 'pinned tab'),
    group: label(tab.group, 100, 'tab group', true), parentId: idOrNull(tab.parentId, 'parent tab ID'),
    ...(tab.protected === undefined ? {} : { protected: boolean(tab.protected, 'tab protection') }),
  };
}

export function validateWorkspaces(value: unknown, portable = false): Workspace[] {
  const workspaces = list(value, 64, entry => {
    const input = object(entry, 'workspace');
    const tabs = unique(list(input.tabs, 200, tab => validateTab(tab, portable), 'workspace tabs'), tab => tab.id, 'tab ID');
    const activeTabId = idOrNull(input.activeTabId, 'active tab ID');
    const splitTabId = idOrNull(input.splitTabId, 'split tab ID');
    const byId = new Map(tabs.map(tab => [tab.id, tab]));
    if ((activeTabId !== null && !byId.has(activeTabId)) ||
        (splitTabId !== null && (splitTabId === activeTabId || !byId.has(splitTabId)))) {
      throw new Error('Invalid active or split tab.');
    }
    for (const tab of tabs) {
      const seen = new Set([tab.id]);
      let parent = tab.parentId;
      while (parent !== null) {
        const ancestor = byId.get(parent);
        if (!ancestor || seen.has(parent)) throw new Error('Invalid tab hierarchy.');
        seen.add(parent);
        parent = ancestor.parentId;
      }
    }
    return {
      id: profile(input.id), name: label(input.name, 100, 'workspace name'),
      isolated: boolean(input.isolated, 'isolated workspace'), tabs, activeTabId, splitTabId,
    };
  }, 'workspaces');
  if (!workspaces.length) throw new Error('A workspace is required.');
  return unique(workspaces, workspace => workspace.id, 'workspace ID');
}

export function workspaceId(value: unknown, workspaces: Workspace[]): string {
  const id = profile(value);
  if (!workspaces.some(workspace => workspace.id === id)) throw new Error('The current workspace is missing.');
  return id;
}

export function validateKeepActiveTabs(value: unknown, workspaces: Workspace[]): string[] {
  if (value === undefined) return [];
  const possible = savedSlotKeys(workspaces);
  return unique(list(value, 64, (entry) => string(entry, 300, 'keep-active tab'), 'keep-active tabs'),
    (entry) => entry, 'keep-active tab').filter((entry) => possible.has(entry));
}

export function validateHistory(value: unknown, portable = false): HistoryEntry[] {
  return unique(list(value, 5000, entry => {
    const input = object(entry, 'history entry');
    return {
      id: identifier(input.id, 'history ID'), profile: profile(input.profile), url: webAddress(input.url, portable),
      title: label(input.title, 1024, 'page title', true), visitedAt: date(input.visitedAt, 'visit date'),
    };
  }, 'history'), entry => entry.id, 'history ID');
}

export function validateBookmarks(value: unknown, portable = false): Bookmark[] {
  return unique(list(value, bookmarkLimits.links, entry => {
    const input = object(entry, 'bookmark');
    return {
      id: identifier(input.id, 'bookmark ID'), profile: profile(input.profile), url: webAddress(input.url, portable),
      title: bookmarkText(input.title, 1024, 'bookmark title'), folder: bookmarkText(input.folder, 100, 'bookmark folder'),
      addedAt: date(input.addedAt, 'bookmark date'),
      ...(input.folderId === undefined ? {} : { folderId: identifier(input.folderId, 'bookmark folder ID') }),
      ...(input.order === undefined ? {} : { order: date(input.order, 'bookmark order') }),
    };
  }, 'bookmarks'), entry => entry.id, 'bookmark ID');
}

export function validateBookmarkFolders(value: unknown): BookmarkFolder[] {
  return unique(list<BookmarkFolder>(value, bookmarkLimits.folders, entry => {
    const input = object(entry, 'bookmark folder');
    const owner = profile(input.profile);
    if (input.id === undefined) return { profile: owner, name: label(input.name, 100, 'bookmark folder name') };
    return {
      profile: owner, name: bookmarkText(input.name, 100, 'bookmark folder name'),
      id: identifier(input.id, 'bookmark folder ID'), parentId: idOrNull(input.parentId, 'parent folder ID'),
      ...(input.order === undefined ? {} : { order: date(input.order, 'bookmark folder order') }),
    };
  }, 'bookmark folders'), folder => JSON.stringify([folder.profile, folder.id ?? null, folder.id ? '' : folder.name.toLocaleLowerCase('en-US')]), 'bookmark folder');
}

function bookmarkText(value: unknown, limit: number, field: string): string {
  return string(value, limit, field).replace(/[\u0009\u000a\u000d\u202a-\u202e\u2066-\u2069]/gu, ' ');
}

function validateBookmarkHierarchy(bookmarks: Bookmark[], folders: BookmarkFolder[]): void {
  const key = (profile: string, id: string) => JSON.stringify([profile, id]);
  const byId = new Map(folders.flatMap((folder) => folder.id ? [[key(folder.profile, folder.id), folder] as const] : []));
  for (const folder of folders) {
    let parent = folder.parentId;
    let depth = 1;
    while (parent) {
      const ancestor = byId.get(key(folder.profile, parent));
      if (!ancestor || ++depth > bookmarkLimits.depth) throw new Error('Invalid bookmark folder hierarchy.');
      parent = ancestor.parentId;
    }
  }
  for (const bookmark of bookmarks) {
    if (bookmark.folderId && byId.get(key(bookmark.profile, bookmark.folderId))?.name !== bookmark.folder) {
      throw new Error('Invalid bookmark folder reference.');
    }
  }
}

function validateDownloads(value: unknown): DownloadRecord[] {
  return unique(list(value, 500, entry => {
    const input = object(entry, 'download');
    const path = string(input.path, 8192, 'download path');
    if (path && !isAbsolute(path)) throw new Error('Invalid download path.');
    const details = input.risk === undefined ? undefined : object(input.risk, 'download risk');
    const risk = details ? {
      origin: details.origin === null ? null : origin(details.origin),
      extension: label(details.extension, 15, 'download extension'),
      ...(details.publisher === undefined ? {} : { publisher: label(details.publisher, 256, 'download publisher') }),
    } : undefined;
    const engine = downloadEngines.find(engine => engine === input.engine);
    const route = engine === 'legacy' && (input.route === 'legacy' || input.route === 'chromium-recovery') ? input.route :
      engine === 'sade' && (input.route === 'sade' || input.route === 'chromium-fallback') ? input.route : undefined;
    const interruption = input.status === 'interrupted' &&
      (input.interruption === 'browser-restarted' || input.interruption === 'transfer-ended') ? input.interruption : undefined;
    return {
      id: identifier(input.id, 'download ID'), profile: profile(input.profile),
      filename: label(input.filename, 512, 'download filename'), path,
      received: integer(input.received, 0, Number.MAX_SAFE_INTEGER, 'received bytes'),
      total: integer(input.total, 0, Number.MAX_SAFE_INTEGER, 'download size'),
      status: choice(input.status, ['progressing', 'paused', 'completed', 'cancelled', 'interrupted'] as const, 'download status'),
      startedAt: date(input.startedAt, 'download date'),
      speed: input.speed === null ? null : number(input.speed, 0, Number.MAX_SAFE_INTEGER, 'download speed'),
      eta: input.eta === null ? null : number(input.eta, 0, Number.MAX_SAFE_INTEGER, 'download ETA'),
      canResume: boolean(input.canResume, 'download resumability'),
      ...(interruption ? { interruption } : {}),
      ...(risk ? { risk } : {}),
      ...(engine ? { engine } : {}),
      ...(route ? { route } : {}),
      ...(isDownloadLimit(input.limitKiB) ? { limitKiB: input.limitKiB } : {}),
    };
  }, 'downloads'), entry => entry.id, 'download ID');
}

function validatePermissions(value: unknown): PermissionRule[] {
  return unique(list(value, 2000, entry => {
    const input = object(entry, 'permission rule');
    return {
      profile: profile(input.profile), origin: origin(input.origin),
      permission: choice(input.permission, ['media', 'geolocation', 'notifications'] as const, 'site permission'),
      decision: choice(input.decision, ['allow', 'deny'] as const, 'permission decision'),
    };
  }, 'permission rules'), rule => `${rule.profile}\0${rule.origin}\0${rule.permission}`, 'permission rule');
}

function validateSiteLists(value: unknown, name: string, limit: number): Record<string, string[]> {
  const entries = Object.entries(object(value, name));
  if (entries.length > 128) throw new Error('Too many site rule profiles.');
  return Object.fromEntries(entries.map(([key, exceptionList]) => [
    profile(key), unique(list(exceptionList, limit, origin, name), entry => entry, name),
  ]));
}

export type PortableExtension = Pick<ExtensionRecord, 'profile' | 'name' | 'version' | 'manifestVersion' | 'permissions'>;

function extensionIdentity(value: unknown): PortableExtension {
  const entry = object(value, 'extension information');
  return {
    profile: profile(entry.profile), name: label(entry.name, 256, 'extension name'),
    version: label(entry.version, 48, 'extension version'),
    manifestVersion: choice(entry.manifestVersion, [2, 3] as const, 'extension manifest version'),
    permissions: unique(list(entry.permissions, 150, item => label(item, 1024, 'extension permission'), 'extension permissions'),
      item => item, 'extension permission'),
  };
}

function validateExtensions(value: unknown): ExtensionRecord[] {
  return unique(list(value, 200, item => {
    const entry = object(item, 'extension record');
    const path = string(entry.path, 8192, 'extension path');
    const enabled = boolean(entry.enabled, 'extension enabled state');
    if ((path && !/^[a-f0-9]{64}\/[a-f0-9]{64}$/u.test(path)) || (!path && enabled)) throw new Error('Invalid extension path.');
    return {
      ...extensionIdentity(entry), key: identifier(entry.key, 'extension key'), path, enabled,
      error: entry.error === null ? null : label(entry.error, 2048, 'extension error', true),
    };
  }, 'extension records'), entry => `${entry.profile}\0${entry.key}`, 'extension key');
}

export function extensionKey(entry: PortableExtension): string {
  return JSON.stringify([entry.profile, entry.name, entry.version, entry.manifestVersion]);
}

export function validatePortableExtensions(value: unknown): PortableExtension[] {
  return unique(list(value, 200, entry => {
    assertKeys(object(entry, 'extension metadata'), ['profile', 'name', 'version', 'manifestVersion', 'permissions'], 'extension metadata');
    return extensionIdentity(entry);
  }, 'extension metadata'), extensionKey, 'extension metadata');
}

export function portableExtensions(entries: ExtensionRecord[]): PortableExtension[] {
  const byIdentity = new Map(entries.map(entry => [extensionKey(entry), extensionIdentity(entry)]));
  return [...byIdentity.values()];
}

function validateHomeProfiles(value: unknown, workspaces: Workspace[]): AppData['homeProfiles'] {
  const profileKeys = new Set(workspaces.filter(workspace => workspace.isolated).map(workspace => `workspace-${workspace.id}`));
  const entries = Object.entries(object(value, 'home profiles')).filter(([key]) => profileKeys.has(key));
  if (entries.length > 35) throw new Error('Too many home profiles.');
  return Object.fromEntries(entries.map(([key, raw]): [string, HomeProfile] => {
    const entry = object(raw, 'home profile');
    return [profile(key), {
      settings: validateHomeSettings(object(entry.settings, 'home settings')),
      widgets: validateWidgets(entry.widgets), shortcuts: validateShortcuts(entry.shortcuts),
      notes: string(entry.notes, 64_000, 'notes'),
    }];
  }));
}

export function validateData(value: unknown): AppData {
  const data = object(value, 'vault data');
  const settings = validateSettings(data.settings);
  const workspaces = validateWorkspaces(data.workspaces);
  const themes = validateThemes(data.themes);
  const bookmarks = validateBookmarks(data.bookmarks);
  const bookmarkFolders = validateBookmarkFolders(data.bookmarkFolders);
  validateBookmarkHierarchy(bookmarks, bookmarkFolders);
  if (settings.theme.startsWith('custom:') && !themes.some(theme => theme.id === settings.theme)) {
    settings.theme = defaultSettings.theme;
  }
  const allowedProfiles = new Set(['shared', ...workspaces.filter(workspace => workspace.isolated).map(workspace => `workspace-${workspace.id}`)]);
  const researchProfiles = Object.fromEntries(Object.entries(object(data.researchProfiles ?? {}, 'research profiles'))
    .filter(([key]) => allowedProfiles.has(key)).map(([key, entry]) => [profile(key), validateResearchPreferences(entry)]));
  return {
    settings, workspaces, workspaceId: workspaceId(data.workspaceId, workspaces),
    history: validateHistory(data.history), bookmarks, bookmarkFolders, downloads: validateDownloads(data.downloads),
    permissions: validatePermissions(data.permissions), privacyEnabled: boolean(data.privacyEnabled, 'privacy shield'),
    privacyExceptions: validateSiteLists(data.privacyExceptions, 'privacy exceptions', 500),
    memoryExemptions: validateSiteLists(data.memoryExemptions ?? {}, 'memory exemptions', 200),
    keepActiveTabs: validateKeepActiveTabs(data.keepActiveTabs, workspaces),
    extensions: validateExtensions(data.extensions),
    themes, widgets: validateWidgets(data.widgets), shortcuts: validateShortcuts(data.shortcuts),
    notes: string(data.notes, 64_000, 'notes'),
    homeProfiles: validateHomeProfiles(data.homeProfiles ?? {}, workspaces), ai: validateAiPreferences(data.ai ?? {}), researchProfiles,
  };
}

export function initialData(): AppData {
  const workspaces: Workspace[] = [
    ['personal', 'Personal'], ['research', 'AI Research'], ['science', 'Science'],
    ['development', 'Development'], ['work', 'Work'],
  ].map(([id, name]) => ({ id, name, isolated: false, tabs: [], activeTabId: null, splitTabId: null }));
  const widgets = defaultHomeWidgets();
  return {
    settings: { ...defaultSettings }, workspaces, workspaceId: 'personal', widgets,
    history: [], bookmarks: [], bookmarkFolders: [], downloads: [], permissions: [],
    privacyEnabled: true, privacyExceptions: {}, memoryExemptions: {}, keepActiveTabs: [], extensions: [], themes: [], notes: '',
    homeProfiles: {}, ai: defaultAiPreferences(), researchProfiles: {},
    shortcuts: [
      { id: 'github', name: 'GitHub', url: 'https://github.com/' },
      { id: 'pubmed', name: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/' },
      { id: 'arxiv', name: 'arXiv', url: 'https://arxiv.org/' },
      { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
    ],
  };
}
