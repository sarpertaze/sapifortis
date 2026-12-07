import { BaseWindow, screen, WebContentsView, type BrowserWindowConstructorOptions, type WebContents } from 'electron';
import { subframeAllowed } from './policy';

export const nativeDocumentPictureInPicture = process.versions.sapifortisDocumentPiP === '1';

function dimension(requested: number | undefined, fallback: number, minimum: number, maximum: number): number {
  const size = typeof requested === 'number' && Number.isFinite(requested) && requested > 0 ? Math.round(requested) : fallback;
  return Math.max(minimum, Math.min(size, maximum));
}

export function hostDocumentPictureInPicture(
  opener: BaseWindow, child: WebContents, origin: string, options: BrowserWindowConstructorOptions,
  onClosed: (window: BaseWindow) => void,
): BaseWindow {
  const { workArea } = screen.getDisplayMatching(opener.getBounds());
  const maximumWidth = Math.max(1, Math.floor(workArea.width * 0.8));
  const maximumHeight = Math.max(1, Math.floor(workArea.height * 0.8));
  const minimumWidth = Math.min(240, maximumWidth);
  const minimumHeight = Math.min(144, maximumHeight);
  const width = dimension(options.width, 360, minimumWidth, maximumWidth);
  const height = dimension(options.height, 240, minimumHeight, maximumHeight);
  const window = new BaseWindow({
    parent: opener, show: false, alwaysOnTop: true, skipTaskbar: true, title: `${new URL(origin).host} · Sapifortis`,
    minimizable: false, maximizable: false, fullscreenable: false,
    minWidth: minimumWidth, minHeight: minimumHeight, maxWidth: maximumWidth, maxHeight: maximumHeight,
    x: workArea.x + Math.max(0, workArea.width - width - 16),
    y: workArea.y + Math.max(0, workArea.height - height - 16),
    width, height,
  });
  try {
    // Chromium created the same-session child and owns its opener-document relationship.
    // An ordinary tab's IPC, download and permission ownership is never assigned to it.
    const closeAfterNavigation = (event: { preventDefault: () => void }) => {
      event.preventDefault();
      setImmediate(() => { if (!window.isDestroyed()) window.destroy(); });
    };
    child.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.on('will-navigate', closeAfterNavigation);
    child.on('will-frame-navigate', event => {
      if (event.isMainFrame) closeAfterNavigation(event);
      else if (!subframeAllowed(event.url)) event.preventDefault();
    });
    child.on('will-redirect', event => {
      if (event.isMainFrame) closeAfterNavigation(event);
      else if (!subframeAllowed(event.url)) event.preventDefault();
    });
    const view = new WebContentsView({ webContents: child });
    window.contentView.addChildView(view);
    const sizeView = () => {
      if (window.isDestroyed()) return;
      const { width, height } = window.getContentBounds();
      view.setBounds({ x: 0, y: 0, width, height });
    };
    window.on('resize', sizeView);
    child.once('destroyed', () => {
      if (!window.isDestroyed()) window.destroy();
    });
    child.on('render-process-gone', () => {
      if (!window.isDestroyed()) window.destroy();
    });
    window.once('closed', () => {
      onClosed(window);
      if (!child.isDestroyed()) child.close({ waitForBeforeUnload: false });
    });
    sizeView();
    window.showInactive();
    return window;
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    if (!child.isDestroyed()) child.close({ waitForBeforeUnload: false });
    throw error;
  }
}
