import { pageZoomLabels } from "../shared/page-zoom-copy";
import { browserShortcut, shortcutLabels } from "../shared/shortcuts";
import { groupColor, tabColors, type TabColor } from "../shared/tab-colors";
import { useTabMotion } from "./tab-motion";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { call, DEFAULT_PREFS, perform, receive, type BrowserState, type Panel, type Preferences, type ReaderContent, type Tab, type Theme } from "./api";
import type { AddressSuggestion } from "../shared/bridge";
import { SceneMotion } from "./scenes";
import { TabIcon } from "./site-icon";
import { addressCompletion } from "./address-completion";
import { usePageDraft } from "./local-context";
import { LocalAiProvider, LocalAiComposer, ModelHub } from "./local-ai";
import { AiComposer, AiProvider, BilgeulakSettings, Research } from "./ai";
import { AgentBar, AgentProvider, useAgentBarVisible } from "./agent-control";
import { SettingsSession } from "./settings-catalog";
import { ShieldButton } from "./security";
import { useBookmarked } from "./bookmark-state";
import { matchesSearch } from "./browser-search";
import { CommandPalette } from "./command-palette";
import { supplemental } from "./copy";
import { CredentialFill } from "./credential-settings";
import { Help } from "./help";
import { History } from "./history";
import { BrandMark, Home, Translator } from "./home";
import { byteLabel, catalogOf, coreLocales, engineLabels, localeLabels, themeLabels, translator, webUrl, type Catalog } from "./logic";
import { addressDestination, websiteDisplayUrl, searchDestination } from "../main/platform/policy";
import { Downloads, Extensions, Languages, Library, Privacy, Settings, UpdateControls, Workspaces } from "./panels";
import { panelIcons, panelNames, regularPanels, toolAvailable, ToolsDock, type DockTool } from "./panel-tools";
import { PerformancePanel } from "./performance-panel";
import { PaneControls, SideSheetControl } from "./pane-controls";
import { ProfileAvatar, profileLabel, Profiles } from "./profiles";
import { RecoveryCenter } from "./recovery";
import { ResearchWorkspace } from "./research-workspace";
import { ErrorLine, errorText, Field, Icon, IconButton, LocaleContext, useData, useLocale, WindowVisibleContext, type IconName } from "./ui";
import { useWindowCaption } from "./window-caption";
import { cancelConfirmation, confirmationOpen, useConfirmationOpen } from "./app-confirm";
import type { PdfActions } from "./pdf-studio";
import "./shell.css";

const PdfStudio = lazy(() => import("./pdf-studio").then(({ PdfStudio }) => ({ default: PdfStudio })));
const Reader = lazy(() => import("./documents").then(({ Reader }) => ({ default: Reader })));
const INITIAL_BROWSER: BrowserState = { tabs: [], activeId: null, url: "", canBack: false, canForward: false, privateMode: false };
const isSettingsPage = (panel: Panel | null) => panel === "downloads" || panel === "settings" || panel === "ai-models" || panel === "local-models";

function useSystemMedia(query: string) {
  const [value, setValue] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setValue(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, [query]);
  return value;
}

function isHome(url: string) {
  return !url || url === "about:blank" || url.startsWith("sapifortis:") && !webUrl(url);
}

