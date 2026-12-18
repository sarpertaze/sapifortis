export const tabColors = {
  Blue: "#579dff", Teal: "#20bca9", Green: "#75bd50", Yellow: "#e4b838",
  Orange: "#fb9148", Red: "#f26777", Pink: "#e97cb7", Purple: "#ae89ff",
};
export type TabColor = keyof typeof tabColors;
export function isTabColor(value: unknown): value is TabColor {
  return typeof value === "string" && Object.hasOwn(tabColors, value);
}
export function groupColor(name: string): TabColor {
  const keys = Object.keys(tabColors) as TabColor[];
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return keys[hash % keys.length];
}
