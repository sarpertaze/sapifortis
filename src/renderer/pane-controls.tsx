import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { bounded, dockSize, extensionSize, minimumExtensionArea, minimumSplitArea, paneGutter, splitSize } from "../shared/pane-layout";
import { call } from "./api";
import { useLocale } from "./ui";

type Pane = "dock" | "extension" | "split" | "ai" | "research";
type Sizes = Partial<Record<Pane, number>>;
type Handle = { pane: Pane; left: number; value: number; min: number; max: number; sign: number; span?: number };

function preferenceKey(profile: string, pane: Pane, extension?: string) {
  return JSON.stringify(["pane-size", profile, pane, pane === "extension" ? extension : null]);
}

function readSize(profile: string | undefined, pane: Pane, extension?: string) {
  if (!profile) return;
  try {
    const value = Number(localStorage.getItem(preferenceKey(profile, pane, extension)));
    if (Number.isInteger(value) && (pane === "split" ? value >= 2500 && value <= 7500 : value >= 280 && value <= 16384))
      return value;
  } catch { /* Keep the controls usable when storage is unavailable. */ }
}

function saveSize(profile: string | undefined, pane: Pane, value?: number, extension?: string) {
  if (!profile) return;
  const key = preferenceKey(profile, pane, extension);
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch { /* Session-only sizing still works. */ }
}

function Separator({ handle, resize }: { handle: Handle; resize: (size: number | undefined, commit: boolean) => void }) {
  const { t } = useLocale();
  const { pane, value, min, max, sign, left } = handle;
  const drag = useRef<{ id: number; start: number; initial: number; moved: boolean } | null>(null);
  const label = t(pane === "extension" ? "Resize extension side panel" : pane === "split" ? "Resize split tabs" : "Resize side panel");
  const change = (next: number, commit = true) => resize(bounded(next, min, max), commit);
  const move = (event: PointerEvent, finish: boolean) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const delta = event.clientX - current.start;
    if (Math.abs(delta) >= 2) current.moved = true;
    if (finish) drag.current = null;
    if (current.moved) change(current.initial + sign * delta, finish);
  };
  return <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} data-pane={pane}
    title={label + " · " + t("Double-click to reset")} className="pane-separator"
    style={{ left: `calc(${left}px / var(--shell-zoom))`, width: `calc(${paneGutter}px / var(--shell-zoom))` }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, start: event.clientX, initial: value, moved: false };
    }}
    onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
    onLostPointerCapture={() => {
      if (drag.current?.moved) change(value);
      drag.current = null;
    }}
    onDoubleClick={() => resize(undefined, true)}
    onKeyDown={event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const step = event.shiftKey ? 40 : 10;
      switch (event.key) {
        case "ArrowLeft": change(value - sign * step); break;
        case "ArrowRight": change(value + sign * step); break;
        case "Home": change(min); break;
        case "End": change(max); break;
        case "Enter": resize(undefined, true); break;
        default: return;
      }
      event.preventDefault();
    }} />;
}

export function SideSheetControl({ profile, pane, zoom }: { profile?: string; pane: "ai" | "research"; zoom: number }) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => readSize(profile, pane));
  const [space, setSpace] = useState(window.innerWidth);
  const { locale } = useLocale();
  const max = Math.floor(space * .75);
  const min = Math.min(max, Math.max(320, Math.round(310 * zoom)));
  const value = bounded(width ?? 565 * zoom, min, max);
  useLayoutEffect(() => {
    const sheet = root.current!.parentElement!;
    const scrim = sheet.parentElement!;
    const observer = new ResizeObserver(() => setSpace(scrim.getBoundingClientRect().width));
    observer.observe(scrim);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    root.current!.parentElement!.style.width = `${value / zoom}px`;
  }, [value, zoom]);
  return <div className="sheet-control" ref={root}>
    <Separator handle={{ pane, left: 0, min, max, value, sign: locale === "ar" ? 1 : -1 }} resize={(next, commit) => {
      setWidth(next);
      if (commit) saveSize(profile, pane, next);
    }} />
  </div>;
}

