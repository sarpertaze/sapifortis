import { build as compile } from 'esbuild';
import { build as viteBuild } from 'vite';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './agent-catalog.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
if (process.platform==='win32') await import('./build-agent.mjs');
const dist = path.join(root, 'dist');
export const integrated = process.argv.includes('--local-integrated')
  ? await (await import('./bilgeulak-integrated.mjs')).stageIntegratedModel() : undefined;

await mkdir(dist, { recursive: true });
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const inventory = JSON.parse(await readFile(path.join(root, 'assets', 'languages', 'optional', 'inventory.json'), 'utf8'));
let origin = null;
if (process.env.SAPIFORTIS_LOCALE_ORIGIN) {
  const url = new URL(process.env.SAPIFORTIS_LOCALE_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Locale origin must be a credential-free HTTPS URL');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  origin = url.href;
}
await writeFile(path.join(dist, 'locale-catalog.json'), JSON.stringify({ version, origin, packs: inventory.packs }));
await Promise.all([
  compile({
    absWorkingDir: root,
    entryPoints: { 'credential-events': 'src/preload/credential-events.ts', 'html-drop': 'src/preload/html-drop.ts',
      main: 'src/main/index.ts', preload: 'src/preload/index.ts', 'translation-worker': 'src/main/translation-worker.ts' },
    bundle: true,
    define: { __BILGEULAK_BUILD_TRUST__: integrated ? JSON.stringify(integrated.trust) : 'undefined' },
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outdir: dist,
    outExtension: { '.js': '.cjs' },
    external: ['electron'],
    logLevel: 'info',
  }),
  viteBuild({
    configFile: false,
    root: path.join(root, 'src', 'renderer'),
    base: '/',
    publicDir: false,
    build: { outDir: path.join(dist, 'renderer'), emptyOutDir: true, target: 'chrome156' },
  }),
]);
await cp(path.join(root, 'assets', 'import-manifest.json'), path.join(dist, 'asset-import-manifest.json'));
await cp(path.join(root, 'src', 'preload', 'extension-context-menu.cjs'), path.join(dist, 'extension-context-menu.cjs'));
