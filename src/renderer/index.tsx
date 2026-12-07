import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Action, CustomTheme, Layout, PdfDocument, SapifortisBridge, Snapshot, TabState } from '../shared/contracts';
import { AiSessionProvider, AiSidebar, useAiSession } from './ai';
import { Navigation, Popup, securityFor, TitleBar, VerticalRail, visibleOrigin, type PopupState } from './chrome';
import { Home } from './home';
import { DisplayDictionary, LanguageContext, translate, useI18n } from './i18n';
import { themePresentation } from './theme';
import { helpTopicAddress } from '../shared/help';
import { Button, permissionCategory, type Dispatch } from './ui';
import { BrandMark, Icon, IconButton } from './visuals';
import './style.css';

const PanelContents = lazy(() => import('./panels').then((module) => ({ default: module.PanelContents })));

declare global {
  interface Window { sapifortis: SapifortisBridge }
}

function PermissionDialog({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const request = state.permissionPrompt;
  const reject = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!request) return;
    const previous = document.activeElement;
    reject.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [request?.id]);
  if (!request) return null;
  const respond = (decision: 'once' | 'allow' | 'deny' | 'deny-always') => void dispatch({ type: 'permission:resolve', id: request.id, decision });
  return <div className="permission-curtain">
    <div className="permission-dialog" ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby="permission-title" aria-describedby="permission-origin"
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); respond('deny'); }
        if (event.key !== 'Tab') return;
        const buttons = [...(dialog.current?.querySelectorAll('button') ?? [])];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (!buttons.length || (!event.shiftKey && index !== buttons.length - 1) || (event.shiftKey && index !== 0)) return;
        event.preventDefault();
        buttons[event.shiftKey ? buttons.length - 1 : 0]?.focus();
      }}>
      <h2 id="permission-title"><Icon name="shield" /> {t('Permission request')}</h2>
      <p id="permission-origin" dir="ltr">{request.origin}</p>
      <p>{t(permissionCategory[request.permission])}{request.details ? ` · ${request.details}` : ''}</p>
      <div className="button-row">
        <button className="button" ref={reject} type="button" onClick={() => respond('deny')}>{t('Deny')}</button>
        <Button className="danger" onClick={() => respond('deny-always')}>{t('Always block')}</Button>
        <Button onClick={() => respond('allow')}>{t('Remember allow')}</Button>
        <Button className="primary" onClick={() => respond('once')}>{t('Allow once')}</Button>
      </div>
    </div>
  </div>;
}

function SiteError({ tab, dispatch, split }: { tab: TabState; dispatch: Dispatch; split?: boolean }) {
  const { t } = useI18n();
  const Surface = split ? 'section' : 'main';
  const Heading = split ? 'h2' : 'h1';
  return <Surface className="site-error"><Icon name="warning" size={33} /><Heading>{t('This page could not be loaded.')}</Heading><p className="muted" dir="ltr">{tab.url}</p><p className="warning-text">{tab.error}</p><div className="button-row"><Button icon="reload" className="primary" onClick={() => void dispatch({ type: 'reload', id: tab.id })}>{t('Try again')}</Button><Button icon="back" disabled={!tab.canGoBack} onClick={() => void dispatch({ type: 'back', id: tab.id })}>{t('Back')}</Button>{tab.httpWarning?.canAllow && <Button icon="warning" onClick={() => void dispatch({ type: 'https:allow', id: tab.id })}>{t('Allow HTTP for this site')}</Button>}</div></Surface>;
}

function SplitBar({ tabs, dispatch }: { tabs: [TabState, TabState]; dispatch: Dispatch }) {
  const { t } = useI18n();
  return <div className="split-bar" role="group" aria-label={t('Split view')}>
    {tabs.map((tab, index) => {
      const status = securityFor(tab);
      const origin = visibleOrigin(tab.url);
      return <button key={tab.id} type="button" aria-current={index === 0 ? 'true' : undefined} title={`${t(status.label)} · ${origin}`} onClick={() => void dispatch({ type: 'tabs:select', id: tab.id })}>
        <Icon name={status.icon} size={14} className={status.risky ? 'warning-text' : ''} />
        <span className={status.risky ? 'warning-text' : 'muted'}>{t(status.label)}</span>
        <span className="split-origin" dir="ltr">{origin}</span>
      </button>;
    })}
  </div>;
}

