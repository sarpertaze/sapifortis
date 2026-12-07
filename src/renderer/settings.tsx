import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  bookmarkSources, builtinThemes, defaultHomeSettings, defaultHomeWidgets, downloadLimitRange, historySources, isDownloadLimit, passwordSources, themePalettes, type Action, type BackupSection,
  type BookmarkSource, type BuiltinTheme, type CustomTheme, type HistorySource, type PasswordSource, type Settings as Preferences,
  type Snapshot, type ThemeColors,
} from '../shared/contracts';
import { contrastRatio, hasAccessibleThemeColors } from '../shared/theme-colors';
import { httpException } from '../shared/http-navigation';
import { AiSettings } from './ai';
import { SearchEngineOptions } from './home';
import { Notes, widgetPresentation } from './home-widgets';
import { useI18n } from './i18n';
import { swatchStyle } from './theme';
import { Button, Empty, themeNames, type Dispatch } from './ui';
import { Icon, IconButton } from './visuals';

const colorNames: Record<keyof ThemeColors, string> = { background: 'Background', surface: 'Surface', accent: 'Accent', text: 'Text' };
const backupSections: BackupSection[] = ['settings', 'bookmarks', 'history', 'workspaces', 'themes', 'home', 'extensions'];
const backupLabels: Record<BackupSection, string> = { settings: 'Settings', bookmarks: 'Bookmarks', history: 'History', workspaces: 'Workspaces', themes: 'Themes', home: 'Home', extensions: 'Extension registry' };

function Swatch({ colors }: { colors: ThemeColors }) {
  return <span className="theme-sample" style={swatchStyle(colors)} aria-hidden="true"><span /><span /><span /></span>;
}