function App() {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFS);
  const [initialLocale, setInitialLocale] = useState("en-US");
  const [catalog, setCatalog] = useState<Catalog>({});
  const [english, setEnglish] = useState<Catalog>({});
  const [bootstrapped, setBootstrapped] = useState(false);
  const [state, setState] = useState<BrowserState>(INITIAL_BROWSER);
  const caption = useWindowCaption(Boolean(state.fullscreen));
  const [panel, showPanel] = useState<Panel | null>(null);
  const pdfActions = useRef<PdfActions | null>(null);
  const confirming = useConfirmationOpen();
  const setPanel = useCallback(async (next: Panel | null) => {
    if (confirmationOpen()) return false;
    const pdf = pdfActions.current;
    if (next !== "pdf" && pdf && (!await pdf.canClose() || pdfActions.current !== pdf)) return false;
    showPanel(next);
    return true;
  }, []);
  const [historyFull, setHistoryFull] = useState(false);
  const [historyView, setHistoryView] = useState<{ query: string; closed: boolean }>();
  const [menu, setMenu] = useState(false);
  const [tabMenu, setTabMenu] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [reader, setReader] = useState<ReaderContent | null>(null);
  const [requestedPanel, setRequestedPanel] = useState<{ requestId: string; panel: "settings" | "help" }>();
  const [panelTarget, setPanelTarget] = useState<string>();
  const [translation, setTranslation] = useState<{ id: number; text: string }>();
  const translationId = useRef(0);
  const [dockTool, setDockTool] = useState<DockTool | null>(null);
  const previousTool = useRef<DockTool>("bookmarks");
  const [visible, setVisible] = useState(() => !document.hidden);
  const [suggesting, setSuggesting] = useState(false);
  const [credentialContext, setCredentialContext] = useState<string>();
  const [findText, setFindText] = useState<string | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const writeQueue = useRef(Promise.resolve());
  const receivedState = useRef(false);
  const initialProfile = useRef<string | undefined>(undefined);
  const reduced = useSystemMedia("(prefers-reduced-motion: reduce)");
  const forced = useSystemMedia("(forced-colors: active)");
  const active = state.tabs.find(({ id }) => id === state.activeId);
  const floating = state.tabs.find(tab=>tab.miniOpen);
  const miniLabel = floating ? "Return to meeting" : "Open meeting in a mini window";
  // Only reuse icons seen in this window and profile. Opening Home never contacts recommended sites.
  const icons = useMemo(() => new Map<string, string>(), [state.profileId]);
  useEffect(() => {
    if (state.privateMode) return;
    for (const tab of state.tabs) {
      if (!tab.favicon || tab.isolated || !webUrl(tab.url)) continue;
      const origin = new URL(tab.url).origin;
      icons.set(origin, tab.favicon);
      if (icons.size > 128) icons.delete(icons.keys().next().value!);
    }
  }, [icons, state.tabs, state.privateMode]);
  const restricted = state.privateMode || !!state.guestMode || !!active?.isolated;
  const privacyKey = JSON.stringify([state.profileId, restricted, active?.isolated ? active.id : null]);
  const dock = dockTool && (toolAvailable(dockTool, restricted) ? dockTool : "tabs");
  const recoveryEnabled = !restricted && state.recoveryEnabled !== false;
  const bookmarked = useBookmarked(active?.url ?? "", state.profileId);
  const home = isHome(active?.url || state.url);
  const finding = findText !== null && !home;
  const credentialUrl = home ? "" : state.url || active?.url || "";
  const credentialKey = JSON.stringify([state.profileId, state.activeId, credentialUrl]);
  useLayoutEffect(() => cancelConfirmation, [privacyKey, credentialKey, panel]);
  const credentialOpen = credentialKey === credentialContext && !menu && !panel && !tabMenu && !finding && !suggesting;
  const locale = prefs.locale === "en" ? "en-US" : prefs.locale ?? initialLocale;
  const theme = prefs.theme;
  const windowVisible = state.windowVisible ?? visible;
  const animate = windowVisible && !reduced && !forced && prefs.motion !== "off" && !state.mediaPriority;
  const t = useMemo(() => translator(locale, catalog, english, supplemental), [locale, catalog, english]);
  const onboard = bootstrapped && !state.privateMode && prefs.locale === null;
  const historyQuick = panel === "history" && !historyFull;
  const profileQuick = panel === "profiles";
  const pageDraft = usePageDraft(state.profileId, state.activeId, !restricted && bootstrapped && !onboard && !home, t, setError);
  const modalPanel = Boolean(panel) && !isSettingsPage(panel) && panel !== "history" && !profileQuick;
  const palette = panel === "commands";
  const pageCovered = !bootstrapped || onboard || (Boolean(panel) && !historyQuick && !profileQuick && !palette);
  const pageOverlay = !pageCovered && (confirming || (!home && (menu || Boolean(tabMenu) || suggesting || credentialOpen || historyQuick || profileQuick || palette)));
  const closePanel = useCallback(() => setPanel(null), []);
  const previousActiveId = useRef(state.activeId);
  useLayoutEffect(() => {
    const previous = previousActiveId.current;
    previousActiveId.current = state.activeId;
    // Native file opens can arrive while Settings or another panel covers the page.
    if (previous !== state.activeId && state.url?.startsWith("file:///")) {
      setMenu(false); setTabMenu(null); setSuggesting(false);
      if (panel) void closePanel();
      return;
    }
    // Wait for an actual close. A page can veto closing via beforeunload.
    if (isSettingsPage(panel) && previous && previous !== state.activeId &&
        !state.tabs.some(tab => tab.id === previous)) closePanel();
  }, [state.activeId, state.tabs, state.url, panel, closePanel]);

  useLayoutEffect(() => {
    setHistoryView(undefined);
    setHistoryFull(false);
    setDockTool(null);
    previousTool.current = "bookmarks";
    if (panel === "history" || panel === "recovery" || panel === "research" || panel === "commands") setPanel(null);
  }, [state.profileId]);

  useLayoutEffect(() => {
    if (restricted && (panel === "recovery" || panel === "research" || panel === "ai" || panel === "ai-models" || panel === "local-ai" || panel === "local-models")) setPanel(null);
    if (restricted && dockTool && !toolAvailable(dockTool, true)) setDockTool("tabs");
  }, [restricted]);

  // The native tab owns its search and match count. Never reuse another document's input.
  useLayoutEffect(() => {
    setFindText(state.findText ?? null);
    setError("");
    if (panel === "reader") { setReader(null); setPanel(null); }
  }, [credentialKey]);

  useLayoutEffect(() => {
    if (state.loading && !state.findText) setFindText(null);
  }, [state.loading]);

  const closeFind = useCallback(() => {
    setFindText(null);
    void call("browser.find", { text: "" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!credentialOpen) setCredentialContext(undefined);
  }, [credentialOpen, credentialKey]);

  const openCredentials = useCallback((open: boolean) => {
    if (open) {
      setMenu(false); setTabMenu(null); setPanel(null); setSuggesting(false);
      if (finding) closeFind();
    }
    setCredentialContext(open ? credentialKey : undefined);
  }, [credentialKey, finding, closeFind, setPanel]);

  useEffect(() => {
    let live = true;
    receivedState.current = false;
    const stop = receive<BrowserState>("browser.state", (value) => {
      if (value && Array.isArray(value.tabs)) { receivedState.current = true; setState(value); }
    });
    const stopPrefs = receive<Partial<Preferences>>("prefs.state", (next) => {
      if (next && typeof next === "object") setPrefs((previous) => ({ ...previous, ...next }));
    });
    void Promise.all([call("prefs.read"), call("locale.strings", { locale: "en-US" }), call("browser.state")]).then(
      ([saved, en, browser]) => {
        if (!live) return;
        if (!receivedState.current) setState(browser);
        initialProfile.current = browser.profileId;
        const hint = typeof saved.initialLocale === "string" ? saved.initialLocale : navigator.language;
        const picked = coreLocales.find((entry) => hint === entry || hint.toLowerCase().startsWith(`${entry.toLowerCase()}-`)) ?? "en-US";
        setInitialLocale(picked);
        setPrefs({ ...DEFAULT_PREFS, ...saved });
        setEnglish(catalogOf(en));
        setBootstrapped(true);
      },
      (failure: unknown) => { if (live) setError(errorText(failure)); },
    );
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => { live = false; stop(); stopPrefs(); document.removeEventListener("visibilitychange", visibility); };
  }, []);

  useEffect(() => {
    if (!bootstrapped || !state.profileId || initialProfile.current === state.profileId) return;
    let current = true;
    const profile = state.profileId;
    void call("prefs.read").then((saved) => {
      if (!current) return;
      initialProfile.current = profile;
      setPrefs({ ...DEFAULT_PREFS, ...saved });
    }, (failure: unknown) => { if (current) setError(errorText(failure)); });
    return () => { current = false; };
  }, [bootstrapped, state.profileId]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = theme;
    if (!bootstrapped) return;
    if (locale === "en-US") { setCatalog(english); return; }
    let current = true;
    void call("locale.strings", { locale }).then(
      (value) => { if (current) setCatalog(catalogOf(value)); },
      (failure: unknown) => { if (current) { setCatalog(english); setError(errorText(failure)); } },
    );
    return () => { current = false; };
  }, [locale, theme, bootstrapped, english]);

  function changePreferences(values: Partial<Preferences>) {
    const profileId = state.profileId;
    const write = writeQueue.current.then(async () => {
      const latest = await call("prefs.update", { values, profileId });
      if (profileId && initialProfile.current !== profileId) return;
      setPrefs((previous) => ({ ...previous, ...(latest ?? values) }));
    });
    writeQueue.current = write.catch(() => {});
    return write;
  }

  async function browser(action: string, payload?: Record<string, unknown>) {
    try { await perform(action, payload); }
    catch (failure) { setError(errorText(failure)); throw failure; }
  }
  function act(action: string, payload?: Record<string, unknown>) {
    void browser(action, payload).catch(() => {});
  }

  async function openPanel(picked: Panel | null, topic?: string) {
    setMenu(false); setTabMenu(null); setSuggesting(false); setError(""); setPanelTarget(topic);
    if (picked === "recovery" && !recoveryEnabled || (picked === "research" || picked === "ai" || picked === "ai-models" || picked === "local-ai" || picked === "local-models") && restricted) return;
    if (picked && state.privateMode && regularPanels.has(picked)) {
      setError(t("The requested panel is unavailable in a private window."));
      return;
    }
    setHistoryFull(false);
    if (!await setPanel((picked === "history" && historyQuick || picked === "profiles" && profileQuick) ? null : picked)) return;
    if (picked === "reader") {
      setReader(null);
      void call("browser.reader").then(setReader, (failure: unknown) => setError(errorText(failure)));
    }
  }

  useLayoutEffect(() => {
    setTranslation(undefined);
  }, [state.profileId, state.activeId]);

  async function openDock(tool: DockTool, selection?: string) {
    if (!await setPanel(null) || !toolAvailable(tool, restricted)) return;
    setMenu(false); setTabMenu(null); setError(""); setSuggesting(false);
    setTranslation(selection ? { id: ++translationId.current, text: selection } : undefined);
    previousTool.current = tool;
    setDockTool(tool);
  }
  const closeDock = useCallback(() => {
    setTranslation(undefined);
    setDockTool(null);
    document.querySelector<HTMLButtonElement>(".dock-toggle")?.focus();
  }, []);
  function toggleDock() {
    setMenu(false); setTabMenu(null);
    if (dock) closeDock();
    else openDock(toolAvailable(previousTool.current, restricted) ? previousTool.current : "tabs");
  }

  async function search(query: string, newTab: boolean) {
    if (!query.trim()) return;
    if (!await setPanel(null)) return;
    setMenu(false); setSuggesting(false); setError("");
    await perform(newTab ? "browser.open" : "browser.navigate", { url: query });
  }

  function openUrl(url: string) { void search(url, true).catch((failure: unknown) => setError(errorText(failure))); }
  async function showFind() {
    if (pdfActions.current) { pdfActions.current.find(); return; }
    const search = document.querySelector<HTMLInputElement>(".panel-downloads .download-tools input, .panel-settings .settings-catalog-search input, .history-search input");
    if (search) { search.focus(); search.select(); return; }
    if (home || !await setPanel(null)) return;
    setMenu(false);
    setFindText((current) => current ?? "");
    window.requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  }

  const shortcut = async (key: string) => {
    if (confirmationOpen()) return;
    if (/^tab-[1-9]$/.test(key)) {
      const position = Number(key.at(-1));
      const tab = position === 9 ? state.tabs.at(-1) : state.tabs[position - 1];
      if (tab && await setPanel(null)) act("browser.select", { id: tab.id });
      return;
    }
    switch (key) {
      case "search-tabs":
        if (!bootstrapped || onboard) return;
        openPanel("tabs");
        window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".panel-tabs .tab-list-search input")?.select());
        break;
      case "command-palette":
        if (!bootstrapped || onboard) return;
        if (palette) {
          const input = document.querySelector<HTMLInputElement>(".command-query input");
          input?.focus(); input?.select();
        } else openPanel("commands");
        break;
      case "location": if (!await setPanel(null)) return; setMenu(false); window.requestAnimationFrame(() => {
        address.current?.focus(); address.current?.select();
      }); break;
      case "new-tab": if (!await setPanel(null)) return; setMenu(false); act("browser.open"); window.requestAnimationFrame(() => address.current?.focus()); break;
      case "close-tab":
        if (isSettingsPage(panel)) setPanel(null);
        else if (active && await setPanel(null)) act("browser.close", { id: active.id });
        break;
      case "reopen-tab": if (await setPanel(null)) act("browser.reopen"); break;
      case "new-window": act("browser.window"); break;
      case "private-window": act("browser.window", { privateMode: true }); break;
      case "find": showFind(); break;
      case "find-next": case "find-previous":
        if (finding && findText && !panel) act("browser.find", { text: findText, forward: key === "find-next" });
        else showFind();
        break;
      case "menu":
        if (await setPanel(null)) { setTabMenu(null); setSuggesting(false); setMenu(!menu); }
        break;
      case "bookmarks": openPanel("bookmarks"); break;
      case "reader": if (webUrl(active?.url)) openPanel(panel === "reader" ? null : "reader"); break;
      case "mute": case "duplicate": if (active) act("browser.tabAction", { id: active.id, action: key }); break;
      case "bookmark":
        if (bookmarked) openPanel("bookmarks");
        else if (active && webUrl(active.url)) act("library.addBookmark", { url: active.url, title: active.title });
        break;
      case "history": openPanel("history"); break;
      case "downloads": openPanel("downloads"); break;
      case "reload": act("browser.reload"); break;
      case "hard-reload": act("browser.reload", { hard: true }); break;
      case "back": act("browser.back"); break;
      case "forward": act("browser.forward"); break;
      case "fullscreen": if (active) act("browser.tabAction", { id: active.id, action: "fullscreen" }); break;
      case "devtools": if (active) act("browser.tabAction", { id: active.id, action: "devtools" }); break;
      case "manage-passwords": openPanel("settings", "passwords"); break;
      case "manage-addresses": openPanel("settings", "form-information"); break;
      case "open-settings": openPanel("settings"); break;
      case "open-help": openPanel("help"); break;
      case "zoom-in": case "zoom-out": case "zoom-reset": if (active) act("browser.tabAction", { id: active.id, action: key }); break;
      case "previous-tab": case "next-tab": {
        if (state.tabs.length < 2) break;
        const index = state.tabs.findIndex(({ id }) => id === state.activeId);
        const target = state.tabs[(index + state.tabs.length + (key === "next-tab" ? 1 : -1)) % state.tabs.length];
        if (target && await setPanel(null)) act("browser.select", { id: target.id });
        break;
      }
    }
  };
  const currentShortcut = useRef(shortcut);
  currentShortcut.current = shortcut;
  useEffect(() => {
    const remote = receive<{ command: string; bilgeulakId?: string; profileId?: string; tabId?: string; selection?: string }>(
      "browser.command", ({ command, bilgeulakId, profileId, tabId, selection }) => {
      if (confirmationOpen() || command === "local-ai-context") return;
      if (command === "translate-selection") {
        if (bootstrapped && !onboard && profileId === state.profileId && tabId === state.activeId && selection)
          void openDock("translation", selection);
        return;
      }
      if (bilgeulakId && (command === "open-help" || command === "open-settings")) {
        if (restricted || !bootstrapped || onboard) return;
        setRequestedPanel({ requestId: bilgeulakId, panel: command === "open-help" ? "help" : "settings" });
      }
      currentShortcut.current(command === "focus-address" ? "location" : command);
    });
    function keydown(event: KeyboardEvent) {
      if (confirmationOpen() || event.isComposing || !bootstrapped || onboard) return;
      if (event.key === "Escape") {
        if (tabMenu) setTabMenu(null);
        else if (menu) setMenu(false);
        else if (panel) setPanel(null);
        else if (finding) closeFind();
        return;
      }
      if (event.defaultPrevented || event.repeat) return;
      const action = browserShortcut(event.key, event.ctrlKey, event.altKey, event.shiftKey, event.metaKey);
      if (action) { event.preventDefault(); currentShortcut.current(action); }
    }
    window.addEventListener("keydown", keydown);
    return () => { remote(); window.removeEventListener("keydown", keydown); };
  }, [onboard, bootstrapped, tabMenu, menu, panel, finding, closeFind, restricted, state.profileId, state.activeId]);

  // A dispatched shortcut may be vetoed (for example, by an unsaved PDF).
  useEffect(() => {
    if (!requestedPanel) return;
    setRequestedPanel(undefined);
    if (!restricted && panel === requestedPanel.panel && document.querySelector(".panel-" + panel + " .panel-body")) {
      void call("bilgeulak.panelReady", requestedPanel).catch(() => {});
    }
  }, [requestedPanel, panel, restricted]);

  const changeTab = (id: string, action: string, data: Record<string, unknown>) =>
    act("browser.tabAction", { id, action, ...data });
  const contextTab = state.tabs.find(({ id }) => id === tabMenu);
  const showHome = home && (!panel || palette) && !onboard;
  const browserActive = active ? { title: active.title, url: active.url } : undefined;
  const selectedWorkspace = Array.isArray(state.workspaces) ? state.workspaces.find(({ id }) => id === state.workspaceId) :
    state.workspaces?.workspaces.find(({ id }) => id === (!Array.isArray(state.workspaces) ? state.workspaces?.activeId : undefined));
  const title = themeLabels[theme];
  const currentProfile = state.profiles?.find(({ id }) => id === state.profileId);
  const currentProfileLabel = profileLabel(currentProfile, t);
  const profiles = !state.privateMode && <Profiles openUrl={openUrl} profiles={state.profiles ?? []} activeId={state.profileId} action={browser} />;
  const selectTab = async (id:string) => { if (await setPanel(null)) act("browser.select", { id }); };
  const tabsPanel = <TabList key={privacyKey} state={state} select={selectTab}
    close={(id) => act("browser.close", { id })} context={async (id) => { if (await setPanel(null)) setTabMenu(id); }} />;

  return <LocaleContext.Provider value={{ locale, t }}>
    <SceneMotion.Provider value={animate && visible}>
    <WindowVisibleContext.Provider value={windowVisible}>
    <AiProvider key={privacyKey} allowed={bootstrapped && !onboard && !restricted}>
    <LocalAiProvider allowed={bootstrapped && !onboard && !restricted} profileId={state.profileId} onOpen={() => { if (panel !== "pdf") openDock("local-ai"); }}>
    <AgentProvider available={bootstrapped && !onboard && !state.privateMode && !state.guestMode} profile={currentProfileLabel}>
    <SettingsSession>
      <div className="app-shell" data-density={prefs.density} data-animate={animate} data-page={!home} data-page-overlay={pageOverlay}
        style={{
          "--shell-zoom": prefs.shellZoom / 100, "--wallpaper-opacity": prefs.wallpaperOpacity / 100,
        } as CSSProperties}>
        <div className="chrome" inert={onboard || modalPanel}>
          <div className="tab-band" data-window-caption={caption} data-window-fullscreen={Boolean(state.fullscreen)}>
            <button type="button" className="brand-button" title={t("Home")} aria-label={t("Home")}
              onClick={async () => { if (await setPanel(null)) act("browser.home"); }}><BrandMark theme={theme} /></button>
            {!state.vertical && <TabStrip changeTab={changeTab} state={state} select={selectTab}
              close={(id) => act("browser.close", { id })} context={setTabMenu} />}
            <IconButton icon="plus" label={t("New tab")} onClick={() => shortcut("new-tab")} />
            <span className="drag-space" aria-hidden="true" />
            <IconButton icon="workspace" label={t("Workspaces")} disabled={state.privateMode} onClick={() => openPanel("workspaces")} />
            <IconButton icon="sidebar" label={t(state.vertical ? "Horizontal tabs" : "Vertical tabs")} aria-pressed={Boolean(state.vertical)}
              onClick={() => act("browser.tabAction", { id: active?.id, action: "vertical" })} />
            {state.privateMode && <span className="private-indicator"><Icon name="private" />{t(state.guestMode ? "Guest window" : "Private window")}</span>}
          </div>
          <div className="nav-row" inert={isSettingsPage(panel)}>
            <IconButton icon="back" label={t("Back")} disabled={!state.canBack} onClick={() => act("browser.back")} />
            <IconButton icon="forward" label={t("Forward")} disabled={!state.canForward} onClick={() => act("browser.forward")} />
            <IconButton icon={active?.loading ? "close" : "reload"} label={t(active?.loading ? "Stop" : "Reload")} disabled={home}
              onClick={() => act(active?.loading ? "browser.stop" : "browser.reload")} />
            <Omnibox addressRef={address} url={home ? "" : state.url || active?.url || ""} tabId={`${state.profileId ?? ""}:${state.activeId ?? ""}`} privateMode={state.privateMode || !!active?.isolated}
              zoom={state.zoom ?? 100} changeZoom={(action) => active && act("browser.tabAction", { id: active.id, action })}
              prefs={prefs} tabs={state.tabs} active={active} openMedia={() => openPanel("privacy")}
              settings={() => openPanel("settings", "search")} selectTab={selectTab}
              onSuggestions={setSuggesting} navigate={(url) => search(url, false)} />
            {(floating || (active?.miniAvailable && !state.splitId)) &&
              <button type="button" className="icon-button meeting-mini" title={t(miniLabel)} aria-label={t(miniLabel)}
                aria-pressed={!!floating} onClick={()=>act("browser.tabAction",{id:floating?.id ?? active?.id,action:"meeting-mini"})}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="4" width="20" height="16" rx="3"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/>
                  <path d={floating?"M10 12 6 8m0 4V8h4":"M6 8l4 4m-4 0h4V8"}/>
                </svg>
              </button>}
            <IconButton icon="bookmark" className="bookmark-toolbar" label={t(bookmarked ? "Edit bookmark" : "Bookmark this page")}
              aria-pressed={bookmarked} disabled={!webUrl(active?.url)} onClick={() => shortcut("bookmark")} />
            <CredentialFill privateMode={state.privateMode || !!active?.isolated} url={credentialUrl} contextKey={credentialKey}
              open={credentialOpen} onOpenChange={openCredentials} />
            <IconButton icon="download" className="optional-toolbar" aria-keyshortcuts="Control+J" label={t("Downloads")} onClick={() => openPanel("downloads")} />
            <IconButton icon="history" className="optional-toolbar history-toolbar" label={t("History")}
              disabled={state.privateMode} aria-expanded={historyQuick} aria-controls={historyQuick ? "history-popup" : undefined}
              onClick={() => openPanel("history")} />
            <IconButton icon="extensions" className="optional-toolbar" label={t("Extension Hub")} disabled={state.privateMode} onClick={() => openPanel("extensions")} />
            {state.extensionSidePanel && <IconButton icon="close" label={t("Close extension side panel")} onClick={() => act("extensions.closeSidePanel")} />}
            <IconButton icon="orbital" className="narrow-secondary" label={t("Sapifortis Bilgeulak")} disabled={restricted} onClick={() => openPanel("ai")} />
            <IconButton icon="sidebar" className="dock-toggle" label={t(dock ? "Close side panel" : "Open side panel")}
              aria-expanded={!!dock} aria-controls={dock ? "tools-dock" : undefined} onClick={toggleDock} />
            <ShieldButton key={state.profileId} state={state} open={()=>openPanel("privacy")} />
            {!state.privateMode && <button type="button" className="icon-button profile-toolbar" aria-label={t("Profiles")}
              aria-expanded={profileQuick} aria-controls={profileQuick ? "profile-popup" : undefined}
              title={currentProfileLabel} onClick={() => openPanel("profiles")}>
              <ProfileAvatar profile={currentProfile} />
            </button>}
            <IconButton icon="more" label={t("Browser menu")} aria-haspopup="menu" aria-expanded={menu} onClick={() => {
              if (panel === "history" || profileQuick) setPanel(null);
              setMenu(!menu); setTabMenu(null); setSuggesting(false);
            }} />
          </div>
          {finding && <FindBar inputRef={findInput} text={findText} setText={setFindText} result={state.findResult}
            run={(text, forward) => act("browser.find", { text, forward })} close={closeFind} />}
          {historyQuick && <div className="history-quick-layer">
            <History mode="quick" scopedProfile={state.profileId} recentlyClosed={state.recentlyClosed}
              open={openUrl} restore={(id) => browser("browser.reopen", { id })} close={() => setPanel(null)}
              fullPage={(view) => { setHistoryView(view); setHistoryFull(true); }} />
          </div>}
          {profileQuick && <div className="history-quick-layer">
            <Profiles quick openUrl={openUrl} profiles={state.profiles ?? []} activeId={state.profileId} action={browser} close={closePanel}
              manage={() => openPanel("settings")} />
          </div>}
        </div>
        <div className="body-grid" data-vertical={Boolean(state.vertical)} data-docked={!!dock}
          inert={onboard || (Boolean(panel) && !historyQuick && !profileQuick)}>
          {state.vertical && <aside className="vertical-rail">
            <button className="workspace-switch" type="button" disabled={state.privateMode} onClick={() => openPanel("workspaces")}>
              <Icon name="workspace" /><span>{selectedWorkspace?.label || t("Workspaces")}</span></button>
            <TabStrip vertical changeTab={changeTab} state={state} select={selectTab}
              close={(id) => act("browser.close", { id })} context={setTabMenu} />
            <button type="button" className="new-rail-tab" onClick={() => shortcut("new-tab")}><Icon name="plus" />{t("New tab")}</button>
          </aside>}
          <main className="page-anchor" id="browser-content">
            {showHome && <Home icons={restricted ? undefined : icons} key={state.profileId} profile={state.profileId ?? ""} privateMode={restricted} prefs={prefs} theme={theme} update={changePreferences}
              openPanel={(picked) => openPanel(picked, picked === "help" ? "browser-commands" : undefined)}
              onSearch={search} showError={setError} localAi={<LocalAiComposer openPanel={openPanel} />} ai={<AiComposer openPanel={openPanel} />} />}
            {active?.miniOpen && <div className="page-message">
              <h2>{t("Meeting in mini window")}</h2>
              <button type="button" className="primary" onClick={()=>act("browser.tabAction",{id:active.id,action:"meeting-mini"})}>{t("Return to meeting")}</button>
            </div>}
            {!home && state.error && <div className="page-message">
              <h2>{t(active?.crashed ? "The tab stopped responding." : "The page could not be loaded.")}</h2>
              <ErrorLine error={t(state.error.replace(/\(ERR_[A-Z0-9_]+\)\.$/, "({code})."),
                { code: state.error.match(/\((ERR_[A-Z0-9_]+)\)\.$/)?.[1] ?? "" })} />
              <button type="button" onClick={() => act("browser.reload")}>{t("Reload")}</button>
            </div>}
            <PaneControls key={privacyKey + ":" + (state.extensionSidePanel?.extensionId ?? "")}
              profile={restricted ? undefined : state.profileId} extension={state.extensionSidePanel?.extensionId}
              dock={!!dock} split={!!state.splitId && state.splitId !== state.activeId}
              covered={pageCovered} overlay={pageOverlay} fullscreen={!!state.htmlFullscreen}
              vertical={!!state.vertical} zoom={prefs.shellZoom / 100} finding={finding} home={home} />
          </main>
          {dock && <ToolsDock key={privacyKey} tool={dock} choose={openDock} close={closeDock}
            restricted={restricted} extension={state.extensionSidePanel}>
            {dock === "bookmarks" && <Library compact browser={browser} open={openUrl} active={browserActive}
              privateMode={false} profile={currentProfile} profileKey={state.profileId} />}
            {dock === "history" && <History mode="settings" scopedProfile={state.profileId} open={openUrl}
              recentlyClosed={state.recentlyClosed} restore={id => browser("browser.reopen", { id })} />}
            {dock === "downloads" && <Downloads compact browser={browser} />}
            {(dock === "notes" || dock === "sources") && <ResearchWorkspace state={state} view={dock} close={closeDock} />}
            {dock === "translation" && <Translator key={translation?.id} initialText={translation?.text} />}
            {dock === "local-ai" && <>
              {!home && <div className="form-row">{["Summarize", "Key points", "Ask about page"].map(task =>
                <button type="button" key={task} onClick={() => pageDraft(task)}>{t(task)}</button>)}</div>}
              <LocalAiComposer openPanel={openPanel} />
            </>}
            {dock === "ai" && <AiComposer openPanel={openPanel} />}
            {dock === "tabs" && tabsPanel}
          </ToolsDock>}
        </div>
        <footer className="status-bar">
          <span>Sapifortis <span aria-hidden="true">/</span> {t(title)}</span>
          {recoveryEnabled && state.recoveryAvailable && <button type="button" className="link-button restore-session"
            onClick={() => openPanel("recovery")}>{t("Restore a previous session")}</button>}
          {state.splitId && <button type="button" className="link-button" onClick={() =>
            act("browser.tabAction", { id: active?.id, action: "unsplit" })}>{t("Close split view")}</button>}
          {active?.group && <span>{active.group}</span>}
          {active?.isolated && <strong>{t("Isolated tab")}</strong>}
          {state.unusual && <strong>{t("Review this address")}</strong>}
          {state.tabs.some(tab=>tab.id !== state.activeId && tab.access?.length) && <button className="link-button" type="button" onClick={()=>openPanel("privacy")}>{t("Media access granted")}</button>}
        </footer>
        <AgentBar openBilgeulak={!restricted && !modalPanel ? () => openPanel("ai-models") : undefined} />
        {error && !panel && <div className="app-error"><ErrorLine error={t(error)} />
          <IconButton icon="close" label={t("Close")} onClick={() => setError("")} /></div>}
        {menu && <BrowserMenu state={state} active={active} close={() => setMenu(false)} toggleDock={toggleDock} docked={!!dock}
          perform={(action, payload) => { setMenu(false); act(action, payload); }} openPanel={openPanel} find={showFind} />}
        {contextTab && <TabMenu key={contextTab.id} tab={contextTab} state={state} close={() => setTabMenu(null)} perform={(action, values) => {
          act("browser.tabAction", { id: contextTab.id, action, ...values }); setTabMenu(null);
        }} />}
        {!bootstrapped && <div className="panel-scrim"><div className="onboarding"><BrandMark theme={theme} className="hero-mark" />
          <p role="status">{t("Opening browser…")}</p><ErrorLine error={error} /></div></div>}
        {onboard && <LanguageOnboarding theme={theme} selected={initialLocale} preview={setInitialLocale} choose={(value) => {
          void changePreferences({ locale: value }).catch((failure: unknown) => setError(errorText(failure)));
        }} error={error} />}
        {panel === "history" && historyFull && <History mode="full" scopedProfile={state.profileId} initialView={historyView}
          recentlyClosed={state.recentlyClosed} open={openUrl} restore={(id) => browser("browser.reopen", { id })}
          close={() => setPanel(null)} />}
        {panel && panel !== "history" && !profileQuick && <PanelFrame panel={panel} close={() => setPanel(null)} error={error ? t(error) : ""}
          profile={restricted ? undefined : state.profileId} zoom={prefs.shellZoom / 100}>
          <Suspense fallback={<p role="status">{t("Loading…")}</p>}>
            {panel === "commands" && <CommandPalette key={privacyKey} state={state} restricted={restricted}
              open={openUrl} panel={openPanel} dock={openDock}
              shortcut={name => { closePanel(); shortcut(name); }}
              action={(name, payload) => { closePanel(); act(name, payload); }}
              theme={theme => { closePanel(); void changePreferences({ theme }).catch(failure => setError(errorText(failure))); }} />}
            {panel === "settings" && <Settings prefs={prefs} update={changePreferences} state={state} initialCategory={panelTarget}
              browser={browser} openPanel={openPanel} active={active} open={openUrl} leave={() => setPanel(null)}
              resources={<Resources showAbout={false} />} tabs={tabsPanel} profiles={profiles} />}
            {panel === "languages" && <Languages prefs={prefs} update={changePreferences} />}
            {panel === "bookmarks" && <Library browser={browser} open={openUrl} active={browserActive}
              privateMode={state.privateMode} profile={currentProfile} profileKey={state.profileId} />}
            {panel === "downloads" && <Downloads browser={browser} targetId={panelTarget} />}
            {panel === "extensions" && <Extensions currentUrl={state.url} leave={() => setPanel(null)} browser={browser} />}
            {panel === "ai" && <AiComposer openPanel={openPanel} />}
            {panel === "local-ai" && <LocalAiComposer openPanel={openPanel} />}
            {panel === "local-models" && <ModelHub open={openUrl} />}
            {panel === "ai-models" && <BilgeulakSettings />}
            {panel === "research" && !restricted && <div className="stack">
              <ResearchWorkspace key={state.profileId} state={state} view="all" close={closePanel} />
              <Research open={openUrl} />
            </div>}
            {panel === "recovery" && <RecoveryCenter state={state} close={closePanel} />}
            {panel === "help" && <Help active={catalog} english={english} openPanel={openPanel} privateMode={restricted} initialTopic={panelTarget} />}
            {panel === "reader" && <Reader content={reader} close={closePanel} />}
            {panel === "pdf" && <PdfStudio actions={pdfActions} localAi={!restricted && <LocalAiComposer openPanel={openPanel} />} />}
            {panel === "privacy" && <Privacy state={state} browser={browser} />}
            {panel === "workspaces" && <Workspaces browser={browser} />}
            {panel === "resources" && <Resources />}
            {panel === "tabs" && tabsPanel}
          </Suspense>
        </PanelFrame>}
      </div>
    </SettingsSession>
    </AgentProvider>
    </LocalAiProvider>
    </AiProvider>
    </WindowVisibleContext.Provider>
    </SceneMotion.Provider>
  </LocaleContext.Provider>;
}

