import { build as bundle } from 'esbuild';
import { build as buildShell } from 'vite';
import { createPublicKey } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';

const languageKeyFile = process.env.SAPIFORTIS_LANGUAGE_PUBLIC_KEY_FILE;
let languageKey = '';
if (languageKeyFile) {
  const metadata = await lstat(languageKeyFile);
  if (!metadata.isFile() || metadata.size > 1024) throw new Error('Invalid language distributor public key file.');
  const pem = await readFile(languageKeyFile, 'utf8');
  if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/u.test(pem)) {
    throw new Error('Language distributor input must be an Ed25519 SPKI public key in PEM format.');
  }
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Language distributor trust requires an Ed25519 public key.');
  languageKey = key.export({ type: 'spki', format: 'der' }).toString('base64');
}

await Promise.all([
  bundle({
    entryPoints: ['src/main/index.ts', 'src/preload/index.ts'],
    outdir: 'dist',
    outbase: 'src',
    entryNames: '[dir]/[name]',
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    bundle: true,
    define: { __SAPIFORTIS_LANGUAGE_PUBLIC_KEY__: JSON.stringify(languageKey) },
    external: ['electron', '@mozilla/readability', 'linkedom'],
  }),
  buildShell(),
]);
