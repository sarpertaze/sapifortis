import type { Panel } from './contracts';

export const helpCategories = ['setup', 'home', 'tabs', 'data', 'appearance', 'downloads', 'privacy', 'extensions', 'ai', 'research', 'translation', 'tools', 'reference'] as const;
export type HelpCategory = typeof helpCategories[number];

export const helpTargets = {
  settings: { panel: 'settings' }, updates: { panel: 'settings', heading: 'updates-heading', regularOnly: true },
  home: { panel: 'settings', heading: 'home-settings', regularOnly: true }, appearance: { panel: 'settings', heading: 'appearance-settings' },
  sleep: { panel: 'settings', heading: 'background-tabs-heading', regularOnly: true }, backup: { panel: 'settings', heading: 'local-backup-heading', regularOnly: true },
  'download-settings': { panel: 'settings', heading: 'secure-connections-heading', regularOnly: true },
  tabs: { panel: 'tabs' }, workspaces: { panel: 'workspaces' }, bookmarks: { panel: 'bookmarks' },
  downloads: { panel: 'downloads' }, privacy: { panel: 'privacy' }, extensions: { panel: 'extensions' },
  ai: { panel: 'ai', regularOnly: true }, models: { panel: 'ai-models', regularOnly: true },
  research: { panel: 'ai', heading: 'ai-internet-heading', regularOnly: true },
  languages: { panel: 'languages', heading: 'browser-display-language', regularOnly: true },
  translation: { panel: 'languages', heading: 'offline-translation-pairs', regularOnly: true },
  resources: { panel: 'resources' }, pdf: { panel: 'pdf' },
} as const satisfies Record<string, { panel: Panel; heading?: string; regularOnly?: true }>;
export type HelpTarget = keyof typeof helpTargets;

interface TopicMetadata {
  category: HelpCategory;
  related: readonly HelpTopic[];
  target?: HelpTarget;
  codes?: readonly string[];
}

export const helpTopics = {
  'install-editions': { category: 'setup', related: ['updates-backup', 'display-language', 'first-search'] },
  'updates-backup': { category: 'setup', target: 'updates', related: ['install-editions', 'local-backup'] },
  'first-search': { category: 'home', target: 'home', related: ['home-widgets', 'ai-web-search'] },
  'home-widgets': { category: 'home', target: 'home', related: ['extension-compatibility', 'offline-translation', 'themes-motion'] },
  'tab-management': { category: 'tabs', target: 'tabs', related: ['workspaces-private', 'sleep-tabs', 'video-playback', 'keyboard-shortcuts'] },
  'workspaces-private': { category: 'tabs', target: 'workspaces', related: ['site-privacy', 'tab-management', 'local-backup'] },
  'sleep-tabs': { category: 'tabs', target: 'sleep', related: ['resource-monitor', 'tab-management'] },
  'bookmarks-history': { category: 'data', target: 'bookmarks', related: ['local-backup', 'workspaces-private'] },
  'local-backup': { category: 'data', target: 'backup', related: ['updates-backup', 'bookmarks-history', 'extension-compatibility'] },
  'themes-motion': { category: 'appearance', target: 'appearance', related: ['home-widgets', 'keyboard-shortcuts'] },
  'download-center': { category: 'downloads', target: 'downloads', related: ['download-recovery', 'download-engine'] },
  'download-recovery': { category: 'downloads', target: 'downloads', related: ['download-center', 'download-engine'], codes: ['browser-restarted', 'interrupted'] },
  'download-engine': { category: 'downloads', target: 'download-settings', related: ['download-center', 'download-recovery'] },
  'site-privacy': { category: 'privacy', target: 'privacy', related: ['workspaces-private', 'ai-web-search', 'extension-compatibility'] },
  'extension-compatibility': { category: 'extensions', target: 'extensions', related: ['site-privacy', 'home-widgets'] },
  'model-hub': { category: 'ai', target: 'models', related: ['model-no-answer', 'ai-web-search'] },
  'model-no-answer': { category: 'ai', target: 'ai', related: ['model-hub', 'web-offline', 'resource-monitor'] },
  'ai-web-search': { category: 'research', target: 'research', related: ['web-offline', 'first-search', 'site-privacy'] },
  'web-offline': { category: 'research', target: 'research', related: ['ai-web-search', 'model-no-answer'] },
  'display-language': { category: 'translation', target: 'languages', related: ['offline-translation', 'translation-download'] },
  'offline-translation': { category: 'translation', target: 'translation', related: ['translation-download', 'display-language'] },
  'translation-download': { category: 'translation', target: 'translation', related: ['offline-translation', 'display-language'], codes: ['HTTP 406'] },
  'reader-pdf': { category: 'tools', target: 'pdf', related: ['resource-monitor', 'keyboard-shortcuts'] },
  'video-playback': { category: 'tools', related: ['tab-management', 'keyboard-shortcuts'] },
  'resource-monitor': { category: 'tools', target: 'resources', related: ['sleep-tabs', 'model-no-answer'] },
  'browser-commands': { category: 'reference', related: ['keyboard-shortcuts', 'first-search'] },
  'keyboard-shortcuts': { category: 'reference', related: ['browser-commands', 'tab-management'] },
} as const;
export type HelpTopic = keyof typeof helpTopics;
export const helpTopicIds = Object.keys(helpTopics) as HelpTopic[];
export const topicMetadata: Record<HelpTopic, TopicMetadata> = helpTopics;
export const popularHelpTopics: readonly HelpTopic[] = ['first-search', 'web-offline', 'translation-download', 'download-center'];

