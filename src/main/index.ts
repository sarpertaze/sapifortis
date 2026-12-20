import { app, ipcMain, protocol, session, shell, webContents, type Session, type WebContents } from 'electron';
import { readFile, rm } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isBridgeAction, isBridgeChannel } from '../shared/bridge';
import { checkBrowserUpdates, releasePage } from './browser-updates';
import { confirmPdfQuit, pdfAction, setPdfDirty } from './documents';
import { createPlatform } from './platform';
import { localScheme, parseOpen } from './platform/local-html';
import { setWindowCaptionTheme } from './platform/window-caption';
import { setDialogLocale } from './platform/dialog-copy';
import { coreLocales, createPreferences, type Preferences } from './preferences';
import { createServices } from './services';
import type { ResearchBrowserSnapshot } from '../shared/research-workspace';
import { registerShell, shellUrl } from './shell-protocol';
import { createTranslation } from './translation';
import { widgetData } from './services/widget-data';
import { createPasswordConsent } from './windows-consent';
import { Bilgeulak } from './bilgeulak/controller';
import { bilgeulakRoot } from './bilgeulak/runtime';
import { AgentBridge } from './agent/bridge';

const temporary = process.argv.includes('--temporary-profile');
const applicationId = 'com.sapifortis.browser';
const hiddenTestWindow = temporary && process.argv.includes('--hidden-test-window');
const tempParent = realpathSync.native(os.tmpdir());
const localAppData = process.env.LOCALAPPDATA && path.isAbsolute(process.env.LOCALAPPDATA)
  ? process.env.LOCALAPPDATA : path.join(app.getPath('home'), 'AppData', 'Local');
const productRoot = temporary ? mkdtempSync(path.join(tempParent, 'sapifortis-run-'))
  : path.join(localAppData, app.isPackaged ? 'Sapifortis Browser' : 'Sapifortis Browser Dev');
mkdirSync(path.join(productRoot, 'Chromium'), { recursive: true });
app.setPath('userData', productRoot);
app.setPath('sessionData', path.join(productRoot, 'Chromium'));
app.setAppUserModelId(applicationId);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{
  scheme: 'sapifortis',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}, {
  scheme: localScheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

function payloadObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 32) throw new Error('Invalid action payload');
  return value as Record<string, unknown>;
}

function syncSession(ses: Session, prefs: Preferences) {
  const localeDefault = prefs.websiteLocale;
  ses.setUserAgent(ses.getUserAgent(), [localeDefault, 'en-US'].filter((item, index, list) => list.indexOf(item) === index).join(','));
  const available = ses.availableSpellCheckerLanguages;
  ses.setSpellCheckerLanguages(prefs.spellcheck.filter(lang => available.includes(lang)));
  ses.setSpellCheckerEnabled(prefs.spellcheck.length > 0);
}

const initialUrl = parseOpen(process.argv);
const queuedUrls: string[] = [];
let openLink: ((url: string) => Promise<unknown>) | null = null;

app.on('second-instance', (_event, args) => {
  const url = parseOpen(args);
  if (url && openLink) void openLink(url).catch(error => console.error('Open URL failed:', error.message));
  else if (url) queuedUrls.push(url);
});

if (!app.requestSingleInstanceLock()) app.exit(0);
else void start().catch(error => {
  console.error(`Sapifortis startup failed: ${(error as Error).message}`);
  app.exit(1);
});

