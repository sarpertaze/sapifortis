import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { SearchEngine, Snapshot } from '../shared/contracts';
import { mainHomeWidgets } from '../shared/contracts';
import { AiComposer, AiOnboarding, useAiSession } from './ai';
import { useI18n } from './i18n';
import { connectionHint } from './memory';
import { memoryProfiles } from '../shared/memory-profiles';
import { HomeWidgetCard } from './home-widgets';
import { type Dispatch } from './ui';
import { BrandMark, Icon } from './visuals';

const knownShortcutIcons: Record<string, string> = { 'github.com': 'molecule', 'chatgpt.com': 'orbital', 'pubmed.ncbi.nlm.nih.gov': 'reader', 'arxiv.org': 'pdf' };

function shortcutIcon(url: string) {
  try { return knownShortcutIcons[new URL(url).hostname] ?? 'globe'; }
  catch { return 'globe'; }
}

const engines = { duckduckgo: 'DuckDuckGo', google: 'Google', bing: 'Bing', brave: 'Brave Search' } satisfies Record<SearchEngine, string>;
const matrixStreams = ['01Σ0Λ1Δ0', 'Λ101ΔΣ01', 'ΣΔ10Λ011', '10Δ01ΣΛ0', 'Δ0Σ01Λ10', '011Λ0Δ1Σ'];

export function SearchEngineOptions() {
  return <>{Object.entries(engines).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</>;
}

function Terminal({ dispatch, close }: { dispatch: Dispatch; close: () => void }) {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState<{ text: string; error: boolean } | null>(null);
  const previous = useRef<string[]>([]);
  const historyIndex = useRef(0);
  const draft = useRef('');
  const active = useRef(true);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value || busy) return;
    setBusy(true);
    previous.current = [...previous.current.slice(-29), value];
    historyIndex.current = previous.current.length;
    draft.current = '';
    const result = await dispatch({ type: 'terminal', input: value }, true);
    if (!active.current) return;
    setBusy(false);
    setOutput(result.message ? { text: result.message, error: !result.ok } : null);
    if (result.ok) setInput('');
  }

  function recall(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (previous.current.length === 0) return;
    event.preventDefault();
    if (historyIndex.current === previous.current.length) draft.current = input;
    const index = historyIndex.current + (event.key === 'ArrowUp' ? -1 : 1);
    historyIndex.current = Math.max(0, Math.min(previous.current.length, index));
    setInput(previous.current[historyIndex.current] ?? draft.current);
  }

  return <form className="terminal" onSubmit={submit}>
    <div className="terminal-bar">
      <span className="terminal-lights" aria-hidden="true"><i className="terminal-light" /><i className="terminal-light" /><i className="terminal-light" /></span>
      <span className="terminal-heading">{t('Terminal OS')}</span>
      <button className="terminal-mode" type="button" onClick={close}><Icon name="search" size={13} />{t('Web Search')}</button>
    </div>
    <div className="terminal-content">
      <div className="terminal-line">
        <span className="terminal-prompt" aria-hidden="true">user@sapifortis:~$</span>
        <input ref={field} aria-label={t('Browser command or search')} placeholder={t('Search or type a command')} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={recall} autoComplete="off" spellCheck={false} maxLength={2048} />
        <button type="submit" className="icon-button" disabled={busy || !input.trim()} title={t('Run browser command')} aria-label={t('Run browser command')}><Icon name={busy ? 'orbital' : 'enter'} className={busy ? 'orbital' : ''} size={17} /></button>
      </div>
      <p className="terminal-hint"><button type="button" onClick={() => void dispatch({ type: 'help:open', topic: 'browser-commands' })}>{t('Browser commands')}</button></p>
      {output && <p className={`terminal-output ${output.error ? 'is-error' : ''}`} role="status">{output.text}</p>}
    </div>
  </form>;
}

