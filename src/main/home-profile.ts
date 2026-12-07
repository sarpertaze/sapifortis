import { defaultHomeSettings, defaultHomeWidgets, type AppData, type HomeProfile } from '../shared/contracts';
import { validateHomeSettings } from './vault-schema';

export function homeProfile(data: AppData, key: string, isPrivate: boolean): HomeProfile {
  if (isPrivate) return { settings: { ...defaultHomeSettings, showAiHome: false }, widgets: [], shortcuts: [], notes: '' };
  if (key === 'shared') return { settings: validateHomeSettings(data.settings),
    widgets: data.widgets, shortcuts: data.shortcuts, notes: data.notes };
  return data.homeProfiles[key] ?? {
    settings: { ...defaultHomeSettings }, widgets: defaultHomeWidgets(), shortcuts: [], notes: '',
  };
}

export function saveHomeProfile(data: AppData, key: string, next: HomeProfile): void {
  if (key === 'shared') {
    data.settings = { ...data.settings, ...next.settings };
    data.widgets = next.widgets;
    data.shortcuts = next.shortcuts;
    data.notes = next.notes;
  } else {
    data.homeProfiles[key] = next;
  }
}
