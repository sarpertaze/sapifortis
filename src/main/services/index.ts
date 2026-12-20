import type { PasswordConsent } from '../windows-consent';
import { app, type OnBeforeRequestListenerDetails, type Session } from 'electron';
import { freemem, totalmem } from 'node:os';
import { createPrivacyShield } from '../privacy-shield.js';
import type { Settings } from '../../shared/bilgeulak';
import { AiService } from './ai.js';
import { BrowserDataStore } from './data-store.js';
import { CredentialService } from './credentials.js';
import { ProfileArchive, type ArchiveHost } from './profile-archive';
import { DownloadService, type ServiceContext } from './downloads.js';
import { ExtensionLibrary } from './extension-library.js';
import { Library } from './library.js';
import { ResearchService } from './research.js';
import { ResearchWorkspaceService } from './research-workspace.js';
import type { ResearchBrowserSnapshot } from '../../shared/research-workspace';

export type ServicesOptions = {
  profileHost?: ArchiveHost;
  dataRoot: string;
  assetRoot: string;
  filterRulesPath?: string;
  credentialLocale?: (profileId: string) => Promise<string>;
  credentialConsent?: PasswordConsent;
  notify: (profileId: string, channel: string, value: unknown, windowId?: number) => void;
};

export function createServices(options: ServicesOptions) {
  const data = new BrowserDataStore(options.dataRoot);
  const downloads = new DownloadService(options.dataRoot, options.notify, data);
  const library = new Library(data);
  const credentials = new CredentialService(options.dataRoot, data, options.notify, options.credentialLocale, options.credentialConsent);
  const archives = options.profileHost && new ProfileArchive(options.dataRoot,data,options.profileHost,credentials,options.notify);
  const extensionLibrary = new ExtensionLibrary(data);
  const research = new ResearchService(data);
  const ai = new AiService(options.dataRoot, options.assetRoot, data, options.notify);
  const workspace = new ResearchWorkspaceService(data, (owner, input) => ai.handle(owner, 'run', input),
    profile => options.notify(profile, 'research.state', {}));
  const privacy = createPrivacyShield({ nativeRoot: options.assetRoot, rulesFile: options.filterRulesPath, dataRoot: options.dataRoot });
  let closed = false;
  return {
    finishProfileWrites: async () => archives?.finish(),
    profileBoundary: (profile:string) => archives?.clear(profile),
    releaseLocalAi: (windowId: number) => ai.releaseWindow(windowId),
    bilgeulakSettings(profile:string, value?:Settings) {
      if (closed) throw Error('Browser closed');
      const key = 'bilgeulak.v1.settings';
      if (value) data.saveSetting(profile, key, value);
      return data.setting<Settings>(profile, key);
    },
    configureSession: (session: Session, owner: ServiceContext) => {
      downloads.configure(session, owner);
    },
    watchCredentials: credentials.watch.bind(credentials),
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
      if (action==='profile.file' && archives) return archives.handle(owner,input,context,async()=>{
        const locale=await options.credentialLocale?.(owner.profileId)??'en';
        if(!await options.credentialConsent?.(owner,locale,'restore'))throw Error('consent');
      });
      if (action === 'widgets.note') {
        if (owner.privateMode || input.profile !== owner.profileId) throw new Error('Profile unavailable');
        const text = data.setting<string>(owner.profileId, 'home-note') ?? '';
        if (input.text === undefined) return text;
        if (typeof input.text !== 'string' || input.text.length > 8000 || input.previous !== text)
          throw new Error('The note changed in another window.');
        data.saveSetting(owner.profileId, 'home-note', input.text);
        return input.text;
      }
      if (service === 'downloads') return downloads.handle(owner, command, input);
      if (service === 'ai') {
        if (command === 'apply' || (command === 'run' && ['control', 'tabs', 'bookmarks'].includes(String(input.task)))) {
          throw new Error('Use Sapifortis Bilgeulak for browser commands.');
        }
        return ai.handle(owner, command, input);
      }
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
      archives?.dispose();
      ai.dispose();
      downloads.dispose();
      research.dispose();
      credentials.dispose();
      data.close();
    },
  };
}
