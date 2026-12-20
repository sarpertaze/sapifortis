import type { ContextMenuParams, WebContents } from 'electron';

type MediaAction = 'play' | 'pause' | 'mute' | 'loop' | 'controls' | 'pip' | 'speed' | 'info' | 'png';

// Runs in a separate Chromium world. Never interpolate page strings into executable code.
async function atPoint(x: number, y: number, kind: string, action: MediaAction, rate: number, source: string) {
  const elements = document.elementsFromPoint(x, y);
  const node = elements.find((element) => {
    if (kind === 'canvas') return element instanceof HTMLCanvasElement;
    if (kind === 'image') return element instanceof HTMLImageElement && (!source || element.currentSrc === source);
    return (
      element instanceof HTMLMediaElement &&
      element.localName === kind &&
      (!source || element.currentSrc === source)
    );
  });
  if (node instanceof HTMLMediaElement) {
    switch (action) {
      case 'play':
        await node.play();
        break;
      case 'pause':
        node.pause();
        break;
      case 'loop':
        node.loop = !node.loop;
        break;
      case 'mute':
        node.muted = !node.muted;
        break;
      case 'controls':
        node.controls = !node.controls;
        break;
      case 'speed':
        node.playbackRate = rate;
        break;
      case 'pip':
        if (!(node instanceof HTMLVideoElement)) return false;
        if (document.pictureInPictureElement === node) await document.exitPictureInPicture();
        else await node.requestPictureInPicture();
        break;
      default:
        return false;
    }
    return true;
  }
  if (!(node instanceof HTMLImageElement || node instanceof HTMLCanvasElement)) return false;
  const width = node instanceof HTMLImageElement ? node.naturalWidth : node.width;
  const height = node instanceof HTMLImageElement ? node.naturalHeight : node.height;
  if (action === 'info') return width + ' × ' + height + ' px';
  if (action !== 'png' || !width || !height || width * height > 16777216) return false;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(node, 0, 0);
  // Chromium's origin-clean check also applies to the isolated world.
  return canvas.toDataURL('image/png');
}

export async function contextMedia(page: WebContents, params: ContextMenuParams, action: MediaAction, rate = 1) {
  if (page.isDestroyed() || params.frame !== page.mainFrame) return false;
  const zoom = page.getZoomFactor();
  const args = [
    params.x / zoom,
    params.y / zoom,
    params.mediaType,
    action,
    rate,
    params.srcURL.length <= 8192 ? params.srcURL : '',
  ];
  return page.executeJavaScriptInIsolatedWorld(
    1077,
    [
      {
        code: '(' + atPoint.toString() + ')(...' + JSON.stringify(args) + ')',
      },
    ],
    true,
  );
}
