import { syncLabels } from "./local-version-copy";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Collection, Provider, SyncIssue, SyncStatus } from "../shared/cloud-sync";
import { isWebProvider } from "../shared/cloud-sync";
import { call, type BrowserProfile } from "./api";
import { TransferDestination } from "./browser-transfer";
import { Disclosure, SectionVisible } from "./disclosure";
import { webUrl } from "./logic";
import { ErrorLine, useLocale, useWindowVisible } from "./ui";
import "./cloud-sync.css";

const providers = { google: "Google Drive", microsoft: "Microsoft OneDrive", local: "USB or local folder",
  googleWeb: "Google Drive Web", microsoftWeb: "OneDrive Web" };
const labels: Record<Collection, string> = {
  bookmarks: "Bookmarks and folders", history: "History", passwords: "Passwords", addresses: "Form information",
  tabs: "Open tabs", appearance: "Theme", zoom: "Site zoom", reading: "Reading queue",
};
const issues: Partial<Record<SyncIssue, string>> = {
  quota: "Check the available space on this PC and in your cloud storage.",
  retry: "The folder is busy. Wait for the desktop app and try again.",
  conflict: "Review the conflicting versions below.",
  invalid: "Sync stopped. The remote data failed validation.",
  key: "Check that your recovery file belongs to this vault.",
  storage: "Check Windows secure storage and available disk space.",
  cancelled: "Operation cancelled.",
  changed: "The data changed. Review it again.",
  missing: "Check that the entire vault folder is available offline.",
  consent: "Verify your identity in Windows to continue.",
  verificationUnavailable: "Windows verification could not start. Check your Windows sign-in options and try again.",
};
const states = { off: "Not connected", active: "Manual sync", preview: "Merge preview" };
type Props = { profileId: string; profile?: BrowserProfile; open: (url: string) => void };
type Confirmation = { action: "disconnect" } | { action: "resolve"; collection: Collection; choice: "local" | "remote" };

export function CloudSync(props: Props) {
  const { t: base, locale } = useLocale();
  const t = syncLabels(locale,base);
  return <Disclosure className="settings-card cloud-sync" sectionId="cloud-sync" initial={false} title={t("Devices and sync")}>
    <SyncPanel {...props} />
  </Disclosure>;
}

