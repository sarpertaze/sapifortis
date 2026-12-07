import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import { aiLimits, aiModelIds, aiRoutingModes, aiTaskModels, aiTasks, aiVision, pageTranslationExcerptLimit, requiresExplicitModelSelection, supportsResearchDepth, type AiArtifactModelId, type AiGenerationMode, type AiModelChoice, type AiModelId, type AiResult, type AiRuntimeModel, type AiSnapshot, type AiTask, type AiTurn, type AiVisionAttachment, type AiVisionSelectionKind } from '../shared/ai';
import type { Snapshot } from '../shared/contracts';
import { coreDisplayLocales, displayLocales, localeNames, type CoreDisplayLocale, type DisplayLocale } from '../shared/language-packs';
import type { AssetTransferRoute, ModelArtifactInfo } from '../shared/model-hub';
import { braveSearchDashboard, braveSearchKeyMaxLength, researchDepths, researchEndpoint, researchModes, researchProviders, type ResearchDepth, type ResearchInput, type ResearchPreferences } from '../shared/research';
import { ContextHelp } from './help/context';
import { useI18n } from './i18n';
import { OfflineTranslationTool } from './offline-translation';
import { Button, type Dispatch } from './ui';
import { Icon, IconButton } from './visuals';

export const aiModelNames: Record<AiModelId, string> = { nano: 'Nano AI', light: 'Light AI', medium: 'Medium AI', pro: 'Pro AI', ultra: 'Ultra AI' };
export function aiModelLabel(id: AiArtifactModelId, title?: string): string {
  return Object.hasOwn(aiModelNames, id) ? aiModelNames[id as AiModelId] : title ?? id;
}
export const aiTaskLabels: Record<AiTask, string> = {
  assistant: 'AI Assistant', tabs: 'Smart Tab Manager', summary: 'AI Page Summarizer', control: 'AI Browser Controller',
  writing: 'AI Writing Assistant', translation: 'AI Translator', history: 'Smart History Search', memory: 'AI Memory Optimizer',
  bookmarks: 'AI Bookmark Organizer', research: 'AI Web Research',
};
const taskDescriptions: Record<AiTask, string> = {
  assistant: 'Ask a question using only the text you enter.',
  tabs: 'Classify tabs using titles from this workspace.',
  summary: 'Summarize readable text from the current page.',
  control: 'Interpret a browser command and review the proposed action before applying it.',
  writing: 'Correct or rewrite text you provide.',
  translation: 'Translate text you provide into the language you request.',
  history: 'Search titles from this profile’s browsing history.',
  memory: 'Explain a measured browser resource sample.',
  bookmarks: 'Classify bookmarks from this profile after you authorize access.',
  research: 'Look up public sources using the current research permission.',
};
const usesContext: readonly AiTask[] = ['tabs', 'summary', 'history', 'memory', 'bookmarks'];
const routingLabels = { automatic: 'Automatic Model Selection', always: 'Always Use Selected Model', ask: 'Ask Before Switching Models', manual: 'Manual Model Selection' } as const;
const researchModeLabels = { offline: 'Offline', manual: 'Manual Web', permission: 'Permission', automatic: 'Automatic Web' } as const;
const researchDepthLabels = { quick: 'Quick Search', standard: 'Standard Research', extended: 'Extended Research', deep: 'Deep Research' } as const;
const researchProviderLabels = { freeserp: 'FreeSerp Global', wikipedia: 'Wikipedia', brave: 'Brave Search', purili: 'Purili', 'europe-pmc': 'Europe PMC', crossref: 'Crossref', pubmed: 'PubMed', searxng: 'SearXNG', rss: 'RSS / Atom', 'approved-url': 'Approved URL' } as const;
const ready = (model: AiRuntimeModel) => ['installed', 'loading', 'active', 'running', 'update-available'].includes(model.state);
const ultraModelNote = 'Ultra AI is a large, optional model. 16 GB of system memory is recommended.';
const ongoing = (model: AiRuntimeModel) => ['queued', 'downloading', 'verifying', 'installing'].includes(model.state);
const localTaskSupport: readonly AiTask[] = ['assistant', 'summary', 'writing', 'translation', 'research'];
const supports = (model: AiRuntimeModel, task: AiTask) => aiTaskModels[task].includes(model.id) ||
  ((model.id.startsWith('local-') || model.id.startsWith('community-')) && localTaskSupport.includes(task));

export function modelSize(bytes: number, language: string) {
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(bytes / 1_000_000);
}

