import { useEffect, useRef, useState } from 'react';
import type { ActionResult, Snapshot } from '../shared/contracts';
import { coreTranslationPairs, offlineTranslationTextLimit, optionalTranslationLanguages, translationDirection, translationLanguages,
  translationLanguageNames, translationSteps, type OfflineTranslationResult, type TranslationPairId, type TranslationRouteId, type TranslationPairStatus } from '../shared/translation-packs';
import { ContextHelp } from './help/context';
import { useI18n } from './i18n';
import { Button, type Dispatch } from './ui';

const pairName = (id: TranslationRouteId) => translationDirection(id).map(code => translationLanguageNames[code]).join(' → ');
const pairStates: Record<TranslationPairStatus['state'], string> = {
  'not-installed': 'Not installed', installing: 'Downloading', installed: 'Installed', invalid: 'Integrity check failed',
};
type DownloadFailure = NonNullable<ActionResult['translationDownloadError']>;
const downloadHelp = (code: DownloadFailure) => code === 'HTTP 406' ? 'Help with HTTP 406' : 'Troubleshoot this download';

export function TranslationPairControls({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [failedPairs, setFailedPairs] = useState<ReadonlyMap<TranslationPairId, DownloadFailure>>(() => new Map());
  const format = new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });

  async function installPair(pair: TranslationPairId) {
    const result = await dispatch({ type: 'translate:install', pair });
    setFailedPairs(prior => {
      const next = new Map(prior);
      if (result.ok) next.delete(pair);
      else next.set(pair, result.translationDownloadError ?? 'download-failed');
      return next;
    });
    return result.ok;
  }

  return <section className="section stack" aria-labelledby="offline-translation-pairs">
    <h2 id="offline-translation-pairs" tabIndex={-1}>{t('Offline translation')}</h2>
    <p className="muted">{t('English, Turkish and Swedish are included. Download more languages for two-way offline translation.')}</p>
    <div className="button-row"><ContextHelp dispatch={dispatch} topic="offline-translation" /></div>
    {state.translationPairs.filter(pair => coreTranslationPairs.some(id => id === pair.id)).map(({ id, state: status, bytes, receivedBytes, bundled }) => {
      const failure = status !== 'installed' ? failedPairs.get(id) : undefined;
      return <article className="record" key={id} aria-label={pairName(id)}>
        <div className="record-details">
          <strong><bdi>{pairName(id)}</bdi></strong>
          <span className="muted">{t(bundled && status === 'installed' ? 'Included' : pairStates[status])} · Mozilla Bergamot · MPL-2.0</span>
          {status === 'installing' && <progress aria-label={t('Download progress')} value={receivedBytes ?? 0} max={bytes} />}
        </div>
        <div className="button-row">
          {status === 'not-installed' && <Button onClick={() => void installPair(id)}>{t('Install language pair')}</Button>}
          {failure && <ContextHelp dispatch={dispatch} topic="translation-download" label={downloadHelp(failure)} />}
          {status === 'installed' && <Button onClick={() => void dispatch({ type: 'translate:verify', pair: id })}>{t('Verify integrity')}</Button>}
          {!bundled && (status === 'installed' || status === 'invalid') && <Button onClick={() => void dispatch({ type: 'translate:remove', pair: id })}>{t('Remove')}</Button>}
        </div>
      </article>;
    })}
    {optionalTranslationLanguages.map(code => {
      const directions = state.translationPairs.filter(pair => pair.id === `en-${code}` || pair.id === `${code}-en`);
      const pending = directions.filter(pair => pair.state === 'not-installed');
      const busy = directions.some(pair => pair.state === 'installing');
      const label = translationLanguageNames[code];
      const failures = directions.filter(pair => pair.state !== 'installed').flatMap(pair => failedPairs.get(pair.id) ?? []);
      const failure = failures.includes('HTTP 406') ? 'HTTP 406' : failures[0];
      return <article className="record" key={code} aria-label={label}>
        <div className="record-details"><strong><bdi>{label}</bdi></strong>
          <span className="muted">{format.format(directions.reduce((sum, pair) => sum + pair.bytes, 0) / 1_000_000)}
            {' · '}{t(busy ? 'Downloading' : directions.every(pair => pair.state === 'installed') ? 'Installed' : 'Optional download')}</span>
          {directions.filter(pair => pair.state === 'installing').map(pair =>
            <progress key={pair.id} aria-label={t('Download progress')} value={pair.receivedBytes ?? 0} max={pair.bytes} />)}
        </div>
        <div className="button-row">
          {pending.length > 0 && <Button disabled={busy} onClick={async () => {
            for (const pair of pending) if (!(await installPair(pair.id))) break;
          }}>{t('Download language')}</Button>}
          {failure && <ContextHelp dispatch={dispatch} topic="translation-download" label={downloadHelp(failure)} />}
          {directions.filter(pair => pair.state === 'installed' || pair.state === 'invalid').map(pair =>
            <Button key={pair.id} disabled={busy} onClick={() => void dispatch({ type: 'translate:remove', pair: pair.id })}>
              {t('Remove')} · <bdi>{pairName(pair.id)}</bdi></Button>)}
        </div>
      </article>;
    })}
  </section>;
}

