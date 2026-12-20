import { createRequire } from 'node:module';
import path from 'node:path';
import type { ServiceContext } from './services/downloads.js';

const requireNative = createRequire(__filename);
export type PasswordOperation = 'export' | 'reveal' | 'copy' | 'sync' | 'recovery' | 'restore';
export type PasswordConsent = (owner: ServiceContext, locale: string, operation: PasswordOperation) => Promise<boolean>;

const prompts = {
  restore: {
    en: 'Verify your identity to access a local password backup on this PC.',
    tr: 'Bu bilgisayardaki yerel parola yedeğine erişmek için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att öppna den lokala lösenordskopian på datorn.',
    de: 'Bestätigen Sie Ihre Identität für den Zugriff auf die lokale Passwortsicherung.',
    fr: 'Vérifiez votre identité pour accéder à la sauvegarde locale des mots de passe.',
    es: 'Verifica tu identidad para acceder a la copia local de contraseñas.',
    pt: 'Confirme sua identidade para acessar o backup local de senhas.',
    ru: 'Подтвердите личность для доступа к локальной резервной копии паролей.',
    ar: 'تحقق من هويتك للوصول إلى النسخة الاحتياطية المحلية لكلمات المرور.',
    zh: '请验证身份以访问本机的密码备份。',
  },
  sync: {
    de: 'Bestätigen Sie Ihre Identität für die verschlüsselte Passwortsynchronisierung.',
    fr: 'Vérifiez votre identité pour synchroniser vos mots de passe chiffrés.',
    es: 'Verifica tu identidad para sincronizar las contraseñas cifradas.',
    pt: 'Confirme sua identidade para sincronizar as senhas criptografadas.',
    ru: 'Подтвердите личность для синхронизации зашифрованных паролей.',
    ar: 'تحقق من هويتك لمزامنة كلمات المرور المشفرة.',
    zh: '请验证身份以同步加密密码。',
    en: 'Verify your identity to enable encrypted password sync for this profile.',
    tr: 'Bu profilde şifreli parola eşitlemesini açmak için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att aktivera krypterad lösenordssynkronisering för profilen.',
  },
  recovery: {
    de: 'Bestätigen Sie Ihre Identität zum Speichern des privaten Wiederherstellungsschlüssels.',
    fr: 'Vérifiez votre identité pour enregistrer la clé de récupération privée.',
    es: 'Verifica tu identidad para guardar la clave privada de recuperación.',
    pt: 'Confirme sua identidade para salvar a chave privada de recuperação.',
    ru: 'Подтвердите личность для сохранения секретного ключа восстановления.',
    ar: 'تحقق من هويتك لحفظ مفتاح الاسترداد الخاص.',
    zh: '请验证身份以保存私人恢复密钥。',
    en: 'Verify your identity to save the private recovery key for this profile.',
    tr: 'Bu profilin gizli kurtarma anahtarını kaydetmek için kimliğinizi doğrulayın.',
    sv: 'Verifiera din identitet för att spara profilens privata återställningsnyckel.',
  },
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
      const labels: Record<string,string> = prompts[operation];
      const message = Object.hasOwn(labels,language) ? labels[language] : labels.en;
      const verified = await native.verifyWindowsConsent(owner.window.getNativeWindowHandle(), message);
      return verified === true && !owner.window.isDestroyed();
    } finally {
      inProgress = false;
    }
  };
}
