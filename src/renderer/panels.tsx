import { Disclosure } from "./disclosure";
import { confirmAction } from "./app-confirm";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Inspection, Security } from "./security";
import { ModelHub } from "./local-ai";
import { BilgeulakSettings, Research } from "./ai";
import { BookmarkTransfer, BrowserDataTransfer } from "./browser-transfer";
import { CloudSync } from "./cloud-sync";
import { CredentialSettings } from "./credential-settings";
import { WallpaperPicker } from "./wallpaper";
import { WidgetArrangement } from "./home";
import { History } from "./history";
import { SettingsCatalog, settingsSections, type SettingsCategory } from "./settings-catalog";
import { AgentSettings } from "./agent-control";
import type { ReleaseCheck } from "../shared/bridge";
import { bookmarkAddress } from "../shared/bookmark-url";
import {
  call, DEFAULT_LAYOUT, perform, receive, type Bookmark, type BrowserProfile, type BrowserState, type Extension, type Pack, type Panel, type Preferences,
  type PrivacyStatus, type SearchEngine, type Theme, type Transfer, type WorkspaceList,
} from "./api";
import { byteLabel, downloadPercent, coreLocales, engineLabels, localeLabels, searchText, themeLabels, webUrl } from "./logic";
import { ErrorLine, errorText, Field, Icon, useData, useLocale } from "./ui";

type Do = (action: string, payload?: Record<string, unknown>) => Promise<void>;
type Open = (url: string) => void;
type Update = (values: Partial<Preferences>) => Promise<void>;