export function PaneControls({ profile, extension, split, dock, zoom, covered, overlay, fullscreen, vertical, finding, home }: {
  profile?: string; extension?: string; split: boolean; dock: boolean; zoom: number;
  covered: boolean; overlay: boolean; fullscreen: boolean; vertical: boolean; finding: boolean; home: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const stored = useRef<Sizes | null>(null);
  if (!stored.current) stored.current = {
    dock: readSize(profile, "dock"), extension: readSize(profile, "extension", extension), split: readSize(profile, "split"),
  };
  const sizes = stored.current;
  const [handles, setHandles] = useState<Handle[]>([]);
  const redraw = useRef(() => {});
  const { locale } = useLocale();
  useLayoutEffect(() => {
    const anchor = root.current!.parentElement!;
    const grid = anchor.parentElement!;
    const rail = grid.querySelector(".vertical-rail");
    let frame = 0;
    let last = "";
    const update = () => {
      frame = 0;
      const next: Handle[] = [];
      const rtl = getComputedStyle(grid).direction === "rtl";
      let dockBounds;
      if (dock) {
        dockBounds = dockSize(grid.getBoundingClientRect().width, rail?.getBoundingClientRect().width ?? 0,
          zoom, !!extension, split, sizes.dock);
        grid.style.setProperty("--dock-width", `${dockBounds.value / zoom}px`);
      }
      const rect = anchor.getBoundingClientRect();
      const gap = dock ? paneGutter : 0;
      const start = rtl ? gap : 0;
      const width = Math.max(0, Math.floor(rect.width) - gap);
      const height = Math.max(0, Math.floor(rect.height));
      const viewport = { x: Math.round(rect.left) + start, y: Math.round(rect.top),
        width: covered ? 0 : width, height: covered ? 0 : height, overlay,
        extensionWidth: extension ? sizes.extension : undefined, splitRatio: sizes.split };
      const key = JSON.stringify(viewport);
      if (key !== last) {
        last = key;
        void call("browser.viewport", viewport).catch(() => {});
      }
      let page = width;
      if (!covered && !fullscreen && !overlay && height) {
        if (dockBounds) next.push({ pane: "dock", ...dockBounds, left: rtl ? 0 : width, sign: rtl ? 1 : -1 });
        if (extension && width >= minimumExtensionArea) {
          const size = extensionSize(width, sizes.extension, split);
          page -= size.value + paneGutter;
          next.push({ pane: "extension", ...size, left: start + page, sign: -1 });
        }
        if (split && page >= minimumSplitArea) {
          const size = splitSize(page, sizes.split);
          next.push({ pane: "split", ...size, left: start + size.value, sign: 1, span: page - paneGutter });
          page = size.value;
        }
      }
      anchor.style.setProperty("--page-left", `${start / zoom}px`);
      anchor.style.setProperty("--page-right", `${(width - page + gap - start) / zoom}px`);
      setHandles(next);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    redraw.current = schedule;
    const observer = new ResizeObserver(schedule);
    observer.observe(anchor);
    observer.observe(grid);
    if (rail) observer.observe(rail);
    window.addEventListener("resize", schedule);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
      grid.style.removeProperty("--dock-width");
    };
  }, [sizes, extension, split, dock, zoom, covered, overlay, fullscreen, vertical, finding, home, locale]);

  return <div ref={root} className="pane-controls">
    {handles.map(handle => <Separator key={handle.pane} handle={handle} resize={(value, commit) => {
      const { pane, span } = handle;
      const preferred = span && value !== undefined ? Math.round(value * 10000 / span) : value;
      sizes[pane] = preferred;
      redraw.current();
      if (commit) saveSize(profile, pane, preferred, extension);
    }} />)}
  </div>;
}
