import { createHash, randomUUID } from 'node:crypto';
import {
  bibliography, MAX_NOTE, MAX_SESSION_TABS, paperText, tabPaper, type Paper, type ResearchBrowserSnapshot,
  type ResearchData, type ResearchPreview,
} from '../../shared/research-workspace';
import type { BrowserDataStore } from './data-store';
import type { ServiceContext } from './downloads';
import { readResearchPage } from './research-page';

type Input = Record<string, unknown>;
type Approval = { digest: string; expires: number; switchToken?: string };
type LocalRun = (owner: ServiceContext, input: Input) => Promise<unknown>;
const STORE = 'research.workspace';
const CHANGED = 'The page changed. Select the text again.';
const MISSING = 'The selection changed. Select the items again.';
const EXPIRED = 'Preview the selection again before sending.';
const REGULAR = 'Open a regular tab to use the research workspace.';

function select<T extends { id: string }>(rows: T[], ids: unknown) {
  if (ids === undefined) return [];
  if (!Array.isArray(ids) || ids.length > 128 || ids.some(id => typeof id !== 'string')) throw new Error(MISSING);
  return Array.from(new Set(ids)).map(id => {
    const row = rows.find(item => item.id === id);
    if (!row) throw new Error(MISSING);
    return row;
  });
}

function selectedTabs(state: ResearchBrowserSnapshot, input: unknown) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 120) throw new Error(MISSING);
  return input.map(item => {
    const tab = state.tabs.find(entry => entry.id === item?.id);
    const paper = tab && tabPaper(tab);
    if (!paper || paper.url !== item.url) throw new Error(MISSING);
    return paper;
  });
}

function upsert(data: ResearchData, paper: Paper, update = false) {
  const found = data.sources.find(row => row.url === paper.url);
  if (found) {
    if (update) Object.assign(found, Object.fromEntries(Object.entries(paper).filter(([, value]) => !!value)));
    return found;
  }
  const source = { ...paper, id: randomUUID() };
  data.sources.unshift(source);
  return source;
}

function noteValue(value: unknown) {
  if (typeof value !== 'string' || value.length > MAX_NOTE || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)) {
    throw new Error('Enter a note of up to 1,200 characters.');
  }
  return value.trim();
}

export class ResearchWorkspaceService {
  private readonly approvals = new Map<string, Approval>();

  constructor(private readonly data: Pick<BrowserDataStore, 'saveSetting' | 'setting'>,
    private readonly runLocal: LocalRun, private readonly changed?: (profile: string) => void) {}

  private load(profile: string): ResearchData {
    return this.data.setting<ResearchData>(profile, STORE) ?? { sources: [], notes: [], sessions: [] };
  }

