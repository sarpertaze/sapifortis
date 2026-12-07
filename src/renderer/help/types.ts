export type HelpLanguage = 'en' | 'tr' | 'sv';
export type ArticleCopy = readonly [
  title: string, summary: string, searchTerms: string, steps: readonly string[], outcome: string,
];
