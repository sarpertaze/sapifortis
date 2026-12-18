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

function loadTabs(raw: unknown, limit: number): StoredTab[] {
  if (!Array.isArray(raw) || raw.length > limit) throw new Error('Invalid saved tabs.');
  const seen = new Set<string>();
  return raw.map((entry) => {
    const { id, url, title, pinned, muted, group, tabColor, zoom } = fields(entry);
    if (typeof id !== 'string' || !/^[a-f\d-]{36}$/u.test(id) || seen.has(id) || typeof url !== 'string' ||
      (url !== '' && !httpUrl(url)) || typeof title !== 'string' || title.length > 220 ||
      typeof pinned !== 'boolean' || typeof muted !== 'boolean') throw new Error('Invalid saved tab.');
    seen.add(id);
    return { id, url, title, pinned, muted, group: group === undefined ? undefined : labelValue(group),
      ...(isTabColor(tabColor) && { tabColor }),
      zoom: integer(zoom, 'page zoom', 50, 250) };
  });
}

export function loadArrangement(db: PlatformState, workspaceId: string): Arrangement {
  const row = db.get(`tabs:${workspaceId}`);
  if (row === undefined) return { tabs: [], recent: [], vertical: false };
  const { tabs, recent, activeId, vertical } = fields(row);
  return {
    tabs: loadTabs(tabs, maxTabs), recent: loadTabs(recent, maxClosed),
    activeId: typeof activeId === 'string' ? activeId : undefined,
    vertical: optionalBool(vertical, 'tab alignment'),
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
