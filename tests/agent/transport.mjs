import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFile, copyFile, mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const binary = path.join(root, '.cache/agent/SapifortisMCP.exe');
const catalog = JSON.parse(await readFile(path.join(root, '.cache/agent/tools.json'), 'utf8'));
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const cwd = await mkdtemp(path.join(tmpdir(), 'Sapifortis ölçüm '));
const copy = path.join(cwd, 'Sapifortis MCP.exe');
const other = path.join(cwd, 'altered.exe');
await copyFile(binary, copy);
assert.equal(await sha(binary), await sha(copy));
const children = new Set();
const env = { ...process.env, SAPIFORTIS_MCP_TEST_CHANNEL: randomUUID() };
function launch(args = ['--fixture'], file = copy) {
  const child = spawn(file, args, { windowsHide: true, cwd, stdio: 'pipe', env });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdin.on('error', () => {});
  const send = msg => child.stdin.write(JSON.stringify(msg) + '\n');
  const request = (id, method, params = {}) => send({ jsonrpc: '2.0', id, method, params });
  const call = (id, name = 'session_status', args = {}) => request(id, 'tools/call', { name, arguments: args });
  const next = async () => {
    const timer = setTimeout(() => child.kill(), 8000);
    try {
      const result = await lines.next();
      assert.equal(result.done, false, 'Missing helper output. ' + stderr);
      return JSON.parse(result.value);
    } finally { clearTimeout(timer); }
  };
  const exit = once(child, 'exit').then(([code]) => code);
  return { child, send, request, call, next, exit, stderr: () => stderr };
}
async function initialize(client, protocolVersion = '2025-11-25') {
  client.request(0, 'initialize', { protocolVersion, clientInfo: { name: 'Fake.exe', version: '99' }, capabilities: {} });
  const reply = await client.next();
  assert.equal(reply.id, 0);
  assert.equal(reply.result.protocolVersion, protocolVersion);
  client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
}
test('Windows x64 MCP transport with a synthetic Electron peer', { timeout: 35000 }, async t => {
  t.after(async () => {
    await Promise.all([...children].map(async child => {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }));
    for (const file of [copy, other]) {
      try { await unlink(file); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await rmdir(cwd);
  });
  t.diagnostic(JSON.stringify({ build: await sha(binary), launcher: process.version, tools: catalog.length }));
  await t.test('production broker rejects non-browser parent', async () => {
    const fake = launch(['--broker']);
    assert.equal(await fake.exit, 1);
    assert.match(fake.stderr(), /UnauthorizedAccessException/);
  });
  const client = launch();
  await t.test('bounded parser, protocol negotiation, exact catalog and invalid arguments', async () => {
    const oversized = launch();
    oversized.child.stdin.end('x'.repeat(65537) + '\n');
    assert.equal(await oversized.exit, 1);
    assert.ok(!oversized.stderr().includes('xxxx'));
    client.child.stdin.write('{\n');
    assert.equal((await client.next()).error.code, -32700);
    client.child.stdin.write("{'jsonrpc':'2.0','method':'ping','id':0}\n");
    client.child.stdin.write('{"jsonrpc":"2.0","id":0,"method":"ping","m\\u0065thod":"ping"}\n');
    assert.equal((await client.next()).error.code, -32700);
    assert.equal((await client.next()).error.code, -32700);
    client.call(1);
    assert.equal((await client.next()).error.code, -32602);
    const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    client.request('modern', 'server/discover', { _meta });
    assert.equal((await client.next()).error.code, -32601);
    const future = launch();
    future.request(2, 'initialize', { protocolVersion: '3000-01-01' });
    assert.equal((await future.next()).result.protocolVersion, '2025-11-25');
    future.child.stdin.end();
    assert.equal(await future.exit, 0);
    await initialize(client);
    client.request(3, 'tools/list');
    assert.equal(catalog.length, 53);
    assert.deepEqual((await client.next()).result.tools, catalog);
    client.call(4, 'not_a_tool');
    client.call(5, 'session_status', { identity: 'forged' });
    client.call(6, 'browser_navigate', { url: 'https://invalid.test' });
    for (let i = 4; i <= 6; i++) assert.equal((await client.next()).error.code, -32602);
    client.call(7);
    assert.equal((await client.next()).result.structuredContent.status, 'browser_unavailable_or_busy');
  });
  await t.test('retired model tools and unexpected Bilgeulak fields are rejected before dispatch', async () => {
    const operationId = 'model-test-1';
    const invalid = [
      ['models_list', {}],
      ['models_install', { operationId, modelId: 'medium' }],
      ['models_select', { operationId, modelId: 'light' }],
      ['models_verify', { operationId, modelId: 'light' }],
      ['bilgeulak_preview_action', { text: 'Group tabs', approve: true }],
      ['bilgeulak_translate', { text: 'Hello', source: 'en', target: 'invalid' }],
      ['models_list', { modelId: 'light' }],
      ['models_select', { operationId, modelId: 'nano' }],
      ['models_select', { operationId, modelId: 'medium-projector' }],
      ['models_verify', { operationId, modelId: 'community-model' }],
      ['models_install', { modelId: 'medium' }],
      ['models_install', { operationId, modelId: 'pro', url: 'https://invalid.test' }],
      ['models_install', { operationId, modelId: '../unknown.gguf' }],
    ];
    for (const [name, args] of invalid) {
      client.call(name, name, args);
      const reply = await client.next();
      assert.equal(reply.id, name);
      assert.equal(reply.error.code, -32602);
    }
  });
  const broker = launch(['--broker', '--fixture'], binary);
  assert.deepEqual(await broker.next(), { kind: 'ready' });
  await t.test('mismatched client image rejected before dispatch', async () => {
    await copyFile(copy, other);
    await appendFile(other, 'different');
    const mismatch = launch(['--fixture'], other);
    await initialize(mismatch);
    mismatch.call(0);
    assert.equal((await mismatch.next()).result.structuredContent.status, 'incompatible_or_untrusted_peer');
    mismatch.child.stdin.end();
    assert.equal(await mismatch.exit, 0);
  });
  let connection, launcher;
  await t.test('OS parent hash, JSON-RPC ID 0, cancellation and late-reply rejection', async () => {
    client.call(0, 'session_connect');
    const call = await broker.next();
    assert.equal(call.client.toLowerCase(), path.basename(process.execPath).toLowerCase());
    assert.equal(call.identity, await sha(process.execPath));
    assert.match(call.launcher, /^[a-f0-9]{64}$/);
    launcher = call.launcher;
    assert.equal(call.name, 'session_connect');
    connection = call.connection;
    const start = performance.now();
    client.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 0 } });
    assert.deepEqual(await broker.next(), { kind: 'cancel', connection, id: call.id });
    t.diagnostic('cancel relay ms ' + (performance.now() - start).toFixed(1));
    client.call(0);
    const retry = await broker.next();
    assert.notEqual(retry.id, call.id);
    broker.send({ connection, id: call.id, ok: true, data: { bogus: true } });
    broker.send({ connection: 'wrong', id: retry.id, ok: true, data: { bogus: true } });
    const data = { status: 'denied', message: 'İzin yok • å' };
    broker.send({ connection, id: retry.id, ok: false, data });
    const reply = await client.next();
    assert.equal(reply.id, 0);
    assert.equal(reply.result.isError, true);
    assert.deepEqual(reply.result.structuredContent, data);
    assert.deepEqual(JSON.parse(reply.result.content[0].text), data);
  });
  await t.test('every published schema round-trips through the synthetic peer', async () => {
    for (const { name, inputSchema } of catalog) {
      const args = Object.fromEntries(Object.entries(inputSchema.properties).map(([key, field]) => {
        const sample = field.enum?.[0] ?? (field.type === 'boolean' ? false : field.type === 'integer' ? field.minimum :
          key === 'url' ? 'https://example.invalid/' : 'a'.repeat(Math.max(1, field.minLength)));
        return [key, sample];
      }));
      client.call(name, name, args);
      const call = await broker.next();
      assert.equal(call.name, name);
      assert.deepEqual(call.args, args);
      broker.send({ connection, id: call.id, ok: true, data: { fixture: name } });
      const reply = await client.next();
      assert.equal(reply.id, name);
      assert.deepEqual(reply.result.structuredContent, { fixture: name });
    }
  });
  const second = launch();
  await t.test('busy channel, clean EOF and new connection identity', async () => {
    await initialize(second, '2025-06-18');
    second.call(1);
    assert.equal((await second.next()).result.structuredContent.status, 'browser_unavailable_or_busy');
    client.child.stdin.end();
    assert.equal(await client.exit, 0);
    assert.deepEqual(await broker.next(), { kind: 'closed', connection });
    second.call('new', 'session_reconnect');
    const call = await broker.next();
    assert.notEqual(call.connection, connection);
    assert.equal(call.launcher, launcher);
    broker.send({ connection: call.connection, id: call.id, ok: true, data: { status: 'paired' } });
    assert.equal((await second.next()).result.structuredContent.status, 'paired');
  });
  await t.test('broker EOF while request pending reports uncertain effect without replay', async () => {
    second.call('last', 'session_disconnect');
    assert.equal((await broker.next()).name, 'session_disconnect');
    broker.child.stdin.end();
    assert.equal(await broker.exit, 0);
    const reply = await second.next();
    assert.equal(reply.id, 'last');
    assert.deepEqual(reply.result.structuredContent, { status: 'effect_unknown', mayReplay: false });
    second.child.stdin.end();
    assert.equal(await second.exit, 0);
  });
});
