import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent, RefObject } from 'react';
import type { Action, Panel, Snapshot, TabState } from '../shared/contracts';
import { useI18n } from './i18n';
import { canUnload, lifecycleLabels } from './memory';
import { isUpperMode } from '../shared/memory-profiles';
import { panelNames, type Dispatch } from './ui';
import { BrandMark, Icon, IconButton } from './visuals';

export type PopupState = { kind: 'main' | 'site' | 'workspace' | 'tab'; x: number; y: number; tabId?: string };
type SetPopup = (popup: PopupState | null) => void;

export function anchorPopup(button: HTMLElement | null, kind: PopupState['kind'], right = false): PopupState {
  const bound = button?.getBoundingClientRect();
  return { kind, x: right ? Math.max(8, (bound?.right ?? window.innerWidth - 7) - 246) : bound?.left ?? 8, y: (bound?.bottom ?? 85) + 5 };
}

export function securityFor(tab: TabState | undefined) {
  if (tab?.error) return { icon: 'warning', label: 'Page unavailable', risky: true };
  if (!tab?.url) return { icon: 'search', label: 'Address bar', risky: false };
  try {
    if (new URL(tab.url).protocol === 'https:') return { icon: 'lock', label: 'HTTPS connection', risky: false };
    if (new URL(tab.url).protocol === 'http:') return { icon: 'warning', label: 'Not secure', risky: true };
  } catch { /* Unsupported or empty URL. */ }
  return { icon: 'globe', label: 'Connection information', risky: false };
}

export function visibleOrigin(url: string) {
  try { return new URL(url).origin; }
  catch { return url; }
}

function TabButton({ tab, state, dispatch, setPopup, dragging, setDragging }: {
  tab: TabState;
  state: Snapshot;
  dispatch: Dispatch;
  setPopup: SetPopup;
  dragging: string | null;
  setDragging: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const selected = state.activeTabId === tab.id;
  const split = state.splitTabId === tab.id;
  const [dragOver, setDragOver] = useState(false);
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const title = tab.url ? tab.title || tab.url : t('New tab');
  const parent = state.tabs.find((entry) => entry.id === tab.parentId);
  const status = ['lazy', 'discarded', 'inactive', 'restoring', 'crashed', 'failed'].includes(tab.lifecycle) ? t(lifecycleLabels[tab.lifecycle]) : '';
  const label = [title, tab.pinned ? t('Pinned') : '', split ? t('Split view') : '', status,
    tab.audioMuted ? t('Tab muted') : '',
    tab.keepActive === 'effective' ? t('Kept active') : tab.keepActive === 'parked' ? t('Assignment paused') : '',
    tab.protected || tab.originProtected ? t('Protected tab') : '', tab.loading ? t('Loading…') : '', tab.group,
    parent ? t('Under {title}', { title: parent.title || parent.url || t('New tab') }) : ''].filter(Boolean).join(' · ');
  const favicon = failedIcon === tab.favicon || !tab.favicon || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(tab.favicon) ? null : tab.favicon;
  useEffect(() => { if (selected) tabRef.current?.closest('.tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [selected]);

  function showMenu(event: MouseEvent) {
    event.preventDefault();
    const bound = event.currentTarget.getBoundingClientRect();
    const keyboard = event.clientY === 0 && event.clientX === 0;
    setPopup({ kind: 'tab', tabId: tab.id, x: keyboard ? bound.left : event.clientX, y: keyboard ? bound.bottom + 4 : event.clientY });
  }

  return <div className={`tab${dragOver ? ' is-drag-over' : ''}`} data-pinned={tab.pinned} data-child={Boolean(tab.parentId)} data-grouped={Boolean(tab.group)} draggable="true" onContextMenu={showMenu}
    onDragStart={(event) => { event.dataTransfer.setData('text/x-sapifortis-tab', tab.id); event.dataTransfer.effectAllowed = 'move'; setDragging(tab.id); }}
    onDragOver={(event) => { if (dragging && dragging !== tab.id) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDragOver(true); } }}
    onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragOver(false); }}
    onDragEnd={() => { setDragging(null); setDragOver(false); }}
    onDrop={(event) => {
      event.preventDefault();
      if (dragging && dragging !== tab.id && event.dataTransfer.getData('text/x-sapifortis-tab') === dragging) void dispatch({ type: 'tabs:move', id: dragging, before: tab.id });
      setDragging(null); setDragOver(false);
    }}
    onAuxClick={(event) => { if (event.button === 1) void dispatch({ type: 'tabs:close', id: tab.id }); }}>
    <button className="tab-select" ref={tabRef} type="button" title={label} aria-label={label} aria-current={selected ? 'page' : undefined} aria-pressed={split || undefined}
      onClick={() => void dispatch({ type: 'tabs:select', id: tab.id })}
      onKeyDown={(event) => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        setPopup({ ...anchorPopup(event.currentTarget, 'tab'), tabId: tab.id });
      }}>
      <span className="tab-art">
        {tab.loading ? <Icon name="orbital" size={17} className="orbital" /> :
          tab.discarded || tab.protected || tab.originProtected || tab.keepActive === 'effective' ? <Icon name={tab.discarded ? 'pause' : tab.keepActive === 'effective' ? 'check' : 'shield'} size={16} className="fallback" /> :
          favicon ? <img className="favicon" alt="" src={favicon} onError={() => setFailedIcon(favicon)} /> : <Icon name={tab.pinned ? 'pin' : 'molecule'} size={16} className="fallback" />}
      </span><span className="tab-title" dir="auto">{title}</span>
      {tab.audioMuted && <Icon name="volume-off" size={14} />}
      {tab.group && !tab.pinned && <span className="tab-group-label" aria-hidden="true">{tab.group}</span>}
    </button>
    <IconButton className="tab-close" icon="close" size={13} label={t('Close {title}', { title })} onClick={() => void dispatch({ type: 'tabs:close', id: tab.id })} />
  </div>;
}

