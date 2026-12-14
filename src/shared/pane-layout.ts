// Coordinates are in window DIPs, including when the shell uses CSS zoom.
export const paneGutter = 10;
export const minimumExtensionArea = 560;
export const minimumSplitArea = 520;
const minimumPanel = 280;
const minimumPage = minimumExtensionArea - paneGutter - minimumPanel;
const combinedArea = minimumSplitArea + paneGutter + minimumPanel;

export function bounded(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function extensionSize(area: number, preferred?: number, split = false) {
  const min = minimumPanel;
  const reserve = split && area >= combinedArea ? minimumSplitArea : minimumPage;
  const max = Math.max(min, Math.min(Math.floor(area * .75), area - paneGutter - reserve));
  return { min, max, value: bounded(preferred ?? Math.floor(area * .32), min, max) };
}

export function dockSize(total: number, rail: number, zoom: number, extension: boolean, split: boolean, preferred?: number) {
  const available = Math.floor(total - rail);
  // Preserve each open pane when the window can accommodate its minimum width.
  const remaining = available - minimumPanel - paneGutter;
  const reserve = extension && split && remaining >= combinedArea ? combinedArea :
    extension && remaining >= minimumExtensionArea ? minimumExtensionArea :
    split && remaining >= minimumSplitArea ? minimumSplitArea : minimumPage;
  const max = Math.max(0, Math.floor(Math.min(available * .75, available - reserve - paneGutter)));
  const min = Math.min(max, minimumPanel);
  const initial = Math.min(total * .48, bounded(total * .32, 322 * zoom, 410 * zoom));
  return { min, max, value: bounded(preferred ?? initial, min, max) };
}

export function splitSize(area: number, ratio = 5000) {
  const available = area - paneGutter;
  const min = Math.max(200, Math.ceil(available * .25));
  const max = available - min;
  return { min, max, value: bounded(available * ratio / 10000, min, max) };
}
