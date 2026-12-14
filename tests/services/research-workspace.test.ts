import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BrowserDataStore } from '../../src/main/services/data-store';
import type { ServiceContext } from '../../src/main/services/downloads';
import { ResearchWorkspaceService } from '../../src/main/services/research-workspace';
import { bibliography, findArxiv, findDoi, tabPaper, type ResearchBrowserSnapshot,
  type ResearchData, type ResearchPreview } from '../../src/shared/research-workspace';

const pubmed = { id: 'a', title: 'Clinical paper', url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/?tracking=omit#jump' };
const preprint = { id: 'b', title: 'Preprint', url: 'https://arxiv.org/pdf/2402.12345v3.pdf' };
const isolated = { id: 'c', title: 'Isolated paper', url: 'https://isolated.test/paper', isolated: true };
const snapshot: ResearchBrowserSnapshot = {
  profileId: 'alpha', privateMode: false, activeId: 'a', tabs: [pubmed, preprint, isolated],
};
const active = { activeId: pubmed.id, url: tabPaper(pubmed)!.url };
const tabs = [pubmed, preprint].map(tab => ({ id: tab.id, url: tabPaper(tab)!.url }));
function fixture(t: import('node:test').TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'sapifortis-research-'));
  let db = new BrowserDataStore(root);
  const calls: Record<string, unknown>[] = [];
  const owner = { profileId: 'alpha', privateMode: false, session: {}, window: { id: 10, isDestroyed: () => false } } as ServiceContext;
  const init = () => new ResearchWorkspaceService(db, async (_, input) => {
    calls.push(input);
    return { state: 'completed', modelId: 'light', text: 'Local answer' };
  });
  let service = init();
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  return {
    calls, owner,
    restart() { db.close(); db = new BrowserDataStore(root); service = init(); },
    invoke(input: Record<string, unknown>, state = snapshot, user = owner, current = () => user) {
      return service.handle(user, { ...active, ...input }, current, state);
    },
  };
}

test('research identifiers, safe document links and bibliography use the selected sources only', () => {
  assert.equal(tabPaper(pubmed)?.pmid, '12345678');
  assert.equal(tabPaper(preprint)?.arxiv, '2402.12345v3');
  assert.equal(findArxiv('hep-th/9901001v2'), 'hep-th/9901001v2');
  assert.equal(findDoi('DOI: 10.1234/a.5(b).'), '10.1234/a.5(b)');
  assert.equal(tabPaper({ ...pubmed, url: 'https://pubmed.ncbi.nlm.nih.gov.evil.test/123/' })?.pmid, undefined);
  assert.equal(tabPaper({ ...pubmed, url: 'https://name:password@papers.test/doc' }), undefined);
  assert.equal(tabPaper({ ...pubmed, url: 'file:///test' }), undefined);
  assert.equal(tabPaper(isolated), undefined);
  const refs = bibliography([tabPaper(pubmed)!, tabPaper(preprint)!]);
  assert.match(refs, /\[1\] Clinical paper\. PMID 12345678/u);
  assert.match(refs, /\[2\] Preprint\. arXiv:2402\.12345v3/u);
  assert.doesNotMatch(refs, /tracking|jump|Isolated/u);
});

test('named research sessions persist checked tabs, active source and notes across restart in one profile', async t => {
  const { invoke, owner, restart } = fixture(t);
  const initial = await invoke({ op: 'note', text: 'Follow up' }) as ResearchData;
  const noteIds = [initial.notes[0].id];
  await invoke({ op: 'collect', tabs });
  await invoke({ op: 'session', name: 'Study', tabs, noteIds });
  restart();
  const restored = await invoke({ op: 'list' }) as ResearchData;
  assert.equal(restored.sources.length, 2);
  const session = restored.sessions[0];
  assert.deepEqual(session.sourceIds.map(id => restored.sources.find(item => item.id === id)?.url), tabs.map(tab => tab.url));
  assert.equal(session.activeId, restored.sources.find(item => item.pmid)?.id);
  assert.deepEqual(session.noteIds, noteIds);
  assert.equal(restored.notes[0].text, 'Follow up');
  assert.doesNotMatch(JSON.stringify(restored), /tracking|jump|Isolated/u);
  assert.deepEqual(await invoke({ op: 'list' }, { ...snapshot, profileId: 'beta' }, { ...owner, profileId: 'beta' }),
    { notes: [], sessions: [], sources: [] });
  await assert.rejects(invoke({ op: 'remove', kind: 'source', id: session.activeId }), /linked/u);
  await assert.rejects(invoke({ op: 'remove', kind: 'note', id: noteIds[0] }), /linked/u);
  await invoke({ op: 'remove', kind: 'session', id: session.id });
  await invoke({ op: 'remove', kind: 'note', id: noteIds[0] });
  const after = await invoke({ op: 'remove', kind: 'source', id: session.activeId }) as ResearchData;
  assert.equal(after.sources.length, 1);
});