function TabStrip({ state, dispatch, setPopup, vertical = false }: { state: Snapshot; dispatch: Dispatch; setPopup: SetPopup; vertical?: boolean }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const { t } = useI18n();
  const form = vertical ? 'vertical' : 'horizontal';
  const workspace = state.workspaces.find((item) => item.id === state.workspaceId);
  return <div className={`tabs-${form}`} role="group" aria-label={t('Open tabs')} data-workspace={workspace?.id}>
    {state.tabs.map((tab) => <TabButton key={tab.id} tab={tab} state={state} dispatch={dispatch} setPopup={setPopup} dragging={dragging} setDragging={setDragging} />)}
  </div>;
}

export function TitleBar({ state, dispatch, setPopup }: { state: Snapshot; dispatch: Dispatch; setPopup: SetPopup }) {
  const { t } = useI18n();
  return <div className="topline">
    <button className="icon-button top-home" type="button" title={t('Home')} aria-label={t('Home')} onClick={() => void dispatch({ type: 'home' })}><BrandMark /></button>
    {!state.settings.verticalTabs && <><TabStrip state={state} dispatch={dispatch} setPopup={setPopup} /><IconButton className="new-tab-top" label="New tab" icon="new-tab" onClick={() => void dispatch({ type: 'tabs:new' })} /></>}
    {state.settings.verticalTabs && <span className="chrome-title">Sapifortis</span>}
  </div>;
}

export function VerticalRail({ state, dispatch, setPopup }: { state: Snapshot; dispatch: Dispatch; setPopup: SetPopup }) {
  const { t } = useI18n();
  const title = state.workspaces.find((workspace) => workspace.id === state.workspaceId)?.name ?? t('Private');
  return <aside className="vertical-rail" aria-label={t('Vertical tabs')}>
    <button type="button" className="workspace-title" title={t('Workspaces')} onClick={(event) => setPopup(anchorPopup(event.currentTarget, 'workspace'))}><Icon name="workspace" /><span>{title}</span><Icon name="down" size={13} /></button>
    <TabStrip state={state} dispatch={dispatch} setPopup={setPopup} vertical />
    <button className="text-button vertical-new" type="button" aria-label={t('New tab')} onClick={() => void dispatch({ type: 'tabs:new' })}><Icon name="new-tab" size={16} /><span>{t('New tab')}</span></button>
  </aside>;
}

