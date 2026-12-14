import type { ExtensionManifest } from './extension-manifest';

const stockElectron = '45.7.0';
const stockChromium = '156.0.8078.129';
const sourceFileLimit = 160;
const sourceFileBytes = 4 * 1024 * 1024;
const sourceBudget = 8 * 1024 * 1024;
const observationLimit = 240;

export type CompatibilityAdapter = 'contextMenus' | 'tabs' | 'sidePanel' | 'debugger' | 'history' | 'bookmarks' |
  'windows' | 'webNavigation' | 'downloads' | 'commands' | 'identity' | 'nativeMessaging' | 'mimeHandler' | 'permissions' | 'offscreen';

export interface CompatibilityTarget {
  electron?: string;
  chromium?: string;
  privateMode?: boolean;
  adapters?: readonly CompatibilityAdapter[];
  siteAccess?: 'all-sites' | 'off' | 'restricted';
}

export type CompatibilityStatus = 'stock-documented' | 'adapter-partial' | 'native-required' | 'profile-restricted' | 'unknown';
export interface CompatibilityRequirement {
  id: string;
  kind: 'api-permission' | 'host' | 'content-script' | 'external' | 'declaration' | 'api-call';
  scope: 'required' | 'optional' | 'declared' | 'observed';
  status: CompatibilityStatus;
  evidence: 'manifest' | 'source';
  basis: 'electron-docs' | 'sapifortis-adapter' | 'runtime-requirement' | 'profile-policy' | 'unverified';
  note?: string;
}

type Assessment = Pick<CompatibilityRequirement, 'status' | 'basis' | 'note'>;
type Target = Required<CompatibilityTarget>;

const unverified: Assessment = { status: 'unknown', basis: 'unverified' };
const stock = (note?: string): Assessment => ({ status: 'stock-documented', basis: 'electron-docs', ...(note ? { note } : {}) });
const native = (note: string): Assessment => ({ status: 'native-required', basis: 'runtime-requirement', note });
const adapted = (note: string): Assessment => ({ status: 'adapter-partial', basis: 'sapifortis-adapter', note });

// Scope of the official Electron 45.7.0 extension document, not a claim about a package's observed behavior.
const stockMethods: Record<string, readonly string[]> = {
  extension: ['lastError', 'getURL', 'getBackgroundPage'],
  management: ['getAll', 'get', 'getSelf', 'getPermissionWarningsById', 'getPermissionWarningsByManifest', 'onEnabled', 'onDisabled'],
  runtime: ['lastError', 'id', 'getBackgroundPage', 'getManifest', 'getPlatformInfo', 'getURL', 'connect', 'sendMessage',
    'reload', 'onStartup', 'onInstalled', 'onSuspend', 'onSuspendCanceled', 'onConnect', 'onMessage'],
  storage: ['local.get', 'local.set', 'local.remove', 'local.clear', 'local.getBytesInUse', 'sync.get', 'sync.set', 'sync.remove',
    'sync.clear', 'sync.getBytesInUse', 'managed.get', 'managed.getBytesInUse'],
  tabs: ['sendMessage', 'reload', 'executeScript', 'query', 'update'],
  scripting: ['executeScript', 'insertCSS', 'removeCSS', 'registerContentScripts', 'updateContentScripts',
    'getRegisteredContentScripts', 'unregisterContentScripts'],
  webRequest: ['onBeforeRequest', 'onBeforeSendHeaders', 'onSendHeaders', 'onHeadersReceived', 'onAuthRequired',
    'onBeforeRedirect', 'onResponseStarted', 'onCompleted', 'onErrorOccurred', 'handlerBehaviorChanged'],
  system: ['storage.getInfo', 'storage.ejectDevice', 'storage.getAvailableCapacity', 'storage.onAttached', 'storage.onDetached'],
  devtools: ['inspectedWindow.eval', 'inspectedWindow.reload', 'inspectedWindow.getResources', 'inspectedWindow.onResourceAdded',
    'inspectedWindow.onResourceContentCommitted', 'network.getHAR', 'network.onNavigated', 'network.onRequestFinished',
    'panels.create', 'panels.openResource', 'panels.setOpenResourceHandler', 'panels.elements.createSidebarPane',
    'panels.elements.onSelectionChanged', 'panels.sources.createSidebarPane', 'panels.sources.onSelectionChanged'],
};
const stockNotes: Record<string, string> = {
  content_scripts: 'Electron documents content script support. Frame, world and matching semantics still need a runtime check.',
  storage: 'Electron documents local storage, local-only sync and empty read-only managed storage. Session storage is not documented.',
  tabs: 'Electron documents a limited set of tab methods. This does not establish broader tab access and lifecycle behavior.',
  'tabs.query': 'Electron documents only url, title, audible, active and muted query properties.',
  'tabs.update': 'Electron documents only url and muted update properties.',
  'runtime.onInstalled': 'Documented Electron event. Delivery for a particular installation path must be verified separately.',
  'storage.sync': 'Electron stores this locally. Data is not synchronized across devices.',
  'storage.managed': 'Electron documents this area as read-only and always empty.',
  webRequest: 'Electron application handlers can take precedence over extension handlers.',
};
const stockPermissions = new Set(['management', 'storage', 'tabs', 'scripting', 'webRequest', 'system.storage']);