  async handle(owner: ServiceContext, input: Input, context: () => ServiceContext, state?: ResearchBrowserSnapshot) {
    const profile = owner.profileId;
    const active = state?.tabs.find(tab => tab.id === state.activeId);
    const valid = () => {
      const current = context();
      return !owner.window.isDestroyed() && owner.window === current.window && owner.session === current.session &&
        current.profileId === profile && !owner.privateMode && !current.privateMode;
    };
    if (!state || !active || active.isolated || state.privateMode || state.guestMode || state.profileId !== profile || !valid()) {
      throw new Error(REGULAR);
    }
    const load = () => this.load(profile);
    const save = (data: ResearchData) => {
      if (!valid()) throw new Error(REGULAR);
      if (Buffer.byteLength(JSON.stringify(data)) > 128 * 1024) {
        throw new Error('Research storage is full. Remove unused items and try again.');
      }
      this.data.saveSetting(profile, STORE, data);
      this.changed?.(profile);
      return data;
    };
    const currentPaper = tabPaper(active);
    const page = (action: Parameters<typeof readResearchPage>[3], id = '', quote = '') => {
      const contents = context().activeContents;
      if (!contents || contents.isDestroyed() || !currentPaper || contents.getURL() !== active.url ||
          active.id !== input.activeId || input.url !== currentPaper.url) throw new Error(CHANGED);
      return readResearchPage(contents, () => valid() && context().activeContents === contents,
        currentPaper, action, id, quote);
    };
    const { op } = input;
    let data = load();
    if (op === 'list') return data;

    if (op === 'note') {
      const text = noteValue(input.text);
      if (input.id) {
        const [note] = select(data.notes, [input.id]);
        if (!note.quote && !text) throw new Error('Enter a note of up to 1,200 characters.');
        note.text = text;
        return save(data);
      }
      const id = randomUUID();
      if (input.highlight === true) {
        const { source, excerpt } = await page('highlight', id);
        // Other windows may have written while Chromium was inspecting the selection.
        data = load();
        data.notes.unshift({ id, sourceId: upsert(data, source, true).id, quote: excerpt, text });
        try { return save(data); } catch (error) {
          await page('clear', id).catch(() => undefined);
          throw error;
        }
      }
      if (!text) throw new Error('Enter a note of up to 1,200 characters.');
      if (input.activeId !== active.id || input.url !== (currentPaper?.url ?? '')) throw new Error(CHANGED);
      data.notes.unshift({ id, text, sourceId: currentPaper && upsert(data, currentPaper).id });
      return save(data);
    }

    if (op === 'locate') {
      const [note] = select(data.notes, [input.id]);
      const source = data.sources.find(item => item.id === note.sourceId);
      if (!note.quote || !source || source.url !== currentPaper?.url) throw new Error(CHANGED);
      await page('locate', note.id, note.quote);
      return true;
    }

    if (op === 'remove') {
      if (input.kind === 'session') {
        const [session] = select(data.sessions, [input.id]);
        data.sessions = data.sessions.filter(item => item !== session);
      } else if (input.kind === 'source') {
        const [source] = select(data.sources, [input.id]);
        if (data.notes.some(note => note.sourceId === source.id) || data.sessions.some(item => item.sourceIds.includes(source.id))) {
          throw new Error('Remove linked notes and sessions before removing this source.');
        }
        data.sources = data.sources.filter(item => item !== source);
      } else if (input.kind === 'note') {
        const [note] = select(data.notes, [input.id]);
        if (data.sessions.some(item => item.noteIds.includes(note.id))) {
          throw new Error('Remove linked sessions before removing this note.');
        }
        data.notes = data.notes.filter(item => item !== note);
        save(data);
        const source = data.sources.find(item => item.id === note.sourceId);
        if (note.quote && source?.url === currentPaper?.url && active.id === input.activeId && context().activeContents) {
          try { await page('clear', note.id); } catch { /* The page may have closed after committing the change. */ }
        }
        return load();
      } else throw new Error(MISSING);
      return save(data);
    }

    const tabs = selectedTabs(state, input.tabs);
    if (op === 'collect' || op === 'session') {
      if (op === 'collect' && !tabs.length) throw new Error(MISSING);
      let inspected: Paper | undefined;
      if (currentPaper && tabs.some(paper => paper.url === currentPaper.url) && context().activeContents) {
        inspected = (await page('metadata')).source;
        data = load();
      }
      const sources = select(data.sources, input.sourceIds);
      const notes = select(data.notes, input.noteIds);
      for (const paper of tabs) {
        const refresh = !!inspected && inspected.url === paper.url;
        sources.push(upsert(data, refresh ? inspected! : paper, refresh));
      }
      if (op === 'session') {
        const name = paperText(input.name, 64);
        if (!name) throw new Error('Enter a session name.');
        if (data.sessions.some(row => row.name === name)) throw new Error('Choose a different session name.');
        const sourceIds = [...new Set(sources.map(item => item.id))];
        if (!sourceIds.length && !notes.length) throw new Error(MISSING);
        if (sourceIds.length > MAX_SESSION_TABS) throw new Error('Choose up to 24 sources for one session.');
        data.sessions.unshift({ id: randomUUID(), name, sourceIds, noteIds: notes.map(item => item.id),
          activeId: sources.find(item => item.url === currentPaper?.url)?.id ?? sourceIds[0] });
      }
      return save(data);
    }

    if (op !== 'preview' && op !== 'approve') throw new Error(MISSING);
    const selected = select(data.sources, input.sourceIds);
    const notes = select(data.notes, input.noteIds);
    const sources = new Map<string, Paper>(tabs.map(paper => [paper.url, paper]));
    for (const paper of selected) sources.set(paper.url, paper);
    const content = [bibliography([...sources.values()]), ...notes.map(note => [note.quote, note.text].filter(Boolean).join('\n'))]
      .filter(Boolean).join('\n\n');
    if (!content) throw new Error(MISSING);
    const instruction = paperText(input.instruction, 240);
    const prompt = [instruction, content].filter(Boolean).join('\n\n');
    if (prompt.length > 4000) throw new Error('Choose less text. Local AI accepts up to 4,000 characters.');
    const modelId = input.modelId;
    // An offline preview without a model is read-only and never issues a grant.
    if (op === 'preview' && modelId === '') return { prompt, modelId };
    if (typeof modelId !== 'string' || !/^[\w.-]{1,128}$/u.test(modelId) || modelId === 'nano') {
      throw new Error('Choose an installed text model in Local AI.');
    }
    const digest = createHash('sha256').update(JSON.stringify([profile, owner.window.id, active.id, active.url,
      owner.activeContents?.id, input.tabs, input.sourceIds, input.noteIds, modelId, prompt])).digest('hex');
    const issue = (switchToken?: string): ResearchPreview => {
      for (const [token, row] of this.approvals) if (row.expires <= Date.now()) this.approvals.delete(token);
      if (this.approvals.size >= 32) this.approvals.delete(this.approvals.keys().next().value!);
      const token = randomUUID();
      this.approvals.set(token, { digest, expires: Date.now() + 120_000, switchToken });
      return { token, prompt, modelId, switchModel: !!switchToken };
    };
    if (op === 'preview') return issue();
    if (typeof input.token !== 'string') throw new Error(EXPIRED);
    const approval = this.approvals.get(input.token);
    this.approvals.delete(input.token);
    if (!approval || approval.digest !== digest || approval.expires <= Date.now()) throw new Error(EXPIRED);
    const result = await this.runLocal(owner, { prompt, task: 'research', modelId, mode: 'fast',
      ...(approval.switchToken ? { approvalToken: approval.switchToken } : {}) }) as
      { state: string; text?: string; modelId: string; approvalToken?: string };
    if (!valid()) throw new Error(REGULAR);
    if (result.state === 'approval-required' && result.approvalToken && result.modelId === modelId) return issue(result.approvalToken);
    if (result.state !== 'completed' || typeof result.text !== 'string') throw new Error('Local AI could not process this selection.');
    return { text: result.text, modelId: result.modelId };
  }
}