export function isHelpTopic(value: unknown): value is HelpTopic {
  return typeof value === 'string' && Object.hasOwn(helpTopics, value);
}

export function isHelpTarget(value: unknown): value is HelpTarget {
  return typeof value === 'string' && Object.hasOwn(helpTargets, value);
}

export function helpTargetAllowed(target: HelpTarget, privateWindow: boolean): boolean {
  return !privateWindow || !('regularOnly' in helpTargets[target]);
}

export function helpTopicAddress(topic?: HelpTopic | null): string {
  return topic ? `sapifortis://help/${topic}` : 'sapifortis://help';
}

export function helpAddress(input: string): HelpTopic | 'unavailable' | null | undefined {
  const address = input.trim().toLowerCase();
  if (address === 'sapifortis://help' || address === 'sapifortis://help/') return null;
  if (!address.startsWith('sapifortis://help/')) return undefined;
  const id = address.slice('sapifortis://help/'.length).replace(/\/$/u, '');
  return isHelpTopic(id) ? id : 'unavailable';
}

type ReferenceEntry = readonly [input: string, description: string];
export const terminalPanelCommands = ['tabs', 'history', 'bookmarks', 'downloads', 'workspaces', 'privacy', 'settings', 'extensions'] as const;
export const terminalReference: readonly ReferenceEntry[] = [
  ['search <query>', 'Search using your selected engine.'], ['open <url>', 'Open an HTTP or HTTPS address.'],
  ...terminalPanelCommands.map((command): ReferenceEntry => [command, ({
    tabs: 'Find tabs and manage groups.', history: 'Open browsing history.', bookmarks: 'Open your bookmarks.',
    downloads: 'Open the Download Center.', workspaces: 'Open the workspace list.', privacy: 'Open the Privacy Shield.',
    settings: 'Open browser settings.', extensions: 'Open the Extension Hub.',
  })[command]]),
  ['workspace <name>', 'Switch to a named workspace.'], ['theme <name>', 'Apply a built-in theme.'],
  ['memory', 'Open the Resource Monitor.'], ['help', 'Show browser commands.'],
];

export const shortcutReference: readonly ReferenceEntry[] = [
  ['Ctrl+L', 'Focus address bar'], ['Ctrl+T', 'New tab'], ['Ctrl+W', 'Close tab'],
  ['Ctrl+Shift+T', 'Reopen closed tab'], ['Ctrl+Tab', 'Next tab'], ['Ctrl+Shift+Tab', 'Previous tab'],
  ['Ctrl+N', 'New window'], ['Ctrl+Shift+N', 'New private window'], ['Ctrl+F', 'Find on page'],
  ['Ctrl+D', 'Bookmark this page'], ['Ctrl+H', 'History'], ['Ctrl+J', 'Download Center'], ['Ctrl+R', 'Reload'],
  ['Alt+←', 'Back'], ['Alt+→', 'Forward'], ['Ctrl++', 'Zoom in'], ['Ctrl+-', 'Zoom out'], ['Ctrl+0', 'Reset zoom'],
  ['F11', 'Toggle browser fullscreen'],
];
