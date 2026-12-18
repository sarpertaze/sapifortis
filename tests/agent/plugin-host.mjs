import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import path from 'node:path';

// Exercise the installed plugin registration. Never start a turn, send a message or request pairing.
export async function verifyHost({ cwd, env, market, tools, diagnostic, probeStatus = false }) {
  const child = spawn('codex.exe', ['app-server', '--stdio'], {
    cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  const pending = new Map();
  let next = 0;
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const answer = JSON.parse(line);
    if (!answer.method && pending.has(answer.id)) pending.get(answer.id)(answer);
  });
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => reject(new Error('Codex timeout: ' + method)), 20000);
    pending.set(id, answer => {
      clearTimeout(timer);
      pending.delete(id);
      if (answer.error) reject(new Error(method + ': ' + answer.error.message));
      else resolve(answer.result);
    });
    send({ id, method, params });
  });
  try {
    await request('initialize', {
      clientInfo: { name: 'sapifortis_plugin_test', title: 'Sapifortis plugin test', version: '1.0.0' },
      capabilities: { experimentalApi: true, requestAttestation: false }
    });
    send({ method: 'initialized', params: {} });
    const { plugin } = await request('plugin/read', {
      pluginName: 'sapifortis-browser', marketplacePath: path.join(market, '.agents/plugins/marketplace.json')
    });
    const presentation = { display: plugin.summary.interface?.displayName,
      icons: [plugin.summary.interface?.logo, plugin.summary.interface?.composerIcon].map(x => x && path.basename(x)),
      skills: plugin.skills.map(skill => skill.name), mcp: plugin.mcpServers };
    diagnostic(JSON.stringify(presentation));
    assert.deepEqual(presentation, {
      display: 'Sapifortis Browser', icons: ['sapifortis-icon-512.png', 'sapifortis-icon-128.png'],
      skills: ['sapifortis-browser:sapifortis-browser'], mcp: ['sapifortis']
    });
    const { thread } = await request('thread/start', { ephemeral: true, cwd, sandbox: 'read-only' });
    const { data } = await request('mcpServerStatus/list', { threadId: thread.id, serverName: 'sapifortis' });
    const server = data.find(s => s.pluginId === 'sapifortis-browser@sapifortis-local');
    assert.ok(server);
    diagnostic(JSON.stringify({ server: server.name, plugin: server.pluginId,
      runtime: server.runtimeStatus, count: Object.keys(server.tools).length }));
    assert.equal(server.name, 'sapifortis');
    assert.equal(server.toolsError, null);
    assert.equal(server.runtimeStatus, 'connected');
    assert.deepEqual(Object.keys(server.tools).sort(), tools.map(tool => tool.name).sort());
    if (probeStatus) {
      const { structuredContent: state, isError } = await request('mcpServer/tool/call', {
        threadId: thread.id, server: server.name, tool: 'session_status', arguments: {}
      });
      diagnostic(JSON.stringify({ status: state?.status, connected: state?.connected, version: state?.version }));
      if (isError) assert.equal(state?.status, 'browser_unavailable_or_busy');
      else {
        assert.equal(typeof state.connected, 'boolean');
        assert.equal(state.protocol, 1);
        assert.ok(state.groups.includes('bilgeulak'));
      }
    }
    if (process.env.SAPIFORTIS_PLUGIN_CLOSED_PROBE !== '1') return;
    // The portable manifest intentionally has no fixture flags. Only exercise
    // the absent-browser case after explicitly checking for a live listener.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      $ErrorActionPreference = 'Stop'
      $name = 'Sapifortis.AI.' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      if ((Get-Process -Name Sapifortis -ErrorAction SilentlyContinue) -or
          [IO.Directory]::GetFiles('\\.\pipe\', $name).Length) { throw 'Browser active. Closed probe refused.' }
    `], { windowsHide: true, timeout: 5000 });
    const result = await request('mcpServer/tool/call', {
      threadId: thread.id, server: server.name, tool: 'session_status', arguments: {}
    });
    diagnostic('session_status ' + result.structuredContent?.status);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent?.status, 'browser_unavailable_or_busy');
    assert.equal(result.structuredContent?.mayReplay, false);
  } finally {
    child.stdin.end();
    const force = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(force);
    lines.close();
  }
}