interface BrowserProps {
  state: Snapshot;
  dispatch: Dispatch;
  toast: { text: string; error: boolean } | null;
  clearToast: () => void;
  pdf: PdfDocument | null;
}

function Browser(props: BrowserProps) {
  const { state, dispatch } = props;
  const activeUrl = state.tabs.find((tab) => tab.id === state.activeTabId)?.url;
  const scope = JSON.stringify([state.private, state.workspaceId, state.activeTabId, activeUrl]);
  return <AiSessionProvider scope={scope} active={state.panel === 'browse' && state.windowVisible} ai={state.ai} dispatch={dispatch}><BrowserLayout {...props} /></AiSessionProvider>;
}

function BrowserLayout({ state, dispatch, toast, clearToast, pdf }: BrowserProps) {
  const { t } = useI18n();
  const aiSession = useAiSession();
  const recentAiSession = useRef(aiSession);
  recentAiSession.current = aiSession;
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [preview, setPreview] = useState<CustomTheme | null>(null);
  const [settingsSection, setSettingsSection] = useState<string | null>(null);
  const [hidden, setHidden] = useState(document.hidden);
  const [addressVisible, setAddressVisible] = useState(false);
  const [find, setFind] = useState(false);
  const [query, setQuery] = useState('');
  const active = state.tabs.find((tab) => tab.id === state.activeTabId);
  const split = state.tabs.find((tab) => tab.id === state.splitTabId);
  const location = state.panel === 'help'
    ? helpTopicAddress(state.helpTopic === 'unavailable' ? null : state.helpTopic) : active?.url ?? '';
  const [address, setAddress] = useState(location);
  const addressInput = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const nativeArea = useRef<HTMLDivElement>(null);
  const [lastAddressTab, setLastAddressTab] = useState(state.activeTabId);
  const isBrowse = state.panel === 'browse';
  const hasPage = Boolean(isBrowse && ((active?.url && !active.error) || (active?.url && split?.url)));
  const blockedByUi = Boolean(popup || state.permissionPrompt);
  const promptId = state.permissionPrompt?.id;
  const { variant, tone, name, custom, style } = themePresentation(state, state.panel === 'settings' ? preview : null);

  useEffect(() => {
    const locale = state.languages?.displayLocale ?? state.settings.displayLocale;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.style.fontSize = `${state.settings.uiScale}%`;
  }, [state.languages?.displayLocale, state.settings.displayLocale, state.settings.uiScale]);

  useEffect(() => {
    function visible() { setHidden(document.hidden); }
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);

  useEffect(() => {
    if (!state.ai?.allowed || !isBrowse) return;
    return window.sapifortis.onAiSelection(({ task, text, workspaceId, tabId }) => {
      if (workspaceId === state.workspaceId && tabId === state.activeTabId) recentAiSession.current.prefill(task, text);
    });
  }, [state.ai?.allowed, isBrowse, state.workspaceId, state.activeTabId]);

  useEffect(() => {
    if (state.panel !== 'settings') { setPreview(null); setSettingsSection(null); }
    if (!isBrowse || lastAddressTab !== state.activeTabId) {
      setFind(false);
      setQuery('');
    }
    if (lastAddressTab !== state.activeTabId || document.activeElement !== addressInput.current) setAddress(location);
    setLastAddressTab(state.activeTabId);
  }, [state.panel, state.activeTabId, location, lastAddressTab, isBrowse]);

  useEffect(() => { if (promptId) setPopup(null); }, [promptId]);
  useEffect(() => {
    if (!state.browserFullscreen) setAddressVisible(false);
  }, [state.browserFullscreen]);

  function openSettings(section: string) {
    setSettingsSection(section);
    void dispatch({ type: 'panel', panel: 'settings' });
  }

  function openAiSettings() {
    aiSession.closeSidebar();
    openSettings('ai-settings');
  }

  const showFind = useCallback(() => {
    if (!active?.url || active.error) return;
    if (state.panel !== 'browse') void dispatch({ type: 'panel', panel: 'browse' });
    setFind(true);
    findInput.current?.focus();
    findInput.current?.select();
  }, [active?.url, active?.error, state.panel, dispatch]);

  useLayoutEffect(() => {
    if (!find || !hasPage) return;
    findInput.current?.focus();
    findInput.current?.select();
  }, [find, hasPage]);

  const hideFind = useCallback(() => {
    setFind(false);
    setQuery('');
    void dispatch({ type: 'find', query: '' }, true);
  }, [dispatch]);

  useEffect(() => window.sapifortis.onFocus((target) => {
    setPopup(null);
    if (target === 'omnibox') {
      const focusAddress = () => { addressInput.current?.focus(); addressInput.current?.select(); };
      if (state.browserFullscreen) {
        setAddressVisible(true);
        window.requestAnimationFrame(focusAddress);
      } else focusAddress();
    }
    if (target === 'find') showFind();
  }), [showFind, state.browserFullscreen]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || promptId) return;
      if (popup) { setPopup(null); return; }
      if (find) hideFind();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [popup, find, promptId, hideFind]);

  useLayoutEffect(() => {
    const stage = nativeArea.current;
    if (!hasPage || blockedByUi || !stage) {
      window.sapifortis.layout(null);
      return;
    }
    let prior = '';
    const report = () => {
      const bounds = stage.getBoundingClientRect();
      const rect: Layout = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) };
      const key = `${rect.x}:${rect.y}:${rect.width}:${rect.height}`;
      if (prior === key) return;
      prior = key;
      window.sapifortis.layout(rect.width > 0 && rect.height > 0 ? rect : null);
    }
    report();
    const observer = new ResizeObserver(report);
    observer.observe(stage);
    window.addEventListener('resize', report);
    return () => { observer.disconnect(); window.removeEventListener('resize', report); };
  }, [hasPage, blockedByUi, state.browserFullscreen, addressVisible, state.settings.verticalTabs, state.settings.density, state.settings.uiScale, find, aiSession.sidebarOpen]);

  const reducedProfile = state.settings.memoryMode === 'epic-light' || state.settings.memoryMode === 'ultra-light';
  return <div className="app" data-theme={variant} data-tone={tone} data-motion={state.settings.motion}
    data-simplified={reducedProfile || state.mediaPriority} data-hidden={hidden} data-window-visible={state.windowVisible} data-density={state.settings.density}
    data-browser-fullscreen={state.browserFullscreen} style={style}>
    <TitleBar state={state} dispatch={dispatch} setPopup={setPopup} />
    <div className="navigation-region" data-address-visible={addressVisible} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setAddressVisible(false);
    }}>
      <Navigation state={state} active={active} dispatch={dispatch} setPopup={setPopup} inputRef={addressInput} value={address} location={location} setValue={setAddress} aiOpen={aiSession.sidebarOpen} onToggleAi={aiSession.sidebarOpen ? aiSession.closeSidebar : aiSession.openSidebar} />
    </div>
    <div className="body-layout">
      {state.settings.verticalTabs && <VerticalRail state={state} dispatch={dispatch} setPopup={setPopup} />}
      <div className="contents">
        {hasPage && <div className="native-layout">
          {find && <form className="findbar" onSubmit={(event) => {
            event.preventDefault();
            void dispatch({ type: 'find', query, forward: true }, true);
          }}>
            <input className="field" autoComplete="off" aria-label={t('Find on page')} placeholder={t('Find on page')} ref={findInput} maxLength={200} value={query} onChange={(event) => {
              setQuery(event.target.value);
              void dispatch({ type: 'find', query: event.target.value }, true);
            }} />
            <IconButton icon="up" label="Previous match" disabled={!query} onClick={() => void dispatch({ type: 'find', query, forward: false }, true)} />
            <IconButton icon="down" label="Next match" disabled={!query} onClick={() => void dispatch({ type: 'find', query, forward: true }, true)} />
            <IconButton icon="close" label="Close find" onClick={hideFind} />
          </form>}
          {split && active && <SplitBar tabs={[active, split]} dispatch={dispatch} />}
          <main className="browser-stage" ref={nativeArea} aria-label={t('Website content')}>
            {active?.lifecycle === 'restoring' && !split && <p className="page-reopening" role="status">{t('Reopening page')}</p>}
            {split && active && <div className="split-pages">
              {[active, split].map((tab) => <div key={tab.id}>{tab.error
                ? <SiteError tab={tab} dispatch={dispatch} split />
                : tab.lifecycle === 'restoring' && <p className="page-reopening" role="status">{t('Reopening page')}</p>}</div>)}
            </div>}
          </main>
        </div>}
        {isBrowse && !hasPage && active?.error && <SiteError tab={active} dispatch={dispatch} />}
        {isBrowse && !hasPage && !active?.error && <Home key={state.activeTabId} state={state} dispatch={dispatch} customize={() => openSettings('home-settings')} openAiSettings={openAiSettings} openAiSidebar={aiSession.openSidebar} />}
        {!isBrowse && <Suspense fallback={<main className="site-error"><p role="status">{t('Loading…')}</p></main>}><PanelContents key={state.panel} state={state} dispatch={dispatch} setPreview={setPreview} pdf={pdf} active={active} focusSection={settingsSection} /></Suspense>}
      </div>
      {aiSession.sidebarOpen && !state.private && isBrowse && <AiSidebar state={state} dispatch={dispatch} openAiSettings={openAiSettings} onClose={aiSession.closeSidebar} />}
    </div>
    <footer className="statusbar" aria-label={t('Browser status')}>
      <button type="button" title={t('Appearance')} onClick={() => openSettings('appearance-settings')}>SAPIFORTIS <span aria-hidden="true">/</span> {custom ? name : t(name)}</button>
      {state.resourceAlert && <button type="button" className="warning-text" onClick={() => void dispatch({ type: 'panel', panel: 'resources' })}>
        {t(state.resourceAlert.kind === 'cpu' ? 'High background CPU use' : 'Background tabs under memory pressure')}
      </button>}
      {!state.private && state.update.status === 'available' && <button type="button" onClick={() => openSettings('updates-heading')}>
        {t('Version {version} is available.', { version: state.update.version })}
      </button>}
      {toast ? <div className={`toast ${toast.error ? 'is-error' : ''}`} role={toast.error ? 'alert' : 'status'}><span>{toast.text}</span><IconButton size={15} icon="close" label="Dismiss message" onClick={clearToast} /></div> : <span className="status-meta">{state.private ? t('Private window') : isBrowse && state.splitTabId ? t('Split view') : isBrowse && active?.loading ? t('Loading…') : `v${state.version}`}</span>}
    </footer>
    {popup && <Popup popup={popup} close={() => setPopup(null)} state={state} active={active} dispatch={dispatch} openFind={showFind} />}
    <PermissionDialog state={state} dispatch={dispatch} />
  </div>;
}