type TabStripProps = {
  changeTab?: (id: string, action: string, data: Record<string, unknown>) => void;
  state: BrowserState; vertical?: boolean; select: (id: string) => void; close: (id: string) => void; context: (id: string) => void;
};

function TabList({ state, ...actions }: TabStripProps) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const list = useRef<HTMLDivElement>(null);
  const isolated = state.tabs.find(tab => tab.id === state.activeId)?.isolated;
  const groups = new Map<string, Tab[]>();
  const pinned: Tab[] = [];
  for (const tab of state.tabs) {
    if (isolated && !tab.isolated) continue;
    if (!matchesSearch(query, locale, [tab.group, tab.url, isHome(tab.url) ? t("New tab") : tab.title])) continue;
    if (tab.pinned) { pinned.push(tab); continue; }
    const name = tab.group || "";
    const rows = groups.get(name) ?? [];
    rows.push(tab);
    groups.set(name, rows);
  }
  const sections = [...groups].map(([name, rows]) => ({ id: "group-" + name, name: name || t("Ungrouped tabs"), rows }));
  if (pinned.length) sections.unshift({ id: "pinned", name: t("Pinned tabs"), rows: pinned });
  return <div className="tab-list" ref={list}>
    <label className="tab-list-search">
      <Icon name="search" />
      <input type="search" aria-label={t("Search tabs")} placeholder={t("Search tabs by title, address or group")} value={query}
        onChange={event => { setQuery(event.currentTarget.value); setCollapsed(new Set()); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          const first = list.current?.querySelector<HTMLButtonElement>(".tab-select");
          if (first && event.key === "Enter") { event.preventDefault(); first.click(); }
          if (first && event.key === "ArrowDown") { event.preventDefault(); first.focus(); }
        }} />
    </label>
    {!sections.length && <p role="status">{t("No matching items")}</p>}
    {sections.map(({ id, name, rows }) => <section key={id}>
      <button type="button" className="tab-group-label" aria-expanded={!collapsed.has(id)} onClick={() => {
        const next = new Set(collapsed);
        if (next.has(id)) next.delete(id); else next.add(id);
        setCollapsed(next);
      }}><span aria-hidden="true">{collapsed.has(id) ? "▸" : "▾"}</span><bdi>{name}</bdi> <small>{rows.length}</small></button>
      {!collapsed.has(id) && <TabStrip vertical state={{ ...state, tabs: rows }} {...actions} />}
    </section>)}
  </div>;
}

