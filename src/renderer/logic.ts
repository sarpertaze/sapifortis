import { localAiCopy } from "./local-ai-copy";
import { localLabel } from "../shared/local-ai-copy";

export const localeLabels: Record<string, string> = {
  "en-US": "English", tr: "Türkçe", sv: "Svenska", de: "Deutsch", fr: "Français",
  es: "Español", "pt-BR": "Português (Brasil)", ru: "Русский", ar: "العربية", "zh-CN": "简体中文",
};

export const coreLocales = ["en-US", "tr", "sv"] as const;
export const themeLabels = {
  midnight: "Midnight Intelligence", matrix: "Matrix Classic", nordic: "Nordic Light",
  silicon: "Silicon Black", adaptive: "Adaptive System",
} as const;
export const engineLabels = { google: "Google", duckduckgo: "DuckDuckGo", bing: "Bing", brave: "Brave" } as const;

export type Catalog = Record<string, unknown>;
export type Translate = (key: string, values?: Record<string, string | number>) => string;

function record(value: unknown): Catalog {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Catalog : {};
}

export function catalogOf(value: unknown): Catalog {
  const source = record(value);
  return record(source.catalog ?? source.dictionary ?? source.data ?? source);
}

export function translator(locale: string, active: Catalog, english: Catalog, supplemental: Catalog): Translate {
  const strings = record(active.renderer ?? active.strings ?? active);
  const fallback = record(english.renderer ?? english.strings ?? english);
  const added = record(supplemental[locale]);
  return (key, values) => {
    const found = [localLabel(locale, key), localAiCopy[locale]?.[key], strings[key], added[key], fallback[key], key].find((entry) => typeof entry === "string") as string;
    return found.replace(/\{([\w]+)\}/g, (whole, token: string) =>
      values && Object.hasOwn(values, token) ? String(values[token]) : whole,
    );
  };
}

export function localizedSearch(value: string, locale: string): string {
  return value.normalize("NFKC").toLocaleLowerCase(locale === "en" ? "en-US" : locale).trim();
}

export function searchText(value: string, locale: string): string {
  return localizedSearch(value, locale).normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ı", "i");
}

export function arithmetic(expression: string): number {
  if (!expression.trim() || expression.length > 128) throw new Error("Invalid arithmetic expression.");
  const tokens = expression.match(/(?:\d+(?:[.,]\d*)?|[.,]\d+)|[+\-*\/()%]|\S/g) ?? [];
  let current = 0;

  function term(depth: number): number {
    if (depth > 24) throw new Error("Invalid arithmetic expression.");
    const token = tokens[current++];
    if (token === "-" || token === "+") return (token === "-" ? -1 : 1) * term(depth + 1);
    if (token === "(") {
      const value = sum(depth + 1);
      if (tokens[current++] !== ")") throw new Error("Invalid arithmetic expression.");
      return value;
    }
    if (token === undefined || !/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(token)) {
      throw new Error("Invalid arithmetic expression.");
    }
    return Number(token.replace(",", "."));
  }

  function product(depth: number): number {
    let value = term(depth);
    while (["*", "/", "%"].includes(tokens[current] ?? "")) {
      const operator = tokens[current++];
      const right = term(depth);
      if (operator === "*") value *= right;
      else if (operator === "/") value /= right;
      else value %= right;
      if (!Number.isFinite(value)) throw new Error("The result is not finite.");
    }
    return value;
  }

  function sum(depth: number): number {
    let value = product(depth);
    while (tokens[current] === "+" || tokens[current] === "-") {
      const operator = tokens[current++];
      const right = product(depth);
      value += operator === "+" ? right : -right;
    }
    return value;
  }

  const value = sum(0);
  if (current !== tokens.length || !Number.isFinite(value)) throw new Error("Invalid arithmetic expression.");
  return value;
}

export type TerminalCommand =
  { kind: "search"; query: string } |
  { kind: "panel"; panel: "help" | "history" | "downloads" | "bookmarks" | "settings" | "extensions" | "languages" } |
  { kind: "theme" | "workspace"; value: string } |
  { kind: "unknown" };

export function terminalCommand(input: string): TerminalCommand {
  const query = input.trim();
  if (!query.startsWith("/")) return { kind: "search", query };
  const [command, ...parameters] = query.slice(1).split(/\s+/);
  if (command === "workspace" || command === "theme") return { kind: command, value: parameters.join(" ") };
  if (!parameters.length && (
    command === "help" || command === "history" || command === "downloads" || command === "bookmarks" ||
    command === "settings" || command === "extensions" || command === "languages"
  )) return { kind: "panel", panel: command };
  return { kind: "unknown" };
}

export function webUrl(input: string | undefined): string | undefined {
  if (!input) return;
  try {
    const url = new URL(input);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

export function downloadPercent(state: string, received: number, total: number) {
  if (state === "completed") return 100;
  if (!(total > 0) || !Number.isFinite(total) || !Number.isFinite(received)) return undefined;
  return Math.max(0, Math.min(99, Math.floor(received * 100 / total)));
}

export function byteLabel(bytes: number, locale: string): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const index = bytes >= 1024 ** 3 ? 3 : bytes >= 1024 ** 2 ? 2 : bytes >= 1024 ? 1 : 0;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: index ? 1 : 0 }).format(bytes / 1024 ** index)} ${["B", "KiB", "MiB", "GiB"][index]}`;
}
