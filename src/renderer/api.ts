export type Theme = "midnight" | "matrix" | "nordic" | "silicon" | "adaptive";
export type SearchEngine = "google" | "duckduckgo" | "bing" | "brave";
export type HomeMode = "terminal" | "search" | "ai" | "local-ai";
import { defaultLayout, type HomeLayout } from "../shared/widgets";
import { defaultHomeLinks, type HomeLink } from "../shared/home-links";
export type { Widget, HomeLayout } from "../shared/widgets";
import { isBridgeAction, type AddressSuggestion, type BridgeChannel, type ProfileColor, type ReleaseCheck, type SapifortisBridge } from "../shared/bridge";
import type { ExtensionCompatibilityReport } from "../main/platform/extension-compatibility";

export type Panel = "settings" | "languages" | "history" | "bookmarks" | "downloads" |
  "extensions" | "ai" | "ai-models" | "local-ai" | "local-models" | "help" | "reader" | "pdf" | "privacy" | "profiles" |
  "workspaces" | "tabs" | "resources" | "research" | "recovery" | "commands";

export interface Preferences {
  initialLocale?: string;
  locale: string | null;
  websiteLocale: string;
  spellcheck: string[];
  aiLanguage: string;
  theme: Theme;
  searchEngine: SearchEngine;
  addressSuggestions: boolean;
  suggestBookmarks: boolean;
  suggestHistory: boolean;
  homeMode: HomeMode;
  minimalHome: boolean;
  sameTabSearch: boolean;
  wallpaper: boolean;
  wallpaperScene: "flow" | "cipher" | "molecules" | "space" | "image";
  wallpaperFit: "cover" | "contain" | "center";
  wallpaperBlur: number;
  wallpaperBrightness: number;
  wallpaperSaturation: number;
  wallpaperX: number;
  wallpaperY: number;
  wallpaperSpeed: number;
  wallpaperPaused: boolean;
  wallpaperOpacity: number;
  motion: "system" | "full" | "off";
  density: "comfortable" | "compact";
  shellZoom: number;
  homeLayout: HomeLayout;
  homeLinks: HomeLink[];
}

export const DEFAULT_LAYOUT = defaultLayout;

export const DEFAULT_PREFS: Preferences = {
  locale: null, websiteLocale: "en-US", spellcheck: ["en-US"], aiLanguage: "auto",
  theme: "midnight", searchEngine: "google", addressSuggestions: true, suggestBookmarks: true, suggestHistory: true,
  homeMode: "terminal", minimalHome: false,
  sameTabSearch: true, wallpaper: true, wallpaperScene: "cipher", wallpaperFit: "cover", wallpaperBlur: 0,
  wallpaperBrightness: 100, wallpaperSaturation: 100, wallpaperX: 50, wallpaperY: 50, wallpaperSpeed: 100, wallpaperPaused: false, wallpaperOpacity: 24, motion: "system",
  density: "comfortable", shellZoom: 100, homeLayout: DEFAULT_LAYOUT, homeLinks: defaultHomeLinks,
};

export interface Tab {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  isolated?: boolean;
  access?: string[];
  mediaPaused?: boolean;
  miniAvailable?: boolean;
  miniOpen?: boolean;
  audible?: boolean;
  pinned?: boolean;
  muted?: boolean;
  group?: string;
  tabColor?: import("../shared/tab-colors").TabColor;
  crashed?: boolean;
  favicon?: string;
}

export interface Workspace {
  id: string;
  label: string;
  profileId?: string;
  isolated?: boolean;
}

export interface WorkspaceList {
  activeId: string;
  workspaces: Workspace[];
}

export interface BrowserProfile { id: string; label: string; color: ProfileColor; archived: boolean; startup: boolean; windows: number }

export interface BrowserState {
  loading?: boolean;
  blocked?: number;
  unusual?: boolean;
  paused?: boolean;
  tabs: Tab[];
  activeId: string | null;
  url: string;
  canBack: boolean;
  canForward: boolean;
  privateMode: boolean;
  guestMode?: boolean;
  recentlyClosed?: Pick<Tab, "id" | "title" | "url">[];
  recoveryAvailable?: boolean;
  recoveryEnabled?: boolean;
  profiles?: BrowserProfile[];
  httpsException?: boolean;
  vertical?: boolean;
  splitId?: string | null;
  zoom?: number;
  mediaPriority?: boolean;
  fullscreen?: boolean;
  htmlFullscreen?: boolean;
  windowVisible?: boolean;
  extensionSidePanel?: { extensionId: string; name: string; visible: boolean };
  profileId?: string;
  workspaceId?: string;
  findText?: string;
  findResult?: { activeMatchOrdinal: number; matches: number; finalUpdate?: boolean };
  policy?: "off" | "only" | "prefer";
  error?: string | null;
  workspaces?: WorkspaceList | Workspace[];
}

