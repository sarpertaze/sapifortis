import { createRequire } from 'node:module';
import path from 'node:path';
import type { ServiceContext } from './services/downloads.js';

const requireNative = createRequire(__filename);
const prompts = {
  en: 'Verify your identity to export Sapifortis passwords.',
  tr: 'Sapifortis parolalarını dışa aktarmak için kimliğinizi doğrulayın.',
  sv: 'Verifiera din identitet för att exportera lösenord från Sapifortis.',
};
type NativeConsent = { verifyWindowsConsent: (owner: Buffer, message: string) => Promise<boolean> };

export function createPasswordExportConsent(nativeRoot: string) {
  let inProgress = false;
  return async (owner: ServiceContext, locale: string) => {
    if (process.platform !== 'win32' || inProgress || owner.privateMode || owner.window.isDestroyed()) return false;
    inProgress = true;
    try {
      const native = requireNative(path.join(nativeRoot, 'privacy', 'privacy-shield.node')) as NativeConsent;
      const language = locale.toLowerCase().split('-')[0];
      const message = language === 'tr' ? prompts.tr : language === 'sv' ? prompts.sv : prompts.en;
      const verified = await native.verifyWindowsConsent(owner.window.getNativeWindowHandle(), message);
      return verified === true && !owner.window.isDestroyed();
    } finally {
      inProgress = false;
    }
  };
}