function availableRoutes(pairs: readonly TranslationPairStatus[]): TranslationRouteId[] {
  const installed = new Set(pairs.filter(pair => pair.state === 'installed').map(pair => pair.id));
  return translationLanguages.flatMap(from => translationLanguages.flatMap((to): TranslationRouteId[] => {
    const route = `${from}-${to}` as const;
    return from !== to && translationSteps(route).every(step => installed.has(step)) ? [route] : [];
  }));
}

function TranslationDirections({ routes, value, disabled, onChange }: {
  routes: TranslationRouteId[]; value: TranslationRouteId; disabled: boolean; onChange: (route: TranslationRouteId) => void;
}) {
  const { t } = useI18n();
  const [source, target] = translationDirection(value);
  const sources = [...new Set(routes.map(route => translationDirection(route)[0]))];
  const targets = routes.map(translationDirection).filter(([from]) => from === source).map(([, to]) => to);
  return <div className="translation-directions">
    <label className="field">{t('Translate from')}<select value={source} disabled={disabled} onChange={event => {
      const consistent = routes.find(route => route === `${event.target.value}-${target}`);
      const route = consistent ?? routes.find(route => translationDirection(route)[0] === event.target.value);
      if (route) onChange(route);
    }}>{sources.map(code => <option key={code} value={code}>{translationLanguageNames[code]}</option>)}</select></label>
    <label className="field">{t('Translate into')}<select value={target} disabled={disabled} onChange={event => {
      const route = routes.find(route => route === `${source}-${event.target.value}`);
      if (route) onChange(route);
    }}>{targets.map(code => <option key={code} value={code}>{translationLanguageNames[code]}</option>)}</select></label>
  </div>;
}