export function Navigation({ state, active, dispatch, setPopup, inputRef, value, location, setValue, aiOpen, onToggleAi }: {
  state: Snapshot;
  active: TabState | undefined;
  dispatch: Dispatch;
  setPopup: SetPopup;
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  location: string;
  setValue: (value: string) => void;
  aiOpen: boolean;
  onToggleAi: () => void;
}) {
  const { t } = useI18n();
  const security = securityFor(active);
  const edited = state.panel === 'help' || value !== location;
  const indicator = edited ? { icon: 'search', label: 'Address bar', risky: false } : security;
  const bookmarked = state.activeBookmarked;
  const siteRef = useRef<HTMLDivElement>(null);
  const popup = (kind: PopupState['kind'], id: string) => () => setPopup(anchorPopup(window.document.getElementById(id), kind, kind !== 'site'));
  const reloadIcon = active?.loading ? 'close' : 'reload';
  const reloadAction = active?.loading ? 'stop' : 'reload';

  async function navigate(event: FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    const result = await dispatch({ type: 'navigate', input: value.trim() });
    if (result.ok) inputRef.current?.blur();
  }

  return <div className="navline">
    <div className="navigation" role="group" aria-label={t('Navigation')}>
      <IconButton icon="back" label="Back" disabled={!active?.canGoBack} onClick={() => void dispatch({ type: 'back' })} />
      <IconButton className="forward-button" icon="forward" label="Forward" disabled={!active?.canGoForward} onClick={() => void dispatch({ type: 'forward' })} />
      <IconButton icon={reloadIcon} label={active?.loading ? 'Stop loading' : 'Reload'} disabled={!active?.url && !active?.loading} onClick={() => void dispatch({ type: reloadAction })} />
    </div>
    {state.private && <div title={t('Private window')} className="private-badge"><Icon name="private" size={19} /><span>{t('Private')}</span></div>}
    <form className="omnibox" onSubmit={navigate}>
      <div ref={siteRef}><IconButton icon={indicator.icon} label={indicator.label} className={indicator.risky ? 'insecure' : ''} onClick={() => active?.url && !edited ? setPopup(anchorPopup(siteRef.current, 'site')) : inputRef.current?.focus()} /></div>
      {indicator.risky && active?.url && <span className="connection-label">{t(indicator.label)}</span>}
      <input aria-label={t('Search or enter a URL')} placeholder={t('Search or enter a URL')} autoComplete="off" spellCheck={false} maxLength={2048} dir="ltr" ref={inputRef} value={value}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => setValue(location)}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape') { setValue(location); event.currentTarget.blur(); } }} />
    </form>
    <div className="nav-actions" role="group" aria-label={t('Browser tools')}>
      <IconButton icon="bookmark" label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'} className="nav-emphasis" disabled={!active?.url || Boolean(active.error)} pressed={bookmarked} onClick={() => void dispatch({ type: 'bookmark:toggle' })} />
      <span id="workspace-trigger" className="secondary-chrome"><IconButton icon="workspace" label="Workspaces" onClick={popup('workspace', 'workspace-trigger')} /></span>
      <IconButton icon="extensions" label="Extension Hub" className="secondary-chrome" onClick={() => void dispatch({ type: 'panel', panel: 'extensions' })} />
      {!state.private && state.panel === 'browse' && <IconButton icon="ai-core" label={aiOpen ? 'Close AI sidebar' : 'Open AI sidebar'} pressed={aiOpen} onClick={onToggleAi} />}
      <IconButton icon="shield" label="Privacy Shield" className="nav-emphasis compact-chrome" pressed={state.panel === 'privacy'} onClick={() => void dispatch({ type: 'panel', panel: state.panel === 'privacy' ? 'browse' : 'privacy' })} />
      {state.splitTabId && <IconButton icon="split" label="Close split view" pressed onClick={() => void dispatch({ type: 'tabs:unsplit' })} />}
      <span id="main-menu-trigger"><IconButton icon="more" label="Browser menu" onClick={popup('main', 'main-menu-trigger')} /></span>
    </div>
  </div>;
}