export function availableAiTasks(state: Snapshot): AiTask[] {
  const ai = state.ai;
  if (!ai?.enabled || !ai.runtimeAvailable || !ai.allowed) return [];
  const hasPage = state.tabs.some((tab) => tab.id === state.activeTabId && /^https?:\/\//i.test(tab.url) && !tab.error);
  return aiTasks.filter((task) => ai.components[task] && (hasPage || (task !== 'summary' && task !== 'tabs')) && ai.models.some((model) => supports(model, task) && ready(model)));
}

type Surface = 'home' | 'sidebar';
type Reply = AiResult & { requestId: string; suggestionApplied: boolean };
type Pending = { id: string; surface: Surface };
type Request = { prompt: string; task: AiTask; model: AiModelChoice; generationMode?: AiGenerationMode; conversation?: AiTurn[]; web?: ResearchInput; context?: true; pageTranslation?: CoreDisplayLocale; vision?: string };

function useSession(dispatch: Dispatch, ai: AiSnapshot | null, scope: string, active: boolean) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [task, chooseTask] = useState<AiTask>('assistant');
  const [input, setInput] = useState('');
  const [response, setResponse] = useState<Reply | null>(null);
  const [stream, setStream] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; error?: boolean; localized?: boolean } | null>(null);
  const [retry, setRetry] = useState<Request | null>(null);
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const subscription = useRef<(() => void) | null>(null);
  const pending = useRef<Pending | null>(null);

  useEffect(() => () => {
    subscription.current?.();
    const item = pending.current;
    pending.current = null;
    if (item) void dispatch({ type: 'ai:cancel', requestId: item.id }, true);
  }, [dispatch]);

  function cancel(surface?: Surface) {
    const item = pending.current;
    if (!item || (surface && item.surface !== surface)) return;
    pending.current = null;
    subscription.current?.();
    subscription.current = null;
    void dispatch({ type: 'ai:cancel', requestId: item.id }, true);
    setBusy(false);
    setStream('');
    setStatus({ message: 'Response stopped' });
  }

  function reset() {
    cancel();
    setInput('');
    setResponse(null);
    setStream('');
    setStatus(null);
    setRetry(null);
    setTurns([]);
    chooseTask('assistant');
  }

  useLayoutEffect(() => { reset(); setSidebarOpen(false); }, [scope]);
  useLayoutEffect(() => { if (!ai?.enabled || !ai.allowed) reset(); }, [ai?.enabled, ai?.allowed]);
  useLayoutEffect(() => { if (!active) cancel(); }, [active]);

  function openSidebar() {
    if (pending.current) pending.current.surface = 'sidebar';
    setSidebarOpen(true);
  }

  function closeSidebar() {
    cancel('sidebar');
    setSidebarOpen(false);
  }

  function prefill(nextTask: AiTask, text: string) {
    if (!ai?.enabled || !ai.allowed || !ai.components[nextTask]) return;
    cancel();
    chooseTask(nextTask);
    setInput(text.slice(0, aiLimits.promptChars));
    openSidebar();
  }

  async function run(surface: Surface, request: Request) {
    const { prompt, task: nextTask, model, generationMode = 'fast', conversation, web, context, pageTranslation, vision } = request;
    if (!ai?.enabled || !ai.allowed || !ai.components[nextTask] || (!pageTranslation && !prompt.trim()) || pending.current) return;
    const requestId = crypto.randomUUID();
    pending.current = { id: requestId, surface };
    subscription.current = window.sapifortis.onAiToken((event) => {
      if (event.requestId === pending.current?.id) setStream((text) => text + event.text);
    });
    setRetry(vision ? null : request);
    setResponse(null);
    setStream('');
    setStatus(null);
    setBusy(true);
    const result = await dispatch({ type: 'ai:run', requestId, task: nextTask, prompt, model, generationMode,
      ...(conversation?.length && !web ? { conversation } : {}), ...(context ? { context } : {}),
      ...(web ? { web } : {}), ...(pageTranslation ? { pageTranslation } : {}),
      ...(vision ? { vision } : {}),
    }, true);
    if (pending.current?.id !== requestId) return;
    pending.current = null;
    subscription.current?.();
    subscription.current = null;
    setBusy(false);
    const reply = result.ai;
    if (result.ok && reply) {
      setResponse({ ...reply, requestId, suggestionApplied: false });
      if (nextTask === 'assistant' && !web && !vision) {
        const truncate = (text: string) => text.slice(0, aiLimits.conversationFieldChars);
        setTurns((prior) => [...prior, { prompt: truncate(prompt), response: truncate(reply.text) }].slice(-aiLimits.conversationTurns));
      }
      setInput((draft) => draft === prompt ? '' : draft);
      setStatus({ message: 'Response complete' });
    } else {
      if (reply?.research) setResponse({ ...reply, requestId, suggestionApplied: false });
      setStatus(result.message ? { message: result.message, error: true, localized: true } : { message: 'The browser could not complete this action.', error: true });
    }
  }

  async function apply() {
    if (!response?.suggestion || response.suggestionApplied) return;
    setResponse({ ...response, suggestionApplied: true });
    const result = await dispatch({ type: 'ai:apply', requestId: response.requestId }, true);
    if (result.message) setStatus({ message: result.message, error: !result.ok, localized: true });
  }

  return { sidebarOpen, openSidebar, closeSidebar, prefill, task, chooseTask, input, setInput, response, stream, busy, status, retry, turns, run, cancel, reset, apply };
}

const AiContext = createContext<ReturnType<typeof useSession> | null>(null);

export function AiSessionProvider({ ai, dispatch, scope, active, children }: { ai: AiSnapshot | null; dispatch: Dispatch; scope: string; active: boolean; children: ReactNode }) {
  return <AiContext.Provider value={useSession(dispatch, ai, scope, active)}>{children}</AiContext.Provider>;
}

export function useAiSession() {
  const session = useContext(AiContext);
  if (!session) throw new Error('Local AI controls must share the browser session.');
  return session;
}

