import { baseWidgets, feedKind, widgetLimit, type Feed } from "../shared/widgets";
import { WidgetHandles } from "./widget-handles";
import { Calendar, FocusTimer, Notes } from "./personal-widgets";
import { RateWatch } from "./rate-watch";
import { MarketWatch } from "./market-watch";
import { FeedWidget } from "./feed-widget";
import { Disclosure, DisclosureGroup } from "./disclosure";
import { useEffect, useLayoutEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { call, DEFAULT_LAYOUT, perform, type HomeLayout, type HomeMode, type Panel, type Preferences, type SearchEngine, type Theme, type Widget, type WorkspaceList } from "./api";
import { arithmetic, engineLabels, localeLabels, localizedSearch, terminalCommand, themeLabels } from "./logic";
import { BilgeulakShortcut } from "./ai";
import { ErrorLine, errorText, Field, Icon, useLocale, useWindowVisible, type IconName } from "./ui";
import { FlightWallpaper } from "./flight-wallpaper";

const marks: Record<Exclude<Theme, "adaptive">, string> = {
  midnight: "sapifortis-symbol.svg", matrix: "sapifortis-symbol-matrix.svg",
  nordic: "sapifortis-symbol-light.svg", silicon: "sapifortis-symbol-silicon.svg",
};

export function BrandMark({ theme, className }: { theme: Theme; className?: string }) {
  const fallback = <img className={className} src={`/assets/branding/${marks[theme === "adaptive" ? "midnight" : theme]}`} alt="" draggable="false" />;
  if (theme !== "adaptive") return fallback;
  return <picture>
    <source media="(prefers-color-scheme: light)" srcSet={`/assets/branding/${marks.nordic}`} />
    {fallback}
  </picture>;
}

const widgetLabels: Record<typeof baseWidgets[number], string> = {
  rates: "Currency and gold", calendar: "Calendar", notes: "Quick notes", focus: "Focus timer",
  weather: "Weather", market: "Stock market", calculator: "Calculator", translator: "Offline translator", clock: "Clock and date", add: "Add Widget",
};

function widgetLabel(id: Widget) {
  return widgetLabels[(feedKind(id) ?? id) as keyof typeof widgetLabels];
}

export function WidgetArrangement({ layout, change, disabled = false }: {
  layout: HomeLayout; change: (layout: HomeLayout) => void; disabled?: boolean;
}) {
  const { t } = useLocale();
  const order = [...new Set(layout.order)];
  const count = order.filter(id => !layout.hidden.includes(id)).length;
  function add(kind: Feed) {
    if (count >= widgetLimit) return;
    const hidden = order.find(id => feedKind(id) === kind && layout.hidden.includes(id));
    if (hidden) return change({ ...layout, hidden: layout.hidden.filter(id => id !== hidden) });
    const id = Array.from({ length: 9 }, (_, i) => (kind + ":" + (i + 1)) as Widget).find(id => !order.includes(id));
    if (id) change({ ...layout, order: [...order, id] });
  }
  return <div className="stack">
    <div className="form-row widget-add">
      <strong>{t("Widgets")} {count}/{widgetLimit}</strong>
      {(["weather", "market"] as const).map(kind => <button key={kind} type="button" disabled={disabled || count >= widgetLimit}
        onClick={() => add(kind)}>+ {t(widgetLabels[kind])}</button>)}
    </div>
    {order.map((id, index) => <div className="form-row arrangement" key={id}>
      <label className="check"><input type="checkbox" disabled={disabled || (count >= widgetLimit && layout.hidden.includes(id))} checked={!layout.hidden.includes(id)} onChange={(event) =>
        change({ ...layout, hidden: event.currentTarget.checked ? layout.hidden.filter((entry) => entry !== id) : [...layout.hidden, id] })} />
        {t(widgetLabel(id))}{id.includes(":") && " " + (Number(id.split(":")[1]) + 1)}
        {feedKind(id) === "market" && layout.feeds?.[id] && " (" + layout.feeds[id]?.replace(/^idx:/,"") + ")"}</label>
      <label className="check"><input type="checkbox" disabled={disabled} checked={layout.wide.includes(id)} onChange={(event) =>
        change({ ...layout, full: layout.full?.filter(item => item !== id), wide: event.currentTarget.checked ? [...layout.wide, id] : layout.wide.filter((entry) => entry !== id) })} />
        {t("Two columns wide")}</label>
      <button type="button" disabled={disabled || index === 0} onClick={() => {
        const reordered = [...order];
        [reordered[index - 1], reordered[index]] = [id, reordered[index - 1]!];
        change({ ...layout, order: reordered });
      }}>{t("Move earlier")}</button>
      {id.includes(":") && <button type="button" disabled={disabled} onClick={() => {
        const feeds = { ...layout.feeds }; delete feeds[id];
        change({ ...layout, feeds, order: order.filter(item => item !== id), hidden: layout.hidden.filter(item => item !== id),
          wide: layout.wide.filter(item => item !== id) });
      }}>{t("Remove")}</button>}
    </div>)}
  </div>;
}

const shortcuts = [
  ["GitHub", "https://github.com/"],
  ["ChatGPT", "https://chatgpt.com/"],
  ["PubMed", "https://pubmed.ncbi.nlm.nih.gov/"],
  ["arXiv", "https://arxiv.org/"],
] as const;

const modes: Array<{ id: HomeMode; name: string; icon: IconName }> = [
  { id: "terminal", name: "Terminal OS", icon: "terminal" },
  { id: "search", name: "Web Search", icon: "search" },
  { id: "ai", name: "Sapifortis Bilgeulak", icon: "orbital" },
  { id: "local-ai", name: "Local AI", icon: "ai-core" },
];

type Update = (values: Partial<Preferences>) => Promise<void>;

// Keep keyboard and column order stable as cards expand or load remote data.
function useWidgetGrid(layoutKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const cards = Array.from(grid.children) as HTMLElement[];
    function arrange() {
      const style = getComputedStyle(grid!);
      const columns = Number(style.getPropertyValue("--tracks"));
      const gap = parseFloat(style.columnGap);
      const heights = Array(columns).fill(0) as number[];
      let column = 0;
      const sizes = cards.map(card => ({
        height: card.offsetHeight,
        span: card.classList.contains("full") ? columns : card.classList.contains("wide") && columns > 1 ? 2 : 1,
      }));
      cards.forEach((card, i) => {
        const { height, span } = sizes[i];
        if (column + span > columns) column = 0;
        const top = Math.max(...heights.slice(column, column + span));
        card.style.gridColumn = (column + 1) + " / span " + span;
        card.style.gridRow = (top + 1) + " / span " + Math.max(1,height);
        heights.fill(top + height + gap, column, column + span);
        column += span;
      });
    }
    arrange();
    const observer = new ResizeObserver(arrange);
    observer.observe(grid);
    cards.forEach(card => observer.observe(card, { box: "border-box" }));
    // Hidden windows can receive data while Chromium suspends ResizeObserver.
    const updates = new MutationObserver(arrange);
    updates.observe(grid, { subtree: true, childList: true, attributeFilter: ["hidden"] });
    window.addEventListener("resize", arrange);
    return () => {
      window.removeEventListener("resize", arrange);
      observer.disconnect();
      updates.disconnect();
    };
  }, [layoutKey]);
  return ref;
}

