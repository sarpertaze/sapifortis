import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFile } from '@electron/asar';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(path.join(root, name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const lock = JSON.parse(read('source-lock.json'));

export function verifyVisuals(asar) {
  const visuals = Object.entries(lock.files).filter(([name]) => /^assets\/(backgrounds|branding|icons)\//.test(name));
  for (const scene of ['Glass-Drift', 'Molecular-Depth-Wide']) {
    for (const ext of ['png', 'webm']) {
      const file = 'assets/backgrounds/' + scene + '.' + ext;
      assert.ok(lock.files[file], 'Missing required visual hash: ' + file);
    }
  }
  for (const [name, digest] of visuals) {
    const bytes = asar ? extractFile(asar, path.normalize(name)) : read(name);
    assert.equal(sha(bytes), digest, 'Visual SHA-256 mismatch: ' + name);
  }
  return visuals.length;
}

export function sourceInfo(version) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  if (existsSync(path.join(root, '.git')) || process.env.GIT_DIR) {
    return { commit: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain') === '' };
  }
  assert.equal(version, lock.version, 'Archive version mismatch');
  for (const [name, digest] of Object.entries(lock.files)) {
    assert.ok(/^[\w./-]+$/.test(name) && name.split('/').every(part => part && part !== '..' && part !== '.'));
    assert.equal(sha(read(name)), digest, 'Archive SHA-256 mismatch: ' + name);
  }
  return { kind: 'archive', version, commit: null, clean: null,
    manifestSha256: sha(read('source-lock.json')), verifiedFiles: Object.keys(lock.files).length };
}
