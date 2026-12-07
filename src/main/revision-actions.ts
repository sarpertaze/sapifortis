import { dialog, shell } from 'electron';
import type { Action, ActionResult } from '../shared/contracts';
import { coreLanguage, localeNames, type DisplayLocale } from '../shared/language-packs';
import { searchModelCatalog } from './ai/catalog';
import { estimateModelFit, probeModelHardware } from './ai/models';
import { AssetError } from './asset-transfer';
import type { BrowserWindowController } from './window';

type HubAction = Extract<Action, { type: 'ai:catalog' | 'ai:community' | 'ai:import' | 'ai:hardware' | 'ai:openFolder' | 'ai:modelsRefresh' | 'ai:catalogCancel' }>;
type LanguageAction = Extract<Action, { type: 'language:select' | 'language:install' | 'language:verify' | 'language:remove' }>;

const activeCatalogs = new WeakMap<BrowserWindowController, { abort: AbortController; current: () => boolean }>();

export function recheckHubRequest(window: BrowserWindowController): void {
  const active = activeCatalogs.get(window);
  if (active && !active.current()) active.abort.abort();
}

export async function hubAction(window: BrowserWindowController, action: HubAction): Promise<ActionResult> {
  if (action.type === 'ai:catalogCancel') {
    activeCatalogs.get(window)?.abort.abort();
    return { ok: true };
  }
  if (window.private || window.panel !== 'ai-models' || !window.win.isVisible() || window.win.isMinimized()) {
    return window.failure('invalidAction');
  }
  const { desktop, profile, workspaceId } = window;
  const { modelStore } = desktop.ai;
  const current = () => !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized() &&
    window.panel === 'ai-models' && window.profile === profile && window.workspaceId === workspaceId;
  const abort = new AbortController();
  if (activeCatalogs.has(window)) return window.failure('aiBusy');
  activeCatalogs.set(window, { abort, current });
  try {
    switch (action.type) {
      case 'ai:catalog': {
        const catalog = await searchModelCatalog(action.query, action.cursor, abort.signal, desktop.fetchModelAsset);
        return current() ? { ok: true, catalog } : window.failure('viewChanged');
      }
      case 'ai:community': {
        const community = await modelStore.prepareCommunity(action.url, abort.signal);
        return current() ? { ok: true, community } : window.failure('viewChanged');
      }
      case 'ai:import': {
        const picked = await dialog.showOpenDialog(window.win, {
          title: window.t('aiImportModel'), filters: [{ name: 'GGUF', extensions: ['gguf'] }], properties: ['openFile'],
        });
        if (picked.canceled || !picked.filePaths[0]) return { ok: true };
        if (!current()) return window.failure('viewChanged');
        await modelStore.importFile(picked.filePaths[0]);
        return { ok: true };
      }
      case 'ai:hardware': {
        const hardware = await probeModelHardware(modelStore.directory);
        hardware.modelFit = Object.fromEntries(modelStore.list().flatMap(model => {
          const artifact = modelStore.artifact(model.id);
          return artifact ? [[model.id, estimateModelFit(artifact, hardware)]] : [];
        }));
        return current() ? { ok: true, hardware } : window.failure('viewChanged');
      }
      case 'ai:openFolder': {
        const directory = await modelStore.ensureDirectory();
        if (!current()) return window.failure('viewChanged');
        return await shell.openPath(directory) ? window.failure('failedAction') : { ok: true };
      }
      case 'ai:modelsRefresh':
        await modelStore.initialize();
        return { ok: true };
    }
  } catch (error) {
    if (abort.signal.aborted) return window.failure('aiStopped');
    return error instanceof AssetError ? { ok: false, message: error.message } : window.failure('aiFailed');
  } finally { activeCatalogs.delete(window); }
}

export async function languageAction(window: BrowserWindowController, action: LanguageAction): Promise<ActionResult> {
  if (window.private || (action.type !== 'language:select' && window.panel !== 'languages')) return window.failure('invalidAction');
  const { desktop, profile, workspaceId } = window;
  const { languages } = desktop;
  const current = () => !window.win.isDestroyed() && window.profile === profile && window.workspaceId === workspaceId;
  const select = async (locale: DisplayLocale): Promise<ActionResult> => {
    const snapshot = await languages.snapshot(locale);
    if (!current()) return window.failure('viewChanged');
    if (!snapshot.packs.some(pack => pack.id === locale && pack.verified)) return window.failure('languageUnavailable');
    desktop.data.settings = { ...desktop.data.settings, displayLocale: locale, language: coreLanguage(locale) };
    desktop.scheduleSave();
    desktop.updatePresentation();
    return { ok: true };
  };
  try {
    if (action.type === 'language:select') return await select(action.locale);
    if (action.type === 'language:install') {
      if (!languages.cachedSnapshot().trustAvailable) return window.failure('languageUnavailable');
      const picked = await dialog.showOpenDialog(window.win, {
        title: window.t('languageInstall'), filters: [{ name: 'Sapifortis Language Pack', extensions: ['sapilang'] }],
        properties: ['openFile'],
      });
      if (picked.canceled || !picked.filePaths[0]) return { ok: true };
      if (!current()) return window.failure('viewChanged');
      await languages.installFile(picked.filePaths[0]);
    } else if (action.type === 'language:verify') await languages.verify(action.locale);
    else {
      const active = desktop.data.settings.displayLocale === action.locale;
      const confirmed = await dialog.showMessageBox(window.win, {
        type: 'question', message: window.t(active ? 'languageRemoveActive' : 'languageRemove'), detail: localeNames[action.locale],
        buttons: [window.t('cancel'), window.t('remove')], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (confirmed.response !== 1) return { ok: true };
      if (!current()) return window.failure('viewChanged');
      await languages.remove(action.locale);
      if (desktop.data.settings.displayLocale === action.locale &&
          !(await languages.snapshot(action.locale)).packs.some(pack => pack.id === action.locale && pack.verified)) {
        desktop.data.settings = { ...desktop.data.settings, displayLocale: 'en-US', language: 'en' };
        desktop.scheduleSave();
      }
    }
    desktop.updatePresentation();
    return { ok: true };
  } catch { return window.failure('languageUnavailable'); }
}
