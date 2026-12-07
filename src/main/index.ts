import { mkdirSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, dialog, Menu } from 'electron';
import { registerChromeScheme } from './chrome-protocol';
import { Desktop } from './desktop';
import { webUrl } from './policy';

app.setName('Sapifortis Browser');
registerChromeScheme();

if (process.platform === 'win32') {
  const features = app.commandLine.getSwitchValue('enable-features').split(',').filter(Boolean);
  // Bound reusable decoded resources and let idle background renderers reclaim their caches sooner.
  const memoryFeatures = {
    MemoryCacheStrongReference: 'memory_cache_strong_ref_total_size_threshold/6291456/memory_cache_strong_ref_resource_size_threshold/1048576',
    MemoryPurgeInBackground: 'memory_purge_background_min_delay/15s/memory_purge_background_max_delay/30s',
  };
  for (const [feature, parameters] of Object.entries(memoryFeatures)) {
    if (!features.some((configured) => configured.split(/[:<]/, 1)[0] === feature)) features.push(`${feature}:${parameters}`);
  }
  app.commandLine.appendSwitch('enable-features', features.join(','));
}

const generatedProfile = process.argv.includes('--temporary-profile');
const temp = path.resolve(os.tmpdir());
const testValue = !app.isPackaged ? process.env.SAPIFORTIS_TEST_PROFILE : undefined;
const testPath = testValue ? path.resolve(testValue) : undefined;
const ownedTestPath = testPath && path.dirname(testPath).toLowerCase() === temp.toLowerCase() &&
  /^sapifortis-(test|benchmark)-[a-zA-Z0-9-]+$/.test(path.basename(testPath)) ? testPath : undefined;
const directory = ownedTestPath ?? (generatedProfile ? mkdtempSync(path.join(temp, 'sapifortis-temporary-')) :
  path.join(process.env.LOCALAPPDATA || app.getPath('appData'), app.isPackaged ? 'Sapifortis' : 'Sapifortis Dev'));
const chromium = path.join(directory, 'Chromium');
mkdirSync(chromium, { recursive: true });
app.setPath('userData', directory);
app.setPath('sessionData', chromium);

function startupUrl(args: string[]): string | null {
  const argument = args.find((entry) => entry.startsWith('--open='));
  return argument ? webUrl(argument.slice('--open='.length)) : null;
}

let desktop: Desktop | undefined;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!desktop) return;
    const window = desktop.primary ?? desktop.createWindow();
    if (window.win.isMinimized()) window.win.restore();
    window.win.focus();
    const target = startupUrl(argv);
    if (target) window.open(target);
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (attach) => attach.preventDefault());
  });
  app.on('certificate-error', (event, _contents, _url, _error, _certificate, callback) => {
    event.preventDefault();
    callback(false);
  });
  app.on('select-client-certificate', (event, _contents, _url, _certificates, callback) => {
    event.preventDefault();
    callback();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    desktop?.close();
  });
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    desktop = new Desktop(directory, app.getAppPath());
    const window = desktop.createWindow();
    const target = startupUrl(process.argv);
    if (target) window.open(target);
    if (app.isPackaged && !generatedProfile) desktop.releases.start();
  }).catch((error: unknown) => {
    console.error('Sapifortis startup failed', error instanceof Error ? error.name : 'Error');
    if (!ownedTestPath && !generatedProfile) dialog.showErrorBox('Sapifortis Browser', 'The local browser profile could not be opened.');
    app.exit(1);
  });
}
