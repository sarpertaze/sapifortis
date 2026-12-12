import { createRequire } from 'node:module';
import path from 'node:path';
import type { ServiceContext } from './services/downloads.js';

const requireNative = createRequire(__filename);
export type PasswordOperation = 'export' | 'reveal' | 'copy';
export type PasswordConsent = (owner: ServiceContext, locale: string, operation: PasswordOperation) => Promise<boolean>;

const prompts = {
  reveal: {
    en: 'Verify your identity to show the selected Sapifortis password.',
    tr: 'Seçili Sapifortis parolasını görmek için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att visa det valda lösenordet i Sapifortis.',
  },
  copy: {
    en: 'Verify your identity to copy the selected Sapifortis password to the clipboard.',
    tr: 'Seçili Sapifortis parolasını panoya kopyalamak için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att kopiera det valda lösenordet i Sapifortis.',
  },
  export: {
    en: 'Verify your identity to export Sapifortis passwords.',
    tr: 'Sapifortis parolalarını dışa aktarmak için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att exportera lösenord från Sapifortis.',
  },
};
type NativeConsent = { verifyWindowsConsent: (owner: Buffer, message: string) => Promise<boolean> };

export function createPasswordConsent(nativeRoot: string): PasswordConsent {
  let inProgress = false;
  return async (owner, locale, operation) => {
    if (process.platform !== 'win32' || inProgress || owner.privateMode || owner.window.isDestroyed()) return false;
    inProgress = true;
    try {
      const native = requireNative(path.join(nativeRoot, 'privacy', 'privacy-shield.node')) as NativeConsent;
      const language = locale.toLowerCase().split('-')[0];
      const message = prompts[operation][language === 'tr' || language === 'sv' ? language : 'en'];
      const verified = await native.verifyWindowsConsent(owner.window.getNativeWindowHandle(), message);
      return verified === true && !owner.window.isDestroyed();
    } finally {
      inProgress = false;
    }
  };
}
