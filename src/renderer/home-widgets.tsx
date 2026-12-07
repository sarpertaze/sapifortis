import { useEffect, useState } from 'react';
import { arithmeticLimit, calculate } from '../shared/calculator';
import type { HomeWidget, Panel, Snapshot, WidgetId } from '../shared/contracts';
import { aiModelLabel, aiTaskLabels, availableAiTasks, useAiSession } from './ai';
import { useI18n } from './i18n';
import { OfflineTextTranslationTool } from './offline-translation';
import { Button, readableDate, type Dispatch } from './ui';
import { Icon } from './visuals';

export const widgetPresentation = {
  calculator: ['Calculator', 'terminal', 'Evaluate arithmetic expressions locally.'],
  translator: ['Offline translator', 'languages', 'Translate text using installed offline language pairs.'],
  'web-store': ['Add widget', 'extension', 'Find optional widgets and extensions in the Chrome Web Store.'],
  shortcuts: ['Quick links', 'globe', 'Open your saved homepage shortcuts.'],
  bookmarks: ['Bookmarks', 'bookmark', 'Show recent bookmarks from the active profile.'],
  workspaces: ['Workspaces', 'workspace', 'Show the current workspace and open tab count.'],
  notes: ['Notes', 'note', 'Edit the local note from this browser profile.'],
  clock: ['Clock and date', 'clock', 'Show the local time and date.'],
  privacy: ['Privacy Shield', 'shield', 'Show the status of request filtering.'],
  'recent-tabs': ['Recent tabs', 'molecule', 'Reopen tabs closed in this workspace.'],
  'recent-sites': ['Recent websites', 'history', 'Show recent browsing activity from the active profile.'],
  performance: ['Performance overview', 'memory', 'Show a measured browser working-set sample.'],
  downloads: ['Downloads', 'download', 'Show download names and status from the active profile.'],
  'ai-status': ['Local AI status', 'orbital', 'Show model availability without starting inference.'],
  'ai-actions': ['AI quick actions', 'orbital', 'Choose an enabled local AI task.'],
} as const satisfies Record<WidgetId, readonly [string, string, string]>;

function ClockWidget({ windowVisible }: { windowVisible: boolean }) {
  const { language } = useI18n();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!windowVisible) return;
    let timer = 0;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      setNow(Date.now());
      timer = window.setTimeout(sync, 60030 - Date.now() % 60000);
    }
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.clearTimeout(timer);
    };
  }, [windowVisible]);

  return <>
    <time className="widget-reading" dateTime={new Date(now).toISOString()}>{new Intl.DateTimeFormat(language, { hour: 'numeric', minute: 'numeric' }).format(now)}</time>
    <span className="widget-detail">{new Intl.DateTimeFormat(language, { dateStyle: 'full' }).format(now)}</span>
  </>;
}

function CalculatorWidget({ widget }: { widget: HomeWidget }) {
  const { t, language } = useI18n();
  const [formula, setFormula] = useState('');
  const [result, setResult] = useState<{ answer: number } | { error: string } | null>(null);
  return <section className="widget home-tool-widget" data-span={widget.span} aria-label={t('Calculator')}>
    <h2 className="home-tool-heading"><span className="home-tool-mark" aria-hidden="true">∑</span>{t('Calculator')}</h2>
    <form className="widget-calculator" onSubmit={(event) => {
      event.preventDefault();
      try { setResult({ answer: calculate(formula) }); }
      catch (error) { setResult({ error: error instanceof Error ? error.message : 'Enter a valid arithmetic expression.' }); }
    }}>
      <label className="field"><span className="widget-detail">{t('Arithmetic expression')}</span>
        <input dir="ltr" spellCheck={false} autoComplete="off" maxLength={arithmeticLimit} value={formula} placeholder="(12 + 6) / 3"
          onChange={(event) => { setFormula(event.target.value); setResult(null); }} />
      </label>
      <Button type="submit" disabled={!formula.trim()}>{t('Calculate')}</Button>
    </form>
    {result && ('answer' in result
      ? <output className="calculator-result"><span aria-hidden="true">=</span><bdi>{new Intl.NumberFormat(language, { maximumSignificantDigits: 15 }).format(result.answer)}</bdi></output>
      : <output className="warning-text calculator-error">{t(result.error)}</output>)}
  </section>;
}

export function Notes({ text, dispatch }: { text: string; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(text);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(text); }, [text]);
  return <form className="widget-note" onSubmit={async (event) => {
    event.preventDefault();
    setSaving(true);
    await dispatch({ type: 'notes', text: draft });
    setSaving(false);
  }}>
    <label className="field"><span className="widget-kicker"><Icon name="note" size={14} />{t('Notes')}</span><textarea placeholder={t('Write a local note')} rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={10000} /></label>
    <div><Button type="submit" disabled={saving || draft === text}>{t('Save note')}</Button></div>
  </form>;
}

function Items({ items, empty, activate }: {
  items: { id: string; title: string; detail?: string; target?: string }[];
  empty: string;
  activate?: (id: string) => void;
}) {
  const { t } = useI18n();
  if (!items.length) return <p className="widget-detail">{t(empty)}</p>;
  return <ul className="widget-list">{items.slice(0, 4).map(({ id, title, detail, target }) => <li key={id}>
    {activate ? <button type="button" title={title} onClick={() => activate(target ?? id)}>{title}</button> : <span title={title}>{title}</span>}
    {detail && <span className="widget-detail">{detail}</span>}
  </li>)}</ul>;
}

