import { dialog } from 'electron';
import type { Action, ActionResult } from '../shared/contracts';
import { containsBraveSearchKey, defaultResearchPreferences, isBraveSearchKey, type ResearchPreferences, type ResearchReport } from '../shared/research';
import { ResearchGateway, researchPrompt } from './research/gateway';
import { createChromiumResearchTransport } from './research/chromium-transport';
import { validateResearchPreferences } from './vault-schema';
import type { BrowserWindowController } from './window';

type RunAction = Extract<Action, { type: 'ai:run' }>;
const providerNames: Record<ResearchPreferences['provider'], string> = {
  freeserp: 'FreeSerp Global', wikipedia: 'Wikipedia', brave: 'Brave Search', purili: 'Purili', 'europe-pmc': 'Europe PMC', crossref: 'Crossref', pubmed: 'PubMed', searxng: 'SearXNG', rss: 'RSS / Atom',
};

export class ResearchControl {
  private readonly gateway = new ResearchGateway(createChromiumResearchTransport());
  private readonly braveKeys = new WeakMap<BrowserWindowController['profile'], { token: string }>();

  hasBraveKey(window: BrowserWindowController): boolean {
    return !window.private && this.braveKeys.has(window.profile);
  }

  requestContainsBraveKey(window: BrowserWindowController, action: RunAction): boolean {
    const credential = !window.private && this.braveKeys.get(window.profile);
    if (!credential) return false;
    return containsBraveSearchKey(action.prompt, credential.token) ||
      (action.web?.approvedUrl !== undefined && containsBraveSearchKey(action.web.approvedUrl, credential.token));
  }

  setBraveKey(window: BrowserWindowController, key: string | null): ActionResult {
    if (window.private || (window.panel !== 'settings' && window.panel !== 'ai')) return window.failure('invalidAction');
    if (key !== null && !isBraveSearchKey(key)) return window.failure('invalidInput');
    const profile = window.profile;
    if (this.braveKeys.get(profile)?.token === (key ?? undefined)) return { ok: true };
    if (key === null) this.braveKeys.delete(profile);
    else this.braveKeys.set(profile, { token: key });
    window.desktop.ai.revokeResearch(window);
    window.desktop.publish();
    return { ok: true };
  }

  snapshot(window: BrowserWindowController): Readonly<ResearchPreferences> | null {
    if (window.private) return null;
    const preferences = window.desktop.data.researchProfiles;
    return Object.hasOwn(preferences, window.profile.key) ? preferences[window.profile.key] : defaultResearchPreferences;
  }

  async configure(window: BrowserWindowController, patch: Partial<ResearchPreferences>): Promise<ActionResult> {
    const before = this.snapshot(window);
    if (!before) return window.failure('aiUnavailable');
    const next = validateResearchPreferences({ ...before, ...patch });
    if (next.mode !== 'offline' && (next.provider === 'rss' || next.provider === 'searxng') && !next.endpoint) {
      return window.failure('invalidInput');
    }
    const { profile, workspaceId } = window;
    const current = () => !window.win.isDestroyed() && window.profile === profile && window.workspaceId === workspaceId &&
      this.snapshot(window) === before;
    const changedScope = next.mode !== before.mode || next.provider !== before.provider || next.endpoint !== before.endpoint;
    if (next.mode === 'automatic' && changedScope) {
      const approved = await dialog.showMessageBox(window.win, {
        type: 'question', message: window.t('aiResearchAutomatic'), detail: this.providers(next),
        buttons: [window.t('cancel'), window.t('aiResearchAllow')], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (approved.response !== 1) return window.failure('aiConsent');
    }
    if (!current()) return window.failure('viewChanged');
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      window.desktop.data.researchProfiles = { ...window.desktop.data.researchProfiles, [profile.key]: next };
      window.desktop.ai.revokeResearch(window);
      window.desktop.scheduleSave();
      window.desktop.publish();
    }
    return { ok: true };
  }

  async run(window: BrowserWindowController, action: RunAction, ownsRequest: () => boolean,
    signal: AbortSignal, quickLookup = false): Promise<{ promptContext?: string; report: ResearchReport }> {
    const preferences = this.snapshot(window) ?? defaultResearchPreferences;
    const { profile, workspaceId } = window;
    const braveLookup = !window.private && preferences.provider === 'brave' && !action.web?.approvedUrl;
    const braveCredential = braveLookup ? this.braveKeys.get(profile) : undefined;
    const current = () => ownsRequest() && window.profile === profile && window.workspaceId === workspaceId &&
      this.snapshot(window) === preferences && (!braveLookup || this.braveKeys.get(profile) === braveCredential);
    const report = await this.gateway.run({
      input: action.web ?? { explicit: false, depth: 'quick' }, preferences, quickLookup, braveKey: braveCredential?.token,
      language: window.desktop.effectiveDisplayLocale, query: action.prompt,
      selectedUrl: action.web?.approvedUrl, privateWindow: window.private, signal, current,
      approve: async () => {
        if (!current() || signal.aborted) return false;
        const query = action.prompt.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 350);
        const detail = action.web?.approvedUrl ?? `${this.providers(preferences)}\n\n${query}`;
        const approved = await dialog.showMessageBox(window.win, {
          type: 'question', message: window.t(action.web?.approvedUrl ? 'aiResearchRead' : 'aiResearchPermission'), detail,
          buttons: [window.t('cancel'), window.t('aiResearchAllow')], defaultId: 0, cancelId: 0, noLink: true, signal,
        });
        return approved.response === 1 && !signal.aborted && current();
      },
    });
    if (!current()) report.sources = [];
    return { report, promptContext: researchPrompt(report) };
  }

  private providers(preferences: Readonly<ResearchPreferences>): string {
    const custom = preferences.provider === 'searxng' || preferences.provider === 'rss';
    const configured = custom && preferences.endpoint ? new URL(preferences.endpoint).origin : providerNames[preferences.provider];
    return preferences.provider === 'wikipedia' ? 'Wikipedia' : `${configured}, Wikipedia`;
  }
}
