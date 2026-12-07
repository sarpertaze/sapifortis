import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';

export const chromeUrl = 'sapifortis://app/renderer.html';

export async function fixtureServer(articles = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fixture.test');
    requests.push({ url: url.pathname, language: req.headers['accept-language'], agent: req.headers['user-agent'] });
    if (url.pathname === '/favicon.png') {
      res.setHeader('Content-Type', 'image/png');
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/WRLJkUAAAAASUVORK5CYII=', 'base64'));
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url.pathname === '/set-cookie') res.setHeader('Set-Cookie', 'sapifortis_fixture=regular; SameSite=Lax; Path=/');
    const article = articles[url.pathname];
    const title = article?.title ?? (url.pathname === '/article' ? 'Sapifortis field notes' : 'Sapifortis fixture');
    const part = article?.text ?? 'Sapifortis fixture text records how researchers organize field measurements. The article has original words for the reader mode check.';
    let body = `<main><article><h1>${title}</h1>${`<p>${part}</p>`.repeat(9)}<a id="next" href="/second">Second page</a></article></main>`;
    if (url.pathname === '/unsolicited') body += '<script>window.fixturePopup = Boolean(window.open("/popup-target"));</script>';
    if (url.pathname === '/redirect') {
      res.writeHead(302, { Location: '/article' }).end();
      return;
    }
    const language = article ? ` lang="${article.language}"` : '';
    res.end(`<!doctype html><html${language}><head><title>${title}</title><link rel="icon" href="/favicon.png"></head><body>${body}</body></html>`);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`, requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

export async function until(probe, description, timeout = 9000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await delay(65);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

export async function disposableDirectory(kind = 'test') {
  return mkdtemp(path.join(os.tmpdir(), `sapifortis-${kind}-`));
}

export async function removeDisposable(directory) {
  const target = path.resolve(directory);
  if (path.dirname(target).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() ||
    !/^sapifortis-(test|benchmark)-[a-zA-Z0-9-]+$/.test(path.basename(target))) throw Error('Refusing to remove an outside directory.');
  await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}

export async function launchBrowser(profile, flags = [], application = '.', executablePath) {
  const env = { ...process.env, SAPIFORTIS_TEST_PROFILE: profile };
  const app = await _electron.launch({ args: [application, ...flags], env, executablePath, timeout: 20000 });
  try {
    const shell = await until(() => app.context().pages().find((page) => page.url() === chromeUrl), 'trusted renderer');
    await shell.locator('.app').waitFor();
    await shell.waitForFunction(async () => Boolean((await window.sapifortis?.getState()).tabs.length));
    return { app, shell };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export const state = (shell) => shell.evaluate(() => window.sapifortis.getState());
export const invoke = (shell, action) => shell.evaluate((value) => window.sapifortis.invoke(value), action);
export const active = (snapshot) => snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId);

export function pdfFixture(text = 'Sapifortis PDF fixture') {
  const content = `BT /F1 26 Tf 60 700 Td (${text}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 770] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let data = '%PDF-1.6\n';
  const offsets = [0];
  for (const [index, body] of objects.entries()) {
    offsets.push(data.length);
    data += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = data.length;
  data += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  data += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  data += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(data);
}
