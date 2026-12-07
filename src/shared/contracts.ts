import { defaultHeavyKeepActive, defaultMemoryMode, defaultUltraHeavyKeepActive, type MemoryMode, type MemoryPressure, type TabLifecycle, type TabProtection } from './memory-profiles';
import type { AiArtifactModelId, AiGenerationMode, AiModelChoice, AiPreferences, AiResult, AiSelection, AiSettingsPatch, AiSnapshot, AiTask, AiToken, AiTurn, AiVisionAttachment, AiVisionSelectionKind } from './ai';
import type { CoreDisplayLocale, DisplayLocale, LanguageSnapshot, OptionalDisplayLocale } from './language-packs';
import type { CommunityModelPreview, ConsentModelOperation, ModelCatalogPage, ModelConsent, ModelHardware, ModelUpdateResult } from './model-hub';
import type { ResearchInput, ResearchPreferences } from './research';
import type { OfflineTranslationResult, TranslationPairId, TranslationPairStatus, TranslationRouteId } from './translation-packs';
import type { HelpTarget, HelpTopic } from './help';

export const builtinThemes = ['midnight', 'matrix', 'nordic', 'silicon'] as const;
export type BuiltinTheme = typeof builtinThemes[number];
export type ThemeId = BuiltinTheme | 'adaptive' | `custom:${string}`;
export const widgetIds = ['calculator', 'translator', 'clock', 'web-store', 'shortcuts', 'bookmarks', 'workspaces', 'notes', 'privacy',
  'recent-tabs', 'recent-sites', 'performance', 'downloads', 'ai-status', 'ai-actions'] as const;
export type WidgetId = typeof widgetIds[number];
export const mainHomeWidgets: ReadonlySet<WidgetId> = new Set(['calculator', 'translator', 'clock', 'web-store']);
export type Panel = 'browse' | 'history' | 'bookmarks' | 'downloads' | 'settings'
  | 'workspaces' | 'tabs' | 'privacy' | 'extensions' | 'resources' | 'reader' | 'pdf' | 'help' | 'ai' | 'ai-models' | 'languages';
export const searchEngines = ['duckduckgo', 'google', 'bing', 'brave'] as const;
export type SearchEngine = typeof searchEngines[number];
export const downloadEngines = ['sade', 'legacy'] as const;
export type DownloadEngine = typeof downloadEngines[number];
export interface SadeSegmentProgress {
  offset: number;
  received: number;
  total: number | null;
}
export interface SadeDownloadProgress {
  activeRequests: number | null;
  segments: SadeSegmentProgress[];
}
export const downloadLimitRange = { min: 64, max: 102400 } as const;
export function isDownloadLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    (value === 0 || (value >= downloadLimitRange.min && value <= downloadLimitRange.max));
}
export type Density = 'compact' | 'comfortable';
export type Motion = 'system' | 'reduced' | 'full';
export const httpsModes = ['off', 'prefer', 'only'] as const;
export const secureDnsModes = ['system', 'automatic', 'secure'] as const;
export const secureDnsProviders = ['cloudflare', 'quad9'] as const;
export type Language = 'en' | 'tr' | 'sv';

export interface ThemeColors {
  background: string;
  surface: string;
  accent: string;
  text: string;
}

export interface CustomTheme {
  id: `custom:${string}`;
  name: string;
  colors: ThemeColors;
  radius: number;
}

export interface HomeWidget {
  id: WidgetId;
  visible: boolean;
  span: 1 | 2;
}

export function defaultHomeWidgets(): HomeWidget[] {
  return widgetIds.map(id => ({ id, span: 1, visible: mainHomeWidgets.has(id) || ['shortcuts', 'bookmarks', 'workspaces', 'privacy'].includes(id) }));
}

export const defaultHomeSettings = {
  minimalHome: false,
  homeMode: 'web' as 'web' | 'ai',
  showAiHome: true,
  homeSearchNewTab: false,
  homeShowProvider: true,
  homeShowWidgets: false,
  homeWidgetColumns: 3 as 1 | 2 | 3,
  homeWidgetAlignment: 'center' as 'center' | 'start',
};

export type HomeSettings = typeof defaultHomeSettings;

export interface Shortcut {
  id: string;
  name: string;
  url: string;
}

