const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');

if (!process.versions.electron) {
  const { spawn } = require('node:child_process');
  const worker = spawn(require('electron'), [__filename, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });
  worker.on('error', error => { console.error(error.message); process.exitCode = 1; });
  worker.on('exit', (code, signal) => { process.exitCode = signal ? 1 : code ?? 1; });
  return;
}

const { app, session } = require('electron');
const [outputArg, adapterArg] = process.argv.slice(2);
if (!outputArg) throw new Error('Provide a JSON evidence output.');
const output = resolve(outputArg);
const profile = mkdtempSync(join(tmpdir(), 'sapifortis-headless-model-transport-'));
const sessions = join(profile, 'Chromium');
mkdirSync(sessions);
app.setPath('userData', profile);
app.setPath('sessionData', sessions);
const artifact = 'https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/' +
  '09816acd5d99df7be770d85ea30822623dab342c/SmolLM2-135M-Instruct-Q4_K_M.gguf';
const approved = new Set(['huggingface.co', 'us.aws.cdn.hf.co', 'eu.aws.cdn.hf.co', 'cas-bridge.xethub.hf.co',
  'cdn-lfs.huggingface.co', 'cdn-lfs-us-1.huggingface.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co']);
const evidence = { electron: process.versions.electron, chromium: process.versions.chrome,
  transport: adapterArg ? 'chromiumAssetFetch from application source' : 'Session.fetch manual redirect', attempts: [] };
let exitCode = 1;
app.on('quit', () => {
  // Remove only the fixture-created directory. Chromium can briefly retain a
  // handle at quit, in which case this isolated test directory is left intact.
  if (dirname(profile).toLowerCase() === tmpdir().toLowerCase()) {
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
});

app.whenReady().then(async () => {
  const assets = session.fromPartition('sapifortis-model-assets', { cache: false });
  assets.setPermissionCheckHandler(() => false);
  assets.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  assets.on('will-download', event => event.preventDefault());
  const fetchAsset = adapterArg ? require(resolve(adapterArg)).chromiumAssetFetch(assets) : (url, options) => assets.fetch(url.href, options);
  for (const query of ['', '?download=true']) {
    let url = new URL(artifact + query);
    const attempt = { query: query ? 'download=true' : 'none', hops: [] };
    evidence.attempts.push(attempt);
    try {
      for (let hop = 0; hop < 5; hop++) {
        if (url.protocol !== 'https:' || url.port || url.username || url.password || !approved.has(url.hostname)) {
          throw new Error('Unapproved destination');
        }
        const observed = { host: url.hostname };
        attempt.hops.push(observed);
        const response = await fetchAsset(url, {
          credentials: 'omit', referrer: '', referrerPolicy: 'no-referrer', redirect: 'manual',
          headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(25_000),
        });
        observed.status = response.status;
        observed.type = response.type;
        observed.contentLength = response.headers.get('content-length');
        const location = response.headers.get('location');
        if ([301, 302, 303, 307, 308].includes(response.status) && location) {
          await response.body?.cancel();
          url = new URL(location, url);
        } else {
          if (response.ok && response.body) {
            const reader = response.body.getReader();
            const { value } = await reader.read();
            observed.sampleBytes = value?.length ?? 0;
            await reader.cancel();
            exitCode = observed.sampleBytes ? 0 : exitCode;
          } else await response.body?.cancel();
          break;
        }
      }
    } catch (error) {
      attempt.error = {
        name: error.name, code: error.code, netCode: String(error.message).match(/ERR_[A-Z_]+/)?.[0],
        message: String(error.message).replace(/https?:\S+/g, '[URL]').slice(0, 160),
      };
    }
  }
}).finally(() => {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n');
  app.exit(exitCode);
});
