export const offlineTranslationTextLimit = 1_000;
export const coreTranslationPairs = ['en-tr', 'tr-en', 'en-sv', 'sv-en'] as const;
export const optionalTranslationLanguages = ['de', 'fr', 'es', 'pt', 'ru', 'ar', 'zh', 'it', 'nl', 'pl'] as const;
export const translationLanguages = ['en', 'tr', 'sv', ...optionalTranslationLanguages] as const;
export type TranslationLanguage = typeof translationLanguages[number];
type NonEnglish = Exclude<TranslationLanguage, 'en'>;
export type TranslationPairId = `en-${NonEnglish}` | `${NonEnglish}-en`;
export type TranslationRouteId = `${TranslationLanguage}-${TranslationLanguage}`;
export const translationPairIds: readonly TranslationPairId[] = [...coreTranslationPairs,
  ...optionalTranslationLanguages.flatMap((code): TranslationPairId[] => [`en-${code}`, `${code}-en`])];
export const translationLanguageNames: Record<TranslationLanguage, string> = {
  en: 'English', tr: 'Türkçe', sv: 'Svenska', de: 'Deutsch', fr: 'Français', es: 'Español',
  pt: 'Português', ru: 'Русский', ar: 'العربية', zh: '简体中文', it: 'Italiano', nl: 'Nederlands', pl: 'Polski',
};

export function translationDirection(route: TranslationRouteId): [TranslationLanguage, TranslationLanguage] {
  return route.split('-') as [TranslationLanguage, TranslationLanguage];
}

export function isTranslationRoute(value: unknown): value is TranslationRouteId {
  if (typeof value !== 'string') return false;
  const [from, to, extra] = value.split('-');
  return extra === undefined && from !== to && translationLanguages.some(code => code === from) && translationLanguages.some(code => code === to);
}

export function translationSteps(route: TranslationRouteId): TranslationPairId[] {
  const [from, to] = translationDirection(route);
  if (from === 'en' || to === 'en') return [route as TranslationPairId];
  return [`${from}-en`, `en-${to}`];
}

export interface TranslationPairStatus {
  id: TranslationPairId;
  bytes: number;
  receivedBytes?: number;
  state: 'not-installed' | 'installing' | 'installed' | 'invalid';
  bundled?: true;
}

export interface OfflineTranslationResult {
  pair: TranslationRouteId;
  text: string;
  sourceTitle: string;
  truncated: boolean;
}