export function Settings({
  prefs, update, state, browser, openPanel, open, leave, active, resources, tabs, profiles, initialCategory,
}: {
  prefs: Preferences; update: Update; state: BrowserState; browser: Do; openPanel: (panel: Panel) => void;
  open: Open; leave: () => void; active?: { id: string; url: string; title: string };
  resources?: ReactNode; tabs?: ReactNode; profiles?: ReactNode; initialCategory?: string;
}) {
  const { locale, t } = useLocale();
  const [error, setError] = useState("");
  const { data: runtime } = useData<{ version: string; versions: { electron: string; chrome: string } } | null>("runtime.info", null);
  const homeLayout = prefs.homeLayout ?? DEFAULT_LAYOUT;
  const currentProfile = state.profiles?.find(({ id }) => id === state.profileId);
  const change = (value: Partial<Preferences>) => {
    setError("");
    void update(value).catch((failure: unknown) => setError(errorText(failure)));
  };
  const run = (action: string, values?: Record<string, unknown>) => {
    setError("");
    void browser(action, values).catch((failure: unknown) => setError(errorText(failure)));
  };
  const privateNotice = <p className="notice">{t("The requested panel is unavailable in a private window.")}</p>;
  const categories: SettingsCategory[] = [
  { ...settingsSections.profiles,
    content: state.privateMode ? privateNotice : <>{profiles}
      {!state.guestMode && state.profileId && <CloudSync key={state.profileId} profileId={state.profileId} profile={currentProfile} open={open} />}
      <BrowserDataTransfer key={state.profileId ?? "initial"} profile={currentProfile} />
    </> },
  { ...settingsSections.search,
    content: <section className="settings-card" aria-labelledby="browser-preferences-heading">
      <h2 id="browser-preferences-heading">{t("Browser preferences")}</h2>
      <div className="settings-fields">
        <Field label={t("Search engine")}><select value={prefs.searchEngine} onChange={(event) =>
          change({ searchEngine: event.currentTarget.value as SearchEngine })}>
          {Object.entries(engineLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></Field>
        <label className="check"><input type="checkbox" checked={prefs.sameTabSearch}
          onChange={(event) => change({ sameTabSearch: event.currentTarget.checked })} />{t("Use the current tab for searches")}</label>
      </div>
      <fieldset className="stack">
        <legend>{t("Address bar suggestions")}</legend>
        <label className="check"><input type="checkbox" checked={prefs.addressSuggestions}
          onChange={(event) => change({ addressSuggestions: event.currentTarget.checked })} />{t("Show autocomplete suggestions")}</label>
        <label className="check"><input type="checkbox" checked={prefs.suggestBookmarks} disabled={!prefs.addressSuggestions}
          onChange={(event) => change({ suggestBookmarks: event.currentTarget.checked })} />{t("Bookmarks")}</label>
        <label className="check"><input type="checkbox" checked={prefs.suggestHistory} disabled={!prefs.addressSuggestions}
          onChange={(event) => change({ suggestHistory: event.currentTarget.checked })} />{t("History")}</label>
      </fieldset>
    </section> },
  { ...settingsSections.appearance,
    content: <>
    <Disclosure className="settings-card" sectionId="appearance-settings" title={t("Theme")}>
      <div className="form-row theme-options" role="group" aria-label={t("Theme")}>
        {Object.entries(themeLabels).map(([id, label]) => <button type="button" key={id} data-choice={id}
          aria-pressed={prefs.theme === id} onClick={() => change({ theme: id as Theme })}>
          <span className="theme-swatch" aria-hidden="true"><i /><i /><i /></span>{t(label)}
        </button>)}
      </div>
    </Disclosure>
    <Disclosure className="settings-card" sectionId="interface-settings" title={t("Interface")}>
      <div className="settings-fields">
        <Field label={t("Density")}><select value={prefs.density} onChange={(event) =>
          change({ density: event.currentTarget.value as Preferences["density"] })}>
          <option value="comfortable">{t("Comfortable")}</option><option value="compact">{t("Compact")}</option>
        </select></Field>
        <Field label={t("Shell scale")}><select value={prefs.shellZoom} onChange={(event) => change({ shellZoom: Number(event.currentTarget.value) })}>
          {[75, 90, 100, 110, 125, 150].map((size) => <option key={size} value={size}>{size}%</option>)}
        </select></Field>
        <Field label={t("Motion")}><select value={prefs.motion} onChange={(event) => change({ motion: event.currentTarget.value as Preferences["motion"] })}>
          <option value="system">{t("System motion")}</option><option value="full">{t("Full motion")}</option><option value="off">{t("Motion off")}</option>
        </select></Field>
      </div>
    </Disclosure>
    <Disclosure className="settings-card" sectionId="wallpaper-settings" title={locale === "tr" ? "Ana ekran arka planı" : locale === "sv" ? "Bakgrund på startsidan" : "Home background"}>
      <WallpaperPicker key={state.profileId} profile={state.profileId ?? ""} privateMode={state.privateMode || !!state.guestMode}
        prefs={prefs} change={change} />
    </Disclosure>
    </> },
  { ...settingsSections.startPage,
    content: <>
    <Disclosure className="settings-card" sectionId="home-settings" title={t("Customize Home")}>
      <div className="settings-home-options">
        <fieldset className="home-layout-options"><legend>{t("Home")}</legend>
          <label className="check"><input type="checkbox" checked={prefs.minimalHome}
            onChange={(event) => change({ minimalHome: event.currentTarget.checked })} />{t("Minimal Home")}</label>
          <Field label={t("Default homepage mode")}><select id="settings-home-mode" value={prefs.homeMode} disabled={prefs.minimalHome}
            onChange={(event) => change({ homeMode: event.currentTarget.value as Preferences["homeMode"] })}>
            <option value="terminal">{t("Terminal OS")}</option>
            <option value="search">{t("Web Search")}</option>
            <option value="local-ai">{t("Local AI")}</option>
            <option value="ai">{t("Sapifortis Bilgeulak")}</option>
          </select></Field>
          <Field label={t("Widget columns")}><select id="settings-home-columns" value={homeLayout.columns} disabled={prefs.minimalHome}
            onChange={(event) => change({ homeLayout: { ...homeLayout, columns: Number(event.currentTarget.value) } })}>
            {[1, 2, 3].map((columns) => <option key={columns} value={columns}>{columns}</option>)}
          </select></Field>
          <Field label={t("Widget alignment")}><select value={homeLayout.align} disabled={prefs.minimalHome}
            onChange={(event) => change({ homeLayout: { ...homeLayout, align: event.currentTarget.value as "center" | "start" } })}>
            <option value="center">{t("Align at center")}</option><option value="start">{t("Align at start")}</option>
          </select></Field>
        </fieldset>
      </div>
      <WidgetArrangement layout={homeLayout} disabled={prefs.minimalHome} change={(layout) => change({ homeLayout: layout })} />
      <button type="button" disabled={prefs.minimalHome} onClick={() => change({ homeLayout: DEFAULT_LAYOUT })}>{t("Reset layout")}</button>
    </Disclosure>
    </> },
  { ...settingsSections.tabs,
    content: <>
      <Disclosure className="settings-card" sectionId="browser-tools-heading" title={t("Browser tools")}>
        <Field label={t("Tab layout")}><select id="settings-tab-layout" value={state.vertical ? "vertical" : "horizontal"}
          onChange={() => run("browser.tabAction", { action: "vertical" })}>
          <option value="horizontal">{t("Horizontal tabs")}</option><option value="vertical">{t("Vertical tabs")}</option>
        </select></Field>
        <SettingsTabActions state={state} run={run} />
        {tabs}
      </Disclosure>
      {!state.privateMode && <Workspaces browser={browser} />}
    </> },
  { ...settingsSections.privacy,
    content: <>
      <Privacy state={state} browser={browser} settings />
      {active && webUrl(active.url) && <section className="settings-card">
        <h2>{t("Site zoom")} · <bdi>{new URL(active.url).hostname}</bdi></h2>
        <div className="form-row">
          <button type="button" onClick={() => run("browser.tabAction", { action: "zoom-out" })}>{t("Zoom out")}</button>
          <button type="button" onClick={() => run("browser.tabAction", { action: "zoom-reset" })}>
            {t("Reset zoom")} · {state.zoom ?? 100}%
          </button>
          <button type="button" onClick={() => run("browser.tabAction", { action: "zoom-in" })}>{t("Zoom in")}</button>
        </div>
      </section>}
    </> },
  { ...settingsSections.media,
    content:<Security key={state.profileId+"-"+state.activeId} state={state} media /> },
  { ...settingsSections.passwords,
    content: <CredentialSettings key={state.profileId ?? "initial"} section="passwords" privateMode={state.privateMode} profile={currentProfile} /> },
  { ...settingsSections["form-information"],
    content: <CredentialSettings key={state.profileId ?? "initial"} section="form-information" privateMode={state.privateMode} /> },
  { ...settingsSections.languages,
    content: <>
      <div className="settings-links">
        <button className="settings-language" type="button" aria-label={t("Language Manager")} onClick={() => openPanel("languages")}>
          <Icon name="languages" />{t("Language Manager")}
        </button>
      </div>
      <Languages prefs={prefs} update={update} />
    </> },
  { ...settingsSections.downloads,
    content: <Downloads browser={browser} /> },
  { ...settingsSections.extensions,
    content: state.privateMode ? privateNotice : <Extensions currentUrl={state.url} leave={leave} browser={browser} /> },
  { ...settingsSections.ai,
    content: state.privateMode ? privateNotice : <>
      <AgentSettings />
      <BilgeulakSettings />
      <Research open={open} />
    </> },
  { ...settingsSections.localAI,
    content: state.privateMode || state.guestMode || state.tabs.some(tab => tab.id === state.activeId && tab.isolated)
      ? privateNotice : <ModelHub open={open} /> },
  { ...settingsSections.library,
    content: state.privateMode ? privateNotice : <>
    <Disclosure className="settings-card" title={t("Bookmarks")}>
      <Library browser={browser} open={open} active={active} privateMode={false} expandBackup profile={currentProfile} profileKey={state.profileId} />
    </Disclosure>
    <Disclosure className="settings-card" title={t("History")}>
      <History mode="settings" scopedProfile={state.profileId} open={open} />
    </Disclosure>
    </> },
  { ...settingsSections.system,
    content: <>
    <Disclosure className="settings-card" sectionId="default-browser-heading" title={t("Default browser")}>
      <div className="form-row">
        <button type="button" onClick={() => run("system.defaultApps")}>{t("Open Windows default apps")}</button>
        {!state.privateMode && state.recoveryEnabled !== false && !state.tabs.find(tab => tab.id === state.activeId)?.isolated &&
          <button type="button" onClick={() => openPanel("recovery")}>{t("Session recovery")}</button>}
        <button type="button" onClick={() => openPanel("help")}>{t("Help")}</button>
      </div>
    </Disclosure>
    {runtime && <Disclosure className="settings-card" sectionId="browser-version-heading" title={t("About Sapifortis")}>
      <p dir="ltr">Sapifortis {runtime.version} · Chromium {runtime.versions.chrome} · Electron {runtime.versions.electron}</p>
      <UpdateControls />
    </Disclosure>}
    {resources}
    </> },
  ];
  return <>
    <ErrorLine error={error} />
    <SettingsCatalog categories={categories} initialCategory={initialCategory} />
  </>;
}

function SettingsTabActions({ state, run }: {
  state: BrowserState; run: (action: string, values?: Record<string, unknown>) => void;
}) {
  const { t } = useLocale();
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<{ id: string; name: string } | null>(null);
  const tab = state.tabs.find((item) => item.id === selected) ?? state.tabs.find((item) => item.id === state.activeId);
  if (!tab) return null;
  const index = state.tabs.indexOf(tab);
  const runTab = (action: string, fields?: Record<string, unknown>) =>
    run("browser.tabAction", { id: tab.id, action, ...fields });
  return <div className="stack">
    <Field label={t("Target tab")}><select value={tab.id} onChange={(event) => { setSelected(event.currentTarget.value); setDraft(null); }}>
      {state.tabs.map((item) => <option key={item.id} value={item.id}>{item.title || item.url || t("New tab")}</option>)}
    </select></Field>
    <div className="form-row">
      <button type="button" onClick={() => runTab("duplicate")}>{t("Duplicate tab")}</button>
      <button type="button" onClick={() => runTab("pin")}>{t(tab.pinned ? "Unpin tab" : "Pin tab")}</button>
      <button type="button" onClick={() => runTab("mute")}>{t(tab.muted ? "Unmute tab" : "Mute tab")}</button>
      <button type="button" disabled={index === 0} onClick={() => runTab("reorder", { index: index - 1 })}>{t("Move earlier")}</button>
      <button type="button" disabled={index === state.tabs.length - 1} onClick={() => runTab("reorder", { index: index + 1 })}>{t("Move later")}</button>
      <button type="button" disabled={!state.splitId && (tab.id === state.activeId || !webUrl(tab.url))}
        onClick={() => runTab(state.splitId ? "unsplit" : "split")}>{t(state.splitId ? "Close split view" : "Split with this tab")}</button>
    </div>
    <form className="form-row" onSubmit={(event) => {
      event.preventDefault(); runTab("group", { group: draft?.id === tab.id ? draft.name : tab.group ?? "" }); setDraft(null);
    }}>
      <Field label={t("Group name")}><input maxLength={40} value={draft?.id === tab.id ? draft.name : tab.group ?? ""}
        onChange={(event) => setDraft({ id: tab.id, name: event.currentTarget.value })} /></Field>
      <button type="submit">{t("Apply")}</button>
    </form>
  </div>;
}

const releaseStatusLabels = {
  current: "Sapifortis is up to date.",
  available: "Sapifortis {version} is available.",
  ahead: "Your version is newer than the latest published release ({version}).",
} as const;

export function UpdateControls() {
  const { t } = useLocale();
  const [result, setResult] = useState<ReleaseCheck | null>(null);
  const [pending, setPending] = useState<"check" | "open" | null>(null);
  const [error, setError] = useState("");

  async function check() {
    setPending("check"); setError(""); setResult(null);
    try { setResult(await call("runtime.checkUpdates")); }
    catch { setError("Could not check for updates. Try again."); }
    finally { setPending(null); }
  }

  async function openRelease() {
    setPending("open"); setError("");
    try { await call("runtime.openRelease"); }
    catch { setError("Could not open the release page."); }
    finally { setPending(null); }
  }

  return <>
    <div className="form-row">
      <button type="button" disabled={pending !== null} onClick={() => { void check(); }}>{t("Check for updates")}</button>
      {result?.status === "available" && <button type="button" disabled={pending !== null}
        onClick={() => { void openRelease(); }}>{t("Open release page")}</button>}
    </div>
    <p className="muted" role="status">{pending === "check" ? t("Checking for updates…") :
      result && t(releaseStatusLabels[result.status], { version: result.version })}</p>
    {result?.status === "available" && !result.downloadAvailable &&
      <p className="muted">{t("No Windows installer is listed for this release.")}</p>}
    <ErrorLine error={error ? t(error) : ""} />
  </>;
}

function SecureConnectionMode({ mode, change }: {
  mode: BrowserState["policy"]; change: (mode: string) => void;
}) {
  const { t } = useLocale();
  return <Field label={t("HTTPS-first mode")}><select value={mode ?? "prefer"} onChange={(event) => change(event.currentTarget.value)}>
    <option value="prefer">{t("Prefer HTTPS")}</option><option value="only">{t("HTTPS only")}</option><option value="off">{t("Off")}</option>
  </select></Field>;
}

export function Languages({ prefs, update }: { prefs: Preferences; update: Update }) {
  const { t } = useLocale();
  const { data, error, setError, refresh } = useData("locale.list", { core: [...coreLocales] as string[], optional: [] as Pack[], canDownload: false, source: null });
  const [pending, setPending] = useState<string | null>(null);
  const translations = useData<{ available: boolean; pairs: { pair: string; included: boolean; installed: boolean }[] }>(
    "translation.status", { available: false, pairs: [] },
  );
  const [pairPending, setPairPending] = useState<string | null>(null);
  const installActions = new Set(["repair", "failed", "corrupt"]);
  const bundled = data.source === "bundled";
  const picked = prefs.locale ?? "en-US";
  const displayLocales = [...data.core, ...data.optional.filter((entry) =>
    entry.installed || ["ready", "activated", "installed"].includes(entry.status ?? entry.state ?? "")).map(({ locale }) => locale)];
  async function change(values: Partial<Preferences>) {
    try { setError(""); await update(values); }
    catch (failure) { setError(errorText(failure)); }
  }
  async function packAction(action: "install" | "remove", locale: string) {
    setPending(locale); setError("");
    try {
      if (action === "remove" && picked === locale) await update({ locale: "en-US" });
      await perform(`locale.${action}`, { locale });
      await refresh();
    } catch (failure) { setError(errorText(failure)); }
    finally { setPending(null); }
  }
  async function translationAction(action: "install" | "repair" | "remove", pair: string) {
    setPairPending(pair);
    try {
      await perform(action === "remove" ? "translation.remove" : "translation.install",
        action === "repair" ? { pair, repair: true } : { pair });
      await translations.refresh();
    }
    catch (failure) { translations.setError(errorText(failure)); }
    finally { setPairPending(null); }
  }
  return <div className="stack">
    <Disclosure className="settings-card" id="browser-display-language" title={t("Language settings")}>
      <div className="paired">
        <Field label={t("Browser display language")}><select value={picked}
          onChange={(event) => { void change({ locale: event.currentTarget.value }); }}>
          {displayLocales.map((id) => <option key={id} value={id}>{localeLabels[id] ?? id}</option>)}
        </select></Field>
        <Field label={t("Website language")}><select value={prefs.websiteLocale}
          onChange={(event) => { void change({ websiteLocale: event.currentTarget.value }); }}>
          {Object.entries(localeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
      </div>
      <fieldset><legend>{t("Spellcheck languages")}</legend>
        <div className="form-row">{Object.entries(localeLabels).map(([id, label]) => <label className="check" key={id}>
          <input type="checkbox" checked={prefs.spellcheck.includes(id)} onChange={(event) => {
            const next = event.currentTarget.checked ? [...prefs.spellcheck, id] : prefs.spellcheck.filter((entry) => entry !== id);
            void change({ spellcheck: next });
          }} />{label}
        </label>)}</div>
      </fieldset>
    </Disclosure>
    <Disclosure className="settings-card" count={data.optional.length} initial={false} title={t("Optional language packs")}>
      {data.optional.map((entry) => {
        const id = entry.locale;
        const installed = displayLocales.includes(id);
        const repair = installActions.has(entry.status ?? entry.state ?? "");
        const status = pending === id ? (bundled ? "Installing" : "Downloading") : picked === id ? "Activated" :
          installed ? "Ready" : repair ? "Repair" : bundled ? "Available offline" :
          data.canDownload ? "Available to download" : "Download unavailable";
        return <div className="item-row" key={id}>
          <div><strong>{localeLabels[id] ?? entry.label ?? id}</strong><p className="muted" role="status">{t(status)}</p></div>
          <div className="form-row">
            {installed && picked !== id && <button type="button" onClick={() => { void change({ locale: id }); }}>{t("Activate")}</button>}
            {(installed || repair) && <button type="button" disabled={pending !== null} onClick={async () => {
              if (await confirmAction(t("Remove language pack?"), t("Remove"), t("Cancel"))) void packAction("remove", id);
            }}>{t("Remove")}</button>}
            {(!installed || repair) && <button type="button" disabled={!data.canDownload || pending !== null}
              onClick={() => { void packAction("install", id); }}>{t(repair ? "Repair" : bundled ? "Install" : "Download")}</button>}
          </div>
        </div>;
      })}
    </Disclosure>
    <Disclosure className="settings-card" id="offline-translation-pairs" count={translations.data.pairs.length} initial={false} title={t("Offline translation")}>
      <p>{t(translations.data.available ? "Available offline" : "Offline translation unavailable")}</p>
      {translations.data.pairs.map(({ pair, installed, included }) => {
        const languageNames = pair.split("-").map((id) => localeLabels[id === "en" ? "en-US" : id] ?? id);
        return <div className="item-row" key={pair}>
          <div><strong><bdi>{languageNames[0]}</bdi> → <bdi>{languageNames[1]}</bdi></strong>
            <p className="muted">{t(pairPending === pair ? installed ? "Removing" : "Downloading" : installed ? "Ready" : "Available to download")}</p>
          </div>
          {!included && <div className="form-row">
            {installed && <button type="button" disabled={pairPending !== null || !translations.data.available}
              onClick={() => { void translationAction("repair", pair); }}>{t("Repair")}</button>}
            <button type="button" disabled={pairPending !== null || !translations.data.available} onClick={async () => {
              if (!installed || await confirmAction(t("Remove translation pack?"), t("Remove"), t("Cancel"))) void translationAction(installed ? "remove" : "install", pair);
            }}>{t(installed ? "Remove" : "Download")}</button>
          </div>}
        </div>;
      })}
      <ErrorLine error={translations.error ? t(translations.error) : ""} />
    </Disclosure>
    <ErrorLine error={error} />
  </div>;
}

type LibraryProps = {
  browser: Do; open: Open; active?: { url: string; title: string }; privateMode: boolean; expandBackup?: boolean;
  profile?: BrowserProfile; profileKey?: string; compact?: boolean;
};

export function Library(props: LibraryProps) {
  return <ProfileLibrary {...props} key={props.profileKey ?? props.profile?.id ?? "initial"} />;
}

function ProfileLibrary({ browser, open, active, privateMode, expandBackup = false, profile, compact }: LibraryProps) {
  const { t, locale } = useLocale();
  const { data, error, refresh, setData, setError } = useData<Bookmark[]>("library.bookmarks", []);
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState("");
  const [backup, setBackup] = useState<{ token: string; name: string; bookmarks: number; history: number; folders: number } | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (privateMode) return;
    let latest = 0;
    const unsubscribe = receive("library.state", () => {
      const request = ++latest;
      void call("library.bookmarks").then((items) => {
        if (request === latest) setData(items);
      }, (failure: unknown) => {
        if (request === latest) setError(errorText(failure));
      });
    });
    return () => { ++latest; unsubscribe(); };
  }, [privateMode, setData, setError]);
  const terms = searchText(query, locale).split(/\s+/u).filter(Boolean);
  const items = data.filter(item => {
    if (!terms.length) return true;
    const text = searchText([item.title, item.url, item.folder].join(" "), locale);
    return terms.every(term => text.includes(term));
  });
  const address = active && webUrl(active.url) ? bookmarkAddress(active.url) : "";
  const saved = data.find(item => item.url === address);
  useEffect(() => { setFolder(saved?.folder ?? ""); }, [address, saved?.id, saved?.folder]);
  async function change(action: string, payload?: Record<string, unknown>) {
    try { setError(""); await browser(action, payload); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
  }
  async function preview() {
    setPending(true); setError("");
    try { setBackup(await call<typeof backup>("library.previewRestore")); }
    catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  return <div className="stack">
    <Field label={t("Search bookmarks")}><input value={query}
      onChange={(event) => setQuery(event.currentTarget.value)} /></Field>
    {active && webUrl(active.url) && <form className="form-row" onSubmit={(event) => {
      event.preventDefault();
      if (saved) void change("library.moveBookmark", { id: saved.id, folder });
      else void change("library.addBookmark", { url: active.url, title: active.title, folder });
    }}>
      <Field label={t("Folder")}><input value={folder} onChange={(event) => setFolder(event.currentTarget.value)} maxLength={100} /></Field>
      <button type="submit" disabled={!!saved && (privateMode || folder.trim() === (saved.folder ?? ""))}>
        {t(!saved ? "Add bookmark" : folder.trim() !== (saved.folder ?? "") && !privateMode ? "Move bookmark" : "Bookmarked")}
      </button>
    </form>}
    {!privateMode && !compact && <BookmarkTransfer profile={profile} showDestination />}
    {!items.length && !error && <p className="muted">{t("No matching items")}</p>}
    {items.map((item) => <div className="item-row" key={item.id}>
      <div>
        {item.folder && <div className="muted">{item.folder}</div>}
        <button type="button" className="link-button library-title" disabled={!webUrl(item.url)} dir="auto"
          onClick={() => open(item.url)}>{item.title || item.url}</button>
        <div className="raw-url" dir="ltr">{item.url}</div>
      </div>
      {!privateMode && <button type="button" onClick={() => { void change("library.removeBookmark", { id: item.id }); }}>{t("Remove")}</button>}
    </div>)}
    {!privateMode && !compact && <details className="settings-card" open={expandBackup || undefined}>
      <summary>{t("Portable library backup")}</summary>
      <div className="form-row">
        <button type="button" onClick={() => { void change("library.export"); }}>{t("Export backup")}</button>
        <button type="button" disabled={pending} onClick={() => { void preview(); }}>{t("Preview restore")}</button>
        <button type="button" onClick={() => { void change("library.rollback"); }}>{t("Roll back last restore")}</button>
      </div>
      {backup && <div className="notice">
        <strong dir="auto">{backup.name}</strong>
        <p>{t("{bookmarks} bookmarks · {folders} folders · {history} visits", backup)}</p>
        <div className="form-row">
          <button type="button" onClick={() => { void change("library.restore", { token: backup.token }); setBackup(null); }}>{t("Restore library")}</button>
          <button type="button" onClick={() => setBackup(null)}>{t("Cancel")}</button>
        </div>
      </div>}
    </details>}
    <ErrorLine error={error} />
  </div>;
}

function TransferProgress({ item }: { item: Transfer }) {
  const { t, locale } = useLocale();
  const percent = downloadPercent(item.state, item.receivedBytes, item.totalBytes);
  if (percent === undefined && ["failed", "cancelled"].includes(item.state)) return null;
  return <div className="transfer-progress">
    <progress aria-label={t("Download progress")} max={100} value={percent} />
    {percent !== undefined && <strong>{new Intl.NumberFormat(locale, { style: "percent" }).format(percent / 100)}</strong>}
  </div>;
}

export function Downloads({ browser, targetId, compact }: { browser: Do; targetId?: string; compact?: boolean }) {
  const { t, locale } = useLocale();
  const { data, error, refresh, setError } = useData<Transfer[]>("downloads.list", [], 1000, "downloads.state");
  const [url, setUrl] = useState("");
  const [route, setRoute] = useState("sade");
  const [speed, setSpeed] = useState("");
  const [autoResume, setAutoResume] = useState(false);
  const [pending, setPending] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All downloads");
  useEffect(() => { setFilter("All downloads"); setQuery(""); }, [targetId]);
  const active = ["queued", "probing", "downloading"];
  const resumable = ["paused", "interrupted"];
  const groups = ["All downloads", "In progress", "completed", "Failed or cancelled"];
  const group = (item: Transfer) => item.state === "completed" ? "completed" :
    ["failed", "cancelled"].includes(item.state) ? "Failed or cancelled" : "In progress";
  const needle = searchText(query.trim(), locale);
  const visible = data.filter(item => (filter === "All downloads" || group(item) === filter) &&
    (!needle || searchText([item.name, item.url, item.route, t(item.state)].join(" "), locale).includes(needle)));
  const targetLoaded = !!targetId && visible.some(item => item.id === targetId);
  useEffect(() => {
    if (!targetLoaded) return;
    const row = document.querySelector<HTMLElement>('.panel-downloads .transfer[data-target="true"]');
    row?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
  }, [targetId, targetLoaded]);
  async function change(action: string, payload: Record<string, unknown>) {
    setPending(true);
    try { setError(""); await browser(`downloads.${action}`, payload); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); }
  }
  return <div className="stack">
    {!compact && <div className="download-tools">
      <input type="search" value={query} aria-label={t("Search downloads")} placeholder={t("Search downloads")}
        onChange={event => setQuery(event.currentTarget.value)} />
      <button disabled={pending} onClick={() => void change("folder", {})}>{t("Open downloads folder")}</button>
    </div>}
    <div className={compact ? "stack" : "download-layout"}>
    {!compact && <nav className="download-filters" aria-label={t("Downloads")}>
      {groups.map(key => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
        {t(key)}<span>{key === "All downloads" ? data.length : data.filter(item => group(item) === key).length}</span>
      </button>)}
    </nav>}
    <div className="stack">
    <ErrorLine error={error} />
    {!compact && <Disclosure initial={false} title={t("New download")} className="settings-card">
      <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      const address = webUrl(url);
      if (!address) return;
      void change("add", { url: address, route, ...(speed ? { speedKiB: Number(speed) } : {}), autoResume });
    }}>
      <Field label={t("Enter a web address for the download")}><input value={url} dir="ltr" placeholder="https://" onChange={(event) => setUrl(event.currentTarget.value)} /></Field>
      <div className="form-row"><Field label={t("Download route")}><select value={route} onChange={(event) => setRoute(event.currentTarget.value)}>
        <option value="sade">SADE</option><option value="legacy">{t("Legacy Chromium")}</option><option value="recovery">{t("Legacy restart recovery")}</option>
      </select></Field>
      <Field label={t("Speed limit (KiB/s)")}><input type="number" min={64} max={102_400} value={speed}
        onChange={(event) => setSpeed(event.currentTarget.value)} /></Field>
      <button type="submit" className="primary" disabled={pending || !webUrl(url)}>{t("Download")}</button></div>
      <label className="check"><input type="checkbox" checked={autoResume} onChange={(event) => setAutoResume(event.currentTarget.checked)} />{t("Auto-resume downloads")}</label>
    </form></Disclosure>}
    {!data.length && !error && <p className="muted">{t("No downloads yet")}</p>}
    {!!data.length && !visible.length && <p className="muted">{t("No matching downloads")}</p>}
    {visible.map((item) => <article className="item-row transfer" key={item.id} tabIndex={item.id === targetId ? -1 : undefined} data-target={item.id === targetId}>
      <div><h3 dir="auto">{item.name}</h3><p className="muted">{t(item.state)} · <span dir="ltr">{item.route}</span></p>
        <TransferProgress item={item} />
        <p className="muted">
          {t("Received {bytes}", { bytes: byteLabel(item.receivedBytes, locale) })}
          {item.totalBytes > 0 && ` / ${byteLabel(item.totalBytes, locale)}`} · {t("Verified on disk {bytes}", { bytes: byteLabel(item.committedBytes, locale) })}
          {item.speedBps > 0 && ` · ${byteLabel(item.speedBps, locale)}/s`}
        </p>{item.reason && <small>{t(item.reason)}</small>}{item.state==="completed" && <Inspection item={item}/>}</div>
      <div className="form-row">
        {active.includes(item.state) && <button type="button" disabled={pending} onClick={() => { void change("pause", { id: item.id }); }}>{t("Pause")}</button>}
        {resumable.includes(item.state) && item.canResume !== false && <button type="button" disabled={pending} onClick={() => { void change("resume", { id: item.id }); }}>{t("Resume")}</button>}
        {[...active, ...resumable].includes(item.state) && <button type="button" disabled={pending} onClick={() => { void change("cancel", { id: item.id }); }}>{t("Cancel")}</button>}
        {item.state === "completed" && <>
          <button type="button" onClick={() => { void change("reveal", { id: item.id }); }}>{t("Open in folder")}</button>
          <button type="button" onClick={() => { void change("open", { id: item.id }); }}>{t("Open")}</button>
        </>}
        {item.canRestart && <button disabled={pending} onClick={() => void change("restart", { id: item.id })}>
          {t(item.state === "failed" ? "Retry" : "Restart download")}</button>}
        {group(item) !== "In progress" && <button disabled={pending} onClick={() => void change("remove", { id: item.id })}>
          {t("Remove from list")}</button>}
        {item.state === "completed" && <button disabled={pending} onClick={() => void change("trash", { id: item.id, locale })}>
          {t("Move to Recycle Bin")}</button>}
      </div>
    </article>)}
    </div>
    </div>
  </div>;
}

const extensionCapabilityLabels = {
  "stock-documented": "Documented in Electron",
  "adapter-partial": "Partial Sapifortis support",
  "native-required": "Requires native integration",
  "profile-restricted": "Restricted in this profile",
  unknown: "Compatibility unverified",
} as const;

const extensionScopeLabels = {
  required: "Required",
  optional: "Optional",
  declared: "Declared",
  observed: "Detected in code",
} as const;

function ExtensionCompatibility({ report }: { report: NonNullable<Extension["compatibility"]> }) {
  const { t } = useLocale();
  const attention = report.requirements.filter(({ status }) => status !== "stock-documented").length;
  return <details className="extension-compatibility">
    <summary>{t("Permission and API compatibility")}{attention > 0 && ` · ${attention} ${t("to review")}`}</summary>
    <p className="muted">{t("This assessment uses the manifest and available source. Verify the extension’s task after installation.")}</p>
    <p className="muted" dir="ltr">Manifest V{report.manifestVersion} · Electron {report.target.electron ?? "?"} · Chromium {report.target.chromium ?? "?"}</p>
    {report.meetsMinimumChrome === false && <p className="notice">
      {t("The extension requires a newer Chromium version.")} <bdi>{report.minimumChromeVersion}</bdi>
    </p>}
    {report.scan.truncated && <p className="muted">{t("Only part of the source could be scanned.")}</p>}
    {report.requirements.length > 0 ? <dl>
      {report.requirements.map(({ id, kind, scope, status, note }) => <div key={`${kind}:${scope}:${id}`}>
        <dt><bdi dir="ltr">{id}</bdi></dt>
        <dd>{t(extensionScopeLabels[scope])} · {t(extensionCapabilityLabels[status])}{note && <p className="muted">{t(note)}</p>}</dd>
      </div>)}
    </dl> : <p className="muted">{t("No permission or API requirements detected.")}</p>}
  </details>;
}

export function Extensions({ leave, currentUrl, browser }: { leave: () => void; currentUrl?: string; browser: Do }) {
  const { t } = useLocale();
  const { data, error, refresh, setError } = useData<Extension[]>("extensions.list", []);
  const [candidate, setCandidate] = useState<Extension | null>(null);
  const [working, setWorking] = useState(false);
  const [listing, setListing] = useState(() => {
    const page = webUrl(currentUrl);
    if (!page) return "";
    const url = new URL(page);
    return url.origin === "https://chromewebstore.google.com" &&
      /^\/detail\/(?:[^/]+\/)?[a-p]{32}\/?$/.test(url.pathname) ? url.origin + url.pathname : "";
  });
  function openSidebar(id: string) {
    // The hub covers the viewport. Release it so the panel can load and the shell can report errors.
    leave();
    void browser("extensions.open", { id, surface: "sidebar" }).catch(() => {});
  }
  async function invoke(action: string, payload?: Record<string, unknown>) {
    setWorking(true); setError("");
    try {
      const response = await perform(`extensions.${action}`, payload);
      if (action === "install" && response) setCandidate(response as Extension);
      if (action === "permission") setCandidate(null);
      if (action === "open" || action === "store" || action === "command") leave();
      await refresh();
    } catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }
  const fields = useMemo(() => ([
    ["API permissions", candidate?.permissions], ["Site access", candidate?.hostPermissions], ["Content scripts", candidate?.contentScripts],
    ["Optional permissions", candidate?.optionalPermissions], ["Optional sites", candidate?.optionalHosts],
    ["External connections", candidate?.external], ["New permissions", candidate?.scopeExpansion],
  ] as const), [candidate]);
  function reviewStore(source: "store" | "store-crx") {
    const address = webUrl(listing);
    if (address) void invoke("install", { source, url: address });
  }
  return <div className="stack">
    <div className="form-row">
      <button type="button" className="primary"
        onClick={() => { void invoke("store"); }}>{t("Browse the Chrome Web Store")}</button>
      {([["folder", "Install from folder"], ["zip", "Install ZIP"], ["crx", "Install CRX"]] as const).map(([source, label]) =>
        <button key={source} type="button" disabled={working} onClick={() => { void invoke("install", { source }); }}>{t(label)}</button>)}
    </div>
    <form className="stack settings-card" onSubmit={(event) => {
      event.preventDefault();
      reviewStore("store");
    }}>
      <Field label={t("Chrome Web Store listing URL")}><input dir="ltr" value={listing} onChange={(event) => setListing(event.currentTarget.value)} /></Field>
      <div className="form-row">
        <button type="submit" disabled={working || !webUrl(listing)}>
          {t("Retrieve signed Store package for review")}
        </button>
        <button type="button" disabled={working || !webUrl(listing)}
          onClick={() => reviewStore("store-crx")}>{t("Review local Store CRX")}</button>
      </div>
    </form>
    {candidate && <section className="settings-card permission-review">
      <h2>{t("Review extension permissions")}</h2>
      <h3 dir="auto">{candidate.name} <small>{candidate.version}</small></h3>
      <p dir="ltr" className="muted">{candidate.id}</p>
      {candidate.sourceLabel && <p>{t(candidate.sourceLabel)}</p>}
      <details><summary>{t("Permissions")}</summary>
        <dl>{fields.map(([label, values]) => <div key={label}><dt>{t(label)}</dt><dd dir={values?.length ? "ltr" : undefined}>
          {values?.length ? values.join(", ") : t("None")}</dd></div>)}</dl>
        {candidate.packageHash && <p className="raw-url" dir="ltr">SHA-256 · {candidate.packageHash}</p>}
      </details>
      {candidate.compatibility && <ExtensionCompatibility report={candidate.compatibility} />}
      {candidate.warnings?.map((warning) => <p className="notice" key={warning}>{t(warning)}</p>)}
      {candidate.limitation && <p className="notice">{t(candidate.limitation)}</p>}
      <div className="form-row"><button type="button" className="primary"
        disabled={working || !candidate.token || candidate.loadable === false}
        onClick={() => { void invoke("permission", { id: candidate.id, mode: "all-sites", token: candidate.token }); }}>
        {t(data.some(({ id }) => id === candidate.id) ? "Update in Sapifortis" : "Install in Sapifortis")}
      </button>
        <button type="button" onClick={() => setCandidate(null)}>{t("Cancel")}</button></div>
    </section>}
    {data.map((extension) => <article className="item-row" key={extension.id}>
      <div><h3 dir="auto"><Icon name="extensions" />{extension.name}</h3>
        <p dir="ltr" className="raw-url">{extension.version} · {extension.id}</p>
        <p className="muted">{t(extension.enabled ? "Enabled" : extension.state ?? "Disabled")}</p>
        <details className="guard"><summary>{t("Declared permissions")}</summary>
          <p>{t("Site access")} · {extension.hostPermissions?.join(", ") || "—"}</p>
          <p>{t("API permissions")} · {extension.permissions?.join(", ") || "—"}</p>
          <p>{t("Optional permissions")} · {[...extension.optionalPermissions ?? [],...extension.optionalHosts ?? []].join(", ") || "—"}</p>
          <p>{t("Declared permissions are not proof of access.")}</p>
        </details>
        {!!extension.debuggerGrants?.length && <details className="guard">
          <summary>{t("Remembered tab permissions")} ({extension.debuggerGrants.length})</summary>
          {extension.debuggerGrants.map(([origin,mode]) => <div key={origin} className="form-row">
            <bdi dir="ltr" className="raw-url">{origin}</bdi>
            <span>{t(mode === "control" ? "Tab control" : "Read only")}</span>
            <button type="button" disabled={working} onClick={() => void invoke("forgetDebuggerSite", { id: extension.id, origin })}>
              {t("Forget permission")}
            </button>
          </div>)}
        </details>}
        {extension.compatibility && <ExtensionCompatibility report={extension.compatibility} />}
        {extension.active && Boolean(extension.commands?.length) && <details className="extension-compatibility">
          <summary>{t("Extension commands")}</summary>
          <div className="form-row">
            {extension.commands?.map((name) => <button key={name} type="button" disabled={working} onClick={() => {
              if (name === extension.sidebarCommand) openSidebar(extension.id);
              else void invoke("command", { id: extension.id, name });
            }}><bdi dir="ltr">{name}</bdi></button>)}
          </div>
        </details>}
        {extension.limitation && <small>{t(extension.limitation)}</small>}
        {extension.warnings?.map(message =>
          <p className="notice" key={message}>{t(message)}</p>)}
      </div>
      <div className="form-row">
        {extension.active && extension.popup && <button type="button" disabled={working} onClick={() =>
          { void invoke("open", { id: extension.id, surface: "popup" }); }}>{t("Open extension popup")}</button>}
        {extension.active && extension.options && <button type="button" disabled={working} onClick={() =>
          { void invoke("open", { id: extension.id, surface: "options" }); }}>{t("Open extension settings")}</button>}
        {extension.active && extension.sidebar && <button type="button" disabled={working} onClick={() =>
          { openSidebar(extension.id); }}>{t("Open extension side panel")}</button>}
        <button type="button" disabled={working || extension.loadable === false} onClick={() => {
          void invoke("permission", { id: extension.id, mode: extension.enabled ? "off" : "all-sites" });
        }}>{t(extension.enabled ? "Disable" : "Enable")}</button>
        <button type="button" disabled={working} onClick={() => {
          // Extension Hub confirms the exact installed extension in the main process.
          void invoke("remove", { id: extension.id });
        }}>{t("Remove")}</button>
      </div>
    </article>)}
    {!data.length && !candidate && !error && <p className="muted">{t("No extensions installed")}</p>}
    <ErrorLine error={error ? t(error) : ""} />
  </div>;
}

export function Privacy({ state, browser, settings }: { state: BrowserState; browser: Do; settings?:boolean }) {
  const { t } = useLocale();
  const { data, error, refresh, setData, setError } = useData<PrivacyStatus | null>("privacy.status", null);
  useEffect(() => receive<PrivacyStatus>("privacy.state", setData), [setData]);
  const address = webUrl(state.url);
  const site = address ? new URL(address) : undefined;
  const isolated=state.tabs.some(tab=>tab.id===state.activeId && tab.isolated);
  const excepted = Boolean(site && data?.exceptions?.includes(site.origin));
  async function change(values: Record<string, unknown>) {
    try { setError(""); await browser("privacy.settings", values); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
  }
  return <div className="stack">
    <Security key={state.profileId+"-"+state.activeId} state={state} settings={settings}/>
    {isolated ? <p>{t("Isolated tab")}</p> : <>
    <section className="settings-card">
      <h2 id="secure-connections-heading">{t("Secure connections")}</h2>
      <div className="settings-fields">
        <SecureConnectionMode mode={state.policy} change={(mode) => {
          void browser("browser.sitePolicy", { mode }).catch((failure: unknown) => setError(errorText(failure)));
        }} />
        {site && <label className="check"><input type="checkbox" checked={Boolean(state.httpsException)}
          onChange={(event) => { void browser("browser.sitePolicy", { exception: event.currentTarget.checked })
            .catch((failure: unknown) => setError(errorText(failure))); }} />
          {t("Allow HTTP for this site")} <bdi>{site.host}</bdi>
        </label>}
      </div>
    </section>
    {data && <Disclosure className="settings-card" title={t("Tracking protection")}>
      <p>{t(data.available ? "Tracking protection available" : "Tracking protection unavailable")}</p>
      <p className="muted">{data.blocked} · {data.backend}</p>
      <label className="check"><input data-privacy-shield disabled={!data.available} type="checkbox" checked={data.enabled}
        onChange={(event) => { void change({ enabled: event.currentTarget.checked }); }} />{t("Block trackers")}</label>
      {site && <label className="check"><input data-tracking-exception type="checkbox" checked={excepted} disabled={!data.available}
        onChange={(event) => { void change({ exception: event.currentTarget.checked }); }} />
        {t("Allow trackers on this site")} <bdi>{site.host}</bdi></label>}
    </Disclosure>}
    </>}
    <ErrorLine error={error} />
  </div>;
}

export function Workspaces({ browser }: { browser: Do }) {
  const { t } = useLocale();
  const { data, error, setError, refresh } = useData<WorkspaceList>("browser.workspaces.list", { activeId: "", workspaces: [] });
  const [label, setLabel] = useState("");
  const [isolated, setIsolated] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [edited, setEdited] = useState("");
  async function change(action: string, values: Record<string, unknown>) {
    try { setError(""); await browser(`browser.workspaces.${action}`, values); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
  }
  return <div className="stack">
    <Disclosure title={t("Create workspace")} className="settings-card">
    <form className="stack" onSubmit={(event) => {
      event.preventDefault(); if (label.trim()) void change("create", { label, isolated }); setLabel("");
    }}>
      <Field label={t("New workspace name")}><input value={label} maxLength={100} onChange={(event) => setLabel(event.currentTarget.value)} /></Field>
      <div className="form-row"><label className="check"><input checked={isolated} type="checkbox"
        onChange={(event) => setIsolated(event.currentTarget.checked)} />{t("Separate website data")}</label>
        <button type="submit" disabled={!label.trim()}>{t("Create workspace")}</button></div>
    </form></Disclosure>
    {data.workspaces.map((entry) => <article className="item-row" key={entry.id}>
      <div><strong dir="auto">{entry.label}</strong><p className="muted">{t(entry.isolated ? "Isolated profile" : "Shared profile")}</p></div>
      {editing === entry.id ? <form className="form-row" onSubmit={(event) => {
        event.preventDefault(); void change("rename", { id: entry.id, label: edited }); setEditing(null);
      }}>
        <Field label={t("Workspace name")}><input value={edited} maxLength={100} onChange={(event) => setEdited(event.currentTarget.value)} /></Field>
        <button type="submit" disabled={!edited.trim()}>{t("Save")}</button><button type="button" onClick={() => setEditing(null)}>{t("Cancel")}</button>
      </form> : <div className="form-row">
        <button type="button" disabled={entry.id === data.activeId} onClick={() => { void change("switch", { id: entry.id }); }}>{t(entry.id === data.activeId ? "Current" : "Open")}</button>
        <button type="button" onClick={() => { setEditing(entry.id); setEdited(entry.label); }}>{t("Rename")}</button>
        <button type="button" disabled={data.workspaces.length === 1} onClick={() => { void change("remove", { id: entry.id }); }}>{t("Remove")}</button>
      </div>}
    </article>)}
    <ErrorLine error={error} />
  </div>;
}
