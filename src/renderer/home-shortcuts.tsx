import { useState } from "react";
import { defaultHomeLinks, homeLinks, homeLinkLimit, type HomeLink } from "../shared/home-links";
import { TabIcon } from "./site-icon";
import { ErrorLine, errorText, Icon, useLocale } from "./ui";

export function HomeShortcuts({ links, icons, save, open }: {
  links: HomeLink[]; icons?: Map<string, string>; save(links: HomeLink[]): Promise<void>; open(url: string): void;
}) {
  const { t } = useLocale();
  const [draft, setDraft] = useState<HomeLink[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function edit(next?: HomeLink[]) { setDraft(next); setError(""); }
  async function commit() {
    const next = homeLinks(draft);
    if (!next) return setError(t("Enter a name and a unique web address for each shortcut."));
    setBusy(true);
    try { await save(next); edit(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  return <section className="home-shortcuts" aria-labelledby="recommended-sites">
    <header><h2 id="recommended-sites">{t("Recommended sites")}</h2>
      {!draft && <button type="button" className="link-button" onClick={() => edit(links)}>{t("Edit")}</button>}
    </header>
    {draft ? <form onSubmit={event => { event.preventDefault(); void commit(); }}>
      <fieldset disabled={busy}>
        {draft.map((item, i) => <div className="shortcut-row" key={i}>
          <input required dir="auto" aria-label={t("Site name") + " " + (i + 1)} placeholder={t("Site name")} maxLength={48}
            value={item.name} onChange={e => edit(draft.map((row, j) => i === j ? { ...row, name: e.currentTarget.value } : row))} />
          <input required dir="ltr" aria-label={"URL " + (i + 1)} placeholder="https://" autoComplete="off" spellCheck={false} maxLength={2048}
            value={item.url} onChange={e => edit(draft.map((row, j) => i === j ? { ...row, url: e.currentTarget.value } : row))} />
          <button type="button" disabled={!i} aria-label={t("Move earlier") + " " + (i + 1)} title={t("Move earlier")}
            onClick={() => { const next = [...draft]; next.splice(i - 1, 0, ...next.splice(i, 1)); edit(next); }}>↑</button>
          <button type="button" aria-label={t("Remove") + " " + (i + 1)} title={t("Remove")}
            onClick={() => edit(draft.filter((_, j) => j !== i))}><Icon name="close" size={15}/></button>
        </div>)}
        <ErrorLine error={error}/>
        <div className="form-row">
          <button type="button" disabled={draft.length >= homeLinkLimit} onClick={() => edit([...draft, { name: "", url: "" }])}>
            <Icon name="plus" size={16}/>{t("Add shortcut")}</button>
          <button type="button" onClick={() => edit(defaultHomeLinks)}>{t("Reset")}</button>
          <button type="button" onClick={() => edit()}>{t("Cancel")}</button>
          <button type="submit" className="primary">{t("Save")}</button>
        </div>
      </fieldset>
    </form> : <div className="shortcuts">
      {links.map(({ name, url }) => <button key={url} type="button" title={name + " · " + url} onClick={() => open(url)}>
        <TabIcon url={url} favicon={icons?.get(new URL(url).origin)}/><bdi>{name}</bdi>
      </button>)}
      {!links.length && <button type="button" onClick={() => edit([{ name: "", url: "" }])}><Icon name="plus"/>{t("Add shortcut")}</button>}
    </div>}
  </section>;
}
