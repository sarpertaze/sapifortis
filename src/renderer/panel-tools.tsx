import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { BrowserState, Panel } from "./api";
import { IconButton, useLocale, type IconName } from "./ui";

export const panelNames: Record<Panel, string> = {
  settings: "Settings", languages: "Language Manager", history: "History", bookmarks: "Bookmarks",
  downloads: "Downloads", extensions: "Extension Hub", ai: "Sapifortis Bilgeulak", "ai-models": "Sapifortis Bilgeulak settings",
  "local-ai": "Local AI", "local-models": "Local Models",
  help: "Help Center", reader: "Reader", pdf: "PDF Studio", privacy: "Privacy Shield", workspaces: "Workspaces",
  tabs: "Tabs", resources: "Resources", research: "Source research", profiles: "Profiles",
  recovery: "Session recovery", commands: "Search the browser",
};
export const panelIcons: Record<Panel, IconName> = {
  settings: "settings", languages: "languages", history: "history", bookmarks: "bookmark", downloads: "download",
  extensions: "extensions", ai: "orbital", "ai-models": "model-hub", help: "molecule", reader: "reader", pdf: "pdf",
  "local-ai": "ai-core", "local-models": "model-hub",
  privacy: "shield", workspaces: "workspace", tabs: "tabs", resources: "memory", research: "search", profiles: "workspace",
  recovery: "history", commands: "search",
};
export const regularPanels = new Set<Panel>(["ai", "ai-models", "local-ai", "local-models", "research", "history", "extensions", "workspaces", "profiles", "recovery"]);

export const dockTools = [
  { id: "bookmarks", label: "Bookmarks", icon: "bookmark" },
  { id: "history", label: "History", icon: "history" },
  { id: "downloads", label: "Downloads", icon: "download" },
  { id: "notes", label: "Notes", icon: "reader" },
  { id: "translation", label: "Translation", icon: "languages" },
  { id: "ai", label: "Sapifortis Bilgeulak", icon: "orbital" },
  { id: "local-ai", label: "Local AI", icon: "ai-core" },
  { id: "sources", label: "Research sources", icon: "search" },
  { id: "tabs", label: "Tab list", icon: "tabs" },
] as const;
export type DockTool = typeof dockTools[number]["id"];
export function toolAvailable(tool: DockTool, restricted: boolean) {
  return !restricted || tool === "tabs" || tool === "translation";
}

export function ToolsDock({ tool, choose, close, restricted, extension, children }: {
  tool: DockTool; choose: (tool: DockTool) => void; close: () => void; restricted: boolean;
  extension: BrowserState["extensionSidePanel"]; children: ReactNode;
}) {
  const { t } = useLocale();
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [tool]);

  return <aside className="tools-dock" id="tools-dock" data-tool={tool} aria-label={t("Side panel")}
    onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.stopPropagation(); close();
      }
    }}>
    <div className="dock-heading">
      <h2 ref={heading} tabIndex={-1}>{t(dockTools.find(item => item.id === tool)!.label)}</h2>
      <IconButton icon="close" label={t("Close side panel")} onClick={close} />
    </div>
    <div role="group" className="dock-tools" aria-label={t("Side panel tools")}>
      {dockTools.filter(item => toolAvailable(item.id, restricted)).map(({ id, label, icon }) =>
        <IconButton key={id} icon={icon} label={t(label)} aria-pressed={tool === id} data-tool={id} onClick={() => choose(id)} />)}
    </div>
    <div className="dock-content" ref={content}>
      {extension && !extension.visible && <p className="notice">{t("Widen the window or close the side panel to show {name}.", { name: extension.name })}</p>}
      {children}
    </div>
  </aside>;
}
