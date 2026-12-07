import { createRequire } from 'node:module';

interface Notifications {
  read(): number;
  close(): void;
}

export interface WindowsResources {
  SystemMemoryNotifications?: new () => Notifications;
  unrestrictedNetwork?: () => Promise<boolean>;
  localDrive?: (root: string) => boolean;
  ordinaryPathEntry?: (path: string) => boolean;
  quarantineDownload?: (path: string) => Promise<void>;
  protectDownloadSource?: (bytes: Buffer, decrypt: boolean) => Promise<Buffer>;
  verifyWindowsUser?: (windowHandle: Buffer, message: string) => Promise<'verified' | 'denied' | 'unavailable'>;
  windowsLockVerificationAvailable?: (windowHandle: Buffer) => boolean;
  verifyWindowsUnlock?: (windowHandle: Buffer) => Promise<'verified' | 'denied' | 'unavailable'>;
}

export function loadWindowsResources(addonPath: string): WindowsResources {
  if (process.platform !== 'win32') return {};
  try {
    return createRequire(addonPath)(addonPath) as WindowsResources;
  } catch {
    return {};
  }
}