function Entrypoint() {
  const [state, setState] = useState<Snapshot | null>(null);
  const [failure, setFailure] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const previousPanel = useRef(state?.panel);
  const language = state?.settings.language ?? 'en';
  const statusLanguage = useRef(language);
  statusLanguage.current = language;
  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let subscribedState = false;
    let live = true;
    const stop = window.sapifortis?.subscribe((snapshot) => { subscribedState = true; if (live) setState(snapshot); });
    if (!window.sapifortis) setFailure(true);
    else void window.sapifortis.getState('display').then((snapshot) => { if (!subscribedState && live) setState(snapshot); }, () => { if (live) setFailure(true); });
    return () => { live = false; stop?.(); };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(clearToast, 3400);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    if (previousPanel.current === 'pdf' && state?.panel !== 'pdf') setPdf(null);
    previousPanel.current = state?.panel;
  }, [state?.panel]);

  const dispatch: Dispatch = useCallback(async (action: Action, quiet = false) => {
    try {
      const result = await window.sapifortis.invoke(action);
      if (result.pdf) setPdf(result.pdf);
      if (result.message && !quiet) setToast({ text: result.message, error: !result.ok });
      return result;
    } catch {
      const message = translate(statusLanguage.current, 'The browser could not complete this action.');
      if (!quiet) setToast({ text: message, error: true });
      return { ok: false, message };
    }
  }, []);

  if (!state) return <div className="app" data-tone="dark"><div className="topline"><span className="chrome-title">Sapifortis</span></div><div /><main className="site-error"><BrandMark className="hero-owl" /><h1>Sapifortis</h1><p role="status">{translate(language, failure ? 'Browser connection failed. Restart Sapifortis to try again.' : 'Opening Sapifortis…')}</p></main></div>;
  return <LanguageContext.Provider value={language}><DisplayDictionary.Provider value={{ locale: state.languages?.displayLocale ?? state.settings.displayLocale ?? language, strings: state.languages?.strings }}><Browser state={state} dispatch={dispatch} toast={toast} clearToast={clearToast} pdf={pdf} /></DisplayDictionary.Provider></LanguageContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<Entrypoint />);
