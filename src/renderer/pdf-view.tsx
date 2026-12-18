import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist';
import { box, moved, rotate, stroke, type Mark, type Point, type Sheet } from './pdf-model';
import { errorText, useLocale } from './ui';

export type Tool = 'select' | Mark['kind'];
type Preview = { pdf: PDFDocumentProxy; sheet: Sheet; label: string };
type Controls = {
  bounds: RefObject<number[]>;
  tool: Tool; color: string; size: number; labelText: string; selected: number;
  select: (index: number) => void;
  update: (index: number, mark: Mark) => void;
  warn: (message: string) => void;
};
type Gesture = { pointer: number; origin: Point; index: number; preview: Mark };

function project(view: PageViewport, point: Point): Point {
  const [x, y] = view.convertToViewportPoint(point.x, point.y);
  return { x, y };
}

function Shape({ mark, view }: { mark: Mark; view: PageViewport }) {
  if (mark.kind === 'text') {
    const { x, y } = project(view, mark.points[0]);
    return <text x={x} y={y} fill={mark.color} fontSize={mark.size} transform={`rotate(${view.rotation - (mark.angle ?? 0)} ${x} ${y})`}>{mark.text}</text>;
  }
  if (mark.kind === 'box' || mark.kind === 'highlight') {
    const rect = box(mark.points.map(point => project(view, point)));
    return mark.kind === 'highlight' ?
      <rect {...rect} fill={mark.color} opacity=".42" style={{ mixBlendMode: 'multiply' }} /> :
      <rect {...rect} stroke={mark.color} strokeWidth={mark.size} fill="none" />;
  }
  const points = stroke(mark).map(point => project(view, point)).map(({ x, y }) => x + ',' + y).join(' ');
  return <polyline points={points} stroke={mark.color} strokeWidth={mark.size} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
}

function Artwork({ view, sheet, controls }: { view: PageViewport; sheet: Sheet; controls?: Controls }) {
  const [drag, setDrag] = useState<Gesture>();
  const { t } = useLocale();

  function point(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * view.width;
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * view.height;
    const [px, py] = view.convertToPdfPoint(x, y);
    return { x: px, y: py };
  }

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (!controls || !event.isPrimary || event.button !== 0 || drag) return;
    const { tool, size, color, labelText, select, update, warn } = controls;
    const origin = point(event);
    const index = Number((event.target as Element).closest('[data-mark]')?.getAttribute('data-mark') ?? -1);
    warn('');
    if (tool === 'text') {
      const text = labelText.trim().normalize();
      if (!text) { warn(t('Type the text before placing it.')); return; }
      update(-1, { kind: tool, color, size, text, angle: view.rotation, points: [origin] });
      return;
    }
    select(tool === 'select' ? index : -1);
    if (tool === 'select' && index < 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const preview = tool === 'select' ? sheet.marks[index] :
      { kind: tool, color, size, points: tool === 'ink' ? [origin] : [origin, origin] };
    setDrag({ pointer: event.pointerId, origin, index: tool === 'select' ? index : -1, preview });
  }

  function track(event: PointerEvent<SVGSVGElement>, finish: boolean) {
    if (!controls || !drag || drag.pointer !== event.pointerId) return;
    const next = point(event);
    const { index, origin, preview } = drag;
    const dx = next.x - origin.x, dy = next.y - origin.y;
    const mark = index >= 0 ? moved(sheet.marks[index], dx, dy, view.viewBox) :
      { ...preview, points: preview.kind === 'ink' ? [...preview.points, next] : [origin, next] };
    if (!finish) { setDrag({ ...drag, preview: mark }); return; }
    setDrag(undefined);
    if (index < 0 && (mark.kind === 'highlight' || mark.kind === 'box') && (!dx || !dy)) return;
    if (Math.hypot(dx, dy) > .4 || (index < 0 && mark.points.length > 2)) controls.update(index, mark);
  }

  return <svg className="pdf-art" data-tool={controls?.tool} viewBox={`0 0 ${view.width} ${view.height}`}
    onPointerDown={begin} onPointerMove={event => track(event, false)} onPointerUp={event => track(event, true)}
    onLostPointerCapture={() => setDrag(undefined)} onPointerCancel={() => setDrag(undefined)}>
    {sheet.marks.map((mark, i) => <g key={i} data-mark={i} className={controls?.selected === i ? 'selected-mark' : ''}>
      <Shape view={view} mark={drag?.index === i ? drag.preview : mark} />
    </g>)}
    {drag?.index === -1 && <Shape view={view} mark={drag.preview} />}
  </svg>;
}

