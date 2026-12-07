import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import type { BookmarkFolder, CustomTheme, PdfDocument, Snapshot, TabState } from '../shared/contracts';
import { memoryProfiles } from '../shared/memory-profiles';
import { helpTargets } from '../shared/help';
import { AiComponents, AiModels, AiSettings } from './ai';
import { useI18n } from './i18n';
import { connectionHint, lifecycleLabels, pressureLabels, protectionLabels } from './memory';
import { Settings } from './settings';
import { LanguageManager, ModelHub } from './revision-panels';
import { Button, Empty, GoTo, panelNames, permissionCategory, readableDate, readableSize, type Dispatch } from './ui';
import { Icon, IconButton } from './visuals';
import { ContextHelp } from './help/context';

const PdfViewer = lazy(() => import('./pdf'));
const HelpCenter = lazy(() => import('./help/center').then(module => ({ default: module.HelpCenter })));

function SearchField({ value, setValue, label }: { value: string; setValue: (value: string) => void; label: string }) {
  const { t } = useI18n();
  return <label className="field stretch"><span>{t(label)}</span><input type="search" value={value} onChange={(event) => setValue(event.target.value)} /></label>;
}

function History({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const history = state.history.filter((item) => `${item.title} ${item.url}`.toLowerCase().includes(term));
  return <div className="stack">
    <div className="form-row"><SearchField value={query} setValue={setQuery} label="Search history" /><Button className="danger" icon="trash" disabled={!state.history.length} onClick={() => void dispatch({ type: 'history:clear' })}>{t('Clear history')}</Button></div>
    {!history.length && <Empty>{t(state.private ? 'Private browsing does not record history.' : term ? 'No matching history.' : 'No browsing history yet.')}</Empty>}
    {history.map((item) => <article className="record" key={item.id}>
      <button className="record-details" type="button" onClick={() => void dispatch({ type: 'navigate', input: item.url })}><strong>{item.title || item.url}</strong><span className="muted">{item.url}</span></button>
      <time className="inline-date" dateTime={new Date(item.visitedAt).toISOString()}>{readableDate(item.visitedAt, language)}</time>
    </article>)}
  </div>;
}

function Bookmarks({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('all');
  const [folderName, setFolderName] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const keyFor = (id: string | undefined, name: string) => id ? 'id:' + id : name ? 'name:' + name : '';
  const foldersById = new Map(state.bookmarkFolderTree.flatMap((entry) => entry.id ? [[entry.id, entry] as const] : []));
  const folderLabel = (entry: BookmarkFolder): string => {
    const label = entry.name || t('Untitled folder');
    const parent = entry.parentId ? foldersById.get(entry.parentId) : undefined;
    return parent ? `${folderLabel(parent)} / ${label}` : label;
  };
  const folders = state.bookmarkFolderTree.map((entry) => ({ entry, key: keyFor(entry.id, entry.name), path: folderLabel(entry) }));
  const occurrences = new Map<string, number>();
  const options = folders.map(({ key, path }) => {
    const count = (occurrences.get(path) ?? 0) + 1;
    occurrences.set(path, count);
    return <option key={key} value={key}>{path}{count > 1 ? ` (${count})` : ''}</option>;
  });
  const term = query.trim().toLowerCase();
  const entries = state.bookmarks.filter((item) => (folder === 'all' || folder === keyFor(item.folderId, item.folder)) &&
    `${item.title} ${item.url}`.toLowerCase().includes(term)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const lastPage = Math.max(0, Math.ceil(entries.length / pageSize) - 1);
  const shownPage = Math.min(page, lastPage);
  async function create(event: FormEvent) {
    event.preventDefault();
    if (folderName.trim() && (await dispatch({ type: 'bookmark:folder', name: folderName.trim() })).ok) setFolderName('');
  }
  return <div className="stack">
    <div className="form-row">
      <SearchField value={query} setValue={(value) => { setQuery(value); setPage(0); }} label="Search bookmarks" />
      <label>{t('Folder')}<select aria-label={t('Folder')} value={folder} onChange={(event) => { setFolder(event.target.value); setPage(0); }}><option value="all">{t('All folders')}</option><option value="">{t('Unfiled')}</option>{options}</select></label>
      {!state.private && <Button icon="download" onClick={() => void dispatch({ type: 'bookmark:import' })}>{t('Import HTML')}</Button>}
      {!state.private && <Button icon="external" onClick={() => void dispatch({ type: 'bookmark:export' })}>{t('Export HTML')}</Button>}
    </div>
    <form className="form-row" onSubmit={create}><label>{t('New folder')}<input maxLength={70} required value={folderName} onChange={(event) => setFolderName(event.target.value)}/></label><Button icon="plus" type="submit" disabled={!folderName.trim()}>{t('Create folder')}</Button></form>
    {!entries.length && <Empty>{t(term || folder !== 'all' ? 'No matching bookmarks.' : 'No bookmarks yet. Use the star in the toolbar to save a page.')}</Empty>}
    {entries.slice(shownPage * pageSize, (shownPage + 1) * pageSize).map((item) => <article className="record" key={item.id}>
      <button className="record-details" type="button" {...connectionHint(dispatch, 'bookmark', item.id,
        !state.private && memoryProfiles[state.settings.memoryMode].hints > 1)}
        onClick={() => void dispatch({ type: 'navigate', input: item.url })}><strong>{item.title || item.url}</strong><span className="muted">{item.url}</span></button>
      <select className="field" value={keyFor(item.folderId, item.folder)} aria-label={t('Move bookmark to folder')} onChange={(event) => {
        const selected = folders.find((option) => option.key === event.target.value)?.entry;
        void dispatch({ type: 'bookmark:move', id: item.id, folder: selected?.name ?? '', folderId: selected?.id });
      }}><option value="">{t('Unfiled')}</option>{options}</select>
      <IconButton icon="trash" label="Remove bookmark" onClick={() => void dispatch({ type: 'bookmark:remove', id: item.id })} />
    </article>)}
    {lastPage > 0 && <div className="button-row">
      <Button icon="back" disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)}>{t('Previous page')}</Button>
      <span>{t('Page {page} of {total}', { page: shownPage + 1, total: lastPage + 1 })}</span>
      <Button icon="forward" disabled={shownPage === lastPage} onClick={() => setPage(shownPage + 1)}>{t('Next page')}</Button>
    </div>}
  </div>;
}

function Downloads({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [recoveryUrl, setRecoveryUrl] = useState('');
  const [autoRecover, setAutoRecover] = useState(false);
  const statuses = { progressing: 'Downloading', paused: 'Paused', completed: 'Complete', cancelled: 'Canceled', interrupted: 'Interrupted' };
  const routes = { sade: 'Sapifortis Adaptive Download Engine (SADE)', 'chromium-fallback': 'Standard Chromium fallback', legacy: 'Legacy Download Engine',
    'chromium-recovery': 'Chromium download with restart recovery' };
  const formatLimit = new Intl.NumberFormat(language);
  return <div className="stack">
    <div className="button-row"><ContextHelp dispatch={dispatch} topic="download-center" /></div>
    {state.private && <p className="muted">{t('Files you download in a private window stay on disk.')}</p>}
    {!state.private && state.downloadCapabilities.restartRecovery && state.settings.downloadEngine === 'legacy' &&
      <form className="stack" onSubmit={async event => {
        event.preventDefault();
        const result = await dispatch({ type: 'download:saveLink', url: recoveryUrl.trim(), automatic: autoRecover });
        if (result.ok) { setRecoveryUrl(''); setAutoRecover(false); }
      }}>
        <div className="form-row">
          <label className="field stretch"><span>{t('Public HTTPS file link')}</span><input type="url" maxLength={1024}
            value={recoveryUrl} onChange={event => setRecoveryUrl(event.target.value)} /></label>
          <Button icon="download" type="submit" disabled={!recoveryUrl.trim()}>{t('Save with restart recovery')}</Button>
        </div>
        <label><input type="checkbox" checked={autoRecover} onChange={event => setAutoRecover(event.target.checked)} />
          {' '}{t('Resume automatically when Sapifortis reopens')}</label>
        <span className="muted">{t('Resume a public file after restarting the browser. The server must support verified byte ranges.')}</span>
      </form>}
    {state.downloads.some((item) => item.status !== 'progressing' && item.status !== 'paused') && <div className="button-row"><Button icon="trash" onClick={() => void dispatch({ type: 'download:clear' })}>{t('Clear download history')}</Button></div>}
    {!state.downloads.length && <Empty>{t('No downloads yet.')}</Empty>}
    {state.downloads.map((item) => {
      const live = item.status === 'progressing' || item.status === 'paused';
      const operate = (operation: 'pause' | 'resume' | 'cancel' | 'reveal') => void dispatch({ type: 'download', id: item.id, operation });
      return <article className="record" key={item.id}>
        <div className="record-details"><strong>{item.filename}</strong>
          <span className="muted">{t(statuses[item.status])} · {readableSize(item.received, language)}{item.total > 0 ? ` / ${readableSize(item.total, language)}` : ''}{item.speed ? ` · ${t('{speed}/s', { speed: readableSize(item.speed, language) })}` : ''}{item.eta !== null ? ` · ${t('{seconds} s remaining', { seconds: Math.round(item.eta) })}` : ''}</span>
          {(item.route || !!item.limitKiB) && <span className="muted">
            {item.route && t(routes[item.route])}
            {!!item.limitKiB && <>{item.route && ' · '}{t('Average speed limit {limit} KiB/s', { limit: formatLimit.format(item.limitKiB) })}</>}
          </span>}
          {item.sade?.activeRequests != null && <span className="muted">{t(item.sade.activeRequests === 1
            ? '1 active request' : '{count} active requests', { count: item.sade.activeRequests })}</span>}
          {item.sade && item.sade.segments.length > 0 && <div className="download-segments" role="group" aria-label={t('Download segments')}>
            {item.sade.segments.map((segment, index) => segment.total === null
              ? <span key={segment.offset} className="muted" aria-label={t('Segment {index} with unknown size', { index: index + 1 })}>?</span>
              : <progress key={segment.offset} aria-label={t('Segment {index} progress', { index: index + 1 })}
                max={Math.max(1, segment.total)} value={segment.received} />)}
          </div>}
          {live && <progress aria-label={t('Download progress')} max={item.total > 0 ? item.total : undefined} value={item.total > 0 ? item.received : undefined} />}
          {item.status === 'interrupted' && !item.canResume && <span className="muted">
            {t(item.interruption === 'browser-restarted'
              ? 'The browser restarted before this download finished. Start it again from the original page.'
              : 'This transfer ended before completion. Start it again from the original page.')}
          </span>}
          {item.status === 'interrupted' && <div className="button-row">
            <ContextHelp dispatch={dispatch} topic="download-recovery" label="Troubleshoot this download" />
          </div>}
          {item.path && <span className="muted">{item.path}</span>}
          {state.settings.riskyDownloadWarnings && item.risk && <div className="record-details">
            <span className="warning-text">{t('Executable download: .{extension}', { extension: item.risk.extension })}</span>
            {item.risk.origin && <span dir="ltr" className="muted">{item.risk.origin}</span>}
            <span className="muted">{item.risk.publisher ? t('Publisher verified at download: {publisher}', { publisher: item.risk.publisher }) : t('Publisher unverified')}</span>
          </div>}
        </div>
        {item.status === 'progressing' && <IconButton icon="pause" label="Pause download" onClick={() => operate('pause')} />}
        {item.canResume && item.status !== 'progressing' && <IconButton icon="play" label="Resume download" onClick={() => operate('resume')} />}
        {(live || item.route === 'chromium-recovery' && item.canResume) && <IconButton icon="close" label="Cancel download" onClick={() => operate('cancel')} />}
        {item.status === 'completed' && <Button icon="folder" onClick={() => operate('reveal')}>{t('Show in folder')}</Button>}
      </article>;
    })}
  </div>;
}

function Workspaces({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [isolated, setIsolated] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const result = await dispatch(renaming ? { type: 'workspace:rename', id: renaming, name: name.trim() } : { type: 'workspace:create', name: name.trim(), isolated });
    if (result.ok) { setName(''); setRenaming(null); setIsolated(false); }
  }
  if (state.private) return <Empty>{t('Private windows use a temporary workspace.')}</Empty>;
  return <div className="stack">
    {state.primary && <form className="section" onSubmit={save}>
      <h2>{t(renaming ? 'Rename workspace' : 'New workspace')}</h2>
      <div className="form-row"><label>{t('Workspace name')}<input required value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></label>
        {!renaming && <label className="toggle"><input type="checkbox" checked={isolated} onChange={(event) => setIsolated(event.target.checked)} />{t('Separate cookies and sign-ins')}</label>}
        <Button type="submit" className="primary" icon={renaming ? 'check' : 'plus'} disabled={!name.trim()}>{t(renaming ? 'Save name' : 'Create workspace')}</Button>
        {renaming && <Button onClick={() => { setRenaming(null); setName(''); }}>{t('Cancel')}</Button>}
      </div>
    </form>}
    {state.workspaces.map((workspace, index) => <article className="record" key={workspace.id}>
      <button type="button" className="record-details" aria-current={workspace.id === state.workspaceId ? 'true' : undefined} onClick={() => void dispatch({ type: 'workspace:select', id: workspace.id })}><strong>{workspace.name}</strong><span className="muted">{t(workspace.tabCount === 1 ? '1 open tab' : '{count} open tabs', { count: workspace.tabCount })} · {t(workspace.isolated ? 'Separate profile' : 'Shared profile')}{workspace.id === state.workspaceId && ` · ${t('Active')}`}</span></button>
      {state.primary && <><Button onClick={() => { setRenaming(workspace.id); setName(workspace.name); }}>{t('Rename')}</Button>
        <IconButton icon="up" label="Move workspace up" disabled={index === 0} onClick={() => void dispatch({ type: 'workspace:move', id: workspace.id, direction: -1 })} />
        <IconButton icon="down" label="Move workspace down" disabled={index === state.workspaces.length - 1} onClick={() => void dispatch({ type: 'workspace:move', id: workspace.id, direction: 1 })} />
        <IconButton icon="trash" label="Remove workspace" disabled={state.workspaces.length === 1} onClick={() => void dispatch({ type: 'workspace:remove', id: workspace.id })} /></>}
    </article>)}
  </div>;
}

function Tabs({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [edited, setEdited] = useState<string | null>(null);
  const [group, setGroup] = useState('');
  const term = query.trim().toLowerCase();
  const tabs = state.tabs.filter((item) => `${item.title} ${item.url} ${item.group}`.toLowerCase().includes(term));
  function duplicate(tab: TabState) {
    return Boolean(tab.url && state.tabs.some((other) => other.id !== tab.id && other.url === tab.url));
  }
  return <div className="stack">
    <div className="form-row"><SearchField value={query} setValue={setQuery} label="Search tabs" /><Button icon="plus" onClick={() => void dispatch({ type: 'tabs:new' })}>{t('New tab')}</Button>
      <Button icon="history" onClick={() => void dispatch({ type: 'tabs:reopen' })}>{t('Reopen closed tab')}</Button></div>
    {!tabs.length && <Empty>{t('No matching tabs.')}</Empty>}
    {tabs.map((tab) => <article className="record" key={tab.id}>
      <button className="record-details" type="button" onClick={() => void dispatch({ type: 'tabs:select', id: tab.id })}>
        <strong>{tab.url ? tab.title || tab.url : t('New tab')}</strong><span className="muted">{[tab.url, tab.group, duplicate(tab) ? t('Duplicate URL') : '', t(lifecycleLabels[tab.lifecycle])].filter(Boolean).join(' · ')}</span>
        {tab.protections.length > 0 && <span className="muted">{tab.protections.map((reason) => t(protectionLabels[reason])).join(' · ')}</span>}
      </button>
      {edited === tab.id ? <form className="form-row" onSubmit={(event) => {
        event.preventDefault(); void dispatch({ type: 'tabs:group', id: tab.id, name: group.trim() }); setEdited(null);
      }}><label>{t('Group name')}<input maxLength={48} value={group} onChange={(event) => setGroup(event.target.value)} /></label><Button type="submit">{t('Save')}</Button></form> : <Button onClick={() => { setEdited(tab.id); setGroup(tab.group); }}>{t('Set group')}</Button>}
      <label className="field"><span>{t('Parent tab')}</span><select aria-label={t('Parent tab')} value={tab.parentId ?? ''} onChange={(event) => void dispatch({ type: 'tabs:parent', id: tab.id, parentId: event.target.value || null })}><option value="">{t('None')}</option>{state.tabs.filter((entry) => entry.id !== tab.id).map((entry) => <option key={entry.id} value={entry.id}>{entry.url ? entry.title || entry.url : t('New tab')}</option>)}</select></label>
      <IconButton icon="pin" label={tab.pinned ? 'Unpin tab' : 'Pin tab'} pressed={tab.pinned} onClick={() => void dispatch({ type: 'tabs:pin', id: tab.id })} />
      <IconButton icon="shield" label={tab.protected ? 'Remove tab protection' : 'Protect tab'} pressed={Boolean(tab.protected)} onClick={() => void dispatch({ type: 'tabs:protect', id: tab.id, enabled: !tab.protected })} />
      <IconButton icon="split" label="Open in split view" disabled={!tab.url || !state.tabs.some((item) => item.id === state.activeTabId && item.url) || tab.id === state.activeTabId} pressed={tab.id === state.splitTabId} onClick={() => void dispatch({ type: 'tabs:split', id: tab.id })} />
      <IconButton icon="close" label="Close tab" onClick={() => void dispatch({ type: 'tabs:close', id: tab.id })} />
    </article>)}
  </div>;
}

function Privacy({ state, dispatch, active }: { state: Snapshot; dispatch: Dispatch; active: TabState | undefined }) {
  const { t } = useI18n();
  const { enabled, available, blocked, siteBlocked, exception } = state.privacy;
  return <>
    <section className="section">
      <h2>{t('Network filter')}</h2>
      <p className="muted">{t(!available ? 'Filtering unavailable' : enabled ? 'Filtering on' : 'Filtering off')}</p>
      {state.privacy.message && <p className="warning-text">{t(state.privacy.message)}</p>}
      <label className="toggle"><input type="checkbox" checked={enabled} disabled={!available || state.private} onChange={(event) => void dispatch({ type: 'privacy:toggle', enabled: event.target.checked })}/>{t('Block supported ads and trackers')}</label>
      <p>{t('{count} requests blocked', { count: blocked })}</p>
      {active?.url && <>
        <p className="muted">{t('{count} requests blocked on this site', { count: siteBlocked })}</p>
        <label className="toggle"><input type="checkbox" checked={exception} disabled={!enabled || !available || state.private} onChange={(event) => void dispatch({ type: 'privacy:exception', enabled: event.target.checked })}/>{t('Allow requests on this site')}</label>
        {!active.error && !active.loading && <Button icon="trash" onClick={() => void dispatch({ type: 'privacy:clearSiteData' })}>{t('Clear data for this site')}</Button>}
      </>}
      {!!state.privacy.exceptions.length && <div className="stack"><h3>{t('Site exceptions')}</h3>{state.privacy.exceptions.map((hostname) => <div className="record" key={hostname}><span dir="ltr" className="record-details">{hostname}</span><Button disabled={state.private} onClick={() => void dispatch({ type: 'privacy:removeException', hostname })}>{t('Remove exception')}</Button></div>)}</div>}
    </section>
    <section className="section"><h2>{t('Site permissions')}</h2>
      {!state.permissions.length && <Empty>{t('No saved site permissions.')}</Empty>}
      {state.permissions.map((permission) => <div className="record" key={`${permission.origin}:${permission.permission}`}><div className="record-details"><strong>{permission.origin}</strong><span className="muted">{t(permissionCategory[permission.permission])} · {t(permission.decision === 'allow' ? 'Allowed' : 'Blocked')}</span></div><Button onClick={() => void dispatch({ type: 'permission:revoke', origin: permission.origin, permission: permission.permission })}>{t('Revoke')}</Button></div>)}
    </section>
    {state.private && <p className="muted">{t('Private windows keep browsing history off this device’s browser profile. Sites and network operators can still see your activity.')}</p>}
  </>;
}

function Extensions({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [section, setSection] = useState<'extensions' | 'components' | 'models'>('extensions');
  const sections = { extensions: 'Extensions', components: 'AI components', models: 'AI models' } as const;
  return <div className="stack">
    {state.ai && <div className="home-modes" role="group" aria-label={t('Extension Hub section')}>{(Object.keys(sections) as Array<keyof typeof sections>).map((item) => <button key={item} type="button" aria-pressed={section === item} onClick={() => setSection(item)}>{t(sections[item])}</button>)}</div>}
    {state.ai && section === 'components' && <AiComponents ai={state.ai} dispatch={dispatch} />}
    {state.ai && section === 'models' && <AiModels ai={state.ai} dispatch={dispatch} />}
    {section === 'extensions' && <>
    <section className="section"><h2>{t('Chromium extensions')}</h2><p className="muted">{t('Load a compatible unpacked extension from a local folder. Electron supports a subset of Chromium extension APIs.')}</p>
      <div className="button-row"><ContextHelp dispatch={dispatch} topic="extension-compatibility" /></div>
      {state.private ? <Empty>{t('Extensions are unavailable in private windows.')}</Empty> : <div><Button className="primary" icon="folder" onClick={() => void dispatch({ type: 'extension:add' })}>{t('Load unpacked extension')}</Button></div>}
    </section>
    {!state.private && !state.extensions.length && <Empty>{t('No extensions in this profile.')}</Empty>}
    {state.extensions.map((extension) => <article className="record" key={extension.key}>
      <div className="record-details"><strong>{extension.name}</strong><span className="muted">{extension.version} · {t('Manifest {version}', { version: extension.manifestVersion })}</span>{extension.permissions.length > 0 && <span className="muted">{t('Requested permissions')}: {extension.permissions.join(', ')}</span>}{extension.error && <span className="warning-text">{extension.error}</span>}</div>
      <label className="toggle"><input type="checkbox" checked={extension.enabled} onChange={(event) => void dispatch({ type: 'extension:toggle', key: extension.key, enabled: event.target.checked })}/>{t('Enabled')}</label>
      <Button icon="trash" onClick={() => void dispatch({ type: 'extension:remove', key: extension.key })}>{t('Remove extension')}</Button>
    </article>)}
    </>}
  </div>;
}

function Resources({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const size = (kiB: number | null) => kiB === null ? t('Memory unavailable') : `${number.format(kiB / 1024)} MiB`;
  const summary = state.resourceSummary;
  const tabs = new Map(state.tabs.map((tab) => [tab.id, tab.title]));
  const graphics = state.gpu;
  const graphicsLabel = (status: string) => t(status.startsWith('enabled') ? 'Enabled' : status.startsWith('disabled') ? 'Disabled' :
    status.startsWith('unavailable_software') ? 'Software rendering' : 'Unavailable');
  return <div className="stack">
    <h2>{t('Graphics engine')}</h2>
    {graphics ? <div className="stack">
      {graphics.renderer && <span>{graphics.renderer}</span>}
      <span>{t('Hardware acceleration')} · {t(graphics.accelerated ? 'Enabled' : 'Disabled')}</span>
      <span>{t('Canvas 2D')} · {graphicsLabel(graphics.canvas)}</span>
      <span>{t('Rasterization')} · {graphicsLabel(graphics.rasterization)}</span>
      <span>Skia Graphite · {graphicsLabel(graphics.graphite)}</span>
    </div> : <p className="muted">{t('Graphics information unavailable.')}</p>}
    {state.resourceAlert && <section className="section">
      <h2>{t(state.resourceAlert.kind === 'cpu' ? 'High background CPU use' : 'Background tabs under memory pressure')}</h2>
      <div className="button-row">{state.resourceAlert.tabIds.map(id => <Button key={id} onClick={() => void dispatch({ type: 'tabs:select', id })}>{tabs.get(id) ?? t('New tab')}</Button>)}</div>
    </section>}
    <div className="button-row"><Button className="primary" icon="reload" onClick={() => void dispatch({ type: 'resources:refresh' })}>{t('Sample processes')}</Button>
      {state.memory && <span>{t(pressureLabels[state.memory.pressure])}</span>}
    </div>
    <p className="muted">{t('Samples update every two seconds while the monitor is visible. The browser total can count shared memory more than once.')}</p>
    {summary && <p><strong>{t('Browser working set')} · {size(summary.totalWorkingSetKiB)}</strong> · <time dateTime={new Date(summary.sampledAt).toISOString()}>
      {new Intl.DateTimeFormat(language, { timeStyle: 'medium' }).format(summary.sampledAt)}</time></p>}
    {state.memory && <p>{t('Icon cache {size} KiB · {entries} icons · {pending} requests', {
      size: number.format(state.memory.faviconBytes / 1024), entries: state.memory.faviconEntries, pending: state.memory.pendingIcons,
    })}</p>}
    <h2>{t('Processes')}</h2>
    {!state.resources.length && <Empty>{t('Sample processes to view their resource use.')}</Empty>}
    {state.resources.map((process) => <article className="record" key={`${process.pid}:${process.createdAt}`}>
      <div className="record-details"><strong>{process.type}</strong><span className="muted">PID {process.pid}</span></div>
      <span>{t('{percent}% CPU', { percent: number.format(process.cpu) })}</span>
      <span>{t('Working set')} · {size(process.memoryKiB)}</span>
      <span>{t('Private commit')} · {size(process.privateCommitKiB)}</span>
    </article>)}
    {summary && <><h2>{t('Tab process links')}</h2>
      <p className="muted">{t('A tab links to its main renderer. Other frames and workers can run in separate processes.')}</p>
      {summary.tabs.map((tab) => <article className="record" key={tab.id}>
        <div className="record-details"><strong>{tabs.get(tab.id) ?? t('Tabs')}</strong>
          <span className="muted">{[t(lifecycleLabels[tab.lifecycle]), ...tab.protections.map((reason) => t(protectionLabels[reason]))].join(' · ')}</span>
        </div>
        <span>{tab.pid ? `PID ${tab.pid}${tab.shared ? ' · ' + t('Shared renderer') : ''}` : t('Unattributed')}</span>
      </article>)}
    </>}
  </div>;
}

function Reader({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [paper, setPaper] = useState('browser');
  const [size, setSize] = useState(19);
  const [width, setWidth] = useState(690);
  const [spacing, setSpacing] = useState(1.65);
  if (!state.reader) return <Empty>{t('No readable article was found on this page.')}</Empty>;
  const article = state.reader;
  const style = { width, fontSize: size, lineHeight: spacing } as CSSProperties;
  return <>
    <div className="form-row">
      <label>{t('Paper')}<select aria-label={t('Paper')} value={paper} onChange={(event) => setPaper(event.target.value)}><option value="browser">{t('Browser theme')}</option><option value="light">{t('Light')}</option><option value="dark">{t('Dark')}</option></select></label>
      <label>{t('Text size')}<input type="range" min={14} max={30} value={size} onChange={(event) => setSize(Number(event.target.value))} /></label>
      <label>{t('Column width')}<input type="range" min={420} max={940} value={width} onChange={(event) => setWidth(Number(event.target.value))} /></label>
      <label>{t('Line spacing')}<input type="range" min={1.25} max={2.1} step={.05} value={spacing} onChange={(event) => setSpacing(Number(event.target.value))} /></label>
      <Button icon="back" onClick={() => void dispatch({ type: 'panel', panel: 'browse' })}>{t('Back to original')}</Button>
    </div>
    <article className="reader-article" data-paper={paper}><div className="reader-copy" style={style}>
      <h2>{article.title}</h2>
      {article.byline && <p>{article.byline}</p>}
      <button type="button" className="text-button source-link" onClick={() => void dispatch({ type: 'panel', panel: 'browse' })}>{article.url}</button>
      {article.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    </div></article>
  </>;
}

export function PanelContents({ state, dispatch, setPreview, pdf, active, focusSection }: {
  state: Snapshot;
  dispatch: Dispatch;
  setPreview: (theme: CustomTheme | null) => void;
  pdf: PdfDocument | null;
  active: TabState | undefined;
  focusSection: string | null;
}) {
  const { t } = useI18n();
  useLayoutEffect(() => {
    const target = state.helpTarget ? helpTargets[state.helpTarget] : null;
    const destination = target && target.panel === state.panel
      ? ('heading' in target ? target.heading : 'panel-title')
      : state.panel === 'settings' ? focusSection : null;
    if (destination) {
      const heading = document.getElementById(destination) ?? document.getElementById('panel-title');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'start' });
    }
  }, [state.panel, state.helpTarget, focusSection]);
  const [title, icon] = panelNames[state.panel];
  let contents: ReactNode;
  switch (state.panel) {
    case 'settings': contents = <Settings state={state} dispatch={dispatch} setPreview={setPreview} />; break;
    case 'ai': contents = <AiSettings state={state} dispatch={dispatch} />; break;
    case 'ai-models': contents = <ModelHub state={state} dispatch={dispatch} />; break;
    case 'languages': contents = <LanguageManager state={state} dispatch={dispatch} />; break;
    case 'workspaces': contents = <Workspaces state={state} dispatch={dispatch} />; break;
    case 'tabs': contents = <Tabs state={state} dispatch={dispatch} />; break;
    case 'history': contents = <History state={state} dispatch={dispatch} />; break;
    case 'bookmarks': contents = <Bookmarks state={state} dispatch={dispatch} />; break;
    case 'downloads': contents = <Downloads state={state} dispatch={dispatch} />; break;
    case 'privacy': contents = <Privacy state={state} dispatch={dispatch} active={active} />; break;
    case 'extensions': contents = <Extensions state={state} dispatch={dispatch} />; break;
    case 'resources': contents = <Resources state={state} dispatch={dispatch} />; break;
    case 'reader': contents = <Reader state={state} dispatch={dispatch} />; break;
    case 'pdf': contents = <div className="stack">
      <div className="button-row"><Button icon="folder" onClick={() => void dispatch({ type: 'pdf:open' })}>{t('Open PDF file')}</Button></div>
      {pdf ? <Suspense fallback={<p role="status">{t('Opening PDF…')}</p>}><PdfViewer value={pdf} dispatch={dispatch} /></Suspense> : <Empty>{t('Choose a PDF file to start reading.')}</Empty>}
    </div>; break;
    case 'help': contents = <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
      <HelpCenter key={state.workspaceId} state={state} dispatch={dispatch} />
    </Suspense>; break;
    default: contents = <GoTo panel="settings" dispatch={dispatch} />;
  }
  return <main className="panel-shell" aria-label={t(title)}><div className="panel-inner">
    <header className="panel-header"><Icon name={icon} size={23} className="panel-icon" /><h1 id="panel-title" tabIndex={-1}>{t(title)}</h1><IconButton icon="close" label="Close panel" onClick={() => void dispatch({ type: 'panel', panel: 'browse' })} /></header>
    {contents}
  </div></main>;
}