export interface Settings extends HomeSettings {
  httpsMode: typeof httpsModes[number];
  httpExceptions: string[];
  secureDnsMode: typeof secureDnsModes[number];
  secureDnsProvider: typeof secureDnsProviders[number];
  resourceAlerts: boolean;
  riskyDownloadWarnings: boolean;
  downloadEngine: DownloadEngine;
  downloadLimitKiB: number;
  sleepBackgroundTabs: boolean;
  memoryMode: MemoryMode;
  heavyKeepActive: number;
  ultraHeavyKeepActive: number;
  language: Language;
  displayLocale: DisplayLocale;
  siteLanguage: DisplayLocale;
  spellcheckEnabled: boolean;
  spellcheckLanguages: DisplayLocale[];
  theme: ThemeId;
  adaptiveLight: BuiltinTheme;
  adaptiveDark: BuiltinTheme;
  verticalTabs: boolean;
  density: Density;
  uiScale: number;
  motion: Motion;
  background: boolean;
  backgroundOpacity: number;
  animateBackground: boolean;
  searchEngine: SearchEngine;
}

export interface SavedTab {
  id: string;
  url: string;
  title: string;
  pinned: boolean;
  group: string;
  parentId: string | null;
  protected?: boolean;
}

export interface TabState extends SavedTab {
  httpWarning?: { url: string; canAllow: boolean };
  favicon: string | null;
  loading: boolean;
  error: string | null;
  discarded: boolean;
  audible: boolean;
  audioMuted: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
  lifecycle: TabLifecycle;
  protections: TabProtection[];
  originProtected: boolean;
  keepActive: 'none' | 'effective' | 'parked';
  eligibleIdleMs: number | null;
}

export interface Workspace {
  id: string;
  name: string;
  isolated: boolean;
  tabs: SavedTab[];
  activeTabId: string | null;
  splitTabId: string | null;
}

export interface WorkspaceSummary extends Pick<Workspace, 'id' | 'name' | 'isolated'> {
  tabCount: number;
}

export interface HistoryEntry {
  id: string;
  profile: string;
  url: string;
  title: string;
  visitedAt: number;
}

export interface Bookmark {
  id: string;
  profile: string;
  url: string;
  title: string;
  folder: string;
  addedAt: number;
  folderId?: string;
  order?: number;
}

export interface BookmarkFolder {
  profile: string;
  name: string;
  id?: string;
  parentId?: string | null;
  order?: number;
}

export const bookmarkSources = ['html', 'chrome', 'edge', 'brave'] as const;
export type BookmarkSource = typeof bookmarkSources[number];
export const historySources = ['json', 'chrome', 'edge', 'brave'] as const;
export type HistorySource = typeof historySources[number];
export const passwordSources = ['csv', 'protected'] as const;
export type PasswordSource = typeof passwordSources[number];

export interface DownloadRecord {
  engine?: DownloadEngine;
  route?: 'sade' | 'chromium-fallback' | 'legacy' | 'chromium-recovery';
  limitKiB?: number;
  sade?: SadeDownloadProgress;
  risk?: { origin: string | null; extension: string; publisher?: string };
  id: string;
  profile: string;
  filename: string;
  path: string;
  received: number;
  total: number;
  status: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted';
  interruption?: 'browser-restarted' | 'transfer-ended';
  startedAt: number;
  speed: number | null;
  eta: number | null;
  canResume: boolean;
}

export type SensitivePermission = 'media' | 'geolocation' | 'notifications';

export interface PermissionRule {
  profile: string;
  origin: string;
  permission: SensitivePermission;
  decision: 'allow' | 'deny';
}

export interface PermissionPrompt {
  id: string;
  origin: string;
  permission: SensitivePermission;
  details: string;
}

export interface ExtensionRecord {
  key: string;
  profile: string;
  path: string;
  name: string;
  version: string;
  manifestVersion: 2 | 3;
  permissions: string[];
  enabled: boolean;
  error: string | null;
}

export interface PrivacySummary {
  enabled: boolean;
  available: boolean;
  blocked: number;
  siteBlocked: number;
  exception: boolean;
  exceptions: string[];
  message: string | null;
}

export interface ProcessSummary {
  type: string;
  pid: number;
  memoryKiB: number | null;
  privateCommitKiB: number | null;
  createdAt: number;
  cpu: number;
}

