import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Session } from 'electron';
import type { ExtensionRecord } from '../shared/contracts';

const maxPackageBytes = 8 * 1024 * 1024;
const maxManifestBytes = 64 * 1024;
const maxEntries = 256;
const maxDepth = 6;
const filename = /^[a-z0-9_-][a-z0-9_.-]{0,79}$/i;
const windowsDeviceName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const fileType = /\.(?:js|css|json|png|jpe?g|gif|webp)$/i;
const digestFormat = /^[0-9a-f]{64}$/;
const readableText = /^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u;
const manifestFields = new Set([
  'name', 'short_name', 'description', 'version', 'manifest_version', 'author',
  'permissions', 'content_scripts', 'minimum_chrome_version',
]);
const scriptFields = new Set(['matches', 'js', 'css', 'run_at']);

type JsonObject = Record<string, unknown>;

export interface PreparedExtension {
  readonly name: string;
  readonly version: string;
  readonly manifestVersion: 3;
  readonly permissions: readonly string[];
}

interface PackageSnapshot {
  readonly metadata: PreparedExtension;
  readonly files: Map<string, Buffer>;
  readonly hash: string;
}

interface ExtensionManagerOptions {
  directory: string;
  records: () => ExtensionRecord[];
  save: (records: ExtensionRecord[]) => void;
}

class ExtensionProblem extends Error {}