function TabStrip({ state, vertical = false, select, close, context, changeTab }: TabStripProps) {
  const { t } = useLocale();
  const tabList = useRef<HTMLDivElement>(null);
  const { edges, scroll, startDrag, suppressClick } = useTabMotion(tabList, state.tabs, vertical, changeTab);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const currentGroup = state.tabs.find(tab => tab.id === state.activeId)?.group;
  useEffect(() => {
    if (currentGroup) setCollapsed(previous => {
      if (!previous.has(currentGroup)) return previous;
      const next = new Set(previous); next.delete(currentGroup); return next;
    });
  }, [state.activeId, currentGroup]);
  const activeIndex = state.tabs.findIndex(tab => tab.id === state.activeId);
  const precedingPins = state.tabs.slice(0, activeIndex).filter(tab => tab.pinned).length;
  useLayoutEffect(() => {
    const strip = tabList.current;
    const current = strip?.querySelector<HTMLElement>('.tab[data-selected="true"]');
    if (!strip || !current) return;
    const reveal = () => {
      if (strip.scrollWidth <= strip.clientWidth && strip.scrollHeight <= strip.clientHeight) return;
      // Restrict scrolling to the list, including when the list is embedded in Settings.
      const options = { block: "nearest", inline: "nearest", behavior: "instant", container: "nearest" } as const;
      current.scrollIntoView(options);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    observer.observe(current);
    return () => observer.disconnect();
  }, [state.activeId, activeIndex, precedingPins, vertical, collapsed, currentGroup]);
  function keys(event: ReactKeyboardEvent, index: number) {
    if (event.key === "Delete") { event.preventDefault(); const tab = state.tabs[index]; if (tab) close(tab.id); return; }
    if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) {
      event.preventDefault(); const tab = state.tabs[index]; if (tab) context(tab.id); return;
    }
    const arrows = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    if (![...arrows, "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const backwards = (event.key === arrows[0]) !== (!vertical && document.documentElement.dir === "rtl");
    if (event.shiftKey && changeTab) {
      const target = event.key === "Home" ? 0 : event.key === "End" ? state.tabs.length - 1 : index + (backwards ? -1 : 1);
      if (target >= 0 && target < state.tabs.length) changeTab(state.tabs[index].id, "reorder", { index: target });
      return;
    }
    const next = event.key === "Home" ? 0 : event.key === "End" ? state.tabs.length - 1 :
      (index + state.tabs.length + (backwards ? -1 : 1)) % state.tabs.length;
    const tab = state.tabs[next];
    if (tab) {
      select(tab.id);
      requestAnimationFrame(() => tabList.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${tab.id}"] .tab-select`)?.focus());
    }
  }
  const overflow = !vertical && (edges.start || edges.end);
  const rtl = document.documentElement.dir === "rtl";
  return <>
    {overflow && <IconButton className="tab-scroll" icon={rtl ? "forward" : "back"} disabled={!edges.start}
      label={t("Scroll to earlier tabs")} onClick={() => scroll(-1)} />}
    <div className={`tab-strip ${vertical ? "vertical" : ""}`} role="tablist" ref={tabList}
    aria-label={t("Tabs")} aria-orientation={vertical ? "vertical" : "horizontal"}>
    {state.tabs.map((tab, index) => {
      const label = isHome(tab.url) ? t("New tab") : tab.title || tab.url;
      const selected = tab.id === state.activeId;
      const title = [label, tab.group, tab.muted ? t("Muted") : ""].filter(Boolean).join(" · ");
      const group = tab.group;
      const color = tab.tabColor ?? (group ? groupColor(group) : undefined);
      const style = color ? { "--tab-color": tabColors[color] } as CSSProperties : undefined;
      const folded = !!group && collapsed.has(group);
      return <Fragment key={tab.id}>
        {changeTab && group && state.tabs[index - 1]?.group !== group && <button type="button"
          className="tab-group-chip" style={style} data-tab-id={tab.id} data-group-name={group}
          aria-expanded={!folded} title={group} onContextMenu={event => { event.preventDefault(); context(tab.id); }}
          onClick={() => {
            const next = new Set(collapsed);
            if (folded) next.delete(group);
            else {
              next.add(group);
              if (currentGroup === group) {
                const outside = state.tabs.find(item => item.group !== group && (!item.group || !next.has(item.group)));
                if (outside) select(outside.id);
              }
            }
            setCollapsed(next);
          }}>
          <span aria-hidden="true">{folded ? "▸" : "▾"}</span><bdi>{group}</bdi>
          <small>{state.tabs.filter(other => other.group === group).length}</small>
        </button>}
        {(!folded || selected) && <div className={`tab ${tab.loading ? "loading" : ""}`} data-selected={selected}
        data-tab-id={tab.id} data-tinted={!!color} style={style} data-pinned={Boolean(tab.pinned)}
        onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); close(tab.id); } }}
        onContextMenu={(event) => { event.preventDefault(); context(tab.id); }}>
        <button type="button" role="tab" className="tab-select" aria-selected={selected} aria-controls="browser-content"
          tabIndex={selected || activeIndex < 0 && index === 0 ? 0 : -1} title={title} onPointerDown={event => startDrag(event, tab)}
          onDragStart={event => event.preventDefault()}
          onClick={event => { if (!event.detail || !suppressClick.current) select(tab.id); }} onKeyDown={(event) => keys(event, index)}>
          {tab.loading ? <Icon name="orbital" /> : <TabIcon url={tab.url} favicon={tab.favicon} />}
          {tab.group && <span className="group-dot" aria-label={tab.group} />}
          {tab.isolated && <span className="tab-access" title={t("Isolated tab")}>◇</span>}
          <span dir="auto" className="tab-label">{label}</span>
          {vertical && tab.group && tab.pinned && <small className="tab-group-name" dir="auto">{tab.group}</small>}
          {!!tab.access?.length && <span className="tab-access" title={t("Media access granted")}>{tab.access.map(k=>k==="microphone"?"MIC":k==="camera"?"CAM":k==="screen"?"SCR":k==="tabAudio"?"TAB":"SYS").join("·")}</span>}
          {tab.audible && !tab.muted && <span aria-label={t("Sound")}>♫</span>}{tab.muted && <span aria-label={t("Muted")}>◌</span>}
        </button>
        <IconButton icon="close" className="tab-close" label={`${t("Close tab")} · ${label}`} tabIndex={-1}
          onClick={() => close(tab.id)} />
        </div>}
      </Fragment>;
    })}
    </div>
    {overflow && <IconButton className="tab-scroll" icon={rtl ? "back" : "forward"} disabled={!edges.end}
      label={t("Scroll to later tabs")} onClick={() => scroll(1)} />}
  </>;
}