export interface ResourceSummary {
  sampledAt: number;
  totalWorkingSetKiB: number | null;
  tabs: { id: string; lifecycle: TabLifecycle; pid: number | null; shared: boolean; protections: TabProtection[] }[];
}

export interface MemorySummary {
  pressure: MemoryPressure;
  faviconBytes: number;
  faviconEntries: number;
  pendingIcons: number;
  speculationAvailable: boolean;
}

export interface ReaderArticle {
  title: string;
  byline: string;
  url: string;
  paragraphs: string[];
}

export interface PdfDocument {
  name: string;
  bytes: Uint8Array;
}

export interface AppData {
  settings: Settings;
  workspaces: Workspace[];
  workspaceId: string;
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  bookmarkFolders: BookmarkFolder[];
  downloads: DownloadRecord[];
  permissions: PermissionRule[];
  privacyEnabled: boolean;
  privacyExceptions: Record<string, string[]>;
  memoryExemptions: Record<string, string[]>;
  keepActiveTabs: string[];
  extensions: ExtensionRecord[];
  themes: CustomTheme[];
  widgets: HomeWidget[];
  shortcuts: Shortcut[];
  notes: string;
  homeProfiles: Record<string, HomeProfile>;
  ai: AiPreferences;
  researchProfiles: Record<string, ResearchPreferences>;
}

export interface HomeProfile {
  settings: HomeSettings;
  widgets: HomeWidget[];
  shortcuts: Shortcut[];
  notes: string;
}

export type UpdateStatus =
  | { status: 'idle' | 'checking' | 'current' | 'unavailable' }
  | { status: 'available'; version: string; tag: string };

export interface Snapshot {
  downloadCapabilities: { sade: boolean; rateLimit: boolean; restartRecovery?: boolean };
  windowVisible: boolean;
  browserFullscreen: boolean;
  dns: { mode: Settings['secureDnsMode']; provider: Settings['secureDnsProvider']; available: boolean };
  gpu: { renderer: string | null; accelerated: boolean; canvas: string; rasterization: string; graphite: string } | null;
  resourceAlert: { kind: 'cpu' | 'memory'; tabIds: string[] } | null;
  tabs: TabState[];
  activeTabId: string | null;
  splitTabId: string | null;
  workspaces: WorkspaceSummary[];
  workspaceId: string;
  private: boolean;
  primary: boolean;
  panel: Panel;
  helpTopic: HelpTopic | 'unavailable' | null;
  helpTarget: HelpTarget | null;
  helpNavigation: number;
  settings: Settings;
  systemDark: boolean;
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  bookmarkCount: number;
  activeBookmarked: boolean;
  bookmarkFolders: string[];
  bookmarkFolderTree: BookmarkFolder[];
  downloads: DownloadRecord[];
  permissions: PermissionRule[];
  permissionPrompt: PermissionPrompt | null;
  extensions: ExtensionRecord[];
  privacy: PrivacySummary;
  themes: CustomTheme[];
  widgets: HomeWidget[];
  shortcuts: Shortcut[];
  notes: string;
  homeRecentTabs: SavedTab[];
  homeHistory: HistoryEntry[];
  ai: AiSnapshot | null;
  research: ResearchPreferences | null;
  researchBraveReady?: boolean;
  translationPairs: TranslationPairStatus[];
  languages: (LanguageSnapshot & { displayLocale: DisplayLocale; suggestedLocale: CoreDisplayLocale }) | null;
  reader: ReaderArticle | null;
  resources: ProcessSummary[];
  resourceSummary: ResourceSummary | null;
  memory: MemorySummary | null;
  inactivityAvailable: boolean;
  mediaPriority: boolean;
  keepActive: { capacity: number; used: number; assignments: { key: string; title: string | null; effective: boolean }[] };
  version: string;
  chromiumVersion: string;
  update: UpdateStatus;
}

