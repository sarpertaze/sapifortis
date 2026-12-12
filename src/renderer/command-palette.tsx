import { useEffect, useMemo, useRef, useState } from "react";
import { call, receive, type BrowserState, type Panel, type Theme } from "./api";
import { searchItems, type SearchItem, type SearchScope } from "./browser-search";
import { searchText, terminalCommand, themeLabels, webUrl } from "./logic";
import { dockTools, panelIcons, panelNames, toolAvailable, type DockTool } from "./panel-tools";
import { settingsSections } from "./settings-catalog";
import { Icon, useLocale, type IconName } from "./ui";

const scopes: Record<SearchScope, string> = {
  tabs: "Open tabs", bookmarks: "Bookmarks", history: "History", settings: "Settings",
  downloads: "Downloads", workspaces: "Workspaces", commands: "Browser commands",
};
const panelTerms: Partial<Record<Panel, string[]>> = {
  resources: ["Performance", "Automatic tab management", "Sleeping tabs", "Keep this site active", "Available memory"],
  research: ["Research workspace", "Notes and highlights", "Bibliography", "PubMed", "arXiv", "DOI", "PMID"],
  recovery: ["Closed windows", "Workspace history", "Interrupted sessions", "Save session", "Restore selected tabs"],
};
type Result = SearchItem & { id: string; icon: IconName; run: () => void };
type SavedResult = SearchItem & { id: string; icon: IconName; url?: string };
interface Props {
  state: BrowserState;
  restricted: boolean;
  open: (url: string) => void;
  panel: (name: Panel, target?: string) => void;
  dock: (id: DockTool) => void;
  shortcut: (name: string) => void;
  action: (name: string, payload: Record<string, unknown>) => void;
  theme: (name: Theme) => void;
}

