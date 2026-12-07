import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dialog } from 'electron';
import {
  defaultSettings, type Action, type ActionResult, type BookmarkFolder, type BookmarkSource, type HistorySource, type Panel,
  type PasswordSource, type Workspace,
} from '../shared/contracts';
import {
  bookmarkProfileLocations, BookmarkPathError, inspectBookmarkDestination, inspectBookmarkSource, inspectTransferDestination,
  readBoundedFile, readTransferFile, TransferSourceError, writeBookmarkFile, writeTransferFile,
} from './bookmark-file';
import { BookmarkFormatError, bookmarkLimits, bookmarkRevision, mergeBookmarkTree, nextBookmarkOrder, writeBookmarkHtml } from './bookmark-tree';
import { extractReader, pickPdf } from './documents';
import { exportHistory, historyFileLimit, inspectHistorySource, mergeHistory } from './history-transfer';
import { saveHomeProfile } from './home-profile';
import type { MessageKey } from './messages';
import { mergeLogins, passwordFileLimit, PasswordFormatError, readPasswordCsv } from './password-transfer';
import { originOf, terminal, webUrl } from './policy';
import { privacyHostname } from './privacy';
import { validateSettings, validateShortcuts, validateTheme, validateWidgets } from './vault';
import { validateHomeSettings } from './vault-schema';
import type { BrowserWindowController } from './window';
import { languageAction } from './revision-actions';
import { helpTargetAllowed, helpTargets } from '../shared/help';

const ok: ActionResult = { ok: true };

function cleanName(name: string): string {
  return name.replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim();
}

async function confirm(window: BrowserWindowController, question: MessageKey, positive: MessageKey, detail?: string): Promise<boolean> {
  if (window.win.isDestroyed()) return false;
  const result = await dialog.showMessageBox(window.win, {
    type: 'question', message: window.t(question), detail, buttons: [window.t('cancel'), window.t(positive)],
    defaultId: 0, cancelId: 0, noLink: true,
  });
  return result.response === 1 && !window.win.isDestroyed();
}

async function openFile(window: BrowserWindowController, key: MessageKey, extensions: string[], sensitive = false): Promise<string | undefined> {
  const result = await dialog.showOpenDialog(window.win, {
    title: window.t(key), properties: sensitive ? ['openFile', 'dontAddToRecent'] : ['openFile'],
    filters: [{ name: extensions.join(', ').toUpperCase(), extensions }],
  });
  return result.canceled || window.win.isDestroyed() ? undefined : result.filePaths[0];
}

async function saveFile(window: BrowserWindowController, key: MessageKey, filename: string, extension: string, sensitive = false): Promise<string | undefined> {
  const result = await dialog.showSaveDialog(window.win, {
    title: window.t(key), defaultPath: filename, filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    properties: sensitive ? ['showOverwriteConfirmation', 'dontAddToRecent'] : ['showOverwriteConfirmation'],
  });
  return result.canceled || window.win.isDestroyed() ? undefined : result.filePath;
}

async function selectBrowserProfile(window: BrowserWindowController, source: 'chrome' | 'edge' | 'brave', title: MessageKey) {
  const from = process.env.LOCALAPPDATA;
  const selected = await dialog.showOpenDialog(window.win, {
    title: window.t(title), properties: ['openDirectory', 'dontAddToRecent'],
    defaultPath: from ? path.join(from, ...bookmarkProfileLocations[source]) : undefined,
  });
  return selected.canceled ? undefined : selected.filePaths[0];
}

const browserNames = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave' };

function existingFolder(window: BrowserWindowController, name: string, id?: string): BookmarkFolder | null | undefined {
  const profile = window.private ? 'shared' : window.profile.key;
  if (!name && !id) return null;
  return window.desktop.data.bookmarkFolders.find((folder) => folder.profile === profile &&
    (id ? folder.id === id : !folder.parentId && folder.name.toLowerCase() === name.toLowerCase()));
}

function addFolder(window: BrowserWindowController, name: string): boolean {
  if (!name) return false;
  const seen = existingFolder(window, name);
  if (seen) return true;
  const { data } = window.desktop;
  if (data.bookmarkFolders.length >= bookmarkLimits.folders) return false;
  const profile = window.private ? 'shared' : window.profile.key;
  data.bookmarkFolders.push({ profile, name, id: randomUUID(), parentId: null, order: nextBookmarkOrder(data, profile) });
  return true;
}

function bookmarkFailure(window: BrowserWindowController, error: unknown): ActionResult {
  if (error instanceof BookmarkPathError) return window.failure('bookmarkUnsafePath');
  if (error instanceof BookmarkFormatError) return window.failure(error.reason === 'limit' ? 'bookmarkLimit' : 'bookmarkFormat');
  if (error instanceof Error && 'code' in error && ['EACCES', 'EPERM', 'EBUSY'].includes(String(error.code))) {
    return window.failure('bookmarkLocked');
  }
  return window.failure('bookmarkChanged');
}

