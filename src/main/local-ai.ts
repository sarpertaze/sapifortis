import { randomUUID } from 'node:crypto';
import { dialog } from 'electron';
import type { Action, ActionResult } from '../shared/contracts';
import { channels } from '../shared/contracts';
import type { AiArtifactModelId, AiRuntimeEvent, AiSettingsPatch, AiSnapshot, AiTask, AiVisionSelectionKind } from '../shared/ai';
import { aiLimits, supportsResearchDepth } from '../shared/ai';
import type { ConsentModelOperation, ModelConsent } from '../shared/model-hub';
import type { ResearchReport } from '../shared/research';
import { LocalAiEngine } from './ai/engine';
import { aiRuntimeMessages } from './ai/runtime-messages';
import { readVisionPng } from './ai/vision';
import { AssetError } from './asset-transfer';
import { aiIdleMs, aiMayRun, browserControlHelp, nanoHelpMessages, nanoHelpProposal, parseAiProposal, resolveAiRoute, type AiProposal } from './ai-policy';
import { extractReader } from './document-reader';
import { pageTranslationInput } from './page-translation';
import { researchOutput, researchSourceResponse } from './research/gateway';
import { validateAiPreferences } from './vault-schema';
import type { Desktop } from './desktop';
import type { BrowserWindowController } from './window';

type LongAiAction = Extract<Action, { type: 'ai:run' | 'ai:cancel' | 'ai:model' }>;
type ModelAction = Extract<LongAiAction, { type: 'ai:model' }>;
type RunAction = Extract<Action, { type: 'ai:run' }>;

type Request = {
  window: BrowserWindowController;
  owner: string;
  id: string;
  model: AiArtifactModelId;
  task: AiTask;
  research: boolean;
  current: () => boolean;
  cancelled: boolean;
  abort: AbortController;
};

const needsBrowserData = new Set<AiTask>(['summary', 'tabs', 'history', 'memory', 'bookmarks']);
const structuredTasks = new Set<AiTask>(['control', 'tabs']);
const success: ActionResult = { ok: true };

export class BrowserAi {
  private readonly engine: LocalAiEngine;
  private active?: Request;
  private pendingLoad?: { window: BrowserWindowController; owner: string; current: () => boolean };
  private confirmingNativeModelOperation = false;
  private readonly proposals = new Map<BrowserWindowController, { request: Request; proposal: AiProposal; expires: number }>();
  private readonly previousModel = new WeakMap<BrowserWindowController, { currentScope: () => boolean; id: AiArtifactModelId }>();
  private readonly modelConsents = new WeakMap<BrowserWindowController, { offer: ModelConsent; current: () => boolean; expires: number }>();
  private readonly modelUpdateChecks = new WeakMap<BrowserWindowController, { current: () => boolean; abort: AbortController }>();
  private readonly visionSelections = new Map<BrowserWindowController, { kind: AiVisionSelectionKind; current: () => boolean; abort: AbortController }>();
  private readonly visionAttachments = new Map<BrowserWindowController, { token: string; image: Buffer; current: () => boolean; timer: NodeJS.Timeout }>();

  constructor(private readonly desktop: Desktop, modelsDir: string, workerPath: string,
    modelOptions?: ConstructorParameters<typeof LocalAiEngine>[0]['modelOptions']) {
    this.engine = new LocalAiEngine({ modelsDir, workerPath, modelOptions, onChange: () => desktop.publish() });
  }

  get modelStore() { return this.engine.modelStore; }

  initialize(): void {
    void this.engine.initialize({ scanModels: this.desktop.data.ai.enabled }).catch(() => undefined);
  }

  snapshot(window: BrowserWindowController): AiSnapshot | null {
    if (window.private) return null;
    const settings = this.desktop.data.ai;
    return { ...settings, ...this.engine.status(), allowed: this.allowed() };
  }

  private allowed(): boolean {
    const { memory, data } = this.desktop;
    return aiMayRun(data.settings.memoryMode, memory.summary.pressure === 'low', data.ai);
  }

  private messages() {
    const locale = this.desktop.effectiveDisplayLocale;
    return aiRuntimeMessages(locale, this.desktop.languages.dictionary(locale));
  }

