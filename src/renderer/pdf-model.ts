export type Point = { x: number; y: number };
export type Mark = {
  kind: 'text' | 'ink' | 'highlight' | 'box' | 'arrow';
  points: Point[];
  color: string;
  size: number;
  text?: string;
  angle?: number;
};
export type Sheet = { source: number; page: number; turn: number; marks: Mark[] };
export type Edition = { pages: Sheet[]; index: number };
export type History = { past: Edition[]; present: Edition; future: Edition[] };
export type WriteRequest = { files: Uint8Array[]; pages: Sheet[]; font?: Uint8Array };

export function sheets(source: number, count: number): Sheet[] {
  return Array.from({ length: count }, (_, page) => ({ source, page, turn: 0, marks: [] }));
}

export function startEdition(pages: Sheet[]): History {
  return { past: [], present: { pages, index: 0 }, future: [] };
}

export function change(history: History, pages: Sheet[], index = history.present.index): History {
  if (!pages.length || index < 0 || index >= pages.length) return history;
  return { past: [...history.past.slice(-59), history.present], present: { pages, index }, future: [] };
}

export function step(history: History, redo: boolean): History {
  const { past, present, future } = history;
  if (redo) return future.length ? { past: [...past, present], present: future[0], future: future.slice(1) } : history;
  return past.length ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] } : history;
}

export function originalOrder(pages: Sheet[], count: number) {
  return pages.length === count && pages.every((item, index) => !item.source && item.page === index);
}

export function rotate(angle: number) {
  return ((angle % 360) + 360) % 360;
}

export function box([a, b]: Point[]) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

// Keep both the preview and the PDF writer in the document's unscaled coordinates.
export function stroke(mark: Mark) {
  if (mark.kind !== 'arrow') return mark.points;
  const [a, b] = mark.points;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const length = Math.min(6 + mark.size * 2.5, Math.hypot(b.y - a.y, b.x - a.x) * .45);
  const wing = (delta: number) => ({ x: b.x - Math.cos(angle + delta) * length, y: b.y - Math.sin(angle + delta) * length });
  return [a, b, wing(.5), b, wing(-.5)];
}

export function moved(mark: Mark, dx: number, dy: number, bounds: number[]): Mark {
  for (const { x, y } of mark.points) {
    dx = Math.max(bounds[0] - x, Math.min(bounds[2] - x, dx));
    dy = Math.max(bounds[1] - y, Math.min(bounds[3] - y, dy));
  }
  return { ...mark, points: mark.points.map(({ x, y }) => ({ x: x + dx, y: y + dy })) };
}

// A text mark is anchored at its baseline. Its advance can run along either PDF axis.
export function fitText(mark: Mark, bounds: number[], width: number): Mark | null {
  const ascent = mark.size, descent = mark.size * .3;
  const offsets = {
    0: [0, -descent, width, ascent],
    90: [-ascent, 0, descent, width],
    180: [-width, -ascent, 0, descent],
    270: [-descent, -width, ascent, 0],
  }[rotate(mark.angle ?? 0)]!;
  const [left, bottom, right, top] = bounds.map((n, i) => n - offsets[i] + (i < 2 ? 1 : -1));
  if (left > right || bottom > top) return null;
  return moved(mark, 0, 0, [left, bottom, right, top]);
}
