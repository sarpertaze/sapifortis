const { app, BrowserWindow, nativeImage, session, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const configFile = process.argv.find(value => value.startsWith('--acrobat-test-config='))?.slice(22);
if (!configFile) throw new Error('This app is only the isolated Acrobat test runtime.');
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const root = path.dirname(configFile);
const userData = path.join(root, 'profile');
const marker = 'sapifortis-acrobat-';
if (!path.basename(root).startsWith(marker)) throw new Error('Acrobat fixture requires its private scratch directory.');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
app.setPath('sessionData', userData);
app.enableSandbox();

const events = [];
const safe = value => {
  try {
    const url = new URL(value);
    // Preserve only path components. The fixture strips tokens and queries from all raw evidence.
    return (url.host ? url.protocol + '//' + url.host : url.protocol) + url.pathname.slice(0, 350);
  } catch { return ''; }
};
const extensionOrigin = 'chrome-extension://' + config.extensionId;
const fixtureOrigin = new URL(config.fixtureUrl).origin;
let windows, profile, extension, scope = 'localhost-only', poll;

function record(type, data = {}) {
  if (events.length < 700) events.push({ type, millisecond: Date.now(), ...data });
}

function state() {
  return {
    versions: process.versions,
    platform: process.platform,
    arch: process.arch,
    testUsesPlugins: true,
    enabledFeatures: app.commandLine.getSwitchValue('enable-features'),
    scope,
    extension,
    windows: BrowserWindow.getAllWindows().map(window => ({
      visible: window.isVisible(), title: window.getTitle(),
      url: safe(window.webContents.getURL()), id: window.webContents.id,
    })),
    targets: webContents.getAllWebContents().slice(0, 20).map(contents => ({
      type: contents.getType(), url: safe(contents.getURL()), id: contents.id,
    })),
    events,
  };
}

function watch(contents) {
  contents.on('did-start-navigation', details =>
    record('navigation-start', { contents: contents.id, url: safe(details.url),
      sameDocument: details.isSameDocument, isMainFrame: details.isMainFrame }));
  contents.on('did-frame-finish-load', (_event, isMainFrame) =>
    record('frame-load', { contents: contents.id, url: safe(contents.getURL()), isMainFrame }));
  contents.on('did-fail-load', (_event, errorCode, description, url, isMainFrame) =>
    record('navigation-error', { contents: contents.id, errorCode, description, url: safe(url), isMainFrame }));
  contents.on('console-message', details => {
    if (details.level === 'error' || details.level === 'warning') {
      record('page-console', { contents: contents.id, level: details.level, source: safe(details.sourceId),
        message: String(details.message).replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gu, '$1').slice(0, 320) });
    }
  });
  contents.setWindowOpenHandler(details => {
    const url = safe(details.url);
    const allowed = details.url.startsWith(extensionOrigin + '/') || url.startsWith(fixtureOrigin + '/');
    record('window-open', { contents: contents.id, url, allowed });
    return allowed ? { action: 'allow', overrideBrowserWindowOptions: {
      show: false, webPreferences: { session: profile, sandbox: true, contextIsolation: true,
        nodeIntegration: false, plugins: true, offscreen: true, backgroundThrottling: false },
    } } : { action: 'deny' };
  });
}

