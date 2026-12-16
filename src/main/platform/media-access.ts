import { dialog, type BaseWindow } from 'electron';
import { kinds, verdict, type Permission, type Rules } from './security-policy';

export interface Access {
  origin: string;
  revision: number;
  once: Set<string>;
  granted: Set<string>;
  pending: boolean;
}
export function freshAccess(origin = ''): Access {
  return { origin, revision: 0, once: new Set(), granted: new Set(), pending: false };
}

interface Target {
  access: Access;
  parent: BaseWindow;
  locale(): Promise<string>;
  rules: Rules;
  ephemeral: boolean;
  save(keys: Permission[], value: 'allow' | 'block'): void;
  update(): void;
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
  ],
};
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
    target.update();
  }
  return true;
}