// Read each profile store only while the palette is open. One unavailable source
// must not prevent switching tabs or running local commands.
function useSavedResults(restricted: boolean) {
  const [items, setItems] = useState<SavedResult[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(!restricted);
  useEffect(() => {
    if (restricted) return;
    let revision = 0;
    async function refresh() {
      const request = ++revision;
      const [bookmarks, history, downloads] = await Promise.allSettled([
        call("library.bookmarks"), call("library.history", { limit: 5000 }), call("downloads.list"),
      ]);
      if (revision !== request) return;
      const rows: SavedResult[] = [];
      if (bookmarks.status === "fulfilled") for (const item of bookmarks.value) {
        if (webUrl(item.url)) rows.push({ scope: "bookmarks", id: item.id, icon: "bookmark", title: item.title || item.url,
          detail: [item.folder, item.url].filter(Boolean).join(" · "), url: item.url });
      }
      const seen = new Set<string>();
      if (history.status === "fulfilled") for (const item of history.value) {
        if (seen.has(item.url) || !webUrl(item.url)) continue;
        seen.add(item.url);
        rows.push({ scope: "history", id: item.url, icon: "history", title: item.title || item.url, detail: item.url, url: item.url });
      }
      if (downloads.status === "fulfilled") for (const item of downloads.value) {
        rows.push({ scope: "downloads", id: item.id, icon: "download", title: item.name, detail: item.state, aliases: [item.route] });
      }
      setItems(rows);
      setFailed([bookmarks, history, downloads].some(result => result.status === "rejected"));
      setLoading(false);
    }
    void refresh();
    const bookmarks = receive("library.state", refresh);
    const history = receive("library.historyChanged", refresh);
    return () => { ++revision; bookmarks(); history(); };
  }, [restricted]);
  return { items, failed, loading };
}

export function CommandPalette({ state, restricted, open, panel, dock, shortcut, action, theme }: Props) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>();
  const [selectedId, setSelectedId] = useState("");
  const [limit, setLimit] = useState(60);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const saved = useSavedResults(restricted);
  const current = state.tabs.find(tab => tab.id === state.activeId);
  const workspaces = Array.isArray(state.workspaces) ? state.workspaces : state.workspaces?.workspaces ?? [];
  const entries: Result[] = [];
  const addShortcut = (id: string, label: string, icon: IconName, detail?: string) => entries.push({
    id, scope: "commands", title: t(label), aliases: [label], detail, icon, run: () => shortcut(id),
  });
  addShortcut("new-tab", "New tab", "new-tab", "Ctrl+T");
  addShortcut("new-window", "New window", "new-window", "Ctrl+N");
  addShortcut("private-window", "New private window", "private", "Ctrl+Shift+N");
  if (!restricted) addShortcut("reopen-tab", "Reopen closed tab", "history", "Ctrl+Shift+T");
  if (state.tabs.length > 1) {
    addShortcut("next-tab", "Next tab", "forward", "Ctrl+Tab");
    addShortcut("previous-tab", "Previous tab", "back", "Ctrl+Shift+Tab");
  }
  if (webUrl(current?.url)) {
    addShortcut("find", "Find in page", "search", "Ctrl+F");
    addShortcut("reload", "Reload", "reload", "Ctrl+R");
    if (!restricted) addShortcut("bookmark", "Bookmark this page", "bookmark", "Ctrl+D");
  }
  for (const key of Object.keys(panelNames) as Panel[]) {
    if (key === "commands" || key === "reader" && !webUrl(current?.url) || key === "recovery" && state.recoveryEnabled === false) continue;
    if (restricted && !["tabs", "help", "reader"].includes(key)) continue;
    const alias = "/" + key;
    const command = terminalCommand(alias);
    const aliases = [panelNames[key], ...(panelTerms[key] ?? [])].flatMap(term => [term, t(term)]);
    entries.push({ scope: "commands", id: "panel-" + key, title: t(panelNames[key]), icon: panelIcons[key], aliases,
      terminal: command.kind === "panel" ? alias : key === "workspaces" ? "/workspace" : undefined,
      run: () => panel(key) });
  }
  for (const tool of dockTools) if (toolAvailable(tool.id, restricted)) {
    entries.push({ scope: "commands", id: "dock-" + tool.id, title: t(tool.label), aliases: [tool.label, t("Side panel")],
      detail: t("Open in side panel"), icon: tool.icon, run: () => dock(tool.id) });
  }
  for (const tab of state.tabs) {
    if (current?.isolated && !tab.isolated) continue;
    entries.push({ scope: "tabs", id: tab.id, title: tab.url ? tab.title || tab.url : t("New tab"), icon: "tabs",
      detail: [tab.group, tab.url].filter(Boolean).join(" · "), run: () => action("browser.select", { id: tab.id }) });
  }
  if (!restricted) {
    for (const section of Object.values(settingsSections)) {
      const aliases = [section.title, ...section.terms].flatMap(term => [term, t(term)]);
      const detail = section.terms.find(term => query.trim() && [term, t(term)].some(name => searchText(name, locale).includes(searchText(query, locale))));
      entries.push({ scope: "settings", id: section.id, icon: "settings", title: t(section.title), detail: detail && t(detail),
        aliases, run: () => panel("settings", section.id) });
    }
    for (const workspace of workspaces) {
      if (workspace.profileId && workspace.profileId !== state.profileId) continue;
      entries.push({ scope: "workspaces", id: workspace.id, title: workspace.label, icon: "workspace",
        terminal: "/workspace " + workspace.label, run: () => action("browser.workspaces.switch", { id: workspace.id }) });
    }
    const command = terminalCommand(query);
    for (const [id, label] of Object.entries(themeLabels)) {
      const match = command.kind === "theme" && [id, t(label)].some(name => searchText(name, locale) === searchText(command.value, locale));
      entries.push({ scope: "commands", id: "theme-" + id, icon: "theme", title: t(label), aliases: [id, label, t("Change theme")],
        terminal: match ? query.trim() : "/theme " + label, run: () => theme(id as Theme) });
    }
  }
  const stored = useMemo(() => saved.items.map(item => item.scope === "downloads" ? { ...item, detail: t(item.detail ?? "") } : item), [saved.items, t]);
  const rankedSaved = useMemo(() => searchItems(stored, query, locale, scope), [stored, query, locale, scope]);
  // Bound rendered rows and closures even with thousands of visits.
  for (const row of rankedSaved.slice(0, limit + 1)) {
    entries.push({ ...row, run: () => row.url ? open(row.url) : panel("downloads", row.id) });
  }
  const matches = searchItems(entries, query, locale, scope);
  const results = matches.slice(0, limit);
  const keyOf = (row: Result) => row.scope + "-" + row.id;
  const index = Math.max(0, results.findIndex(item => keyOf(item) === selectedId));
  const selected = results[index];
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query, scope]);
  function reset() {
    setSelectedId(""); setLimit(60);
    list.current?.scrollTo(0, 0);
  }
  return <div className="command-palette">
    <div className="command-query">
      <input ref={input} role="combobox" aria-label={t("Search the browser")} autoComplete="off" spellCheck={false}
        aria-controls="command-results" aria-autocomplete="list" aria-expanded="true" aria-activedescendant={selected ? "command-" + index : undefined}
        placeholder={t(restricted ? "Choose a command or search open tabs" : "Search tabs, bookmarks, settings and more")}
        value={query} maxLength={500} onChange={event => { setQuery(event.currentTarget.value); reset(); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") { event.preventDefault(); selected?.run(); return; }
          if (!results.length || !["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(event.key)) return;
          event.preventDefault();
          const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : event.key === "PageDown" ? 7 : -7;
          if (index + delta >= results.length && matches.length > results.length) setLimit(limit + 60);
          const next = matches[Math.min(matches.length - 1, Math.max(0, index + delta))];
          if (next) setSelectedId(keyOf(next));
        }} />
      <select className="command-scope" aria-label={t("Search scope")} value={scope ?? "all"}
        onChange={event => {
          const value = event.currentTarget.value;
          setScope(value === "all" ? undefined : value as SearchScope); reset(); input.current?.focus();
        }}>
        <option value="all">{t("All results")}</option>
        {Object.entries(scopes).filter(([key]) => !restricted || key === "tabs" || key === "commands")
          .map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select>
    </div>
    <div ref={list} className="command-results" id="command-results" role="listbox" aria-label={t("Search results")}>
      {results.map((row, position) => <div className="command-result" role="option" aria-selected={position === index}
        key={keyOf(row)} id={"command-" + position} data-scope={row.scope}
        onMouseDown={event => event.preventDefault()} onClick={row.run}>
        <Icon name={row.icon} />
        <div><strong dir="auto">{row.title}</strong>
          {(row.detail || row.terminal) && <small dir="auto">{row.detail || row.terminal}</small>}</div>
        <span>{t(scopes[row.scope])}</span>
      </div>)}
      {!results.length && <p role="status">{t(saved.loading ? "Loading…" : "No matching items")}</p>}
    </div>
    {matches.length > results.length && <button type="button" className="link-button" onClick={() => setLimit(limit + 60)}>{t("Show more results")}</button>}
    {saved.failed && <p role="status">{t("Some results could not be loaded.")}</p>}
    <small className="command-tips"><kbd>↑ ↓</kbd> {t("Navigate results")} · <kbd>Enter</kbd> {t("Open")} · <kbd>Esc</kbd> {t("Close")}</small>
  </div>;
}
