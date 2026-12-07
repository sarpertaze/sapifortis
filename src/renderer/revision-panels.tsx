import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { aiModelIds, type AiRuntimeModel } from '../shared/ai';
import type { Snapshot } from '../shared/contracts';
import { coreDisplayLocales, displayLocales, isOptionalDisplayLocale, localeNames, type DisplayLocale } from '../shared/language-packs';
import type { CommunityModelPreview, ConsentModelOperation, ModelCatalogPage, ModelConsent, ModelHardware } from '../shared/model-hub';
import { AiModels, modelSize } from './ai';
import { ContextHelp } from './help/context';
import { useI18n } from './i18n';
import { TranslationPairControls } from './offline-translation';
import { Button, Empty, readableSize, type Dispatch } from './ui';

const hubViews = ['Discover', 'Sapifortis Official', 'Recommended', 'Community Models', 'Installed Models', 'Downloads', 'Local Models', 'Settings'] as const;
type View = typeof hubViews[number];

const official = (model: AiRuntimeModel) => (aiModelIds as readonly string[]).includes(model.id);
const installed = (model: AiRuntimeModel) => ['installed', 'active', 'update-available', 'running'].includes(model.state);
const transfers = (model: AiRuntimeModel) => ['queued', 'downloading', 'paused', 'verifying', 'installing', 'failed'].includes(model.state);
const sourceNames = { core: 'Core language', bundled: 'Bundled pack', managed: 'Installed pack', unavailable: 'Unavailable' } as const;
const consentCopy: Record<ConsentModelOperation, { title: string; action: string; body: string }> = {
  install: { title: 'Download this model?', action: 'Download model', body: 'Sapifortis will download and verify the exact file below before using it.' },
  repair: { title: 'Repair this model?', action: 'Repair model', body: 'Sapifortis will download a verified replacement for the selected model file.' },
  update: { title: 'Update this model?', action: 'Update model', body: 'The installed revision remains available until Sapifortis verifies the replacement.' },
  remove: { title: 'Remove this model?', action: 'Remove model', body: 'This removes the selected model file from local storage. Downloading or importing it again will be required to use it.' },
};

