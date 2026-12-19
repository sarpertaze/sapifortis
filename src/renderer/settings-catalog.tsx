import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { bookmarkTransferTerms, passwordTransferTerms } from "./browser-transfer";
import { localizedSearch } from "./logic";
import { Disclosure, DisclosureGroup } from "./disclosure";
import { Icon, useLocale } from "./ui";
import "./settings-catalog.css";

export interface SettingsCategory {
  id: string;
  title: string;
  terms: string[];
  content: ReactNode;
}

// Keep explicit integration choices across tab changes in this profile window.
const SettingsFolds = createContext<{ current: Record<string, boolean> } | null>(null);
export function SettingsSession({ children }: { children: ReactNode }) {
  const folds = useRef<Record<string, boolean>>({});
  return <SettingsFolds.Provider value={folds}>{children}</SettingsFolds.Provider>;
}

// Keep the Ctrl+K index in sync with the labels and search terms in Settings.
export const settingsSections = {
  profiles: { id: "profiles", title: "Profiles", terms: ["Personal", "Work", "New profile", "Switch profile", "Rename", "Remove",
    "Import or export browser data", "Import browser data", "Export browser data", "Tarayıcı verilerini içe aktarma",
    "Tarayıcı verisi aktarımı", "Överför webbläsardata", ...bookmarkTransferTerms, ...passwordTransferTerms,
    "Devices and sync", "Cloud sync", "Manual sync", "Manuel eşitleme", "Google Drive", "Microsoft OneDrive", "Recovery key", "Kurtarma anahtarı",
    "Senkronizasyon", "Bulut eşitleme", "Återställningsnyckel", "Molnsynkronisering"] },
  search: { id: "search", title: "Search and address bar", terms: ["Search engine", "Address bar suggestions", "Bookmarks", "History", "Use the current tab for searches"] },
  appearance: { id: "appearance", title: "Appearance", terms: ["Theme", "Interface", "Density", "Shell scale", "Motion", "Show wallpaper",
    "Wallpaper opacity", "Harmonic Flow", "Cipher Rain", "Molecular Symphony", "Interstellar Voyage", "Personal image", "Brightness", "Saturation", "Gelişmiş ayarlar", "Avancerade inställningar", "Advanced settings", "Arka plan", "Bakgrund", "Home background", "Bakgrund på startsidan", "Ana ekran arka planı"] },
  startPage: { id: "start-page", title: "Start page", terms: ["Home", "Customize Home", "Minimal Home", "Default homepage mode", "Widget columns", "Widget alignment", "Weather", "Stock market", "Currency and gold", "Calendar", "Quick notes", "Focus timer", "Widgets", "BIST 100", "Nasdaq", "Reset layout", "Move earlier", "Two columns wide"] },
  tabs: { id: "tabs", title: "Tabs and workspaces", terms: ["Tab layout", "Horizontal tabs", "Vertical tabs", "Duplicate tab", "Pin tab", "Mute tab", "Group name",
    "Move earlier", "Move later", "Split with this tab", "Workspace name", "Create workspace", "Separate website data"] },
  privacy: { id: "privacy", title: "Privacy and security", terms: ["Security checkup", "Privacy report", "Secure DNS · all profiles", "Cross-site cookies", "Privacy Shield", "Secure connections", "HTTPS-first mode", "HTTPS only",
    "Tracking protection", "Block trackers", "Allow trackers on this site", "Allow HTTP for this site", "Site zoom"] },
  media: { id: "media", title: "Sound, camera and sharing", terms: ["Microphone","Camera","Sound","Screen sharing","Saved permissions","Device test"] },
  passwords: { id: "passwords", title: "Passwords", terms: ["Offer to save and update passwords", "Fill saved passwords", ...passwordTransferTerms, "Add password"] },
  "form-information": { id: "form-information", title: "Form information", terms: ["Autofill preferences", "Addresses and contact information", "Fill saved addresses", "Site exceptions",
    "Full name", "Email address", "Phone number", "Street address", "Postal code", "Add address"] },
  languages: { id: "languages", title: "Languages and translation", terms: ["Browser display language", "Website language", "Spellcheck languages",
    "Optional language packs", "Offline translation"] },
  downloads: { id: "downloads", title: "Downloads", terms: ["Download route", "Speed limit (KiB/s)", "Auto-resume downloads", "SADE", "Legacy Chromium"] },
  extensions: { id: "extensions", title: "Extensions", terms: ["Extension Hub", "Chrome Web Store", "Site access", "Permissions", "Extension commands", "Install ZIP", "Install CRX"] },
  localAI: { id: "local-ai", title: "Local AI", terms: ["Local Models", "GGUF", "Qwen", "Nanbeige", "Ultra AI", "Model routing", "Lokal AI", "Yerel yapay zekâ", "Lokala modeller"] },
  ai: { id: "ai", title: "AI & Integrations", terms: ["AI and research", "Agent Control", "Connected applications", "Agent permissions",
    "Site exceptions", "Agent activity", "Diagnostics", "Recovery", "MCP", "Codex", "ChatGPT",
    "Sapifortis Bilgeulak", "Language packs", "Input language", "Response language",
    "AI response language", "Selected provider", "Internet access"] },
  library: { id: "library", title: "Bookmarks, history and backup", terms: ["Bookmarks", "Search bookmarks", "Search history", "Clear history",
    "Import & Export", ...bookmarkTransferTerms, "Portable library backup", "Preview restore", "Roll back last restore"] },
  system: { id: "system", title: "System and about", terms: ["Default browser", "About Sapifortis", "Check for updates", "Resource management", "Session recovery", "Help"] },
};

