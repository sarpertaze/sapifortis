import { helpTopicIds, shortcutReference, terminalReference, topicMetadata, type HelpCategory, type HelpTopic } from '../../shared/help';
import { translate } from '../i18n';
import { english } from './en';
import { swedish } from './sv';
import { turkish } from './tr';
import type { ArticleCopy, HelpLanguage } from './types';

export const helpCatalogVersion = 1;
export const helpArticles: Record<HelpLanguage, Record<HelpTopic, ArticleCopy>> = { en: english, tr: turkish, sv: swedish };
const reference = { 'browser-commands': terminalReference, 'keyboard-shortcuts': shortcutReference } as const;
export function helpLanguage(language: string): HelpLanguage {
  return language === 'tr' || language === 'sv' ? language : 'en';
}

function normalize(text: string, language: HelpLanguage): string {
  return text.normalize('NFC').toLocaleLowerCase(language).trim().replace(/\s*\+\s*/gu, '+').replace(/\s+/gu, ' ');
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/gu, 'i');
}

const indexes = Object.fromEntries(Object.entries(helpArticles).map(([locale, articles]) => {
  const language = helpLanguage(locale);
  return [language, helpTopicIds.map(id => {
    const [title, summary, terms, steps, outcome] = articles[id];
    const refs = id === 'browser-commands' || id === 'keyboard-shortcuts' ? reference[id] : [];
    const keys = [...(topicMetadata[id].codes ?? []), ...refs.flatMap(([input, description]) => [
      input, input.replace(/ <[^>]+>$/u, ''), translate(language, description),
    ])].map(key => normalize(key, language));
    const heading = normalize(title, language);
    const labels = normalize([title, summary, terms, ...keys].join(' '), language);
    return { id, heading, keys, labels: fold(labels), text: fold(normalize([labels, ...steps, outcome].join(' '), language)) };
  })];
})) as Record<HelpLanguage, { id: HelpTopic; heading: string; keys: string[]; labels: string; text: string }[]>;

export function searchHelp(language: HelpLanguage, input: string, category?: HelpCategory): HelpTopic[] {
  const query = normalize(input.slice(0, 160), language);
  const entries = indexes[language].filter(({ id }) => !category || topicMetadata[id].category === category);
  if (!query) return entries.map(({ id }) => id);
  const plain = fold(query);
  const words = plain.match(/[\p{L}\p{N}]+/gu) ?? [plain];
  const score = ({ heading, keys, labels, text }: typeof entries[number]): number => {
    if (heading === query) return 100;
    if (keys.includes(query)) return 95;
    if (fold(heading) === plain) return 90;
    if (keys.some(key => fold(key) === plain)) return 85;
    if (labels.includes(plain)) return 70;
    if (words.every(word => labels.includes(word))) return 60;
    if (text.includes(plain)) return 40;
    return words.every(word => text.includes(word)) ? 25 : 0;
  };
  return entries.map(entry => ({ id: entry.id, score: score(entry) }))
    .filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ id }) => id);
}