function problem(message: string): never {
  throw new ExtensionProblem(message);
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function object(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeSegment(segment: string): boolean {
  return filename.test(segment) && !segment.endsWith('.') && !windowsDeviceName.test(segment);
}

function label(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength
    && readableText.test(value) && value.trim() === value;
}

function versionParts(value: unknown): number[] | null {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(value)) return null;
  const parts = value.split('.').map(Number);
  if (!parts.some(Boolean) || parts.some(part => part > 65535)) return null;
  return [...parts, 0, 0, 0].slice(0, 4);
}

function approvedMatch(pattern: unknown): pattern is string {
  if (typeof pattern !== 'string' || pattern.length > 240) return false;
  const match = /^(https?):\/\/([a-z0-9.-]+)(\/[a-z0-9._~%!$&'()+,=:@/*-]*)$/i.exec(pattern);
  if (!match) return false;
  const [, scheme, host] = match;
  if (host !== 'localhost' && !host.includes('.')) return false;
  try {
    const origin = new URL(`${scheme}://${host}`);
    return origin.hostname === host
      && host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
  } catch {
    return false;
  }
}

function validateScripts(manifest: JsonObject, files: Map<string, Buffer>): readonly string[] {
  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length < 1
    || manifest.content_scripts.length > 16) {
    problem('This release requires one to sixteen Manifest V3 content script entries.');
  }
  const matches = new Set<string>();
  for (const script of manifest.content_scripts as unknown[]) {
    if (!object(script) || Object.keys(script).some(key => !scriptFields.has(key))) {
      problem('Use matches, js, css and run_at in the content script entries.');
    }
    if (!Array.isArray(script.matches) || !script.matches.length || script.matches.length > 16) {
      problem('Each content script needs a bounded list of exact sites.');
    }
    for (const match of script.matches as unknown[]) {
      if (!approvedMatch(match)) problem('Use exact HTTP(S) hostnames in content script matches.');
      matches.add(match);
    }
    if (script.run_at !== undefined && !(typeof script.run_at === 'string'
      && ['document_start', 'document_end', 'document_idle'].includes(script.run_at))) {
      problem('The content script run time is unsupported.');
    }
    if (script.js === undefined && script.css === undefined) problem('A content script needs a local JS or CSS file.');
    for (const type of ['js', 'css'] as const) {
      const paths = script[type];
      if (paths === undefined) continue;
      if (!Array.isArray(paths) || paths.length < 1 || paths.length > 16) {
        problem('Each script or stylesheet entry needs a bounded list of files.');
      }
      for (const path of paths as unknown[]) {
        if (typeof path !== 'string' || !path.endsWith(`.${type}`) || !files.has(path)) {
          problem('A content script file is missing or uses an unsupported path.');
        }
      }
    }
  }
  if (matches.size > 32) problem('An extension may ask for access to at most 32 site patterns.');
  return [...matches].sort();
}

function parseManifest(files: Map<string, Buffer>, managed: boolean): PreparedExtension {
  const raw = files.get('manifest.json');
  if (!raw || raw.length > maxManifestBytes) problem('Select a folder containing a small manifest.json file.');
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    problem('The extension manifest must be valid UTF-8 JSON.');
  }
  if (!object(manifest) || manifest.manifest_version !== 3) problem('Only the vetted Manifest V3 subset is supported.');
  if (Object.keys(manifest).some(key => !manifestFields.has(key))) {
    problem('The manifest asks for unsupported capabilities. Use local content scripts and optional storage.');
  }
  const { name, version, permissions } = manifest;
  if (!label(name, 100) || name.includes('__MSG_') || typeof version !== 'string' || !versionParts(version)) {
    problem('The extension must have a plain name and a valid Chromium version.');
  }
  for (const [key, length] of [['description', 132], ['short_name', 32], ['author', 100]] as const) {
    if (manifest[key] !== undefined && !label(manifest[key], length)) problem('An extension manifest label is invalid.');
  }
  if (manifest.minimum_chrome_version !== undefined) {
    const minimum = versionParts(manifest.minimum_chrome_version);
    if (!minimum) problem('The minimum Chromium version field is invalid.');
    const current = versionParts(process.versions.chrome);
    if (current) {
      const difference = minimum.findIndex((value, index) => value !== current[index]);
      if (difference !== -1 && minimum[difference]! > current[difference]!) {
        problem('This extension requires a newer version of Chromium.');
      }
    }
  }
  if (permissions !== undefined && (!Array.isArray(permissions)
    || permissions.length > 1 || permissions.some(value => value !== 'storage'))) {
    problem('This release supports only the optional storage API permission.');
  }
  const sites = validateScripts(manifest, files);
  // Chromium receives the exact manifest interpreted for the consent dialog.
  const normalized = Buffer.from(JSON.stringify(manifest));
  if (managed && !raw.equals(normalized)) problem('The approved manifest changed. Remove it and select the trusted source again.');
  files.set('manifest.json', normalized);
  const access = Array.isArray(permissions) && permissions.length ? ['storage', ...sites] : [...sites];
  return Object.freeze({ name, version, manifestVersion: 3, permissions: Object.freeze(access) });
}

async function readBoundedFile(path: string, limit: number): Promise<Buffer> {
  const expected = await lstat(path, { bigint: true });
  if (!expected.isFile() || expected.nlink !== 1n) problem('Linked extension files are unsupported.');
  const file = await open(path, 'r');
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.dev !== expected.dev || info.ino !== expected.ino || info.nlink !== 1n) {
      problem('The extension file changed during review. Select it again.');
    }
    if (info.size > BigInt(limit)) problem('The extension exceeds the allowed size.');
    const size = Number(info.size);
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) problem('The extension changed during review. Select it again.');
    return buffer.subarray(0, offset);
  } finally {
    await file.close();
  }
}

async function packageSnapshot(path: string, managed = false): Promise<PackageSnapshot> {
  if (!isAbsolute(path)) problem('Select a local unpacked extension folder.');
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) problem('Select a regular local unpacked extension folder.');
  const root = await realpath(path);
  const files = new Map<string, Buffer>();
  let count = 0;
  let size = 0;

  async function visit(relative: string, level: number): Promise<void> {
    if (level > maxDepth) problem('The extension folders are nested too deeply.');
    const path = join(root, relative);
    if (await realpath(path) !== path) problem('Linked extension paths are unsupported.');
    const directory = await opendir(path);
    const names = new Set<string>();
    for await (const entry of directory) {
      if (++count > maxEntries) problem('The extension contains too many files or directories.');
      if (!safeSegment(entry.name) || names.has(entry.name.toLowerCase()) || entry.isSymbolicLink()) {
        problem('The extension contains an unsafe, duplicate or linked path.');
      }
      names.add(entry.name.toLowerCase());
      const target = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(target, level + 1);
        continue;
      }
      if (!entry.isFile() || !fileType.test(entry.name)) problem('The extension contains an unsupported file type.');
      const filePath = join(root, target);
      if (await realpath(filePath) !== filePath) problem('Linked extension paths are unsupported.');
      const limit = target === 'manifest.json' ? Math.min(maxPackageBytes - size, maxManifestBytes) : maxPackageBytes - size;
      const bytes = await readBoundedFile(filePath, limit);
      if (await realpath(filePath) !== filePath) problem('The extension paths changed during review.');
      files.set(target, bytes);
      size += bytes.length;
    }
  }

  await visit('', 0);
  const metadata = parseManifest(files, managed);
  const manifest = [...files.keys()].sort().map(path => [path, sha256(files.get(path)!)]);
  return { metadata, files, hash: sha256(JSON.stringify(manifest)) };
}

