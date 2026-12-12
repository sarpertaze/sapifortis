import { app, type OnBeforeRequestListenerDetails, type Session } from 'electron';
import { freemem, totalmem } from 'node:os';
import { createPrivacyShield } from '../privacy-shield.js';
import { AiService } from './ai.js';
import { BrowserDataStore } from './data-store.js';
import { CredentialService } from './credentials.js';
import { DownloadService, type ServiceContext } from './downloads.js';
import { ExtensionLibrary } from './extension-library.js';
import { Library } from './library.js';
import type { NanoProposal } from './nano-proposal.js';
import { ResearchService } from './research.js';
import { ResearchWorkspaceService } from './research-workspace.js';
import type { ResearchBrowserSnapshot } from '../../shared/research-workspace';

export type ServicesOptions = {
  dataRoot: string;
  assetRoot: string;
  filterRulesPath?: string;
  credentialLocale?: (profileId: string) => Promise<string>;
  credentialAuthorizeExport?: (owner: ServiceContext, locale: string) => Promise<boolean>;
  notify: (profileId: string, channel: string, value: unknown, windowId?: number) => void;
  applyAiProposal?: (owner: ServiceContext, proposal: NanoProposal) => Promise<unknown> | unknown;
};

export function createServices(options: ServicesOptions) {
  const data = new BrowserDataStore(options.dataRoot);
  const downloads = new DownloadService(options.dataRoot, options.notify, data);
  const ai = new AiService(options.dataRoot, options.assetRoot, data, options.notify, options.applyAiProposal);
  const library = new Library(data);
  const credentials = new CredentialService(options.dataRoot, data, options.notify, options.credentialLocale, options.credentialAuthorizeExport);
  const extensionLibrary = new ExtensionLibrary(data);
  const research = new ResearchService(data);
  const workspace = new ResearchWorkspaceService(data, (owner, request) => ai.handle(owner, 'run', request),
    profile => options.notify(profile, 'research.state', {}));
  const privacy = createPrivacyShield({ nativeRoot: options.assetRoot, rulesFile: options.filterRulesPath, dataRoot: options.dataRoot });
  let closed = false;
  return {
    configureSession: (session: Session, owner: ServiceContext) => downloads.configure(session, owner),
    recordVisit: (visit: Parameters<BrowserDataStore['recordVisit']>[0]) => {
      if (closed || visit.privateMode) return;
      data.recordVisit(visit);
      options.notify(visit.profileId, 'library.historyChanged', {});
    },
    addressSuggestions: (owner: ServiceContext, query: string, locale: string, history: boolean, bookmarks: boolean) =>
      closed ? [] : library.suggestions(owner, query, locale, history, bookmarks),
    shouldBlockRequest: (details: OnBeforeRequestListenerDetails, owner: ServiceContext) => !closed && privacy.check(details, owner),
    extensionLibrary(owner: Pick<ServiceContext, 'profileId' | 'privateMode' | 'window'>, method: string, args: unknown[]) {
      if (closed || owner.window.isDestroyed()) throw new Error('This browser context is closed.');
      return extensionLibrary.handle(owner, method, args);
    },
    async handle(owner: ServiceContext, action: string, input: Record<string, unknown> = {}, context = () => owner,
      snapshot?: ResearchBrowserSnapshot) {
      if (closed || owner.window.isDestroyed()) throw new Error('This browser context is closed.');
      const [service, command, extra] = action.split('.');
      if (!command || extra) throw new Error('Invalid service action.');
      if (service === 'downloads') return downloads.handle(owner, command, input);
      if (service === 'ai') return ai.handle(owner, command, input);
      if (service === 'library') {
        const result = await library.handle(owner, command, input, context);
        if (!owner.privateMode && result && ['clearHistory', 'removeHistory', 'restore', 'rollback'].includes(command)) {
          options.notify(owner.profileId, 'library.historyChanged', {});
        }
        if (result && ['addBookmark', 'moveBookmark', 'removeBookmark', 'importBookmarks', 'importEdgeBookmarks', 'restore', 'rollback'].includes(command)) {
          options.notify(owner.profileId, 'library.state', {});
        }
        return result;
      }
      if (service === 'credentials') return credentials.handle(owner, command, input, context);
      if (action === 'research.workspace') return workspace.handle(owner, input, context, snapshot);
      if (service === 'research') return research.handle(owner, command, input);
      if (service === 'privacy' && command === 'status') return privacy.status(owner);
      if (service === 'privacy' && command === 'settings') {
        const value = privacy.update(owner, input);
        if (!owner.privateMode) options.notify(owner.profileId, 'privacy.state', value);
        return value;
      }
      if (service === 'resources' && command === 'status') {
        const freeBytes = freemem();
        if (freeBytes < 768 * 1024 * 1024) ai.pressure();
        return { policy: 'automatic', freeBytes, totalBytes: totalmem(),
          processes: app.getAppMetrics().map(({ pid, type, memory, cpu }) => ({
            pid, type, workingSetKiB: memory.workingSetSize, privateKiB: memory.privateBytes, cpuPercent: cpu.percentCPUUsage,
          })) };
      }
      throw new Error('Unsupported service action.');
    },
    dispose() {
      if (closed) return;
      closed = true;
      downloads.dispose();
      ai.dispose();
      research.dispose();
      credentials.dispose();
      data.close();
    },
  };
}
