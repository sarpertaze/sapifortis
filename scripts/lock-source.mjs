import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
// Read the staged bytes, including the repository's line-ending rules.
const files = {};
const git = (...args) => execFileSync('git', args, { maxBuffer: 128 * 1024 * 1024, windowsHide: true });
const names = git('ls-files', '-z').toString().split('\0').filter(name => name && name !== 'source-lock.json');
for (const name of names) {
  files[name] = createHash('sha256').update(git('show', ':' + name)).digest('hex');
}
const version = JSON.parse(git('show', ':package.json')).version;
writeFileSync('source-lock.json', JSON.stringify({ version, files }, null, 2) + '\n');
