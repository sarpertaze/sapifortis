import { useEffect, useState } from "react";
import type { RecoveryEntry } from "../main/platform/recovery";
import { call, type BrowserState } from "./api";
import { ErrorLine, errorText, Icon, useLocale } from "./ui";
import "./recovery.css";

const categories = {
  recent: "Recent sessions", window: "Closed windows", workspace: "Workspace history",
  interrupted: "Interrupted sessions", saved: "Saved sessions",
};
type Category = keyof typeof categories;
type Props = { state: BrowserState; close: () => void };

export function RecoveryCenter({ state, close }: Props) {
  const { t } = useLocale();
  if (state.privateMode || state.recoveryEnabled === false || state.tabs.find(tab => tab.id === state.activeId)?.isolated)
    return <p>{t("Session recovery is available in regular profiles.")}</p>;
  return <SessionBrowser key={state.profileId} state={state} close={close} />;
}

function SessionBrowser({ state, close }: Props) {
  const { locale, t } = useLocale();
  const profileId = state.profileId;
  const [entries, setEntries] = useState<RecoveryEntry[]>([]);
  const [category, setCategory] = useState<Category>(state.recoveryAvailable ? "interrupted" : "recent");
  const [selected, setSelected] = useState("");
  const [chosen, setChosen] = useState<number[]>();
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const workspaces = Array.isArray(state.workspaces) ? state.workspaces : state.workspaces?.workspaces;
  const visible = entries.filter(entry => category === "recent" ? entry.kind !== "saved" : entry.kind === category);
  const entry = visible.find(item => item.id === selected) ?? visible[0];
  const all = entry?.tabs.map((_, i) => i) ?? [];
  const indices = chosen ?? all;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    let current = true;
    void call<RecoveryEntry[]>("browser.recovery", { op: "list", profileId })
      .then(rows => { if (current) setEntries(rows); })
      .catch(failure => { if (current) setError(errorText(failure)); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [profileId]);

  function select(group: Category, id = "") {
    setCategory(group); setSelected(id); setChosen(undefined);
    setRemoving(false); setNotice(""); setError("");
  }

  async function run(op: string, newWindow = false) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const rows = await call<RecoveryEntry[]>("browser.recovery", { op, profileId, name, id: entry?.id, indices, newWindow });
      if (op === "restore") { close(); return; }
      setEntries(rows);
      select(op === "save" ? "saved" : op === "dismiss" ? "recent" : category);
      if (op === "save") { setName(""); setNotice("Session saved."); }
      if (op === "remove") setNotice("Recovery entry removed.");
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  return <section className="recovery-center" aria-busy={busy} aria-label={t("Session recovery")}>
    <form className="recovery-save" onSubmit={event => { event.preventDefault(); void run("save"); }}>
      <input type="text" value={name} maxLength={64} placeholder={t("Session name")} aria-label={t("Session name")}
        disabled={busy} onChange={event => setName(event.currentTarget.value)} />
      <button type="submit" disabled={busy || !name.trim()}>{t("Save session")}</button>
    </form>
    <p>{t("Saves web addresses without queries or fragments. Private and isolated tabs, sign-in pages and form contents are excluded.")}</p>
    {entries.some(item => item.kind === "interrupted") && <div className="recovery-alert">
      <Icon name="history" /><span>{t("The browser closed unexpectedly. Choose the tabs you want to reopen.")}</span>
      {category !== "interrupted" && <button disabled={busy} onClick={() => select("interrupted")}>{t("Review tabs")}</button>}
    </div>}
    <div className="recovery-filters" role="group" aria-label={t("Session recovery")}>
      {Object.entries(categories).map(([id, label]) => <button key={id} type="button" disabled={busy}
        aria-pressed={category === id} onClick={() => select(id as Category)}>{t(label)}</button>)}
    </div>
    <ErrorLine error={error && t(error)} />
    {notice && <p role="status">{t(notice)}</p>}
    {!entry && !busy && !error && <div className="recovery-empty">
      <Icon name="history" />{t("No sessions in this view.")}
    </div>}
    {entry && <div className="recovery-grid">
      <div className="recovery-list" role="group" aria-label={t(categories[category])}>
        {visible.map(row => {
          const space = workspaces?.find(item => item.id === row.workspaceId)?.label;
          return <button key={row.id} type="button" disabled={busy} aria-pressed={row === entry}
            onClick={() => select(category, row.id)}>
            <strong dir="auto">{row.name || (space && t(space)) || t("Session recovery")}</strong>
            <span>{date.format(row.savedAt)}</span>
            <span>{t(row.kind === "session" ? "Previous session" : categories[row.kind])} · {row.tabs.length}</span>
          </button>;
        })}
      </div>
      <section className="recovery-pages">
        <div className="recovery-actions">
          <label className="check"><input type="checkbox" checked={indices.length === all.length} disabled={busy}
            onChange={event => setChosen(event.currentTarget.checked ? all : [])} />{t("Select all tabs")}</label>
          <span>{t("{count} of {total} selected", { count: indices.length, total: all.length })}</span>
        </div>
        <div className="recovery-urls">
          {entry.tabs.map((page, i) => <label key={i}>
            <input type="checkbox" checked={indices.includes(i)} disabled={busy} onChange={event => {
              setChosen(event.currentTarget.checked ? [...indices, i] : indices.filter(index => index !== i));
            }} />
            <span><strong dir="ltr">{new URL(page.url).host}</strong><small dir="ltr">{page.url}</small></span>
          </label>)}
        </div>
        <div className="recovery-actions">
          <button type="button" className="primary" disabled={busy || !indices.length}
            onClick={() => void run("restore")}>{t("Restore selected tabs")}</button>
          <button type="button" disabled={busy || !indices.length}
            onClick={() => void run("restore", true)}>{t("Restore in a new window")}</button>
        </div>
        <div className="recovery-actions">
          {removing ? <>
            <span>{t("Remove this recovery entry?")}</span>
            <button disabled={busy} onClick={() => setRemoving(false)}>{t("Cancel")}</button>
            <button disabled={busy} onClick={() => void run("remove")}>{t("Remove")}</button>
          </> : <>
            {entry.kind === "interrupted" && <button disabled={busy}
              onClick={() => void run("dismiss")}>{t("Keep in recent sessions")}</button>}
            <button disabled={busy} onClick={() => setRemoving(true)}>{t("Remove entry")}</button>
          </>}
        </div>
      </section>
    </div>}
  </section>;
}