async function importBookmarks(window: BrowserWindowController, source: BookmarkSource): Promise<ActionResult> {
  if (window.private) return window.failure('invalidAction');
  const { desktop, profile, workspaceId } = window;
  const workspace = desktop.data.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace) return window.failure('viewChanged');
  const { name, isolated } = workspace;
  const canImport = () => !window.win.isDestroyed() && window.workspaceId === workspaceId && window.profile === profile &&
    desktop.data.workspaces.some((entry) => entry.id === workspaceId && entry.name === name && entry.isolated === isolated);
  const selection = source === 'html' ? await openFile(window, 'bookmarkOpen', ['html', 'htm']) :
    await selectBrowserProfile(window, source, 'bookmarkProfileOpen');
  if (!selection) return ok;
  if (!canImport()) return window.failure('viewChanged');
  let preview;
  try { preview = await inspectBookmarkSource(source, selection, desktop.windowsResources); }
  catch (error) { return bookmarkFailure(window, error); }
  if (!canImport()) return window.failure('viewChanged');
  const revision = bookmarkRevision(desktop.data);
  const plan = mergeBookmarkTree(desktop.data, profile.key, preview.tree);
  const details = [
    `${source === 'html' ? 'HTML' : browserNames[source]} · ${cleanName(selection)}`,
    `${name} · ${window.t(isolated ? 'bookmarkIsolatedTarget' : 'bookmarkSharedTarget')}`,
    `${window.t('bookmarkDetected')}  ${preview.tree.links} / ${preview.tree.folders}`,
    `${window.t('bookmarkAdded')}  ${plan.addedLinks} / ${plan.addedFolders}`,
    `${window.t('bookmarkDuplicates')}  ${plan.duplicates}`,
    `${window.t('bookmarkRejected')}  ${preview.tree.rejected}`,
    `${window.t('bookmarkOverflow')}  ${plan.capacitySkipped}`,
  ].join('\n');
  if (!await confirm(window, 'bookmarkImportQuestion', 'bookmarkImportConfirm', details)) return ok;
  if (!canImport() || revision !== bookmarkRevision(desktop.data)) return window.failure('bookmarkChanged');
  let verified;
  try { verified = await inspectBookmarkSource(source, selection, desktop.windowsResources); }
  catch (error) { return bookmarkFailure(window, error); }
  if (!canImport() || verified.identity !== preview.identity || revision !== bookmarkRevision(desktop.data)) {
    return window.failure('bookmarkChanged');
  }
  if (plan.addedLinks || plan.addedFolders) {
    const updated = { ...desktop.data, bookmarks: plan.bookmarks, bookmarkFolders: plan.bookmarkFolders };
    desktop.vault.save(updated);
    desktop.data = updated;
    desktop.publish();
  }
  return { ok: true, message: window.t(plan.addedLinks || plan.addedFolders ? 'bookmarkImported' : 'bookmarkNoChanges') };
}

function currentTransferTarget(window: BrowserWindowController) {
  const { profile, workspaceId } = window;
  return () => !window.win.isDestroyed() && !window.private && window.workspaceId === workspaceId && window.profile === profile;
}

async function authorizeTransfer(window: BrowserWindowController, current: () => boolean, reason: MessageKey) {
  if (!current()) return { failure: window.failure('viewChanged') } as const;
  const decision = await window.desktop.verifyTransfer(window, window.t(reason));
  if (decision !== 'verified') return {
    failure: window.failure(decision === 'denied' ? 'verificationDenied' : 'verificationUnavailable'),
  } as const;
  if (!current()) return { failure: window.failure('viewChanged') } as const;
  const expires = performance.now() + 120_000;
  return { authorized: () => current() && performance.now() <= expires } as const;
}

function transferFailure(window: BrowserWindowController, error: unknown, invalid: MessageKey): ActionResult {
  if (error instanceof BookmarkPathError) return window.failure('bookmarkUnsafePath');
  if (error instanceof TransferSourceError) {
    if (error.reason === 'live') return window.failure('historyLive');
    if (error.reason === 'changed') return window.failure('transferChanged');
    if (error.reason === 'limit') return window.failure('transferLimit');
  }
  if (error instanceof Error && 'code' in error && ['EBUSY', 'EACCES', 'EPERM'].includes(String(error.code))) {
    return window.failure('transferUnreadable');
  }
  return window.failure(invalid);
}

