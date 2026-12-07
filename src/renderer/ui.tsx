import type { ComponentPropsWithRef, ReactNode } from 'react';
import type { Action, ActionResult, Panel } from '../shared/contracts';
import { useI18n } from './i18n';
import { Icon } from './visuals';

export type Dispatch = (action: Action, quiet?: boolean) => Promise<ActionResult>;

export const panelNames: Record<Panel, [string, string]> = {
  browse: ['Home', 'globe'],
  settings: ['Settings', 'settings'],
  ai: ['Sapifortis AI', 'ai-core'],
  'ai-models': ['Model Hub', 'model-hub'],
  languages: ['Language Manager', 'languages'],
  workspaces: ['Workspaces', 'workspace'],
  tabs: ['Tabs', 'tabs'],
  privacy: ['Privacy Shield', 'shield'],
  extensions: ['Extension Hub', 'extensions'],
  resources: ['Resource Monitor', 'memory'],
  reader: ['Reader Mode', 'reader'],
  pdf: ['PDF Studio', 'pdf'],
  help: ['Help Center', 'terminal'],
  bookmarks: ['Bookmarks', 'bookmark'],
  history: ['History', 'history'],
  downloads: ['Download Center', 'download'],
};

export const themeNames = {
  midnight: 'Midnight Intelligence',
  matrix: 'Matrix Classic',
  nordic: 'Nordic Light',
  silicon: 'Silicon Black',
  adaptive: 'Adaptive System',
} as const;

export const permissionCategory = { media: 'Camera or microphone', geolocation: 'Location', notifications: 'Notifications' };

export function Button({ icon, children, className = '', ...props }: ComponentPropsWithRef<'button'> & { icon?: string }) {
  return <button type="button" {...props} className={`button ${className}`}>{icon && <Icon name={icon} size={16} />}{children}</button>;
}

export function GoTo({ panel, dispatch, className = '' }: { panel: Panel; dispatch: Dispatch; className?: string }) {
  const { t } = useI18n();
  const [label, icon] = panelNames[panel];
  return <Button className={className} icon={icon} onClick={() => void dispatch({ type: 'panel', panel })}>{t(label)}</Button>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function readableDate(timestamp: number, language: string, includeTime = true) {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', ...(includeTime ? { timeStyle: 'short' as const } : {}) }).format(timestamp);
}

export function readableSize(bytes: number, language: string) {
  const value = Math.max(0, bytes);
  const unit = value >= 1024 ** 3 ? 'gigabyte' : value >= 1024 ** 2 ? 'megabyte' : value >= 1024 ? 'kilobyte' : 'byte';
  const divisor = { byte: 1, kilobyte: 1024, megabyte: 1024 ** 2, gigabyte: 1024 ** 3 }[unit];
  return new Intl.NumberFormat(language, { style: 'unit', unit, maximumFractionDigits: 1 }).format(value / divisor);
}