export function Home({
  prefs, theme, update, openPanel, ai, localAi, onSearch, showError, profile, privateMode,
}: {
  prefs: Preferences; theme: Theme; update: Update; openPanel: (panel: Panel) => void;
  profile: string; privateMode: boolean; ai: ReactNode; localAi: ReactNode; onSearch: (query: string, newTab: boolean) => Promise<void>; showError: (error: string) => void;
}) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [customizing, setCustomizing] = useState(false);
  const history = useRef<string[]>([]);
  const position = useRef(0);
  const draft = useRef("");
  const mode = prefs.minimalHome || (privateMode && (prefs.homeMode === "ai" || prefs.homeMode === "local-ai")) ? "search" : prefs.homeMode;
  const layout = prefs.homeLayout ?? DEFAULT_LAYOUT;
  const order = [...new Set(layout.order)];
  const visible = order.filter((id) => !layout.hidden.includes(id)).slice(0, widgetLimit);
  const collapsed = layout.collapsed ?? [];
  function fold(ids: Widget[], open: boolean) {
    const next = order.filter(id => ids.includes(id) ? !open : collapsed.includes(id));
    change({ homeLayout: { ...layout, collapsed: next } });
  }
  const gridRef = useWidgetGrid(JSON.stringify([prefs.minimalHome, visible, layout.wide, layout.full, layout.heights, layout.columns]));
  const activeColumns = layout.columns;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = query.trim();
    if (!input) return;
    setMessage("");
    if (mode === "terminal") {
      if (history.current.at(-1) !== input) history.current = history.current.concat(input).slice(-30);
      position.current = history.current.length;
      draft.current = "";
      setQuery("");
      const command = terminalCommand(input);
      switch (command.kind) {
        case "panel":
          openPanel(command.panel);
          return;
        case "unknown":
          setMessage(t("Unknown command. Open Browser commands for available actions."));
          return;
        case "theme": {
          const requested = localizedSearch(command.value, locale);
          const themeEntry = Object.entries(themeLabels).find(([id, label]) =>
            id === requested || localizedSearch(label, locale) === requested || localizedSearch(t(label), locale) === requested);
          if (!themeEntry) setMessage(t("Choose a theme name."));
          else await update({ theme: themeEntry[0] as Theme });
          return;
        }
        case "workspace": {
          if (!command.value) { openPanel("workspaces"); return; }
          const { workspaces } = await call("browser.workspaces.list") as WorkspaceList;
          const match = workspaces.find(({ label }) => localizedSearch(label, locale) === localizedSearch(command.value, locale));
          if (!match) setMessage(t("No matching workspace."));
          else await perform("browser.workspaces.switch", { id: match.id });
          return;
        }
        case "search":
          break;
      }
    }
    await onSearch(input, !prefs.sameTabSearch);
  }

  function change(values: Partial<Preferences>) { void update(values).catch((error: unknown) => showError(errorText(error))); }

  return <div className={`home ${prefs.minimalHome ? "minimal-home" : ""}`}>
    {prefs.wallpaper && !prefs.minimalHome && prefs.wallpaperOpacity > 0 && <FlightWallpaper />}
    <div className="home-flow">
      <section className="hero">
        <BrandMark theme={theme} className="hero-mark" />
        <h1>Sapifortis</h1>
        {!prefs.minimalHome && <p className="motto" lang="la">Sapientia <span>·</span> Vis <span>·</span> Libertas</p>}
        {!prefs.minimalHome && <div className="home-modes" role="group" aria-label={t("Home")}>
          {modes.filter(({ id }) => !privateMode || (id !== "ai" && id !== "local-ai")).map(({ id, name, icon }) => <button key={id} type="button" data-active={mode === id}
            aria-pressed={mode === id} onClick={() => change({ homeMode: id })}><Icon name={icon} />{t(name)}</button>)}
        </div>}
        {mode === "local-ai" ? localAi : mode === "ai" ? ai : <div className={`home-composer ${mode}`}>
          {mode === "terminal" && <div className="terminal-caption"><Icon name="terminal" />{t("Terminal OS")}</div>}
          <form onSubmit={(event) => { void submit(event).catch((error: unknown) => setMessage(t(errorText(error)))); }}>
            <div className="home-input-row">
              {mode === "terminal" ? <span dir="ltr" className="prompt" aria-hidden="true">user@sapifortis:~$</span> : <Icon name="search" />}
              <input aria-label={t(mode === "terminal" ? "Search the web or type a browser command" : "Search the web")}
                dir="auto" value={query} onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={t(mode === "terminal" ? "Search or type a command" : "Search the web")} maxLength={4096}
                onKeyDown={(event) => {
                  if (mode !== "terminal" || !history.current.length || event.nativeEvent.isComposing) return;
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  if (position.current === history.current.length) draft.current = query;
                  position.current = Math.max(0, Math.min(history.current.length, position.current + (event.key === "ArrowUp" ? -1 : 1)));
                  setQuery(history.current[position.current] ?? draft.current);
                }} />
              <button className="submit-arrow" type="submit" disabled={!query.trim()} aria-label={t("Search")} title={t("Search")}>↵</button>
            </div>
            {!prefs.minimalHome && <div className="terminal-tools">
              {mode === "terminal" ? <button className="link-button" type="button" onClick={() => openPanel("help")}>{t("Browser commands")}</button> : <span />}
              <label><span>{t("Search engine")}</span>
                <select value={prefs.searchEngine} onChange={(event) => change({ searchEngine: event.currentTarget.value as SearchEngine })}>
                  {Object.entries(engineLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            </div>}
          </form>
          <ErrorLine error={message} />
        </div>}
        {mode === "terminal" && <BilgeulakShortcut openPanel={openPanel} />}
      </section>
      {!prefs.minimalHome && <>
        {visible.length > 0 && <div className="widget-fold-actions">
          <button className="link-button" disabled={!visible.some(id => collapsed.includes(id))}
            onClick={() => fold(visible, true)}>{t("Expand all")}</button>
          <button className="link-button" disabled={visible.every(id => collapsed.includes(id))}
            onClick={() => fold(visible, false)}>{t("Collapse all")}</button>
        </div>}
        <DisclosureGroup.Provider value={{
          values: Object.fromEntries(visible.map(id => [id, !collapsed.includes(id)])),
          set: (id, open) => fold([id as Widget], open),
        }}>
        <div ref={gridRef} className={`widgets align-${layout.align}`} style={{ "--columns": activeColumns } as CSSProperties}>
          {visible.map((id) => {
            const kind = feedKind(id);
            return <Disclosure key={id} sectionId={id} className={"widget" + (layout.full?.includes(id) ? " full" : layout.wide.includes(id) ? " wide" : "")}
              controls={<WidgetHandles id={id} layout={layout} label={t(widgetLabel(id))} save={homeLayout => change({ homeLayout })} />}
              title={<><span className="widget-icon" aria-hidden="true">
                {id === "rates" ? "\u20ba" : id === "calendar" ? "\u25a6" : id === "notes" ? "\u270e" : id === "focus" ? "\u25ce" :
                  kind === "weather" ? "\u2600" : kind === "market" ? "\u2197" : id === "calculator" ? "\u03a3" :
                  id === "clock" ? "\u25f7" : <Icon name={id === "translator" ? "languages" : "plus"} />}
              </span>{t(widgetLabel(id))}</>}>
            {id === "rates" && <RateWatch base={layout.feeds?.rates ?? ""} saved={layout.watchlists?.rates}
              save={(base, list) => change({ homeLayout: { ...layout, feeds: { ...layout.feeds, rates: base },
                watchlists: { ...layout.watchlists, rates: list } } })} />}
            {kind === "market" ? <MarketWatch selected={layout.feeds?.[id] ?? ""} symbols={layout.watchlists?.[id]}
              save={(value, list) => change({ homeLayout: { ...layout, feeds: { ...layout.feeds, [id]: value },
                watchlists: { ...layout.watchlists, [id]: list } } })} /> : kind && <FeedWidget key={layout.feeds?.[id] ?? ""} kind={kind} value={layout.feeds?.[id] ?? ""}
              save={value => change({ homeLayout: { ...layout, feeds: { ...layout.feeds, [id]: value } } })} />}
            {id === "calendar" && <Calendar />}
            {id === "notes" && <Notes profile={profile} privateMode={privateMode} />}
            {id === "focus" && <FocusTimer profile={profile} />}
            {id === "calculator" && <Calculator />}
            {id === "translator" && <Translator />}
            {id === "clock" && <Clock />}
            {id === "add" && <button type="button" onClick={() => {
              void perform("extensions.store").catch((error: unknown) => showError(errorText(error)));
            }}>{t("Browse the Chrome Web Store")}</button>}
          </Disclosure>;})}
        </div>
        </DisclosureGroup.Provider>
        <div className="shortcuts">
          {shortcuts.map(([name, url]) => <button key={url} type="button" onClick={() => {
            void onSearch(url, true).catch((error: unknown) => showError(errorText(error)));
          }}>{name}</button>)}
        </div>
        <div className="home-customize">
          <button className="link-button" type="button" aria-expanded={customizing}
            onClick={() => setCustomizing(!customizing)}><Icon name="settings" />{t("Customize Home")}</button>
        </div>
        {customizing && <section className="widget layout-controls">
          <div className="form-row">
            <Field label={t("Layout columns")}><select value={layout.columns} onChange={(event) =>
              change({ homeLayout: { ...layout, columns: Number(event.currentTarget.value) } })}>
              {[1, 2, 3].map((count) => <option key={count}>{count}</option>)}
            </select></Field>
            <Field label={t("Alignment")}><select value={layout.align} onChange={(event) =>
              change({ homeLayout: { ...layout, align: event.currentTarget.value as "center" | "start" } })}>
              <option value="center">{t("Align at center")}</option><option value="start">{t("Align at start")}</option>
            </select></Field>
            <button type="button" onClick={() => change({ homeLayout: DEFAULT_LAYOUT })}>{t("Reset layout")}</button>
          </div>
          <WidgetArrangement layout={layout} change={(homeLayout) => change({ homeLayout })} />
        </section>}
      </>}
    </div>
  </div>;
}

function Calculator() {
  const { t, locale } = useLocale();
  const expressionId = useId();
  const [value, setValue] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState("");
  return <form onSubmit={(event) => {
    event.preventDefault();
    try { setResult(new Intl.NumberFormat(locale, { maximumSignificantDigits: 12 }).format(arithmetic(value))); setError(""); }
    catch (failure) { setResult(null); setError(t(errorText(failure))); }
  }}>
    <div className="field">
      <label htmlFor={expressionId}>{t("Arithmetic expression")}</label>
      <div className="input-action"><input id={expressionId} dir="ltr" placeholder="(12 + 6) / 3" maxLength={128} value={value}
        onChange={(event) => {
          setValue(event.currentTarget.value);
          setResult(null);
          setError("");
        }} /><button type="submit" disabled={!value.trim()}>{t("Calculate")}</button></div>
    </div>
    <output className="calculation" aria-live="polite">{result === null ? null : `= ${result}`}</output>
    <ErrorLine error={error} />
  </form>;
}

export function Translator() {
  const { t } = useLocale();
  const [source, setSource] = useState("en");
  const [target, setTarget] = useState("tr");
  const [input, setInput] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const request = useRef(0);
  const [availability, setAvailability] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    let latest = true;
    void call<Record<string, unknown>>("translation.status").then((state) => { if (latest) setAvailability(state); }, () => {});
    return () => { latest = false; ++request.current; };
  }, []);
  function invalidate() {
    // An older worker reply can arrive after the text or language pair changed.
    ++request.current;
    setWorking(false);
    setError("");
    setResult("");
  }
  async function translate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = ++request.current;
    setError(""); setResult(""); setWorking(true);
    try {
      const response = await call("translation.translate", { source, target, text: input });
      if (current !== request.current) return;
      const output = typeof response === "string" ? response : response.translation ?? response.text;
      if (!output) throw new Error("This translation pair is unavailable.");
      setResult(output);
    } catch (failure) { if (current === request.current) setError(t(errorText(failure))); }
    finally { if (current === request.current) setWorking(false); }
  }
  const languageOptions = ["en", "tr", "sv", "de", "es", "fr"].map((id) => <option value={id} key={id}>{localeLabels[id === "en" ? "en-US" : id]}</option>);
  return <form onSubmit={(event) => { void translate(event); }}>
    <div className="paired">
      <Field label={t("Translate from")}><select value={source} onChange={(event) => { invalidate(); setSource(event.currentTarget.value); }}>{languageOptions}</select></Field>
      <Field label={t("Translate into")}><select value={target} onChange={(event) => { invalidate(); setTarget(event.currentTarget.value); }}>{languageOptions}</select></Field>
    </div>
    <Field label={t("Text to translate")}><textarea rows={2} value={input} dir="auto" maxLength={4000}
      onChange={(event) => { invalidate(); setInput(event.currentTarget.value); }} /></Field>
    <div className="form-row">
      <button type="submit" disabled={working || source === target || !input.trim() || availability?.available === false}>{t(working ? "Translating…" : "Translate")}</button>
      {availability?.available === false && <span className="muted">{t("Offline translation unavailable")}</span>}
    </div>
    {result && <output className="translation-result" dir="auto">{result}</output>}
    <ErrorLine error={error} />
  </form>;
}

function Clock() {
  const { locale } = useLocale();
  const visible = useWindowVisible();
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    if (!visible) return;
    setTime(new Date());
    const timer = window.setInterval(() => setTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [visible]);
  return <time dateTime={time.toISOString()} className="clock">
    <strong>{new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(time)}</strong>
    <span>{new Intl.DateTimeFormat(locale, { dateStyle: "full" }).format(time)}</span>
  </time>;
}