export type Action =
  | { type: 'navigate'; input: string; id?: string; newTab?: boolean }
  | { type: 'home:search'; input: string; engine?: SearchEngine; newTab?: boolean }
  | { type: 'tabs:restoreRecent'; id: string }
  | { type: 'ai:settings'; patch: AiSettingsPatch }
  | { type: 'ai:component'; task: AiTask; enabled: boolean }
  | { type: 'ai:model'; id: AiArtifactModelId; operation: ConsentModelOperation | 'check-update' | 'decline-consent' |
      'cancel' | 'load' | 'unload' | 'verify'; consent?: string }
  | { type: 'ai:run'; requestId: string; task: AiTask; prompt: string; model?: AiModelChoice; context?: boolean; conversation?: AiTurn[]; generationMode?: AiGenerationMode; web?: ResearchInput; pageTranslation?: CoreDisplayLocale; vision?: string }
  | { type: 'ai:researchSettings'; patch: Partial<ResearchPreferences> }
  | { type: 'ai:braveKey'; key: string | null }
  | { type: 'translate:install' | 'translate:verify' | 'translate:remove'; pair: TranslationPairId }
  | ({ type: 'translate:run'; pair: TranslationRouteId; requestId: string } &
      ({ context: true; text?: never } | { text: string; context?: never }))
  | { type: 'translate:cancel'; requestId: string }
  | { type: 'ai:catalog'; query: string; cursor?: string }
  | { type: 'ai:community'; url: string }
  | { type: 'ai:import' | 'ai:hardware' | 'ai:openFolder' | 'ai:modelsRefresh' | 'ai:catalogCancel' }
  | { type: 'language:select'; locale: DisplayLocale }
  | { type: 'language:install' }
  | { type: 'language:verify' | 'language:remove'; locale: OptionalDisplayLocale }
  | { type: 'ai:cancel'; requestId: string }
  | { type: 'ai:apply'; requestId: string }
  | { type: 'back' | 'forward' | 'reload' | 'stop' | 'home'; id?: string }
  | { type: 'tabs:new'; url?: string }
  | { type: 'tabs:close' | 'tabs:select' | 'tabs:pin' | 'tabs:duplicate'
      | 'tabs:split' | 'tabs:discard'; id: string }
  | { type: 'tabs:mute'; id: string; muted: boolean }
  | { type: 'tabs:move'; id: string; before: string }
  | { type: 'tabs:group'; id: string; name: string }
  | { type: 'tabs:protect'; id: string; enabled: boolean }
  | { type: 'tabs:keepActive'; id: string; enabled: boolean; replace?: string }
  | { type: 'tabs:releaseKeepActive'; key: string }
  | { type: 'tabs:prioritizeKeepActive'; key: string }
  | { type: 'tabs:protectOrigin'; id: string; origin: string; enabled: boolean }
  | { type: 'tabs:parent'; id: string; parentId: string | null }
  | { type: 'tabs:reopen' | 'tabs:unsplit' | 'window:new' | 'window:private' }
  | { type: 'panel'; panel: Panel }
  | { type: 'help:open'; topic?: HelpTopic }
  | { type: 'help:target'; target: HelpTarget }
  | { type: 'find'; query: string; forward?: boolean }
  | { type: 'zoom'; delta: -1 | 0 | 1 }
  | { type: 'settings'; patch: Partial<Omit<Settings, 'memoryMode' | 'heavyKeepActive' | 'ultraHeavyKeepActive'>> }
  | { type: 'workspace:create'; name: string; isolated: boolean }
  | { type: 'workspace:select' | 'workspace:remove'; id: string }
  | { type: 'workspace:rename'; id: string; name: string }
  | { type: 'workspace:move'; id: string; direction: -1 | 1 }
  | { type: 'bookmark:toggle'; id?: string; folder?: string }
  | { type: 'bookmark:remove'; id: string }
  | { type: 'bookmark:move'; id: string; folder: string; folderId?: string }
  | { type: 'bookmark:folder'; name: string }
  | { type: 'bookmark:import' | 'bookmark:export' | 'history:clear' }
  | { type: 'bookmark:importBrowser'; source: BookmarkSource }
  | { type: 'history:import'; source: HistorySource }
  | { type: 'history:export' }
  | { type: 'passwords:import'; source: PasswordSource }
  | { type: 'passwords:export' }
  | { type: 'memory:hint'; id: string; source: 'shortcut' | 'bookmark'; enabled: boolean }
  | { type: 'privacy:toggle'; enabled: boolean }
  | { type: 'privacy:exception'; enabled: boolean }
  | { type: 'privacy:removeException'; hostname: string }
  | { type: 'privacy:clearSiteData' }
  | { type: 'permission:resolve'; id: string; decision: 'once' | 'allow' | 'deny' | 'deny-always' }
  | { type: 'permission:revoke'; origin: string; permission: SensitivePermission }
  | { type: 'extension:add' }
  | { type: 'extension:toggle'; key: string; enabled: boolean }
  | { type: 'extension:remove'; key: string }
  | { type: 'download'; id: string; operation: 'pause' | 'resume' | 'cancel' | 'reveal' }
  | { type: 'download:clear' }
  | { type: 'download:saveLink'; url: string; automatic: boolean }
  | { type: 'reader:open' | 'pdf:open' | 'pdf:current' | 'pdf:save' }
  | { type: 'theme:save'; theme: CustomTheme }
  | { type: 'theme:delete'; id: string }
  | { type: 'theme:import' }
  | { type: 'theme:export'; id: string }
  | { type: 'widgets'; widgets: HomeWidget[] }
  | { type: 'shortcuts'; shortcuts: Shortcut[] }
  | { type: 'notes'; text: string }
  | { type: 'backup:export'; sections?: BackupSection[] }
  | { type: 'backup:restore' | 'resources:refresh' }
  | { type: 'update:check' | 'update:open' }
  | { type: 'https:allow'; id: string }
  | { type: 'terminal'; input: string };