  async attachVision(window: BrowserWindowController, kind: AiVisionSelectionKind, file: string): Promise<ActionResult> {
    const state = this.snapshot(window);
    const { profile, workspaceId, panel } = window;
    const current = () => !window.private && !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized() &&
      window.profile === profile && window.workspaceId === workspaceId && window.panel === panel && this.desktop.data.ai.enabled;
    if (!state?.enabled || !state.vision || !current() || (panel !== 'browse' && (kind !== 'projector' || panel !== 'ai-models')) ||
      (kind === 'image' && (!state.allowed || !state.components.assistant || !state.vision.projectorReady))) return window.failure('aiUnavailable');
    if (this.active || this.pendingLoad || this.visionSelections.has(window) ||
      (kind === 'projector' && [...this.visionSelections.values()].some(selection => selection.kind === 'projector'))) return window.failure('aiBusy');
    if (kind === 'image') this.detachVision(window);
    const selection = { kind, current, abort: new AbortController() };
    this.visionSelections.set(window, selection);
    try {
      if (kind === 'projector') {
        await this.engine.importVisionProjector(file, selection.abort.signal);
        return current() ? success : window.failure('aiStopped');
      }
      const { image, name } = await readVisionPng(file, selection.abort.signal);
      if (!current() || selection.abort.signal.aborted) {
        image.fill(0);
        return window.failure('aiStopped');
      }
      const token = randomUUID();
      const timer = setTimeout(() => this.detachVision(window), 120_000);
      timer.unref();
      this.visionAttachments.set(window, { token, image, current, timer });
      return { ok: true, visionAttachment: { token, name } };
    } catch {
      if (!current() || selection.abort.signal.aborted) return window.failure('aiStopped');
      const message = kind === 'image' ? this.messages().invalidImage : this.messages().invalidProjector;
      return { ok: false, message };
    } finally {
      if (this.visionSelections.get(window) === selection) this.visionSelections.delete(window);
    }
  }

  detachVision(window: BrowserWindowController): ActionResult {
    const selection = this.visionSelections.get(window);
    if (selection?.kind === 'image') selection.abort.abort();
    const attachment = this.visionAttachments.get(window);
    if (attachment) {
      clearTimeout(attachment.timer);
      attachment.image.fill(0);
      this.visionAttachments.delete(window);
    }
    return success;
  }

  configure(window: BrowserWindowController, patch: AiSettingsPatch): ActionResult {
    if (window.private) return window.failure('aiUnavailable');
    const before = this.desktop.data.ai;
    if (patch.preferred && patch.preferred !== 'auto' && patch.preferred !== before.preferred &&
        !this.modelStore.artifact(patch.preferred)) return window.failure('aiModelMissing');
    const next = validateAiPreferences({ ...before, ...patch });
    this.desktop.data.ai = next;
    if (!next.enabled) {
      this.stop();
    } else if (!before.enabled) this.initialize();
    else if (!this.allowed() || next.threads !== before.threads || next.context !== before.context ||
      next.followProfile !== before.followProfile || next.idleSeconds !== before.idleSeconds ||
      next.preferred !== before.preferred || next.routingMode !== before.routingMode || next.preferredBackend !== before.preferredBackend) this.stop();
    this.desktop.scheduleSave();
    this.desktop.publish();
    return success;
  }

  component(window: BrowserWindowController, task: AiTask, enabled: boolean): ActionResult {
    if (window.private) return window.failure('aiUnavailable');
    const settings = this.desktop.data.ai;
    this.desktop.data.ai = { ...settings, components: { ...settings.components, [task]: enabled } };
    if (!enabled) {
      if (this.active?.task === task || (task === 'research' && this.active?.research)) this.cancelActive();
      for (const [owner, proposal] of this.proposals) if (proposal.request.task === task) this.proposals.delete(owner);
    }
    this.desktop.scheduleSave();
    this.desktop.publish();
    return success;
  }

