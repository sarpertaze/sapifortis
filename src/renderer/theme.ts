import type { CSSProperties } from 'react';
import { themePalettes, type BuiltinTheme, type CustomTheme, type Snapshot, type ThemeColors } from '../shared/contracts';
import { contrastRatio, relativeLuminance } from '../shared/theme-colors';
import { themeNames } from './ui';

export function themePresentation(state: Snapshot, preview: CustomTheme | null) {
  const { theme, adaptiveDark, adaptiveLight, backgroundOpacity } = state.settings;
  const selected = preview ?? state.themes.find((item) => item.id === theme);
  const builtin = theme === 'adaptive' ? (state.systemDark ? adaptiveDark : adaptiveLight) : theme;
  const id = Object.hasOwn(themePalettes, builtin) ? builtin as BuiltinTheme : 'midnight';
  const colors = selected?.colors ?? themePalettes[id];
  const tone = relativeLuminance(colors.background) > .35 ? 'light' : 'dark';
  const variant = selected ? (tone === 'light' ? 'nordic' : 'midnight') : id;
  const name = selected?.name ?? themeNames[theme === 'adaptive' ? 'adaptive' : id];
  const contrast = (color: string) => Math.min(contrastRatio(color, colors.background), contrastRatio(color, colors.surface));
  const legible = (color: string) => contrast(color) >= 4.5 ? color : colors.text;
  const warning = tone === 'light' ? '#7c3c13' : '#ffbd91';
  const danger = tone === 'light' ? '#8f2437' : '#ffb4bd';
  const style = {
    '--bg': colors.background, '--raised': colors.surface, '--accent': colors.accent, '--text': colors.text,
    '--ink': legible(colors.accent), '--warning': legible(warning), '--danger': legible(danger),
    ...(contrast(colors.text) < 6.5 ? { '--muted': colors.text, '--subtle': colors.text } : {}),
    '--on-accent': contrastRatio(colors.accent, '#000000') >= contrastRatio(colors.accent, '#ffffff') ? '#000' : '#fff',
    '--radius': `${selected?.radius ?? 10}px`, '--background-opacity': Math.sqrt(backgroundOpacity / 100),
  } as CSSProperties;
  return { variant, tone, name, custom: Boolean(selected), style };
}

export function swatchStyle(colors: ThemeColors) {
  return {
    '--sample-bg': colors.background, '--sample-surface': colors.surface,
    '--sample-accent': colors.accent, '--sample-text': colors.text,
  } as CSSProperties;
}