function ModelConsentDialog({ choice, close }: { choice: ModelConsent; close: (approved: boolean) => void }) {
  const { language, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const copy = consentCopy[choice.operation];
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog className="model-consent-dialog stack" ref={dialog} aria-labelledby="model-consent-title" aria-describedby="model-consent-description"
    onCancel={(event) => { event.preventDefault(); close(false); }}>
    <h2 id="model-consent-title">{t(copy.title)}</h2>
    <p id="model-consent-description">{t(copy.body)}</p>
    <dl className="revision-details">
      <dt>{t('AI model')}</dt><dd><bdi>{choice.artifact.title}</bdi></dd>
      <dt>{t('File')}</dt><dd dir="ltr">{choice.artifact.file}</dd>
      <dt>{t('Size')}</dt><dd>{modelSize(choice.artifact.sizeBytes, language)}</dd>
      {choice.artifact.revision && <><dt>{t('Revision')}</dt><dd dir="ltr">{choice.artifact.revision}</dd></>}
      <dt>{t('License')}</dt><dd>{choice.artifact.license || t('Unknown license')}</dd>
      {choice.artifact.termsUrl && <><dt>{t('Model terms')}</dt><dd dir="ltr">{choice.artifact.termsUrl}</dd></>}
    </dl>
    <div className="button-row">
      <Button autoFocus onClick={() => close(false)}>{t('Cancel')}</Button>
      <Button className={choice.operation === 'remove' ? 'danger' : 'primary'} onClick={() => close(true)}>{t(copy.action)}</Button>
    </div>
  </dialog>;
}

export function ModelHub({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [view, setView] = useState<View>('Sapifortis Official');
  const [query, setQuery] = useState('');
  const [lastQuery, setLastQuery] = useState('');
  const [url, setUrl] = useState('');
  const [catalog, setCatalog] = useState<ModelCatalogPage | null>(null);
  const [preview, setPreview] = useState<CommunityModelPreview | null>(null);
  const [hardware, setHardware] = useState<ModelHardware | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [consent, setConsent] = useState<ModelConsent | null>(null);
  const consentRef = useRef<ModelConsent | null>(null);
  const consentLifetime = useRef(0);
  const askingConsent = useRef(false);
  const scope = useRef(0);
  const networkRunning = useRef(false);
  useEffect(() => {
    setBusy(false);
    setCatalog(null);
    setPreview(null);
    setStatus(null);
    setConsent(null);
    if (!state.private) void dispatch({ type: 'ai:modelsRefresh' }, true);
    return () => {
      scope.current++;
      consentLifetime.current++;
      const pending = consentRef.current;
      consentRef.current = null;
      askingConsent.current = false;
      if (pending) void dispatch({ type: 'ai:model', id: pending.id, operation: 'decline-consent', consent: pending.token }, true);
      if (networkRunning.current) void dispatch({ type: 'ai:catalogCancel' }, true);
      networkRunning.current = false;
    };
  }, [dispatch, state.private, state.workspaceId]);

  if (!state.ai || state.private) return <Empty>{t('AI is temporarily unavailable')}</Empty>;

  async function search(event?: FormEvent, cursor?: string) {
    event?.preventDefault();
    if (busy || !(cursor ? lastQuery : query.trim())) return;
    const current = ++scope.current;
    const term = cursor ? lastQuery : query.trim();
    setBusy(true);
    networkRunning.current = true;
    setStatus(null);
    if (!cursor) setCatalog(null);
    const result = await dispatch({ type: 'ai:catalog', query: term, ...(cursor ? { cursor } : {}) }, true);
    if (current !== scope.current) return;
    networkRunning.current = false;
    setBusy(false);
    setLastQuery(term);
    if (!result.catalog) { setStatus({ text: result.message ?? t('Catalog unavailable'), error: true }); return; }
    setCatalog(result.catalog);
    if (!result.catalog.models.length) setStatus({ text: t('No matching models') });
  }

  async function inspectCommunity(event: FormEvent) {
    event.preventDefault();
    if (!url.trim() || busy) return;
    const current = ++scope.current;
    setBusy(true);
    networkRunning.current = true;
    setPreview(null);
    setStatus(null);
    const result = await dispatch({ type: 'ai:community', url: url.trim() }, true);
    if (current !== scope.current) return;
    networkRunning.current = false;
    setBusy(false);
    if (result.community) setPreview(result.community);
    else setStatus({ text: result.message ?? t('Model details unavailable'), error: true });
  }

  async function inspectHardware() {
    if (busy) return;
    setBusy(true);
    const current = ++scope.current;
    const result = await dispatch({ type: 'ai:hardware' }, true);
    if (current !== scope.current) return;
    setBusy(false);
    if (result.hardware) setHardware(result.hardware);
    else setStatus({ text: result.message ?? t('Hardware information unavailable'), error: true });
  }

  async function cancelCatalog() {
    await dispatch({ type: 'ai:catalogCancel' }, true);
  }

  const hubDispatch: Dispatch = async (action, quiet) => {
    if (action.type !== 'ai:model') return dispatch(action, quiet);
    if (consentRef.current || askingConsent.current) return { ok: false };
    const lifetime = consentLifetime.current;
    askingConsent.current = true;
    try {
      const result = await dispatch(action, quiet);
      if (lifetime !== consentLifetime.current) {
        if (result.modelConsent) {
          const { id, token } = result.modelConsent;
          void dispatch({ type: 'ai:model', id, operation: 'decline-consent', consent: token }, true);
        }
        return result;
      }
      if (result.modelConsent) {
        consentRef.current = result.modelConsent;
        setConsent(result.modelConsent);
      } else if (result.modelUpdate) {
        setStatus({ text: t(result.modelUpdate.available ? 'A verified model update is available.' : 'No matching model update is available.') });
      }
      return result;
    } finally { if (lifetime === consentLifetime.current) askingConsent.current = false; }
  };

  async function resolveConsent(approved: boolean) {
    const pending = consentRef.current;
    if (!pending) return;
    consentRef.current = null;
    setConsent(null);
    await dispatch({ type: 'ai:model', id: pending.id, operation: approved ? pending.operation : 'decline-consent', consent: pending.token }, !approved);
  }

  const showModels = view !== 'Discover' && view !== 'Settings' && (view !== 'Recommended' || hardware?.modelFit);
  const filter = (model: AiRuntimeModel) => {
    switch (view) {
      case 'Recommended': return hardware?.modelFit?.[model.id]?.fit === 'recommended';
      case 'Installed Models': return installed(model);
      case 'Downloads': return transfers(model);
      case 'Local Models': return model.id.startsWith('local-') || model.id.startsWith('legacy-');
      case 'Community Models': return model.id.startsWith('community-');
      default: return official(model);
    }
  };
  return <div className="stack">
    {consent && <ModelConsentDialog choice={consent} close={(approved) => void resolveConsent(approved)} />}
    <nav className="button-row" aria-label={t('Model Hub')}>
      {hubViews.map((item) => <Button key={item} aria-pressed={item === view} className={item === view ? 'primary' : ''} onClick={() => { setView(item); setStatus(null); }}>{t(item)}</Button>)}
    </nav>
    <div className="button-row"><ContextHelp dispatch={dispatch} topic="model-hub" /></div>
    {view === 'Discover' && <section className="section stack">
      <h2>{t('Search Hugging Face')}</h2>
      <form className="form-row" onSubmit={(event) => void search(event)}>
        <label className="stretch">{t('Search models')}<input type="search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} /></label>
        <Button disabled={busy || !query.trim()} type="submit" icon="search">{t('Search models')}</Button>
      </form>
      <p className="muted">{t('Search sends the model query to Hugging Face. Compatibility depends on the exact file.')}</p>
      {catalog?.models.map((model) => <article className="record" key={model.repository}>
        <div className="record-details"><strong dir="ltr">{model.repository}</strong><span className="muted">{model.architecture ?? t('Unknown')} · {model.license ?? t('Unknown license')}</span></div>
        <Button onClick={() => void dispatch({ type: 'navigate', input: model.url })}>{t('Browse repository')}</Button>
        <Button onClick={() => { setUrl(model.url); setView('Community Models'); }}>{t('Inspect model')}</Button>
      </article>)}
      {catalog?.nextCursor && <Button disabled={busy} onClick={() => void search(undefined, catalog.nextCursor)}>{t('Next page')}</Button>}
    </section>}
    {view === 'Community Models' && <section className="section stack">
      <h2>{t('Inspect model')}</h2>
      <form className="form-row" onSubmit={(event) => void inspectCommunity(event)}>
        <label className="stretch">{t('Hugging Face repository or GGUF file URL')}<input type="url" value={url} dir="ltr" maxLength={512} onChange={(event) => { setUrl(event.target.value); setPreview(null); }} /></label>
        <Button disabled={busy || !url.trim()} type="submit">{t('Inspect model')}</Button>
      </form>
      {preview && <article className="record ai-model">
        <div className="record-details"><strong>{preview.artifact.title}</strong><bdi>{preview.artifact.file}</bdi>
        <span className="muted">{modelSize(preview.artifact.sizeBytes, language)} · {preview.artifact.license} · {preview.artifact.architecture ?? t('Unknown')}</span>
        <span className="muted ai-revision" dir="ltr">{preview.artifact.revision}</span></div>
        <Button onClick={() => void hubDispatch({ type: 'ai:model', id: preview.id, operation: 'install' })}>{t('Download model')}</Button>
      </article>}
    </section>}
    {(view === 'Settings' || view === 'Recommended') && <section className="section stack">
      <h2>{t('Local hardware')}</h2>
      <div className="button-row"><Button disabled={busy} onClick={() => void inspectHardware()}>{t('Check hardware')}</Button><Button onClick={() => void dispatch({ type: 'ai:openFolder' })}>{t('Open model folder')}</Button></div>
      {view === 'Recommended' && !hardware?.modelFit && <p className="muted" role="status">{t('Model recommendations require a hardware compatibility estimate.')}</p>}
      {hardware && <dl className="revision-details">
        <dt>{t('CPU')}</dt><dd>{hardware.cpuModel} · {hardware.logicalProcessors}</dd>
        <dt>{t('Available memory')}</dt><dd>{readableSize(hardware.freeMemoryBytes, language)} / {readableSize(hardware.totalMemoryBytes, language)}</dd>
        <dt>{t('Free storage')}</dt><dd>{hardware.modelDiskFreeBytes === null ? t('Unknown') : readableSize(hardware.modelDiskFreeBytes, language)}</dd>
        <dt>{t('GPU backend')}</dt><dd>{t('Unverified')}</dd>
      </dl>}
    </section>}
    {view === 'Local Models' && <div className="button-row"><Button icon="folder" onClick={() => void dispatch({ type: 'ai:import' })}>{t('Import local GGUF')}</Button></div>}
    {busy && <div className="button-row"><p role="status">{t('Loading…')}</p>{networkRunning.current && <Button onClick={() => void cancelCatalog()}>{t('Cancel model search')}</Button>}</div>}
    {status && <p role={status.error ? 'alert' : 'status'} className={status.error ? 'warning-text' : 'muted'}>{status.text}</p>}
    {showModels && <AiModels ai={state.ai} dispatch={hubDispatch} filter={filter} modelHub />}
  </div>;
}

export function LanguageManager({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [query, setQuery] = useState('');
  const data = state.languages;
  const preferences = state.settings;
  const terms = query.trim().toLocaleLowerCase();
  if (!data || state.private) return <Empty>{t('Language Manager unavailable')}</Empty>;
  const select = (locale: DisplayLocale) => void dispatch({ type: 'language:select', locale });
  return <div className="stack">
    <section className="section stack" aria-labelledby="browser-display-language">
      <h2 id="browser-display-language" tabIndex={-1}>{t('Browser display language')}</h2>
      <div className="form-row">
        <label>{t('Language')}<select value={data.displayLocale} onChange={(event) => select(event.target.value as DisplayLocale)}>
          {data.packs.filter((pack) => pack.verified).map((pack) => <option key={pack.id} value={pack.id} lang={pack.id}>{localeNames[pack.id]}</option>)}
        </select></label>
        <label className="stretch">{t('Search languages')}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <Button disabled={!data.trustAvailable} icon="folder" onClick={() => void dispatch({ type: 'language:install' })}>{t('Install signed language pack')}</Button>
      </div>
      {!data.trustAvailable && <p className="muted" role="status">{t('Optional language pack installation requires a trusted signing key.')}</p>}
      {data.packs.filter((pack) => !terms || `${localeNames[pack.id]} ${pack.id}`.toLocaleLowerCase().includes(terms)).map((pack) => {
        const locale = pack.id;
        return <article className="record" key={locale} aria-label={localeNames[locale]}>
          <div className="record-details"><strong lang={locale}><bdi>{localeNames[locale]}</bdi></strong><span className="muted">{t(sourceNames[pack.source])}{pack.bytes ? ` · ${readableSize(pack.bytes, language)}` : ''}</span>
          {pack.error && <span className="warning-text" role="status">{t(pack.error)}</span>}</div>
          <div className="button-row">
            {pack.verified && locale !== data.displayLocale && <Button onClick={() => select(locale)}>{t('Use language')}</Button>}
            {locale === data.displayLocale && <span className="muted">{t('Active')}</span>}
            {isOptionalDisplayLocale(locale) && pack.verified && <Button onClick={() => void dispatch({ type: 'language:verify', locale })}>{t('Verify integrity')}</Button>}
            {isOptionalDisplayLocale(locale) && pack.source === 'managed' && <Button icon="trash" onClick={() => void dispatch({ type: 'language:remove', locale })}>{t('Remove')}</Button>}
          </div>
        </article>;
      })}
    </section>
    <section className="section stack">
      <h2>{t('Website languages and spellcheck')}</h2>
      <div className="form-row"><label>{t('Preferred website language')}<select value={preferences.siteLanguage} onChange={(event) => void dispatch({ type: 'settings', patch: { siteLanguage: event.target.value as DisplayLocale } })}>
        {displayLocales.map((id) => <option key={id} lang={id} value={id}>{localeNames[id]}</option>)}
      </select></label></div>
      <label className="toggle"><input type="checkbox" checked={preferences.spellcheckEnabled} onChange={(event) => void dispatch({ type: 'settings', patch: { spellcheckEnabled: event.target.checked } })} />{t('Enable spellcheck')}</label>
      <fieldset className="revision-dictionaries"><legend>{t('Preferred dictionaries')}</legend>
        {coreDisplayLocales.map((id) => <label className="toggle" key={id}><input type="checkbox" disabled={!preferences.spellcheckEnabled} checked={preferences.spellcheckLanguages.includes(id)} onChange={(event) => {
          const selected = preferences.spellcheckLanguages.filter((value) => value !== id);
          if (event.target.checked) selected.push(id);
          void dispatch({ type: 'settings', patch: { spellcheckLanguages: selected } });
        }} /><span lang={id}>{localeNames[id]}</span></label>)}
      </fieldset>
      <p className="muted">{t('Dictionary availability depends on the Windows or Chromium spellcheck provider.')}</p>
    </section>
    <TranslationPairControls state={state} dispatch={dispatch} />
  </div>;
}
