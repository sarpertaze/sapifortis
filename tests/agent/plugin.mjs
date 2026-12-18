import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { verifyHost } from './plugin-host.mjs';
import { catalog } from '../../src/shared/agent-catalog.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const output = path.join(root, '.cache/agent');
const readJson = filename => JSON.parse(readFileSync(filename, 'utf8'));
const { version } = readJson(path.join(root, 'package.json'));
const pluginVersion = readJson(path.join(root, 'integration/plugin/plugin.json')).version;
const id = 'sapifortis-browser@sapifortis-local';
const options = { windowsHide: true, encoding: 'utf8', timeout: 20000 };
const files = ['plugin.json', 'mcp.json', 'skills/sapifortis-browser/SKILL.md',
  'assets/sapifortis-icon-128.png', 'assets/sapifortis-icon-512.png', 'bin/SapifortisMCP.exe'];

function temporary(t) {
  const parent = realpathSync.native(tmpdir());
  const dir = mkdtempSync(path.join(parent, 'Sapifortis İzmir Å '));
  t.after(() => {
    assert.equal(path.dirname(dir), parent);
    assert.ok(path.basename(dir).startsWith('Sapifortis İzmir Å '));
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}

function extract(dir, local) {
  const archive = path.join(output, (local ? 'sapifortis-local-' : 'sapifortis-browser-') + pluginVersion + '-win-x64.zip');
  const expected = local ? ['.agents/plugins/marketplace.json', ...files.map(f => 'plugins/sapifortis-browser/' + f)] : files;
  const actual = execFileSync('tar.exe', ['-tf', archive], options).trim().split(/\r?\n/);
  assert.deepEqual(actual.sort(), [...expected].sort());
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:ZIP_SOURCE, $env:ZIP_DIR)'],
  { ...options, env: { ...process.env, ZIP_SOURCE: archive, ZIP_DIR: dir } });
}

function verifyPlugin(dir) {
  const manifest = readJson(path.join(dir, 'plugin.json'));
  const mcp = readJson(path.join(dir, 'mcp.json'));
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.equal(manifest.name, 'sapifortis-browser');
  assert.equal(manifest.version, version);
  assert.match(manifest.description, /53-tool/);
  const openai = manifest.extensions['com.openai'];
  assert.equal(openai.requires_local_executor, true);
  assert.equal(openai.interface.displayName, 'Sapifortis Browser');
  assert.ok(openai.interface.shortDescription.trim().length > 0 && openai.interface.shortDescription.length <= 30);
  for (const [slot, size] of [['composerIcon', 128], ['logo', 512]]) {
    const file = 'sapifortis-icon-' + size + '.png';
    assert.equal(openai.interface[slot], './assets/' + file);
    const icon = readFileSync(path.join(dir, openai.interface[slot]));
    assert.deepEqual(icon, readFileSync(path.join(root, 'assets/branding', file)));
    assert.equal(icon.readUInt32BE(16), size);
    assert.equal(icon.readUInt32BE(20), size);
  }
  const skill = readFileSync(path.join(dir, files[2]), 'utf8');
  const header = load(skill.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)[1]);
  assert.equal(header.name, manifest.name);
  assert.ok(header.description.trim());
  assert.deepEqual(mcp.mcpServers, {
    sapifortis: { type: 'stdio', command: './bin/SapifortisMCP.exe', args: [], cwd: '${PLUGIN_ROOT}' }
  });
  const exe = path.resolve(dir, mcp.mcpServers.sapifortis.command);
  assert.ok(readFileSync(exe).equals(readFileSync(path.join(output, 'SapifortisMCP.exe'))), 'Helper changed since packaging');
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'package-test', version: '1.0.0' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' }
  ].map(request => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n') + '\n';
  const replies = execFileSync(exe, [], { ...options, input, cwd: path.dirname(dir) }).trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0].result.serverInfo, { name: 'sapifortis', version });
  const tools = readJson(path.join(output, 'tools.json'));
  assert.deepEqual(replies[1].result.tools, tools);
  assert.equal(tools.length, 53);
  assert.deepEqual(tools, catalog.flatMap(row => row.tool ? [row.tool] : []));
  assert.equal(tools.filter(t=>t.name.startsWith('bilgeulak_')).length,13);
  assert.equal(tools.some(t=>t.name.startsWith('models_')),false);
  for (const tool of tools.filter(t=>t.name.startsWith('bilgeulak_'))) {
    assert.equal(tool.inputSchema.additionalProperties,false);
    assert.deepEqual([...tool.inputSchema.required].sort(),Object.keys(tool.inputSchema.properties).sort());
    assert.equal(tool.annotations.readOnlyHint,true);
    assert.equal(tool.annotations.openWorldHint,false);
  }
  for (const [, tool] of skill.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
    assert.ok(tools.some(t => t.name === tool), tool);
  }
  for (const tool of tools.filter(t=>t.name.startsWith('bilgeulak_'))) {
    assert.ok(skill.includes('`'+tool.name+'`'),tool.name);
  }
}

test('Portable ZIP extracts with official branding and launches from a different working directory', t => {
  const dir = temporary(t);
  extract(dir, false);
  verifyPlugin(dir);
});

test('Codex discovers, installs and removes the separate local marketplace package in isolation', async t => {
  const dir = temporary(t);
  const home = path.join(dir, 'Codex Özel');
  const market = path.join(dir, 'Yerel market');
  mkdirSync(home);
  mkdirSync(market);
  extract(market, true);
  // Keep automatic marketplace refreshes local to this throwaway installation.
  const env = { CODEX_HOME: home, GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['SystemRoot', 'Path', 'PATHEXT', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const cli = (...args) => execFileSync('codex.exe', args, { ...options, cwd: dir, env });
  t.diagnostic(cli('--version').trim());
  const list = () => JSON.parse(cli('plugin', 'list', '--marketplace', 'sapifortis-local', '--available', '--json'));
  cli('plugin', 'marketplace', 'add', market);
  assert.equal(list().available[0].pluginId, id);
  const installed = JSON.parse(cli('plugin', 'add', id, '--json'));
  assert.equal(installed.pluginId, id);
  assert.equal(installed.version, pluginVersion);
  assert.ok(realpathSync.native(installed.installedPath).startsWith(realpathSync.native(home) + path.sep));
  assert.equal(list().installed[0].enabled, true);
  verifyPlugin(installed.installedPath);
  await verifyHost({ cwd: dir, market, env,
    tools: readJson(path.join(output, 'tools.json')), diagnostic: msg => t.diagnostic(msg) });
  cli('plugin', 'remove', id);
  assert.equal(list().installed.length, 0);
  assert.ok(!existsSync(installed.installedPath));
  cli('plugin', 'marketplace', 'remove', 'sapifortis-local');
  assert.ok(!cli('plugin', 'marketplace', 'list').includes('sapifortis-local'));
});