const adapterMethods: Partial<Record<CompatibilityAdapter, readonly string[]>> = {
  contextMenus: ['create', 'update', 'remove', 'removeAll', 'onClicked'],
  tabs: ['getCurrent', 'create', 'get', 'query'],
  sidePanel: ['open', 'close', 'getOptions', 'setOptions', 'getPanelBehavior', 'setPanelBehavior', 'onOpened', 'onClosed'],
  debugger: ['attach', 'detach', 'getTargets', 'sendCommand', 'onEvent', 'onDetach'],
  history: ['search'],
  bookmarks: ['get', 'getTree'],
  commands: ['onCommand'],
  windows: ['get', 'getAll', 'getCurrent', 'onFocusChanged'],
  webNavigation: ['getFrame', 'getAllFrames', 'onCommitted', 'onCompleted', 'onCreatedNavigationTarget'],
  downloads: ['onCreated', 'onChanged'],
};
const adapterNotes: Record<CompatibilityAdapter, string> = {
  contextMenus: 'Sapifortis provides a scoped page-menu adapter for approved extensions in regular profiles.',
  tabs: 'Sapifortis provides scoped tab lookup and limits new tab creation to user-authorized actions.',
  sidePanel: 'Sapifortis provides its own scoped browser-side panel and supported operations.',
  debugger: 'Sapifortis requires approval for inspection or interactive control of the selected tab and limits available commands.',
  history: 'Sapifortis provides read-only history search for the approved regular profile.',
  bookmarks: 'Sapifortis provides read-only bookmark lookup and trees for the approved regular profile.',
  commands: 'An approved extension command can be run in the Extension Manager on an active web tab.',
  windows: 'Sapifortis exposes its own regular-profile window lookup and focus events.',
  webNavigation: 'Sapifortis exposes selected frame queries and navigation events for scoped web tabs.',
  downloads: 'Sapifortis exposes selected events from real downloads in the approved regular profile.',
  identity: 'A configured identity adapter does not establish provider or account compatibility.',
  nativeMessaging: 'A configured adapter still requires an approved publisher-compatible native host.',
  mimeHandler: 'A configured adapter still requires verification of the exact document stream and viewer.',
  permissions: 'A configured permission adapter still requires effective grant and revoke verification.',
  offscreen: 'An available adapter does not establish offscreen document and worker lifecycle compatibility.',
};
const adapterMethodNotes: Record<string, string> = {
  'tabs.get': 'Sapifortis resolves loaded browser-owned tabs in the calling extension’s regular profile.',
  'tabs.query': 'Sapifortis queries loaded browser-owned tabs in the calling extension’s regular profile, including supported window and focus filters.',
};
const nativeRequirements: Record<string, string> = {
  nativeMessaging: 'Requires a browser native-messaging implementation and a separately registered, authorized native host.',
  identity: 'Requires a browser identity implementation and the provider’s supported authorization flow.',
  mimeHandler: 'Requires original response-stream routing for the declared MIME type. Viewer reachability alone cannot establish it.',
  mimeHandlerPrivate: 'Requires a compatible browser-internal stream handler. This is not covered by the public Electron contract.',
  permissions: 'Chrome’s optional permission requests depend on native grants, withholding and revocation.',
  activeTab: 'Requires a user-gesture grant scoped to the tab and document. Declaring the permission does not show enforcement.',
  declarativeNetRequest: 'Requires browser-managed declarative network rules. Electron’s webRequest API is a separate facility.',
  declarativeNetRequestWithHostAccess: 'Requires browser-managed declarative network rules and matching host grants.',
  declarativeNetRequestFeedback: 'Requires browser-managed declarative network rules and supported rule observation.',
  'downloads.open': 'Opening a downloaded file requires an authorized file action with browser and operating-system checks.',
  'runtime.connectNative': 'Requires a browser native-messaging implementation and a separately registered, authorized native host.',
  'runtime.sendNativeMessage': 'Requires a browser native-messaging implementation and a separately registered, authorized native host.',
  'runtime.onConnectNative': 'Requires a browser native-messaging implementation and a separately registered, authorized native host.',
};

