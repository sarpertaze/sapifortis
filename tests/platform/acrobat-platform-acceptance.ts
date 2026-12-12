import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { nativeImage } from 'electron';
import type { Debugger, Session, WebContents, WebFrameMain } from 'electron';

const builtinPdfOrigin = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
const defaultFixture = {
  marker: 'SAPIFORTIS PDF QUARTZ 7N4K',
  rectangles: [{ rgb: [16, 141, 157] }, { rgb: [179, 59, 146] }],
};

interface Fixture {
  marker: string;
  rectangles: readonly { rgb: readonly number[] }[];
}

interface Options {
  session: Session;
  activeContents: () => WebContents | undefined;
  navigate: (url: string) => Promise<unknown>;
  pdfUrl: string;
  linkUrl: string;
  expectedId: string;
  fixture?: Fixture;
}

interface ResponseEvent {
  type?: string;
  response?: {
    url: string;
    status: number;
    mimeType: string;
    headers: Record<string, string>;
  };
}

async function poll<T>(read: () => Promise<T | undefined> | T | undefined, timeoutMs = 6000): Promise<T | undefined> {
  const end = performance.now() + timeoutMs;
  do {
    const result = await read();
    if (result !== undefined) return result;
    await wait(80);
  } while (performance.now() < end);
}

function isFixtureResponse(event: ResponseEvent, target: string) {
  const response = event.response;
  if (event.type !== 'Document' || !response || response.url !== target || ![200, 206].includes(response.status)) return false;
  const header = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1];
  return header?.split(';')[0].trim().toLowerCase() === 'application/pdf';
}

function safelyReadFrames(contents: WebContents) {
  try {
    return contents.mainFrame.framesInSubtree;
  } catch {
    return [];
  }
}

async function inspectAdobe(frame: WebFrameMain | undefined, pdfUrl: string, marker: string) {
  if (!frame) return { documentMarker: false, matchingNativeStream: false, streamApi: false };
  try {
    return await frame.executeJavaScript('(' + async function read(expectedUrl: string, documentMarker: string) {
      const pageText = (root: Document | ShadowRoot): string => {
        const ordinary = root instanceof Document ? root.body?.innerText ?? '' : root.textContent ?? '';
        const shadows = Array.from(root.querySelectorAll('*')).slice(0, 900)
          .flatMap((element) => element.shadowRoot ? [element.shadowRoot.textContent ?? ''] : []);
        return [ordinary, ...shadows].join(' ');
      };
      const globals = globalThis as typeof globalThis & { chrome?: { mimeHandler?: {
        getStreamInfo?: () => Promise<{ originalUrl: string; mimeType: string; embedded: boolean; streamUrl: string }>;
      } } };
      const stream = globals.chrome?.mimeHandler;
      const streamApi = typeof stream?.getStreamInfo === 'function';
      const info = await Promise.race([stream?.getStreamInfo?.().catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500))]);
      return { documentMarker: pageText(document).includes(documentMarker), streamApi,
        matchingNativeStream: Boolean(info && info.originalUrl === expectedUrl && info.mimeType === 'application/pdf' &&
          info.embedded === false && typeof info.streamUrl === 'string' && info.streamUrl.length) };
    }.toString() + ')(' + JSON.stringify(pdfUrl) + ',' + JSON.stringify(marker) + ')') as {
      documentMarker: boolean;
      matchingNativeStream: boolean;
      streamApi: boolean;
    };
  } catch {
    return { documentMarker: false, matchingNativeStream: false, streamApi: false };
  }
}

async function raster(debuggerApi: Debugger, fixture: Fixture) {
  try {
    const reply = await debuggerApi.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
    if (typeof reply.data !== 'string') return undefined;
    const png = Buffer.from(reply.data, 'base64');
    const bitmap = nativeImage.createFromBuffer(png).toBitmap();
    const colorCounts = fixture.rectangles.map(() => 0);
    for (let index = 0; index < bitmap.length; index += 4) {
      for (const [colorIndex, { rgb: [red, green, blue] }] of fixture.rectangles.entries()) {
        if (bitmap[index] === blue && bitmap[index + 1] === green && bitmap[index + 2] === red &&
            bitmap[index + 3] === 255) colorCounts[colorIndex]++;
      }
    }
    return { sha256: createHash('sha256').update(png).digest('hex'), colorCounts };
  } catch {
    return undefined;
  }
}