function PersistentRange({ label, value, min, max, update }: { label: string; value: number; min: number; max: number; update: (value: number) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  function commit() { if (draft !== value) update(draft); }
  return <label className="field">{t(label, { percent: draft })}<input type="range" min={min} max={max} value={draft} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></label>;
}

function ThemeLab({ state, dispatch, setPreview }: { state: Snapshot; dispatch: Dispatch; setPreview: (theme: CustomTheme | null) => void }) {
  const { t, language } = useI18n();
  const [id, setId] = useState<CustomTheme['id'] | null>(null);
  const [name, setName] = useState('');
  const [colors, setColors] = useState<ThemeColors>(themePalettes.midnight);
  const [radius, setRadius] = useState(10);
  const exists = id && state.themes.some((theme) => theme.id === id);
  const textRatio = Math.min(contrastRatio(colors.text, colors.background), contrastRatio(colors.text, colors.surface));
  const accentRatio = Math.min(contrastRatio(colors.accent, colors.background), contrastRatio(colors.accent, colors.surface));
  const passes = hasAccessibleThemeColors(colors);
  const formatRatio = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });

  function load(theme: CustomTheme | undefined) {
    setId(theme?.id ?? null);
    setName(theme?.name ?? '');
    setColors(theme?.colors ?? themePalettes.midnight);
    setRadius(theme?.radius ?? 10);
    setPreview(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !passes) return;
    const next: CustomTheme = { id: id ?? `custom:${crypto.randomUUID()}`, name: name.trim(), colors, radius };
    const result = await dispatch({ type: 'theme:save', theme: next });
    if (result.ok) {
      setId(next.id);
      setPreview(null);
      await dispatch({ type: 'settings', patch: { theme: next.id } });
    }
  }

  return <section className="section">
    <h2>{t('Theme Laboratory')}</h2>
    <div className="form-row">
      <label>{t('Saved themes')}<select aria-label={t('Saved themes')} value={id ?? ''} onChange={(event) => load(state.themes.find((item) => item.id === event.target.value))}>
        <option value="">{t('New custom theme')}</option>
        {id && !state.themes.some((theme) => theme.id === id) && <option value={id}>{name}</option>}
        {state.themes.map((theme) => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
      </select></label>
      <Button icon="download" onClick={() => void dispatch({ type: 'theme:import' })}>{t('Import theme')}</Button>
      {exists && <Button icon="external" onClick={() => void dispatch({ type: 'theme:export', id })}>{t('Export theme')}</Button>}
      {exists && <Button icon="trash" className="danger" onClick={() => { setPreview(null); void dispatch({ type: 'theme:delete', id }); }}>{t('Delete theme')}</Button>}
    </div>
    <form className="stack" onSubmit={save}>
      <div className="form-row">
        <label>{t('Theme name')}<input required value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></label>
        <label>{t('Base palette')}<select aria-label={t('Base palette')} value="" onChange={(event) => { if (event.target.value) setColors(themePalettes[event.target.value as BuiltinTheme]); }}><option value="">{t('Use a built-in palette')}</option>{builtinThemes.map((theme) => <option key={theme} value={theme}>{t(themeNames[theme])}</option>)}</select></label>
        <label>{t('Corner radius')}<input type="number" value={radius} min={0} max={24} onChange={(event) => setRadius(Math.max(0, Math.min(24, Number(event.target.value))))} /></label>
      </div>
      <div className="form-row">
        {(Object.keys(colorNames) as (keyof ThemeColors)[]).map((color) => <label className="field" key={color}>{t(colorNames[color])}<input type="color" value={colors[color]} onChange={(event) => setColors({ ...colors, [color]: event.target.value })} /></label>)}
      </div>
      <Swatch colors={colors} />
      <p className={passes ? 'muted' : 'warning-text'}>{t('Contrast: text {text}:1, accent {accent}:1', { text: formatRatio.format(textRatio), accent: formatRatio.format(accentRatio) })}</p>
      {!passes && <p className="warning-text">{t('Use at least 4.5:1 text contrast and 3:1 accent contrast on the background and surface.')}</p>}
      <div className="button-row">
        <Button disabled={!passes} onClick={() => setPreview({ id: id ?? 'custom:preview', name: name.trim() || t('Theme preview'), colors, radius })}>{t('Preview theme')}</Button>
        <Button onClick={() => setPreview(null)}>{t('Close preview')}</Button>
        <Button onClick={() => { setColors(themePalettes.midnight); setRadius(10); setPreview(null); }}>{t('Reset colors and radius')}</Button>
        <Button className="primary" type="submit" disabled={!passes || !name.trim()}>{t('Save and apply')}</Button>
      </div>
    </form>
  </section>;
}

function WidgetSettings({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [resetting, setResetting] = useState(false);
  const movableWidgets = state.widgets.filter((widget) => widget.id !== 'shortcuts');
  function move(id: string, direction: -1 | 1) {
    const widgets = [...state.widgets];
    const position = movableWidgets.findIndex((widget) => widget.id === id);
    const index = widgets.findIndex((widget) => widget.id === id);
    const target = widgets.findIndex((widget) => widget.id === movableWidgets[position + direction]?.id);
    if (index === -1 || target === -1) return;
    [widgets[index], widgets[target]] = [widgets[target], widgets[index]];
    void dispatch({ type: 'widgets', widgets });
  }
  return <div className="stack">
    <h3>{t('Home widgets')}</h3>
    {state.widgets.map((widget) => {
      const [name, icon, description] = widgetPresentation[widget.id];
      const widgetName = t(name);
      return <div className="record widget-setting" key={widget.id}>
      <div className="record-details"><label className="toggle"><input type="checkbox" checked={widget.visible} onChange={(event) => void dispatch({ type: 'widgets', widgets: state.widgets.map((entry) => entry.id === widget.id ? { ...entry, visible: event.target.checked } : entry) })}/><Icon name={icon} size={15} />{widgetName}</label><span className="muted">{t(description)}</span></div>
      {widget.id !== 'shortcuts' && <>
        <div className="button-row"><select className="field" aria-label={`${t('Widget width')} · ${widgetName}`} value={widget.span} onChange={(event) => void dispatch({ type: 'widgets', widgets: state.widgets.map((entry) => entry.id === widget.id ? { ...entry, span: Number(event.target.value) as 1 | 2 } : entry) })}><option value={1}>{t('Single width')}</option><option value={2}>{t('Double width')}</option></select>
        <button className="icon-button" type="button" aria-label={`${t('Move up')} · ${widgetName}`} disabled={widget.id === movableWidgets[0]?.id} onClick={() => move(widget.id, -1)}><Icon name="up" size={17} /></button>
        <button className="icon-button" type="button" aria-label={`${t('Move down')} · ${widgetName}`} disabled={widget.id === movableWidgets.at(-1)?.id} onClick={() => move(widget.id, 1)}><Icon name="down" size={17} /></button></div>
      </>}
    </div>; })}
    <div className="button-row">
      {resetting ? <><Button className="danger" onClick={async () => {
        if ((await dispatch({ type: 'widgets', widgets: defaultHomeWidgets() })).ok) setResetting(false);
      }}>{t('Confirm widget reset')}</Button><Button onClick={() => setResetting(false)}>{t('Cancel')}</Button></> : <Button onClick={() => setResetting(true)}>{t('Reset widgets to defaults')}</Button>}
    </div>
  </div>;
}

function ShortcutSettings({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  function reset() { setId(null); setName(''); setUrl(''); }

  async function save(event: FormEvent) {
    event.preventDefault();
    const edited = { id: id ?? crypto.randomUUID(), name: name.trim(), url: url.trim() };
    if (!edited.name || !edited.url) return;
    const shortcuts = id ? state.shortcuts.map((item) => item.id === id ? edited : item) : [...state.shortcuts, edited];
    if ((await dispatch({ type: 'shortcuts', shortcuts })).ok) reset();
  }

  return <div className="stack">
    <h3>{t('Shortcuts')}</h3>
    {!state.shortcuts.length && <Empty>{t('No shortcuts yet.')}</Empty>}
    {state.shortcuts.map((shortcut) => <div className="record" key={shortcut.id}>
      <div className="record-details"><strong>{shortcut.name}</strong><span className="muted">{shortcut.url}</span></div>
      <Button onClick={() => { setId(shortcut.id); setName(shortcut.name); setUrl(shortcut.url); }}>{t('Edit')}</Button>
      <IconButton icon="trash" label="Remove shortcut" onClick={() => {
        if (id === shortcut.id) reset();
        void dispatch({ type: 'shortcuts', shortcuts: state.shortcuts.filter((item) => item.id !== shortcut.id) });
      }} />
    </div>)}
    <form className="form-row" onSubmit={save}>
      <label>{t('Shortcut name')}<input maxLength={60} required value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>{t('Website URL')}<input type="url" maxLength={2048} required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" /></label>
      <Button className="primary" type="submit" icon={id ? 'check' : 'plus'}>{t(id ? 'Save shortcut' : 'Add shortcut')}</Button>
      {id && <Button onClick={reset}>{t('Cancel')}</Button>}
    </form>
  </div>;
}

function TransferSettings({ dispatch }: { dispatch: Dispatch }) {
  const { t } = useI18n();
  const [category, setCategory] = useState<'bookmarks' | 'history' | 'passwords'>('bookmarks');
  const [bookmarkSource, setBookmarkSource] = useState<BookmarkSource>('html');
  const [historySource, setHistorySource] = useState<HistorySource>('json');
  const [passwordSource, setPasswordSource] = useState<PasswordSource>('csv');
  const sourceLabels = {
    html: 'Bookmarks HTML file', json: 'Sapifortis history JSON', csv: 'Browser password CSV', protected: 'Protected Sapifortis archive',
    chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave',
  };
  const options = (sources: readonly (keyof typeof sourceLabels)[]) =>
    sources.map((source) => <option key={source} value={source}>{t(sourceLabels[source])}</option>);
  const actions: Record<typeof category, { import: Action; export: Action; label: string; description: string }> = {
    bookmarks: {
      import: { type: 'bookmark:importBrowser', source: bookmarkSource },
      export: { type: 'bookmark:export' }, label: 'Export HTML',
      description: 'Transfer bookmarks with an HTML file from Chrome, Edge, Brave or Firefox. For Chrome, Edge and Brave, you can also select a local profile folder.',
    },
    history: {
      import: { type: 'history:import', source: historySource },
      export: { type: 'history:export' }, label: 'Export history',
      description: 'Use a Sapifortis history file or select a supported Chrome, Edge or Brave profile. Windows verification is required.',
    },
    passwords: {
      import: { type: 'passwords:import', source: passwordSource },
      export: { type: 'passwords:export' }, label: 'Export encrypted passwords',
      description: 'Use a CSV exported by your browser or a protected Sapifortis archive. Sapifortis saves passwords encrypted for this Windows account and verifies your Windows identity before transfer.',
    },
  };
  const active = actions[category];
  return <section className="section">
    <h2>{t('Import & Export')}</h2>
    <div className="form-row">
      <label>{t('Data to transfer')}<select value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
        <option value="bookmarks">{t('Bookmarks')}</option><option value="history">{t('Browsing history')}</option>
        <option value="passwords">{t('Passwords')}</option>
      </select></label>
      <label>{t('Import source')}
        {category === 'bookmarks' && <select value={bookmarkSource} onChange={(event) => setBookmarkSource(event.target.value as BookmarkSource)}>{options(bookmarkSources)}</select>}
        {category === 'history' && <select value={historySource} onChange={(event) => setHistorySource(event.target.value as HistorySource)}>{options(historySources)}</select>}
        {category === 'passwords' && <select value={passwordSource} onChange={(event) => setPasswordSource(event.target.value as PasswordSource)}>{options(passwordSources)}</select>}
      </label>
      <Button icon="folder" onClick={() => void dispatch(active.import)}>{t('Choose source and preview')}</Button>
      <Button icon="external" onClick={() => void dispatch(active.export)}>{t(active.label)}</Button>
    </div>
    <p className="muted">{t(active.description)}</p>
  </section>;
}

function BrowserProtectionSettings({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const settings = state.settings;
  const [exception, setException] = useState('');
  const inputOrigin = httpException(exception.trim());
  const change = (patch: Partial<Preferences>) => dispatch({ type: 'settings', patch });
  const dnsChanged = settings.secureDnsMode !== state.dns.mode ||
    (settings.secureDnsMode === 'secure' && settings.secureDnsProvider !== state.dns.provider);
  return <>
    <section className="section" aria-labelledby="secure-connections-heading">
      <h2 id="secure-connections-heading" tabIndex={-1}>{t('Connections and downloads')}</h2>
      <div className="form-row">
        <label>{t('Secure connections')}<select value={settings.httpsMode} onChange={event => void change({ httpsMode: event.target.value as Preferences['httpsMode'] })}>
          <option value="prefer">{t('Prefer HTTPS')}</option><option value="only">{t('HTTPS only')}</option><option value="off">{t('Site preference')}</option>
        </select></label>
        <label>{t('Secure DNS')}<select value={settings.secureDnsMode} onChange={event => void change({ secureDnsMode: event.target.value as Preferences['secureDnsMode'] })}>
          <option value="system">{t('System DNS')}</option><option value="automatic">{t('Automatic')}</option><option value="secure">{t('Encrypted DNS only')}</option>
        </select></label>
        {settings.secureDnsMode === 'secure' && <label>{t('DNS provider')}<select value={settings.secureDnsProvider} onChange={event => void change({ secureDnsProvider: event.target.value as Preferences['secureDnsProvider'] })}>
          <option value="cloudflare">Cloudflare</option><option value="quad9">Quad9</option>
        </select></label>}
      </div>
      {(dnsChanged || !state.dns.available) && <p className="warning-text" role="status">{t(dnsChanged ? 'Restart Sapifortis to apply the DNS setting.' : 'The selected DNS setting could not be applied.')}</p>}
      {settings.httpsMode !== 'off' && <>
        <form className="form-row" onSubmit={event => {
          event.preventDefault();
          if (inputOrigin && settings.httpExceptions.length < 100 && !settings.httpExceptions.includes(inputOrigin)) {
            void change({ httpExceptions: [...settings.httpExceptions, inputOrigin] }).then(result => { if (result?.ok) setException(''); });
          }
        }}>
          <label>{t('HTTP site exception')}<input type="text" dir="ltr" maxLength={512} placeholder="http://device.local:8080" value={exception} onChange={event => setException(event.target.value)} /></label>
          <Button icon="plus" type="submit" disabled={!inputOrigin || settings.httpExceptions.length >= 100 || settings.httpExceptions.includes(inputOrigin)}>{t('Add exception')}</Button>
        </form>
        {settings.httpExceptions.map(origin => <div className="row" key={origin}><span dir="ltr">{origin}</span>
          <Button icon="close" onClick={() => void change({ httpExceptions: settings.httpExceptions.filter(entry => entry !== origin) })}>{t('Remove')}</Button></div>)}
      </>}
      <label className="toggle"><input type="checkbox" checked={settings.riskyDownloadWarnings} onChange={event => void change({ riskyDownloadWarnings: event.target.checked })} />{t('Warn about executable downloads')}</label>
      <DownloadSettings state={state} dispatch={dispatch} />
    </section>
    <section className="section" aria-labelledby="background-tabs-heading">
      <h2 id="background-tabs-heading" tabIndex={-1}>{t('Background tabs')}</h2>
      <label className="toggle"><input type="checkbox" checked={settings.resourceAlerts} onChange={event => void change({ resourceAlerts: event.target.checked })} />{t('Warn about high background resource use')}</label>
      <label className="toggle"><input type="checkbox" checked={settings.sleepBackgroundTabs} onChange={event => void change({ sleepBackgroundTabs: event.target.checked })} />{t('Sleep idle background tabs')}</label>
      <Button icon="external" onClick={() => void dispatch({ type: 'panel', panel: 'resources' })}>{t('View graphics and processes')}</Button>
    </section>
  </>;
}

function DownloadSettings({ state, dispatch }: { state: Snapshot; dispatch: Dispatch }) {
  const { t } = useI18n();
  const { downloadEngine, downloadLimitKiB } = state.settings;
  const { sade, rateLimit } = state.downloadCapabilities;
  const initialLimit = 1024;
  const [draft, setDraft] = useState(String(downloadLimitKiB || initialLimit));
  useEffect(() => { if (downloadLimitKiB) setDraft(String(downloadLimitKiB)); }, [downloadLimitKiB]);
  const value = Number(draft);
  const valid = isDownloadLimit(value) && value > 0;
  const change = (patch: Pick<Partial<Preferences>, 'downloadEngine' | 'downloadLimitKiB'>) => dispatch({ type: 'settings', patch });

  return <div className="stack">
    <div className="form-row"><label>{t('Download engine')}<select value={downloadEngine} onChange={event => {
      const engine = event.target.value;
      if (engine === 'sade' || engine === 'legacy') void change({ downloadEngine: engine });
    }}>
      <option value="sade">{t('Sapifortis Adaptive Download Engine (SADE)')}</option>
      <option value="legacy">{t('Legacy Download Engine')}</option>
    </select></label></div>
    {downloadEngine === 'sade' && !sade && <p className="muted" role="status">{t('SADE downloads use the standard Chromium fallback in this build.')}</p>}
    {downloadEngine === 'sade' && sade && downloadLimitKiB > 0 &&
      <p className="muted" role="status">{t('SADE uses the standard Chromium fallback when the speed limit is on.')}</p>}
    <label className="toggle"><input type="checkbox" checked={downloadLimitKiB > 0} disabled={!rateLimit}
      aria-describedby="download-limit-scope" onChange={event => void change({ downloadLimitKiB: event.target.checked ? (valid ? value : initialLimit) : 0 })} />{t('Limit download speed')}</label>
    {downloadLimitKiB > 0 && <form className="form-row" onSubmit={event => {
      event.preventDefault();
      if (valid && rateLimit && value !== downloadLimitKiB) void change({ downloadLimitKiB: value });
    }}>
      <label>{t('Limit in KiB/s')}<input type="number" min={downloadLimitRange.min} max={downloadLimitRange.max} step={1}
        value={draft} onChange={event => setDraft(event.target.value)} required disabled={!rateLimit} /></label>
      <Button type="submit" disabled={!rateLimit || !valid || value === downloadLimitKiB}>{t('Apply speed limit')}</Button>
    </form>}
    <p id="download-limit-scope" className="muted">{t(rateLimit
      ? 'Engine and speed settings apply to new downloads. The limit targets an average rate per HTTP or HTTPS download. Short bursts may exceed it.'
      : 'Download speed limiting is unavailable in this build.')}</p>
  </div>;
}

export function Settings({ state, dispatch, setPreview }: { state: Snapshot; dispatch: Dispatch; setPreview: (theme: CustomTheme | null) => void }) {
  const { t } = useI18n();
  const preferences = state.settings;
  const [sections, setSections] = useState(backupSections);
  const change = (patch: Partial<Preferences>) => void dispatch({ type: 'settings', patch });
  const selectTheme = (theme: Preferences['theme']) => { setPreview(null); change({ theme }); };
  const themeSelect = (label: string, key: 'adaptiveLight' | 'adaptiveDark') => <label>{t(label)}<select aria-label={t(label)} value={preferences[key]} onChange={(event) => change({ [key]: event.target.value })}>{builtinThemes.map((theme) => <option key={theme} value={theme}>{t(themeNames[theme])}</option>)}</select></label>;

  return <>
    {!state.private && <BrowserProtectionSettings state={state} dispatch={dispatch} />}
    {!state.private && <section className="section" aria-labelledby="updates-heading">
      <h2 id="updates-heading" tabIndex={-1}>{t('Updates')}</h2>
      <p className="muted">{t('Installed version: {version}', { version: `v${state.version}` })}</p>
      <p className="muted">{t('Chromium version {version}', { version: state.chromiumVersion })}</p>
      <p className="muted" role="status">
        {state.update.status === 'available' ? t('Version {version} is available.', { version: state.update.version })
          : t({ idle: 'Sapifortis checks GitHub Releases for updates.', checking: 'Checking for updates…',
              current: 'No newer Windows release is available.', unavailable: 'Could not check GitHub Releases. Try again later.' }[state.update.status])}
      </p>
      <div className="button-row">
        <Button icon="reload" disabled={state.update.status === 'checking'} onClick={() => void dispatch({ type: 'update:check' })}>{t('Check for updates')}</Button>
        {state.update.status === 'available' && <Button icon="external" onClick={() => void dispatch({ type: 'update:open' })}>{t('Open GitHub Release')}</Button>}
      </div>
    </section>}
    <section className="section">
      <h2>{t('Browser preferences')}</h2>
      <div className="form-row">
        {!state.private && <Button icon="globe" onClick={() => void dispatch({ type: 'panel', panel: 'languages' })}>{t('Language Manager')}</Button>}
        <label>{t('Search engine')}<select aria-label={t('Search engine')} value={preferences.searchEngine} onChange={(event) => change({ searchEngine: event.target.value as Preferences['searchEngine'] })}><SearchEngineOptions /></select></label>
        <label>{t('Tab layout')}<select aria-label={t('Tab layout')} value={preferences.verticalTabs ? 'vertical' : 'horizontal'} onChange={(event) => change({ verticalTabs: event.target.value === 'vertical' })}><option value="horizontal">{t('Horizontal tabs')}</option><option value="vertical">{t('Vertical tabs')}</option></select></label>
      </div>
    </section>
    {!state.private && <TransferSettings dispatch={dispatch} />}
    <section className="section">
      <h2 id="appearance-settings" tabIndex={-1}>{t('Appearance')}</h2>
      <div className="theme-choices">
        {builtinThemes.map((theme) => <button key={theme} className="settings-choice" type="button" aria-pressed={preferences.theme === theme} onClick={() => selectTheme(theme)}><Swatch colors={themePalettes[theme]} />{t(themeNames[theme])}</button>)}
        <button className="settings-choice" type="button" aria-pressed={preferences.theme === 'adaptive'} onClick={() => selectTheme('adaptive')}><Swatch colors={themePalettes[state.systemDark ? preferences.adaptiveDark : preferences.adaptiveLight]} />{t('Adaptive System')}</button>
        {state.themes.map((theme) => <button key={theme.id} className="settings-choice" type="button" aria-pressed={preferences.theme === theme.id} onClick={() => selectTheme(theme.id)}><Swatch colors={theme.colors} />{theme.name}</button>)}
      </div>
      {preferences.theme === 'adaptive' && <div className="form-row">{themeSelect('When Windows uses light mode', 'adaptiveLight')}{themeSelect('When Windows uses dark mode', 'adaptiveDark')}</div>}
      <div className="form-row">
        <label>{t('Density')}<select aria-label={t('Density')} value={preferences.density} onChange={(event) => change({ density: event.target.value as Preferences['density'] })}><option value="comfortable">{t('Comfortable')}</option><option value="compact">{t('Compact')}</option></select></label>
        <PersistentRange label="Interface scale: {percent}%" value={preferences.uiScale} min={75} max={150} update={(uiScale) => change({ uiScale })} />
        <label>{t('Motion')}<select aria-label={t('Motion')} value={preferences.motion} onChange={(event) => change({ motion: event.target.value as Preferences['motion'] })}><option value="system">{t('Follow Windows')}</option><option value="reduced">{t('Reduced')}</option><option value="full">{t('Full')}</option></select></label>
      </div>
    </section>
    <ThemeLab state={state} dispatch={dispatch} setPreview={setPreview} />
    {!state.private && <>
      <section className="section" aria-labelledby="home-settings">
        <h2 id="home-settings" tabIndex={-1}>{t('Customize Home')}</h2>
        <div className="home-settings-grid">
          <fieldset><legend>{t('Appearance')}</legend>
            <label className="toggle"><input type="checkbox" checked={preferences.background} onChange={(event) => change({ background: event.target.checked })}/>{t('Matrix background')}</label>
            {preferences.background && <>
              <PersistentRange label="Background opacity: {percent}%" value={preferences.backgroundOpacity} min={0} max={100} update={(backgroundOpacity) => change({ backgroundOpacity })} />
              <label className="toggle"><input type="checkbox" checked={preferences.animateBackground} onChange={(event) => change({ animateBackground: event.target.checked })}/>{t('Animate background')}</label>
            </>}
          </fieldset>
          <fieldset><legend>{t('Web Search')}</legend>
            <label className="field">{t('Default search engine')}<select value={preferences.searchEngine} onChange={(event) => change({ searchEngine: event.target.value as Preferences['searchEngine'] })}><SearchEngineOptions /></select></label>
            <label className="toggle"><input type="checkbox" checked={preferences.homeShowProvider} onChange={(event) => change({ homeShowProvider: event.target.checked })} />{t('Show homepage search engine selector')}</label>
            <label className="toggle"><input type="checkbox" checked={preferences.homeSearchNewTab} onChange={(event) => change({ homeSearchNewTab: event.target.checked })} />{t('Open homepage searches in a new tab')}</label>
          </fieldset>
          <fieldset><legend>{t('Sapifortis AI')}</legend>
            <label className="toggle"><input type="checkbox" checked={preferences.showAiHome} onChange={(event) => change({ showAiHome: event.target.checked })} />{t('Show AI mode on Home')}</label>
            <label className="field">{t('Default homepage mode')}<select value={preferences.homeMode} disabled={!preferences.showAiHome} onChange={(event) => change({ homeMode: event.target.value as Preferences['homeMode'] })}>
              <option value="web">{t('Web Search')}</option><option value="ai">{t('Sapifortis AI')}</option>
            </select></label>
            <Button onClick={() => { const heading = document.getElementById('ai-settings'); heading?.focus({ preventScroll: true }); heading?.scrollIntoView({ block: 'start' }); }}>{t('AI settings')}</Button>
          </fieldset>
          <fieldset><legend>{t('Homepage layout')}</legend>
            <label className="toggle"><input type="checkbox" checked={preferences.minimalHome} onChange={(event) => change({ minimalHome: event.target.checked })}/>{t('Minimal Home')}</label>
            <label className="toggle"><input type="checkbox" checked={preferences.homeShowWidgets} onChange={(event) => change({ homeShowWidgets: event.target.checked })} />{t('Show additional homepage widgets')}</label>
            <div className="form-row">
              <label>{t('Widget columns')}<select value={preferences.homeWidgetColumns} onChange={(event) => change({ homeWidgetColumns: Number(event.target.value) as Preferences['homeWidgetColumns'] })}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option></select></label>
              <label>{t('Widget alignment')}<select value={preferences.homeWidgetAlignment} onChange={(event) => change({ homeWidgetAlignment: event.target.value as Preferences['homeWidgetAlignment'] })}><option value="center">{t('Centered')}</option><option value="start">{t('Start')}</option></select></label>
            </div>
            <Button onClick={() => change({ homeWidgetAlignment: defaultHomeSettings.homeWidgetAlignment, homeWidgetColumns: defaultHomeSettings.homeWidgetColumns })}>{t('Reset widget layout')}</Button>
          </fieldset>
        </div>
      </section>
      <section className="section">
        <WidgetSettings state={state} dispatch={dispatch} />
        <ShortcutSettings state={state} dispatch={dispatch} />
        <Notes text={state.notes} dispatch={dispatch} />
      </section>
      <AiSettings state={state} dispatch={dispatch} />
    </>}
    {!state.private && <section className="section">
      <h2 id="local-backup-heading" tabIndex={-1}><Icon name="folder" size={19} /> {t('Local backup')}</h2>
      <p className="muted">{t('Exports an unencrypted local backup. Keep it in a private location.')}</p>
      <p className="muted">{t('Backups exclude notes, site permissions, sign-ins and private browsing activity.')}</p>
      <div className="button-row">{backupSections.map((section) => <label className="toggle" key={section}><input type="checkbox" checked={sections.includes(section)} onChange={(event) => setSections(event.target.checked ? [...sections, section] : sections.filter((item) => item !== section))}/>{t(backupLabels[section])}</label>)}</div>
      <div className="button-row">
        <Button icon="download" disabled={!sections.length} onClick={() => void dispatch({ type: 'backup:export', sections })}>{t('Export backup')}</Button>
        <Button icon="folder" onClick={() => void dispatch({ type: 'backup:restore' } satisfies Action)}>{t('Restore backup')}</Button>
      </div>
    </section>}
  </>;
}