export function Popup({ popup, close, state, active, dispatch, openFind }: {
  popup: PopupState;
  close: () => void;
  state: Snapshot;
  active: TabState | undefined;
  dispatch: Dispatch;
  openFind: () => void;
}) {
  const { t } = useI18n();
  const element = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: Math.min(popup.x, window.innerWidth - 256), top: popup.y });
  const security = securityFor(active);
  const tab = state.tabs.find((entry) => entry.id === popup.tabId);
  const tabIndex = tab ? state.tabs.indexOf(tab) : -1;
  const previousTab = tabIndex > 0 ? state.tabs[tabIndex - 1] : undefined;
  const nextTab = tabIndex >= 0 ? state.tabs[tabIndex + 1] : undefined;

  useEffect(() => {
    const current = element.current;
    if (!current) return;
    const prior = window.document.activeElement;
    const toFit = current.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(popup.x, window.innerWidth - toFit.width - 8)), top: Math.max(4, Math.min(popup.y, window.innerHeight - toFit.height - 8)) });
    current.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    return () => { if (prior instanceof HTMLElement && prior.isConnected) prior.focus(); };
  }, [popup]);

  function operate(action: Action) { close(); void dispatch(action); }
  const item = (label: string, icon: string, action: Action, disabled = false) => <button role="menuitem" type="button" key={label} disabled={disabled} onClick={() => operate(action)}><Icon name={icon} size={16} />{t(label)}</button>;
  const panel = (id: Panel) => item(panelNames[id][0], panelNames[id][1], { type: 'panel', panel: id });
  const button = (label: string, icon: string, onClick: () => void) => <button role="menuitem" type="button" onClick={onClick}><Icon name={icon} size={16} />{t(label)}</button>;
  function keys(event: KeyboardEvent) {
    const controls = [...(element.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const index = controls.indexOf(window.document.activeElement as HTMLButtonElement);
    if (!controls.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length;
      controls[target]?.focus();
    }
    if (event.key === 'Tab') close();
  }

  const origin = visibleOrigin(active?.url ?? '');
  return <>
    <div className="popup-scrim" onClick={close} onContextMenu={(event) => { event.preventDefault(); close(); }} />
    <div className="popup" role="menu" aria-label={t({ main: 'Browser menu', tab: 'Tab actions', site: 'Connection information', workspace: 'Workspaces' }[popup.kind])} ref={element} onKeyDown={keys} style={position}>
      {popup.kind === 'main' && <>
        {item('New tab', 'new-tab', { type: 'tabs:new' })}
        {item('New window', 'new-window', { type: 'window:new' })}
        {item('New private window', 'private', { type: 'window:private' })}
        <hr aria-hidden="true" />
        {(['tabs', 'workspaces', 'bookmarks', 'history', 'downloads'] as const).map(panel)}
        <hr aria-hidden="true" />
        {active?.url && !active.error && button('Find on page', 'search', () => { close(); openFind(); })}
        {item('Reader Mode', 'reader', { type: 'reader:open' }, !active?.url || Boolean(active.error))}
        {panel('pdf')}
        {panel('privacy')}
        {panel('extensions')}
        {panel('resources')}
        {item(state.settings.verticalTabs ? 'Use horizontal tabs' : 'Use vertical tabs', 'sidebar', { type: 'settings', patch: { verticalTabs: !state.settings.verticalTabs } })}
        {active?.url && <div className="menu-zoom"><span>{t('Page zoom')} {Math.round(active.zoom * 100)}%</span><IconButton icon="minus" label="Zoom out" onClick={() => operate({ type: 'zoom', delta: -1 })} /><IconButton icon="reload" label="Reset zoom" onClick={() => operate({ type: 'zoom', delta: 0 })} /><IconButton icon="plus" label="Zoom in" onClick={() => operate({ type: 'zoom', delta: 1 })} /></div>}
        <hr aria-hidden="true" />
        {!state.private && panel('ai-models')}
        {!state.private && panel('languages')}
        {panel('settings')}
        {panel('help')}
      </>}
      {popup.kind === 'workspace' && <>
        {state.workspaces.map((workspace) => <button key={workspace.id} type="button" role="menuitemradio" aria-checked={workspace.id === state.workspaceId} onClick={() => operate({ type: 'workspace:select', id: workspace.id })}><Icon name={workspace.id === state.workspaceId ? 'check' : 'workspace'} size={16} />{workspace.name}</button>)}
        {item('Manage workspaces', 'settings', { type: 'panel', panel: 'workspaces' })}
      </>}
      {popup.kind === 'site' && <>
        <div className="connection-card"><strong><Icon name={security.icon} size={16} />{t(security.label)}</strong><p dir="ltr">{origin}</p>{active?.error && <p className="warning-text">{active.error}</p>}</div>
        {panel('privacy')}
        {active?.url && item(active.originProtected ? 'Remove site protection' : 'Protect this site', 'shield',
          { type: 'tabs:protectOrigin', id: active.id, origin, enabled: !active.originProtected }, active.loading || Boolean(active.error))}
      </>}
      {popup.kind === 'tab' && tab && <>
        {item(tab.pinned ? 'Unpin tab' : 'Pin tab', 'pin', { type: 'tabs:pin', id: tab.id })}
        {item(tab.audioMuted ? 'Unmute tab' : 'Mute tab', tab.audioMuted ? 'volume' : 'volume-off',
          { type: 'tabs:mute', id: tab.id, muted: !tab.audioMuted })}
        {tab.keepActive !== 'none'
          ? item('Use automatic timeout', 'pause', { type: 'tabs:keepActive', id: tab.id, enabled: false })
          : tab.url && isUpperMode(state.settings.memoryMode) && (
            state.keepActive.used < state.keepActive.capacity
              ? item('Keep active indefinitely', 'check', { type: 'tabs:keepActive', id: tab.id, enabled: true })
              : item('Manage keep-active slots', 'settings', { type: 'panel', panel: 'settings' })
          )}
        {tab.url && tab.keepActive !== 'effective' && state.keepActive.capacity > 0 &&
          state.keepActive.used === state.keepActive.capacity &&
          state.keepActive.assignments.filter((assignment) => assignment.effective).map(({ key, title }) =>
            <button key={key} role="menuitem" type="button" onClick={() => operate({ type: 'tabs:keepActive', id: tab.id, enabled: true, replace: key })}>
              <Icon name="check" size={16} />{t('Keep active in place of {title}', { title: title || t('Tab in another window or workspace') })}
            </button>)}
        {item(tab.protected ? 'Remove tab protection' : 'Protect tab', 'shield', { type: 'tabs:protect', id: tab.id, enabled: !tab.protected })}
        {tab.url && item(tab.originProtected ? 'Remove site protection' : 'Protect this site', 'lock',
          { type: 'tabs:protectOrigin', id: tab.id, origin: visibleOrigin(tab.url), enabled: !tab.originProtected }, tab.loading || Boolean(tab.error))}
        {item('Duplicate tab', 'molecule', { type: 'tabs:duplicate', id: tab.id })}
        {previousTab && item(state.settings.verticalTabs ? 'Move tab up' : 'Move tab left', state.settings.verticalTabs ? 'up' : 'back', { type: 'tabs:move', id: tab.id, before: previousTab.id })}
        {nextTab && item(state.settings.verticalTabs ? 'Move tab down' : 'Move tab right', state.settings.verticalTabs ? 'down' : 'forward', { type: 'tabs:move', id: nextTab.id, before: tab.id })}
        {state.splitTabId === tab.id ? item('Close split view', 'split', { type: 'tabs:unsplit' }) : item('Open in split view', 'split', { type: 'tabs:split', id: tab.id }, !tab.url || !active?.url || tab.id === state.activeTabId)}
        {item('Put tab to sleep', 'pause', { type: 'tabs:discard', id: tab.id }, !canUnload(tab))}
        {item('Close tab', 'close', { type: 'tabs:close', id: tab.id })}
        {item('Reopen closed tab', 'history', { type: 'tabs:reopen' })}
      </>}
    </div>
  </>;
}