function ModelPicker({ ai, dispatch }: { ai: AiSnapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  return <label className="ai-picker">{t('AI model')}<select value={ai.preferred} onChange={(event) => void dispatch({ type: 'ai:settings', patch: { preferred: event.target.value as AiModelChoice } })}>
    <option value="auto">{t('Automatic')}</option>
    {ai.models.map(({ id, title }) => <option key={id} value={id}>{aiModelLabel(id, title)}</option>)}
  </select></label>;
}

export function AiComposer({ state, dispatch, surface, openAiSettings, onContinue, onUseWeb }: {
  state: Snapshot;
  dispatch: Dispatch;
  surface: Surface;
  openAiSettings: () => void;
  onContinue?: () => void;
  onUseWeb?: () => void;
}) {
  const { t, language } = useI18n();
  const ai = state.ai;
  const session = useAiSession();
  const [copied, setCopied] = useState(false);
  const [choosingModel, setChoosingModel] = useState(false);
  const [explicitResearch, setExplicitResearch] = useState(false);
  const [approvedUrl, setApprovedUrl] = useState('');
  const [depth, setDepth] = useState<ResearchDepth>('quick');
  const [generationMode, setGenerationMode] = useState<AiGenerationMode>('fast');
  const [context, setContext] = useState(false);
  const [translatePage, setTranslatePage] = useState(false);
  const [translationLanguage, setTranslationLanguage] = useState<CoreDisplayLocale>('en-US');
  const [visionAttachment, setVisionAttachment] = useState<AiVisionAttachment>();
  const [visionBusy, setVisionBusy] = useState<AiVisionSelectionKind>();
  const [visionStatus, setVisionStatus] = useState<{ message: string; error?: boolean }>();
  const visionOperation = useRef(0);
  const visionFileInput = useRef<HTMLInputElement>(null);
  const chooserButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const tasks = availableAiTasks(state);
  const available = tasks.filter((item) => item !== 'research' || (state.research && state.research.mode !== 'offline'));
  const task = available.includes(session.task) ? session.task : available[0];
  const chooserTask = task ?? session.task;
  const model = ai?.models.some((entry) => entry.id === ai.preferred && supports(entry, chooserTask) && ready(entry))
    ? ai.preferred : 'auto';
  const configured = ai?.enabled && ai.allowed && ai.runtimeAvailable;
  const unavailable = !ai?.enabled ? 'AI is off' : !ai.allowed ? 'AI is temporarily unavailable' : !ai.runtimeAvailable ? 'Local AI runtime unavailable' :
    !ai.models.some(ready) ? 'No local models installed' : !task ? 'No enabled AI task has a compatible model' : null;
  const result = session.response?.text || session.stream;
  const label = t(task === 'control' ? 'Ask for help with the browser' : 'Ask Sapifortis AI');
  const nanoInstalled = ai?.models.some((entry) => entry.id === 'nano' && ready(entry));
  const webSettings = state.research;
  const canResearch = Boolean(webSettings && webSettings.mode !== 'offline' && ai?.components.research && tasks.includes('research'));
  const wantsResearch = !visionAttachment && canResearch && (task === 'research' || explicitResearch && task === 'assistant');
  const canThink = task === 'assistant' && model === 'pro' && !wantsResearch && !visionAttachment;
  const researchModel = model !== 'auto' && !ai?.models.some((item) => item.id === model && supports(item, 'research')) ? 'auto' : model;
  const effectiveTask = wantsResearch ? 'research' : task;
  const effectiveModel = wantsResearch ? researchModel : model;
  const hasModel = effectiveModel !== 'auto' || Boolean(effectiveTask && ai?.models.some((item) =>
    ready(item) && supports(item, effectiveTask) && !requiresExplicitModelSelection(item.id)));
  const quickOnly = researchModel !== 'auto' ? !supportsResearchDepth(researchModel, 'standard') : !ai?.models.some((item) =>
    ready(item) && supports(item, 'research') && !requiresExplicitModelSelection(item.id) && supportsResearchDepth(item.id, 'standard'));
  const effectiveDepth = quickOnly ? 'quick' : depth;
  const activeTab = state.tabs.find((entry) => entry.id === state.activeTabId);
  const canUseVision = Boolean(configured && ai?.vision && task === 'assistant' && model === 'pro' && generationMode === 'fast');
  const canTranslatePage = surface === 'sidebar' && task === 'translation' && Boolean(activeTab && /^https?:\/\//iu.test(activeTab.url) && !activeTab.error && !activeTab.loading);
  const pageMode = canTranslatePage && translatePage;
  const needsContext = Boolean(task && (usesContext.includes(task) || pageMode));
  const invalidUrl = Boolean(wantsResearch && explicitResearch && approvedUrl.trim() && !researchEndpoint(approvedUrl.trim()));
  const braveKeyMissing = wantsResearch && webSettings?.provider === 'brave' && !state.researchBraveReady && !(explicitResearch && approvedUrl.trim());
  const canSubmit = Boolean(effectiveTask && hasModel && !visionBusy && (!visionAttachment || canUseVision) && (pageMode || session.input.trim()) && (!needsContext || context) && !invalidUrl && !braveKeyMissing &&
    (task !== 'research' || (canResearch && (webSettings?.mode !== 'manual' || explicitResearch))));

  useEffect(() => { setExplicitResearch(false); setApprovedUrl(''); }, [state.workspaceId, state.activeTabId, webSettings?.mode]);
  useLayoutEffect(() => { setGenerationMode('fast'); }, [state.workspaceId, state.activeTabId, canThink]);
  useLayoutEffect(() => { setContext(false); setTranslatePage(false); }, [state.workspaceId, state.activeTabId, activeTab?.url, task]);
  useLayoutEffect(() => {
    setVisionAttachment(undefined);
    setVisionBusy(undefined);
    setVisionStatus(undefined);
    return () => { visionOperation.current++; };
  }, [state.workspaceId, state.activeTabId, activeTab?.url, canUseVision]);

  useEffect(() => {
    if (!choosingModel && returnFocus.current) {
      returnFocus.current = false;
      chooserButton.current?.focus();
    }
  }, [choosingModel]);

  function closeChooser() {
    returnFocus.current = true;
    setChoosingModel(false);
  }

  function clearVision(invalidate = true) {
    if (invalidate && visionAttachment) void window.sapifortis.attachAiVision(null, 'image');
    visionOperation.current++;
    setVisionAttachment(undefined);
    setVisionBusy(undefined);
    setVisionStatus(undefined);
  }

  async function attachVision(event: ChangeEvent<HTMLInputElement>, kind: AiVisionSelectionKind) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !canUseVision || visionBusy || session.busy) return;
    const operation = ++visionOperation.current;
    setVisionAttachment(undefined);
    setVisionStatus(undefined);
    setVisionBusy(kind);
    try {
      const result = await window.sapifortis.attachAiVision(file, kind);
      if (visionOperation.current !== operation) return;
      if (!result.ok) setVisionStatus({ message: result.message ?? t('The selected vision file could not be opened.'), error: true });
      else if (kind === 'projector') setVisionStatus({ message: t('Pro vision projector verified.') });
      else if (result.visionAttachment) {
        setExplicitResearch(false);
        setApprovedUrl('');
        setVisionAttachment(result.visionAttachment);
      }
    } catch {
      if (visionOperation.current === operation) setVisionStatus({ message: t('The selected vision file could not be opened.'), error: true });
    } finally {
      if (visionOperation.current === operation) setVisionBusy(undefined);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!effectiveTask || !ai || !canSubmit) return;
    if (visionAttachment) {
      void session.run(surface, { prompt: session.input, task: 'assistant', model: 'pro', vision: visionAttachment.token });
      clearVision(false);
      return;
    }
    const url = approvedUrl.trim();
    void session.run(surface, { prompt: pageMode ? '' : session.input, task: effectiveTask, model: effectiveModel,
      generationMode: canThink ? generationMode : 'fast',
      ...(effectiveTask === 'assistant' && session.turns.length ? { conversation: session.turns } : {}),
      ...(wantsResearch ? { web: { depth: effectiveDepth, explicit: explicitResearch, ...(explicitResearch && url ? { approvedUrl: url } : {}) } } : {}),
      ...(needsContext && context ? { context: true } : {}),
      ...(pageMode ? { pageTranslation: translationLanguage } : {}),
    });
    setContext(false);
  }

  if (choosingModel && configured) return <AiModelChooser ai={ai} task={chooserTask} model={model} dispatch={dispatch} onClose={closeChooser} />;

  if (unavailable || !ai) return <section className="ai-compose ai-unavailable">
    <p role="status">{t(unavailable ?? 'AI is off')}</p>
    {configured && nanoInstalled && !ai?.components.control && <p>{t('Nano AI helps with browser controls. Use Light AI or a larger model for general questions.')}</p>}
    <div className="button-row">
      {configured && nanoInstalled && !ai?.components.control && <Button className="primary" onClick={() =>
        void dispatch({ type: 'ai:component', task: 'control', enabled: true }).then((result) => { if (result.ok) session.chooseTask('control'); })}>
        {t('Enable AI Browser Controller')}
      </Button>}
      {configured && <Button className="primary" ref={chooserButton} onClick={() => setChoosingModel(true)}>{t('Choose AI model')}</Button>}
      <Button className={configured ? '' : 'primary'} onClick={openAiSettings}>{t('AI settings')}</Button>
      <Button onClick={() => void dispatch({ type: 'panel', panel: 'ai-models' })}>{t('Model Hub')}</Button>
      {onUseWeb && <Button onClick={onUseWeb}>{t('Web Search')}</Button>}
      <ContextHelp dispatch={dispatch} topic="model-no-answer" />
    </div>
  </section>;

  return <section className="ai-compose">
    <form className="stack" onSubmit={submit}>
      <div className="ai-compose-options">
        <Button type="button" ref={chooserButton} disabled={session.busy} onClick={() => setChoosingModel(true)}>
          {t('Choose AI model')} · {model === 'auto' ? t('Automatic') : aiModelLabel(model, ai.models.find((entry) => entry.id === model)?.title)}
        </Button>
        {available.length > 1 && <label className="ai-picker">{t('AI task')}<select value={task} disabled={session.busy} onChange={(event) => session.chooseTask(event.target.value as AiTask)}>
          {available.map((item) => <option key={item} value={item}>{t(aiTaskLabels[item])}</option>)}
        </select></label>}
        {canThink && <label className="ai-picker">{t('Response mode')}<select value={generationMode} disabled={session.busy}
          onChange={(event) => setGenerationMode(event.target.value as AiGenerationMode)}>
          <option value="fast">{t('Fast')}</option>
          <option value="thinking">{t('Thinking')}</option>
        </select></label>}
      </div>
      {webSettings && ai.components.research && <div className="ai-compose-options">
        <span className="muted">{t(researchModeLabels[webSettings.mode])}</span>
        {webSettings.mode === 'offline' && <Button type="button" onClick={openAiSettings}>{t('Internet access')}</Button>}
        <ContextHelp dispatch={dispatch} topic={webSettings.mode === 'offline' ? 'web-offline' : 'ai-web-search'} />
        {canResearch && !visionAttachment && (task === 'assistant' || task === 'research') && <>
          <label className="toggle"><input type="checkbox" checked={explicitResearch} disabled={session.busy} onChange={(event) => setExplicitResearch(event.target.checked)} />{t('Web Search')}</label>
          <label className="ai-picker">{t('Research depth')}<select value={effectiveDepth} disabled={session.busy} onChange={(event) => setDepth(event.target.value as ResearchDepth)}>
            {researchDepths.map((item) => <option key={item} value={item} disabled={quickOnly && item !== 'quick'}>{t(researchDepthLabels[item])}</option>)}
          </select></label>
        </>}
      </div>}
      {wantsResearch && explicitResearch && <label className="field">{t('Source URL (optional)')}
        <input type="url" dir="ltr" maxLength={512} aria-invalid={invalidUrl} disabled={session.busy} value={approvedUrl} onChange={(event) => setApprovedUrl(event.target.value)} />
      </label>}
      {invalidUrl && <p className="warning-text" role="status">{t('Enter an HTTPS URL without a query, fragment, or credentials.')}</p>}
      {braveKeyMissing && <div className="button-row">
        <p className="ai-processing" role="status">{t('Add a Brave Search API key in AI settings for this profile')}</p>
        <Button type="button" onClick={openAiSettings}>{t('Internet access')}</Button>
      </div>}
      {wantsResearch && <p className="ai-processing">{quickOnly
        ? t('Quick Search can show one source and use up to two web requests.')
        : t('Web research can share the search query with your selected source and the fallback provider.')}</p>}
      {canUseVision && <div className="stack">
        {ai.vision?.projectorReady ? <>
          <input key="image" ref={visionFileInput} type="file" hidden accept=".png,image/png" data-testid="ai-vision-image-input"
            onChange={(event) => void attachVision(event, 'image')} />
          <Button type="button" icon="folder" disabled={session.busy || Boolean(visionBusy)} onClick={() => visionFileInput.current?.click()}>{t('Attach PNG for Pro vision')}</Button>
          <p className="ai-processing">{t('One PNG up to 2 MiB and 1024 × 1024 pixels. The image and prompt run on this device with Pro Fast.')}</p>
        </> : <>
          <input key="projector" ref={visionFileInput} type="file" hidden accept=".gguf" data-testid="ai-vision-projector-input"
            onChange={(event) => void attachVision(event, 'projector')} />
          <Button type="button" icon="folder" disabled={session.busy || Boolean(visionBusy)} onClick={() => visionFileInput.current?.click()}>{t('Import Pro vision projector')}</Button>
          <Button type="button" disabled={Boolean(visionBusy)} onClick={() => void dispatch({ type: 'navigate', input: aiVision.projector.source, newTab: true })}>{t('Open publisher’s projector file')}</Button>
          <p className="ai-processing"><bdi>{aiVision.projector.file}</bdi> · {modelSize(aiVision.projector.bytes, language)} · {aiVision.projector.license}</p>
        </>}
        {visionAttachment && <div className="button-row"><bdi>{visionAttachment.name}</bdi><Button type="button" onClick={() => clearVision()}>{t('Remove attached image')}</Button></div>}
        {visionBusy && <p role="status" className="ai-processing">{t('Verifying selected vision file…')}</p>}
        {visionStatus && <p role={visionStatus.error ? 'alert' : 'status'} className={visionStatus.error ? 'warning-text' : 'ai-processing'}>{visionStatus.message}</p>}
      </div>}
      {canTranslatePage && <label className="toggle"><input type="checkbox" checked={pageMode} disabled={session.busy}
        onChange={(event) => { setContext(false); setTranslatePage(event.target.checked); }} />{t('Translate a readable excerpt from this page')}</label>}
      {pageMode && <label className="field">{t('Translate into')}<select value={translationLanguage} disabled={session.busy} onChange={(event) => { setContext(false); setTranslationLanguage(event.target.value as CoreDisplayLocale); }}>
        {coreDisplayLocales.map((locale) => <option key={locale} value={locale} lang={locale}>{localeNames[locale]}</option>)}
      </select></label>}
      {!pageMode && <textarea className="ai-prompt" aria-label={label} placeholder={label} rows={3} maxLength={aiLimits.promptChars} value={session.input} onChange={(event) => session.setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
        }} />}
      <p className="ai-processing"><Icon name="shield" size={14} />{t('Processed on this device')}{pageMode ? <> · {t('Read up to {limit} characters from this page.', { limit: pageTranslationExcerptLimit })}</> : task && <> · {t(taskDescriptions[task])}</>}</p>
      {needsContext && <label className="toggle"><input type="checkbox" checked={context} disabled={session.busy} onChange={(event) => setContext(event.target.checked)} />{t('Allow this request to use the browser data described above')}</label>}
      {task === 'assistant' && !visionAttachment && session.turns.length > 0 && <p className="ai-processing">{t('Follow-up prompts use up to two previous turns on this tab.')}</p>}
      <div className="button-row ai-compose-actions">
        {session.busy ? <Button type="button" onClick={(event) => {
          event.preventDefault();
          session.cancel();
        }}>{t('Stop response')}</Button> : <Button className="primary" type="submit" icon="arrow" disabled={!canSubmit}>{t('Send to local AI')}</Button>}
        <Button type="button" disabled={session.busy} onClick={() => { setCopied(false); setExplicitResearch(false); setApprovedUrl(''); clearVision(); session.reset(); }}>{t('New chat')}</Button>
        {onContinue && <Button type="button" onClick={onContinue}>{t('Continue in AI sidebar')}</Button>}
      </div>
    </form>
    {session.busy && !result && <p className="ai-processing" role="status">{t(session.retry?.generationMode === 'thinking' ? 'Thinking on this device…' : 'Preparing local response…')}</p>}
    {result && <div className="ai-result" aria-busy={session.busy}>
      {session.response && <strong>{aiModelLabel(session.response.model, ai.models.find((entry) => entry.id === session.response?.model)?.title)}</strong>}
      {session.response?.generation?.mode === 'thinking' && <p className="ai-processing">{t('Thinking')}</p>}
      {session.response?.routingReason && <p className="ai-processing">{t(session.response.routingReason)}</p>}
      {session.response?.inferenceBackend?.effective === 'vulkan' && <p className="ai-processing">
        {t('Vulkan · {layers} GPU layers', { layers: session.response.inferenceBackend.offloadedLayers })}</p>}
      {session.response?.inferenceBackend?.fallback && <p className="ai-processing">{t('Vulkan unavailable for this run. CPU used.')}</p>}
      {session.response?.pageTranslation && <p className="ai-processing" data-page-translation={session.response.pageTranslation.language}>
        {t('Local translation into {language}', { language: localeNames[session.response.pageTranslation.language] })} · <bdi>{session.response.pageTranslation.sourceTitle}</bdi>
        {session.response.pageTranslation.truncated && <> · {t('Excerpt limited to the start of the article')}</>}
      </p>}
      <div className="ai-result-text">{result}</div>
      {!session.busy && <div className="button-row">
        <Button onClick={() => { setCopied(false); void navigator.clipboard.writeText(result).then(() => setCopied(true), () => setCopied(false)); }}>{t(copied ? 'Copied' : 'Copy response')}</Button>
        <Button onClick={() => { setCopied(false); session.reset(); }}>{t('Clear conversation')}</Button>
      </div>}
    </div>}
    {session.response?.research && <section className="ai-result ai-sources" aria-label={t('Sources')}>
      <h3>{t('Sources')}</h3>
      {session.response.research.issues.map((issue, index) => <p className="muted" key={`${index}-${issue}`} role="status">{t(issue)}</p>)}
      {session.response.research.sources.some(source => source.crawledAt) && <p className="muted">{t('A recent crawl can contain an older page.')}</p>}
      <ol>{session.response.research.sources.map((source) => <li key={source.id}>
        <Button onClick={() => void dispatch({ type: 'navigate', input: source.url, newTab: true })}><bdi>{source.id}</bdi> · <bdi>{source.title}</bdi></Button>
        <span className="muted">{t(researchProviderLabels[source.provider])} · {t(source.status === 'read' ? 'Read excerpt' : source.status === 'metadata' ? 'Metadata or abstract' : 'Source inaccessible')} · {t('Retrieved {date}', { date: new Date(source.retrievedAt).toLocaleDateString(language) })}</span>
        {source.publishedAt && <time className="muted" dateTime={source.publishedAt} data-research-date="published">
          {t('Published {date}', { date: new Date(source.publishedAt).toLocaleDateString(language, { timeZone: 'UTC' }) })}
        </time>}
        {source.crawledAt && <time className="muted" dateTime={source.crawledAt} data-research-date="crawled">
          {t('Crawled {date}', { date: new Date(source.crawledAt).toLocaleDateString(language, { timeZone: 'UTC' }) })}
        </time>}
        <span className="muted ai-source-address" dir="ltr">{source.url}</span>
      </li>)}</ol>
    </section>}
    {session.response?.suggestion && !session.response.suggestionApplied && <div className="ai-suggestion">
      <p>{t('Proposed browser action')}</p><strong>{session.response.suggestion}</strong>
      <Button className="primary" onClick={() => void session.apply()}>{t('Apply action')}</Button>
    </div>}
    {!session.busy && session.status?.error && <div className="button-row">
      {session.retry && !session.retry.context && <Button onClick={() => { const prior = session.retry; if (prior) void session.run(surface, prior); }}>{t('Retry response')}</Button>}
      <ContextHelp dispatch={dispatch} topic={session.response?.research || session.retry?.web ? 'web-offline' : 'model-no-answer'} />
    </div>}
    {session.status && <p role={session.status.error ? 'alert' : 'status'} className={session.status.error ? 'warning-text' : 'ai-processing'}>{session.status.localized ? session.status.message : t(session.status.message)}</p>}
  </section>;
}

