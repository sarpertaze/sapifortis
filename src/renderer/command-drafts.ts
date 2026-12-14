import type { Language } from "../shared/bilgeulak";

const examples: Partial<Record<Language, string[]>> = {
  en: ["Open settings", "Open the help center", "Bookmark this page", 'Group tabs matching "news"', "Mute all tabs except the active tab", "Close all tabs except YouTube", "Close all tabs except the active tab"],
  tr: ["Ayarları aç", "Yardım merkezini aç", "Bu sayfayı yer imlerine ekle", '"haber" ile eşleşen sekmeleri grupla', "Etkin sekme dışındaki tüm sekmeleri sessize al", "YouTube dışındaki bütün sekmeleri kapat", "Etkin sekme dışındaki tüm sekmeleri kapat"],
  sv: ["Öppna inställningar", "Öppna hjälpcentret", "Bokmärk den här sidan", 'Gruppera flikar som matchar "nyheter"', "Stäng av ljudet på alla flikar utom den aktiva fliken", "Stäng alla flikar utom YouTube", "Stäng alla flikar utom den aktiva fliken"],
};

export type CommandDraft = { text: string; placeholder?: [number, number] };

// Mirror the command grammar and broker's query limits for draft insertion.
// This only copies a literal. The broker still validates every submitted request.
function quotedTerm(source: string) {
  const match = /^[^"“”]*(?:"([^"“”]+)"|“([^"“”]+)”)[^"“”]*$/u.exec(source);
  const term = match?.[1] ?? match?.[2];
  if (!term || term.length > 64 || term !== term.trim() ||
      /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]|<\||\|>/u.test(term)) return;
  return term;
}

// Preserve the existing order and never infer an action from the draft.
export function commandDrafts(language: Language, original?: string): CommandDraft[] | undefined {
  const term = original === undefined ? undefined : quotedTerm(original);
  return examples[language]?.map(text => {
    const start = text.indexOf('"') + 1;
    if (original === undefined || !start) return { text };
    const end = text.lastIndexOf('"');
    return term === undefined
      ? { text, placeholder: [start, end] }
      : { text: text.slice(0, start) + term + text.slice(end) };
  });
}
