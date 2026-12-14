import { useEffect, useRef } from "react";
import { call, receive } from "./api";
import { useLocale } from "./ui";
import type { Translate } from "./logic";

export function prepareContext(t: Translate, task: string, source: string, partial = false) {
  const excerpt = source.length > 3500 || partial;
  const text = source.trim().slice(0, 3500);
  const prefix = task.startsWith("Ask about") ? "" : t(task);
  const prompt = [prefix, excerpt && t("Excerpt"), text].filter(Boolean).join("\n\n");
  if (text) window.dispatchEvent(new CustomEvent("local-ai:compose", { detail: { prompt } }));
}

// Only explicit actions in a regular window can create drafts. In particular,
// never carry an outstanding read into another tab or a different profile.
export function usePageDraft(profileId: string | undefined, tabId: string | null | undefined,
  allowed: boolean, t: Translate, showError: (message: string) => void) {
  const read = useRef(async (_task: string, _selection?: string) => {});
  useEffect(() => {
    let live = true;
    read.current = async (task, selection) => {
      if (!allowed || !live) return;
      try {
        const page = selection ? null : await call("browser.reader");
        if (!live) return;
        const value = selection || page?.text;
        if (!value?.trim()) return showError(t("No readable article was found."));
        prepareContext(t, task, value, !!page?.continuation || !!page?.limited);
      } catch { if (live) showError(t("No readable article was found.")); }
    };
    const off = receive<{ command: string; tabId: string; profileId: string; task: string; selection: string }>(
      "browser.command", event => {
        if (event.command === "local-ai-context" && profileId === event.profileId && tabId === event.tabId)
          void read.current(event.task, event.selection);
      });
    return () => { live = false; off(); };
  }, [profileId, tabId, allowed, t, showError]);
  return (task: string) => void read.current(task);
}
