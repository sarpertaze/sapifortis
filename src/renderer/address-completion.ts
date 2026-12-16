import type { AddressSuggestion } from "../shared/bridge";

export function addressCompletion(input: string, rows: AddressSuggestion[]) {
  if (input.length < 2 || /[\s?#\\]/u.test(input) || rows.some(row => row.defaultMatch)) return;
  const scheme = input.match(/^https?:\/\//i)?.[0] ?? "";
  const [host, ...parts] = input.slice(scheme.length).split("/");
  if (host.length < 2 || (!scheme && host.includes(":"))) return;
  for (const row of rows) {
    const url = new URL(row.displayUrl);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
        (scheme && scheme.toLowerCase() !== url.protocol + "//")) continue;
    const domain = url.host.startsWith(host.toLowerCase()) ? url.host : url.host.replace(/^www\./, "");
    if (!domain.startsWith(host.toLowerCase())) continue;
    // A visit to a specific video should complete the site until a path is typed.
    const candidate = scheme + domain + (parts.length ? url.pathname : "");
    if (!candidate.slice(scheme.length + host.length).startsWith(input.slice(scheme.length + host.length))) continue;
    if (candidate.length <= input.length || candidate.length > 4096) return;
    return input + candidate.slice(input.length);
  }
}
