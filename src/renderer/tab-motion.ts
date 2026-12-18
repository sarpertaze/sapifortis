import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Tab } from "./api";

export function useTabMotion(ref: RefObject<HTMLDivElement | null>, tabs: Tab[], vertical: boolean,
  change?: (id: string, action: string, data: Record<string, unknown>) => void) {
  const [edges, setEdges] = useState({ start: false, end: false });
  const cancel = useRef<() => void>(() => {});
  const suppressClick = useRef(false);
  const rtl = document.documentElement.dir === "rtl";
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list || vertical) return;
    const update = () => {
      const x = Math.abs(list.scrollLeft);
      const start = x > 1, end = list.scrollWidth - list.clientWidth - x > 1;
      setEdges(old => old.start === start && old.end === end ? old : { start, end });
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || list.scrollWidth <= list.clientWidth) return;
      e.preventDefault();
      list.scrollLeft += e.deltaY * (rtl ? -1 : 1) * (e.deltaMode === 1 ? 32 : 1);
    };
    const resize = new ResizeObserver(update);
    resize.observe(list);
    const mutation = new MutationObserver(update);
    mutation.observe(list, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-pinned"] });
    list.addEventListener("scroll", update);
    list.addEventListener("wheel", wheel, { passive: false });
    update();
    return () => {
      resize.disconnect(); mutation.disconnect();
      list.removeEventListener("scroll", update);
      list.removeEventListener("wheel", wheel);
    };
  }, [vertical, rtl]);
  useEffect(() => () => cancel.current(), []);
  function scroll(step: number) {
    const list = ref.current;
    if (list) list.scrollLeft += step * (rtl ? -1 : 1) * Math.max(110, list.clientWidth * .65);
  }
  function startDrag(event: PointerEvent<HTMLButtonElement>, tab: Tab) {
    const list = ref.current;
    if (!change || !list || event.button !== 0 || !event.isPrimary) return;
    cancel.current();
    suppressClick.current = false;
    const button = event.currentTarget;
    const source = button.closest<HTMLElement>(".tab")!;
    const origin = vertical ? event.clientY : event.clientX;
    let point = origin, cross = vertical ? event.clientX : event.clientY;
    let frame = 0, active = false, target: HTMLElement | undefined;
    const pointer = event.pointerId;
    button.setPointerCapture(pointer);
    const clear = () => { if (target) delete target.dataset.drop; target = undefined; };
    const mark = () => {
      clear();
      const bounds = list.getBoundingClientRect();
      const min = vertical ? bounds.top : bounds.left, max = vertical ? bounds.bottom : bounds.right;
      if (cross < (vertical ? bounds.left : bounds.top) - 20 || cross > (vertical ? bounds.right : bounds.bottom) + 20) return;
      const pos = Math.min(max - 1, Math.max(min + 1, point));
      let distance = Infinity;
      for (const el of list.querySelectorAll<HTMLElement>("[data-tab-id]")) {
        const rect = el.getBoundingClientRect();
        const d = Math.max(0, (vertical ? rect.top : rect.left) - pos, pos - (vertical ? rect.bottom : rect.right));
        if (d < distance) { target = el; distance = d; }
      }
      if (!target || target === source) { clear(); return; }
      const r = target.getBoundingClientRect();
      const before = vertical ? pos < (r.top + r.bottom) / 2 : (pos < (r.left + r.right) / 2) !== rtl;
      target.dataset.drop = target.dataset.groupName ? "join" : before ? "before" : "after";
    };
    const tick = () => {
      const r = list.getBoundingClientRect();
      const low = vertical ? r.top : r.left, high = vertical ? r.bottom : r.right;
      const delta = point < low + 28 ? -12 : point > high - 28 ? 12 : 0;
      if (delta) {
        if (vertical) list.scrollTop += delta; else list.scrollLeft += delta;
        mark();
      }
      frame = requestAnimationFrame(tick);
    };
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointer) return;
      point = vertical ? e.clientY : e.clientX;
      cross = vertical ? e.clientX : e.clientY;
      if (!active && Math.abs(point - origin) < 5) return;
      if (!active) {
        active = true; source.dataset.dragging = "true"; suppressClick.current = true;
        frame = requestAnimationFrame(tick);
      }
      mark();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", drop);
      button.removeEventListener("lostpointercapture", stop);
      window.removeEventListener("blur", stop);
      window.removeEventListener("keydown", escape);
      delete source.dataset.dragging; clear();
      if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
      cancel.current = () => {};
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") stop(); };
    const drop = () => {
      const data = target?.dataset;
      const group = data?.groupName;
      const to = tabs.findIndex(t => t.id === data?.tabId);
      const from = tabs.indexOf(tab);
      const index = to + Number(data?.drop === "after") - Number(from < to);
      stop();
      if (group) change(tab.id, "group", { group });
      else if (to >= 0 && index !== from) change(tab.id, "reorder", { index });
    };
    cancel.current = stop;
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", drop);
    button.addEventListener("lostpointercapture", stop);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", escape);
  }
  return { edges, scroll, startDrag, suppressClick };
}
