import type { ThemeColors } from './contracts';

export function relativeLuminance(hex: string): number {
  const colors = [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red, green, blue] = colors.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(first: string, second: string): number {
  const a = relativeLuminance(first) + 0.05;
  const b = relativeLuminance(second) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

export function hasAccessibleThemeColors(colors: ThemeColors): boolean {
  const surfaces = [colors.background, colors.surface];
  return surfaces.every(surface => contrastRatio(colors.text, surface) >= 4.5 && contrastRatio(colors.accent, surface) >= 3);
}
