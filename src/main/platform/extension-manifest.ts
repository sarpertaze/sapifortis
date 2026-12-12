import { createPublicKey } from 'node:crypto';
import { extensionId, packagePath } from './extension-archive';
import type { PackageFiles } from './extension-archive';
import { fields } from './workspaces';

export interface ScriptScope { matches: string[]; excludes: string[]; world: string; allFrames: boolean }

export interface ExtensionManifest {
  name: string;
  version: string;
  key?: string;
  manifestVersion: 2 | 3;
  permissions: string[];
  hostPermissions: string[];
  optionalPermissions: string[];
  optionalHosts: string[];
  contentScripts: ScriptScope[];
  external: string[];
  commands: string[];
  surface: { popup?: string; sidebar?: string; devtools?: string; options?: string };
  authority: string[];
  warnings: string[];
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const quotedMessage = /^__MSG_([\w@.-]+)__$/iu;
const validVersion = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/u;
const deniedKeys = ['nativeMessaging'];

const strings = (value: unknown, cap = 128): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > cap || value.some((item) => typeof item !== 'string' || item.length > 1024 ||
    /[\x00-\x1f\x7f]/u.test(item))) throw new Error('Extension manifest has an invalid permission or resource list.');
  return [...new Set(value as string[])];
};

const array = (value: unknown, cap: number) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > cap) throw new Error('Extension manifest list exceeds its bound.');
  return value as unknown[];
};