export function HomeWidgetCard({ widget, state, dispatch, openAiSettings, openAiSidebar }: {
  widget: HomeWidget;
  state: Snapshot;
  dispatch: Dispatch;
  openAiSettings: () => void;
  openAiSidebar: () => void;
}) {
  const { language, t } = useI18n();
  const session = useAiSession();
  const [name, icon] = widgetPresentation[widget.id];
  const open = (panel: Panel) => void dispatch({ type: 'panel', panel });
  const navigate = (url: string) => void dispatch({ type: 'navigate', input: url });
  const sample = state.resourceSummary;
  let content;
  switch (widget.id) {
    case 'calculator': return <CalculatorWidget key={state.workspaceId} widget={widget} />;
    case 'translator': return <section className="widget home-tool-widget" data-span={widget.span} aria-label={t(name)}>
      <h2 className="home-tool-heading"><span className="home-tool-mark"><Icon name={icon} size={16} /></span>{t(name)}</h2>
      <OfflineTextTranslationTool key={`${state.workspaceId}:${state.activeTabId}`} state={state} dispatch={dispatch} />
    </section>;
    case 'web-store': return <section className="widget home-tool-widget" data-span={widget.span} aria-label={t(name)}>
      <h2 className="home-tool-heading"><span className="home-tool-mark"><Icon name={icon} size={16} /></span>{t(name)}</h2>
      <p className="widget-detail">{t('Find optional widgets and extensions in the Chrome Web Store.')}</p>
      <div><Button onClick={() => void dispatch({ type: 'navigate',
        input: 'https://chromewebstore.google.com/', newTab: true })}>{t('Open Chrome Web Store')}</Button></div>
    </section>;
    case 'clock': return <section className="widget home-tool-widget" data-span={widget.span} aria-label={t(name)}>
      <h2 className="home-tool-heading"><span className="home-tool-mark"><Icon name={icon} size={16} /></span>{t(name)}</h2>
      <div className="home-clock-reading"><ClockWidget windowVisible={state.windowVisible} /></div>
    </section>;
    case 'workspaces': {
      const workspace = state.workspaces.find((item) => item.id === state.workspaceId);
      content = <><strong className="widget-reading">{workspace?.name}</strong><span className="widget-detail">{t(state.tabs.length === 1 ? '1 open tab' : '{count} open tabs', { count: state.tabs.length })}</span><Button onClick={() => open('workspaces')}>{t('Workspaces')}</Button></>;
      break;
    }
    case 'privacy':
      content = <><span className="widget-detail">{!state.privacy.enabled ? t('Filtering off') : state.privacy.available ? t(state.privacy.blocked === 1 ? '1 request blocked' : '{count} requests blocked', { count: state.privacy.blocked }) : t('Filtering unavailable')}</span><Button onClick={() => open('privacy')}>{t('Privacy Shield')}</Button></>;
      break;
    case 'bookmarks':
      content = <><Items items={state.bookmarks.map((entry) => ({ id: entry.id, target: entry.url, title: entry.title || entry.url }))} empty="No bookmarks yet." activate={navigate} /><Button onClick={() => open('bookmarks')}>{t('Open bookmarks')}</Button></>;
      break;
    case 'recent-tabs':
      content = <Items items={state.homeRecentTabs.map((entry) => ({ id: entry.id, title: entry.title || entry.url }))} empty="No recently closed tabs." activate={(id) => void dispatch({ type: 'tabs:restoreRecent', id })} />;
      break;
    case 'recent-sites':
      content = <><Items items={state.homeHistory.map((entry) => ({ id: entry.id, target: entry.url, title: entry.title || entry.url }))} empty="No history for this profile." activate={navigate} /><Button onClick={() => open('history')}>{t('Open history')}</Button></>;
      break;
    case 'performance':
      content = <>
        {sample && sample.totalWorkingSetKiB !== null ? <><strong className="widget-reading">{new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(sample.totalWorkingSetKiB / 1024)} MiB</strong><span className="widget-detail">{t('Working set')} · {readableDate(sample.sampledAt, language)}</span></> : <span className="widget-detail">{t('No memory sample yet.')}</span>}
        <Button onClick={() => void dispatch({ type: 'resources:refresh' })}>{t('Sample processes')}</Button>
      </>;
      break;
    case 'downloads':
      content = <><Items items={state.downloads.map((entry) => ({ id: entry.id, title: entry.filename, detail: t({ progressing: 'Downloading', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled', interrupted: 'Interrupted' }[entry.status]) }))} empty="No downloads yet." /><Button onClick={() => open('downloads')}>{t('Download Center')}</Button></>;
      break;
    case 'ai-status': {
      const installed = state.ai?.models.filter((item) => ['installed', 'loading', 'active', 'update-available'].includes(item.state)) ?? [];
      content = <><span className="widget-detail">{t(!state.ai?.enabled ? 'AI is off' : !state.ai.runtimeAvailable ? 'Local AI runtime unavailable' : installed.length ? 'Installed models' : 'No local models installed')}</span>{installed.length > 0 && <span className="widget-detail">{installed.map((model) => aiModelLabel(model.id, model.title)).join(' · ')}</span>}<Button onClick={openAiSettings}>{t('AI settings')}</Button></>;
      break;
    }
    case 'ai-actions': {
      const tasks = availableAiTasks(state).filter((task) => task !== 'assistant');
      content = tasks.length > 0 ? <div className="button-row">{tasks.map((task) => <Button key={task} onClick={() => { session.chooseTask(task); openAiSidebar(); }}>{t(aiTaskLabels[task])}</Button>)}</div> : <span className="widget-detail">{t('No AI quick actions are available.')}</span>;
      break;
    }
    case 'notes': return <article className="widget" data-span={widget.span}><Notes text={state.notes} dispatch={dispatch} /></article>;
    case 'shortcuts': return null;
  }
  return <article className="widget widget-info" data-span={widget.span}>
    <h2 className="widget-kicker"><Icon name={icon} size={14} />{t(name)}</h2>
    {content}
  </article>;
}