type ZoomAction = "zoom-in" | "zoom-out" | "zoom-reset";
function ZoomControls({ zoom, change, menu, disabled }: {
  zoom: number; change(action: ZoomAction): void; menu?: boolean; disabled?: boolean;
}) {
  const { locale } = useLocale();
  const labels = pageZoomLabels(locale);
  const role = menu ? "menuitem" : undefined;
  return <div className={menu ? "menu-zoom" : "address-zoom"} role="group" aria-label={labels.title}>
    {menu && <span>{labels.title}</span>}
    <button type="button" role={role} disabled={disabled || zoom <= 50} aria-label={labels.out}
      title={labels.out + " (Ctrl+-)"} onClick={() => change("zoom-out")}>{"\u2212"}</button>
    <button type="button" role={role} disabled={disabled} aria-label={labels.reset} aria-description={zoom + "%"}
      title={labels.reset + " (Ctrl+0)"} onClick={() => change("zoom-reset")}>{zoom}%</button>
    <button type="button" role={role} disabled={disabled || zoom >= 250} aria-label={labels.in}
      title={labels.in + " (Ctrl++)"} onClick={() => change("zoom-in")}>+</button>
  </div>;
}

function Omnibox({ zoom, changeZoom, addressRef, url, tabId, privateMode, prefs, tabs, active, openMedia, selectTab, settings, onSuggestions, navigate }: {
  zoom: number; changeZoom(action: ZoomAction): void;
  addressRef: React.RefObject<HTMLInputElement | null>; url: string; tabId: string | null; privateMode: boolean;
  prefs: Pick<Preferences, "addressSuggestions" | "suggestBookmarks" | "suggestHistory" | "searchEngine">;
  tabs: Tab[]; active?: Tab; openMedia(): void; selectTab(id: string): void; settings(): void;
  onSuggestions: (open: boolean) => void; navigate: (value: string) => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const [value, setValue] = useState(url);
  const [editing, setEditing] = useState(false);
  const [touched, setTouched] = useState(false);
  const [matches, setMatches] = useState<{ key: string; rows: AddressSuggestion[]; completion?: string }>();
  const allowCompletion = useRef(false);
  const [selected, setSelected] = useState(-1);
  const [invalid, setInvalid] = useState("");
  const submission = useRef(0);
  const request = useRef(0);
  const focusedTab = useRef(tabId);
  const [composing, setComposing] = useState(false);
  const { addressSuggestions, suggestBookmarks, suggestHistory } = prefs;
  const [filter, setFilter] = useState<"history" | "bookmark" | "tabs">();
  const key = JSON.stringify([value, tabId, url, locale, addressSuggestions, suggestBookmarks, suggestHistory, filter]);
  const enabled = !privateMode && addressSuggestions;
  const visible = enabled && editing && touched && !composing && !!value.trim() && value.length <= 256 && focusedTab.current === tabId;
  const matched = visible && matches?.key === key ? matches : undefined;
  const rows = matched?.rows ?? [];
  const tabRows = visible && filter === "tabs" ? tabs.flatMap(tab => {
    if (tab.isolated || tab.id === active?.id) return [];
    const displayUrl = websiteDisplayUrl(tab.url);
    return displayUrl && matchesSearch(value, locale, [tab.title, displayUrl.replace(/^https?:\/\//, "")])
      ? [{ title: tab.title, displayUrl, id: tab.id, favicon: tab.favicon }] : [];
  }) : [];
  const completion = selected < 0 ? matched?.completion : undefined;
  const defaultIndex = rows.findIndex(row => row.defaultMatch);
  const count = 1 + rows.length + tabRows.length;
  const highlighted = selected >= 0 && selected < count ? selected : defaultIndex + 1;
  const mediaLabel = active?.access?.length ? t("Media access granted") : active?.mediaPaused ? t("Media access paused") : "";
  let searchLabel = "";
  if (visible) {
    try {
      if (addressDestination(value, prefs.searchEngine).href === searchDestination(value, prefs.searchEngine).href)
        searchLabel = t("Search with {engine}", { engine: engineLabels[prefs.searchEngine] });
    } catch { /* The navigation handler reports invalid addresses on submit. */ }
  }
  useLayoutEffect(() => {
    if (visible) document.getElementById("suggestion-" + highlighted)?.scrollIntoView({ block: "nearest" });
  }, [visible, highlighted, key]);
  useLayoutEffect(() => {
    if (completion) addressRef.current?.setSelectionRange(value.length, completion.length);
  }, [addressRef, completion, value]);
  const overlay = visible || !!invalid;
  useEffect(() => { onSuggestions(overlay); return () => onSuggestions(false); }, [overlay, onSuggestions]);
  function clearInvalid() {
    ++submission.current;
    setInvalid("");
  }
  useEffect(() => {
    if (focusedTab.current !== tabId || !editing) {
      focusedTab.current = tabId;
      clearInvalid();
      setValue(url); setTouched(false); setFilter(undefined); setMatches(undefined); setSelected(-1); ++request.current;
    }
  }, [url, tabId, editing]);
  useEffect(() => {
    const current = ++request.current;
    setSelected(-1);
    if (!visible || filter === "tabs" || (!suggestBookmarks && !suggestHistory)) {
      setMatches(undefined); return;
    }
    const timer = window.setTimeout(() => {
      void call("library.suggestions", { query: value, source: filter }).then(
        (rows) => {
          if (current !== request.current) return;
          const field = addressRef.current;
          const atEnd = field?.selectionStart === value.length && field.selectionEnd === value.length;
          setMatches({ key, rows, completion: allowCompletion.current && atEnd ? addressCompletion(value, rows) : undefined });
        },
        () => { if (current === request.current) setMatches(undefined); },
      );
    }, 65);
    return () => { ++request.current; window.clearTimeout(timer); };
  }, [value, visible, key, filter, suggestBookmarks, suggestHistory]);
  function submit(target: string) {
    if (!target.trim()) return;
    const id = ++submission.current;
    ++request.current;
    setMatches(undefined); setTouched(false); setSelected(-1); setInvalid("");
    // Leave the entered text available for correction until the browser accepts it.
    void navigate(target).then(() => {
      if (id === submission.current) { setEditing(false); addressRef.current?.blur(); }
    }, (failure: unknown) => {
      if (id === submission.current) setInvalid(errorText(failure));
    });
  }
  function choose(index: number) {
    const tab = tabRows[index - 1];
    if (tab) { setEditing(false); addressRef.current?.blur(); selectTab(tab.id); return; }
    submit(rows[index - 1]?.url ?? (selected < 0 ? completion : undefined) ?? value);
  }
  function option(index: number) {
    return { id: "suggestion-" + index, role: "option", "aria-selected": index === highlighted,
      onClick: () => index === 0 ? submit(value) : choose(index) };
  }
  return <form className="omnibox" data-open={visible} role="search" onSubmit={(event) => {
    event.preventDefault(); if (!composing) choose(highlighted);
  }} onBlur={event => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    allowCompletion.current = false; clearInvalid(); setEditing(false); setMatches(undefined); ++request.current;
  }}>
    {webUrl(url) && !editing ? <button type="button" className="link-button" title={t("Copy clean link")} aria-label={t("Copy clean link")}
      onClick={()=>void call("browser.security",{op:"copy",id:tabId?.split(":").at(-1),origin:new URL(url).origin}).catch(()=>undefined)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5V3H3v12h2"/></svg></button> : <Icon name="search" />}
    <input ref={addressRef} dir="ltr" role="combobox" aria-autocomplete="both" aria-expanded={visible}
      aria-invalid={!!invalid} aria-errormessage={invalid ? "address-error" : undefined}
      aria-controls={visible ? "address-suggestions" : undefined} aria-activedescendant={visible ? `suggestion-${highlighted}` : undefined}
      aria-label={t("Address bar")} maxLength={4096} placeholder={t("Search or enter an address")} spellCheck={false}
      autoCapitalize="off" autoCorrect="off" autoComplete="off" value={completion ?? value}
      onCompositionStart={() => { allowCompletion.current = false; setComposing(true); setMatches(undefined); ++request.current; }}
      onCompositionEnd={(event) => { setComposing(false); setTouched(true); setValue(event.currentTarget.value); }}
      onChange={(event) => {
        clearInvalid();
        allowCompletion.current = !composing && (event.nativeEvent as InputEvent).inputType === "insertText";
        ++request.current; setMatches(undefined); setSelected(-1); setTouched(true); setValue(event.currentTarget.value);
      }}
      onFocus={() => setEditing(true)}
      onPointerDown={() => {
        allowCompletion.current = false;
        if (completion) { setValue(completion); setMatches(undefined); }
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing) return;
        if (completion && (event.key === "ArrowRight" || event.key === "End")) {
          event.preventDefault(); allowCompletion.current = false;
          setValue(completion); setMatches(undefined);
          event.currentTarget.setSelectionRange(completion.length, completion.length);
        } else if (event.key === "Enter") {
          event.preventDefault(); choose(highlighted);
        } else if (event.key === "Escape" && (visible || touched && allowCompletion.current)) {
          event.stopPropagation(); allowCompletion.current = false; setTouched(false); setFilter(undefined); setMatches(undefined); setSelected(-1); ++request.current;
        } else if (completion && (event.key === "ArrowLeft" || event.key === "Home")) {
          event.preventDefault(); allowCompletion.current = false; setMatches(undefined);
          const pos = event.key === "Home" ? 0 : value.length;
          event.currentTarget.setSelectionRange(pos, pos);
        } else if (event.key === "Escape" && (invalid || value !== url)) {
          event.stopPropagation(); clearInvalid(); setTouched(false); setValue(url); event.currentTarget.select();
        } else if (visible && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          const offset = event.key === "ArrowDown" ? 1 : -1;
          setSelected((highlighted + offset + count) % count);
        }
      }} />
    {!visible && active && (webUrl(url) || url.startsWith("file:///")) &&
      <ZoomControls zoom={zoom} change={changeZoom} />}
    {invalid && <div id="address-error" className="app-error address-error"><ErrorLine error={t(invalid)} /></div>}
    {mediaLabel && <button type="button" className="media-indicator" title={mediaLabel} aria-label={mediaLabel} onClick={openMedia}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        {active?.access?.includes("camera") && !active.access.includes("microphone") ?
          <path d="M3 6h12v12H3z M15 10l6-4v12l-6-4z"/> :
          <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11v1a7 7 0 0014 0v-1M12 19v3M8 22h8"/></>}
        {active?.mediaPaused && <path d="M3 3l18 18"/>}
      </svg>
    </button>}
    {visible && <div className="address-dropdown" onMouseDown={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation(); setTouched(false); setFilter(undefined); addressRef.current?.focus();
      }}>
      <ul className="suggestions" role="listbox" id="address-suggestions" aria-label={t("Address bar suggestions")}>
        <li {...option(0)}><Icon name="search"/><div><bdi>{value}</bdi>{searchLabel && <span> – {searchLabel}</span>}</div></li>
        {[...rows, ...tabRows].map((item, index) => {
          const tab = "id" in item;
          const icon = tab ? item.favicon : tabs.find(candidate => !candidate.isolated && candidate.favicon && websiteDisplayUrl(candidate.url) === item.displayUrl)?.favicon;
          return <li {...option(index + 1)} key={tab ? item.id : item.url} data-source={tab ? "tabs" : item.source}>
            <TabIcon url={item.displayUrl} favicon={icon} />
            <div><strong dir="auto">{item.title}</strong><span dir="ltr"> – {item.displayUrl.replace(/^https?:\/\//, "")}</span></div>
          </li>;
        })}
      </ul>
      {filter && count === 1 && (matched || filter === "tabs") && <small role="status">{t("No matching items")}</small>}
      <div className="suggestion-filters">
        <span>{t("Filter search")}</span>
        {(["history", "bookmark", "tabs"] as const).map(source => {
          const label = t(source === "history" ? "History" : source === "bookmark" ? "Bookmarks" : "Tabs");
          return <button key={source} type="button" aria-label={label} title={label} aria-pressed={filter === source}
            disabled={source === "history" ? !suggestHistory : source === "bookmark" && !suggestBookmarks}
            onClick={() => { allowCompletion.current = false; setFilter(filter === source ? undefined : source); setSelected(-1); addressRef.current?.focus(); }}>
            <Icon name={source}/><span>{label}</span>
          </button>;
        })}
        <IconButton icon="settings" label={t("Search and address bar")} onClick={() => { setEditing(false); settings(); }}/>
      </div>
    </div>}
  </form>;
}

function FindBar({ inputRef, text, setText, run, close, result }: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  text: string; setText: (text: string) => void; run: (text: string, forward: boolean) => void; close: () => void;
  result?: BrowserState["findResult"];
}) {
  const { t } = useLocale();
  return <form className="find-bar" onSubmit={(event) => { event.preventDefault(); run(text, true); }}>
    <Icon name="search" /><input ref={inputRef} aria-label={t("Find in page")} placeholder={t("Find in page")} value={text} dir="auto"
      maxLength={256} onChange={(event) => { const value = event.currentTarget.value; setText(value); run(value, true); }} />
    {text && result && <output aria-live="polite">{result.activeMatchOrdinal} / {result.matches}</output>}
    <IconButton icon="back" label={t("Previous match")} disabled={!text} onClick={() => run(text, false)} />
    <IconButton icon="forward" label={t("Next match")} disabled={!text} onClick={() => run(text, true)} />
    <IconButton icon="close" label={t("Close")} onClick={close} />
  </form>;
}

type MenuAction = (action: string, values?: Record<string, unknown>) => void;

function BrowserMenu({ state, active, close, perform: run, openPanel, find, toggleDock, docked }: {
  state: BrowserState; active?: Tab; close: () => void; perform: MenuAction; openPanel: (panel: Panel) => void; find: () => void;
  toggleDock: () => void; docked: boolean;
}) {
  const { t } = useLocale();
  const names: Panel[] = ["history", "downloads", "bookmarks", "extensions", "profiles", "workspaces", "tabs", "reader",
    "pdf", "privacy", "ai", "ai-models", "local-ai", "local-models", "research", "languages", "resources", "recovery", "help", "settings"];
  const hints: Partial<Record<string, string>> = {
    "New window": "new-window", "New private window": "private-window", "Reopen closed tab": "reopen-tab",
    "Find in page": "find", "Developer Tools": "devtools",
  };
  const button = (icon: IconName, name: string, action: () => void, disabled = false) =>
    <button role="menuitem" type="button" disabled={disabled} onClick={action}><Icon name={icon} />{t(name)}
      {hints[name] && <kbd>{shortcutLabels[hints[name]]}</kbd>}</button>;
  return <Menu close={close} label={t("Browser menu")}>
    {button("new-window", "New window", () => run("browser.window"))}
    {button("private", "New private window", () => run("browser.window", { privateMode: true }))}
    {button("private","New isolated tab",()=>run("browser.isolate"))}
    {button("new-tab", "Reopen closed tab", () => run("browser.reopen"))}
    {button("search", "Find in page", () => { close(); find(); }, !webUrl(active?.url))}
    <button type="button" role="menuitem" onClick={() => openPanel("commands")}>
      <Icon name="terminal" />{t("Search the browser")}<kbd>Ctrl+K</kbd>
    </button>
    {button("sidebar", docked ? "Close side panel" : "Open side panel", toggleDock)}
    <ZoomControls menu zoom={state.zoom ?? 100} disabled={!active}
      change={(action) => run("browser.tabAction", { id: active?.id, action })} />
    <hr />
    {names.map((panel) => <button role="menuitem" type="button" key={panel} disabled={state.privateMode && regularPanels.has(panel) ||
      panel === "recovery" && (state.recoveryEnabled === false || !!active?.isolated || !!state.guestMode) ||
      (panel === "research" || panel === "ai" || panel === "ai-models" || panel === "local-ai" || panel === "local-models") && (!!active?.isolated || !!state.guestMode) ||
      panel === "reader" && !webUrl(active?.url)} onClick={() => openPanel(panel)}><Icon name={panelIcons[panel]} />{t(panelNames[panel])}
        {shortcutLabels[panel] && <kbd>{shortcutLabels[panel]}</kbd>}</button>)}
    <hr />
    {button("devtools", "Developer Tools", () => run("browser.tabAction", { id: active?.id, action: "devtools" }), !webUrl(active?.url))}
  </Menu>;
}

function TabMenu({ tab, state, close, perform: run }: { tab: Tab; state: BrowserState; close: () => void; perform: MenuAction }) {
  const { t } = useLocale();
  const [group, setGroup] = useState(tab.group ?? "");
  const [color, setColor] = useState<TabColor | null>(tab.tabColor ?? null);
  const groups = [...new Set(state.tabs.flatMap(item => item.group ? [item.group] : []))];
  const name = group.trim();
  const joining = name !== tab.group && groups.includes(name);
  function chooseGroup(value: string) {
    setGroup(value);
    const existing = state.tabs.find(item => item.group === value.trim());
    if (existing) setColor(existing.tabColor ?? null);
  }
  const index = state.tabs.findIndex(({ id }) => id === tab.id);
  const splitAvailable = Boolean(webUrl(tab.url)) && tab.id !== state.activeId;
  return <Menu close={close} label={t("Tab actions")} className="tab-menu" anchorTab={tab.id}>
    <button role="menuitem" type="button" onClick={() => run("duplicate")}>{t("Duplicate tab")}</button>
    <button role="menuitem" type="button" onClick={() => run("pin")}>{t(tab.pinned ? "Unpin tab" : "Pin tab")}</button>
    <button role="menuitem" type="button" onClick={() => run("mute")}>{t(tab.muted ? "Unmute tab" : "Mute tab")}</button>
    <button role="menuitem" type="button" disabled={index <= 0} onClick={() => run("reorder", { index: index - 1 })}>{t("Move earlier")}</button>
    <button role="menuitem" type="button" disabled={index >= state.tabs.length - 1} onClick={() => run("reorder", { index: index + 1 })}>{t("Move later")}</button>
    <button role="menuitem" type="button" disabled={!splitAvailable && !state.splitId} onClick={() => run(state.splitId ? "unsplit" : "split")}>
      {t(state.splitId ? "Close split view" : "Split with this tab")}
    </button>
    <hr />
    <form className="stack tab-options" onSubmit={event => {
      event.preventDefault();
      if (joining) run("group", { group: name });
      else run("style-tabs", { group: name, color, rename: !!tab.group && !!name });
    }}>
      <Field label={t("Group name")}><input maxLength={64} placeholder={t("New group")} value={group}
        onChange={event => chooseGroup(event.currentTarget.value)} /></Field>
      {groups.some(value => value !== tab.group) && <Field label={t("Add to existing group")}>
        <select value={joining ? name : ""} onChange={event => chooseGroup(event.currentTarget.value)}>
          <option value="">—</option>
          {groups.filter(value => value !== tab.group).map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </Field>}
      <fieldset className="tab-palette" disabled={joining}>
        <legend>{t(name ? "Group color" : "Tab color")}</legend>
        {([null, ...Object.keys(tabColors)] as (TabColor | null)[]).map(value =>
          <button key={value ?? "auto"} type="button" aria-label={t(value ?? "Automatic color")}
            title={t(value ?? "Automatic color")} aria-pressed={value === color} onClick={() => setColor(value)}
            style={{ "--swatch": value ? tabColors[value] : name ? tabColors[groupColor(name)] : "var(--accent)" } as CSSProperties}>
            {value ? "" : "↺"}
          </button>)}
      </fieldset>
      <button role="menuitem" className="primary" type="submit">
        {t(joining ? "Add to group" : tab.group && name && name !== tab.group ? "Rename group" : "Apply")}
      </button>
    </form>
    {tab.group && <>
      <button role="menuitem" type="button" onClick={() => run("group", { group: "" })}>{t("Remove from group")}</button>
      <button role="menuitem" type="button" onClick={() => run("ungroup")}>{t("Ungroup tabs")}</button>
    </>}
  </Menu>;
}

function Menu({ children, close, label, className = "", anchorTab }: {
  children: ReactNode; close: () => void; label: string; className?: string; anchorTab?: string;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = menu.current;
    if (!box || !anchorTab) return;
    const anchor = document.querySelector<HTMLElement>(`.tab-strip [data-tab-id="${CSS.escape(anchorTab)}"]`);
    const layer = box.parentElement;
    if (!anchor || !layer) return;
    const align = () => {
      const base = layer.getBoundingClientRect(), rect = anchor.getBoundingClientRect();
      const zoom = base.width / layer.offsetWidth;
      const vertical = !!anchor.closest(".vertical");
      const x = ((vertical ? rect.right : rect.left) - base.left) / zoom;
      const y = ((vertical ? rect.top : rect.bottom) - base.top) / zoom;
      box.style.position = "absolute";
      box.style.margin = "0";
      box.style.left = Math.max(5, Math.min(x, layer.clientWidth - box.offsetWidth - 6)) + "px";
      box.style.top = Math.max(4, Math.min(y + 3, layer.clientHeight - box.offsetHeight - 6)) + "px";
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(box); observer.observe(layer);
    return () => observer.disconnect();
  }, [anchorTab]);
  useEffect(() => {
    const source = document.activeElement as HTMLElement | null;
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => { if (source?.isConnected && document.activeElement === document.body) source.focus(); };
  }, []);
  return <div className="menu-layer" onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className={`browser-menu ${className}`} role="menu" ref={menu} aria-label={label} onKeyDown={(event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ?? [])];
      const index = buttons.findIndex((button) => button === document.activeElement);
      if (!buttons.length) return;
      const picked = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
        (index + buttons.length + (event.key === "ArrowDown" ? 1 : -1)) % buttons.length;
      buttons[picked]?.focus();
    }}>{children}</div>
  </div>;
}

function Modal({ children, label, className, modal = true }: { children: ReactNode; label: string; className: string; modal?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const agentVisible = useAgentBarVisible();
  useEffect(() => {
    const last = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(last)) (ref.current?.querySelector<HTMLElement>(".command-query input, .panel-tabs .tab-list-search input") ??
      ref.current?.querySelector<HTMLElement>("button, select, input"))?.focus();
    return () => { if (last?.isConnected && document.activeElement === document.body) last.focus(); };
  }, []);
  return <section ref={ref} role={modal ? "dialog" : "region"} aria-modal={modal || undefined} aria-label={label}
    aria-owns={modal && agentVisible ? "agent-bar" : undefined} className={className} onKeyDown={(event) => {
    if (!modal || event.key !== "Tab") return;
    const focusable = [...(ref.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"],summary',
    ) ?? [])].filter((item) => item.getClientRects().length > 0);
    const agent = document.querySelectorAll<HTMLButtonElement>("#agent-bar button:not(:disabled)");
    if (event.shiftKey && document.activeElement === focusable[0]) {
      event.preventDefault(); (agent[agent.length - 1] ?? focusable.at(-1))?.focus();
    } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
      event.preventDefault(); (agent[0] ?? focusable[0])?.focus();
    }
  }}>{children}</section>;
}

function PanelFrame({ panel, close, error, children, profile, zoom }: {
  panel: Panel; close: () => void; error: string; children: ReactNode; profile?: string; zoom: number;
}) {
  const { t } = useLocale();
  return <div className={`panel-scrim${isSettingsPage(panel) ? " settings-page" : ""}`}
    onPointerDown={(event) => { if (event.currentTarget === event.target) close(); }}>
    <Modal key={panel} modal={!isSettingsPage(panel)} className={`browser-panel panel-${panel}`} label={t(panelNames[panel])}>
      {(panel === "ai" || panel === "research") && <SideSheetControl key={profile} pane={panel} profile={profile} zoom={zoom} />}
      <header className="panel-header">
        <span className="panel-icon"><Icon name={panelIcons[panel]} size={20} /></span><h1>{t(panelNames[panel])}</h1>
        <IconButton icon="close" label={t("Close")} onClick={close} />
      </header>
      <div className="panel-body"><ErrorLine error={error} />{children}</div>
    </Modal>
  </div>;
}

function LanguageOnboarding({ theme, selected, preview, choose, error }: {
  theme: Theme; selected: string; preview: (locale: string) => void; choose: (locale: string) => void; error: string;
}) {
  const { t } = useLocale();
  return <div className="panel-scrim onboarding-scrim">
    <Modal className="onboarding" label={t("Choose your language")}>
      <BrandMark theme={theme} className="hero-mark" />
      <h1>{t("Welcome to Sapifortis")}</h1>
      <p>{t("Choose your browser display language.")}</p>
      <div className="onboard-choices" role="group" aria-label={t("Browser display language")}>
        {coreLocales.map((id) => <button type="button" lang={id} aria-pressed={selected === id} key={id}
          onClick={() => preview(id)}>{localeLabels[id]}</button>)}
      </div>
      <button type="button" className="primary" onClick={() => choose(selected)}>{t("Continue")}</button>
      <ErrorLine error={error ? t(error) : ""} />
    </Modal>
  </div>;
}

function Resources({ showAbout = true }: { showAbout?: boolean }) {
  const { t, locale } = useLocale();
  const runtime = useData<{ version?: string; arch?: string; versions?: { electron: string; chrome: string } }>("runtime.info", {});
  const resources = useData<{
    policy?: string; freeBytes?: number; totalBytes?: number;
    processes?: { pid: number; type: string; workingSetKiB: number; privateKiB: number; cpuPercent: number }[];
  }>("resources.status", {}, 2500);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return <div className="stack">
    {showAbout && <section className="settings-card">
      <h2>{t("About Sapifortis")}</h2>
      {runtime.data.version && <p dir="ltr">Sapifortis {runtime.data.version} · {runtime.data.arch}</p>}
      {runtime.data.versions && <p dir="ltr">Electron {runtime.data.versions.electron} · Chromium {runtime.data.versions.chrome}</p>}
      <UpdateControls />
      <ErrorLine error={runtime.error} />
    </section>}
    <section className="settings-card">
      <h2>{t("Resource management")}</h2>
      {resources.data.policy === "automatic" && <p>{t("Automatic")}</p>}
      {resources.data.freeBytes !== undefined && resources.data.totalBytes !== undefined &&
        <p>{t("Available memory")} · {byteLabel(resources.data.freeBytes, locale)} / {byteLabel(resources.data.totalBytes, locale)}</p>}
      <PerformancePanel />
      {resources.data.processes?.length ? <div className="process-table">
        <table>
          <thead><tr><th scope="col">{t("Process")}</th><th scope="col">PID</th><th scope="col">{t("Working set")}</th>
            <th scope="col">{t("Private memory")}</th><th scope="col">CPU</th></tr></thead>
          <tbody>{resources.data.processes.map((process) => <tr key={process.pid}>
            <td>{t(process.type)}</td><td>{process.pid}</td><td>{byteLabel(process.workingSetKiB * 1024, locale)}</td>
            <td>{byteLabel(process.privateKiB * 1024, locale)}</td><td>{number.format(process.cpuPercent)}%</td>
          </tr>)}</tbody>
        </table>
      </div> : null}
      <ErrorLine error={resources.error} />
    </section>
  </div>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