export function AiSidebar({ state, dispatch, openAiSettings, onClose }: { state: Snapshot; dispatch: Dispatch; openAiSettings: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    heading.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <aside className="ai-sidebar" aria-labelledby="ai-sidebar-title" onKeyDown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header className="ai-sidebar-header"><h2 tabIndex={-1} ref={heading} id="ai-sidebar-title"><Icon name="orbital" size={18} />{t('Sapifortis AI')}</h2><IconButton icon="close" label="Close AI sidebar" onClick={onClose} /></header>
    <OfflineTranslationTool state={state} dispatch={dispatch} />
    <AiComposer state={state} dispatch={dispatch} surface="sidebar" openAiSettings={openAiSettings} />
  </aside>;
}

const modelStates: Record<AiRuntimeModel['state'], string> = {
  unavailable: 'Unavailable', 'not-installed': 'Not installed', queued: 'Queued', downloading: 'Downloading', paused: 'Paused', verifying: 'Verifying', installing: 'Installing',
  installed: 'Installed', loading: 'Loading…', active: 'Active', running: 'Running', unloading: 'Unloading…', 'update-available': 'Update available', incompatible: 'Incompatible', corrupted: 'Corrupted', failed: 'Failed', removing: 'Removing',
};

function ModelDownloadActions({ model, dispatch }: { model: AiRuntimeModel; dispatch: Dispatch }) {
  const { t } = useI18n();
  const act = (operation: 'install' | 'repair' | 'cancel') => void dispatch({ type: 'ai:model', id: model.id, operation });
  if (['not-installed', 'failed', 'paused'].includes(model.state)) {
    return <Button icon="download" onClick={() => act('install')}>{t(model.state === 'not-installed' ? 'Download model' : 'Retry download')}</Button>;
  }
  if (model.state === 'corrupted' && !model.id.startsWith('local-')) return <Button icon="reload" onClick={() => act('repair')}>{t('Repair model')}</Button>;
  if (ongoing(model)) return <Button onClick={() => act('cancel')}>{t('Cancel download')}</Button>;
  return null;
}

function AiModelChooser({ ai, task, model, dispatch, onClose }: {
  ai: AiSnapshot; task: AiTask; model: AiModelChoice; dispatch: Dispatch; onClose: () => void;
}) {
  const { t, language } = useI18n();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  async function select(preferred: AiModelChoice) {
    if (ai.preferred === preferred || (await dispatch({ type: 'ai:settings', patch: { preferred } })).ok) onClose();
  }

  return <section className="ai-compose ai-model-chooser" aria-labelledby={headingId} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header className="ai-compose-options">
      <h3 ref={heading} tabIndex={-1} id={headingId}>{t('Choose AI model')}</h3>
      <Button onClick={onClose}>{t('Back to AI')}</Button>
    </header>
    <p className="ai-processing">{t(aiTaskLabels[task])}</p>
    <div className="record ai-model">
      <div className="record-details"><strong>{t('Automatic')}</strong><span className="muted">{t('Use the best available model for this task.')}</span></div>
      <Button aria-pressed={model === 'auto'} className={model === 'auto' ? 'primary' : ''} onClick={() => void select('auto')}>{t('Use automatic model selection')}</Button>
    </div>
    {ai.models.map((entry) => {
      const supported = supports(entry, task);
      const name = aiModelLabel(entry.id, entry.title);
      return <article className="record ai-model" key={entry.id} aria-label={name}>
        <div className="record-details">
          <strong>{name}</strong>
          <span className="muted">{t(modelStates[entry.state])}{entry.sizeBytes > 0 && ` · ${modelSize(entry.sizeBytes, language)}`}</span>
          {entry.id === 'ultra' && <span className="muted">{t(ultraModelNote)}</span>}
          {!supported && <span className="muted">{t('Unavailable for this task')}</span>}
          {!!entry.sizeBytes && entry.state === 'downloading' && <progress aria-label={t('Download progress')} max={entry.sizeBytes} value={entry.receivedBytes ?? 0} />}
          {entry.error && <span className="warning-text" role="status">{t(entry.error)}</span>}
        </div>
        {supported && (ready(entry)
          ? <Button aria-pressed={model === entry.id} className={model === entry.id ? 'primary' : ''} onClick={() => void select(entry.id)}>{t('Use {model}', { model: name })}</Button>
          : <ModelDownloadActions model={entry} dispatch={dispatch} />)}
      </article>;
    })}
  </section>;
}

function ModelDetails({ model, dispatch }: { model: AiRuntimeModel & Partial<ModelArtifactInfo> & { transferRoute?: AssetTransferRoute }; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const number = new Intl.NumberFormat(language);
  const route = model.transferRoute === 'chromium-single-stream' ? 'Chromium single-stream transfer' : 'System single-stream transfer';
  return <details>
    <summary>{t('Model details')}</summary>
    <dl className="revision-details">
      {model.repository && <><dt>{t('Publisher repository')}</dt><dd dir="ltr">{model.repository}</dd></>}
      {model.revision && <><dt>{t('Revision')}</dt><dd className="ai-revision" dir="ltr">{model.revision}</dd></>}
      {model.file && <><dt>{t('File')}</dt><dd dir="ltr">{model.file}</dd></>}
      {model.architecture && <><dt>{t('Architecture')}</dt><dd dir="ltr">{model.architecture}</dd></>}
      {model.parameterCount && <><dt>{t('Parameters')}</dt><dd>{number.format(model.parameterCount)}</dd></>}
      {model.sha256 && <><dt>{t(model.integrity === 'publisher-sha256' ? 'Publisher SHA-256' : 'Local SHA-256 fingerprint')}</dt><dd className="ai-revision" dir="ltr">{model.sha256}</dd></>}
      {model.defaultContext && <><dt>{t('Default context')}</dt><dd>{t('{tokens} tokens', { tokens: number.format(model.defaultContext) })}</dd></>}
      {model.transferRoute && <><dt>{t('Transfer route')}</dt><dd>{t(route)}</dd></>}
    </dl>
    {model.termsUrl && <Button onClick={() => void dispatch({ type: 'navigate', input: model.termsUrl!, newTab: true })}>{t('Read model terms')}</Button>}
  </details>;
}

export function AiModels({ ai, dispatch, filter = () => true, modelHub = false }: { ai: AiSnapshot; dispatch: Dispatch; filter?: (model: AiRuntimeModel) => boolean; modelHub?: boolean }) {
  const { t, language } = useI18n();
  const visible = ai.models.filter(filter);
  return <section className="section" aria-labelledby="ai-models-heading">
    <h2 id="ai-models-heading" tabIndex={-1}>{t('AI models')}</h2>
    {!visible.length && <p className="muted" role="status">{t('No matching models')}</p>}
    {visible.map((model) => <article className="record ai-model" key={model.id}>
      <div className="record-details">
        <strong>{aiModelLabel(model.id, model.title)}</strong>
        <span>{model.upstream ?? model.title}{model.quantization && ` · ${model.quantization}`}</span>
        <span className="muted">{t(modelStates[model.state])}{model.sizeBytes > 0 && ` · ${modelSize(model.sizeBytes, language)}`}{model.license && ` · ${model.license}`}</span>
        {model.id === 'ultra' && <span className="muted">{t(ultraModelNote)}</span>}
        {!!model.sizeBytes && model.state === 'downloading' && <progress aria-label={t('Download progress')} max={model.sizeBytes} value={model.receivedBytes ?? 0} />}
        {model.error && <span className="warning-text" role="status">{t(model.error)}</span>}
        <ModelDetails model={model} dispatch={dispatch} />
      </div>
      <div className="button-row">
        <ModelDownloadActions model={model} dispatch={dispatch} />
        {modelHub && (model.state === 'failed' || model.state === 'corrupted') && <ContextHelp dispatch={dispatch} topic="model-no-answer" />}
        {modelHub && ready(model) && model.id.startsWith('community-') && <Button onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'check-update' })}>{t('Check for model update')}</Button>}
        {model.state === 'update-available' && <Button onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'update' })}>{t('Update model')}</Button>}
        {ready(model) && ai.preferred !== model.id && <Button onClick={() => void dispatch({ type: 'ai:settings', patch: { preferred: model.id } })}>{t('Set default model')}</Button>}
        {model.state === 'installed' && ai.enabled && <Button onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'load' })}>{t('Load model')}</Button>}
        {(model.state === 'active' || model.state === 'running') && <Button onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'unload' })}>{t('Unload model')}</Button>}
        {ready(model) && <Button onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'verify' })}>{t('Verify integrity')}</Button>}
        {(ready(model) || model.state === 'corrupted') && <Button icon="trash" onClick={() => void dispatch({ type: 'ai:model', id: model.id, operation: 'remove' })}>{t('Remove model')}</Button>}
      </div>
    </article>)}
  </section>;
}

