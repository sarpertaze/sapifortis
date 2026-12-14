import { searchText } from "./logic";

export type SearchScope = "tabs" | "bookmarks" | "history" | "settings" | "downloads" | "workspaces" | "commands";
export interface SearchItem {
  scope: SearchScope;
  title: string;
  detail?: string;
  aliases?: string[];
  terminal?: string;
}

export function matchesSearch(query: string, locale: string, values: (string | undefined)[]) {
  const terms = searchText(query, locale).split(/\s+/u).filter(Boolean);
  if (!terms.length) return true;
  const text = searchText(values.join(" "), locale);
  return terms.every(term => text.includes(term));
}

// Rank exact names before prefixes and full-text matches. A slash only searches known commands.
export function searchItems<T extends SearchItem>(items: T[], input: string, locale: string, scope?: SearchScope) {
  const query = searchText(input, locale);
  const tokens = query.split(/\s+/u);
  const ranked: { item: T; rank: number }[] = [];
  for (const item of items) {
    if (scope && item.scope !== scope) continue;
    if (!query) {
      ranked.push({ item, rank: 0 });
      continue;
    }
    if (query.startsWith("/")) {
      if (!item.terminal) continue;
      const command = searchText(item.terminal, locale);
      if (command.startsWith(query)) ranked.push({ item, rank: command === query ? 0 : 1 });
      continue;
    }
    const title = searchText(item.title, locale);
    const text = searchText([title, item.detail, item.terminal, ...(item.aliases ?? [])].join(" "), locale);
    if (tokens.every(word => text.includes(word))) {
      ranked.push({ item, rank: title === query ? 0 : title.startsWith(query) ? 1 : title.includes(query) ? 2 : 3 });
    }
  }
  return ranked.sort((a, b) => a.rank - b.rank).map(row => row.item);
}