export function Paper({ pdf, sheet, label, zoom = 0, controls, onText, onReady, onError }: Preview & {
  zoom?: number; controls?: Controls; onText?: (value: string) => void;
  onReady?: (ready: boolean) => void; onError?: (message: string) => void;
}) {
  const thumbnail = !controls;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<PageViewport>();
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(1);
  const { page, turn } = sheet;
  useEffect(() => {
    const parent = canvas.current!.parentElement!.parentElement!;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, Math.floor(entry.contentRect.width))));
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!width) return;
    const target = canvas.current!;
    let active = true;
    let render: RenderTask | undefined;
    let renderedPage: PDFPageProxy | undefined;
    onReady?.(false);
    const draw = async () => {
      const item = await pdf.getPage(page + 1);
      if (!active) return;
      renderedPage = item;
      const rotation = rotate(item.rotate + turn);
      const base = item.getViewport({ scale: 1 / item.userUnit, rotation });
      const scale = Math.min(4096 / Math.max(base.width, base.height),
        thumbnail ? target.parentElement!.parentElement!.clientHeight / base.height : Infinity,
        zoom ? zoom / 100 * item.userUnit : width / base.width);
      const pixels = Math.min(window.devicePixelRatio || 1, 2, 4096 / (scale * Math.max(base.width, base.height)));
      const viewport = item.getViewport({ scale: scale * pixels / item.userUnit, rotation });
      target.width = Math.max(1, Math.round(viewport.width));
      target.height = Math.max(1, Math.round(viewport.height));
      setView(undefined);
      setRatio(scale);
      render = item.render({ canvas: target, viewport });
      await render.promise;
      if (!active) return;
      if (controls) controls.bounds.current = base.viewBox;
      setView(base);
      onReady?.(true);
      if (!thumbnail && onText) {
        const content = await item.getTextContent();
        if (active) onText(content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').slice(0, 150000));
      }
    };
    void draw().catch(error => { if (active) onError?.(errorText(error)); });
    return () => {
      active = false;
      render?.cancel();
      renderedPage?.cleanup();
      target.width = target.height = 0;
    };
  }, [pdf, page, turn, zoom, width, thumbnail, onText, onReady, onError]);

  return <div className="pdf-sheet" style={view ? { width: view.width * ratio, aspectRatio: String(view.width / view.height),
    '--pdf-ratio': view.width / view.height } as CSSProperties : undefined}>
    <canvas ref={canvas} aria-label={label} />
    {view && <Artwork view={view} sheet={sheet} controls={controls} />}
  </div>;
}

// Keep only the visible rows and a small overscan mounted, even for books with thousands of pages.
export function PageRail({ pages, index, label, documentFor, navigate }: {
  pages: Sheet[]; index: number; label: string; documentFor(source: number): PDFDocumentProxy;
  navigate(index: number): void;
}) {
  const rail = useRef<HTMLElement>(null);
  const [window, setWindow] = useState({ start: 0, end: 12, step: 170 });
  useLayoutEffect(() => {
    const parent = rail.current!;
    const list = parent.firstElementChild as HTMLElement;
    const measure = () => {
      const first = list.firstElementChild as HTMLElement | null;
      if (!first) return;
      const step = first.offsetHeight + parseFloat(getComputedStyle(list).rowGap);
      if (!(step > 0)) return;
      const start = Math.max(0, Math.min(pages.length - 1, Math.floor(parent.scrollTop / step) - 3));
      const end = Math.min(pages.length, start + Math.ceil(parent.clientHeight / step) + 7);
      setWindow(old => old.start === start && old.end === end && old.step === step ? old : { start, end, step });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    observer.observe(list);
    parent.addEventListener('scroll', measure);
    measure();
    return () => { observer.disconnect(); parent.removeEventListener('scroll', measure); };
  }, [pages.length]);
  useLayoutEffect(() => {
    const parent = rail.current!;
    const top = index * window.step + 8;
    if (top < parent.scrollTop || top + window.step > parent.scrollTop + parent.clientHeight)
      parent.scrollTop = Math.max(0, top - parent.clientHeight / 2);
  }, [index, window.step]);
  const start = Math.min(window.start, pages.length - 1);
  return <aside ref={rail} className="pdf-rail" aria-label={label}>
    <div className="pdf-thumbs" style={{ paddingBlockStart: 8 + start * window.step,
      paddingBlockEnd: 8 + Math.max(0, pages.length - window.end) * window.step }}>
      {pages.slice(start, window.end).map((item, row) => {
        const i = row + start;
        return <Thumbnail key={item.source + '-' + item.page} sheet={item} pdf={documentFor(item.source)}
          label={String(i + 1)} active={i === index} onClick={() => navigate(i)} />;
      })}
    </div>
  </aside>;
}

function Thumbnail({ pdf, sheet, label, active, onClick }: Preview & { active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const button = ref.current!;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, []);
  return <button type="button" ref={ref} aria-current={active ? 'page' : undefined} onClick={onClick}>
    <div className="pdf-thumb">{visible && <Paper pdf={pdf} sheet={sheet} label={label} />}</div>
    <span>{label}{sheet.marks.length > 0 && <i />}</span>
  </button>;
}
