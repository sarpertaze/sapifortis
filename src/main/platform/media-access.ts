import { BrowserWindow, dialog, type BaseWindow } from 'electron';
import { kinds, verdict, type Permission, type Rules } from './security-policy';

export interface Access {
  origin: string;
  revision: number;
  once: Set<string>;
  granted: Set<string>;
  pending: boolean;
  notice?: BrowserWindow;
}
export function freshAccess(origin = ''): Access {
  return { origin, revision: 0, once: new Set(), granted: new Set(), pending: false };
}
export function endAccess(access?: Access) {
  if (access?.notice && !access.notice.isDestroyed()) access.notice.destroy();
}

interface Target {
  access: Access;
  parent: BaseWindow;
  locale(): Promise<string>;
  rules: Rules;
  ephemeral: boolean;
  save(keys: Permission[], value: 'allow' | 'block'): void;
  update(): void;
  stop(): void;
  valid(): boolean;
}

const copy = {
  tr: [
    'Şimdi değil',
    'Bu sayfaya izin ver',
    'Engelle',
    'Her zaman izin ver',
    'Site izinleri',
    'İstenen erişim',
    'Mikrofon',
    'Kamera',
    'Konum',
    'Medya erişimi verildi',
    'Erişimi sonlandırmak için bu pencereyi kapatın.',
    'Erişimi sonlandırmak için sekme kapatılsın mı?',
    'İptal',
    'Sekmeyi kapat',
  ],
  sv: [
    'Inte nu',
    'Tillåt på den här sidan',
    'Blockera',
    'Tillåt alltid',
    'Webbplatsbehörigheter',
    'Begär åtkomst',
    'Mikrofon',
    'Kamera',
    'Plats',
    'Medieåtkomst beviljad',
    'Stäng detta fönster för att avsluta åtkomsten.',
    'Stäng fliken för att avsluta åtkomsten?',
    'Avbryt',
    'Stäng fliken',
  ],
  en: [
    'Not now',
    'Allow for this page',
    'Block',
    'Always allow',
    'Site permissions',
    'Requested access',
    'Microphone',
    'Camera',
    'Location',
    'Media access granted',
    'Close this window to end access.',
    'Close the tab and end media access?',
    'Cancel',
    'Close tab',
  ],
};
function notice(target: Target, text: string[]) {
  const { access, parent } = target;
  if (access.notice && !access.notice.isDestroyed()) return;
  const box = new BrowserWindow({
    width: 390,
    height: 116,
    resizable: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    parent,
    minimizable: false,
    maximizable: false,
    show: false,
    title: 'Sapifortis · ' + access.origin,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  });
  access.notice = box;
  box.setMenu(null);
  const wc = box.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  box.on('close', (event) => {
    event.preventDefault();
    if (
      dialog.showMessageBoxSync(box, {
        message: text[11],
        detail: access.origin,
        buttons: [text[12], text[13]],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      }) === 1
    )
      target.stop();
  });
  void box
    .loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(
          '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'"><style>body{font:14px system-ui;background:#19192b;color:white;margin:12px}b{color:#9dd6f9}</style><b>' +
            text[9] +
            '</b><br>' +
            text[10],
        ),
    )
    .then(() => {
      if (!box.isDestroyed()) box.showInactive();
    })
    .catch(() => target.stop());
}

export async function requestAccess(target: Target, permission: string, media?: string[]) {
  const keys = kinds(permission, media);
  const { access, rules, ephemeral, parent } = target;
  if (access.pending || !target.valid()) return false;
  if (!keys.length) return false;
  const locale = await target.locale();
  if (access.pending || !target.valid()) return false;
  const text = locale === 'tr' || locale === 'sv' ? copy[locale] : copy.en;
  const decision = verdict(keys, rules, access.once);
  if (decision === 'deny') return false;
  if (decision === 'ask') {
    if (permission === 'notifications') return false;
    access.pending = true;
    try {
      const buttons = text.slice(0, ephemeral ? 3 : 4);
      const result = await dialog.showMessageBox(parent, {
        type: 'question',
        title: 'Sapifortis · ' + text[4],
        message: access.origin,
        detail:
          text[5] + ' · ' + keys.map((key) => text[key === 'microphone' ? 6 : key === 'camera' ? 7 : 8]).join(' + '),
        buttons,
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (!target.valid() || keys.some((key) => rules[key] === 'block')) return false;
      if (result.response === 2) target.save(keys, 'block');
      if (result.response === 3 && !ephemeral) target.save(keys, 'allow');
      else if (result.response === 1) keys.forEach((key) => access.once.add(key));
      else return false;
    } finally {
      access.pending = false;
    }
  }
  if (permission === 'media') {
    keys.forEach((key) => access.granted.add(key));
    notice(target, text);
    target.update();
  }
  return true;
}