function settingsSearchText(value: string, locale: string) {
  return localizedSearch(value, locale).normalize("NFKD")
    .replace(/\p{M}+/gu, "").replaceAll("ı", "i");
}

export function SettingsCatalog({ categories, initialCategory }: { categories: SettingsCategory[]; initialCategory?: string }) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const folds = useContext(SettingsFolds);
  const [normal, setNormal] = useState<Record<string, boolean>>(() => folds?.current ?? {});
  useLayoutEffect(() => {
    if (folds) folds.current = Object.fromEntries(Object.entries(normal)
      .filter(([key]) => key === "settings-category-ai" || key.startsWith("agent-")));
  }, [folds, normal]);
  const [filtered, setFiltered] = useState<Record<string, boolean>>({ "*": true });
  const currentTerms = settingsSearchText(query, locale).split(/\s+/u).filter(Boolean);
  const matches = new Set(categories.filter(({ title, terms }) => {
    const searchable = settingsSearchText([title, ...terms].flatMap((term) => [t(term), term]).join(" "), locale);
    return currentTerms.every((term) => searchable.includes(term));
  }).map(({ id }) => id));

  const searching = currentTerms.length > 0;
  const values = searching ? filtered : normal;
  const update = searching ? setFiltered : setNormal;
  const set = (key: string, value: boolean) => update(previous => ({ ...previous, [key]: value }));
  const scrollTop = () => root.current?.closest(".panel-settings")?.scrollTo({ top: 0 });
  const [target, setTarget] = useState<string | undefined>(() => !initialCategory && normal["settings-category-ai"] ? "ai" : undefined);
  function jump(id: string) {
    set("settings-category-" + id, true);
    setTarget(id);
  }
  useEffect(() => {
    if (!initialCategory) return;
    setQuery("");
    setNormal(previous => ({ ...previous, ["settings-category-" + initialCategory]: true }));
    setTarget(initialCategory);
  }, [initialCategory]);

  useLayoutEffect(() => {
    if (!target) return;
    const button = root.current?.querySelector<HTMLButtonElement>("#settings-category-" + CSS.escape(target) + " > button");
    button?.closest("section")?.scrollIntoView({ block: "start", inline: "nearest" });
    button?.focus({ preventScroll: true });
    setTarget(undefined);
  }, [target]);

  return <div className="settings-catalog" ref={root}>
    <aside className="settings-catalog-sidebar">
      <label className="settings-catalog-search">
        <Icon name="search" />
        <input type="search" value={query} aria-label={t("Search settings")} placeholder={t("Search settings")}
          onChange={(event) => { setQuery(event.currentTarget.value); setFiltered({ "*": true }); scrollTop(); }} />
      </label>
      <div className="settings-fold-actions">
        <button type="button" disabled={!matches.size} onClick={() => { update({ "*": true }); scrollTop(); }}>{t("Expand all")}</button>
        <button type="button" disabled={!matches.size} onClick={() => { update({ "*": false }); scrollTop(); }}>{t("Collapse all")}</button>
      </div>
      <nav aria-label={t("Settings categories")}>
        <button type="button" className="link-button settings-catalog-reset" onClick={() => {
          setQuery("");
          scrollTop();
        }}>{t("All settings")}</button>
        {categories.filter(({ id }) => matches.has(id)).map(({ id, title }) =>
          <button type="button" className="link-button" key={id} onClick={() => jump(id)}>{t(title)}</button>)}
      </nav>
    </aside>
    <div className="settings-sections settings-catalog-content">
      {!matches.size && <p role="status">{t("No settings match your search.")}</p>}
      <DisclosureGroup.Provider value={{ values, set }}>
        {categories.map(({ id, title, content }, index) =>
          <Disclosure key={id} className="settings-category" sectionId={"settings-category-" + id}
            title={t(title)} initial={initialCategory ? id === initialCategory : index === 0} hidden={!matches.has(id)}>
            {(id === "appearance" || id === "start-page") && <div className="settings-fold-actions visual-folds">
              {[true, false].map(expand => <button type="button" key={String(expand)} onClick={() => update(prev => ({
                ...prev, ...(id === "appearance" ? {"appearance-settings": expand, "interface-settings": expand,
                  "wallpaper-settings": expand, "wallpaper-advanced": expand} : {"home-settings": expand}),
              }))}>{t(expand ? "Expand all" : "Collapse all")}</button>)}
            </div>}
            {content}
          </Disclosure>)}
      </DisclosureGroup.Provider>
    </div>
  </div>;
}