function assessment(id: string, target: Target, permission = false): Assessment {
  const [namespace, ...tail] = id.split('.');
  const method = tail.join('.');
  const adapterNamespace = namespace === 'runtime' && /Native$/u.test(method) ? 'nativeMessaging' : namespace;
  const adapter = adapterNamespace as CompatibilityAdapter;
  if (Object.hasOwn(adapterNotes, adapter) && target.adapters.includes(adapter) && (!method || adapterMethods[adapter]?.includes(method) ||
    (adapter === 'nativeMessaging' && Object.hasOwn(nativeRequirements, id)))) return adapted(adapterMethodNotes[id] ?? adapterNotes[adapter]);
  if (target.electron === stockElectron) {
    const methods = Object.hasOwn(stockMethods, namespace) ? stockMethods[namespace] : undefined;
    if (methods?.includes(method) || (permission && stockPermissions.has(id))) {
      const key = id.startsWith('storage.sync.') ? 'storage.sync' : id.startsWith('storage.managed.') ? 'storage.managed' : id;
      return stock(stockNotes[key] ?? stockNotes[namespace]);
    }
  }
  const note = Object.hasOwn(nativeRequirements, id) ? nativeRequirements[id] :
    Object.hasOwn(nativeRequirements, namespace) ? nativeRequirements[namespace] : undefined;
  return note ? native(note) : unverified;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function boundedText(value: unknown, limit = 1024) {
  return typeof value === 'string' && value.length <= limit && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value) ? value : undefined;
}

function textList(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.slice(0, 128).map((entry) => boundedText(entry)).filter((entry): entry is string => entry !== undefined))] : [];
}

function archiveManifest(files: ReadonlyMap<string, Buffer> | undefined) {
  const manifest = files?.get('manifest.json');
  if (!manifest || manifest.length > 128 * 1024) return {};
  try { return record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest))); }
  catch { return {}; }
}