async function importHistory(window: BrowserWindowController, source: HistorySource): Promise<ActionResult> {
  if (window.private) return window.failure('invalidAction');
  const { desktop, profile, workspaceId } = window;
  const current = currentTransferTarget(window);
  const selection = source === 'json' ? await openFile(window, 'historyOpen', ['json'], true) :
    await selectBrowserProfile(window, source, 'historyProfileOpen');
  if (!selection) return ok;
  const grant = await authorizeTransfer(window, current, 'verifyHistoryImport');
  if (grant.failure) return grant.failure;
  try {
    const candidate = await inspectHistorySource(source, selection, desktop.windowsResources);
    if (!grant.authorized()) return window.failure('transferChanged');
    const original = desktop.data.history;
    const plan = mergeHistory(original, profile.key, candidate.visits);
    const workspace = desktop.data.workspaces.find(({ id }) => id === workspaceId);
    const detail = [
      `${source === 'json' ? 'Sapifortis JSON' : browserNames[source]} · ${cleanName(selection)}`,
      workspace?.name,
      `${window.t('transferFound')}  ${candidate.visits.length}`,
      `${window.t('transferNew')}  ${plan.added}`,
      `${window.t('transferDuplicates')}  ${plan.duplicates}`,
      `${window.t('bookmarkRejected')}  ${candidate.rejected}`,
      `${window.t('bookmarkOverflow')}  ${plan.skipped}`,
      candidate.capped ? window.t('historyTruncated') : '',
      window.t('historyRedacted'),
    ].filter(Boolean).join('\n');
    if (!await confirm(window, 'historyImportQuestion', 'historyImportConfirm', detail)) return ok;
    if (!grant.authorized() || desktop.data.history !== original) return window.failure('transferChanged');
    const verified = await inspectHistorySource(source, selection, desktop.windowsResources);
    if (!grant.authorized() || desktop.data.history !== original || verified.identity !== candidate.identity) {
      return window.failure('transferChanged');
    }
    if (plan.added) {
      const updated = { ...desktop.data, history: plan.result };
      desktop.vault.save(updated);
      desktop.data = updated;
      desktop.publish();
    }
    return { ok: true, message: window.t(plan.added ? 'historyImported' : 'bookmarkNoChanges') };
  } catch (error) { return transferFailure(window, error, 'historyFormat'); }
}

async function sensitiveExport(window: BrowserWindowController, category: 'history' | 'passwords'): Promise<ActionResult> {
  if (window.private) return window.failure('invalidAction');
  const { desktop, profile } = window;
  const current = currentTransferTarget(window);
  const passwords = category === 'passwords';
  const extension = passwords ? 'safepass' : 'json';
  const file = await saveFile(window, passwords ? 'passwordSave' : 'historySave',
    `sapifortis-${category}.${extension}`, extension, true);
  if (!file) return ok;
  try {
    if (!current()) return window.failure('viewChanged');
    const target = await inspectTransferDestination(file, desktop.windowsResources, ['.' + extension]);
    if (target.stamp && !await confirm(window, 'transferOverwrite', 'bookmarkReplace', path.basename(file))) return ok;
    const grant = await authorizeTransfer(window, current, passwords ? 'verifyPasswordExport' : 'verifyHistoryExport');
    if (grant.failure) return grant.failure;
    const bytes = passwords ? await desktop.passwords.archive((await desktop.passwords.load(profile.key)).logins) :
      exportHistory(desktop.data.history, profile.key);
    if (!grant.authorized()) return window.failure('transferChanged');
    await writeTransferFile(target, bytes, passwords ? passwordFileLimit : historyFileLimit, desktop.windowsResources, grant.authorized);
    return { ok: true, message: window.t(passwords ? 'passwordExported' : 'historyExported') };
  } catch (error) { return transferFailure(window, error, passwords ? 'passwordUnavailable' : 'historyFormat'); }
}

async function importPasswords(window: BrowserWindowController, source: PasswordSource): Promise<ActionResult> {
  if (window.private) return window.failure('invalidAction');
  const { desktop, profile, workspaceId } = window;
  const current = currentTransferTarget(window);
  const extension = source === 'csv' ? 'csv' : 'safepass';
  const selection = await openFile(window, 'passwordOpen', [extension], true);
  if (!selection) return ok;
  const grant = await authorizeTransfer(window, current, 'verifyPasswordImport');
  if (grant.failure) return grant.failure;
  const read = () => readTransferFile(selection, '.' + extension, passwordFileLimit, desktop.windowsResources);
  try {
    const selected = await read();
    let incoming;
    try {
      incoming = source === 'csv' ? readPasswordCsv(selected.bytes) :
        { logins: await desktop.passwords.readArchive(selected.bytes), rejected: 0 };
    } finally { selected.bytes.fill(0); }
    if (!grant.authorized()) return window.failure('transferChanged');
    const stored = await desktop.passwords.load(profile.key);
    const plan = mergeLogins(stored.logins, incoming.logins);
    const workspace = desktop.data.workspaces.find(({ id }) => id === workspaceId);
    const detail = [
      `${source === 'csv' ? 'CSV' : 'Sapifortis'} · ${path.basename(selection)}`,
      workspace?.name,
      `${window.t('transferFound')}  ${incoming.logins.length}`,
      `${window.t('transferNew')}  ${plan.added}`,
      `${window.t('transferDuplicates')}  ${plan.duplicates}`,
      `${window.t('bookmarkRejected')}  ${incoming.rejected}`,
      `${window.t('bookmarkOverflow')}  ${plan.skipped}`,
    ].filter(Boolean).join('\n');
    if (!await confirm(window, 'passwordImportQuestion', 'passwordImportConfirm', detail)) return ok;
    if (!grant.authorized()) return window.failure('transferChanged');
    const checked = await read();
    checked.bytes.fill(0);
    if (!grant.authorized() || checked.identity !== selected.identity) return window.failure('transferChanged');
    if (plan.added && !await desktop.passwords.save(profile.key, stored.revision, plan.logins, grant.authorized)) {
      return window.failure('transferChanged');
    }
    return { ok: true, message: window.t(plan.added ? 'passwordImported' : 'bookmarkNoChanges') };
  } catch (error) { return transferFailure(window, error, error instanceof PasswordFormatError ? 'passwordFormat' : 'passwordUnavailable'); }
}

