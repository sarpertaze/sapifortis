import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const fixtureDirectory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(fixtureDirectory, '..', '..');
const cli = new Map(process.argv.slice(2).map(argument => {
  const split = argument.indexOf('=');
  return split < 0 ? [argument, true] : [argument.slice(0, split), argument.slice(split + 1)];
}));
assert.equal(process.platform, 'win32', 'This fixture requires native Windows controls.');
const strict = cli.has('--require-fixed');
const evidence = path.resolve(cli.get('--evidence') ?? path.join(root, 'evidence', 'local', 'installer-visual'));
const sourcePath = path.resolve(cli.get('--source') ?? path.join(root, 'build', 'installer.nsh'));
const temporaryParent = await realpath(os.tmpdir());
const stage = await mkdtemp(path.join(temporaryParent, 'sapifortis-nsis-visual-'));
const report = {
  status: 'pending', strict, source: sourcePath, startedAt: new Date().toISOString(),
  form: 'inert same-source MUI2 preview', frames: [], checkboxes: [], wizards: [], exits: [],
};
await mkdir(evidence, { recursive: true });

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function quote(value) {
  assert.ok(!/["\r\n]/u.test(value), 'Unexpected NSIS path characters.');
  return '"' + value + '"';
}

function macro(source, name, mandatory = true) {
  const found = new RegExp('^!macro ' + name + '\\b[^\\r\\n]*\\r?\\n[\\s\\S]*?^!macroend[^\\r\\n]*', 'mu').exec(source)?.[0];
  if (mandatory) assert.ok(found, 'Missing product page macro ' + name);
  return found ?? '';
}

function noopFinishActions(source) {
  return source.replace(/^(\s*Function (?:SapifortisStartBrowser|SapifortisCreateDesktopShortcut))\r?\n[\s\S]*?^(\s*FunctionEnd)\s*$/gmu,
    '$1\n$2');
}

function sanctionProjection(body) {
  assert.doesNotMatch(body, /(?:^|\n)[ \t]*(?:!system|!execute|!finalize|!uninstfinalize|WriteReg\w*|ReadReg\w*|DeleteReg\w*|Delete|RMDir|CreateShortCut|CopyFiles|Rename|Exec\w*|ShellExec\w*|WriteUninstaller|AbortWarning|InstallDirRegKey)\b/imu,
    'The page projection contains a product-side operation.');
  assert.doesNotMatch(body, /(?:StdUtils\.Exec|shell32::ShellExecute|advapi32::Reg|Kernel32::CreateProcess|SHChangeNotify)/iu,
    'The page projection contains an executable or registry side effect.');
  for (const command of body.match(/^[ \t]*File\b[^\r\n]*/gmu) ?? []) {
    assert.match(command, /^\s*File\s+"\/oname=\$PLUGINSDIR\\sapifortis-orbit\.bmp"\s+"\$\{SAPIFORTIS_ORBIT_SOURCE\}"\s*$/iu,
      'The page projection may only embed the approved animation bitmap.');
  }
}

async function toolPath() {
  const explicit = cli.get('--makensis');
  if (typeof explicit === 'string') return path.resolve(explicit);
  const cache = path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', 'nsis-3.0.4.1');
  const folders = (await readdir(cache, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name.startsWith('nsis-3.0.4.1-'));
  assert.equal(folders.length, 1, 'Pass --makensis when the cached packaging compiler is ambiguous.');
  return path.join(cache, folders[0].name, 'Bin', 'makensis.exe');
}

async function buildFixture() {
  const source = await readFile(sourcePath);
  report.installerSourceSha256 = digest(source);
  const text = source.toString('utf8');
  const styles = text.match(/^!define MUI_[^\r\n]+/gmu) ?? [];
  const strings = text.match(/^LangString Sapifortis[^\r\n]+/gmu) ?? [];
  assert.ok(strings.length && styles.length, 'The product localization and style definitions were not found.');
  const orbit = /^(?:;|#)\s*SAPIFORTIS_ORBIT_BEGIN\s*$(?:\r?\n)([\s\S]*?)^(?:;|#)\s*SAPIFORTIS_ORBIT_END\s*$/mu.exec(text)?.[1] ?? '';
  report.animationSource = Boolean(orbit);
  const pages = [
    macro(text, 'customWelcomePage'), noopFinishActions(macro(text, 'customFinishPage')),
    macro(text, 'customUnWelcomePage'), macro(text, 'customUninstallPage', false),
  ];
  const projectedAnimation = orbit
    ? '!define SAPIFORTIS_ORBIT_SOURCE ' + quote(path.join(root, 'assets', 'branding', 'nsis-orbit-frames.bmp')) + '\r\n' + orbit
    : '';
  const projection = [...styles, ...strings, projectedAnimation, ...pages].join('\r\n');
  sanctionProjection(projection);
  const visual = path.join(stage, 'product-visual-projection.nsh');
  await writeFile(visual, '\uFEFF' + projection);
  const options = require(path.join(root, 'build', 'nsis-options.cjs'));
  const asset = key => quote(path.join(root, options[key]));
  const contents = [
    'Unicode true', 'Name "Sapifortis Browser"', 'RequestExecutionLevel user',
    'OutFile ' + quote(path.join(stage, 'preview-install.exe')), 'InstallDir "$EXEDIR"',
    '!include "MUI2.nsh"', '!include "LogicLib.nsh"',
    '!define MUI_ICON ' + asset('installerIcon'), '!define MUI_UNICON ' + asset('uninstallerIcon'),
    '!define MUI_HEADERIMAGE', '!define MUI_HEADERIMAGE_BITMAP ' + asset('installerHeader'),
    '!define MUI_WELCOMEFINISHPAGE_BITMAP ' + asset('installerSidebar'),
    '!define MUI_UNWELCOMEFINISHPAGE_BITMAP ' + asset('uninstallerSidebar'),
    '!include ' + quote(visual),
    '!insertmacro customWelcomePage', '!insertmacro MUI_PAGE_INSTFILES', '!insertmacro customFinishPage',
    '!insertmacro customUnWelcomePage', '!insertmacro MUI_UNPAGE_INSTFILES',
    ...(pages[3] ? ['!insertmacro customUninstallPage'] : []),
    '!insertmacro MUI_UNPAGE_FINISH', '!insertmacro MUI_LANGUAGE "Swedish"',
    'Function .onInit', '  StrCpy $LANGUAGE 1053', 'FunctionEnd',
    'Function un.onInit', '  StrCpy $LANGUAGE 1053', 'FunctionEnd',
    // Only the generated inert sibling executable is written, under the private fixture directory.
    'Section', '  WriteUninstaller "$EXEDIR\\preview-uninstall.exe"', 'SectionEnd',
    'Section "Uninstall"', '  Sleep 120', 'SectionEnd', '',
  ].join('\r\n');
  const script = path.join(stage, 'preview.nsi');
  await writeFile(script, '\uFEFF' + contents);
  const makensis = await toolPath();
  await access(makensis);
  report.compiler = { executable: makensis, sha256: digest(await readFile(makensis)) };
  const built = await execute(makensis, ['/V3', script], { cwd: root, timeout: 30_000, windowsHide: true, maxBuffer: 256_000 });
  await writeFile(path.join(evidence, 'makensis.txt'), built.stdout + '\n' + built.stderr);
  report.previewSha256 = digest(await readFile(path.join(stage, 'preview-install.exe')));
}

function captureRecords(stdout) {
  const decode = value => Buffer.from(value, 'base64').toString('utf8');
  for (const line of stdout.split(/\r?\n/u)) {
    const [entry, ...columns] = line.split('\t');
    if (entry === 'isolated') report.neverOnInputDesktop = columns[0] === 'True';
    if (entry === 'motion') report.motion = {
      systemAnimationReadable: columns[0] === 'True', systemAnimation: Number(columns[1]) !== 0,
      highContrastReadable: columns[2] === 'True', highContrast: columns[3] === 'True',
    };
    if (entry === 'wizard') report.wizards.push({
      kind: columns[0], processId: Number(columns[1]), desktop: decode(columns[2]), title: decode(columns[3]),
    });
    if (entry === 'exit') report.exits.push({ kind: columns[0], code: Number(columns[1]) });
    if (entry === 'checkbox') report.checkboxes.push({
      label: decode(columns[0]), state: Number(columns[1]), enabled: columns[2] === 'True',
      bounds: columns.slice(3, 7).map(Number), background: '#' + columns[7], ink: columns[8] ? '#' + columns[8] : null,
      contrastRatio: Number(columns[9]),
    });
    if (entry === 'frame') report.frames.push({
      page: columns[0], index: Number(columns[1]), elapsedMs: Number(columns[2]), dimensions: columns.slice(3, 5).map(Number),
      area: columns.slice(5, 9).map(Number), sidebarSha256: columns[9], corner: columns[10], center: columns[11],
      animationControl: columns[12] === 'True', footprint: columns.slice(13, 15).map(Number),
      file: columns[0] + '-' + columns[1] + '.png',
    });
  }
}

try {
  await buildFixture();
  const csc = typeof cli.get('--csc') === 'string' ? path.resolve(cli.get('--csc'))
    : path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const capture = path.join(stage, 'Capture.exe');
  await execute(csc, ['/nologo', '/codepage:65001', '/platform:x64', '/reference:System.Drawing.dll', '/out:' + capture,
    path.join(fixtureDirectory, 'IsolatedWizardCapture.cs')], { cwd: root, timeout: 20_000, windowsHide: true, maxBuffer: 40_000 });
  try {
    const result = await execute(capture, [stage, evidence], {
      cwd: stage, timeout: 35_000, windowsHide: true, maxBuffer: 128_000,
    });
    captureRecords(result.stdout);
    await writeFile(path.join(evidence, 'capture.txt'), result.stdout + '\n' + result.stderr);
  } catch (error) {
    if (typeof error.stdout === 'string') captureRecords(error.stdout);
    await writeFile(path.join(evidence, 'capture.txt'), String(error.stdout ?? '') + '\n' + String(error.stderr ?? ''));
    throw error;
  }
  report.uninstallerSha256 = digest(await readFile(path.join(stage, 'preview-uninstall.exe')));
  assert.equal(report.neverOnInputDesktop, true);
  assert.deepEqual(report.exits, [{ kind: 'install', code: 0 }, { kind: 'uninstall', code: 0 }]);
  assert.deepEqual(report.checkboxes.map(item => item.label).sort(), ['Skapa en genväg på skrivbordet', 'Starta Sapifortis Browser'].sort());
  assert.ok(report.checkboxes.every(item => item.state === 0 && item.enabled));
  report.uniqueSidebarFrames = Object.fromEntries([...new Set(report.frames.map(item => item.page))].map(page => [
    page, new Set(report.frames.filter(item => item.page === page).map(item => item.sidebarSha256)).size,
  ]));
  // Changing pixels alone can also come from a clipped row of the animation.
  const animationPassed = page => {
    const full = report.frames.filter(frame => frame.page === page && frame.animationControl &&
      frame.footprint[1] >= frame.area[3] * .50);
    return full.length >= 4 && new Set(full.map(frame => frame.sidebarSha256)).size >= 3;
  };
  report.qualified = {
    finishContrast: report.checkboxes.every(item => item.contrastRatio >= 4.5),
    installWelcomeAnimation: animationPassed('install-welcome'),
    installFinishAnimation: animationPassed('install-finish'),
    uninstallWelcomeAnimation: animationPassed('uninstall-welcome'),
    uninstallFinishAnimation: animationPassed('uninstall-finish'),
  };
  report.status = !strict || Object.values(report.qualified).every(Boolean) ? 'captured' : 'visual-regression';
  process.exitCode = report.status === 'captured' ? 0 : 1;
} catch (error) {
  report.status = 'error';
  report.error = error instanceof Error ? error.message : String(error);
  if (typeof error.stdout === 'string') await writeFile(path.join(evidence, 'failure-stdout.txt'), error.stdout);
  if (typeof error.stderr === 'string') await writeFile(path.join(evidence, 'failure-stderr.txt'), error.stderr);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  const resolved = await realpath(stage);
  if (path.dirname(resolved) === temporaryParent && path.basename(resolved).startsWith('sapifortis-nsis-visual-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log(JSON.stringify({
    status: report.status, report: path.join(evidence, 'result.json'),
    frames: report.uniqueSidebarFrames, checkboxes: report.checkboxes, error: report.error,
  }));
}