function matchesMinimum(minimum: string | null, chromium: string) {
  const components = (value: string) => /^\d{1,7}(?:\.\d{1,7}){0,3}$/u.test(value) ? value.split('.').map(Number) : undefined;
  const requested = minimum && components(minimum);
  const running = components(chromium);
  if (!requested || !running) return null;
  for (let index = 0; index < 4; index++) {
    const difference = (running[index] ?? 0) - (requested[index] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

function scriptDeclarations(manifest: ExtensionManifest, raw: Record<string, unknown>) {
  const expanded = Array.isArray(raw.content_scripts) ? raw.content_scripts : [];
  return manifest.contentScripts.map((script, index) => {
    const details = record(expanded[index]);
    return { ...script, matches: [...script.matches], excludes: [...script.excludes],
      includeGlobs: textList(details.include_globs), excludeGlobs: textList(details.exclude_globs),
      runAt: boundedText(details.run_at, 40) ?? 'document_idle', matchAboutBlank: details.match_about_blank === true,
      matchOriginAsFallback: details.match_origin_as_fallback === true };
  });
}

function relevantDeclarations(manifest: ExtensionManifest, raw: Record<string, unknown>) {
  const background = record(raw.background);
  const resources = Array.isArray(raw.web_accessible_resources) ? raw.web_accessible_resources : [];
  const entries = (value: unknown, length: number) => Array.isArray(value) ? value.slice(0, length).map(record) : [];
  return {
    readable: Object.keys(raw).length > 0,
    keys: Object.keys(raw).map((key) => boundedText(key, 128)).filter((key): key is string => Boolean(key)).sort().slice(0, 256),
    background: { serviceWorker: boundedText(background.service_worker) ?? null, page: boundedText(background.page) ?? null,
      scripts: textList(background.scripts), type: boundedText(background.type, 32) ?? null,
      persistent: typeof background.persistent === 'boolean' ? background.persistent : null },
    action: Object.hasOwn(raw, 'action') || Object.hasOwn(raw, 'browser_action') || Object.hasOwn(raw, 'page_action'),
    surfaces: { ...manifest.surface },
    incognito: boundedText(raw.incognito, 32) ?? null,
    oauthScopes: textList(record(raw.oauth2).scopes),
    overrideKeys: [...new Set([...Object.keys(record(raw.chrome_url_overrides)), ...Object.keys(record(raw.chrome_settings_overrides))])]
      .filter((key) => boundedText(key, 128)).sort(),
    declarativeRules: entries(record(raw.declarative_net_request).rule_resources, 128).map((entry) => ({ id: boundedText(entry.id, 128) ?? null,
      enabled: entry.enabled === true })),
    mimeHandlers: Object.entries(record(raw.mime_types_handler)).slice(0, 128).filter(([mime]) => boundedText(mime, 128))
      .sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0).map(([mime, value]) => {
        const handler = record(value);
        return { mime, handlerUrl: boundedText(handler.handler_url) ?? null, canEmbed: handler.can_embed === true };
      }),
    webAccessibleResources: manifest.manifestVersion === 2 && resources.length ?
      [{ matches: ['<all_urls>'], extensionIds: [], dynamic: false, resourceCount: textList(resources).length }] :
      entries(resources, 128).map((entry) => ({ matches: textList(entry.matches), extensionIds: textList(entry.extension_ids),
        dynamic: entry.use_dynamic_url === true, resourceCount: textList(entry.resources).length })),
  };
}

function afterQuoted(source: string, start: number, quote: string) {
  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];
    if (char === '\\') index++;
    else if (char === quote) return index + 1;
  }
  return source.length;
}

function afterLine(source: string, start: number) {
  const match = /[\r\n\u2028\u2029]/u.exec(source.slice(start));
  return match ? start + match.index : source.length;
}

function afterSlash(source: string, start: number) {
  if (source[start + 1] === '/') return afterLine(source, start + 2);
  if (source[start + 1] === '*') {
    const end = source.indexOf('*/', start + 2);
    return end < 0 ? source.length : end + 2;
  }
  // If a slash-delimited literal is plausible, skip it. Ambiguous divisions can hide observations.
  let inClass = false;
  let ambiguous = false;
  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];
    if (char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029') return ambiguous ? index : start;
    if (char === '\\') { ambiguous ||= source[index + 1] === '/'; index++; }
    else if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) return index + 1;
    else if (char === '/') ambiguous = true;
  }
  return ambiguous ? source.length : start;
}

function afterTemplate(source: string, start: number, depth = 0) {
  if (depth >= 32) return source.length;
  let braces = 0;
  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];
    if (char === '\\') { index++; continue; }
    if (braces === 0) {
      if (char === '`') return index + 1;
      if (char === '$' && source[index + 1] === '{') { braces++; index++; }
      continue;
    }
    if (char === '{') braces++;
    else if (char === '}') braces--;
    else if (char === '"' || char === "'") index = afterQuoted(source, index, char) - 1;
    else if (char === '`') index = afterTemplate(source, index, depth + 1) - 1;
    else if (char === '/') {
      const end = afterSlash(source, index);
      if (end > index) index = end - 1;
    }
  }
  return source.length;
}

