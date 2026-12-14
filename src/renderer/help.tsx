import { AiComposer } from "./ai";
import { Disclosure } from "./disclosure";
import { useEffect, useRef, useState } from "react";
import type { Panel } from "./api";
import { localizedSearch, type Catalog } from "./logic";
import { ErrorLine, errorText, Field, Icon, useLocale } from "./ui";

interface HelpTopic { category: string; related?: string[]; target?: string }
interface HelpRouting {
  helpCategories: string[];
  helpTopics: Record<string, HelpTopic>;
  popularHelpTopics?: string[];
  helpTargets: Record<string, { panel: string; heading?: string; regularOnly?: boolean }>;
}
type Article = [string, string, string, string[], string];

const categoryLabels: Record<string, string> = {
  setup: "Getting started", home: "Home", tabs: "Tabs and workspaces", data: "Browser data",
  appearance: "Appearance", downloads: "Downloads", privacy: "Privacy", extensions: "Extensions",
  ai: "Sapifortis Bilgeulak", research: "Research", translation: "Languages and translation", tools: "Tools", reference: "Reference",
};

const supportedPanels = new Set<Panel>([
  "ai", "ai-models", "settings", "bookmarks", "downloads", "extensions", "languages",
  "pdf", "privacy", "tabs", "workspaces", "resources", "research",
]);

export function Help({ active, english, openPanel, privateMode, initialTopic }: {
  active: Catalog; english: Catalog; openPanel: (panel: Panel) => void; privateMode: boolean; initialTopic?: string;
}) {
  const { t, locale } = useLocale();
  const [routing, setRouting] = useState<HelpRouting | null>(null);
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState(initialTopic ?? "");
  const [history, setHistory] = useState<string[]>([""]);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/assets/languages/core/help-routing.json", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(t("Help Center unavailable"));
        return response.json() as Promise<HelpRouting>;
      })
      .then(setRouting, (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorText(failure));
      });
    return () => controller.abort();
  }, [t]);
  useEffect(() => { if (topic) heading.current?.focus(); }, [topic]);

  function articleOf(id: string): Article | null {
    const choices = [active.help, english.help];
    for (const choice of choices) {
      const value = choice && typeof choice === "object" ? (choice as Catalog)[id] : null;
      if (Array.isArray(value) && typeof value[0] === "string" && Array.isArray(value[3])) return value as Article;
    }
    return null;
  }
  function openTopic(id: string) {
    if (id === topic) return;
    setTopic(id);
    setHistory([...history.slice(0, position + 1), id]);
    setPosition(position + 1);
  }
  function go(offset: number) {
    const next = position + offset;
    if (next < 0 || next >= history.length) return;
    setPosition(next);
    setTopic(history[next] ?? "");
  }
  const topics = routing?.helpTopics ?? {};
  const needle = localizedSearch(query, locale);
  const filtered = Object.keys(topics).filter((id) => {
    const article = articleOf(id);
    return article && (!needle || [article[0], article[1], article[2], ...article[3]].some((entry) =>
      localizedSearch(entry, locale).includes(needle)));
  });
  const article = articleOf(topic);
  const details = topics[topic];
  const target = details?.target ? routing?.helpTargets[details.target] : undefined;
  const link = target?.panel;

  return <div className="stack help-center">
    <div className="form-row help-navigation">
      <button type="button" aria-label={t("Back")} title={t("Back")} disabled={position === 0} onClick={() => go(-1)}><Icon name="back" /></button>
      <button type="button" aria-label={t("Forward")} title={t("Forward")} disabled={position >= history.length - 1} onClick={() => go(1)}><Icon name="forward" /></button>
      <Field label={t("Search help")}><input value={query} dir="auto" onChange={(event) => {
        setQuery(event.currentTarget.value);
        if (topic) openTopic("");
      }} /></Field>
    </div>
    <ErrorLine error={error} />
    {!privateMode && !topic && <Disclosure title="Sapifortis Bilgeulak" initial={false}>
      <AiComposer helpOnly openPanel={openPanel} openArticle={openTopic} />
    </Disclosure>}
    {topic && article ? <article className="help-article">
      <h2 ref={heading} tabIndex={-1}>{article[0]}</h2><p>{article[1]}</p>
      {topic === "browser-commands" ? <ul className="command-list" dir="ltr">
        {["/help", "/history", "/downloads", "/bookmarks", "/settings", "/extensions", "/languages", "/theme <name>", "/workspace <name>"].map((line) =>
          <li key={line}><code>{line}</code></li>)}
      </ul> : topic === "install-editions" ? <p>{t("This installer includes English, Turkish, and Swedish. Optional languages are managed in Language Manager.")}</p> :
        <><ol>{article[3].map((step) => <li key={step}>{step}</li>)}</ol>{article[4] && <p>{article[4]}</p>}</>}
      {link && supportedPanels.has(link as Panel) && (!target?.regularOnly || !privateMode) && <button type="button" onClick={() => openPanel(link as Panel)}>{t("Open related settings")}</button>}
      {details?.related?.length ? <section><h3>{t("Related articles")}</h3><ul>
        {details.related.map((id) => <li key={id}><button className="link-button" type="button"
          onClick={() => openTopic(id)}>{articleOf(id)?.[0] ?? id}</button></li>)}
      </ul></section> : null}
    </article> : <>
      {routing && !filtered.length && <p className="muted" role="status">{t("No matching items")}</p>}
      {routing?.helpCategories.map((category) => {
        const entries = filtered.filter((id) => topics[id]?.category === category);
        return entries.length ? <Disclosure className="settings-card help-category" key={category + (needle ? "-search" : "")} title={t(categoryLabels[category] ?? category)} count={entries.length}>
          {entries.map((id) => {
            const data = articleOf(id);
            return data && <button type="button" key={id} className="help-topic" onClick={() => openTopic(id)}>
              <strong>{data[0]}</strong><span>{data[1]}</span>
            </button>;
          })}
        </Disclosure> : null;
      })}
    </>}
  </div>;
}
