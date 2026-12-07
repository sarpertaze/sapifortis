import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const revision = '1579b02545274244eb159d204218d8dfab37baf0';
const checksum = '4dbb399c78926173db017bf6305c2293193d6701def327ecb886790ec8016862';
const archiveBytes = 40_280_228;
const distUrl = `https://codeload.github.com/ggml-org/llama.cpp/tar.gz/${revision}`;
const root = fileURLToPath(new URL('..', import.meta.url));
const cache = join(tmpdir(), `sapifortis-llama-${revision}`);
const archive = join(cache, 'source.tar.gz');
const source = join(cache, `llama.cpp-${revision}`);
const stamp = join(cache, 'extracted-source.sha256');
const out = join(root, 'native', 'ai');
const build = join(cache, 'build-' + createHash('sha256').update(root).digest('hex').slice(0, 12));
const vulkanFlag = process.argv.indexOf('--vulkan-archive');
const vulkanArchive = vulkanFlag < 0 ? undefined : process.argv[vulkanFlag + 1];
if (vulkanFlag >= 0 && !vulkanArchive) throw new Error('Pass the pinned Vulkan archive after --vulkan-archive.');

function run(file, args) {
  const result = spawnSync(file, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${file} failed (exit ${result.status}).`);
}

async function check(path, bytes = archiveBytes, sha256 = checksum) {
  const hash = createHash('sha256');
  try {
    if ((await stat(path)).size !== bytes) return false;
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex') === sha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function download() {
  if (await check(archive)) return;
  const partial = `${archive}.${process.pid}.part`;
  try {
    const response = await fetch(distUrl, { redirect: 'error', signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw new Error(`llama.cpp source returned HTTP ${response.status}.`);
    let received = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        if (received > archiveBytes) done(new Error('The llama.cpp archive exceeds its verified size.'));
        else done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(partial, { flags: 'wx' }));
    if (!await check(partial)) throw new Error('The pinned llama.cpp archive failed SHA-256 verification.');
    await rename(partial, archive);
  } finally {
    await rm(partial, { force: true });
  }
}

const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
  'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
const visualStudio = spawnSync(vswhere, ['-latest', '-products', '*', '-requires',
  'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
{ encoding: 'utf8', windowsHide: true }).stdout?.trim();
const findCmake = spawnSync('cmake', ['--version'], { windowsHide: true });
const cmake = findCmake.status === 0 ? 'cmake' : visualStudio && join(visualStudio,
  'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake', 'CMake', 'bin', 'cmake.exe');
if (!cmake) throw new Error('CMake and the Visual Studio C++ x64 Build Tools are required to build the local AI worker.');

await mkdir(cache, { recursive: true });
await download();
const extractedRevision = await readFile(stamp, 'utf8').catch(() => '');
const sourcePresent = await stat(join(source, 'CMakeLists.txt')).then((file) => file.isFile(), () => false);
if (extractedRevision !== checksum || !sourcePresent) {
  run('tar.exe', ['-xzf', archive, '-C', cache]);
  await writeFile(stamp, checksum);
}
run(cmake, ['-S', join(root, 'crates', 'sapifortis-ai'), '-B', build, '-A', 'x64',
  '-DLLAMA_SOURCE_DIR=' + source]);
run(cmake, ['--build', build, '--config', 'Release', '--target', 'sapifortis-ai', '--parallel', '6']);
await mkdir(out, { recursive: true });
await copyFile(join(build, 'Release', 'sapifortis-ai.exe'), join(out, 'sapifortis-ai.exe'));
const notices = await Promise.all([
  readFile(join(source, 'LICENSE'), 'utf8'),
  readFile(join(source, 'licenses', 'LICENSE-jsonhpp'), 'utf8'),
  readFile(join(source, 'vendor', 'hash', 'xxhash', 'LICENSE'), 'utf8'),
  readFile(join(source, 'vendor', 'hash', 'sha256', 'LICENSE'), 'utf8'),
  ...[
    ['stb', 'stb_image.h', 'This software is available under 2 licenses'],
    ['miniaudio', 'miniaudio.h', 'This software is available as a choice of the following licenses'],
  ].map(async ([directory, name, marker]) => {
    const header = await readFile(join(source, 'vendor', directory, name), 'utf8');
    const offset = header.lastIndexOf(marker);
    if (offset < 0) throw new Error(`The license notice for ${name} is missing from the pinned source.`);
    return `${name}\n${header.slice(offset).trim()}`;
  }),
]);
await writeFile(join(out, 'LICENSE.txt'), notices.join('\n\n'));

if (vulkanArchive) {
  const manifest = JSON.parse(await readFile(join(root, 'src', 'main', 'ai', 'vulkan-bundle.json'), 'utf8'));
  const archivePath = resolve(vulkanArchive);
  if (manifest.revision !== revision || !await check(archivePath, manifest.bytes, manifest.sha256)) {
    throw new Error('The optional Vulkan archive failed its revision, size or SHA-256 check.');
  }
  const extracted = await mkdtemp(join(cache, 'vulkan-'));
  try {
    const files = Object.entries(manifest.files);
    run('tar.exe', ['-xf', archivePath, '-C', extracted, ...files.map(([name]) => name)]);
    for (const [name, record] of files) {
      if (!await check(join(extracted, name), record.bytes, record.sha256)) {
        throw new Error(`The pinned Vulkan file ${name} failed its size or SHA-256 check.`);
      }
    }
    run(cmake, ['--build', build, '--config', 'Release', '--target', 'sapifortis-ai-vulkan', '--parallel', '6']);
    const vulkanOut = join(out, 'vulkan');
    await mkdir(vulkanOut, { recursive: true });
    for (const [name] of files) await copyFile(join(extracted, name), join(vulkanOut, name));
    await copyFile(join(build, 'Release', 'sapifortis-ai-vulkan.exe'), join(vulkanOut, 'sapifortis-ai-vulkan.exe'));
  } finally { await rm(extracted, { recursive: true, force: true }); }
}