function WebSearch({ state, dispatch, minimal, openTerminal, input, setInput }: {
  state: Snapshot;
  dispatch: Dispatch;
  minimal: boolean;
  openTerminal: () => void;
  input: string;
  setInput: (value: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    setBusy(true);
    const result = await dispatch({ type: 'home:search', input: input.trim(), newTab: !state.private && state.settings.homeSearchNewTab }, true);
    setError(result.ok ? '' : result.message ?? t('The browser could not complete this action.'));
    if (result.ok) setInput('');
    setBusy(false);
  }

  return <>
    <form className="home-search" onSubmit={submit}>
      <Icon name="search" />
      <input aria-label={t('Search the web or enter a URL')} placeholder={t('Search the web or enter a URL')} value={input} onChange={(event) => setInput(event.target.value)} autoComplete="off" spellCheck={false} maxLength={2048} />
      <button type="submit" className="icon-button" disabled={busy || !input.trim()} title={t('Go')} aria-label={t('Go')}><Icon name="arrow" /></button>
    </form>
    {error && <p className="terminal-output is-error" role="alert">{error}</p>}
    {!minimal && <div className="home-search-options">
      {!state.private && state.settings.homeShowProvider && <label className="home-provider"><span>{t('Search engine')}</span><select value={state.settings.searchEngine} onChange={(event) => void dispatch({ type: 'settings', patch: { searchEngine: event.target.value as SearchEngine } })}><SearchEngineOptions /></select></label>}
      <button className="text-button" type="button" onClick={openTerminal}><Icon name="terminal" size={15} />{t('Terminal OS')}</button>
    </div>}
  </>;
}

export function Home({ state, dispatch, customize, openAiSettings, openAiSidebar }: {
  state: Snapshot;
  dispatch: Dispatch;
  customize: () => void;
  openAiSettings: () => void;
  openAiSidebar: () => void;
}) {
  const { t } = useI18n();
  const aiSession = useAiSession();
  const { background, animateBackground } = state.settings;
  const minimalHome = state.settings.minimalHome;
  const showAi = !minimalHome && !state.private && state.settings.showAiHome;
  const [mode, setMode] = useState<'web' | 'ai' | 'terminal'>(showAi && state.settings.homeMode === 'ai' ? 'ai' : 'web');
  const [webDraft, setWebDraft] = useState('');
  const webMode = mode === 'web' || (mode === 'ai' && !showAi) || minimalHome;
  const aiMode = mode === 'ai' && showAi;
  const moving = animateBackground && state.windowVisible && !state.mediaPriority;
  const widgetZone = !minimalHome && !state.private;
  const showOtherWidgets = widgetZone && state.settings.homeShowWidgets;
  const widgets = widgetZone ? state.widgets.filter((widget) => widget.visible &&
    (mainHomeWidgets.has(widget.id) || showOtherWidgets && widget.id !== 'shortcuts' && (state.memory?.pressure !== 'low' || widget.id !== 'performance'))) : [];
  const showShortcuts = showOtherWidgets && state.widgets.some((widget) => widget.id === 'shortcuts' && widget.visible);

  function switchMode(next: 'web' | 'ai' | 'terminal') {
    if (next !== 'ai' && aiMode) aiSession.cancel('home');
    setMode(next);
  }

  return <main className="home" aria-label={t('Sapifortis Home')}>
    {background && !minimalHome && <div aria-hidden="true" className="home-wallpaper">
      {moving && <div className="matrix-rain">
        {matrixStreams.map((stream) => <span key={stream} className="matrix-stream" data-glyphs={[...stream].join('\n')} />)}
      </div>}
    </div>}
    <div className="home-inner">
      <section className="hero">
        <header className="hero-identity"><BrandMark className="hero-owl" /><h1>Sapifortis</h1><p className="hero-tagline" lang="la">Sapientia · Vis · Libertas</p></header>
        {showAi && <div className="home-modes" role="group" aria-label={t('Homepage mode')}>
          <button type="button" aria-pressed={webMode} onClick={() => switchMode('web')}><Icon name="search" size={15} />{t('Web Search')}</button>
          <button type="button" aria-pressed={aiMode} onClick={() => switchMode('ai')}><Icon name="orbital" size={15} />{t('Sapifortis AI')}</button>
        </div>}
        {webMode && <WebSearch state={state} dispatch={dispatch} minimal={minimalHome} openTerminal={() => switchMode('terminal')} input={webDraft} setInput={setWebDraft} />}
        {aiMode && !aiSession.sidebarOpen && <AiComposer state={state} dispatch={dispatch} surface="home" openAiSettings={openAiSettings} onContinue={openAiSidebar} onUseWeb={() => switchMode('web')} />}
        {aiMode && aiSession.sidebarOpen && <button type="button" className="text-button" onClick={openAiSidebar}>{t('Continue in AI sidebar')}</button>}
        {mode === 'terminal' && !minimalHome && <Terminal dispatch={dispatch} close={() => switchMode('web')} />}
        {showShortcuts && <div className="shortcuts" aria-label={t('Shortcuts')}>
          {state.shortcuts.map((shortcut) => <button key={shortcut.id} type="button" className="shortcut" title={`${shortcut.name} · ${shortcut.url}`}
            {...connectionHint(dispatch, 'shortcut', shortcut.id, !state.private && memoryProfiles[state.settings.memoryMode].hints > 0)}
            onClick={() => void dispatch({ type: 'navigate', input: shortcut.url })}><Icon name={shortcutIcon(shortcut.url)} className="shortcut-symbol" size={16} /><span>{shortcut.name}</span></button>)}
          {!state.shortcuts.length && !state.private && <button className="shortcut" type="button" onClick={customize}><Icon name="plus" size={15} /><span>{t('Add shortcuts')}</span></button>}
        </div>}
      </section>
      <div className="home-widget-zone">
        {widgets.length > 0 && <div className="home-widgets" data-columns={showOtherWidgets ? state.settings.homeWidgetColumns : Math.min(widgets.length, state.settings.homeWidgetColumns, 2)} data-alignment={state.settings.homeWidgetAlignment}>{widgets.map((widget) => <HomeWidgetCard key={widget.id} widget={widget} state={state} dispatch={dispatch} openAiSettings={openAiSettings} openAiSidebar={openAiSidebar} />)}</div>}
        {!minimalHome && !state.private && !state.ai?.enabled && <AiOnboarding state={state} dispatch={dispatch} />}
        {!state.private && <div className="home-actions"><button className="text-button" type="button" onClick={customize}><Icon name="settings" size={15} />{t('Customize Home')}</button></div>}
      </div>
    </div>
  </main>;
}
