export const coreDisplayLocales = ['en-US', 'tr', 'sv'] as const;
export const optionalDisplayLocales = ['de', 'fr', 'es', 'pt-BR', 'ru', 'ar', 'zh-CN'] as const;
export const displayLocales = [...coreDisplayLocales, ...optionalDisplayLocales] as const;
export type CoreDisplayLocale = typeof coreDisplayLocales[number];
export type OptionalDisplayLocale = typeof optionalDisplayLocales[number];
export type DisplayLocale = typeof displayLocales[number];

export const localeNames: Record<DisplayLocale, string> = {
  'en-US': 'English', tr: 'Türkçe', sv: 'Svenska', de: 'Deutsch', fr: 'Français', es: 'Español',
  'pt-BR': 'Português (Brasil)', ru: 'Русский', ar: 'العربية', 'zh-CN': '简体中文',
};

export const localeResourceSchema = 1;

export function isOptionalDisplayLocale(value: unknown): value is OptionalDisplayLocale {
  return typeof value === 'string' && (optionalDisplayLocales as readonly string[]).includes(value);
}

export function isDisplayLocale(value: unknown): value is DisplayLocale {
  return typeof value === 'string' && (displayLocales as readonly string[]).includes(value);
}

export function coreLanguage(locale: DisplayLocale): 'en' | 'tr' | 'sv' {
  return locale === 'tr' || locale === 'sv' ? locale : 'en';
}

export interface LocaleDictionary {
  schema: typeof localeResourceSchema;
  locale: OptionalDisplayLocale;
  strings: Record<string, string>;
}

export interface LanguagePackStatus {
  id: DisplayLocale;
  source: 'core' | 'bundled' | 'managed' | 'unavailable';
  verified: boolean;
  revision?: number;
  bytes?: number;
  translatedKeys?: number;
  error?: string;
}

export interface LanguageSnapshot {
  packs: LanguagePackStatus[];
  strings?: Record<string, string>;
  trustAvailable: boolean;
}
