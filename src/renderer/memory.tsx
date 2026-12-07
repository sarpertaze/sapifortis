import type { TabState } from '../shared/contracts';
import type { TabLifecycle, TabProtection } from '../shared/memory-profiles';
import type { Dispatch } from './ui';

export const lifecycleLabels: Record<TabLifecycle, string> = {
  home: 'Browser home', lazy: 'Pending first load', visible: 'Visible page', hidden: 'Background page',
  sleeping: 'Sleeping tab', discarded: 'Unloaded', inactive: 'Inactive', restoring: 'Reopening page', crashed: 'Page process closed', failed: 'Page unavailable',
};

export const protectionLabels: Record<TabProtection, string> = {
  active: 'Selected tab', split: 'Split view', pinned: 'Pinned', tab: 'Tab protection', origin: 'Site protection',
  loading: 'Navigation or permission pending', media: 'Media playback or capture', download: 'Download in progress',
  unknown: 'Page activity is unverified',
  form: 'Form or editable page',
};

export const pressureLabels = {
  unknown: 'Windows memory pressure unknown', normal: 'Windows memory pressure normal', low: 'Windows low-memory signal',
};

export function canUnload(tab: TabState): boolean {
  return Boolean(tab.url && !tab.discarded && tab.keepActive !== 'effective' && tab.protections.every((reason) => reason === 'unknown') &&
    (tab.lifecycle === 'hidden' || tab.lifecycle === 'failed'));
}

export function connectionHint(dispatch: Dispatch, source: 'shortcut' | 'bookmark', id: string, enabled: boolean) {
  if (!enabled) return {};
  const signal = (enabled: boolean) => () => void dispatch({ type: 'memory:hint', source, id, enabled }, true);
  return { onPointerEnter: signal(true), onPointerLeave: signal(false), onFocus: signal(true), onBlur: signal(false) };
}