function hasCode(error: unknown, expectedCode: string): boolean {
  return object(error) && error.code === expectedCode;
}

function userError(error: unknown): ExtensionProblem {
  if (error instanceof ExtensionProblem) return error;
  if (hasCode(error, 'ENOENT')) return new ExtensionProblem('Extension files are missing. Select the unpacked folder again.');
  return new ExtensionProblem('The extension could not be read, saved or loaded by Chromium.');
}

function managedPath(profile: string, key: string): string {
  if (!digestFormat.test(key)) problem('Select the unpacked extension again to install it.');
  return `${sha256(profile)}/${key}`;
}

export class ExtensionManager {
  private readonly reviewed = new WeakMap<PreparedExtension, PackageSnapshot>();
  private readonly sessions = new WeakMap<Session, { profile: string; loaded: Map<string, string> }>();
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: ExtensionManagerOptions) {}

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const next = this.tail.then(action).catch((error: unknown) => { throw userError(error); });
    this.tail = next.then(() => undefined, () => undefined);
    return next;
  }

  async prepare(sourcePath: string): Promise<PreparedExtension> {
    try {
      const snapshot = await packageSnapshot(sourcePath);
      this.reviewed.set(snapshot.metadata, snapshot);
      return snapshot.metadata;
    } catch (error) {
      throw userError(error);
    }
  }

  private active(session: Session, profile: string): Map<string, string> {
    if (!session.isPersistent()) problem('Extensions require a persistent browsing profile.');
    const existing = this.sessions.get(session);
    if (existing && existing.profile !== profile) problem('The extension belongs to a different browsing profile.');
    if (existing) return existing.loaded;
    const loaded = new Map<string, string>();
    this.sessions.set(session, { profile, loaded });
    return loaded;
  }

  private async profileDirectory(profile: string, create = false): Promise<string> {
    const directory = resolve(this.options.directory);
    if (create) await mkdir(directory, { recursive: true });
    const rootInfo = await lstat(directory);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) problem('The managed extension directory is invalid.');
    const root = await realpath(directory);
    const location = join(root, sha256(profile));
    if (create) {
      await mkdir(location).catch((error: unknown) => {
        if (!hasCode(error, 'EEXIST')) throw error;
      });
    }
    const info = await lstat(location);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(location) !== location) {
      problem('The managed extension directory is invalid.');
    }
    return location;
  }

  private async checkedPackage(record: ExtensionRecord): Promise<string> {
    if (record.path !== managedPath(record.profile, record.key)) {
      problem('Select the unpacked extension again to install it.');
    }
    const directory = join(await this.profileDirectory(record.profile), record.key);
    const snapshot = await packageSnapshot(directory, true);
    const { name, version, manifestVersion, permissions } = snapshot.metadata;
    if (snapshot.hash !== record.key || name !== record.name || version !== record.version
      || manifestVersion !== record.manifestVersion || JSON.stringify(permissions) !== JSON.stringify(record.permissions)) {
      problem('The approved package changed. Remove it and select the trusted source again.');
    }
    return directory;
  }

  private replace(record: ExtensionRecord): void {
    const records = this.options.records().map(current => current.key === record.key && current.profile === record.profile
      ? record
      : current);
    this.options.save(records);
  }

  private async load(session: Session, loaded: Map<string, string>, record: ExtensionRecord): Promise<void> {
    if (record.path === '') problem('Select the unpacked extension again to install it.');
    const previous = loaded.get(record.key);
    if (previous && session.extensions.getExtension(previous)) return;
    const directory = await this.checkedPackage(record);
    const extension = await session.extensions.loadExtension(directory, { allowFileAccess: false });
    loaded.set(record.key, extension.id);
  }

  private unload(session: Session, loaded: Map<string, string>, record: ExtensionRecord): void {
    const id = loaded.get(record.key);
    if (!id) return;
    session.extensions.removeExtension(id);
    loaded.delete(record.key);
  }

  mount(session: Session, profile: string): Promise<void> {
    if (!session.isPersistent()) return Promise.resolve();
    return this.enqueue(async () => {
      const loaded = this.active(session, profile);
      const records = this.options.records().filter(record => record.enabled && record.profile === profile);
      const enabled = new Map(records.map(record => [record.key, record]));
      for (const [key, id] of loaded) {
        if (enabled.has(key)) continue;
        session.extensions.removeExtension(id);
        loaded.delete(key);
      }
      for (const record of records) {
        try {
          await this.load(session, loaded, record);
        } catch (error) {
          this.replace({ ...record, enabled: false, error: userError(error).message });
        }
      }
    });
  }

  private async storePackage(record: ExtensionRecord, snapshot: PackageSnapshot): Promise<void> {
    const directory = await this.profileDirectory(record.profile, true);
    const target = join(directory, record.key);
    try {
      await lstat(target);
      await this.checkedPackage(record);
      return;
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
    }
    const staged = await mkdtemp(join(directory, '.import-'));
    try {
      for (const [name, bytes] of snapshot.files) {
        const path = join(staged, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes, { flag: 'wx' });
      }
      await rename(staged, target);
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
  }

  install(session: Session, profile: string, prepared: PreparedExtension): Promise<ExtensionRecord> {
    return this.enqueue(async () => {
      const loaded = this.active(session, profile);
      const snapshot = this.reviewed.get(prepared);
      if (!snapshot) problem('Select and review the extension again before installing it.');
      const { name, version, manifestVersion, permissions } = snapshot.metadata;
      const key = snapshot.hash;
      if (this.options.records().some(record => record.key === key && record.profile === profile)) {
        problem('This extension package is already registered for the profile.');
      }
      const record: ExtensionRecord = {
        key, profile, path: managedPath(profile, key), name, version, manifestVersion,
        permissions: [...permissions], enabled: true, error: null,
      };
      await this.storePackage(record, snapshot);
      await this.load(session, loaded, record);
      try {
        const retained = this.options.records().filter(item => item.profile !== profile || item.path !== ''
          || item.name !== name || item.version !== version);
        this.options.save([...retained, record]);
      } catch (error) {
        this.unload(session, loaded, record);
        throw error;
      }
      this.reviewed.delete(prepared);
      return record;
    });
  }

  private record(profile: string, key: string): ExtensionRecord {
    const record = this.options.records().find(item => item.profile === profile && item.key === key);
    if (!record) problem('The extension is unavailable in this profile.');
    return record;
  }

  toggle(session: Session, profile: string, key: string, enabled: boolean): Promise<ExtensionRecord> {
    return this.enqueue(async () => {
      const loaded = this.active(session, profile);
      const record = this.record(profile, key);
      const next = { ...record, enabled, error: null };
      if (enabled) {
        try {
          await this.load(session, loaded, record);
        } catch (error) {
          this.replace({ ...record, enabled: false, error: userError(error).message });
          throw error;
        }
        try {
          this.replace(next);
        } catch (error) {
          if (!record.enabled) this.unload(session, loaded, record);
          throw error;
        }
      } else {
        this.replace(next);
        this.unload(session, loaded, record);
      }
      return next;
    });
  }

  remove(session: Session, profile: string, key: string): Promise<void> {
    return this.enqueue(async () => {
      const loaded = this.active(session, profile);
      const record = this.record(profile, key);
      this.options.save(this.options.records().filter(item => item.profile !== profile || item.key !== key));
      this.unload(session, loaded, record);
      if (!digestFormat.test(key) || record.path !== managedPath(profile, key)) return;
      try {
        const directory = join(await this.profileDirectory(profile), key);
        const stat = await lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(directory) !== directory) {
          problem('The extension was unregistered. Its stored path needs manual cleanup.');
        }
        await rm(directory, { recursive: true });
      } catch (error) {
        if (hasCode(error, 'ENOENT')) return;
        problem('The extension was unregistered, but its managed files could not be removed.');
      }
    });
  }
}