test('guest, private, isolated, stale and spoofed tab requests cannot read or persist research', async t => {
  const { owner, invoke } = fixture(t);
  for (const state of [{ ...snapshot, guestMode: true }, { ...snapshot, privateMode: true },
    { ...snapshot, activeId: isolated.id }, { ...snapshot, profileId: 'wrong' }]) {
    await assert.rejects(invoke({ op: 'list' }, state), /regular/u);
  }
  await assert.rejects(invoke({ op: 'list' }, snapshot, { ...owner, privateMode: true }), /regular/u);
  await assert.rejects(invoke({ op: 'collect', tabs }, snapshot, owner, () => ({ ...owner, profileId: 'beta' })), /regular/u);
  await assert.rejects(invoke({ op: 'collect', tabs: [isolated] }), /selection changed/u);
  await assert.rejects(invoke({ op: 'collect', tabs: [{ ...tabs[0], url: 'https://forged.test/' }] }), /selection changed/u);
  assert.deepEqual(await invoke({ op: 'list' }), { notes: [], sessions: [], sources: [] });
});

test('highlight capture uses page metadata, rejects document replacement and saves only the chosen text', async t => {
  const { owner, invoke } = fixture(t);
  let replaced = false;
  const frame = {};
  const contents = {
    id: 20, getURL: () => pubmed.url, isDestroyed: () => false, mainFrame: frame, insertCSS: async () => 'key',
    async executeJavaScriptInIsolatedWorld(world: number) {
      assert.equal(world, 1003);
      if (replaced) contents.mainFrame = {};
      return { excerpt: 'Chosen text', metadata: { citation_doi: '10.1234/research.1', citation_title: 'Full title',
        citation_author: 'J. Researcher', citation_publication_date: '2024-08-01' } };
    },
  };
  owner.activeContents = contents as unknown as ServiceContext['activeContents'];
  const data = await invoke({ op: 'note', text: 'Review', highlight: true }) as ResearchData;
  assert.equal(data.notes[0].quote, 'Chosen text');
  assert.equal(data.sources[0].doi, '10.1234/research.1');
  assert.match(bibliography(data.sources), /J\. Researcher\. Full title\. 2024\./u);
  assert.equal(await invoke({ op: 'locate', id: data.notes[0].id }), true);
  replaced = true;
  await assert.rejects(invoke({ op: 'note', text: 'Skip', highlight: true }), /page changed/u);
  assert.deepEqual(await invoke({ op: 'list' }), JSON.parse(JSON.stringify(data)));
});

test('local AI approval is one-use, scoped to the exact selection, model, window and stored content', async t => {
  const { invoke, owner, calls } = fixture(t);
  await invoke({ op: 'note', text: 'Unselected note' });
  const data = await invoke({ op: 'note', text: 'Selected note' }) as ResearchData;
  const fields = { instruction: 'Compare', modelId: 'light', noteIds: [data.notes[0].id], tabs: [tabs[1]] };
  const preview = () => invoke({ op: 'preview', ...fields }) as Promise<ResearchPreview>;
  const first = await preview();
  const offline = await invoke({ ...fields, op: 'preview', modelId: '' }) as ResearchPreview;
  assert.equal(offline.prompt, first.prompt);
  assert.equal(offline.token, undefined);
  await assert.rejects(invoke({ ...fields, op: 'approve', modelId: '' }), /installed text model/u);
  assert.match(first.prompt, /Preprint/u);
  assert.match(first.prompt, /Selected note/u);
  assert.doesNotMatch(first.prompt, /Unselected|Clinical paper|pubmed|tracking|Isolated/u);
  await assert.rejects(invoke({ op: 'approve', ...fields }), /Preview/u);
  await assert.rejects(invoke({ op: 'approve', ...fields, tabs, token: first.token }), /Preview/u);
  await assert.rejects(invoke({ op: 'approve', ...fields, token: (await preview()).token, modelId: 'medium' }), /Preview/u);
  const different = { ...owner, window: { ...owner.window, id: 123 } } as ServiceContext;
  await assert.rejects(invoke({ op: 'approve', ...fields, token: (await preview()).token }, snapshot, different), /Preview/u);
  const beforeEdit = await preview();
  await invoke({ op: 'note', text: 'Edited', id: data.notes[0].id });
  await assert.rejects(invoke({ op: 'approve', ...fields, token: beforeEdit.token }), /Preview/u);
  assert.equal(calls.length, 0);
  const ready = await preview();
  const approved = { op: 'approve', token: ready.token, ...fields, prompt: 'Ignored injection', task: 'control' };
  assert.deepEqual(await invoke(approved), { text: 'Local answer', modelId: 'light' });
  assert.deepEqual(calls, [{ prompt: ready.prompt, task: 'research', modelId: 'light', mode: 'fast' }]);
  await assert.rejects(invoke(approved), /Preview/u);
  assert.equal(calls.length, 1);
});
