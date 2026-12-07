export const memoryModeIds = ['epic-light', 'ultra-light', 'light', 'balanced', 'fast', 'ultra-fast'] as const;
export type MemoryMode = typeof memoryModeIds[number];
export const defaultMemoryMode = 'epic-light';

interface MemoryProfile {
  name: string;
  idleMs: number;
  faviconBytes: number;
  faviconRequests: number;
  hints: number;
  hintDelayMs: number;
}

const kib = 1024;

export const memoryProfiles: Record<MemoryMode, MemoryProfile> = {
  'epic-light': {
    name: 'Default', idleMs: 5_000,
    faviconBytes: 64 * kib, faviconRequests: 1, hints: 0, hintDelayMs: 0,
  },
  'ultra-light': {
    name: 'Ultra Light', idleMs: 10_000,
    faviconBytes: 192 * kib, faviconRequests: 2, hints: 0, hintDelayMs: 0,
  },
  light: {
    name: 'Light', idleMs: 15_000,
    faviconBytes: 384 * kib, faviconRequests: 2, hints: 0, hintDelayMs: 0,
  },
  balanced: {
    name: 'Balanced', idleMs: 30_000,
    faviconBytes: 768 * kib, faviconRequests: 3, hints: 1, hintDelayMs: 450,
  },
  fast: {
    name: 'Heavy', idleMs: 60_000,
    faviconBytes: 1536 * kib, faviconRequests: 4, hints: 2, hintDelayMs: 275,
  },
  'ultra-fast': {
    name: 'Ultra Heavy', idleMs: 90_000,
    faviconBytes: 3 * 1024 * kib, faviconRequests: 6, hints: 4, hintDelayMs: 150,
  },
};

export const maxKeepActiveCapacity = 5;
export const defaultHeavyKeepActive = 0;
export const defaultUltraHeavyKeepActive = 2;

export function isUpperMode(mode: MemoryMode): boolean {
  return mode === 'fast' || mode === 'ultra-fast';
}

export type MemoryPressure = 'unknown' | 'normal' | 'low';
export type TabLifecycle = 'home' | 'lazy' | 'visible' | 'hidden' | 'sleeping' | 'discarded' | 'inactive' | 'restoring' | 'crashed' | 'failed';
export type TabProtection = 'active' | 'split' | 'pinned' | 'tab' | 'origin' | 'loading' | 'media' | 'download' | 'form' | 'unknown';
