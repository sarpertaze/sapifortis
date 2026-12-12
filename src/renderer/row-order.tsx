import { useContext, useEffect, useRef, type RefObject } from "react";
import { SectionVisible } from "./disclosure";
import { useLocale } from "./ui";

export function useRowOrder(rows: RefObject<HTMLDivElement | null>, list: string[], save: (next: string[]) => void, context: string) {
  const { t } = useLocale();
  const shown = useContext(SectionVisible);
  const drag = useRef<() => void>(() => {});
  const orderKey = JSON.stringify(list);
  useEffect(() => () => drag.current(), [orderKey, context, shown]);
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= list.length) return;
    const next = [...list];
    const [item] = next.splice(from,1);
    next.splice(to,0,item!);
    save(next);
  }
  function startDrag(event: React.PointerEvent<HTMLButtonElement>, from: number) {
    if (!event.isPrimary || event.button !== 0 || !rows.current) return;
    drag.current();
    const box = rows.current;
    const grip = event.currentTarget;
    const id = event.pointerId;
    const source = grip.parentElement!;
    let x = event.clientX, y = event.clientY;
    let target: HTMLElement | null = null;
    let timer: number | undefined;
    function mark() {
      const element = document.elementFromPoint(x,y);
      let hit = element?.closest<HTMLElement>(".watch-row");
      // A drop on the insertion line lands in the gap between rows.
      if (element === box) {
        const bounds = box.getBoundingClientRect();
        const mid = bounds.left + bounds.width / 2;
        const direction = y < source.getBoundingClientRect().top ? 1 : -1;
        hit = document.elementFromPoint(mid,y + direction * 6)?.closest<HTMLElement>(".watch-row");
      }
      target?.removeAttribute("data-drop");
      target = hit && hit.parentElement === box && hit !== source ? hit : null;
      if (target) target.dataset.drop = target.offsetTop < source.offsetTop ? "before" : "after";
    }
    function track(e: PointerEvent) {
      if (e.pointerId !== id) return;
      x = e.clientX; y = e.clientY;
      mark();
      if (timer === undefined) timer = window.setInterval(() => {
        const rect = box.getBoundingClientRect();
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
        const step = y < rect.top + 24 ? -9 : y > rect.bottom - 24 ? 9 : 0;
        if (step) { box.scrollTop += step; mark(); }
      }, 30);
    }
    function cancel() {
      window.clearInterval(timer);
      source.classList.remove("watch-moving");
      target?.removeAttribute("data-drop");
      window.removeEventListener("pointermove",track);
      window.removeEventListener("pointerup",finish);
      window.removeEventListener("pointercancel",cancel);
      window.removeEventListener("blur",cancel);
      window.removeEventListener("keydown",escape,true);
      grip.removeEventListener("lostpointercapture",cancel);
      if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
      drag.current = () => {};
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") { e.stopPropagation(); cancel(); }
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== id) return;
      x = e.clientX; y = e.clientY;
      mark();
      const to = target ? Array.from(box.children).indexOf(target) : -1;
      cancel();
      move(from,to);
    }
    grip.setPointerCapture(id);
    source.classList.add("watch-moving");
    drag.current = cancel;
    window.addEventListener("pointermove",track);
    window.addEventListener("pointerup",finish);
    window.addEventListener("pointercancel",cancel);
    window.addEventListener("blur",cancel);
    window.addEventListener("keydown",escape,true);
    grip.addEventListener("lostpointercapture",cancel);
  }
  return (index: number, label: string) => list.length > 1 && <button type="button" className="watch-grip"
              title={t("Drag to move or use arrow keys")} aria-label={label+" \u00b7 "+t("Drag to move or use arrow keys")}
              onPointerDown={event => startDrag(event,index)}
              onKeyDown={e => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                move(index,index + (e.key === "ArrowUp" ? -1 : 1));
              }}>
              <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true">
                {[4,10,16].map(y => <g key={y}><circle cx="4" cy={y} r="1.6"/><circle cx="10" cy={y} r="1.6"/></g>)}
              </svg>
            </button>;
}