async function exportBookmarks(window: BrowserWindowController): Promise<ActionResult> {
  if (window.private) return window.failure('invalidAction');
  const { desktop, profile, workspaceId } = window;
  const canExport = () => !window.win.isDestroyed() && window.profile === profile && window.workspaceId === workspaceId;
  const file = await saveFile(window, 'bookmarkSave', 'sapifortis-bookmarks.html', 'html');
  if (!file) return ok;
  if (!canExport()) return window.failure('viewChanged');
  try {
    const target = await inspectBookmarkDestination(file, desktop.windowsResources);
    if (target.stamp && !await confirm(window, 'bookmarkOverwrite', 'bookmarkReplace', path.basename(file))) return ok;
    if (!canExport()) return window.failure('viewChanged');
    await writeBookmarkFile(target, writeBookmarkHtml(desktop.data, profile.key), desktop.windowsResources, canExport);
  } catch (error) { return bookmarkFailure(window, error); }
  return { ok: true, message: window.t('bookmarkExported') };
}

function replaceWorkspace(data: Workspace[], id: string, apply: (workspace: Workspace) => void): void {
  const workspace = data.find((item) => item.id === id);
  if (workspace) apply(workspace);
}

export async function browserAction(window: BrowserWindowController, action: Action): Promise<ActionResult> {
  const desktop = window.desktop;
  const data = desktop.data;
  const bad = () => window.failure('invalidAction');
  const active = window.active;
  const tab = 'id' in action && action.id ? window.tab(action.id) : active;
  const profile = window.profile;
  const bookmarkProfile = window.private ? 'shared' : profile.key;
  const persist = () => { desktop.scheduleSave(); desktop.publish(); return ok; };

  switch (action.type) {
    case 'https:allow': return tab && window.allowHttp(tab) ? ok : bad();
    case 'update:check':
      if (window.private) return bad();
      void desktop.releases.check();
      return ok;
    case 'update:open': {
      const url = desktop.releases.url;
      return !window.private && url ? window.navigate(url, undefined, true) : bad();
    }
    case 'navigate': return window.navigate(action.input, action.id, action.newTab);
    case 'home:search': {
      if (!window.showingHome) return bad();
      return window.navigate(action.input, undefined, action.newTab ?? window.homeConfig.settings.homeSearchNewTab, action.engine);
    }
    case 'ai:settings': return desktop.ai.configure(window, action.patch);
    case 'ai:researchSettings': return desktop.research.configure(window, action.patch);
    case 'ai:braveKey': return desktop.research.setBraveKey(window, action.key);
    case 'ai:component': return desktop.ai.component(window, action.task, action.enabled);
    case 'ai:apply': return desktop.ai.apply(window, action.requestId);
    case 'ai:model': case 'ai:run': case 'ai:cancel': case 'ai:catalog': case 'ai:community': case 'ai:import':
    case 'ai:hardware': case 'ai:openFolder': case 'ai:modelsRefresh': case 'ai:catalogCancel': return bad();
    case 'translate:install': case 'translate:verify': case 'translate:remove': case 'translate:run': case 'translate:cancel': return bad();
    case 'language:select': case 'language:install': case 'language:verify': case 'language:remove':
      return languageAction(window, action);
    case 'terminal': {
      const resolved = terminal(action.input, data.settings.searchEngine, window.private ? [] : data.workspaces);
      return resolved ? browserAction(window, resolved) : window.failure('invalidInput');
    }
    case 'home':
      if (!tab) return bad();
      window.home(tab);
      return ok;
    case 'back': case 'forward': case 'reload':
      if (!tab) return bad();
      window.setPanel('browse');
      window[action.type](tab);
      return ok;
    case 'stop':
      if (!tab) return bad();
      tab.view?.webContents.stop();
      return ok;
    case 'tabs:new':
      if (action.url) return window.navigate(action.url, undefined, true);
      return window.addTab() ? ok : window.failure('limited');
    case 'tabs:close':
      if (!tab) return bad();
      window.closeTab(tab);
      return ok;
    case 'tabs:select':
      if (!tab) return bad();
      window.select(tab);
      return ok;
    case 'tabs:reopen':
      window.reopenTab();
      return ok;
    case 'tabs:restoreRecent':
      return window.homeWidgetEnabled('recent-tabs') && window.reopenTab(action.id) ? ok : bad();
    case 'tabs:duplicate':
      if (!tab) return bad();
      return window.addTab(tab.state.url || undefined, true, tab.state.id) ? ok : window.failure('limited');
    case 'tabs:pin':
      if (!tab) return bad();
      tab.state.pinned = !tab.state.pinned;
      window.remember();
      return ok;
    case 'tabs:mute': {
      if (!tab) return bad();
      window.setTabMuted(tab, action.muted);
      return ok;
    }
    case 'tabs:keepActive': {
      if (!tab?.state.url || (action.replace && !window.canManageSlot(action.replace))) return bad();
      if (!action.enabled) desktop.keepActive.release(tab.slotKey);
      else if (!desktop.keepActive.assign(tab.slotKey, desktop.keepActiveCapacity, action.replace)) {
        return window.failure('keepActiveFull');
      }
      desktop.keepActiveChanged();
      return ok;
    }
    case 'tabs:releaseKeepActive': case 'tabs:prioritizeKeepActive': {
      if (!window.canManageSlot(action.key)) return bad();
      if (action.type === 'tabs:releaseKeepActive') desktop.keepActive.release(action.key);
      else if (!desktop.keepActive.prioritize(action.key)) return bad();
      desktop.keepActiveChanged();
      return ok;
    }
    case 'tabs:protect':
      if (!tab) return bad();
      tab.state.protected = action.enabled;
      window.remember();
      return ok;
    case 'tabs:protectOrigin': {
      const origin = tab && !tab.pendingUrl ? originOf(tab.state.url) : null;
      if (!origin || origin !== action.origin || origin.length > 512) return bad();
      const rules = new Set(profile.private ? profile.ephemeralExemptions : data.memoryExemptions[profile.key] ?? []);
      if (action.enabled) {
        if (rules.size >= 200 && !rules.has(origin)) return window.failure('limited');
        rules.add(origin);
      } else rules.delete(origin);
      if (profile.private) {
        profile.ephemeralExemptions = rules;
        return ok;
      }
      if (rules.size) data.memoryExemptions[profile.key] = [...rules];
      else delete data.memoryExemptions[profile.key];
      return persist();
    }
    case 'tabs:move': {
      if (!tab || tab.state.id === action.before) return bad();
      const other = window.tab(action.before);
      if (!other) return bad();
      window.tabs.splice(window.tabs.indexOf(tab), 1);
      window.tabs.splice(window.tabs.indexOf(other), 0, tab);
      window.remember();
      return ok;
    }
    case 'tabs:group':
      if (!tab) return bad();
      tab.state.group = cleanName(action.name);
      window.remember();
      return ok;
    case 'tabs:parent': {
      if (!tab || (action.parentId && !window.tab(action.parentId))) return bad();
      let parent = action.parentId;
      while (parent) {
        if (parent === tab.state.id) return bad();
        parent = window.tab(parent)?.state.parentId ?? null;
      }
      tab.state.parentId = action.parentId;
      window.remember();
      return ok;
    }
    case 'tabs:split':
      return tab && window.setSplit(tab) ? ok : bad();
    case 'tabs:unsplit':
      window.setSplit(null);
      return ok;
    case 'tabs:discard': {
      const contents = tab?.view?.webContents;
      if (!tab?.state.url || !contents || !window.canDiscard(tab, contents)) return window.failure('discardProtected');
      const version = tab.navigationVersion;
      if (await confirm(window, 'discardQuestion', 'discard')) {
        if (tab.navigationVersion !== version || !window.canDiscard(tab, contents)) return window.failure('discardProtected');
        window.discard(tab);
      }
      return ok;
    }
    case 'window:new': case 'window:private':
      if (desktop.windows.size >= 10) return window.failure('limited');
      desktop.createWindow(action.type === 'window:private');
      return ok;
    case 'panel':
      if (action.panel === 'reader' && !window.reader) return bad();
      if (window.private && ['ai', 'ai-models', 'languages'].includes(action.panel)) return bad();
      window.setPanel(action.panel);
      return ok;
    case 'help:open':
      window.setPanel('help', { topic: action.topic });
      return ok;
    case 'help:target':
      if (window.panel !== 'help' || !helpTargetAllowed(action.target, window.private)) return bad();
      window.setPanel(helpTargets[action.target].panel, { target: action.target });
      return ok;
    case 'find':
      window.find(action.query, action.forward);
      return ok;
    case 'zoom':
      if (!active) return bad();
      window.zoom(active, action.delta);
      return ok;
    case 'settings': {
      if (window.private && (Object.hasOwn(action.patch, 'downloadEngine') || Object.hasOwn(action.patch, 'downloadLimitKiB'))) return bad();
      const config = window.homeConfig;
      const languagePatch = action.patch.language === undefined ? {} :
        { displayLocale: action.patch.language === 'en' ? 'en-US' : action.patch.language };
      const settings = validateSettings({ ...data.settings, ...action.patch, ...languagePatch });
      if (settings.theme.startsWith('custom:') && !data.themes.some((theme) => theme.id === settings.theme)) return bad();
      const keys = Object.keys(config.settings);
      const includesHome = keys.some(key => Object.hasOwn(action.patch, key));
      if (window.private && includesHome) return bad();
      const sharedHome = validateHomeSettings({ ...data.settings });
      data.settings = { ...settings, ...sharedHome };
      if (includesHome) saveHomeProfile(data, profile.key, {
        ...config, settings: validateHomeSettings({ ...config.settings, ...action.patch }),
      });
      desktop.updatePresentation();
      return persist();
    }
    case 'workspace:create': {
      if (!window.primary) return window.failure('primaryOnly');
      const name = cleanName(action.name);
      if (!name || data.workspaces.length >= 35 || data.workspaces.some((item) => item.name.toLowerCase() === name.toLowerCase())) return bad();
      const id = randomUUID();
      data.workspaces.push({ id, name, isolated: action.isolated, tabs: [], activeTabId: null, splitTabId: null });
      window.switchWorkspace(id);
      return persist();
    }
    case 'workspace:select':
      return !window.private && window.switchWorkspace(action.id) ? ok : bad();
    case 'workspace:rename': {
      if (!window.primary) return window.failure('primaryOnly');
      const name = cleanName(action.name);
      if (!name || data.workspaces.some((item) => item.id !== action.id && item.name.toLowerCase() === name.toLowerCase())) return bad();
      replaceWorkspace(data.workspaces, action.id, (workspace) => { workspace.name = name; });
      return persist();
    }
    case 'workspace:move': {
      if (!window.primary) return window.failure('primaryOnly');
      const index = data.workspaces.findIndex((item) => item.id === action.id);
      const next = index + action.direction;
      if (index < 0 || next < 0 || next >= data.workspaces.length) return bad();
      [data.workspaces[index], data.workspaces[next]] = [data.workspaces[next], data.workspaces[index]];
      return persist();
    }
    case 'workspace:remove': {
      if (!window.primary) return window.failure('primaryOnly');
      const item = data.workspaces.find((entry) => entry.id === action.id);
      if (!item || data.workspaces.length <= 1) return bad();
      if (!await confirm(window, 'removeWorkspace', 'remove', `${item.name}\n${window.t('restoreTabsWarning')}`)) return ok;
      desktop.data.workspaces = desktop.data.workspaces.filter((entry) => entry.id !== item.id);
      delete desktop.data.homeProfiles[`workspace-${item.id}`];
      delete desktop.data.researchProfiles[`workspace-${item.id}`];
      for (const controller of desktop.windows) {
        if (controller.workspaceId === item.id) controller.switchWorkspace(desktop.data.workspaces[0].id);
        controller.removeRoom(item.id);
      }
      for (const key of desktop.keepActive.ordered.filter((key) => key.startsWith(`saved/${item.id}/`))) {
        desktop.keepActive.release(key);
      }
      desktop.keepActiveChanged();
      return persist();
    }
    case 'bookmark:toggle': {
      if (!tab?.state.url || tab.state.error) return bad();
      const folder = existingFolder(window, action.folder ?? '');
      if (folder === undefined) return bad();
      const bookmark = data.bookmarks.find((entry) => entry.profile === bookmarkProfile && entry.url === tab.state.url);
      if (bookmark) data.bookmarks = data.bookmarks.filter((entry) => entry.id !== bookmark.id);
      else {
        if (data.bookmarks.length >= bookmarkLimits.links) return window.failure('limited');
        const domain = new URL(tab.state.url).hostname;
        data.bookmarks.push({
          id: randomUUID(), profile: bookmarkProfile, url: tab.state.url, title: tab.state.title || domain,
          folder: folder?.name ?? '', folderId: folder?.id, order: nextBookmarkOrder(data, bookmarkProfile), addedAt: Date.now(),
        });
      }
      return persist();
    }
    case 'bookmark:remove':
      data.bookmarks = data.bookmarks.filter((value) => value.profile !== bookmarkProfile || value.id !== action.id);
      return persist();
    case 'bookmark:move': {
      const folder = existingFolder(window, action.folder, action.folderId);
      const bookmark = data.bookmarks.find((value) => value.profile === bookmarkProfile && value.id === action.id);
      if (folder === undefined || !bookmark) return bad();
      const name = folder?.name ?? '';
      const id = folder?.id;
      if (bookmark.folder === name && bookmark.folderId === id) return ok;
      if (data.bookmarks.some((entry) => entry !== bookmark && entry.profile === bookmarkProfile &&
        entry.url === bookmark.url && entry.folderId === id && entry.folder === name)) return window.failure('bookmarkDuplicate');
      bookmark.order = nextBookmarkOrder(data, bookmarkProfile);
      bookmark.folder = name;
      bookmark.folderId = id;
      return persist();
    }
    case 'bookmark:folder': {
      const name = cleanName(action.name);
      if (!name || !addFolder(window, name)) return bad();
      return persist();
    }
    case 'bookmark:import': return importBookmarks(window, 'html');
    case 'bookmark:importBrowser': return importBookmarks(window, action.source);
    case 'bookmark:export': return exportBookmarks(window);
    case 'history:import': return importHistory(window, action.source);
    case 'history:export': return sensitiveExport(window, 'history');
    case 'passwords:import': return importPasswords(window, action.source);
    case 'passwords:export': return sensitiveExport(window, 'passwords');
    case 'history:clear':
      if (window.private) return bad();
      if (await confirm(window, 'clearHistory', 'clear')) {
        desktop.data = desktop.vault.clearHistory(desktop.data, profile.key);
        desktop.publish();
      }
      return ok;
    case 'privacy:toggle':
      if (window.private) return bad();
      data.privacyEnabled = action.enabled;
      return persist();
    case 'privacy:clearSiteData': {
      const origin = active && !active.pendingUrl && originOf(active.state.url);
      if (!origin) return bad();
      if (!await confirm(window, 'clearSiteQuestion', 'clearSite', origin)) return ok;
      await profile.session.clearData({
        origins: [origin], dataTypes: ['cookies', 'cache', 'indexedDB', 'localStorage', 'serviceWorkers'],
      });
      return { ok: true, message: window.t('siteDataCleared') };
    }
    case 'privacy:exception': case 'privacy:removeException': {
      if (window.private) return bad();
      const hostname = action.type === 'privacy:exception' ? privacyHostname(active?.state.url) : action.hostname;
      if (!hostname) return bad();
      const enabled = action.type === 'privacy:exception' && action.enabled;
      const previous = data.privacyExceptions[profile.key] ?? [];
      const next = previous.filter((value) => value !== hostname);
      if (enabled) {
        if (next.length >= 200) return window.failure('limited');
        next.push(hostname);
      }
      data.privacyExceptions[profile.key] = next;
      return persist();
    }
    case 'permission:resolve':
      return window.resolvePermission(action.id, action.decision) ? ok : bad();
    case 'permission:revoke':
      if (window.private) return bad();
      window.revokePermission(action.origin, action.permission);
      return persist();
    case 'extension:add': {
      if (window.private) return bad();
      const selected = await dialog.showOpenDialog(window.win, { title: window.t('extensionOpen'), properties: ['openDirectory'] });
      if (selected.canceled || window.win.isDestroyed()) return ok;
      const candidate = await desktop.extensions.prepare(selected.filePaths[0]);
      const detail = `${candidate.name} · ${candidate.version}\n${candidate.permissions.join(', ') || window.t('extensionNone')}`;
      if (!await confirm(window, 'extensionQuestion', 'extensionAllow', detail)) return ok;
      await desktop.extensions.install(profile.session, profile.key, candidate);
      return ok;
    }
    case 'extension:toggle':
      if (window.private) return bad();
      await desktop.extensions.toggle(profile.session, profile.key, action.key, action.enabled);
      return ok;
    case 'extension:remove': {
      if (window.private) return bad();
      const record = data.extensions.find((entry) => entry.profile === profile.key && entry.key === action.key);
      if (record && await confirm(window, 'extensionRemove', 'remove', record.name)) {
        await desktop.extensions.remove(profile.session, profile.key, action.key);
      }
      return ok;
    }
    case 'download':
      await desktop.downloads.act(action.id, action.operation, profile.key, window.private);
      return ok;
    case 'download:clear':
      if (await confirm(window, 'clearDownloads', 'remove')) desktop.downloads.forget(profile.key, window.private);
      return ok;
    case 'download:saveLink': {
      if (window.private || window.panel !== 'downloads' || data.settings.downloadEngine !== 'legacy') return bad();
      const link = desktop.downloads.canSaveRecoverably(action.url.trim());
      if (!link) return window.failure('recoveryDownloadUnavailable');
      const workspace = window.workspaceId;
      const current = () => !window.win.isDestroyed() && workspace === window.workspaceId && window.profile === profile &&
        window.panel === 'downloads' && desktop.data.settings.downloadEngine === 'legacy';
      try {
        await desktop.downloads.saveRecoverably(link, profile.key, window.win, data.settings, current, window.t('contextRecoverableDownload'), action.automatic);
        return ok;
      } catch { return window.failure('recoveryDownloadUnavailable'); }
    }
    case 'reader:open': {
      if (!active?.view || active.pendingUrl || active.state.error) return window.failure('unavailableReader');
      try {
        const article = await extractReader(active.view.webContents);
        if (active !== window.active || active.state.url !== article.url || window.win.isDestroyed()) return window.failure('viewChanged');
        window.reader = article;
        window.setPanel('reader');
        return ok;
      } catch {
        return window.failure('unavailableReader');
      }
    }
    case 'pdf:open': {
      const pdf = await pickPdf(window.win, data.settings.language);
      if (!pdf || window.win.isDestroyed()) return ok;
      window.pdf = pdf;
      window.setPanel('pdf');
      return { ok: true, pdf };
    }
    case 'pdf:current': return window.failure('unavailablePdf');
    case 'pdf:save': {
      const pdf = window.pdf;
      if (!pdf || window.panel !== 'pdf') return window.failure('unavailablePdf');
      const file = await saveFile(window, 'pdfSave', pdf.name, 'pdf');
      if (file) await writeFile(file, pdf.bytes);
      return ok;
    }
    case 'theme:save': {
      const theme = validateTheme(action.theme);
      const old = data.themes.findIndex((entry) => entry.id === theme.id);
      if (old >= 0) data.themes[old] = theme;
      else {
        if (data.themes.length >= 50) return window.failure('limited');
        data.themes.push(theme);
      }
      desktop.updatePresentation();
      return persist();
    }
    case 'theme:delete': {
      const theme = data.themes.find((entry) => entry.id === action.id);
      if (!theme) return bad();
      if (!await confirm(window, 'removeTheme', 'remove', theme.name)) return ok;
      desktop.data.themes = desktop.data.themes.filter((entry) => entry.id !== action.id);
      if (desktop.data.settings.theme === action.id) desktop.data.settings.theme = defaultSettings.theme;
      desktop.updatePresentation();
      return persist();
    }
    case 'theme:import': {
      const file = await openFile(window, 'themeOpen', ['json']);
      if (!file) return ok;
      const parsed: unknown = JSON.parse((await readBoundedFile(file, 12_288)).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 ||
        !('theme' in parsed) || typeof parsed.theme !== 'object' || !parsed.theme) return bad();
      const theme = validateTheme({ ...parsed.theme, id: `custom:${randomUUID()}` });
      return browserAction(window, { type: 'theme:save', theme });
    }
    case 'theme:export': {
      const theme = data.themes.find((entry) => entry.id === action.id);
      if (!theme) return bad();
      const file = await saveFile(window, 'themeSave', 'sapifortis-theme.json', 'json');
      if (file) await writeFile(file, JSON.stringify({ version: 1, theme }, null, 2), 'utf8');
      return ok;
    }
    case 'widgets':
      if (window.private) return bad();
      saveHomeProfile(data, profile.key, { ...window.homeConfig, widgets: validateWidgets(action.widgets) });
      return persist();
    case 'shortcuts':
      if (window.private) return bad();
      saveHomeProfile(data, profile.key, { ...window.homeConfig, shortcuts: validateShortcuts(action.shortcuts) });
      return persist();
    case 'notes':
      if (window.private) return bad();
      saveHomeProfile(data, profile.key, { ...window.homeConfig, notes: action.text });
      return persist();
    case 'memory:hint': return bad();
    case 'resources:refresh':
      if (window.panel !== 'resources' && !window.homeWidgetEnabled('performance')) return bad();
      window.setResourceSample(desktop.refreshResources());
      return ok;
    case 'backup:export': {
      if (window.private) return bad();
      const includesHistory = !action.sections || action.sections.includes('history');
      const current = currentTransferTarget(window);
      const file = await saveFile(window, 'backupSave', 'sapifortis-backup.json', 'json', includesHistory);
      if (!file) return ok;
      if (includesHistory) {
        const grant = await authorizeTransfer(window, current, 'verifyHistoryExport');
        if (grant.failure) return grant.failure;
        if (!grant.authorized()) return window.failure('transferChanged');
      }
      await desktop.vault.exportBackup(file, desktop.data, action.sections);
      return { ok: true, message: window.t('backupDone') };
    }
    case 'backup:restore': {
      if (!window.primary) return window.failure('restoreMain');
      const file = await openFile(window, 'backupOpen', ['json']);
      if (!file) return ok;
      const candidate = await desktop.vault.readBackup(file);
      const sections = candidate.summary.sections.join(', ');
      const detail = candidate.summary.sections.includes('workspaces') ? `${sections}\n${window.t('restoreTabsWarning')}` : sections;
      if (!await confirm(window, 'backupConfirm', 'restore', detail)) return ok;
      if (candidate.summary.sections.includes('history')) {
        const grant = await authorizeTransfer(window, currentTransferTarget(window), 'verifyHistoryImport');
        if (grant.failure) return grant.failure;
        if (!grant.authorized()) return window.failure('transferChanged');
      }
      desktop.data = desktop.vault.restore(candidate, desktop.data);
      if (candidate.summary.sections.includes('workspaces')) {
        const assignments = desktop.data.keepActiveTabs;
        for (const controller of desktop.windows) if (!controller.private) controller.reloadRooms();
        desktop.keepActive.restore(assignments);
        desktop.keepActiveChanged();
      }
      if (candidate.summary.sections.includes('extensions')) {
        await Promise.all([...desktop.profiles.values()].filter((entry) => !entry.private).map((entry) =>
          desktop.extensions.mount(entry.session, entry.key)));
      }
      desktop.updatePresentation();
      return { ok: true, message: window.t('restoreDone') };
    }
  }
}
