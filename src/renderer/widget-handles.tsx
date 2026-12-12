import { useEffect, useLayoutEffect, useRef, type PointerEvent, type KeyboardEvent } from "react";
import type { HomeLayout, Widget } from "./api";
import { useLocale } from "./ui";
import "./widget-handles.css";

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function WidgetHandles({ id, layout, save, label }: {
  id: Widget; layout: HomeLayout; save: (layout: HomeLayout) => void; label: string;
}) {
  const { t } = useLocale();
  const grip = useRef<HTMLButtonElement>(null);
  const cleanup = useRef<() => void>(() => {});
  const height = layout.heights?.[id];
  const width = layout.full?.includes(id) ? 3 : layout.wide.includes(id) ? 2 : 1;
  useLayoutEffect(() => {
    const card = grip.current!.parentElement!;
    card.style.setProperty("--card-height", height ? height + "px" : "auto");
    card.classList.toggle("fixed-height", !!height);
  }, [height]);
  useEffect(() => () => cleanup.current(), []);
  function resize(span: number, pixels?: number) {
    const heights = { ...layout.heights };
    if (pixels) heights[id] = clamp(pixels,140,800);
    else delete heights[id];
    save({ ...layout, heights, wide: layout.order.filter(key => key === id ? span === 2 : layout.wide.includes(key)),
      full: layout.order.filter(key => key === id ? span === 3 : layout.full?.includes(key)) });
  }
  function move(target: Widget) {
    const order = [...layout.order];
    const position = order.indexOf(target);
    if (target === id || position < 0) return;
    order.splice(order.indexOf(id),1);
    order.splice(position,0,id);
    save({ ...layout, order });
  }
  function keyboard(e: KeyboardEvent, size: boolean) {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
    if (size) {
      if (e.key === "ArrowUp" || e.key === "ArrowDown")
        resize(width,grip.current!.parentElement!.offsetHeight + step * 24);
      else resize(clamp(width + step,1,layout.columns),height);
    } else {
      const visible = layout.order.filter(key => !layout.hidden.includes(key));
      const target = visible[visible.indexOf(id) + step];
      if (target) move(target);
    }
  }
  function begin(e: PointerEvent<HTMLButtonElement>, size: boolean) {
    if (!e.isPrimary || e.button !== 0) return;
    cleanup.current();
    const handle = e.currentTarget;
    const card = handle.parentElement!;
    const grid = card.parentElement!;
    const home = grid.closest<HTMLElement>(".home")!;
    const columns = Number(getComputedStyle(grid).getPropertyValue("--tracks"));
    const pitch = (grid.clientWidth + parseFloat(getComputedStyle(grid).columnGap)) / columns;
    const scale = grid.getBoundingClientRect().width / grid.offsetWidth;
    const original = card.offsetHeight;
    const rtl = getComputedStyle(grid).direction === "rtl";
    const atEnd = Number(card.style.gridColumnStart) + Math.min(width,columns) - 1 === columns;
    const fromEnd = atEnd && width === 1 && columns > 1;
    const startScroll = home.scrollTop;
    let target: HTMLElement | null = null;
    let x = e.clientX, y = e.clientY, span = width, pixels = height;
    const box = home.getBoundingClientRect();
    const preview = document.createElement("div");
    preview.className = "widget-preview";
    card.append(preview);
    handle.setPointerCapture(e.pointerId);
    card.classList.add("adjusting");
    function update() {
      if (size) {
        const dx = (x - e.clientX) / scale * (rtl ? -1 : 1);
        const dy = (y - e.clientY) / scale + home.scrollTop - startScroll;
        span = Math.abs(dx) < 6 ? width : clamp(Math.min(width,columns) + (fromEnd ? Math.abs(dx) : dx) / pitch,1,columns);
        pixels = Math.abs(dy) < 6 ? height : clamp(original + dy,140,800);
        const shift = Math.max(0, Number(card.style.gridColumnStart) - 1 + Math.min(span,columns) - columns);
        preview.style.insetInlineStart = (-shift * pitch) + "px";
        preview.style.width = (Math.min(span,columns) * pitch - parseFloat(getComputedStyle(grid).columnGap)) + "px";
        preview.style.height = (pixels ?? original) + "px";
        preview.textContent = Math.round(parseFloat(preview.style.width)) + " × " + (pixels ?? original) + " px";
      } else {
        target?.classList.remove("drop-target");
        const hit = document.elementFromPoint(x,y)?.closest<HTMLElement>(".widgets > .widget");
        target = hit && hit !== card && hit.parentElement === grid ? hit : null;
        target?.classList.add("drop-target");
        preview.textContent = label;
        const rect = card.getBoundingClientRect();
        preview.style.left = (x-rect.left)/scale + 8 + "px";
        preview.style.top = (y-rect.top)/scale + 8 + "px";
      }
    }
    const tick = window.setInterval(() => {
      const step = y < box.top + 32 ? -14 : y > box.bottom - 32 ? 14 : 0;
      if (step) { home.scrollTop += step; update(); }
    }, 24);
    function drag(event: globalThis.PointerEvent) {
      if (event.pointerId !== e.pointerId) return;
      x = event.clientX; y = event.clientY; update();
    }
    function cancel() {
      clearInterval(tick);
      target?.classList.remove("drop-target");
      card.classList.remove("adjusting");
      preview.remove();
      window.removeEventListener("pointercancel",cancel);
      window.removeEventListener("pointermove",drag);
      window.removeEventListener("pointerup",finish);
      handle.removeEventListener("lostpointercapture",cancel);
      window.removeEventListener("keydown",escape,true);
      window.removeEventListener("blur",cancel);
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
      cleanup.current = () => {};
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") { event.stopPropagation(); cancel(); }
    }
    function finish(event: globalThis.PointerEvent) {
      if (event.pointerId !== e.pointerId) return;
      drag(event);
      const destination = target?.querySelector("h2")?.id;
      cancel();
      if (size && (span !== width || pixels !== height)) resize(span,pixels);
      if (!size && destination) move(destination as Widget);
    }
    cleanup.current = cancel;
    window.addEventListener("pointercancel",cancel);
    window.addEventListener("pointermove",drag);
    window.addEventListener("pointerup",finish);
    handle.addEventListener("lostpointercapture",cancel);
    window.addEventListener("keydown",escape,true);
    window.addEventListener("blur",cancel);
  }
  const dragLabel = t("Drag to move or use arrow keys");
  const sizeLabel = t("Drag to resize or use arrow keys. Double-click to reset.");
  return <>
    <button ref={grip} className="widget-grip" type="button" title={dragLabel} aria-label={label + " · " + dragLabel}
      onKeyDown={e => keyboard(e,false)} onPointerDown={e => begin(e,false)}>
      <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true">
        {[4,10,16].map(y => <g key={y}><circle cx="4" cy={y} r="1.6"/><circle cx="10" cy={y} r="1.6"/></g>)}
      </svg>
    </button>
    <button type="button" className="widget-resize" title={sizeLabel} aria-label={label + " · " + sizeLabel}
      onKeyDown={e => { if (e.key === "Enter") resize(1); else keyboard(e,true); }}
      onDoubleClick={() => resize(1)} onPointerDown={e => begin(e,true)}>
      <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M3 13L13 3M9 13L13 9"/>
      </svg>
    </button>
  </>;
}
