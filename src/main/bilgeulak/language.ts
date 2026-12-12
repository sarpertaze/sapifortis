import { languages, type Language } from '../../shared/bilgeulak';

export function localeCode(value?: string): Language {
  if (value === 'zh-CN') return 'zh-Hans';
  return languages.find(l => l === value) ?? 'en';
}
export type Translate = (payload: {text:string; source:string; target:string}) => Promise<{text:string}>;
export const pair = (language:Language) => language === 'zh-Hans' ? 'zh' : language;

// Translators only see local stand-ins, never the protected values.
// Used for display and retrieval only. Command authority always requires original-text verification.
const literal = /https?:\/\/[^\s<>"”]+|(?:[a-z]:\\|\\\\)[^\r\n"”]*|["“][^"”\r\n]+["”]|\b[\w-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b|\b(?:Sapifortis(?: Bilgeulak| Browser| Help Center)?|ChatGPT|YouTube|SADE)\b|\b[A-Z][A-Z_]+[-_]\d+|\p{Nd}+(?:[.,:/-]\p{Nd}+)*[%٪]?|[%٪]\p{Nd}+|\[\[[^\]\r\n]*\]\]/giu;

type Slot = { marker: string; raw: string; end: number };

// Consecutive values are one opaque tuple. This preserves their order and spacing and
// stops the decoder from treating a title, date and domain as three similar numbers.
function protect(text: string, spans: RegExpMatchArray[]) {
  const slots: Slot[] = [];
  let value = '';
  let next = 148234;
  for (const span of spans) {
    const i = span.index!;
    const prior = slots.at(-1);
    const gap = text.slice(prior?.end ?? 0, i);
    if (prior && /^[ \t]+$/u.test(gap)) {
      prior.raw += gap + span[0];
      prior.end = i + span[0].length;
      continue;
    }
    while (text.includes(String(next))) next++;
    const marker = String(next);
    next += 7919;
    slots.push({ marker, raw: span[0], end: i + span[0].length });
    value += gap + marker;
  }
  value += text.slice(slots.at(-1)?.end ?? 0);
  // An isolated verb before a list can translate as a noun. Give the complete
  // phrase a sentence boundary and remove it again after the final translation.
  const boundary = slots.at(-1)?.end === text.length && slots.length < spans.length;
  return { value: value + (boundary ? '.' : ''), slots, boundary };
}

function checkMeaning(original: string, english: string, source: Language) {
  // These ambiguous terms have produced unrelated Help hits in offline tests.
  // Reject loss of the core concept. Never infer a command from this check.
  const checks: Partial<Record<Language, [RegExp, RegExp][]>> = {
    tr: [
      [/(?:^|\s)tema(?:sını|sı|lar|y[aı]|nı[zn]?)?(?=[\s.?!]|$)/iu, /\b(?:themes?|appearance|color scheme)\b/iu],
      [/(?:^|\s)(?:dışında(?:ki)?|hariç)(?=\s|$)/iu, /\b(?:except|excluding|other than|apart from|but)\b/iu],
      [/(?:^|\s)sekmeleri\s+kapat(?=[.!?]|$)/iu, /\bclose\b/iu],
    ],
    ru: [[/(?:^|\s)закладки(?=[\s.?!]|$)/iu, /\b(?:bookmarks?|favou?rites?)\b/iu]],
    sv: [
      [/\b(?:utom|förutom)\b/iu, /\b(?:except|excluding|other than|apart from|but)\b/iu],
      [/\binte\b/iu, /\b(?:not|never|no)\b|n['’]t\b/iu],
    ],
  };
  for (const [from, to] of checks[source] ?? []) {
    if (from.test(original) && !to.test(english)) throw Error('translation_failed');
  }
}

export async function localize(text: string, source: Language, target: Language, translate: Translate, signal?: AbortSignal) {
  if (text.length > 4000 || !text.trim() || /\p{Cs}/u.test(text)) throw Error('invalid_arguments');
  signal?.throwIfAborted();
  if (source === target) return text;
  const spans = [...text.matchAll(literal)];
  if (spans.length > 16) throw Error('translation_failed');
  if (!/\p{L}/u.test(text.replace(literal, ''))) return text;
  const masked = protect(text, spans);
  let value = masked.value;
  let from = source;
  const legs: Language[] = source === 'en' || target === 'en' ? [target] : ['en', target];
  for (const to of legs) {
    signal?.throwIfAborted();
    if (value.length > 4000) throw Error('translation_failed');
    const before = value;
    value = (await translate({text: before, source: pair(from), target: pair(to)})).text.trim();
    signal?.throwIfAborted();
    if (!value || value.length > 4000 || /[\p{Cs}\u0000-\u0008\u202a-\u202e\u2066-\u2069]/u.test(value))
      throw Error('translation_failed');
    const numbers = value.match(/\p{N}+/gu) ?? [];
    // If independent slots have swapped places, we cannot verify their relationship.
    if (numbers.length !== masked.slots.length || masked.slots.some((slot,i) => numbers[i] !== slot.marker))
      throw Error('translation_failed');
    if (to === 'en') checkMeaning(before, value, from);
    if (from === 'en' && to === 'tr' && /^show\s+\d+[.]?$/iu.test(before) &&
        !/(?:göster|görüntüle)(?:yin|in)?(?:[.!?]|\s|$)/iu.test(value)) throw Error('translation_failed');
    from = to;
  }
  if (masked.boundary && value.endsWith('.')) value = value.slice(0,-1);
  // A Turkish accusative suffix agrees with the spoken numeral, not the stand-in.
  // Only fix a generated suffix on a plain, single-digit count. Preserve the value itself.
  if (target === 'tr') {
    const accusative = ['ı', 'i', 'yi', 'ü', 'ü', 'i', 'yı', 'yi', 'i', 'u'];
    value = value.replace(/(\d+)(['’])y?[ıiuü](?=[\s.,!?]|$)/gu, (full, marker, apostrophe) => {
      const raw = masked.slots.find(slot => slot.marker === marker)?.raw;
      const digit = raw?.match(/(?:^|\s)([0-9])$/u)?.[1];
      return digit ? marker + apostrophe + accusative[Number(digit)] : full;
    });
  }
  let index = 0;
  const result = value.replace(/\p{N}+/gu, () => masked.slots[index++].raw);
  const restored = [...result.matchAll(literal)];
  if (result.length > 4000 || restored.length !== spans.length || spans.some((span,i) => restored[i][0] !== span[0]))
    throw Error('translation_failed');
  return result;
}
