import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, evidenceDirectory] = process.argv.slice(2);
assert.ok(executable && evidenceDirectory, 'Pass the unpacked Sapifortis.exe and the evidence directory.');
const out = resolve(evidenceDirectory);
const themes = ['midnight', 'matrix', 'nordic', 'silicon'];
const menuIcons = ['new-tab', 'new-window', 'private', 'tabs', 'workspace', 'bookmark', 'history', 'download',
  'reader', 'pdf', 'shield', 'extensions', 'memory', 'sidebar', 'model-hub', 'languages', 'settings', 'terminal'];
const toolbarIcons = ['bookmark', 'workspace', 'extensions', 'ai-core', 'shield', 'more'];
const fileHash = async filename => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
};
await mkdir(out, { recursive: true });
const browser = await launchPackagedFixture(executable);
try {
  await browser.shell.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const keys = [];
  for (const theme of themes) {
    assert.ok((await browser.evaluate(`window.sapifortis.invoke({type:'settings',patch:{theme:${JSON.stringify(theme)}, language:'en'}})`)).ok);
    await until(() => browser.evaluate(`Boolean(document.querySelector('.app[data-theme="' + ${JSON.stringify(theme)} + '"] #main-menu-trigger button'))`), `rendered ${theme}`);
    await browser.evaluate(`document.querySelector('#main-menu-trigger button').click()`);
    const readback = await until(() => browser.evaluate(`(() => {
      const popup = document.querySelector('[role="menu"]');
      if (!popup) return null;
      const icon = element => {
        const style = getComputedStyle(element);
        const button = element.closest('button');
        return { mask: style.maskImage, color: style.backgroundColor, decorative: element.getAttribute('aria-hidden'),
          label: button.getAttribute('aria-label') || button.textContent.trim() };
      };
      const rect = popup.getBoundingClientRect();
      return { menu: [...popup.querySelectorAll('[role="menuitem"] .icon')].map(icon),
        toolbar: [...document.querySelectorAll('.nav-actions .icon')].map(icon),
        viewport: { x:rect.x,y:rect.y,w:rect.width,h:rect.height, width:innerWidth,height:innerHeight } };
    })()`), 'open browser menu');
    for (const [actual, expected] of [[readback.menu, menuIcons], [readback.toolbar, toolbarIcons]]) {
      assert.equal(actual.length, expected.length);
      for (const [index, entry] of actual.entries()) {
        assert.match(entry.mask, new RegExp(`/${expected[index]}-[^/]+\\.svg`));
        assert.equal(entry.decorative, 'true');
        assert.ok(entry.label);
        assert.notEqual(entry.color, 'rgba(0, 0, 0, 0)');
      }
    }
    assert.ok(readback.viewport.x >= 0 && readback.viewport.y >= 0);
    assert.ok(readback.viewport.x + readback.viewport.w <= readback.viewport.width + 1);
    assert.ok(readback.viewport.y + readback.viewport.h <= readback.viewport.height + 1);
    const { data } = await browser.shell.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await writeFile(join(out, `${theme}.png`), Buffer.from(data, 'base64'));
    keys.push({ theme, ...readback });
    await browser.evaluate(`document.querySelector('.popup-scrim').click()`);
    await until(() => browser.evaluate(`!document.querySelector('[role="menu"]')`), 'closed browser menu');
  }
  assert.equal(new Set(keys.map(entry => entry.menu[0].color)).size, themes.length);
  const exeSha256 = await fileHash(browser.executable);
  const asarSha256 = await fileHash(join(dirname(browser.executable), 'resources', 'app.asar'));
  await writeFile(join(out, 'icons.json'), JSON.stringify({ exeSha256, asarSha256, runtime: browser.runtime, themes: keys }, null, 2));
  console.log('PASS 18 menu icons and six toolbar icons under four built-in themes, with accessible labels and screenshots.');
} finally { await browser.close(); }
