import { useEffect, useRef, useState, type ReactNode } from "react";
import { bookmarkTransferTerms, passwordTransferTerms } from "./browser-transfer";
import { localizedSearch } from "./logic";
import { Icon, useLocale } from "./ui";
import "./settings-catalog.css";

export interface SettingsCategory {
  id: string;
  title: string;
  terms: string[];
  content: ReactNode;
}

// Keep the Ctrl+K index in sync with the labels and search terms in Settings.
export const settingsSections = {
  profiles: { id: "profiles", title: "Profiles", terms: ["Personal", "Work", "New profile", "Switch profile", "Rename", "Remove",
    "Import or export browser data", "Import browser data", "Export browser data", "Tarayıcı verilerini içe aktarma",
    "Tarayıcı verisi aktarımı", "Överför webbläsardata", ...bookmarkTransferTerms, ...passwordTransferTerms] },
  search: { id: "search", title: "Search and address bar", terms: ["Search engine", "Address bar suggestions", "Bookmarks", "History", "Use the current tab for searches"] },
  appearance: { id: "appearance", title: "Appearance and Home", terms: ["Theme", "Density", "Shell scale", "Motion", "Show wallpaper",
    "Wallpaper opacity", "Minimal Home", "Default homepage mode", "Widget columns", "Widget alignment", "Reset layout", "Move earlier", "Two columns wide"] },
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
  ai: { id: "ai", title: "AI and research", terms: ["AI settings", "Enable AI", "Model Hub", "Model routing", "Generation mode", "Inference device",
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
  const sections = useRef(new Map<string, HTMLElement>());
  const currentTerms = settingsSearchText(query, locale).split(/\s+/u).filter(Boolean);
  const matches = new Set(categories.filter(({ title, terms }) => {
    const searchable = settingsSearchText([title, ...terms].flatMap((term) => [t(term), term]).join(" "), locale);
    return currentTerms.every((term) => searchable.includes(term));
  }).map(({ id }) => id));

  function jump(id: string) {
    const section = sections.current.get(id);
    section?.scrollIntoView({ block: "start", inline: "nearest" });
    section?.querySelector("h2")?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!initialCategory) return;
    const frame = window.requestAnimationFrame(() => jump(initialCategory));
    return () => window.cancelAnimationFrame(frame);
  }, [initialCategory]);

  return <div className="settings-catalog">
    <aside className="settings-catalog-sidebar">
      <label className="settings-catalog-search">
        <Icon name="search" />
        <input type="search" value={query} aria-label={t("Search settings")} placeholder={t("Search settings")}
          onChange={(event) => setQuery(event.currentTarget.value)} />
      </label>
      <nav aria-label={t("Settings categories")}>
        <button type="button" className="link-button settings-catalog-reset" onClick={() => {
          setQuery("");
          sections.current.get(categories[0]?.id ?? "")?.closest(".panel-settings")?.scrollTo({ top: 0 });
        }}>{t("All settings")}</button>
        {categories.filter(({ id }) => matches.has(id)).map(({ id, title }) =>
          <button type="button" className="link-button" key={id} onClick={() => jump(id)}>{t(title)}</button>)}
      </nav>
    </aside>
    <div className="settings-sections settings-catalog-content">
      {!matches.size && <p role="status">{t("No settings match your search.")}</p>}
      {categories.map(({ id, title, content }) =>
        <section className="settings-category" key={id} hidden={!matches.has(id)} aria-labelledby={`settings-category-${id}`}
          ref={(node) => {
            if (node) sections.current.set(id, node);
            else sections.current.delete(id);
          }}>
          <h2 id={`settings-category-${id}`} tabIndex={-1}>{t(title)}</h2>
          {content}
        </section>)}
    </div>
  </div>;
}
