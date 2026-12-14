import { randomUUID } from 'node:crypto';

const ACTIONS = ['open-settings', 'open-help', 'bookmark-active', 'group-tabs', 'none'] as const;
export type NanoAction = Exclude<typeof ACTIONS[number], 'none'>;
export type NanoProposal = { id: string; action: NanoAction; label: string; query?: string };
type Matched = { action: NanoAction; query?: string; language: 'en' | 'tr' | 'sv' };

const matches: Array<[NanoAction, Matched['language'], RegExp]> = [
  ['open-settings', 'en', /^open (?:the )?(?:browser )?settings[.!]?$/iu],
  ['open-settings', 'tr', /^(?:tarayıcı )?ayarlar[ıi](?:nı)? aç[.!]?$/iu],
  ['open-settings', 'sv', /^öppna (?:webbläsarens )?inställningar[.!]?$/iu],
  ['open-help', 'en', /^open (?:the )?help(?: center)?[.!]?$/iu],
  ['open-help', 'tr', /^yardım(?: merkezini|ı)? aç[.!]?$/iu],
  ['open-help', 'sv', /^öppna hjälp(?:centret|centralen)?[.!]?$/iu],
  ['bookmark-active', 'en', /^bookmark (?:this|the active|the current) (?:page|tab)[.!]?$/iu],
  ['bookmark-active', 'tr', /^(?:bu|etkin) sayfayı (?:yer işaretlerine ekle|yer imlerine ekle)[.!]?$/iu],
  ['bookmark-active', 'sv', /^bokmärk (?:den här|denna|den aktuella) (?:sidan|fliken)[.!]?$/iu],
  ['group-tabs', 'en', /^group tabs matching ["“]([^"”]+)["”][.!]?$/iu],
  ['group-tabs', 'tr', /^["“]([^"”]+)["”] eşleşen sekmeleri grupla[.!]?$/iu],
  ['group-tabs', 'sv', /^gruppera flikar som matchar ["“]([^"”]+)["”][.!]?$/iu],
];

const labels: Record<Matched['language'], Record<NanoAction, string>> = {
  en: { 'open-settings': 'Open Settings', 'open-help': 'Open Help', 'bookmark-active': 'Bookmark the active page',
    'group-tabs': 'Group matching tabs' },
  tr: { 'open-settings': 'Ayarları aç', 'open-help': 'Yardımı aç', 'bookmark-active': 'Etkin sayfayı yer imlerine ekle',
    'group-tabs': 'Eşleşen sekmeleri grupla' },
  sv: { 'open-settings': 'Öppna inställningar', 'open-help': 'Öppna hjälp', 'bookmark-active': 'Bokmärk den aktiva sidan',
    'group-tabs': 'Gruppera matchande flikar' },
};

export const nanoSchema = {
  type: 'object', properties: { action: { type: 'string', enum: ACTIONS } },
  required: ['action'], additionalProperties: false,
};

export function interpretNano(input: string): Matched {
  if (input.length > 240 || /[\u0000-\u001f\u007f]/u.test(input)) throw new Error('Enter one supported browser command.');
  for (const [action, language, expression] of matches) {
    const match = expression.exec(input.trim().normalize('NFC'));
    if (!match) continue;
    const query = match[1]?.trim();
    if (action === 'group-tabs' && (!query || query.length > 80)) continue;
    return { action, language, ...(query ? { query } : {}) };
  }
  throw new Error('Nano supports opening Settings or Help, bookmarking the active page, and grouping tabs by an exact search term.');
}

export function nanoMessages(command: Matched) {
  const canonical: Record<NanoAction, string> = {
    'open-settings': 'Open Settings.',
    'open-help': 'Open Help.',
    'bookmark-active': 'Bookmark this page.',
    'group-tabs': 'Group matching tabs.',
  };
  return [
    { role: 'system' as const, content: 'Select one browser action. Map Open Settings to open-settings, Open Help to open-help, Bookmark this page to bookmark-active, and Group matching tabs to group-tabs. Reply with one JSON object containing only action.' },
    { role: 'user' as const, content: canonical[command.action] },
  ];
}

export function validateNanoOutput(command: Matched, text: string): NanoProposal {
  if (!text || text.length > 200) throw new Error('Nano did not produce a bounded action proposal.');
  const proposal: unknown = JSON.parse(text);
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal) || Object.keys(proposal).length !== 1 ||
      !('action' in proposal) || proposal.action !== command.action) {
    throw new Error('Nano could not verify the requested browser action.');
  }
  return { id: randomUUID(), action: command.action, label: labels[command.language][command.action],
    ...(command.query ? { query: command.query } : {}) };
}