export function OfflineTextTranslationTool({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const available = availableRoutes(state.translationPairs);
  const [selected, setSelected] = useState<TranslationRouteId>();
  const [text, setText] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activeRequest = useRef<string | undefined>(undefined);
  const pair = available.find(entry => entry === selected) ?? available[0];
  useEffect(() => () => {
    const requestId = activeRequest.current;
    activeRequest.current = undefined;
    if (requestId) void dispatch({ type: 'translate:cancel', requestId }, true);
  }, [dispatch]);

  function clearResult() {
    setResult('');
    setError('');
  }

  async function translate() {
    if (!pair || !text.trim() || activeRequest.current) return;
    const requestId = crypto.randomUUID();
    activeRequest.current = requestId;
    setBusy(true);
    clearResult();
    const response = await dispatch({ type: 'translate:run', pair, requestId, text }, true);
    if (activeRequest.current !== requestId) return;
    activeRequest.current = undefined;
    setBusy(false);
    if (response.ok && response.offlineTranslation) setResult(response.offlineTranslation.text);
    else setError(response.message ?? t('The offline translation could not be completed.'));
  }

  if (!pair) return <>
    <p className="widget-detail">{t('Install a language pair to translate text offline.')}</p>
    <div><Button onClick={() => void dispatch({ type: 'panel', panel: 'languages' })}>{t('Manage offline language pairs')}</Button></div>
  </>;
  return <form className="home-translate-form" onSubmit={(event) => { event.preventDefault(); void translate(); }}>
    <TranslationDirections routes={available} value={pair} disabled={busy} onChange={route => {
      setSelected(route);
      clearResult();
    }} />
    <label className="field"><span className="widget-detail">{t('Text to translate')}</span>
      <textarea dir="auto" rows={2} value={text} disabled={busy} maxLength={offlineTranslationTextLimit}
        onChange={(event) => { setText(event.target.value); clearResult(); }} /></label>
    <div className="button-row">{busy
      ? <Button onClick={() => {
        const requestId = activeRequest.current;
        activeRequest.current = undefined;
        setBusy(false);
        if (requestId) void dispatch({ type: 'translate:cancel', requestId }, true);
      }}>{t('Stop')}</Button>
      : <Button type="submit" disabled={!text.trim()}>{t('Translate offline')}</Button>}</div>
    {busy && <p role="status">{t('Translating locally…')}</p>}
    {result && <output className="home-translate-result" dir="auto">{result}</output>}
    {error && <p className="warning-text" role="alert">{error}</p>}
  </form>;
}

export function OfflineTranslationTool({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const activeTab = state.tabs.find((item) => item.id === state.activeTabId);
  const available = availableRoutes(state.translationPairs);
  const [selected, setSelected] = useState<TranslationRouteId>();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<OfflineTranslationResult | null>(null);
  const [error, setError] = useState('');
  const activeRequest = useRef<string | undefined>(undefined);
  const pair = available.find(entry => entry === selected) ?? available[0];
  const article = Boolean(activeTab && /^https?:\/\//iu.test(activeTab.url) && !activeTab.error && !activeTab.loading);

  useEffect(() => {
    setConsent(false);
    setBusy(false);
    setResult(null);
    setError('');
    return () => {
      const existing = activeRequest.current;
      activeRequest.current = undefined;
      if (existing) void dispatch({ type: 'translate:cancel', requestId: existing }, true);
    };
  }, [dispatch, state.workspaceId, state.activeTabId, activeTab?.url, pair]);

  async function translate() {
    if (!consent || !pair || !article || activeRequest.current) return;
    const requestId = crypto.randomUUID();
    activeRequest.current = requestId;
    setConsent(false);
    setBusy(true);
    setResult(null);
    setError('');
    const response = await dispatch({ type: 'translate:run', pair, requestId, context: true }, true);
    if (activeRequest.current !== requestId) return;
    activeRequest.current = undefined;
    setBusy(false);
    if (response.ok && response.offlineTranslation) setResult(response.offlineTranslation);
    else setError(response.message ?? t('The offline translation could not be completed.'));
  }

  function stop() {
    const requestId = activeRequest.current;
    activeRequest.current = undefined;
    setBusy(false);
    if (requestId) void dispatch({ type: 'translate:cancel', requestId }, true);
  }

  if (!article) return null;
  return <details className="ai-offline-translation stack">
    <summary>{t('Offline page translation')}</summary>
    {!pair ? <Button onClick={() => void dispatch({ type: 'panel', panel: 'languages' })}>{t('Manage offline language pairs')}</Button> : <>
      <TranslationDirections routes={available} value={pair} disabled={busy} onChange={setSelected} />
      <label className="toggle"><input type="checkbox" checked={consent} disabled={busy} onChange={(event) => setConsent(event.target.checked)} />
        {t('Allow this request to read a page excerpt')}</label>
      <div className="button-row">
        {busy ? <Button onClick={stop}>{t('Stop')}</Button> : <Button className="primary" disabled={!consent} onClick={() => void translate()}>{t('Translate offline')}</Button>}
      </div>
      {busy && <p role="status">{t('Translating locally…')}</p>}
      {result && <div className="ai-result" data-offline-pair={result.pair}>
        <strong><bdi>{pairName(result.pair)}</bdi> · Mozilla Bergamot</strong>
        <span className="muted"><bdi>{result.sourceTitle}</bdi>{result.truncated && <> · {t('Excerpt limited to the start of the article')}</>}</span>
        <div className="ai-result-text">{result.text}</div>
      </div>}
      {error && <p className="warning-text" role="alert">{error}</p>}
    </>}
  </details>;
}