  async longAction(window: BrowserWindowController, action: LongAiAction): Promise<ActionResult> {
    if (window.private) return window.failure('aiUnavailable');
    try {
      if (action.type === 'ai:run') return await this.run(window, action);
      if (action.type === 'ai:cancel') {
        if (this.active?.window !== window || this.active.id !== action.requestId) return window.failure('invalidAction');
        this.cancelActive();
        return success;
      }
      if (action.operation === 'decline-consent') {
        const pending = this.modelConsents.get(window);
        if (pending && pending.offer.token === action.consent && pending.offer.id === action.id) this.modelConsents.delete(window);
      } else if (action.operation === 'check-update') return await this.checkModelUpdate(window, action.id);
      else if (action.operation === 'cancel') this.engine.cancelDownload(action.id);
      else if (action.operation === 'unload') {
        if (this.active?.model === action.id) this.cancelActive();
        this.proposals.clear();
        await this.engine.unload(action.id);
      } else if (action.operation === 'load') {
        if (!this.allowed()) return window.failure('aiUnavailable');
        if (this.active || this.pendingLoad) return window.failure('aiBusy');
        const state = this.desktop.data.ai;
        const { profile, workspaceId } = window;
        const current = () => !window.win.isDestroyed() && !window.private && window.profile === profile && window.workspaceId === workspaceId;
        const pending = { window, current, owner: randomUUID() };
        this.pendingLoad = pending;
        try {
          await this.engine.load(action.id, { context: state.followProfile ? undefined : state.context,
            threads: state.threads, preferredBackend: state.preferredBackend }, pending.owner);
          if (!current()) {
            await this.engine.unload(action.id);
            return window.failure('aiStopped');
          }
        } finally { if (this.pendingLoad === pending) this.pendingLoad = undefined; }
      } else if (action.operation === 'verify') await this.engine.verify(action.id);
      else return await this.modelStorageAction(window, action, action.operation);
      return success;
    } catch (error) {
      if (error instanceof AssetError) return { ok: false, message: error.message };
      return this.failure(window, error);
    }
  }

  private hubScope(window: BrowserWindowController): () => boolean {
    const { profile, workspaceId } = window;
    return () => !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized() &&
      !window.private && window.panel === 'ai-models' && window.profile === profile && window.workspaceId === workspaceId;
  }

  private async checkModelUpdate(window: BrowserWindowController, id: AiArtifactModelId): Promise<ActionResult> {
    const current = this.hubScope(window);
    if (!current()) return window.failure('invalidAction');
    if (this.modelUpdateChecks.has(window)) return window.failure('aiBusy');
    const abort = new AbortController();
    this.modelUpdateChecks.set(window, { current, abort });
    try {
      const modelUpdate = await this.modelStore.checkForUpdate(id, abort.signal);
      return current() ? { ok: true, modelUpdate } : window.failure('viewChanged');
    } finally { this.modelUpdateChecks.delete(window); }
  }

  private async modelStorageAction(window: BrowserWindowController, action: ModelAction, operation: ConsentModelOperation): Promise<ActionResult> {
    const model = this.modelStore.artifact(action.id);
    if (!model) return window.failure('aiModelMissing');
    const artifact = operation === 'update' ? this.modelStore.pendingUpdate(action.id)?.artifact : model;
    if (!artifact) return window.failure('invalidAction');
    const profile = window.profile;
    const modelCurrent = () => !window.win.isDestroyed() && !window.private && window.profile === profile &&
      this.modelStore.artifact(action.id)?.artifactId === model.artifactId &&
      (operation !== 'update' || this.modelStore.pendingUpdate(action.id)?.artifact.artifactId === artifact.artifactId);
    if (action.consent || window.panel === 'ai-models') {
      const hub = this.hubScope(window);
      if (!hub() || !modelCurrent()) return window.failure('invalidAction');
      if (!action.consent) {
        const offer: ModelConsent = { token: randomUUID(), id: action.id, operation, artifact };
        this.modelConsents.set(window, { offer, current: () => hub() && modelCurrent(), expires: performance.now() + 60_000 });
        return { ok: true, modelConsent: offer };
      }
      const grant = this.modelConsents.get(window);
      if (!grant || grant.offer.token !== action.consent || grant.offer.id !== action.id || grant.offer.operation !== operation) {
        return window.failure('invalidAction');
      }
      this.modelConsents.delete(window);
      if (grant.expires <= performance.now() || !grant.current()) return window.failure('aiStopped');
    } else if (operation === 'remove' || artifact.termsUrl) {
      if (this.confirmingNativeModelOperation) return window.failure('aiBusy');
      this.confirmingNativeModelOperation = true;
      try {
        const messages = this.messages();
        const result = await dialog.showMessageBox(window.win, {
          type: 'question', message: operation === 'remove' ? window.t('aiRemoveQuestion') : messages.termsQuestion,
          detail: operation === 'remove' ? artifact.title : `${artifact.title}\n${artifact.license}\n${artifact.termsUrl}`,
          buttons: [window.t('cancel'), operation === 'remove' ? window.t('remove') : messages.continue],
          defaultId: 0, cancelId: 0, noLink: true,
        });
        if (result.response !== 1 || !modelCurrent()) return window.failure('aiStopped');
      } finally { this.confirmingNativeModelOperation = false; }
    }
    if (operation === 'remove') {
      await this.engine.remove(action.id);
      this.replacePreferredModel(action.id, 'auto');
    } else if (operation === 'update') {
      const successor = await this.modelStore.stageUpdate(action.id, artifact.artifactId);
      await this.engine.install(successor);
      if (this.modelStore.completeUpdate(action.id, successor)) this.replacePreferredModel(action.id, successor);
    } else {
      await this.engine.install(action.id);
    }
    return success;
  }

