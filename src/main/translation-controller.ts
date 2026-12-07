import { dialog } from 'electron';
import type { Action, ActionResult } from '../shared/contracts';
import { translationDirection, translationLanguageNames, translationSteps } from '../shared/translation-packs';
import { AssetError } from './asset-transfer';
import { runBergamot } from './bergamot-worker';
import { extractReader } from './document-reader';
import { pageTranslationExcerpt } from './page-translation';
import { TranslationPairStore } from './translation-pair-store';
import type { BrowserWindowController } from './window';

type PairAction = Extract<Action, { type: 'translate:install' | 'translate:verify' | 'translate:remove' | 'translate:run' | 'translate:cancel' }>;
type Job = { window: BrowserWindowController; current: () => boolean; abort: AbortController; requestId?: string };

export class TranslationController {
  private operation?: Job;

  constructor(readonly store: TranslationPairStore) {}

  async invoke(window: BrowserWindowController, action: PairAction): Promise<ActionResult> {
    if (window.private || !window.win.isVisible() || window.win.isMinimized()) return window.failure('aiUnavailable');
    if (action.type === 'translate:cancel') {
      if (this.operation?.window === window && this.operation.requestId === action.requestId) this.operation.abort.abort();
      return { ok: true };
    }
    if (this.operation) return window.failure('aiBusy');
    const running = action.type === 'translate:run';
    const panel = running ? 'browse' : 'languages';
    if (window.panel !== panel) return window.failure('invalidAction');
    const { profile, workspaceId, active: tab } = window;
    const url = tab?.state.url;
    const navigation = tab?.navigationVersion;
    const current = () => !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized() &&
      window.profile === profile && window.workspaceId === workspaceId && window.panel === panel &&
      (!running || (window.active === tab && tab?.state.url === url && tab?.navigationVersion === navigation));
    const operation: Job = { window, current, abort: new AbortController(), requestId: running ? action.requestId : undefined };
    const { signal } = operation.abort;
    this.operation = operation;
    try {
      if (action.type === 'translate:install') {
        await this.store.install(action.pair, signal);
      } else if (action.type === 'translate:verify') {
        await this.store.load(action.pair, signal);
      } else if (action.type === 'translate:remove') {
        const [from, to] = translationDirection(action.pair);
        const confirmation = await dialog.showMessageBox(window.win, {
          type: 'question', message: window.t('removeOfflineTranslationPair'), detail: `${translationLanguageNames[from]} → ${translationLanguageNames[to]}`,
          buttons: [window.t('cancel'), window.t('remove')], defaultId: 0, cancelId: 0, noLink: true, signal,
        });
        if (confirmation.response === 1 && current() && !signal.aborted) await this.store.remove(action.pair);
      } else if (action.type === 'translate:run') {
        let sourceTitle = '';
        let truncated = false;
        let input: string;
        if (action.text !== undefined) {
          if (!window.showingHome) return window.failure('invalidAction');
          input = action.text.trim();
        } else {
          if (!tab?.view || action.context !== true || !url || !/^https?:\/\//iu.test(url) || tab.pendingUrl || tab.state.loading || tab.state.error) {
            return window.failure('unavailableReader');
          }
          const article = await extractReader(tab.view.webContents).catch(() => null);
          if (!current() || signal.aborted) return window.failure('aiStopped');
          const excerpt = article && pageTranslationExcerpt(article);
          if (!article || !excerpt) return window.failure('unavailableReader');
          ({ text: input, truncated } = excerpt);
          sourceTitle = article.title;
        }
        let text = input;
        for (const step of translationSteps(action.pair)) {
          const files = await this.store.load(step, signal);
          if (!current() || signal.aborted) return window.failure('aiStopped');
          text = await runBergamot(step, text, files, signal);
          if (!current() || signal.aborted) return window.failure('aiStopped');
        }
        return { ok: true, offlineTranslation: { pair: action.pair, text, sourceTitle, truncated } };
      }
      return current() && !signal.aborted ? { ok: true } : window.failure('aiStopped');
    } catch (error) {
      if (!current() || signal.aborted) return window.failure('aiStopped');
      const result = error instanceof AssetError ? { ok: false, message: error.message } : window.failure('offlineTranslationUnavailable');
      return action.type === 'translate:install'
        ? { ...result, translationDownloadError: error instanceof AssetError && error.httpStatus === 406 ? 'HTTP 406' : 'download-failed' }
        : result;
    } finally {
      if (this.operation === operation) this.operation = undefined;
    }
  }

  recheck(window: BrowserWindowController): void {
    if (this.operation?.window === window && !this.operation.current()) this.operation.abort.abort();
  }

  close(): void { this.operation?.abort.abort(); }
}
