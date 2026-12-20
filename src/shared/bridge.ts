export interface ModelImportProgress {
  id: string;
  filename: string;
  modelId?: string;
  phase: 'reading' | 'copying' | 'checking' | 'verifying' | 'complete' | 'existing';
  bytes: number;
  total: number;
}

const actionNames = [
  'sync.archive',
  'sync.localSettings', 'sync.saveLocal', 'sync.restoreLocal', 'sync.showLocal',
  'sync.status', 'sync.connect', 'sync.confirm', 'sync.cancel', 'sync.verify',
  'sync.now', 'sync.disconnect', 'sync.select', 'sync.resolve', 'sync.recover',
  'agent.control',
  'ai.models', 'ai.search', 'ai.import', 'ai.download', 'ai.remove', 'ai.select', 'ai.settings', 'ai.run', 'ai.stop',
  'ai.pickImage', 'ai.catalogAdd', 'ai.verify', 'ai.pause', 'ai.resume', 'ai.cancel', 'ai.unload',
  'ai.hardware', 'ai.history', 'ai.saveChat', 'ai.deleteChat', 'ai.exportChat',
  'widgets.read', 'widgets.note', 'browser.security', 'browser.isolate', 'credentials.health', 'downloads.inspect', 'browser.state', 'browser.viewport', 'browser.open', 'browser.select', 'browser.close',
  'browser.navigate', 'browser.back', 'browser.forward', 'browser.reload', 'browser.stop',
  'browser.home', 'browser.reopen', 'browser.find', 'browser.tabAction', 'browser.window', 'browser.reader', 'browser.sitePolicy',
  'browser.recovery', 'browser.performance', 'research.workspace',
  'browser.workspaces.list', 'browser.workspaces.create', 'browser.workspaces.switch',
  'browser.workspaces.rename', 'browser.workspaces.remove',
  'browser.profiles.create', 'browser.profiles.open', 'browser.profiles.rename',
  'browser.profiles.startup', 'browser.profiles.archive', 'browser.profiles.restore', 'browser.profiles.guest',
  'extensions.list', 'extensions.forgetDebuggerSite', 'extensions.install', 'extensions.permission', 'extensions.remove', 'extensions.store', 'extensions.open',
  'extensions.closeSidePanel', 'extensions.capabilities', 'extensions.command',
  'downloads.list', 'downloads.add', 'downloads.pause', 'downloads.resume', 'downloads.cancel',
  'downloads.folder', 'downloads.restart', 'downloads.remove', 'downloads.trash', 'downloads.reveal', 'downloads.open',
  'bilgeulak.status', 'bilgeulak.settings', 'bilgeulak.ask', 'bilgeulak.confirm', 'bilgeulak.cancel', 'bilgeulak.panelReady',
  'library.history', 'library.bookmarks', 'library.suggestions', 'library.hasBookmark', 'library.addBookmark', 'library.moveBookmark', 'library.removeBookmark', 'library.clearHistory', 'library.removeHistory',
  'library.import', 'library.export', 'library.previewRestore', 'library.restore',
  'library.folders', 'library.importBookmarks', 'library.exportBookmarks', 'library.rollback',
  'library.edgeBookmarkProfiles', 'library.importEdgeBookmarks',
  'credentials.reveal', 'credentials.copy', 'credentials.list', 'credentials.settings', 'credentials.savePassword', 'credentials.removePassword',
  'credentials.saveAddress', 'credentials.removeAddress', 'credentials.addExclusion', 'credentials.removeExclusion',
  'credentials.suggestions', 'credentials.fill', 'credentials.capture',
  'credentials.importCsvPreview', 'credentials.importCsvApply', 'credentials.exportCsv',
  'research.search', 'research.settings', 'research.stop', 'privacy.status', 'privacy.settings', 'resources.status',
  'prefs.read', 'prefs.update', 'locale.list', 'locale.install', 'locale.remove', 'locale.strings',
  'documents.openPdf', 'documents.readPdf', 'documents.closePdf', 'documents.writePdf', 'documents.savePdf', 'documents.pdfDirty', 'documents.reader',
  'translation.status', 'translation.translate', 'translation.install', 'translation.remove',
  'runtime.info', 'runtime.checkUpdates', 'runtime.openRelease', 'system.defaultApps', 'system.signInOptions',
] as const;

const channelNames = [
  'agent.state', 'ai.models', 'ai.delta', 'ai.state',
  'browser.state', 'downloads.state', 'bilgeulak.state', 'locale.state', 'prefs.state',
  'extensions.state', 'translation.state', 'privacy.state', 'research.state', 'browser.command', 'browser.splitFocus', 'credentials.state', 'credentials.hint', 'library.historyChanged', 'library.state',
] as const;

export type BridgeAction = typeof actionNames[number];
export type BridgeChannel = typeof channelNames[number];
export interface ReleaseCheck {
  status: 'current' | 'available' | 'ahead';
  version: string;
  downloadAvailable: boolean;
}

export interface AddressSuggestion {
  title: string;
  url: string;
  displayUrl: string;
  source: 'bookmark' | 'history';
  defaultMatch: boolean;
}

export const profileColors = ['blue', 'violet', 'green', 'amber', 'rose'] as const;
export type ProfileColor = typeof profileColors[number];

const actions = new Set<string>(actionNames);
const channels = new Set<string>(channelNames);

export function isBridgeAction(value: unknown): value is BridgeAction {
  return typeof value === 'string' && actions.has(value);
}

export function isBridgeChannel(value: unknown): value is BridgeChannel {
  return typeof value === 'string' && channels.has(value);
}

export interface SapifortisBridge {
  invoke<T = unknown>(action: string, payload?: unknown): Promise<T>;
  on<T = unknown>(channel: string, listener: (value: T) => void): () => void;
}