export function AiComponents({ ai, dispatch }: { ai: AiSnapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  return <section className="section" aria-labelledby="ai-components-heading">
    <h2 id="ai-components-heading" tabIndex={-1}>{t('AI components')}</h2>
    {aiTasks.map((task) => <article className="record" key={task}>
      <div className="record-details"><strong>{t(aiTaskLabels[task])}</strong><span>{t(taskDescriptions[task])}</span><span className="muted">{aiTaskModels[task].filter((id) => Object.hasOwn(aiModelNames, id)).map((id) => aiModelLabel(id)).join(' / ')} · {t(ai.models.some((model) => supports(model, task) && ready(model)) ? 'Compatible model installed' : 'No compatible model installed')}</span></div>
      <label className="toggle"><input type="checkbox" checked={ai.components[task]} onChange={(event) => void dispatch({ type: 'ai:component', task, enabled: event.target.checked })} />{t('Enabled')} <span className="visually-hidden">{t(aiTaskLabels[task])}</span></label>
    </article>)}
  </section>;
}

export function AiOnboarding({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { language, t } = useI18n();
  const ai = state.ai;
  const [selected, setSelected] = useState<AiModelId[]>([]);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (!ai || ai.onboarded || state.private) return null;
  const enabled = ai.enabled;
  const displayLocale = state.languages?.displayLocale ?? state.settings.displayLocale;
  const suggestedLocale = state.languages?.suggestedLocale;
  const official = ai.models.filter((item): item is AiRuntimeModel & { id: AiModelId } =>
    item.id !== 'ultra' && (aiModelIds as readonly string[]).includes(item.id));
  const downloadSize = official.filter((item) => selected.includes(item.id)).reduce((sum, model) => sum + model.sizeBytes, 0);

  async function complete(download: boolean) {
    setBusy(true);
    const result = await dispatch({ type: 'ai:settings', patch: { enabled: download || enabled, onboarded: true } });
    setBusy(false);
    if (result.ok && download) for (const id of selected) await dispatch({ type: 'ai:model', id, operation: 'install' });
  }

  return <section className="ai-onboarding stack" aria-label={t('Sapifortis setup')}>
    <h3>{t('Welcome to Sapifortis {version}', { version: `v${state.version}` })}</h3>
    <div className="button-row">
      <Button className="primary" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>{t(expanded ? 'Hide setup' : 'Set up Sapifortis')}</Button>
      <Button disabled={busy} onClick={() => void complete(false)}>{t('Continue without AI')}</Button>
    </div>
    {expanded && <>
    <label className="field">{t('Choose your language')}<select value={displayLocale} onChange={(event) => void dispatch({ type: 'language:select', locale: event.target.value as DisplayLocale })}>
      {coreDisplayLocales.map((id) => <option key={id} lang={id} value={id}>{localeNames[id]}</option>)}
      {state.languages?.packs.filter((pack) => pack.source !== 'core' && pack.verified).map((pack) => <option key={pack.id} lang={pack.id} value={pack.id}>{localeNames[pack.id]}</option>)}
    </select></label>
    <div className="button-row">
      {suggestedLocale && suggestedLocale !== displayLocale && <Button onClick={() => void dispatch({ type: 'language:select', locale: suggestedLocale })}>
        {t('Use {language} (Windows preference)', { language: localeNames[suggestedLocale] })}
      </Button>}
      <Button onClick={() => void dispatch({ type: 'panel', panel: 'languages' })}>{t('Optional language packs')}</Button>
    </div>
    <h4>{t('Choose your local intelligence')}</h4>
    {official.map((model) => <label className="toggle ai-onboarding-model" key={model.id}>
      <input type="checkbox" disabled={busy || model.state !== 'not-installed' || !model.sizeBytes} checked={selected.includes(model.id)} onChange={(event) => setSelected((items) => event.target.checked ? [...items, model.id] : items.filter((id) => id !== model.id))} />
      <span><strong>{aiModelLabel(model.id)}</strong><span className="muted">{model.upstream ?? model.title}{model.sizeBytes > 0 && ` · ${modelSize(model.sizeBytes, language)}`}{model.license && ` · ${model.license}`}</span></span>
    </label>)}
    {downloadSize > 0 && <p role="status">{t('Selected download size {size}', { size: modelSize(downloadSize, language) })}</p>}
    {state.research && <label className="field">{t('Internet access')}<select value={state.research.mode} onChange={(event) => void dispatch({ type: 'ai:researchSettings', patch: { mode: event.target.value as ResearchPreferences['mode'] } })}>
      {researchModes.filter((mode) => mode !== 'automatic' || state.research?.mode === 'automatic').map((mode) => <option key={mode} value={mode}>{t(researchModeLabels[mode])}</option>)}
    </select></label>}
    <div className="button-row">
      <Button className="primary" icon="download" disabled={busy || !selected.length} onClick={() => void complete(true)}>{t('Download selected models and continue')}</Button>
      <Button disabled={busy} onClick={() => void complete(false)}>{t('Configure later')}</Button>
      <Button onClick={() => void dispatch({ type: 'panel', panel: 'ai-models' })}>{t('Explore more models')}</Button>
    </div>
    </>}
  </section>;
}

export function AiSettings({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const ai = state.ai;
  if (!ai) return null;
  const change = (patch: Parameters<typeof dispatch>[0] & { type: 'ai:settings' }) => void dispatch(patch);
  return <>
    <section className="section" aria-labelledby="ai-settings">
      <h2 id="ai-settings" tabIndex={-1}>{t('AI settings')}</h2>
      <p className="muted">{t('Sapifortis runs installed models locally. Web research sends only the search query when you allow it.')}</p>
      {!ai.onboarded && !ai.enabled && <AiOnboarding state={state} dispatch={dispatch} />}
      <label className="toggle"><input type="checkbox" checked={ai.enabled} onChange={(event) => change({ type: 'ai:settings', patch: { enabled: event.target.checked, onboarded: true } })} />{t('Enable Sapifortis AI')}</label>
      <p className="muted" role="status">{t(!ai.enabled ? 'AI is off' : !ai.runtimeAvailable ? 'Local AI runtime unavailable' : !ai.allowed ? 'AI is temporarily unavailable' : 'Local AI enabled')}</p>
      <div className="form-row">
        <ModelPicker ai={ai} dispatch={dispatch} />
        <label>{t('Model selection')}<select value={ai.routingMode} onChange={(event) => change({ type: 'ai:settings', patch: { routingMode: event.target.value as AiSnapshot['routingMode'] } })}>{aiRoutingModes.map((mode) => <option key={mode} value={mode}>{t(routingLabels[mode])}</option>)}</select></label>
        <label>{t('AI response language')}<select value={ai.responseLanguage} onChange={(event) => change({ type: 'ai:settings', patch: { responseLanguage: event.target.value as AiSnapshot['responseLanguage'] } })}><option value="auto">{t('Match input language')}</option>{displayLocales.map((locale) => <option key={locale} lang={locale} value={locale}>{localeNames[locale]}</option>)}</select></label>
      </div>
      {ai.vulkanBundlePresent && <div className="form-row">
        <label>{t('Inference device for Pro and Ultra')}<select value={ai.preferredBackend} onChange={event =>
          change({ type: 'ai:settings', patch: { preferredBackend: event.target.value === 'vulkan' ? 'vulkan' : 'cpu' } })}>
          <option value="cpu">CPU</option><option value="vulkan">Vulkan</option>
        </select></label>
      </div>}
      <div className="button-row"><Button onClick={() => void dispatch({ type: 'panel', panel: 'ai-models' })}>{t('Model Hub')}</Button><Button onClick={() => void dispatch({ type: 'panel', panel: 'languages' })}>{t('Language Manager')}</Button></div>
    </section>
    {state.research && <ResearchSettings preferences={state.research} braveReady={Boolean(state.researchBraveReady)} dispatch={dispatch} />}
    <section className="section" aria-labelledby="ai-privacy-heading">
      <h2 id="ai-privacy-heading">{t('AI privacy')}</h2>
      <p className="muted">{t('Private windows keep AI disabled. Conversations and consulted sources stay in the current session.')}</p>
      <p className="muted">{t('Tasks that use page text, bookmarks, or history ask for access before each request.')}</p>
    </section>
    <AiModels ai={ai} dispatch={dispatch} />
    <AiComponents ai={ai} dispatch={dispatch} />
  </>;
}

function BraveSearchKey({ ready, dispatch }: { ready: boolean; dispatch: Dispatch }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const keyHelp = useId();
  async function setKey(key: string | null) {
    setBusy(true);
    try { await dispatch({ type: 'ai:braveKey', key }); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!input.current || busy) return;
    const key = input.current.value.trim();
    input.current.value = '';
    if (key) void setKey(key);
  }
  return <div className="stack">
    <p id={keyHelp} className="muted">{t('The Brave Search API key is kept in memory for this profile until Sapifortis closes.')}</p>
    <p className="muted">{t('Brave renews free credits monthly. Check your credits in the dashboard and keep the prepaid balance at $0 and auto-reload off to avoid paid usage.')}</p>
    <form className="form-row" onSubmit={submit}>
      <label>{t('Brave Search API key')}<input ref={input} type="password" dir="ltr" autoComplete="off" spellCheck={false}
        maxLength={braveSearchKeyMaxLength} aria-describedby={keyHelp} disabled={busy} required /></label>
      <Button type="submit" disabled={busy}>{t('Use key for this session')}</Button>
      {ready && <Button disabled={busy} onClick={() => void setKey(null)}>{t('Clear session key')}</Button>}
    </form>
    <div className="button-row">
      <p className="muted" role="status">{ready ? t('Brave Search API key set for this session') : t('Add a Brave Search API key in AI settings for this profile')}</p>
      <Button onClick={() => void dispatch({ type: 'navigate', input: braveSearchDashboard, newTab: true })}>{t('Open Brave Search API dashboard')}</Button>
    </div>
  </div>;
}

function ResearchSettings({ preferences, braveReady, dispatch }: { preferences: ResearchPreferences; braveReady: boolean; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [provider, setProvider] = useState(preferences.provider);
  const [endpoint, setEndpoint] = useState(preferences.endpoint ?? '');
  const [providerSaving, setProviderSaving] = useState(false);
  const current = useRef(preferences);
  current.current = preferences;
  const endpointHelp = useId();
  const change = (patch: Partial<ResearchPreferences>) => void dispatch({ type: 'ai:researchSettings', patch });
  useEffect(() => { setProvider(preferences.provider); setEndpoint(preferences.endpoint ?? ''); }, [preferences.endpoint, preferences.provider]);
  const custom = provider === 'searxng' || provider === 'rss';
  const url = researchEndpoint(endpoint.trim());
  const endpointReady = Boolean(url && (provider !== 'searxng' || new URL(url).pathname.endsWith('/search')));
  async function saveProvider(next: ResearchPreferences['provider'], customEndpoint?: string) {
    setProviderSaving(true);
    try {
      const result = await dispatch({ type: 'ai:researchSettings', patch: { provider: next, ...(customEndpoint ? { endpoint: customEndpoint } : {}) } });
      if (!result.ok && !customEndpoint) {
        setProvider(current.current.provider);
        setEndpoint(current.current.endpoint ?? '');
      }
    } finally { setProviderSaving(false); }
  }
  function chooseProvider(next: ResearchPreferences['provider']) {
    setProvider(next);
    if (next === 'searxng' || next === 'rss') setEndpoint(next === preferences.provider ? preferences.endpoint ?? '' : '');
    else void saveProvider(next);
  }
  return <section className="section stack" aria-labelledby="ai-internet-heading">
    <h2 id="ai-internet-heading" tabIndex={-1}>{t('Internet access')}</h2>
    <div className="form-row">
      <label>{t('AI web permission')}<select value={preferences.mode} onChange={(event) => change({ mode: event.target.value as ResearchPreferences['mode'] })}>
        {researchModes.map((mode) => <option key={mode} value={mode}>{t(researchModeLabels[mode])}</option>)}
      </select></label>
      <label>{t('Research provider')}<select value={provider} disabled={providerSaving} onChange={(event) => chooseProvider(event.target.value as ResearchPreferences['provider'])}>
        {researchProviders.map((provider) => <option key={provider} value={provider}>{t(researchProviderLabels[provider])}</option>)}
      </select></label>
      <AiNumberInput label="Maximum sources" value={preferences.maxSources} min={1} max={20} update={(maxSources) => change({ maxSources })} />
      <AiNumberInput label="Maximum requests" value={preferences.maxRequests} min={1} max={5} update={(maxRequests) => change({ maxRequests })} />
    </div>
    <p className="muted" role="status">{t('Current provider: {provider}', { provider: t(researchProviderLabels[preferences.provider]) })}</p>
    {custom && provider !== preferences.provider && <p className="muted">{t('Draft provider: {provider}', { provider: t(researchProviderLabels[provider]) })}</p>}
    {custom && <form className="form-row" onSubmit={(event) => { event.preventDefault(); if (url && endpointReady && !providerSaving) void saveProvider(provider, url); }}>
      <label>{t('Approved HTTPS endpoint')}<input type="url" dir="ltr" value={endpoint} maxLength={512} disabled={providerSaving} aria-describedby={endpointHelp}
        aria-invalid={Boolean(endpoint.trim()) && !endpointReady} placeholder={provider === 'searxng' ? 'https://search.example.org/search' : 'https://example.org/feed.xml'}
        onChange={(event) => setEndpoint(event.target.value)} /></label>
      <Button type="submit" disabled={providerSaving || !endpointReady || (provider === preferences.provider && url === preferences.endpoint)}>{t('Save')}</Button>
    </form>}
    {custom && <p id={endpointHelp} className="muted">{provider === 'searxng'
      ? t('To save SearXNG, enter the HTTPS /search address of an instance that lets you send automated JSON queries.')
      : t('To save this provider, enter the HTTPS address of an RSS or Atom feed.')}</p>}
    {provider === 'freeserp' && <p className="muted">{t('FreeSerp Global needs no account or API key.')} {t('A recent crawl can contain an older page.')}</p>}
    {preferences.provider === 'brave' && <BraveSearchKey ready={braveReady} dispatch={dispatch} />}
    {provider === 'purili' && <p className="muted">{t('Purili requires no account or API key and is for personal, noncommercial use.')}</p>}
    {provider === 'rss' && <p className="muted">{t('Sapifortis filters feed entries locally. If the feed is unavailable, fallback research may send your query to Wikipedia.')}</p>}
    <p className="muted">{t('Web research can share the search query with your selected source and the fallback provider.')}</p>
    <div className="button-row"><ContextHelp dispatch={dispatch} topic={preferences.mode === 'offline' ? 'web-offline' : 'ai-web-search'} /></div>
  </section>;
}

function AiNumberInput({ label, value, min, max, update }: { label: string; value: number; min: number; max: number; update: (value: number) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  return <label>{t(label)}<input type="number" min={min} max={max} step={1} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={() => {
    const parsed = Number(draft);
    if (!draft || !Number.isInteger(parsed) || parsed < min || parsed > max) { setDraft(String(value)); return; }
    if (parsed !== value) update(parsed);
  }} /></label>;
}