const stable = (value: unknown): string => {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`;
  }
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return JSON.stringify(value);
};

function extensionName(value: unknown, locale: unknown, files: PackageFiles) {
  if (typeof value !== 'string') throw new Error('Extension name is missing.');
  let name = value;
  const placeholder = quotedMessage.exec(name)?.[1];
  if (placeholder && typeof locale === 'string' && /^[\w@-]{1,35}$/u.test(locale)) {
    const messages = files.get(`_locales/${locale}/messages.json`);
    if (messages && messages.length <= 128 * 1024) {
      const decoded = fields(JSON.parse(utf8.decode(messages)));
      const key = Object.keys(decoded).find((entry) => entry.toLowerCase() === placeholder.toLowerCase());
      if (key && typeof fields(decoded[key]).message === 'string') name = fields(decoded[key]).message as string;
    }
  }
  name = name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, '').trim();
  if (!name || name.length > 132) throw new Error('Extension name is invalid.');
  return name;
}

function resource(value: unknown, files: PackageFiles) {
  if (value === undefined || value === '') return;
  if (typeof value !== 'string' || /[%#?]/u.test(value)) throw new Error('Extension surface path is invalid.');
  const name = packagePath(value.replace(/^\//u, ''));
  if (!files.has(name)) throw new Error('One of the extension’s requested entry points is missing.');
  return name;
}

export function originalKey(value: unknown): Buffer | undefined {
  if (value === undefined) return;
  if (typeof value !== 'string' || value.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) {
    throw new Error('Extension manifest public key is invalid.');
  }
  const der = Buffer.from(value, 'base64');
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' });
  if (!key.export({ type: 'spki', format: 'der' }).equals(der)) throw new Error('Extension manifest public key is malformed.');
  return der;
}

export function readExtensionManifest(files: PackageFiles): ExtensionManifest {
  const source = files.get('manifest.json');
  if (!source || source.length > 128 * 1024) throw new Error('A root manifest.json of at most 128 KiB is required.');
  const raw = fields(JSON.parse(utf8.decode(source)));
  const version = raw.version;
  if (typeof version !== 'string' || !validVersion.test(version) ||
    !version.split('.').some((part) => Number(part) > 0) || version.split('.').some((part) => Number(part) > 65535)) {
    throw new Error('Extension version is invalid.');
  }
  const manifestVersion = raw.manifest_version;
  if (manifestVersion !== 2 && manifestVersion !== 3) throw new Error('Unsupported extension manifest version.');
  const name = extensionName(raw.name, raw.default_locale, files);
  const key = originalKey(raw.key)?.toString('base64');
  const permissions = strings(raw.permissions);
  const optionalPermissions = strings(raw.optional_permissions);
  const isHost = (entry: string) => entry === '<all_urls>' || entry.includes('://');
  const hostPermissions = [...new Set([...strings(raw.host_permissions), ...permissions.filter(isHost)])];
  const optionalHosts = [...new Set([...strings(raw.optional_host_permissions), ...optionalPermissions.filter(isHost)])];
  const contentScripts = array(raw.content_scripts, 64).map((entry) => {
    const item = fields(entry);
    for (const path of [...strings(item.js), ...strings(item.css)]) resource(path, files);
    return { matches: strings(item.matches), excludes: strings(item.exclude_matches),
      world: item.world === 'MAIN' ? 'MAIN' : 'ISOLATED', allFrames: item.all_frames === true };
  });
  const surface: ExtensionManifest['surface'] = {};
  if (raw.action !== undefined) surface.popup = resource(fields(raw.action).default_popup, files);
  if (!surface.popup && raw.browser_action !== undefined) surface.popup = resource(fields(raw.browser_action).default_popup, files);
  if (raw.side_panel !== undefined) surface.sidebar = resource(fields(raw.side_panel).default_path, files);
  const options = raw.options_ui === undefined ? raw.options_page : fields(raw.options_ui).page;
  if (options !== undefined) surface.options = resource(options, files);
  surface.devtools = resource(raw.devtools_page, files);
  if (raw.background !== undefined) {
    const background = fields(raw.background);
    resource(background.service_worker, files);
    resource(background.page, files);
    for (const path of strings(background.scripts)) resource(path, files);
  }

  const external = raw.externally_connectable === undefined ? [] : [
    ...strings(fields(raw.externally_connectable).matches), ...strings(fields(raw.externally_connectable).ids),
  ];
  const commands = raw.commands && typeof raw.commands === 'object' && !Array.isArray(raw.commands)
    ? Object.keys(raw.commands).filter((name) => /^[\w.-]{1,128}$/u.test(name) && !name.startsWith('_execute_')).slice(0, 64)
    : [];
  const authority = [
    ...permissions.map((item) => `required API ${item}`), ...hostPermissions.map((item) => `required host ${item}`),
    ...optionalPermissions.map((item) => `optional API ${item}`), ...optionalHosts.map((item) => `optional host ${item}`),
    ...external.map((item) => `external connection ${item}`),
  ];
  for (const field of ['content_scripts', 'content_security_policy', 'web_accessible_resources', 'oauth2',
    'sandbox', 'declarative_net_request', 'background', 'action', 'browser_action', 'side_panel', 'devtools_page', 'commands',
    'options_ui', 'options_page']) {
    if (raw[field] !== undefined) authority.push(`${field} ${stable(raw[field])}`);
  }
  const warnings: string[] = [];
  if (raw.mime_types_handler && typeof raw.mime_types_handler === 'object' &&
      Object.hasOwn(raw.mime_types_handler, 'application/pdf')) {
    warnings.push('PDF files open in the built-in viewer. This extension cannot take over PDF rendering.');
  }
  if (permissions.some((permission) => deniedKeys.includes(permission))) warnings.push('Native companion calls require a separately verified integration.');
  if (permissions.includes('activeTab')) warnings.push('Document-scoped activeTab semantics require an exact runtime test.');
  if (optionalPermissions.length || optionalHosts.length) warnings.push('Optional permissions have no verified live grant or revoke control.');
  if (surface.sidebar && !permissions.includes('sidePanel')) warnings.push('Opening the extension side panel requires the sidePanel permission.');
  return { name, version, key, manifestVersion, permissions: permissions.filter((entry) => !isHost(entry)), hostPermissions,
    optionalPermissions: optionalPermissions.filter((entry) => !isHost(entry)), optionalHosts, contentScripts, external, commands,
    surface, authority, warnings };
}

export function requireKeyMatch(expected: Buffer, manifest: ExtensionManifest) {
  if (!manifest.key) return 'The signed manifest has no public key. Stock Electron would assign a different unpacked identity.';
  if (!Buffer.from(manifest.key, 'base64').equals(expected)) throw new Error('Signed extension manifest key disagrees with the developer proof.');
}

export function keyId(manifest: ExtensionManifest) {
  return manifest.key === undefined ? undefined : extensionId(Buffer.from(manifest.key, 'base64'));
}

export function newerVersion(next: string, current: string) {
  const a = next.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let index = 0; index < 4; index++) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}
