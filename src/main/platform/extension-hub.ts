import { dialogText } from './dialog-copy';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appDialogs } from './app-dialog';
import { dialog } from 'electron';
import type { BaseWindow, Session } from 'electron';
import { extensionId, packageDigest, readCrx, readPackageFile, readPackageFolder, readZip, shaHex } from './extension-archive';
import type { PackageFiles } from './extension-archive';
import { analyzeExtensionCompatibility, type ExtensionCompatibilityReport } from './extension-compatibility';
import { keyId, newerVersion, readExtensionManifest, requireKeyMatch } from './extension-manifest';
import type { ExtensionManifest } from './extension-manifest';
import { acquireStorePackage, listingId } from './extension-store';
import type { PlatformState } from './state-db';
import { fields } from './workspaces';

type Source = 'folder' | 'zip' | 'crx' | 'store-crx' | 'store';
type Mode = 'all-sites' | 'off';

interface Installed {
  id: string;
  digest: string;
  revision: string;
  source: Source;
  version: string;
  name: string;
  mode: Mode;
  publisher: boolean;
  approvedAt: string;
}

interface Candidate {
  id: string;
  profileId: string;
  ownerId: number;
  token: string;
  source: Source;
  files: PackageFiles;
  digest: string;
  revision: string;
  manifest: ExtensionManifest;
  compatibility?: ExtensionCompatibilityReport;
  publisher: boolean;
  archive?: Buffer;
  limitation?: string;
  timeout: NodeJS.Timeout;
}

interface HubOwner {
  profileId: string;
  session: Session;
  window: BaseWindow;
  ownerId: number;
  recheck(): boolean;
}

interface InstalledPackage {
  record: Installed;
  manifest?: ExtensionManifest;
  compatibility?: ExtensionCompatibilityReport;
  error?: string;
}
interface VerifiedPackage { manifest: ExtensionManifest; files: PackageFiles; publisherKey?: Buffer }
interface RuntimeAuthority { manifest: ExtensionManifest; revision: string; loaded: boolean }

const validId = /^[a-p]{32}$/u;
const validDigest = /^[a-f\d]{64}$/u;
const candidateLifetime = 10 * 60 * 1000;
const maxInstalled = 50;
const runtimeMetadata = (name: string) => name.toLowerCase().startsWith('_metadata/');
const publisherSidebarCommands: ReadonlyMap<string, string> = new Map([
  ['hehggadaopoacecdllhhajmbjkdcmajg', 'open-codex-side-panel'],
]);

function sourceName(raw: unknown): Source {
  if (raw === 'folder' || raw === 'zip' || raw === 'crx' || raw === 'store-crx' || raw === 'store') return raw;
  throw new Error('Select a local folder, ZIP, CRX3, or a Chrome Web Store listing.');
}

function exactId(raw: unknown) {
  if (typeof raw !== 'string' || !validId.test(raw)) throw new Error('Invalid extension identifier.');
  return raw;
}

function displayName(source: Source) {
  return { folder: 'Local unpacked folder', zip: 'Local ZIP archive', crx: 'Local developer-signed CRX3',
    'store-crx': 'Locally selected Chrome Web Store publisher-signed CRX3',
    store: 'Direct Chrome Web Store publisher-signed CRX3' }[source];
}

function unsignedPathId(path: string) {
  const drive = path.replace(/^[a-z](?=:)/u, (letter) => letter.toUpperCase());
  return extensionId(Buffer.from(drive, process.platform === 'win32' ? 'utf16le' : 'utf8'));
}

function manifestReview(manifest?: ExtensionManifest) {
  return {
    permissions: manifest?.permissions ?? [], hostPermissions: manifest?.hostPermissions ?? [],
    optionalPermissions: manifest?.optionalPermissions ?? [], optionalHosts: manifest?.optionalHosts ?? [],
    contentScripts: manifest?.contentScripts.map(({ matches, excludes, world, allFrames }) =>
      `${world}${allFrames ? ' (all frames)' : ''} · ${matches.join(', ')}${excludes.length ? ` · except ${excludes.join(', ')}` : ''}`) ?? [],
    external: manifest?.external ?? [],
    commands: manifest?.commands ?? [],
    options: Boolean(manifest?.surface.options),
    popup: Boolean(manifest?.surface.popup), sidebar: Boolean(manifest?.surface.sidebar), devtools: Boolean(manifest?.surface.devtools),
    warnings: manifest?.warnings ?? [],
  };
}