  private replacePreferredModel(id: AiArtifactModelId, replacement: AiArtifactModelId | 'auto'): void {
    const ai = this.desktop.data.ai;
    if (ai.preferred !== id) return;
    this.desktop.data.ai = { ...ai, preferred: replacement };
    this.desktop.scheduleSave();
    this.desktop.publish();
  }

  private async run(window: BrowserWindowController, action: RunAction): Promise<ActionResult> {
    const state = this.snapshot(window);
    if (!state?.allowed || !state.runtimeAvailable || !state.components[action.task] || window.panel !== 'browse' ||
        !window.win.isVisible() || window.win.isMinimized()) return window.failure('aiUnavailable');
    if (this.active || this.pendingLoad) return window.failure('aiBusy');
    if (!action.pageTranslation && !action.prompt.trim()) return window.failure('invalidInput');
    if (this.desktop.research.requestContainsBraveKey(window, action)) return window.failure('aiBraveKeyInRequest');
    const messages = this.messages();
    if (needsBrowserData.has(action.task) && action.context !== true) return window.failure('aiConsent');
    if (action.pageTranslation && (action.task !== 'translation' || action.context !== true || action.prompt !== '' || action.web || action.conversation)) {
      return window.failure('aiConsent');
    }
    if (action.web && (!state.components.research || (action.task !== 'assistant' && action.task !== 'research'))) {
      return window.failure('aiConsent');
    }
    const needsResearch = action.web !== undefined || action.task === 'research';
    const effectiveTask = needsResearch ? 'research' : action.task;
    const generationMode = action.generationMode ?? 'fast';
    const thinking = generationMode === 'thinking';
    if (thinking && (action.model !== 'pro' || effectiveTask !== 'assistant' || action.context || action.pageTranslation || action.vision)) {
      return { ok: false, message: messages.thinkingUnavailable };
    }
    const researchDepth = action.web?.depth ?? 'quick';
    const selectedModel = state.routingMode === 'always' ? state.preferred : action.model;
    if (needsResearch && selectedModel && selectedModel !== 'auto' && !supportsResearchDepth(selectedModel, researchDepth)) {
      return window.failure('aiLightQuickOnly');
    }
    const previous = this.previousModel.get(window);
    const route = resolveAiRoute({ models: state.models, task: effectiveTask, preferred: state.preferred, researchDepth,
      routingMode: state.routingMode, requested: action.model, thinking,
      active: previous?.currentScope() ? previous.id : this.engine.residentModel });
    if (route.kind === 'denied') return route.reason === 'no-eligible-model' ? window.failure('aiModelMissing')
      : { ok: false, message: messages[route.reason] };
    if (thinking && route.model !== 'pro') {
      return { ok: false, message: messages.thinkingUnavailable };
    }
    let image: Buffer | undefined;
    if (action.vision) {
      const attachment = this.visionAttachments.get(window);
      if (route.model !== 'pro' || !attachment?.current() || attachment.token !== action.vision) {
        return { ok: false, message: messages.imageSelectionExpired };
      }
      clearTimeout(attachment.timer);
      this.visionAttachments.delete(window);
      image = attachment.image;
    }
    const { workspaceId, profile, active: tab } = window;
    const currentScope = () => !window.win.isDestroyed() && !window.private && window.workspaceId === workspaceId && window.profile === profile;
    const url = tab?.state.url;
    const navigation = tab?.navigationVersion;
    const current = () => currentScope() && window.win.isVisible() && !window.win.isMinimized() && window.panel === 'browse' &&
      window.active === tab && window.active?.state.url === url && window.active?.navigationVersion === navigation;
    const request: Request = { window, owner: randomUUID(), id: action.requestId, task: action.task, model: route.model, current,
      research: needsResearch, cancelled: false, abort: new AbortController() };
    this.active = request;
    this.proposals.delete(window);
    const valid = () => this.active === request && !request.cancelled && current() && this.allowed() &&
      this.desktop.data.ai.components[action.task] && (!needsResearch || this.desktop.data.ai.components.research);
    let text = '';
    let report: ResearchReport | undefined;
    const sourceReply = (sources: ResearchReport): ActionResult => {
      const excerpt = researchSourceResponse(sources);
      return { ok: Boolean(excerpt), ...(!excerpt ? { message: window.t('aiResearchNoSource') } : {}),
        ai: { text: excerpt ?? '', model: route.model, research: sources } };
    };
    try {
      if (route.kind === 'confirm') {
        const confirmation = await dialog.showMessageBox(window.win, {
          type: 'question', message: messages.switchModel,
          detail: state.models.find(model => model.id === route.model)?.title,
          buttons: [window.t('cancel'), messages.continue], defaultId: 0, cancelId: 0, noLink: true,
        });
        if (confirmation.response !== 1 || !valid()) return window.failure('aiStopped');
      }
      const helpProposal = nanoHelpProposal(route.model, effectiveTask, action.prompt);
      if (helpProposal) {
        if (!valid()) return window.failure('aiStopped');
        const help = nanoHelpMessages[helpProposal.helpTopic];
        this.proposals.set(window, { request, proposal: helpProposal, expires: performance.now() + 60_000 });
        return { ok: true, ai: { text: window.t(help.text), model: route.model,
          routingReason: messages[route.reason], suggestion: window.t(help.suggestion) } };
      }
      let pageTranslation: ReturnType<typeof pageTranslationInput> = null;
      if (action.pageTranslation) {
        if (!tab?.view || !url || tab.pendingUrl || tab.state.loading || tab.state.error) return window.failure('unavailableReader');
        const article = await extractReader(tab.view.webContents).catch(() => null);
        if (!valid()) return window.failure('aiStopped');
        pageTranslation = article && pageTranslationInput(article, action.pageTranslation);
        if (!pageTranslation) return window.failure('unavailableReader');
      }
      const context = pageTranslation || image ? undefined : await this.context(window, action);
      if (!valid()) return window.failure('aiStopped');
      if (context === null) return window.failure('unavailableReader');
      const quickLookup = !supportsResearchDepth(route.model, 'standard');
      const research = needsResearch ? await this.desktop.research.run(window, action, valid, request.abort.signal, quickLookup) : undefined;
      if (!valid()) return window.failure('aiStopped');
      report = research?.report;
      if (report && (quickLookup || !report.sources.some(source => source.status !== 'unavailable' && source.excerpt?.trim()))) return sourceReply(report);
      const requestText = action.prompt.trim().slice(0, aiLimits.promptChars);
      const taskData = pageTranslation?.prompt ?? [requestText,
        context === undefined ? '' : `\n\nBrowser context:\n${JSON.stringify(context)}`,
        action.conversation?.length ? `\n\nRecent conversation:\n${JSON.stringify(action.conversation)}` : '',
        research?.promptContext ? `\n\nResearch sources:\n${research.promptContext}` : '',
      ].join('');
      const response = await this.engine.generate({
        owner: request.owner, model: route.model, task: effectiveTask, prompt: taskData, generationMode,
        image,
        preferredBackend: state.preferredBackend,
        responseLanguage: action.pageTranslation ?? state.responseLanguage, context: state.followProfile ? undefined : state.context,
        threads: state.threads, maxTokens: pageTranslation ? Math.min(320, Math.max(64, state.maxTokens)) : state.maxTokens,
        idleMs: aiIdleMs(this.desktop.data.settings.memoryMode, state),
      }, ({ text: chunk }: AiRuntimeEvent) => {
        if (!valid()) { if (this.active === request) this.cancelActive(); return; }
        const piece = chunk.slice(0, Math.max(0, 32_768 - text.length));
        text += piece;
        if (piece && !thinking && !needsResearch && !structuredTasks.has(action.task) && !window.shell.webContents.isDestroyed()) {
          window.shell.webContents.send(channels.aiToken, { requestId: request.id, text: piece });
        }
      });
      if (!valid()) return window.failure('aiStopped');
      this.previousModel.set(window, { currentScope, id: response.model });
      if (report) text = researchOutput(text, report);
      const proposal = parseAiProposal(action.task, text);
      const nanoControl = route.model === 'nano' && action.task === 'control';
      if (nanoControl) {
        const help = proposal && 'panel' in proposal ? browserControlHelp[proposal.panel] : 'aiNanoHelp';
        text = window.t(help);
      }
      if (structuredTasks.has(action.task) && !proposal && !nanoControl) return window.failure('aiNoAction');
      if (!text.trim()) return report ? sourceReply(report) : window.failure('aiFailed');
      if (proposal) this.proposals.set(window, { request, proposal, expires: performance.now() + 60_000 });
      return { ok: true, ai: { text: proposal && !nanoControl ? '' : text, model: response.model, routingReason: messages[route.reason], research: report,
        inferenceBackend: { effective: response.backend, offloadedLayers: response.offloadedLayers, fallback: response.backendFallback },
        ...(pageTranslation ? { pageTranslation: pageTranslation.info } : {}),
        ...((route.model === 'pro' || route.model === 'ultra') && !proposal ? { generation: { mode: generationMode, thinkingBudgetReached: response.thinkingBudgetReached } } : {}),
        ...(proposal ? { suggestion: 'panel' in proposal ? proposal.panel : proposal.group } : {}) } };
    } catch (error) {
      if (!valid()) return window.failure('aiStopped');
      return report ? sourceReply(report) : this.failure(window, error);
    }
    finally {
      image?.fill(0);
      if (this.active === request) this.active = undefined;
    }
  }