export interface Visit { url: string; title: string; visitedAt: number | string }
export interface Bookmark { id: string; url: string; title: string; folder?: string }
export interface Pack { locale: string; name?: string; label?: string; state?: string; status?: string; reason?: string; sha256?: string; installed?: boolean; bytes?: number }
export interface Transfer {
  canRestart?: boolean; canResume?: boolean;
  url?: string;
  id: string; name: string; route: string; state: string; reason?: string;
  totalBytes: number; receivedBytes: number; committedBytes: number; speedBps: number; etaSeconds?: number;
}
export interface Extension {
  debuggerGrants?: [string, "read" | "control"][];
  id: string; name: string; version: string; source?: string; enabled?: boolean; state?: string;
  token?: string; loadable?: boolean; limitation?: string; permissions?: string[];
  hostPermissions?: string[]; contentScripts?: string[]; optionalPermissions?: string[]; optionalHosts?: string[];
  active?: boolean; popup?: boolean; options?: boolean; sidebar?: boolean; sidebarCommand?: string; sourceLabel?: string; digest?: string; packageHash?: string;
  scopeExpansion?: string[]; warnings?: string[]; external?: string[]; commands?: string[];
  compatibility?: ExtensionCompatibilityReport;
}
export interface Model {
  id: string; name?: string; label?: string; state?: string; status?: string; bytes?: number; sizeBytes?: number;
  license?: string; publisherUrl?: string; url?: string; reason?: string; installed?: boolean;
  source?: "official" | "community" | "local" | "legacy"; filename?: string; receivedBytes?: number; repository?: string;
  artifact?: { name?: string; bytes?: number; sizeBytes?: number; license?: string; url?: string };
}
export interface AiStatus {
  models: Model[];
  settings: {
    enabled: boolean; routing?: string; selected?: string; mode?: "fast" | "thinking"; language?: string;
    device?: "cpu" | "vulkan";
  };
  runtime?: boolean | string | {
    available?: boolean; cpuAvailable?: boolean; vulkanAvailable?: boolean; reason?: string; backend?: string;
  };
}
export interface AiResult { state: "completed" | "approval-required"; modelId: string; text?: string; reason?: string; approvalToken?: string }
export interface Source { id: string; url: string; title: string; publisher: string; retrievedAt: string; status: string; excerpt?: string }
export interface ReaderContent {
  title: string; url: string; text?: string; html?: string; byline?: string;
  continuation?: string; limited?: boolean;
}
import type { PdfContent } from "../shared/pdf";
export type { PdfContent };
export interface PrivacyStatus { enabled: boolean; available: boolean; blocked: number; exceptions?: string[]; backend?: string }

interface ActionResults {
  "ai.models": AiStatus; "ai.settings": AiStatus; "ai.run": AiResult;
  "browser.state": BrowserState; "browser.reader": ReaderContent | null; "browser.workspaces.list": WorkspaceList;
  "prefs.read": Partial<Preferences>; "prefs.update": Partial<Preferences> | void;
  "locale.strings": unknown; "locale.list": { core: string[]; optional: Pack[]; canDownload: boolean; source: "bundled" | "https" | null };
  "library.history": Visit[]; "library.bookmarks": Bookmark[]; "library.suggestions": AddressSuggestion[]; "downloads.list": Transfer[];
  "library.hasBookmark": boolean;
  "extensions.list": Extension[]; "extensions.install": Extension | null;
  "research.search": { state: string; sources: Source[]; reason?: string; token?: string };
  "translation.translate": string | { text?: string; translation?: string };
  "documents.openPdf": PdfContent | null; "privacy.status": PrivacyStatus;
  "runtime.checkUpdates": ReleaseCheck; "runtime.openRelease": void;
}

type Payload = Record<string, unknown>;

declare global {
  interface Window {
    sapifortis: SapifortisBridge;
  }
}

export function call<K extends keyof ActionResults>(name: K, payload?: Payload): Promise<ActionResults[K]>;
export function call<T = unknown>(name: string, payload?: Payload): Promise<T>;
export async function call(name: string, payload: Payload = {}): Promise<unknown> {
  if (!window.sapifortis) throw new Error("Native app connection unavailable.");
  if (!isBridgeAction(name)) throw new Error(`Unknown Sapifortis action: ${name}`);
  return window.sapifortis.invoke(name, payload);
}

export async function perform(action: string, payload?: Payload): Promise<unknown> {
  const result = await call(action, payload);
  if (result && typeof result === "object" && "ok" in result && result.ok === false) {
    throw new Error("error" in result ? String(result.error) : "The operation could not be completed.");
  }
  return result;
}

export function receive<T>(event: BridgeChannel, callback: (value: T) => void): () => void {
  const cleanup = window.sapifortis?.on<T>(event, callback);
  return typeof cleanup === "function" ? cleanup : () => {};
}