function assessPackage(manifest: ExtensionManifest, files: PackageFiles) {
  return analyzeExtensionCompatibility(manifest, files, {
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    adapters: ['contextMenus', 'tabs', 'sidePanel', 'debugger', 'history', 'bookmarks', 'windows', 'webNavigation', 'downloads', 'commands'],
    siteAccess: 'all-sites',
  });
}

async function publishStagingDirectory(staging: string, target: string) {
  for (const wait of [0, 40, 100, 250, 500]) {
    if (wait) await delay(wait);
    try {
      await rename(staging, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || wait === 500 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
    }
  }
}

export class ExtensionHub {
  private readonly candidates = new Map<string, Candidate>();
  private readonly active = new Map<string, Map<string, InstalledPackage>>();
  private readonly pending = new Set<string>();
  private readonly sessions = new Map<string, Session>();
  private readonly authorities = new Map<string, Map<string, RuntimeAuthority>>();
  private readonly unloadListeners = new Map<Session, (event: Electron.Event, extension: Electron.Extension) => void>();
  private disposed = false;

  constructor(private readonly dataRoot: string, private readonly db: PlatformState,
    private readonly onRevoke: (profileId: string, id: string) => void,
    private readonly onInstall: (session: Session, id: string, previousVersion?: string) => Promise<boolean>) {}

  private debuggerKey(profile: string, id: string) {
    return `extension-debugger:${profile}:${id}`;
  }

  debuggerAccess(profile: string, session: Session, id: string) {
    const authority = this.runtimeAuthority(profile, session, id);
    if (!authority?.manifest.permissions.includes('debugger')) return;
    const key = this.debuggerKey(profile, id);
    const saved = this.db.get(key) as {revision?: string; grants?: unknown[]} | undefined;
    const grants = new Map<string, 'read' | 'control'>();
    if (saved?.revision === authority.revision && Array.isArray(saved.grants)) {
      for (const item of saved.grants) {
        if (!Array.isArray(item)) continue;
        const [origin, mode] = item;
        if (typeof origin === 'string' && /^https?:\/\//.test(origin) && URL.parse(origin)?.origin === origin &&
            (mode === 'read' || mode === 'control')) grants.set(origin, mode);
      }
    }
    return { authority, grants };
  }

  setDebuggerAccess(profile: string, session: Session, id: string, origin: string, mode?: 'read' | 'control') {
    const current = this.debuggerAccess(profile, session, id);
    if (!current || !/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin)
      throw new Error('The extension or site is unavailable.');
    if (mode) current.grants.set(origin, mode);
    else current.grants.delete(origin);
    this.db.set(this.debuggerKey(profile, id), current.grants.size
      ? { revision: current.authority.revision, grants: [...current.grants] } : undefined);
  }

  private menuKey(profileId: string, id: string) {
    return `extension-context-menus:${profileId}:${id}`;
  }

  private installed(profileId: string) {
    if (!/^[a-z\d-]{1,64}$/u.test(profileId)) throw new Error('Invalid extension profile.');
    return this.active.get(profileId) ?? new Map<string, InstalledPackage>();
  }

  private root(profileId: string, dataRoot = this.dataRoot) {
    if (!/^[a-z\d-]{1,64}$/u.test(profileId)) throw new Error('Invalid extension profile.');
    return join(dataRoot, 'ExtensionPackages', profileId);
  }

  private packageRoot(profileId: string, revision: string) {
    if (!validDigest.test(revision)) throw new Error('Invalid extension package digest.');
    return join(this.root(profileId), revision);
  }

  private recordKey(profileId: string) {
    return `extensions:${profileId}`;
  }

  private records(profileId: string): Installed[] {
    const raw = this.db.get(this.recordKey(profileId));
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > maxInstalled) throw new Error('Invalid extension database state.');
    const seen = new Set<string>();
    return raw.map((value) => {
      const { id, digest, revision, source, version, name, mode, publisher, approvedAt } = fields(value);
      if (typeof id !== 'string' || !validId.test(id) || seen.has(id) || typeof digest !== 'string' || !validDigest.test(digest) ||
        typeof revision !== 'string' || !validDigest.test(revision) || typeof name !== 'string' || name.length > 132 ||
        typeof version !== 'string' || version.length > 32 || typeof approvedAt !== 'string' || !Number.isFinite(Date.parse(approvedAt)) ||
        typeof publisher !== 'boolean') throw new Error('Invalid extension database record.');
      seen.add(id);
      return { id, digest, revision, source: sourceName(source), version, name, mode: mode === 'all-sites' ? mode : 'off', publisher, approvedAt };
    });
  }

  private save(profileId: string, entries: Map<string, InstalledPackage>, removedId?: string) {
    if (entries.size > maxInstalled) throw new Error('Extension profile installation limit reached.');
    this.db.write([
      [this.recordKey(profileId), [...entries.values()].map(({ record }) => record)],
      ...[...this.installed(profileId)].filter(([id, prior]) => {
        const next = entries.get(id);
        return !next || next.record.mode === 'off' || next.record.revision !== prior.record.revision;
      }).map(([id]) => [this.debuggerKey(profileId, id), undefined] as [string, unknown]),
      ...(removedId ? [[this.menuKey(profileId, removedId), undefined] as [string, unknown]] : []),
    ]);
    this.active.set(profileId, entries);
  }

  private async rootPath(profileId: string, create = false) {
    const root = this.root(profileId);
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    const dataRoot = await realpath(this.dataRoot);
    const expected = this.root(profileId, dataRoot);
    if (await realpath(root) !== expected || !(await lstat(root)).isDirectory()) throw new Error('Extension profile package root redirected.');
    return expected;
  }

  private async removeOwnedPath(profileId: string, directory: string) {
    const root = await this.rootPath(profileId, false);
    const target = await realpath(directory);
    const child = relative(root, target);
    if (isAbsolute(child) || child.includes(sep) || !(/^[a-f\d]{64}$/u.test(child) || /^staging-[a-zA-Z0-9]{6}$/u.test(child))) {
      throw new Error('Extension package cleanup target redirected.');
    }
    if (target !== join(root, child) || (await lstat(directory)).isSymbolicLink()) {
      throw new Error('Extension package cleanup target redirected.');
    }
    await rm(target, { recursive: true, force: false, maxRetries: 1 });
  }

  private async readStored(profileId: string, record: Installed): Promise<VerifiedPackage> {
    const root = await this.rootPath(profileId, false);
    const packageRoot = this.packageRoot(profileId, record.revision);
    const target = join(root, record.revision);
    if (await realpath(packageRoot) !== target || await realpath(join(packageRoot, 'tree')) !== join(target, 'tree')) {
      throw new Error('Extension package path redirected.');
    }
    const files = await readPackageFolder(join(packageRoot, 'tree'));
    if (packageDigest(files) !== record.digest) throw new Error('Installed extension bytes changed.');
    const manifest = readExtensionManifest(files);
    if (manifest.version !== record.version || manifest.name !== record.name) throw new Error('Installed extension identity changed.');
    let publisherKey: Buffer | undefined;
    if (record.source === 'crx' || record.source === 'store-crx' || record.source === 'store') {
      const crx = readCrx(await readPackageFile(join(packageRoot, 'package.crx')), record.source === 'crx' ? undefined : record.id);
      const identityLimit = requireKeyMatch(crx.developerKey, manifest);
      if (crx.id !== record.id || crx.hash !== record.revision || crx.publisher !== record.publisher ||
        packageDigest(crx.files) !== record.digest || (identityLimit && !crx.publisher)) {
        throw new Error('Installed CRX3 disagrees with its verified identity.');
      }
      if (crx.publisher) publisherKey = crx.developerKey;
    }
    const id = keyId(manifest) ?? (publisherKey ? extensionId(publisherKey) : unsignedPathId(join(target, 'tree')));
    if (id !== record.id) throw new Error('Installed extension ID changed.');
    return { manifest, files, publisherKey };
  }

  private async runtimeTree(profileId: string, record: Installed, verified: VerifiedPackage) {
    const packageRoot = this.packageRoot(profileId, record.revision);
    if (!verified.publisherKey || (verified.manifest.key && ![...verified.files.keys()].some(runtimeMetadata))) {
      return join(packageRoot, 'tree');
    }
    const root = await this.rootPath(profileId, false);
    const target = join(packageRoot, 'unpacked');
    const projected = new Map([...verified.files].filter(([name]) => !runtimeMetadata(name)));
    // Electron's unpacked loader strips _metadata. Verify the signed archive and original
    // tree first, then derive and verify a separate tree that remains stable after loading.
    if (!verified.manifest.key) {
      const raw = JSON.parse(projected.get('manifest.json')!.toString('utf8'));
      projected.set('manifest.json', Buffer.from(JSON.stringify({
        ...raw, key: verified.publisherKey.toString('base64'),
      })));
    }
    const digest = packageDigest(projected);
    const verify = async (path: string) => {
      if (await realpath(path) !== path || packageDigest(await readPackageFolder(path)) !== digest) {
        throw new Error('The verified unpacked extension projection changed.');
      }
    };
    try {
      await lstat(target);
      await verify(target);
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const staging = await mkdtemp(join(root, 'staging-'));
    try {
      for (const [name, bytes] of projected) {
        const file = join(staging, ...name.split('/'));
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
      }
      await verify(staging);
      await publishStagingDirectory(staging, target);
      await verify(target);
      return target;
    } catch (error) {
      await this.removeOwnedPath(profileId, staging).catch(() => undefined);
      throw error;
    }
  }

  private async load(profileId: string, session: Session, entry: InstalledPackage) {
    const { record } = entry;
    const verified = await this.readStored(profileId, record);
    entry.manifest = verified.manifest;
    entry.compatibility ??= assessPackage(verified.manifest, verified.files);
    const runtime = await this.runtimeTree(profileId, record, verified);
    if (this.disposed) throw new Error('Extension Hub has closed.');
    const allowed = this.authorities.get(profileId) ?? new Map<string, RuntimeAuthority>();
    this.authorities.set(profileId, allowed);
    const authority = { manifest: verified.manifest, revision: record.revision, loaded: false };
    allowed.set(record.id, authority);
    try {
      const extension = await session.extensions.loadExtension(runtime, { allowFileAccess: false });
      if (extension.id !== record.id || extension.version !== record.version) {
        session.extensions.removeExtension(extension.id);
        throw new Error('Electron loaded an extension with an unexpected ID or version.');
      }
      if (allowed.get(record.id) !== authority) throw new Error('Extension was unloaded during startup.');
      authority.loaded = true;
      entry.error = undefined;
    } catch (error) {
      if (allowed.get(record.id) === authority) {
        allowed.delete(record.id);
        this.onRevoke(profileId, record.id);
      }
      throw error;
    }
  }

  async restore(profileId: string, session: Session) {
    if (!session.isPersistent()) throw new Error('Extensions require a persistent profile.');
    this.sessions.set(profileId, session);
    if (!this.unloadListeners.has(session)) {
      const onUnload = (_event: Electron.Event, extension: Electron.Extension) => {
        if (this.sessions.get(profileId) === session && this.authorities.get(profileId)?.delete(extension.id))
          this.onRevoke(profileId, extension.id);
      };
      session.extensions.on('extension-unloaded', onUnload);
      this.unloadListeners.set(session, onUnload);
    }
    const rows = new Map<string, InstalledPackage>();
    this.active.set(profileId, rows);
    for (const record of this.records(profileId)) {
      if (this.disposed) return;
      const entry: InstalledPackage = { record };
      rows.set(record.id, entry);
      try {
        if (record.mode === 'all-sites') await this.load(profileId, session, entry);
        else {
          const { manifest, files } = await this.readStored(profileId, record);
          entry.manifest = manifest;
          entry.compatibility = assessPackage(manifest, files);
        }
      } catch (error) {
        entry.error = error instanceof Error ? error.message : 'The extension could not be restored.';
      }
    }
  }

  running(profileId: string, session: Session, id: string) {
    return this.sessions.get(profileId) === session && this.installed(profileId).get(id)?.record.mode === 'all-sites' &&
      Boolean(session.extensions.getExtension(id));
  }

  private runtimeAuthority(profileId: string, session: Session, id: string) {
    if (this.disposed || this.sessions.get(profileId) !== session) return;
    const authority = this.authorities.get(profileId)?.get(id);
    // Startup IPC can precede loadExtension's resolution. Once loaded, the unload
    // listener invalidates this exact grant without copying the manifest per input event.
    if (authority && (authority.loaded || session.extensions.getExtension(id))) return authority;
  }

  runtimeManifest(profileId: string, session: Session, id: string) {
    return this.runtimeAuthority(profileId, session, id)?.manifest;
  }

  loadMenus(profileId: string, session: Session, id: string) {
    const revision = this.runtimeAuthority(profileId, session, id)?.revision;
    const saved = this.db.get(this.menuKey(profileId, id));
    if (revision && saved && typeof saved === 'object' && 'revision' in saved && saved.revision === revision && 'items' in saved) {
      return saved.items;
    }
  }

  saveMenus(profileId: string, session: Session, id: string, items: unknown) {
    const revision = this.runtimeAuthority(profileId, session, id)?.revision;
    if (!revision) throw new Error('This extension menu does not belong to a verified active package.');
    this.db.set(this.menuKey(profileId, id), { revision, items });
  }

  pageAllowed(profileId: string, session: Session, id: string, url: string) {
    if (!this.running(profileId, session, id)) return false;
    const manifest = this.installed(profileId).get(id)?.manifest;
    if (!manifest || !url.startsWith(`chrome-extension://${id}/`)) return false;
    const path = new URL(url).pathname.slice(1);
    return Object.values(manifest.surface).includes(path);
  }

  actionPage(profileId: string, session: Session, rawId: unknown, surface: unknown) {
    const id = exactId(rawId);
    const entry = this.installed(profileId).get(id);
    if (!entry || !this.running(profileId, session, id)) throw new Error('Enable this extension before opening its action.');
    if (surface !== 'popup' && surface !== 'sidebar' && surface !== 'options') throw new Error('This extension action is unavailable.');
    const path = entry.manifest?.surface[surface];
    if (!path) throw new Error('The approved manifest has no entry point for this action.');
    const command = surface === 'sidebar' && entry.record.publisher ? publisherSidebarCommands.get(id) : undefined;
    return { id, name: entry.record.name, url: `chrome-extension://${id}/${path}`,
      launchCommand: command && entry.manifest?.commands.includes(command) ? command : undefined };
  }

  inventory(profileId:string) {
    return [...this.installed(profileId).values()].map(({record})=>({id:record.id,value:{name:record.name}}));
  }

  private list(profileId: string, session: Session) {
    return [...this.installed(profileId).values()].map(({ record, manifest, compatibility, error }) => ({
      debuggerGrants: [...(this.debuggerAccess(profileId, session, record.id)?.grants ?? [])],
      ...record, profileId, sourceLabel: displayName(record.source), desired: record.mode,
      enabled: record.mode === 'all-sites', state: error ? 'Error' : record.mode === 'off' ? 'Off' : 'All Sites',
      active: Boolean(session.extensions.getExtension(record.id)), running: Boolean(session.extensions.getExtension(record.id)),
      sidebarCommand: record.publisher && manifest?.surface.sidebar ? publisherSidebarCommands.get(record.id) : undefined,
      status: error ? 'error' : record.mode === 'off' ? 'off' : session.extensions.getExtension(record.id) ? 'loaded' : 'unavailable',
      limitation: error, compatibility, ...manifestReview(manifest),
    }));
  }

  private preview(candidate: Candidate) {
    const { id, digest, revision, profileId, source, manifest, compatibility, limitation, token, publisher } = candidate;
    const previous = this.installed(profileId).get(id);
    const approved = new Set(previous?.manifest?.authority ?? []);
    const scopeExpansion = previous ? manifest.authority.filter((item) => !approved.has(item)).map((item) => item.slice(0, 140)) : [];
    return { id, token, name: manifest.name, version: manifest.version, source, sourceLabel: displayName(source),
      digest, packageHash: revision, profileId, publisher, loadable: !limitation, limitation, scopeExpansion, compatibility,
      ...manifestReview(manifest) };
  }

  private assertOwner(owner: HubOwner) {
    if (this.disposed || !owner.recheck() || !owner.session.isPersistent() || this.sessions.get(owner.profileId) !== owner.session) {
      throw new Error('The extension profile or window changed.');
    }
  }

  private async choose(owner: HubOwner, args: Record<string, unknown>) {
    const source = sourceName(args.source);
    const storeId = source === 'store' || source === 'store-crx' ? listingId(args.url) : undefined;
    let files: PackageFiles;
    let publisher = false;
    let signedId: string | undefined;
    let proof: Buffer | undefined;
    let archive: Buffer | undefined;
    if (source === 'store') {
      const result = await acquireStorePackage(storeId!, process.versions.chrome!);
      archive = result.archive;
      files = result.verified.files;
      proof = result.verified.developerKey;
      publisher = result.verified.publisher;
      signedId = result.verified.id;
    } else {
      const fileType = source === 'zip' ? 'zip' : 'crx';
      const selection = await dialog.showOpenDialog(owner.window, source === 'folder' ? {
        title: 'Select unpacked Chrome extension', properties: ['openDirectory', 'dontAddToRecent'],
      } : { title: 'Select Chrome extension package', properties: ['openFile', 'dontAddToRecent'],
        filters: [{ name: fileType.toUpperCase(), extensions: [fileType] }] });
      this.assertOwner(owner);
      if (selection.canceled || selection.filePaths.length !== 1) return undefined;
      const selected = selection.filePaths[0];
      if (source === 'folder') files = await readPackageFolder(selected);
      else if (source === 'zip') files = readZip(await readPackageFile(selected));
      else {
        archive = await readPackageFile(selected);
        const crx = readCrx(archive, storeId);
        files = crx.files;
        proof = crx.developerKey;
        publisher = crx.publisher;
        signedId = crx.id;
      }
    }
    const manifest = readExtensionManifest(files);
    const digest = packageDigest(files);
    const revision = archive ? shaHex(archive) : digest;
    const identityLimit = proof ? requireKeyMatch(proof, manifest) : undefined;
    const mutableRuntimeMetadata = [...files.keys()].some(runtimeMetadata);
    const limitation = publisher ? undefined : identityLimit ?? (mutableRuntimeMetadata
      ? 'Electron’s unpacked loader removes the reserved _metadata directory. This package would change after approval.' : undefined);
    const root = await this.rootPath(owner.profileId, true);
    const id = signedId ?? keyId(manifest) ?? unsignedPathId(join(root, revision, 'tree'));
    this.assertOwner(owner);
    const compatibility = assessPackage(manifest, files);
    this.forgetOwner(owner.ownerId);
    if (this.candidates.size >= 4) this.drop(this.candidates.keys().next().value!);
    const token = randomUUID();
    const timeout = setTimeout(() => this.drop(token), candidateLifetime);
    timeout.unref();
    const candidate = { id, profileId: owner.profileId, ownerId: owner.ownerId, token, source,
      files, manifest, compatibility, digest, revision, publisher, archive, limitation, timeout };
    this.candidates.set(token, candidate);
    return this.preview(candidate);
  }

  private lookup(owner: HubOwner, token: unknown, id: string) {
    const candidate = typeof token === 'string' ? this.candidates.get(token) : undefined;
    if (!candidate || candidate.id !== id || candidate.ownerId !== owner.ownerId || candidate.profileId !== owner.profileId) {
      throw new Error('The extension review expired or belongs to another window.');
    }
    return candidate;
  }

  private async stage(candidate: Candidate, record: Installed) {
    const { profileId, revision, files, archive } = candidate;
    const root = await this.rootPath(profileId, true);
    const target = this.packageRoot(profileId, revision);
    try {
      await lstat(target);
      await this.readStored(profileId, record);
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    const staging = await mkdtemp(join(root, 'staging-'));
    try {
      for (const [name, bytes] of files) {
        const file = join(staging, 'tree', ...name.split('/'));
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
      }
      if (archive) await writeFile(join(staging, 'package.crx'), archive, { flag: 'wx', mode: 0o600 });
      const staged = await readPackageFolder(join(staging, 'tree'));
      if (packageDigest(staged) !== candidate.digest) throw new Error('Extension staging digest mismatch.');
      await publishStagingDirectory(staging, target);
      return true;
    } catch (error) {
      await this.removeOwnedPath(profileId, staging).catch(() => undefined);
      throw error;
    }
  }

  private unload(owner: HubOwner, id: string) {
    this.authorities.get(owner.profileId)?.delete(id);
    this.onRevoke(owner.profileId, id);
    if (owner.session.extensions.getExtension(id)) owner.session.extensions.removeExtension(id);
    if (owner.session.extensions.getExtension(id)) throw new Error('The Electron extension still reports an active runtime.');
  }

  private async approval(owner: HubOwner, manifest: ExtensionManifest, record: Installed, update?: string[]) {
    const authority = [...manifest.permissions, ...manifest.hostPermissions,
      ...manifest.contentScripts.map(({ matches, world }) => `${world} content script on ${matches.join(', ')}`),
      ...manifest.optionalPermissions.map((item) => `Optional API ${item}`), ...manifest.optionalHosts.map((item) => `Optional host ${item}`),
      ...manifest.external.map((item) => `External connection ${item}`)];
    const short = authority.slice(0, 12).map((item) => item.slice(0, 200));
    const { response } = await appDialogs.showMessageBox(owner.window, {
      type: 'warning', title: 'Extension permissions', defaultId: 0, cancelId: 0,
      buttons: [update ? 'Keep current version' : 'Cancel', 'Allow all declared sites'],
      message: `${manifest.name} ${manifest.version}`,
      detail: [displayName(record.source), `ID ${record.id}`, `Profile ${owner.profileId}`, `SHA-256 ${record.revision}`,
        update?.length ? dialogText(owner.window, 'The package requests expanded or changed authority. Review its complete declaration before approving.', 'Paket yeni veya farklı izinler istiyor. Onaylamadan önce tüm izinleri inceleyin.', 'Paketet begär utökade eller ändrade behörigheter. Granska alla behörigheter innan du godkänner.') : '',
        ...short, authority.length > short.length ? dialogText(owner.window, `Review all ${authority.length} declarations in Extension Hub.`, `Eklenti merkezinde ${authority.length} bildirimin tamamını inceleyin.`, `Granska alla ${authority.length} poster i tilläggshubben.`) : '',
        ...manifest.warnings, dialogText(owner.window, 'The publisher’s code can access data on its declared sites while enabled.', 'Eklenti açıkken yayıncının kodu listedeki sitelerin verilerine erişebilir.', 'När tillägget är aktivt kan utgivarens kod läsa data på de angivna webbplatserna.')].filter(Boolean).join('\n'),
    });
    this.assertOwner(owner);
    return response === 1;
  }

  private async install(owner: HubOwner, args: Record<string, unknown>, id: string) {
    const candidate = this.lookup(owner, args.token, id);
    if (candidate.limitation) throw new Error(candidate.limitation);
    const { profileId } = owner;
    const existing = this.installed(profileId);
    const prior = existing.get(id);
    if (!prior && existing.size >= maxInstalled) throw new Error('Extension profile installation limit reached.');
    if (prior && !newerVersion(candidate.manifest.version, prior.record.version)) throw new Error('Select a newer package for this extension.');
    if (prior?.record.publisher && !candidate.publisher) throw new Error('A Web Store signed extension update requires the same publisher proof.');
    if ((prior?.record.source === 'crx' || prior?.record.source === 'store-crx' || prior?.record.source === 'store') && !candidate.archive) {
      throw new Error('A signed installation requires a signed extension update.');
    }
    const previouslyApproved = new Set(prior?.manifest?.authority ?? []);
    const scopeChanged = prior ? candidate.manifest.authority.filter((value) => !previouslyApproved.has(value)) : undefined;
    const record: Installed = { id, digest: candidate.digest, revision: candidate.revision, source: candidate.source,
      version: candidate.manifest.version, name: candidate.manifest.name, publisher: candidate.publisher,
      approvedAt: new Date().toISOString(), mode: 'all-sites' };
    if (!await this.approval(owner, candidate.manifest, record, scopeChanged)) {
      this.drop(candidate.token);
      return this.list(owner.profileId, owner.session);
    }
    if (this.candidates.get(candidate.token) !== candidate) throw new Error('The extension review has expired.');
    const staged = await this.stage(candidate, record);
    const entry = { record, manifest: candidate.manifest, compatibility: candidate.compatibility };
    let attempted = false;
    try {
      this.assertOwner(owner);
      this.unload(owner, id);
      attempted = true;
      await this.load(profileId, owner.session, entry);
      this.assertOwner(owner);
      const next = new Map(existing).set(id, entry);
      this.save(profileId, next);
    } catch (error) {
      if (attempted) this.unload(owner, id);
      if (attempted && prior?.record.mode === 'all-sites' && !this.disposed) {
        await this.load(profileId, owner.session, prior).catch(() => { prior.error = 'The previous version could not be restored.'; });
      }
      if (staged) await this.removeOwnedPath(profileId, this.packageRoot(profileId, record.revision)).catch(() => undefined);
      throw error;
    } finally {
      this.drop(candidate.token);
    }
    if (prior) await this.removeOwnedPath(profileId, this.packageRoot(profileId, prior.record.revision)).catch(() => undefined);
    if (candidate.manifest.permissions.includes('contextMenus')) {
      await this.onInstall(owner.session, id, prior?.record.version);
    }
    return this.list(owner.profileId, owner.session);
  }

  private async permission(owner: HubOwner, args: Record<string, unknown>, id: string) {
    const mode = args.mode;
    if (mode !== 'off' && mode !== 'all-sites') throw new Error('Select All Sites or Off.');
    if (args.token !== undefined) {
      const candidate = this.lookup(owner, args.token, id);
      if (mode === 'all-sites') return this.install(owner, args, id);
      this.drop(candidate.token);
      return this.list(owner.profileId, owner.session);
    }
    const { profileId } = owner;
    const installed = this.installed(profileId);
    const current = installed.get(id);
    if (!current) throw new Error('This extension is not installed in the selected profile.');
    if (mode === current.record.mode && (mode === 'off' || this.running(profileId, owner.session, id))) {
      return this.list(owner.profileId, owner.session);
    }
    const entry: InstalledPackage = { ...current, record: { ...current.record, mode }, error: undefined };
    if (mode === 'off') {
      this.save(profileId, new Map(installed).set(id, entry));
      this.unload(owner, id);
      return this.list(owner.profileId, owner.session);
    }
    const verified = await this.readStored(profileId, current.record);
    this.assertOwner(owner);
    if (!await this.approval(owner, verified.manifest, current.record)) return this.list(owner.profileId, owner.session);
    try {
      await this.load(profileId, owner.session, entry);
      this.assertOwner(owner);
      this.save(profileId, new Map(installed).set(id, entry));
    } catch (error) {
      this.unload(owner, id);
      throw error;
    }
    return this.list(owner.profileId, owner.session);
  }

  private async remove(owner: HubOwner, id: string) {
    const { profileId } = owner;
    const list = this.installed(profileId);
    const entry = list.get(id);
    if (!entry) throw new Error('This extension is not installed in the selected profile.');
    const { response } = await appDialogs.showMessageBox(owner.window, { type: 'warning', title: 'Remove extension',
      defaultId: 0, cancelId: 0, buttons: ['Cancel', 'Remove extension'], message: dialogText(owner.window, `Remove ${entry.record.name} from this profile?`, `${entry.record.name} bu profilden kaldırılsın mı?`, `Ta bort ${entry.record.name} från den här profilen?`) });
    this.assertOwner(owner);
    if (response === 1) {
      this.unload(owner, id);
      const next = new Map(list);
      next.delete(id);
      this.save(profileId, next, id);
      await this.removeOwnedPath(profileId, this.packageRoot(profileId, entry.record.revision));
    }
    return this.list(owner.profileId, owner.session);
  }

  async handle(action: string, args: Record<string, unknown>, owner: HubOwner) {
    this.assertOwner(owner);
    if (action === 'list') return this.list(owner.profileId, owner.session);
    if (action === 'capabilities') return {
      storeAcquisition: 'Review a package from Google’s public HTTPS update service or select a local publisher-signed CRX3. Approval uses a separately verified unpacked tree with the original publisher identity.',
      siteAccess: 'All Sites uses the unmodified manifest in this persistent profile. Off unloads the extension. Reload a document to clear alterations already made to its DOM.',
      updates: 'Select a newer package for manual signature and permission review.',
    };
    if (this.pending.has(owner.profileId)) throw new Error('Finish the current extension action for this profile first.');
    this.pending.add(owner.profileId);
    try {
      if (action === 'install') return await this.choose(owner, args);
      if (action === 'permission') return await this.permission(owner, args, exactId(args.id));
      if (action === 'remove') return await this.remove(owner, exactId(args.id));
      throw new Error('Unsupported extension action.');
    } finally {
      this.pending.delete(owner.profileId);
    }
  }

  private drop(token: string) {
    const candidate = this.candidates.get(token);
    if (candidate) clearTimeout(candidate.timeout);
    this.candidates.delete(token);
  }

  forgetOwner(ownerId: number) {
    for (const candidate of this.candidates.values()) if (candidate.ownerId === ownerId) this.drop(candidate.token);
  }

  dispose() {
    this.disposed = true;
    for (const [session, listener] of this.unloadListeners) session.extensions.off('extension-unloaded', listener);
    this.unloadListeners.clear();
    for (const token of this.candidates.keys()) this.drop(token);
    for (const [profileId, session] of this.sessions) {
      for (const id of this.installed(profileId).keys()) {
        if (session.extensions.getExtension(id)) session.extensions.removeExtension(id);
      }
    }
    this.sessions.clear();
    this.active.clear();
    this.authorities.clear();
  }
}
