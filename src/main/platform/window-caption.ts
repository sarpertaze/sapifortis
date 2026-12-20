import { nativeTheme, systemPreferences, type BaseWindow, type BaseWindowConstructorOptions, type WebContents } from 'electron';

const height = 36;
// Match the renderer's --shell and --text colors, including the two Adaptive palettes.
const palettes = {
  midnight: { color: '#211a3b', symbolColor: '#e8e5fa' },
  matrix: { color: '#0b1710', symbolColor: '#d5f5de' },
  nordic: { color: '#e8edf5', symbolColor: '#202c45' },
  silicon: { color: '#0b0b0c', symbolColor: '#f2f4f8' },
};
const windowThemes = new Map<BaseWindow, string>();

export function windowTheme(window: BaseWindow) {
  return windowThemes.get(window) ?? 'midnight';
}

function captionPalette(theme: string) {
  if (nativeTheme.shouldUseHighContrastColors) {
    return { color: systemPreferences.getColor('window'), symbolColor: systemPreferences.getColor('window-text') };
  }
  if (theme === 'adaptive') return nativeTheme.shouldUseDarkColors ? palettes.midnight : palettes.nordic;
  if (theme === 'matrix' || theme === 'nordic' || theme === 'silicon') return palettes[theme];
  return palettes.midnight;
}

export function windowCaptionOptions(): Pick<BaseWindowConstructorOptions, 'titleBarStyle' | 'titleBarOverlay'> {
  if (process.platform !== 'win32') return {};
  return { titleBarStyle: 'hidden', titleBarOverlay: { height, ...captionPalette('midnight') } };
}

export function keepEmbeddedContentClickable(contents: WebContents) {
  contents.on('dom-ready', () => {
    // Electron uses page-defined drag regions for native window hit testing.
    // Only the browser shell should define those regions.
    void contents.insertCSS('*, *::before, *::after { -webkit-app-region: none !important; }',
      { cssOrigin: 'user' }).catch(() => undefined);
  });
}

export function setWindowCaptionTheme(window: BaseWindow, theme: string) {
  if (process.platform !== 'win32' || window.isDestroyed() || windowThemes.get(window) === theme) return;
  if (!windowThemes.has(window)) window.once('closed', () => { windowThemes.delete(window); });
  windowThemes.set(window, theme);
  window.setTitleBarOverlay(captionPalette(theme));
}

if (process.platform === 'win32') {
  nativeTheme.on('updated', () => {
    for (const [window, theme] of windowThemes) {
      if (!window.isDestroyed()) window.setTitleBarOverlay(captionPalette(theme));
    }
  });
}
