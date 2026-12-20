import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { assertsHiddenPackage, CdpConnection } from '../../benchmarks/browser.mjs';

const exe = await realpath(process.argv[2]);
await assertsHiddenPackage(exe);
const root = await mkdtemp(join(tmpdir(), 'sapifortis-local-test-'));
const atlas = process.argv[3] && await realpath(process.argv[3]);
const file = atlas || join(root, 'İlk #1 %25.HTM');
await writeFile(join(root, 'module.js'), 'document.title="Loaded module"');
await writeFile(join(root, 'private.txt'), 'not a page asset');
if (!atlas) await writeFile(file, '<meta charset="utf-8"><title>Test</title><script type="module" src="module.js"></script>');
const sockets = [];
const start = performance.now();
const child = spawn(exe, ['--temporary-profile', '--hidden-test-window', '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1', file], { windowsHide: true, stdio: ['ignore','pipe','pipe'] });
const closed = once(child, 'exit');
let endpoint, log = '';
for (const stream of [child.stderr, child.stdout]) stream.on('data', data => {
  log = (log + data).slice(-2400);
  endpoint ??= log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/\S+)/)?.[1];
});
async function until(name, f, ms = 15000) {
  const limit = performance.now() + ms;
  do {
    if (child.exitCode !== null) throw Error('Premature exit ' + child.exitCode);
    const answer = await f();
    if (answer) return answer;
    await wait(80);
  } while (performance.now() < limit);
  throw Error('Timeout ' + name);
}
async function connect(url) {
  const socket = await CdpConnection.connect(url);
  sockets.push(socket);
  return (method, params) => socket.call(method, params, undefined, 90000);
}
async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue:true, awaitPromise:true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description);
  return result.result.value;
}
let browser;
try {
  browser = await connect(await until('launch', () => endpoint));
  const targets = () => fetch('http://' + new URL(endpoint).host + '/json/list').then(r => r.json());
  const page = async prefix => connect((await until(prefix, async () =>
    (await targets()).find(t => t.url.startsWith(prefix)), 90000)).webSocketDebuggerUrl);
  const shell = await page('sapifortis://app/');
  const state = () => evaluate(shell, 'window.sapifortis.invoke("browser.state")');
  await until('shell', () => evaluate(shell, '!!document.querySelector(".onboarding button.primary")'));
  await evaluate(shell, 'document.querySelector(".onboarding button.primary").click()');
  const viewer = await page('sapifortis-local://document/');
  const read = expression => evaluate(viewer, expression);
  assert.deepEqual(await read('[typeof process,typeof require,typeof sapifortis,typeof Buffer]'), Array(4).fill('undefined'));
  const initial = await state();
  assert.equal(initial.windowVisible, false);
  assert.equal(initial.url, pathToFileURL(file).href);
  assert.ok(initial.tabs.find(t => t.id === initial.activeId).isolated);
  if (atlas) {
    const media = await until('media', async () => {
      const result = await read('(()=>{const v=document.querySelector("video");return v && {title:document.title,ready:v.readyState,error:v.error?.code,width:v.videoWidth,height:v.videoHeight,duration:v.duration,loading:!!document.querySelector("#loading"),buttons:document.querySelectorAll("button").length}})()');
      if (result?.error) throw Error(JSON.stringify(result));
      return result?.ready >= 2 && !result.loading && result;
    }, 120000);
    const elapsedMs = Math.round(performance.now()-start);
    assert.ok(media.width && media.height && media.buttons && media.duration > 0);
    await read('document.querySelector("video").currentTime=1');
    await until('seek', () => read('(()=>{const v=document.querySelector("video");return v.currentTime>=1 && !v.seeking && v.readyState>=2})()'));
    console.log(JSON.stringify({bytes:(await stat(file)).size, elapsedMs, media, seek:true}));
  } else {
    await until('relative module', () => read('document.title === "Loaded module"'));
    assert.equal(await read('fetch("private.txt").then(r=>r.status)'), 404);
    assert.equal(await read('fetch("file:///C:/Windows/win.ini").then(()=>true,()=>false)'), false);
    assert.equal(await read('fetch("sapifortis://app/index.html").then(()=>true,()=>false)'), false);
    assert.equal(await read('fetch("https://example.invalid").then(()=>true,()=>false)'), false);
    await read('location.hash="film"');
    await until('fragment', async () => (await state()).url.endsWith('#film'));
    const second = join(root,'second.html');
    await writeFile(second,'<title>Second</title>');
    await until('omnibox', () => evaluate(shell, '!!document.querySelector(".omnibox input")'));
    await evaluate(shell, `(() => {
      const field = document.querySelector(".omnibox input");
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(pathToFileURL(second).href)});
      field.dispatchEvent(new InputEvent("input", { bubbles:true, inputType:"insertText" }));
    })()`);
    await evaluate(shell, 'document.querySelector(".omnibox").requestSubmit()');
    await until('address bar', async () => (await state()).url === pathToFileURL(second).href);
    const third = join(root,'third.html');
    await writeFile(third,'<title>Third</title>');
    assert.equal(await read('fetch("third.html").then(r=>r.status)'), 404);
    const drop = async (target, path) => {
      for (const type of ['dragEnter','dragOver','drop']) {
        await target('Input.dispatchDragEvent',{type,x:120,y:48,data:{items:[],files:[path],dragOperationsMask:1}});
      }
    };
    await drop(shell, third);
    await until('file drop', async () => (await state()).url === pathToFileURL(third).href);
    assert.equal((await state()).tabs.length, initial.tabs.length + 2);
    const thirdPage = await page('sapifortis-local://document/third.html');
    await until('page visible', async () => (await state()).pageVisible);
    await drop(thirdPage, second);
    await until('page drop', async () => (await state()).url === pathToFileURL(second).href);
    assert.equal((await state()).tabs.length, initial.tabs.length + 3);
    console.log('PASS direct launch, isolated DOM, ES module, blocked file access, fragment, file URL, file drop');
  }
} catch (error) {
  console.error(log.slice(-1200));
  throw error;
} finally {
  if (browser) await Promise.race([browser('Browser.close').catch(() => {}), wait(1000)]);
  for (const socket of sockets) socket.close();
  if (child.exitCode === null) await Promise.race([closed, wait(1500)]);
  if (child.exitCode === null) { child.kill(); await closed; }
  await rm(root, { recursive:true, force:true, maxRetries:3 });
}