function SyncPanel({ profileId, profile, open }: Props) {
  const { t: base, locale } = useLocale();
  const t = syncLabels(locale,base);
  const expanded = useContext(SectionVisible);
  const visible = useWindowVisible();
  const [state, setState] = useState<SyncStatus>();
  const [operation, setOperation] = useState("");
  const [failed, setFailed] = useState(false);
  const [chosen, choose] = useState<Provider>("google");
  const [mode, setMode] = useState<"create" | "join">();
  const [draft, setDraft] = useState<Collection[]>();
  const [confirm, setConfirm] = useState<Confirmation>();
  const serial = useRef(0);
  const running = useRef("");
  const verification = useRef<string | undefined>(undefined);
  const invoke = useCallback(async (action: string, args: Record<string, unknown> = {}) => {
    if (running.current && action !== "cancel") return;
    const request = ++serial.current;
    if (action !== "status") {
      running.current = action;
      setOperation(action);
      setConfirm(undefined);
    }
    try {
      const proof = (action === "connect" || action === "select") && verification.current
        ? { verification: verification.current } : {};
      if (action !== "status") verification.current = undefined;
      const result = await call<SyncStatus>("sync." + action, { profile: profileId, ...args, ...proof });
      if (request !== serial.current) return;
      setState(result);
      setFailed(false);
      if (action !== "status" && !result.issue) {
        if (action === "verify" && result.verification) {
          verification.current = result.verification;
          setDraft(previous => [...(previous ?? result.selected).filter(c => c !== "passwords"), "passwords"]);
        }
        if (action === "confirm" || action === "disconnect") {
          setDraft(undefined);
          setMode(undefined);
        }
      }
    } catch {
      // Never present a provider's raw exception, URL or credentials to the renderer.
      if (request === serial.current) setFailed(true);
    } finally {
      if (request === serial.current && action !== "status") {
        running.current = "";
        setOperation("");
      }
    }
  }, [profileId]);
  useEffect(() => {
    if (!visible || !expanded) return;
    void invoke("status");
    const timer = window.setInterval(() => { if (!running.current && !verification.current) void invoke("status"); }, 30000);
    return () => window.clearInterval(timer);
  }, [visible, expanded, invoke]);
  const failure = <div className="sync-actions">
    <span role="alert">{t("Could not read sync status. Reopen this profile and try again.")}</span>
    <button type="button" onClick={() => void invoke("status")}>{t("Retry")}</button>
  </div>;
  if (failed) return failure;
  if (!state) return <p role="status">{t("Checking sync status…")}</p>;

  const off = state.phase === "off";
  const preview = state.phase === "preview";
  const provider = state.provider ?? chosen;
  const web = isWebProvider(provider);
  const busy = !!operation || state.busy;
  const selected = (draft ?? state.selected).filter(entry => state.available.includes(entry));
  const changed = state.available.some(entry => state.selected.includes(entry) !== selected.includes(entry));
  const cancel = <button type="button" disabled={operation === "cancel"} onClick={() => void invoke("cancel")}>{t("Cancel")}</button>;

  return <>
    <header className="sync-heading">
      <TransferDestination profile={profile} />
      <span role="status">{!off && t(providers[provider]) + " · "}{t(busy ? "Working…" : state.local?.restoring ? "Preview restore" : states[state.phase])}</span>
    </header>
    <p className="muted">{t("Manual sync only. No API key or paid subscription is required.")}</p>
    <p className="muted">{t(web
      ? "After confirmation, upload the updated .sapisync file yourself. Never upload .sapikey."
      : provider === "local"
      ? "Select the same vault folder on each PC. A USB drive can have a different drive letter on each PC."
      : "Keep the folder available offline on both PCs. Wait for the desktop app to transfer the encrypted files before switching PCs.")}</p>
    {web && <div className="sync-actions">
      {state.webFileName && <bdi>{state.webFileName}</bdi>}
      <button type="button" disabled={busy} onClick={() => open(provider === "microsoftWeb" ? "https://onedrive.live.com/" : "https://drive.google.com/")}>
        {t(provider === "microsoftWeb" ? "Open OneDrive" : "Open Google Drive")}
      </button>
      {!off && !preview && !changed && <button type="button" disabled={busy} onClick={() => void invoke("now", { download: true })}>{t("Preview latest download")}</button>}
    </div>}
    {state.issue && <ErrorLine error={t(web && ["invalid","key","missing"].includes(state.issue)
      ? "Check that the .sapisync and .sapikey files belong to the same backup."
      : issues[state.issue] ?? "Check the selected folder and try again.")} />}
    {busy && <div className="sync-actions">{cancel}
      {!operation && <button type="button" onClick={() => void invoke("status")}>{t("Refresh status")}</button>}
    </div>}
    {off && <>
      <div className="sync-options" role="group" aria-label={t("Storage location")}>
        {(["google", "microsoft", "local"] as const).map(item => <button key={item} type="button" disabled={busy}
          aria-pressed={provider === item} onClick={() => { choose(item); setMode(undefined); }}>
          {t(providers[item])}
        </button>)}
      </div>
      <div className="sync-options" role="group" aria-label={t("Web transfer")}>
        {(["googleWeb","microsoftWeb"] as const).map(item => <button key={item} type="button" disabled={busy}
          aria-pressed={provider === item} onClick={() => { choose(item); setMode(undefined); }}>
          {t(providers[item])}
        </button>)}
      </div>
      <div className="sync-options" role="group" aria-label={t("Vault setup")}>
        <button type="button" disabled={busy} aria-pressed={mode === "create"} onClick={() => setMode("create")}>{t("Create new vault")}</button>
        <button type="button" disabled={busy} aria-pressed={mode === "join"} onClick={() => setMode("join")}>{t("Open existing vault")}</button>
      </div>
      <p className="muted">{t(!mode ? "First choose whether to create a vault or open an existing one."
        : web && mode === "join" ? "Choose .sapisync. A single matching .sapikey in the same local folder is used automatically. Otherwise, select the key when prompted."
        : mode === "join"
        ? "Choose the same offline folder and open the .sapikey file from your first PC."
        : "Save .sapikey offline outside all synced folders. Losing it and every trusted PC means losing access to the vault.")}</p>
    </>}
    {state.local && !off && !preview && <fieldset className="local-versions" disabled={busy}>
      <legend>{t("Local profile file")}</legend>
      <p>{t("Save changes on this PC at intervals and on exit. Sync only when you choose.")}</p>
      <label className="sync-heading">
        {t("Automatic local save")}
        <select value={state.local.minutes} onChange={e => void invoke("localSettings", { minutes: Number(e.currentTarget.value) })}>
          {[0,1,5,15,30].map(minutes => <option key={minutes} value={minutes}>{minutes ?
            new Intl.NumberFormat(locale, {style:"unit",unit:"minute",unitDisplay:"long"}).format(minutes) : t("Off")}</option>)}
        </select>
      </label>
      <span className="muted" role="status">{t("Last local save")} · {state.local.saved ?
        new Date(state.local.saved).toLocaleString(locale) : t("None yet")}</span>
      {state.selected.includes("passwords") && <small>{t("Passwords use the last copy confirmed with Windows.")}</small>}
      {state.local.failed && <ErrorLine error={t("Local save failed. Check disk space and try again.")} />}
      <div className="sync-actions">
        <button type="button" disabled={state.pending} onClick={()=>void invoke("saveLocal")}>{t("Save locally now")}</button>
        <button type="button" onClick={()=>void invoke("showLocal")}>{t("Open folder")}</button>
      </div>
      {!!state.local.versions.length && <details>
        <summary>{t("Local versions")} · {state.local.versions.length}</summary>
        {state.local.versions.map(version => <div key={version.id} className="local-version-row">
          <strong>{new Date(version.time).toLocaleString(locale)}</strong>
          <div className="sync-actions">
            {version.categories.map(collection=><button type="button" key={collection} disabled={state.pending}
              onClick={()=>void invoke("restoreLocal",{id:version.id,collection})}>
              {t(labels[collection])} · {t(collection==="tabs"?"Show saved tabs":"Preview restore")}
            </button>)}
          </div>
        </div>)}
      </details>}
    </fieldset>}
    {preview ? <>
      {web && !state.local?.restoring && <p>{t("Confirmation updates the selected local file. Previously synced categories may remain in it.")}</p>}
      <p>{t(state.local?.restoring ? (state.preview?.[0]?.collection==="tabs" ? "Show saved tabs" :
        "Only the selected category will be replaced on this PC. Other devices will not change.") :
        "Review changes before merging. Conflicts require a separate decision.")}</p>
      <ul className="sync-preview">{state.preview?.map(row => <li key={row.collection}>
        <strong>{t(labels[row.collection])}</strong>
        <span>{t("{local} local · {incoming} incoming · {removed} removals · {conflicts} conflicts", { ...row, removed: row.removed ?? 0 })}</span>
      </li>)}</ul>
      {!busy && <div className="sync-actions">
        <button type="button" disabled={!state.preview?.length} className="primary" onClick={() => void invoke("confirm")}>{t(state.local?.restoring ? (state.preview?.[0]?.collection==="tabs"?"Show saved tabs":"Restore on this PC") : "Confirm sync")}</button>
        {cancel}
      </div>}
    </> : <>
      {!off && <>
        <div className="sync-heading">
          <span>{t("Last local sync")} · {state.last ? new Date(state.last).toLocaleString(locale) : t("None yet")}</span>
          {state.pending && <span role="status">{t("Changes pending")}</span>}
        </div>
        <div className="sync-actions">
          {!changed && <button type="button" className="primary" disabled={busy} onClick={() => void invoke("now")}>{t(web ? "Update local file" : "Sync now")}</button>}
        </div>
      </>}
      <fieldset disabled={busy}>
        <legend>{t("Choose what to sync")}</legend>
        <div className="sync-options">{state.available.map(entry => <label key={entry} className="check">
          <input type="checkbox" value={entry} checked={selected.includes(entry)}
            onChange={event => {
              if (entry === "passwords") {
                verification.current = undefined;
                if (event.target.checked) { void invoke("verify"); return; }
              }
              setDraft(event.target.checked ? [...selected, entry] : selected.filter(item => item !== entry));
            }} />
          {t(labels[entry])}
        </label>)}</div>
      </fieldset>
      {operation === "verify" && <small role="status">{t("Waiting for Windows verification…")}</small>}
      {selected.includes("passwords") && state.verification && <small role="status">{t("Windows verification succeeded. Saving a recovery key requires a separate confirmation.")}</small>}
      {!selected.includes("passwords") && !busy && <small>{t("Selecting Passwords opens Windows verification.")}</small>}
      {(off || changed) && <div className="sync-actions">
        <button type="button" className="primary" disabled={busy || !selected.length || off && !mode}
          onClick={() => void (off ? invoke("connect", { provider, mode, selected }) : invoke("select", { selected }))}>
          {t(off ? web ? "Choose file and preview" : "Choose folder and preview" : "Review changes")}</button>
        {changed && <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>{t("Reset selection")}</button>}
      </div>}
      {!off && <>
        {state.available.filter(entry => state.conflicts[entry]).map(collection => <div className="stack notice" key={collection}>
          <strong>{t(labels[collection])} · {t("{count} conflicts", { count: state.conflicts[collection]! })}</strong>
          <div className="sync-actions">{(["local", "remote"] as const).map(choice =>
            <button key={choice} disabled={busy} type="button" onClick={() => setConfirm({ action: "resolve", collection, choice })}>
              {t(choice === "local" ? "Keep local versions" : "Keep folder versions")}
            </button>)}</div>
        </div>)}
        {!!state.tabs?.length && state.selected.includes("tabs") && <details open={state.local?.restoredTabs || undefined}>
          <summary>{t(state.local?.restoredTabs?"Saved tabs":"Tabs from other PCs")}</summary>
          {[...new Set(state.tabs.map(item => item.device))].map(device =>
            <div key={device} className="sync-tabs"><strong>{device.slice(0, 8)}</strong>
              {state.tabs?.filter(item => item.device === device).map(({ url, title }, i) => {
                const target = webUrl(url);
                return target && <button type="button" className="link-button" key={i} onClick={() => open(target)}>
                  <span dir="auto">{title || target} · <bdi>{new URL(target).host}</bdi></span>
                </button>;
              })}
            </div>)}
        </details>}
        <div className="sync-actions">
          <button type="button" disabled={busy} onClick={() => void invoke("recover")}>{t("Save recovery file")}</button>
          <button type="button" disabled={busy} onClick={() => setConfirm({ action: "disconnect" })}>{t("Disconnect")}</button>
        </div>
        {confirm && <div className="stack notice" role="alert">
          {confirm.action === "disconnect" ? t("Disconnect to switch folders. Browser data and files in the folder will remain.") :
            t("Sync {category} now? Your choice replaces the other versions for every conflict.", { category: t(labels[confirm.collection]) })}
          <div className="sync-actions">
            <button type="button" onClick={() => setConfirm(undefined)}>{t("Cancel")}</button>
            <button type="button" className="danger" disabled={busy} onClick={() => {
              if (confirm.action === "disconnect") void invoke("disconnect");
              else void invoke("resolve", { collection: confirm.collection, choice: confirm.choice });
            }}>{t(confirm.action === "disconnect" ? "Disconnect" : confirm.choice === "local" ? "Keep local versions" : "Keep folder versions")}</button>
          </div>
        </div>}
      </>}
    </>}
  </>;
}