  private failure(window: BrowserWindowController, error: unknown): ActionResult {
    if (error instanceof Error) {
      if (error.message === 'Input and output exceed the selected context size.') return window.failure('aiContextLimit');
      if (error.message === 'The Thinking budget expired before a final answer.') return { ok: false, message: this.messages().thinkingBudget };
      if (error.message === 'The PNG image could not be decoded.') return { ok: false, message: this.messages().invalidImage };
      if (error.message === 'The pinned image projector could not be loaded.' ||
          error.message === 'The matching Pro F16 image projector is missing or could not be verified.') {
        return { ok: false, message: this.messages().invalidProjector };
      }
      if (error.message === 'The local AI request timed out.') return { ok: false, message: this.messages().timeout };
      if (error.message === 'There is not enough available memory for the selected model and context.') {
        return { ok: false, message: this.messages().lowMemory };
      }
    }
    return window.failure('aiFailed');
  }

  private async context(window: BrowserWindowController, action: RunAction): Promise<unknown> {
    if (action.task === 'summary') {
      const tab = window.active;
      if (!tab?.view || !tab.state.url || tab.pendingUrl || tab.state.loading || tab.state.error) return null;
      const article = await extractReader(tab.view.webContents);
      return { title: article.title, excerpt: article.paragraphs.join('\n').slice(0, 6_000) };
    }
    if (action.task === 'tabs') {
      return { selectedTab: window.active?.state.title.slice(0, 180),
        titles: window.tabs.slice(0, 10).map(tab => tab.state.title.slice(0, 90)) };
    }
    if (action.task === 'history') {
      const terms = action.prompt.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.slice(0, 20) ?? [];
      return this.desktop.data.history.flatMap(entry => {
        if (entry.profile !== window.profile.key) return [];
        const title = entry.title.slice(0, 110);
        const site = new URL(entry.url).hostname;
        const searchable = `${title} ${site}`.toLocaleLowerCase();
        const score = terms.filter(term => searchable.includes(term)).length;
        return score ? [{ title, site, score }] : [];
      }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ title, site }) => ({ title, site }));
    }
    if (action.task === 'bookmarks') {
      return this.desktop.data.bookmarks.filter(entry => entry.profile === window.profile.key).slice(0, 12)
        .map(entry => ({ title: entry.title.slice(0, 100), site: URL.parse(entry.url)?.hostname }));
    }
    if (action.task === 'memory') {
      const samples = this.desktop.refreshResources();
      return { sampledAt: new Date().toISOString(), openTabs: window.tabs.length,
        workingSetKiB: samples.length && samples.every(sample => sample.memoryKiB !== null)
          ? samples.reduce((total, sample) => total + (sample.memoryKiB ?? 0), 0) : null,
        mode: this.desktop.data.settings.memoryMode, pressure: this.desktop.memory.summary.pressure };
    }
    return undefined;
  }

  apply(window: BrowserWindowController, requestId: string): ActionResult {
    const pending = this.proposals.get(window);
    if (!pending || pending.request.id !== requestId || !pending.request.current() ||
      !this.desktop.data.ai.components[pending.request.task] || !this.allowed() || performance.now() > pending.expires) {
      return window.failure('invalidAction');
    }
    this.proposals.delete(window);
    if ('helpTopic' in pending.proposal) window.setPanel('help', { topic: pending.proposal.helpTopic });
    else if ('panel' in pending.proposal) window.setPanel(pending.proposal.panel);
    else {
      if (!window.active?.state.url) return window.failure('invalidAction');
      window.active.state.group = pending.proposal.group;
      window.remember();
      window.notify();
    }
    return success;
  }

  recheck(window: BrowserWindowController): void {
    if (this.active?.window === window && !this.active.cancelled && !this.active.current()) this.cancelActive();
    if (this.pendingLoad?.window === window && !this.pendingLoad.current()) this.engine.cancel(this.pendingLoad.owner);
    const pending = this.proposals.get(window);
    if (pending && (!pending.request.current() || pending.expires <= performance.now())) this.proposals.delete(window);
    const consent = this.modelConsents.get(window);
    if (consent && (!consent.current() || consent.expires <= performance.now())) this.modelConsents.delete(window);
    const update = this.modelUpdateChecks.get(window);
    if (update && !update.current()) update.abort.abort();
    const vision = this.visionSelections.get(window);
    if (vision && !vision.current()) vision.abort.abort();
    const attachment = this.visionAttachments.get(window);
    if (attachment && !attachment.current()) this.detachVision(window);
  }

  closeWindow(window: BrowserWindowController): void {
    if (this.active?.window === window) this.cancelActive();
    if (this.pendingLoad?.window === window) this.engine.cancel(this.pendingLoad.owner);
    this.proposals.delete(window);
    this.previousModel.delete(window);
    this.modelConsents.delete(window);
    this.modelUpdateChecks.get(window)?.abort.abort();
    this.visionSelections.get(window)?.abort.abort();
    this.detachVision(window);
  }

  revokeResearch(window: BrowserWindowController): void {
    if (this.active?.research && this.active.window.profile === window.profile) this.cancelActive();
  }

  stop(): void {
    this.cancelActive();
    this.proposals.clear();
    for (const { abort } of this.visionSelections.values()) abort.abort();
    for (const window of this.visionAttachments.keys()) this.detachVision(window);
    void this.engine.unload();
  }

  close(): void {
    this.stop();
    this.engine.dispose();
  }

  private cancelActive(): void {
    const active = this.active;
    if (!active || active.cancelled) return;
    active.cancelled = true;
    active.abort.abort();
    this.engine.cancel(active.owner);
  }
}
