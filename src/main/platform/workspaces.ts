import { isTabColor, type TabColor } from '../../shared/tab-colors';
import { randomUUID } from 'node:crypto';
import type { Rectangle } from 'electron';
import { httpUrl, websiteDisplayUrl } from './policy';
import type { PlatformState } from './state-db';

export const maxTabs = 120;
export const maxClosed = 20;
export const maxWorkspaces = 12;
export const sharedProfile = 'default';

export interface Workspace {
  id: string;
  label: string;
  profileId: string;
  isolated: boolean;
}

export interface StoredTab {
  id: string;
  url: string;
  title: string;
  pinned: boolean;
  muted: boolean;
  group?: string;
  tabColor?: TabColor;
  zoom: number;
}

export interface Arrangement {
  tabs: StoredTab[];
  recent: StoredTab[];
  activeId?: string;
  vertical: boolean;
}

const initialWorkspaces: Workspace[] = [
  ['personal', 'Personal'], ['ai-research', 'AI Research'], ['science', 'Science'],
  ['development', 'Development'], ['work', 'Work'],
].map(([id, label]) => ({ id, label, profileId: sharedProfile, isolated: false }));

export function labelValue(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 64 || /[\x00-\x1f\x7f]/u.test(raw)) {
    throw new Error('Enter a name between 1 and 64 characters.');
  }
  return raw.trim();
}

export function fields(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid browser request.');
  return value as Record<string, unknown>;
}

export function requestFields(value: unknown): Record<string, unknown> {
  return value === undefined || value === null ? {} : fields(value);
}

export function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}.`);
  }
  return value;
}

export function optionalBool(value: unknown, name: string): boolean {
  if (value !== undefined && typeof value !== 'boolean') throw new Error(`Invalid ${name}.`);
  return value === true;
}

export function dbWorkspaces(db: PlatformState): Workspace[] {
  const raw = db.get('workspaces');
  if (raw === undefined) return initialWorkspaces.map((entry) => ({ ...entry }));
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > maxWorkspaces) throw new Error('Invalid workspace state.');
  const seen = new Set<string>();
  const workspaces = raw.map((entry) => {
    const { id, label, profileId, isolated } = fields(entry);
    if (typeof id !== 'string' || !/^[a-z\d-]{1,40}$/u.test(id) || seen.has(id) ||
      typeof profileId !== 'string' || typeof isolated !== 'boolean' || isolated && profileId !== id) {
      throw new Error('Invalid workspace state.');
    }
    seen.add(id);
    return { id, label: labelValue(label), profileId, isolated };
  });
  const profiles = new Set([sharedProfile, ...workspaces.filter(entry => entry.isolated).map(({ id }) => id)]);
  if (workspaces.some(entry => !profiles.has(entry.profileId))) throw new Error('Invalid workspace profile.');
  return workspaces;
}

export function addWorkspace(list: Workspace[], label: unknown, isolated: boolean, profileId = sharedProfile) {
  if (list.length >= maxWorkspaces) throw new Error('Workspace limit reached.');
  const id = randomUUID();
  return { id, label: labelValue(label), profileId: isolated ? id : profileId, isolated };
}

export function blankTab(): StoredTab {
  return { id: randomUUID(), url: '', title: 'New tab', pinned: false, muted: false, zoom: 100 };
}

export function storedTab(tab: StoredTab): StoredTab {
  const { id, url, title, pinned, muted, group, zoom } = tab;
  return { id, url: websiteDisplayUrl(url), title: (websiteDisplayUrl(title) || title).slice(0, 220), pinned, muted, group, ...(tab.tabColor && { tabColor: tab.tabColor }), zoom };
}

export function rememberClosed(recent: StoredTab[], saved: StoredTab): StoredTab[] {
  return [saved, ...recent.filter(tab => tab.id !== saved.id)].slice(0, maxClosed);
}

function loadTabs(raw: unknown, limit: number, seen: Set<string>): StoredTab[] {
  if (!Array.isArray(raw)) return [];
  const result: StoredTab[] = [];
  for (const entry of raw.slice(0, limit)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { id, url, title, pinned, muted, group, tabColor, zoom } = fields(entry);
    if (typeof id !== 'string' || !/^[a-f\d-]{36}$/u.test(id) || typeof url !== 'string' ||
      (url !== '' && !httpUrl(url)) || typeof title !== 'string' || title.length > 220 ||
      typeof pinned !== 'boolean' || typeof muted !== 'boolean') continue;
    let label: string | undefined, scale: number;
    try {
      label = group === undefined ? undefined : labelValue(group);
      scale = integer(zoom, 'page zoom', 50, 250);
    } catch {
      continue;
    }
    // Prefer the open tab's identity. Reopening a closed tab must never shadow it.
    const uniqueId = seen.has(id) ? randomUUID() : id;
    seen.add(uniqueId);
    result.push({ id: uniqueId, url, title, pinned, muted, group: label,
      ...(isTabColor(tabColor) && { tabColor }), zoom: scale });
  }
  return result;
}

export function loadArrangement(db: PlatformState, workspaceId: string): Arrangement {
  let row: unknown;
  try {
    row = db.get(`tabs:${workspaceId}`);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { tabs: [], recent: [], vertical: false };
  const { tabs, recent, activeId, vertical } = fields(row);
  const seen = new Set<string>();
  const open = loadTabs(tabs, maxTabs, seen);
  const active = typeof activeId === 'string' && seen.has(activeId) ? activeId : undefined;
  return {
    tabs: open, recent: loadTabs(recent, maxClosed, seen),
    activeId: active, vertical: vertical === true,
  };
}

export function windowBounds(db: PlatformState, displayWorkArea: Rectangle, displayId: number): Rectangle {
  const raw = db.get(`window:${displayId}`);
  const bounds = raw !== undefined ? fields(raw) : {};
  const fit = (value: unknown, fallback: number, min: number, max: number) => Math.max(min,
    Math.min(max, typeof value === 'number' && Number.isSafeInteger(value) ? value : fallback));
  const width = fit(bounds.width, 1320, 800, displayWorkArea.width);
  const height = fit(bounds.height, 890, 535, displayWorkArea.height);
  return {
    width, height,
    x: fit(bounds.x, displayWorkArea.x + Math.round((displayWorkArea.width - width) / 2),
      displayWorkArea.x, displayWorkArea.x + displayWorkArea.width - width),
    y: fit(bounds.y, displayWorkArea.y + Math.round((displayWorkArea.height - height) / 2),
      displayWorkArea.y, displayWorkArea.y + displayWorkArea.height - height),
  };
}
