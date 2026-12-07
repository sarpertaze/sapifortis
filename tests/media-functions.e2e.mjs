import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { active, delay, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const output = process.argv[2];
const executable = process.argv[3];
assert.ok(output, 'Provide a JSON evidence path. This test uses ffmpeg to generate disposable silent clips.');
const profile = await disposableDirectory();
const clips = new Map();
const rangeResponses = new Map();
const html = `<!doctype html><meta charset="utf-8"><title>Silent local media fixture</title>
  <style>body{margin:0}button{padding:6px}video{display:block;width:320px}</style>
  <button id="play">Play</button><button id="pause">Pause</button><button id="pip">Video PiP</button>
  <button id="document-pip">Document PiP</button><button id="fullscreen">Fullscreen</button><button id="seek">Seek</button>
  <video id="video" src="/silent-vp8.webm" controls muted loop><track src="/captions.vtt" kind="captions" srclang="en" label="English"></video>
  <script>
    const video = document.querySelector('video');
    const results = window.results = {};
    function bind(id, handler) {
      document.getElementById(id).addEventListener('click', async () => {
        results[id] = 'pending';
        try { results[id] = await handler() ?? 'ok'; }
        catch (error) { results[id] = { name: error.name, message: error.message }; }
      });
    }
    function attemptWithoutActivation(key, action) {
      Promise.resolve().then(action).then(() => results[key] = 'granted', (error) => results[key] = error.name);
    }
    video.addEventListener('loadedmetadata', () => {
      if (document.pictureInPictureEnabled) attemptWithoutActivation('videoWithoutActivation', () => video.requestPictureInPicture());
      if (window.documentPictureInPicture) attemptWithoutActivation('documentWithoutActivation', () => documentPictureInPicture.requestWindow());
    }, { once: true });
    bind('play', () => video.play());
    bind('pause', () => video.pause());
    bind('seek', () => { video.currentTime = 2; });
    bind('pip', async () => {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'closed'; }
      if (!document.pictureInPictureEnabled) return 'disabled';
      const window = await video.requestPictureInPicture();
      return { width: window.width, height: window.height };
    });
    bind('document-pip', async () => {
      if (!window.documentPictureInPicture) return 'not-exposed';
      if (documentPictureInPicture.window) { documentPictureInPicture.window.close(); return 'closed'; }
      const pictureWindow = await documentPictureInPicture.requestWindow({ width: 300, height: 200 });
      pictureWindow.document.body.textContent = 'Controlled document picture-in-picture';
      return { width: pictureWindow.innerWidth, height: pictureWindow.innerHeight, text: pictureWindow.document.body.textContent };
    });
    bind('fullscreen', () => video.requestFullscreen());
  </script>`;

const server = createServer((request, response) => {
  const video = clips.get(request.url);
  if (video) {
    const { bytes, contentType } = video;
    const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
    if (!request.headers.range) {
      return response.writeHead(200, { ...headers, 'Content-Length': bytes.length }).end(request.method === 'HEAD' ? undefined : bytes);
    }
    const range = /^bytes=(\d+)-(\d*)$/u.exec(request.headers.range);
    const start = Number(range?.[1]);
    const end = Math.min(range?.[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
    if (!range || !Number.isSafeInteger(start) || start > end) {
      return response.writeHead(416, { ...headers, 'Content-Range': `bytes */${bytes.length}` }).end();
    }
    const body = bytes.subarray(start, end + 1);
    rangeResponses.set(request.url, (rangeResponses.get(request.url) ?? 0) + 1);
    return response.writeHead(206, { ...headers, 'Content-Length': body.length, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }).end(body);
  }
  if (request.url === '/captions.vtt') {
    return response.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' }).end('WEBVTT\n\n00:00:00.000 --> 00:00:03.500\nControlled caption\n');
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
});
const report = { fixture: 'Loopback HTTP with byte ranges; generated silent video, WebVTT and disposable browser profile', checks: {} };
let browser;
try {
  for (const [file, contentType, options] of [
    ['silent-vp8.webm', 'video/webm', ['-an', '-c:v', 'libvpx']],
    ['silent-vp9.webm', 'video/webm', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-shortest', '-c:v', 'libvpx-vp9', '-c:a', 'libopus']],
    ['silent-h264.mp4', 'video/mp4', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart']],
  ]) {
    const target = join(profile, file);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x204A84:s=160x90:r=12:d=4',
      ...options, '-g', '12', target], { windowsHide: true });
    clips.set(`/${file}`, { bytes: await readFile(target), contentType });
  }
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/media`;
  report.mainBundleSha256 = createHash('sha256').update(await readFile(new URL('../dist/main/index.cjs', import.meta.url))).digest('hex');
  browser = await launchBrowser(profile, [], '.', executable);
  const { app, shell } = browser;
  const page = (expression) => app.evaluate(({ webContents }, { address, code }) => {
    const contents = webContents.getAllWebContents().find((entry) => entry.getURL() === address);
    return contents.executeJavaScript(code);
  }, { address: url, code: expression });
  const desktop = () => app.evaluate(({ BaseWindow, webContents }, address) => {
    const win = BaseWindow.getAllWindows().find((entry) => entry.contentView.children.some((view) => view.webContents?.getURL() === address));
    const contents = webContents.getAllWebContents().find((entry) => entry.getURL() === address);
    const view = win.contentView.children.find((entry) => entry.webContents === contents);
    return { fullscreen: win.isFullScreen(), bounds: view.getBounds(), nativeTabMuted: contents.isAudioMuted(),
      chromium: process.versions.chrome, electron: process.versions.electron };
  }, url);
  const input = ({ selector, keyCode, modifiers }) => app.evaluate(async ({ BaseWindow, webContents }, values) => {
    const contents = webContents.getAllWebContents().find((entry) => entry.getURL() === values.address);
    BaseWindow.getAllWindows().find((entry) => entry.contentView.children.some((view) => view.webContents === contents)).focus();
    contents.focus();
    if (values.keyCode) {
      contents.sendInputEvent({ type: 'keyDown', keyCode: values.keyCode, modifiers: values.modifiers });
      contents.sendInputEvent({ type: 'keyUp', keyCode: values.keyCode, modifiers: values.modifiers });
    } else {
      const point = await contents.executeJavaScript(`(() => {
        const { x, y, width, height } = document.querySelector(${JSON.stringify(values.selector)}).getBoundingClientRect();
        return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
      })()`);
      contents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    }
  }, { address: url, selector, keyCode, modifiers });
  const click = async (id) => {
    await page(`delete results[${JSON.stringify(id)}]`);
    await input({ selector: `#${id}` });
    return until(async () => {
      const result = await page(`results[${JSON.stringify(id)}]`);
      return result && result !== 'pending' && result;
    }, `${id} result`, 4000);
  };
  const probe = async (name, run) => {
    try { report.checks[name] = await run(); }
    catch (error) { report.checks[name] = { error: error.message }; }
    console.log(`${name} ${JSON.stringify(report.checks[name])}`);
  };

  assert.ok((await invoke(shell, { type: 'navigate', input: url })).ok);
  const tab = await until(async () => {
    const tab = active(await state(shell));
    return tab?.url === url && !tab.loading && !tab.error && tab;
  }, 'local media tab');
  await until(async () => (await desktop()).bounds.y >= 76 && (await page('video.readyState')) >= 2, 'decoded media and normal view');
  report.runtime = await desktop();
  report.capabilities = await page(`({ secureContext: isSecureContext, duration: video.duration, hasVideo: video.videoWidth > 0,
    videoPictureInPictureEnabled: document.pictureInPictureEnabled, documentPictureInPictureExposed: Boolean(window.documentPictureInPicture),
    mutedElement: video.muted, initiallyPaused: video.paused })`);
  await probe('playPause', async () => {
    assert.equal(await click('play'), 'ok');
    const afterPlay = await until(async () => (await page('video.currentTime')) > 0.15 && await page('video.currentTime'), 'video advance');
    assert.equal(await click('pause'), 'ok');
    const afterPause = await page('video.currentTime');
    await delay(350);
    assert.equal(await page('video.currentTime'), afterPause);
    assert.equal(await page('video.paused'), true);
    return { afterPlay, afterPause, paused: true };
  });
  await probe('seek', async () => {
    assert.equal(await click('seek'), 'ok');
    const position = await until(() => page('!video.seeking && Math.abs(video.currentTime - 2) < 0.1 && video.currentTime'), 'seek to 2 seconds');
    return { position, duration: await page('video.duration'), rangedResponses: rangeResponses.get('/silent-vp8.webm') ?? 0 };
  });
  await probe('playbackRateAndCaptions', async () => {
    await page(`video.playbackRate = 1.5; video.textTracks[0].mode = 'showing'`);
    const cues = await until(() => page(`Array.from(video.textTracks[0].cues ?? [], cue => cue.text).join(' ')`), 'loaded WebVTT');
    const position = await page('video.currentTime');
    assert.equal(await click('play'), 'ok');
    await until(() => page(`video.currentTime > ${position + 0.2}`), 'playback advanced at configured rate');
    assert.equal(await click('pause'), 'ok');
    assert.equal(await page('video.playbackRate'), 1.5);
    assert.equal(cues, 'Controlled caption');
    return { rate: 1.5, cues };
  });
  await probe('commonCodecs', async () => {
    const formats = {};
    for (const file of ['silent-vp9.webm', 'silent-h264.mp4']) {
      formats[file] = await page(`new Promise(resolve => {
        const test = document.createElement('video');
        test.muted = true;
        test.preload = 'auto';
        const finish = result => { clearTimeout(timer); test.removeAttribute('src'); test.load(); resolve(result); };
        const timer = setTimeout(() => finish({ error: 'No decoded frame within the deadline' }), 5000);
        test.addEventListener('error', () => finish({ error: test.error?.code }), { once: true });
        test.addEventListener('loadeddata', () => finish({ width: test.videoWidth, height: test.videoHeight, duration: test.duration }), { once: true });
        test.src = ${JSON.stringify('/' + file)};
      })`);
    }
    return formats;
  });
  await probe('f11', async () => {
    await input({ keyCode: 'F11' });
    await delay(350);
    const entered = (await desktop()).fullscreen;
    if (entered) { await input({ keyCode: 'F11' }); await delay(350); }
    return { entered, restored: !(await desktop()).fullscreen };
  });
  for (const [key, expected] of [['L', 'Search or enter a URL'], ['F', 'Find on page']]) {
    await probe(`fullscreenCtrl${key}`, async () => {
      assert.equal(await click('fullscreen'), 'ok');
      await until(async () => (await desktop()).fullscreen && (await page('document.fullscreenElement === video')), 'video fullscreen');
      await input({ keyCode: key, modifiers: ['control'] });
      const restored = await until(async () => {
        const state = await desktop();
        return !state.fullscreen && state.bounds.y >= 76 && !(await page('document.fullscreenElement !== null'));
      }, `Ctrl+${key} restored view`);
      const focus = () => shell.evaluate(() => ({ label: document.activeElement?.getAttribute('aria-label'), tag: document.activeElement?.tagName,
        placeholder: document.activeElement?.getAttribute('placeholder'), findVisible: Boolean(document.querySelector('.findbar')) }));
      try {
        await until(async () => (await focus()).label === expected, `Ctrl+${key} focused ${expected}`, 5000);
      } catch (error) {
        throw new Error(`${error.message}. ${JSON.stringify(await focus())}`);
      }
      const observed = await focus();
      if (key === 'F') await shell.keyboard.press('Escape');
      return { restored, focus: observed, expected };
    });
  }
  await probe('tabMute', async () => {
    const action = await invoke(shell, { type: 'tabs:mute', id: tab.id, muted: true });
    const nativeTabMuted = (await desktop()).nativeTabMuted;
    const restored = (await invoke(shell, { type: 'tabs:mute', id: tab.id, muted: false })).ok && !(await desktop()).nativeTabMuted;
    return { actionAccepted: action.ok, nativeTabMuted, restored };
  });
  await probe('videoPictureInPicture', async () => {
    const inactive = await page('results.videoWithoutActivation ?? null');
    const result = await click('pip');
    const entered = await page('document.pictureInPictureElement === video');
    const exit = entered ? await click('pip') : null;
    return { inactive, result, entered, exit, restored: !(await page('document.pictureInPictureElement !== null')) };
  });
  await probe('documentPictureInPicture', async () => {
    const inactive = await page('results.documentWithoutActivation ?? null');
    const result = await click('document-pip');
    const entered = await page('Boolean(window.documentPictureInPicture?.window)');
    const exit = entered ? await click('document-pip') : null;
    return { inactive, result, entered, exit, restored: !(await page('Boolean(window.documentPictureInPicture?.window)')) };
  });
  const checks = report.checks;
  for (const [name, result] of Object.entries(checks)) assert.ok(!result.error, `${name}: ${result.error}`);
  assert.ok(Object.values(checks.commonCodecs).every(result => result.width === 160 && result.height === 90));
  assert.equal(checks.f11.entered && checks.f11.restored, true);
  assert.equal(checks.tabMute.actionAccepted && checks.tabMute.nativeTabMuted && checks.tabMute.restored, true);
  assert.equal(checks.videoPictureInPicture.inactive, 'NotAllowedError');
  assert.equal(checks.videoPictureInPicture.entered && checks.videoPictureInPicture.restored, true);
  assert.equal(checks.documentPictureInPicture.entered, Boolean(executable));
} finally {
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  if (browser) await browser.app.close();
  await removeDisposable(profile);
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}