export type BackupSection = 'settings' | 'bookmarks' | 'history' | 'workspaces' | 'themes' | 'home' | 'extensions';

export interface ActionResult {
  ok: boolean;
  message?: string;
  translationDownloadError?: 'HTTP 406' | 'download-failed';
  pdf?: PdfDocument;
  ai?: AiResult;
  visionAttachment?: AiVisionAttachment;
  catalog?: ModelCatalogPage;
  community?: CommunityModelPreview;
  hardware?: ModelHardware;
  modelConsent?: ModelConsent;
  offlineTranslation?: OfflineTranslationResult;
  modelUpdate?: ModelUpdateResult;
}

export interface Layout {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FocusTarget = 'omnibox' | 'find';

export interface SapifortisBridge {
  getState(scope?: 'display'): Promise<Snapshot>;
  invoke(action: Action): Promise<ActionResult>;
  attachAiVision(file: File | null, kind: AiVisionSelectionKind): Promise<ActionResult>;
  subscribe(callback: (snapshot: Snapshot) => void): () => void;
  layout(rect: Layout | null): void;
  onFocus(callback: (target: FocusTarget) => void): () => void;
  onAiToken(callback: (token: AiToken) => void): () => void;
  onAiSelection(callback: (selection: AiSelection) => void): () => void;
}

export const channels = {
  getState: 'sapifortis:state',
  action: 'sapifortis:action',
  update: 'sapifortis:update',
  layout: 'sapifortis:layout',
  focus: 'sapifortis:focus',
  aiToken: 'sapifortis:ai-token',
  aiSelection: 'sapifortis:ai-selection',
  aiVision: 'sapifortis:ai-vision',
} as const;

export const defaultSettings: Settings = {
  httpsMode: 'prefer', httpExceptions: [], secureDnsMode: 'system', secureDnsProvider: 'cloudflare',
  resourceAlerts: true, riskyDownloadWarnings: true, downloadEngine: 'sade', downloadLimitKiB: 0, sleepBackgroundTabs: false,
  memoryMode: defaultMemoryMode,
  heavyKeepActive: defaultHeavyKeepActive,
  ultraHeavyKeepActive: defaultUltraHeavyKeepActive,
  language: 'en', displayLocale: 'en-US', siteLanguage: 'en-US', spellcheckEnabled: true, spellcheckLanguages: ['en-US'],
  theme: 'midnight', adaptiveLight: 'nordic', adaptiveDark: 'midnight',
  verticalTabs: false, density: 'comfortable', uiScale: 100,
  motion: 'system', background: true, backgroundOpacity: 24,
  animateBackground: true, ...defaultHomeSettings, searchEngine: 'duckduckgo',
};

export const themePalettes: Record<BuiltinTheme, ThemeColors> = {
  midnight: { background: '#1C1635', surface: '#493A75', accent: '#9DD6F9', text: '#E8E5FA' },
  matrix: { background: '#080F0B', surface: '#12291C', accent: '#39FF88', text: '#D5F5DE' },
  nordic: { background: '#F1F4F8', surface: '#DCE3ED', accent: '#425C92', text: '#202C45' },
  silicon: { background: '#000000', surface: '#191919', accent: '#B0BBC9', text: '#F2F4F8' },
};