async function start() {
  await app.whenReady();
  const root = app.getAppPath();
  const assets = path.join(root, 'assets');
  const native = app.isPackaged ? process.resourcesPath : path.join(root, '.cache', 'native');
  const translationRoot = app.isPackaged ? path.join(process.resourcesPath, 'translation') : path.join(root, '.cache', 'translation');
  const rendererDir = path.join(__dirname, 'renderer');
  const catalog = JSON.parse(await readFile(path.join(__dirname, 'locale-catalog.json'), 'utf8'));
  const installerLocale = app.isPackaged
    ? await readFile(path.join(process.resourcesPath, 'initial-locale.txt'), 'utf8').then(value => value.trim()).catch(() => '') : '';
  const requestedLocale = process.argv.find(arg => arg.startsWith('--locale='))?.slice('--locale='.length) ?? installerLocale;
  const initialLocale = coreLocales.includes(requestedLocale as typeof coreLocales[number]) ? requestedLocale : undefined;
  const bundledLocaleRoot = app.isPackaged ? path.join(process.resourcesPath, 'locale-packs') : undefined;
  const preferences = createPreferences(productRoot, assets, catalog, bundledLocaleRoot);
  const translation = createTranslation(translationRoot, productRoot, path.join(assets, 'languages', 'bergamot-artifacts.reference.json'));
  const notify = (sender: WebContents, channel: string, value: unknown) => {
    if (!sender.isDestroyed() && isBridgeChannel(channel)) sender.send(`sapifortis:event:${channel}`, value);
  };
  let platform: ReturnType<typeof createPlatform>;
  const services = createServices({
    dataRoot: productRoot, assetRoot: native,
    filterRulesPath: path.join(assets, 'reproducibility', 'sapifortis-network.reference.txt'),
    credentialLocale: async profileId => (await preferences.read(profileId)).locale ?? initialLocale ?? 'en-US',
    credentialConsent: createPasswordConsent(native),
    syncHost: {
      archive:{
        preferences:profile=>preferences.read(profile),
        sessions:profile=>platform.profileSessions(profile),
        restoreSessions:(profile,rows,apply)=>platform.restoreSessions(profile,rows,apply),
        inventory:profile=>platform.inventory(profile),
        async update(profile,values,old,guard){
          const prefs=await preferences.update(profile,values,false,current=>{
            guard();
            if(JSON.stringify(current)!==JSON.stringify(old))throw Error('changed');
          });
          for(const contents of webContents.getAllWebContents()){
            if(!platform.owns(contents))continue;
            const owner=platform.context(contents);
            if(owner.profileId!==profile||owner.privateMode)continue;
            syncSession(owner.session,prefs);
            setWindowCaptionTheme(owner.window,prefs.theme);
            setDialogLocale(owner.window,prefs.locale??'en-US');
            notify(contents,'prefs.state',prefs);
          }
        }
      },
      tabs: profile => platform.syncTabs(profile),
      zoom: profile => platform.zoomRows(profile),
      setZoom: (profile, previous, rows) => platform.setZoomRows(profile, previous, rows),
      theme: async profile => (await preferences.read(profile)).theme,
      async setTheme(profile, old, theme, guard) {
        const prefs = await preferences.update(profile, {theme}, false, current => {
          guard();
          if (current.theme !== old) throw Error('changed');
        });
        for (const contents of webContents.getAllWebContents()) {
          if (!platform.owns(contents)) continue;
          const target = platform.context(contents);
          if (!target.privateMode && target.profileId===profile) {
            setWindowCaptionTheme(target.window,prefs.theme);
            notify(contents,'prefs.state',prefs);
          }
        }
      },
    },
    notify(profile: string, channel: string, value: unknown, windowId?: number) {
      if (channel === 'ai.delta' && windowId === undefined) return;
      for (const contents of webContents.getAllWebContents()) {
        if (!platform.owns(contents)) continue;
        const context = platform.context(contents);
        if (channel.startsWith('ai.') && context.localAiRestricted) continue;
        if (context.profileId === profile && (windowId === undefined || context.window.id === windowId)) notify(contents, channel, value);
      }
    },
  });
  registerShell(session.defaultSession, rendererDir, assets);
  let assistant:Bilgeulak;
  let agent:AgentBridge;
  platform = createPlatform({
    onAgentBoundary: shell => {
      if (platform.owns(shell)) services.syncBoundary(platform.context(shell).profileId);
      assistant?.boundary(shell);
      agent?.disable(shell);
      if (platform.owns(shell)) services.releaseLocalAi(platform.context(shell).window.id);
    },
    dataRoot: productRoot, preloadPath: path.join(__dirname, 'preload.cjs'),
    dropPreloadPath: path.join(__dirname, 'html-drop.cjs'),
    credentialPreloadPath: path.join(__dirname, 'credential-events.cjs'),
    watchCredentials: services.watchCredentials,
    extensionPreloadPath: path.join(__dirname, 'extension-context-menu.cjs'), shellUrl, notify, hiddenTestWindow,
    locale: async profileId => (await preferences.read(profileId)).locale ?? initialLocale ?? 'en-US',
    onLastProfileWindow: services.closingProfile,
    onVisit: visit => services.recordVisit(visit),
    async initializeProfile(profileId, sourceProfileId) {
      const language = (await preferences.read(sourceProfileId)).locale;
      if (language) await preferences.update(profileId, { locale: language }, false);
    },
    shouldBlockRequest: (details, context) => services.shouldBlockRequest(details, context),
    configureSession(ses, context) {
      services.configureSession(ses, context);
      void preferences.read(context.profileId).then(prefs => syncSession(ses, prefs)).catch(error => console.error('Language setup:', error.message));
    },
    onDownload: (context, payload) => services.handle(context, 'downloads.add', payload),
    extensionLibrary: (context, method, args) => services.extensionLibrary(context, method, args),
  });

  const assistantRoot=bilgeulakRoot(native,productRoot);
  assistant = new Bilgeulak(platform, services, preferences, notify,
    createTranslation(translationRoot, assistantRoot, path.join(assets, 'languages', 'bergamot-artifacts.reference.json')),
    catalog.version, native, assistantRoot);
  agent=new AgentBridge({platform,preferences,services,assistant,fixture:hiddenTestWindow,
    changed(profile,prefs) {
      for (const shell of webContents.getAllWebContents()) {
        if (!platform.owns(shell)) continue;
        const context=platform.context(shell);
        if (context.profileId!==profile || context.privateMode) continue;
        setWindowCaptionTheme(context.window,prefs.theme);
        notify(shell,'prefs.state',prefs);
      }
    }},productRoot,path.join(app.isPackaged?process.resourcesPath:path.join(root,'.cache'),'agent','SapifortisMCP.exe'),
    (shell,state)=>notify(shell,'agent.state',state));

  ipcMain.handle('sapifortis:invoke', async (event, action: unknown, raw: unknown = {}) => {
    const sender = event.sender;
    if (!event.senderFrame || event.senderFrame !== sender.mainFrame || event.senderFrame.url !== shellUrl || !platform.owns(sender)) {
      throw new Error('This operation requires the active Sapifortis shell');
    }
    if (!isBridgeAction(action)) throw new Error('Unknown Sapifortis action');
    const payload = payloadObject(raw);
    const context = platform.context(sender);
    if (action.startsWith('ai.')) {
      // The renderer cancels pending work when entering an isolated tab.
      if (action === 'ai.stop' && context.localAiRestricted) {
        services.releaseLocalAi(context.window.id);
        return true;
      }
      if (context.localAiRestricted || (payload.profileId !== undefined && payload.profileId !== context.profileId)) {
        throw new Error('Open a regular tab in the active profile to use Local AI.');
      }
      const result = await services.handle(context, action, payload);
      const now = platform.context(sender);
      if (now.localAiRestricted || context.profileId !== now.profileId || context.session !== now.session)
        throw new Error('The active browser profile changed.');
      return result;
    }
    if (action.startsWith('bilgeulak.')) return assistant.local(sender,action,payload);
    const current = () => preferences.read(context.profileId);
    switch (action) {
      case 'agent.control': return agent.control(sender,payload);
      case 'widgets.read': return widgetData(context.profileId, payload);
      case 'runtime.info': return { versions: process.versions, arch: process.arch, platform: process.platform, version: app.getVersion() };
      case 'runtime.checkUpdates': return checkBrowserUpdates(app.getVersion());
      case 'runtime.openRelease': return shell.openExternal(releasePage);
      case 'system.signInOptions': return shell.openExternal('ms-settings:signinoptions');
      case 'system.defaultApps': return shell.openExternal('ms-settings:defaultapps');
      case 'prefs.read': {
        const saved = await current();
        setWindowCaptionTheme(context.window, saved.theme);
        setDialogLocale(context.window, saved.locale ?? initialLocale ?? 'en-US');
        if (context.privateMode && !saved.locale && context.localeProfileId) {
          const { locale } = await preferences.read(context.localeProfileId);
          if (locale) {
            const selected = await preferences.update(context.profileId, { locale }, true);
            setDialogLocale(context.window, locale);
            return { ...selected, initialLocale: locale };
          }
        }
        // The NSIS selection is already an explicit first-run choice.
        if (app.isPackaged && !saved.locale && initialLocale) {
          const selected = await preferences.update(context.profileId, { locale: initialLocale }, context.privateMode);
          return { ...selected, initialLocale };
        }
        return { ...saved, initialLocale };
      }
      case 'prefs.update': {
        if (payload.profileId !== undefined && payload.profileId !== context.profileId) {
          throw new Error('The browser profile changed. Try again in the active profile.');
        }
        const values = payloadObject(payload.values);
        const prefs = await preferences.update(context.profileId, values, context.privateMode);
        setWindowCaptionTheme(context.window, prefs.theme);
        syncSession(context.session, prefs);
        await platform.handle(sender, 'browser.sitePolicy', { search: prefs.searchEngine });
        for (const contents of webContents.getAllWebContents()) {
          if (platform.owns(contents) && platform.context(contents).profileId === context.profileId) {
            setDialogLocale(platform.context(contents).window, prefs.locale ?? initialLocale ?? 'en-US');
            setWindowCaptionTheme(platform.context(contents).window, prefs.theme);
            notify(contents, 'prefs.state', prefs);
          }
        }
        return prefs;
      }
      case 'library.suggestions': {
        if (context.privateMode || typeof payload.query !== 'string') return [];
        const prefs = await current();
        if (!platform.owns(sender) || platform.context(sender).profileId !== context.profileId || !prefs.addressSuggestions) return [];
        return services.addressSuggestions(context, payload.query, prefs.locale ?? initialLocale ?? 'en-US',
          prefs.suggestHistory && payload.source !== 'bookmark', prefs.suggestBookmarks && payload.source !== 'history');
      }
      case 'locale.list': return preferences.list();
      case 'locale.strings': return preferences.strings(payload.locale);
      case 'locale.install':
        if (context.privateMode) throw new Error('Open a regular window to install a display language');
        return preferences.install(payload.locale);
      case 'locale.remove':
        if (context.privateMode) throw new Error('Open a regular window to remove a display language');
        return preferences.remove(payload.locale, await current());
      case 'documents.openPdf': case 'documents.readPdf': case 'documents.closePdf':
      case 'documents.savePdf': case 'documents.writePdf': return pdfAction(sender, context.profileId, action, payload);
      case 'documents.pdfDirty': return setPdfDirty(context.window, payload.dirty === true, payload.locale);
      case 'documents.reader': return platform.handle(sender, 'browser.reader', payload);
      case 'research.workspace': {
        const state = await platform.handle(sender, 'browser.state', {}) as ResearchBrowserSnapshot;
        const current = platform.context(sender);
        if (context.privateMode || current.privateMode || context.profileId !== current.profileId ||
            context.session !== current.session || state.tabs.find(tab => tab.id === state.activeId)?.isolated) {
          throw new Error('Open a regular tab to use the research workspace.');
        }
        return services.handle(context, action, payload, () => platform.context(sender), state);
      }
      case 'translation.status': return translation.status();
      case 'translation.translate': return translation.translate(payload);
      case 'translation.install':
        if (context.privateMode) throw new Error('Open a regular window to install a translation pack');
        return translation.install(payload);
      case 'translation.remove':
        if (context.privateMode) throw new Error('Open a regular window to remove a translation pack');
        return translation.remove(payload);
      default:
        if (action.startsWith('browser.') || action.startsWith('extensions.')) return platform.handle(sender, action, payload);
        if (action.startsWith('credentials.') || action.startsWith('library.') || action.startsWith('sync.')) {
          return services.handle(context, action, payload, () => platform.context(sender));
        }
        return services.handle(context, action, payload);
    }
  });

  // Destroying the last window during disposal also emits window-all-closed.
  let quitting = false;
  let flushing = false;
  app.on('before-quit', event => {
    if (quitting) return;
    if (flushing) { event.preventDefault(); return; }
    if (!confirmPdfQuit(() => app.quit())) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    flushing = true;
    agent.disable();
    ipcMain.removeHandler('sapifortis:invoke');
    void services.flushLocal().finally(() => {
      quitting = true;
      assistant.dispose();
      translation.dispose();
      platform.dispose();
      services.dispose();
      app.quit();
    });
  });
  app.on('window-all-closed', () => { if (!quitting) app.quit(); });
  if (temporary && path.dirname(productRoot) === tempParent && path.basename(productRoot).startsWith('sapifortis-run-')) {
    app.on('will-quit', () => { void rm(productRoot, { recursive: true, force: true, maxRetries: 2 }); });
  }
  await platform.openWindow({ url: initialUrl });
  openLink = link => platform.openWindow({ url: link, reuse: true });
  for (const link of queuedUrls) void openLink(link).catch(error => console.error('Open URL failed:', error.message));
}