function executableText(source: string) {
  const fragments: string[] = [];
  let from = 0;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    let end = index;
    let marker = ' ';
    if (char === '"' || char === "'") { end = afterQuoted(source, index, char); marker = ' 0 '; }
    else if (char === '`') { end = afterTemplate(source, index); marker = ' 0 '; }
    else if (char === '/') {
      end = afterSlash(source, index);
      if (source[index + 1] !== '/' && source[index + 1] !== '*') marker = ' 0 ';
    }
    if (index === 0 && char === '#' && source[1] === '!') end = afterLine(source, 2);
    if (end <= index) continue;
    fragments.push(source.slice(from, index), marker);
    from = end;
    index = end - 1;
  }
  return fragments.length ? fragments.join('') + source.slice(from) : source;
}

function sourceObservations(files: ReadonlyMap<string, Buffer> | undefined, first: readonly string[]) {
  const scan = { available: Boolean(files), filesScanned: 0, filesSkipped: 0, bytesScanned: 0, truncated: false };
  const observations = new Map<string, { id: string; files: string[]; count: number }>();
  if (!files) return { scan, observations: [] };
  const prioritized = new Set(first);
  const names = [...files.keys()].filter((name) => /\.[cm]?js$/iu.test(name)).sort();
  names.sort((a, b) => Number(prioritized.has(b)) - Number(prioritized.has(a)));
  const pattern = /(?<![\w$])(?:(?:window|self|globalThis)\s*(?:\?\.|\.)\s*)?(?:chrome|browser)((?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*){2,5})\s*(?:\?\.\s*)?\(/gu;
  for (const name of names) {
    const bytes = files.get(name)!;
    if (scan.filesScanned >= sourceFileLimit || bytes.length > sourceFileBytes || scan.bytesScanned + bytes.length > sourceBudget) {
      scan.filesSkipped++;
      continue;
    }
    let source: string;
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { scan.filesSkipped++; continue; }
    scan.filesScanned++;
    scan.bytesScanned += bytes.length;
    const code = executableText(source);
    for (const match of code.matchAll(pattern)) {
      let before = match.index - 1;
      while (before >= 0 && /\s/u.test(code[before])) before--;
      if (code[before] === '.') continue;
      const path = match[1].match(/[A-Za-z_$][\w$]*/gu)!;
      if (path.length >= 3 && /^(?:addListener|removeListener|hasListener|hasListeners)$/u.test(path.at(-1)!)) path.pop();
      const id = path.join('.');
      if (id.length > 180) continue;
      let entry = observations.get(id);
      if (!entry) {
        if (observations.size >= observationLimit) { scan.truncated = true; continue; }
        observations.set(id, entry = { id, files: [], count: 0 });
      }
      entry.count++;
      if (entry.files.length < 4 && !entry.files.includes(name)) entry.files.push(name);
    }
  }
  scan.truncated ||= scan.filesSkipped > 0;
  return { scan, observations: [...observations.keys()].sort().map((id) => observations.get(id)!) };
}

export type ExtensionCompatibilityReport = ReturnType<typeof analyzeExtensionCompatibility>;

export function analyzeExtensionCompatibility(manifest: ExtensionManifest, files: ReadonlyMap<string, Buffer> | undefined,
  targetConfig: CompatibilityTarget = {}) {
  const target: Target = { electron: targetConfig.electron ?? stockElectron, chromium: targetConfig.chromium ?? stockChromium,
    privateMode: targetConfig.privateMode === true, siteAccess: targetConfig.siteAccess ?? 'all-sites',
    adapters: [...new Set(targetConfig.adapters ?? [])].sort() };
  const raw = archiveManifest(files);
  const minimumChromeVersion = boundedText(raw.minimum_chrome_version, 40) ?? null;
  const contentScripts = scriptDeclarations(manifest, raw);
  const declaredExternal = record(raw.externally_connectable);
  const external = { declared: Object.hasOwn(raw, 'externally_connectable') || manifest.external.length > 0,
    matches: Object.hasOwn(raw, 'externally_connectable') ? textList(declaredExternal.matches) : manifest.external.filter((item) => item.includes('://')),
    ids: Object.hasOwn(raw, 'externally_connectable') ? textList(declaredExternal.ids) : manifest.external.filter((item) => !item.includes('://')),
    acceptsTlsChannelId: declaredExternal.accepts_tls_channel_id === true };
  const declarations = relevantDeclarations(manifest, raw);
  const permissions = { required: [...manifest.permissions], optional: [...manifest.optionalPermissions],
    requiredHosts: [...manifest.hostPermissions], optionalHosts: [...manifest.optionalHosts] };
  const contentEntrypoints = Array.isArray(raw.content_scripts) ? raw.content_scripts.slice(0, 64).flatMap((entry) => textList(record(entry).js)) : [];
  const { scan, observations } = sourceObservations(files, [declarations.background.serviceWorker ?? '',
    ...declarations.background.scripts, ...contentEntrypoints]);
  const requirements: CompatibilityRequirement[] = [];
  const add = (id: string, kind: CompatibilityRequirement['kind'], scope: CompatibilityRequirement['scope'], rating: Assessment) => {
    const profileLimits = target.privateMode || target.siteAccess === 'off' || (target.siteAccess === 'restricted' &&
      (kind === 'host' || kind === 'content-script'));
    const available = profileLimits ? { status: 'profile-restricted', basis: 'profile-policy',
      note: 'The requested capability is off or constrained in this profile.' } as const : rating;
    requirements.push({ id, kind, scope, evidence: scope === 'observed' ? 'source' : 'manifest', ...available });
  };
  for (const scope of ['required', 'optional'] as const) {
    for (const id of permissions[scope]) add(id, 'api-permission', scope, assessment(id, target, true));
    for (const id of permissions[scope === 'required' ? 'requiredHosts' : 'optionalHosts']) {
      const rating = scope === 'optional' ? assessment('permissions', target) : target.electron === stockElectron ?
        stock('Electron documents host permission declarations. This does not prove an effective per-site grant.') : unverified;
      add(id, 'host', scope, rating);
    }
  }
  for (const [index] of contentScripts.entries()) add(`content_scripts[${index}]`, 'content-script', 'declared',
    target.electron === stockElectron ? stock(stockNotes.content_scripts) : unverified);
  for (const id of [...external.matches, ...external.ids]) add(id, 'external', 'declared', unverified);

  const declarationsToApis: Record<string, string> = { side_panel: 'sidePanel', oauth2: 'identity', commands: 'commands',
    mime_types_handler: 'mimeHandler', declarative_net_request: 'declarativeNetRequest' };
  const declaredSurfaces = ['action', 'browser_action', 'page_action', 'background', 'commands', 'devtools_page', 'omnibox',
    'options_page', 'options_ui', 'side_panel', 'sandbox', 'incognito', 'declarative_net_request', 'oauth2', 'file_handlers',
    'mime_types', 'mime_types_handler', 'chrome_url_overrides', 'chrome_settings_overrides', 'web_accessible_resources',
    'externally_connectable', 'content_security_policy'];
  for (const key of declaredSurfaces) {
    if (!Object.hasOwn(raw, key)) continue;
    const rating = Object.hasOwn(declarationsToApis, key) ? assessment(declarationsToApis[key], target) :
      target.electron === stockElectron && (key === 'background' || key === 'devtools_page') ?
        stock('Documented Electron manifest key. Feature operation and lifecycle must still be verified.') : unverified;
    add(key, 'declaration', 'declared', rating);
  }
  if (!Object.hasOwn(raw, 'side_panel') && manifest.surface.sidebar) add('side_panel', 'declaration', 'declared', assessment('sidePanel', target));
  for (const { id } of observations) add(id, 'api-call', 'observed', assessment(id, target));
  return { version: manifest.version, manifestVersion: manifest.manifestVersion, minimumChromeVersion,
    meetsMinimumChrome: matchesMinimum(minimumChromeVersion, target.chromium), target, permissions, contentScripts, external, declarations,
    requirements, sourceObservations: observations, scan, runtimeVerified: false as const };
}