export async function runAcrobatAcceptance(options: Options) {
  const { activeContents, expectedId, navigate, pdfUrl, linkUrl, session, fixture = defaultFixture } = options;
  const pdf = new URL(pdfUrl);
  const link = new URL(linkUrl);
  assert.ok(pdf.protocol === 'http:' && pdf.hostname === '127.0.0.1' && pdf.origin === link.origin &&
    !pdf.search && !pdf.hash && !link.search && !link.hash && pdf.pathname !== link.pathname,
  'Adobe acceptance requires distinct loopback fixture URLs within one origin.');
  assert.equal(expectedId, 'efaidnbmnnnibpcajpcglclefindmkaj');
  const viewerUrl = 'chrome-extension://' + expectedId + '/viewer.html';
  const extension = session.extensions.getExtension(expectedId);
  const identity = { expectedId, loadedId: extension?.id ?? null, version: extension?.version ?? null };
  await navigate(linkUrl);
  const contents = await poll(() => {
    const candidate = activeContents();
    if (candidate?.session === session && candidate.getURL() === linkUrl) return candidate;
  });
  assert.ok(contents, 'The ordinary browser tab did not load the fixture link page.');

  const debuggerApi = contents.debugger;
  const ownDebugger = !debuggerApi.isAttached();
  if (ownDebugger) debuggerApi.attach('1.3');
  let responseReceived = false;
  const observeResponse = (_event: unknown, method: string, params: ResponseEvent) => {
    if (method === 'Network.responseReceived' && isFixtureResponse(params, pdfUrl)) responseReceived = true;
  };
  debuggerApi.on('message', observeResponse);
  try {
    await debuggerApi.sendCommand('Network.enable');
    const point = await poll(async () => (await contents.executeJavaScript(`(() => {
      const anchor = document.querySelector('#open-pdf');
      if (!anchor || anchor.href !== ${JSON.stringify(pdfUrl)}) return;
      const bounds = anchor.getBoundingClientRect();
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      if (document.elementFromPoint(x, y) === anchor) return { x, y };
    })()`).catch(() => undefined)) as { x: number; y: number } | undefined);
    assert.ok(point, 'The ordinary PDF link was unavailable in the browser viewport.');

    async function inspect(requireClick: boolean) {
      assert.ok(contents && activeContents() === contents, 'The fixture moved to a different browser tab.');
      await poll(() => responseReceived ? true : undefined);
      await poll(() => safelyReadFrames(contents).some((frame) =>
        frame.url === viewerUrl || frame.url.startsWith(builtinPdfOrigin)) ? true : undefined, 4500);
      await wait(600);
      const frames = safelyReadFrames(contents);
      const adobe = frames.find((frame) => frame.url === viewerUrl);
      const chromiumViewer = frames.some((frame) => frame.url.startsWith(builtinPdfOrigin));
      const native = await inspectAdobe(adobe, pdfUrl, fixture.marker);
      const image = await raster(debuggerApi, fixture);
      const knownDocumentPixels = image?.colorCounts.every((count) => count >= 16) ?? false;
      const trustedClick = requireClick
        ? await contents.executeJavaScript("sessionStorage.getItem('pdfClickTrusted') === 'true'").catch(() => false) === true
        : null;
      const mainFramePdfUrl = contents.getURL() === pdfUrl;
      const passed = identity.loadedId === expectedId && responseReceived && mainFramePdfUrl && trustedClick !== false &&
        Boolean(adobe) && !chromiumViewer && native.matchingNativeStream && native.documentMarker && knownDocumentPixels;
      return { passed, mainFramePdfUrl, genuinePdfResponse: responseReceived, trustedClick,
        adobeFrame: Boolean(adobe), chromiumViewer, native, raster: image ?? null, knownDocumentPixels };
    }

    await debuggerApi.sendCommand('Input.dispatchMouseEvent', {
      ...point, type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1,
    });
    await debuggerApi.sendCommand('Input.dispatchMouseEvent', {
      ...point, type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1,
    });
    const linkResult = await inspect(true);
    responseReceived = false;
    await navigate(pdfUrl);
    const mimeResult = await inspect(false);
    return { identity, link: linkResult, mime: mimeResult, passed: linkResult.passed && mimeResult.passed };
  } finally {
    debuggerApi.removeListener('message', observeResponse);
    if (ownDebugger && debuggerApi.isAttached()) debuggerApi.detach();
  }
}