async function command(request) {
  if (request.type === 'state') return state();
  if (request.type === 'fixture-colors') {
    if (typeof request.png !== 'string' || request.png.length > 8_000_000 || !Array.isArray(config.fixtureColors)) {
      throw new Error('Invalid fixture raster.');
    }
    const image = nativeImage.createFromBuffer(Buffer.from(request.png, 'base64'));
    const { width, height } = image.getSize();
    if (!width || !height || width * height > 8_000_000) throw new Error('Unexpected fixture raster size.');
    const pixels = image.toBitmap();
    const matches = config.fixtureColors.map(rgb => ({ rgb, count: 0, first: null }));
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (pixels[offset + 3] !== 255) continue;
      for (const match of matches) {
        const [red, green, blue] = match.rgb;
        if (pixels[offset] !== blue || pixels[offset + 1] !== green || pixels[offset + 2] !== red) continue;
        match.count++;
        const pixel = offset / 4;
        match.first ??= [pixel % width, Math.floor(pixel / width)];
      }
    }
    return { width, height, matches };
  }
  if (request.type === 'navigate') {
    const target = new URL(request.url);
    if (target.origin !== fixtureOrigin && !target.href.startsWith(extensionOrigin + '/')) {
      throw new Error('Navigation is limited to the fixture and the tested publisher.');
    }
    const destination = windows[request.window ?? 'primary'];
    if (!destination || destination.isDestroyed()) throw new Error('The requested fixture window is unavailable.');
    // Let the parent observe the actual navigation while it occurs, including a pending PDF renderer.
    void destination.loadURL(target.href).catch(error => record('navigation-promise', {
      contents: destination.webContents.id, error: String(error.message).split('(')[0].slice(0, 130),
    }));
    return true;
  }
  if (request.type === 'adobe-load') {
    if (!config.extensionPath || extension) throw new Error('Exactly one Adobe extension load is permitted.');
    extension = { state: 'loading' };
    try {
      const loaded = await profile.extensions.loadExtension(config.extensionPath, { allowFileAccess: false });
      const active = profile.extensions.getExtension(config.extensionId);
      extension = {
        state: 'loaded', id: loaded.id, version: loaded.version, name: loaded.name,
        origin: String(loaded.url), activeId: active?.id, activeVersion: active?.version,
      };
      if (loaded.id !== config.extensionId || active?.id !== config.extensionId) throw new Error('The runtime identity differs from signed Adobe.');
      return extension;
    } catch (error) {
      extension = { state: 'failed', reason: error.message };
      throw error;
    }
  }
  if (request.type === 'asset-mode') {
    if (!extension || extension.state !== 'loaded' || scope !== 'localhost-only' || !config.allowedAssets.length) {
      throw new Error('The exact public asset comparison is unavailable.');
    }
    const allowed = new Set(config.allowedAssets);
    profile.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      if (details.url.startsWith(fixtureOrigin + '/')) { callback({}); return; }
      const accepted = allowed.has(details.url) && ['GET', 'HEAD'].includes(details.method);
      record('public-asset', { url: safe(details.url), method: details.method, accepted });
      callback({ cancel: !accepted });
    });
    profile.webRequest.onBeforeSendHeaders({ urls: config.allowedAssets }, (details, callback) => {
      const requestHeaders = Object.fromEntries(Object.entries(details.requestHeaders).filter(([name]) =>
        !/^(cookie|authorization|proxy-authorization|referer)$/iu.test(name)));
      callback({ requestHeaders });
    });
    await profile.setProxy({ mode: 'direct' });
    scope = 'exact-public-read-assets';
    return state().scope;
  }
  if (request.type === 'close') {
    setTimeout(() => app.quit(), 70);
    return true;
  }
  throw new Error('Unsupported Acrobat fixture command.');
}

async function start() {
  await app.whenReady();
  profile = session.fromPartition('persist:sapifortis-acrobat-fixture', { cache: false });
  await profile.setProxy({
    mode: 'fixed_servers', proxyRules: config.rejectionProxy, proxyBypassRules: '127.0.0.1;localhost;[::1]',
  });
  profile.setPermissionCheckHandler(() => false);
  profile.setPermissionRequestHandler((_requester, permission, callback) => {
    record('additional-site-permission-denied', { permission });
    callback(false);
  });
  profile.on('will-download', (event, item) => {
    record('download-prevented', { url: safe(item.getURL()) });
    event.preventDefault();
  });
  profile.extensions.on('extension-loaded', (_event, value) =>
    record('extension-loaded', { id: value.id, version: value.version }));
  profile.extensions.on('extension-ready', (_event, value) =>
    record('extension-ready', { id: value.id, version: value.version }));
  app.on('web-contents-created', (_event, contents) => watch(contents));
  const create = () => new BrowserWindow({
    show: false, width: 920, height: 730, webPreferences: {
      session: profile, plugins: true, sandbox: true, contextIsolation: true,
      nodeIntegration: false, offscreen: true, backgroundThrottling: false,
    },
  });
  windows = { primary: create() };
  fs.writeFileSync(path.join(root, 'ready.json'), JSON.stringify(state()));
  let sequence = 1;
  let processing = false;
  poll = setInterval(async () => {
    if (processing) return;
    const commandPath = path.join(root, 'command-' + sequence + '.json');
    if (!fs.existsSync(commandPath)) return;
    processing = true;
    let output;
    try { output = { ok: true, result: await command(JSON.parse(fs.readFileSync(commandPath, 'utf8'))) }; }
    catch (error) { output = { ok: false, reason: String(error.message).slice(0, 600) }; }
    const replyPath = path.join(root, 'reply-' + sequence + '.json');
    const temporary = replyPath + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(output));
    fs.renameSync(temporary, replyPath);
    sequence++;
    processing = false;
  }, 35);
  setTimeout(() => app.quit(), 115_000).unref();
}

app.on('before-quit', () => {
  clearInterval(poll);
  if (extension?.activeId === config.extensionId) profile.extensions.removeExtension(config.extensionId);
});
void start().catch(error => {
  fs.writeFileSync(path.join(root, 'fatal.txt'), String(error.stack ?? error));
  app.exit(1);
});
