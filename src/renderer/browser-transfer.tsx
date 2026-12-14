import { Disclosure } from "./disclosure";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { call, type BrowserProfile } from "./api";
import { ProfileAvatar, profileLabel } from "./profiles";
import { ErrorLine, Field, Icon, errorText, useLocale } from "./ui";
import "./browser-transfer.css";

interface ImportPreview {
  token: string;
  added: number;
  duplicate: number;
  invalid: number;
  conflicts: { id: string; site: string; username: string }[];
}
interface PasswordImportResult { imported: number; replaced: number; skipped: number }
interface BookmarkImportResult { imported: number; skipped: number }
interface EdgeProfile { id: string; name: string }

export const bookmarkTransferTerms = [
  "Import bookmarks", "Microsoft Edge", "Edge favorites", "Bookmark HTML file",
  "Export bookmarks as HTML", "Import from Microsoft Edge", "Windows browser data",
  "Import favorites", "Yer imi aktarımı", "Sık kullanılanları içe aktar", "Importera favoriter",
];
export const passwordTransferTerms = [
  "Import passwords", "Export passwords", "Browser password CSV", "Import password CSV", "Export password CSV",
  "Transfer saved logins", "Parola aktarımı", "Şifre içe aktar", "Şifre dışa aktar", "Överför lösenord",
];

function useTransferRequest() {
  const current = useRef(false);
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  useLayoutEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);

  async function run<T>(action: string, payload: Record<string, unknown>, apply: (value: T) => void) {
    if (running.current || !current.current) return;
    running.current = true;
    setPending(true);
    setFailure("");
    try {
      const result = await call<T>(action, payload);
      if (current.current) apply(result);
    } catch (error) {
      if (current.current) setFailure(errorText(error));
    } finally {
      running.current = false;
      if (current.current) setPending(false);
    }
  }

  return { pending, failure, run, clearFailure: () => setFailure("") };
}

export function TransferDestination({ profile }: { profile?: BrowserProfile }) {
  const { t } = useLocale();
  return <div className="transfer-destination">
    <ProfileAvatar profile={profile} />
    <span>{t("Active Sapifortis profile")} <strong dir="auto">{profileLabel(profile, t)}</strong></span>
  </div>;
}

export function BrowserDataTransfer({ profile }: { profile?: BrowserProfile }) {
  const { t } = useLocale();
  return <Disclosure className="settings-card browser-transfer" initial={false} title={t("Import or export browser data")}>
    <header className="transfer-heading">
      <p className="muted">{t("Transfer bookmarks and saved passwords for the active profile.")}</p>
      <TransferDestination profile={profile} />
    </header>
    <div className="transfer-options">
      <section className="transfer-option stack">
        <h3><Icon name="bookmark" />{t("Bookmarks")}</h3>
        <BookmarkTransfer />
      </section>
      <section className="transfer-option stack">
        <h3><Icon name="private" />{t("Passwords")}</h3>
        <PasswordTransfer />
      </section>
    </div>
  </Disclosure>;
}

export function BookmarkTransfer({ profile, showDestination = false }: {
  profile?: BrowserProfile; showDestination?: boolean;
}) {
  const { t } = useLocale();
  const { pending, failure, run, clearFailure } = useTransferRequest();
  const [edgeProfiles, setEdgeProfiles] = useState<EdgeProfile[]>();
  const [edgeProfile, setEdgeProfile] = useState("");
  const [importResult, setImportResult] = useState<BookmarkImportResult>();
  const [exportResult, setExportResult] = useState<string>();

  function startEdgeImport() {
    setImportResult(undefined);
    setExportResult(undefined);
    void run<EdgeProfile[]>("library.edgeBookmarkProfiles", {}, (profiles) => {
      setEdgeProfiles(profiles);
      setEdgeProfile(profiles[0]?.id ?? "");
    });
  }

  function importBookmarks(source: "edge" | "html") {
    if (source === "edge" && !edgeProfile) return;
    setImportResult(undefined);
    setExportResult(undefined);
    const action = source === "edge" ? "library.importEdgeBookmarks" : "library.importBookmarks";
    void run<BookmarkImportResult | null>(action, source === "edge" ? { id: edgeProfile } : {}, (result) => {
      if (!result) return;
      setImportResult(result);
      setEdgeProfiles(undefined);
      setEdgeProfile("");
    });
  }

  function exportBookmarks() {
    setImportResult(undefined);
    setExportResult(undefined);
    void run<{ name: string } | null>("library.exportBookmarks", {}, (result) => {
      if (result) setExportResult(result.name);
    });
  }

  return <div className="bookmark-transfer stack" aria-busy={pending}>
    {showDestination && <TransferDestination profile={profile} />}
    <div className="form-row">
      <button type="button" disabled={pending || edgeProfiles !== undefined} onClick={startEdgeImport}>
        {t("Import from Microsoft Edge")}
      </button>
      <button type="button" disabled={pending} onClick={() => importBookmarks("html")}>{t("Import bookmark HTML")}</button>
      <button type="button" disabled={pending} onClick={exportBookmarks}>{t("Export bookmarks as HTML")}</button>
    </div>
    {edgeProfiles && <div className="transfer-review stack">
      {edgeProfiles.length ? <Field label={t("Microsoft Edge profile")}>
        <select value={edgeProfile} disabled={pending} onChange={(event) => setEdgeProfile(event.currentTarget.value)}>
          {edgeProfiles.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field> : <p role="status">{t("No Microsoft Edge profiles with bookmarks were found.")}</p>}
      <div className="form-row">
        {!!edgeProfiles.length && <button type="button" className="primary" disabled={pending || !edgeProfile}
          onClick={() => importBookmarks("edge")}>{t("Import bookmarks")}</button>}
        <button type="button" disabled={pending} onClick={() => { setEdgeProfiles(undefined); clearFailure(); }}>{t("Cancel")}</button>
      </div>
    </div>}
    {importResult && <p role="status" className="notice">{t("{imported} bookmarks added · {skipped} skipped", { ...importResult })}</p>}
    {exportResult && <p role="status" className="notice">{t("Bookmarks exported to {file}.", { file: exportResult })}</p>}
    <ErrorLine error={failure ? t(failure) : ""} />
  </div>;
}

export function PasswordTransfer({ profile, showDestination = false, disabled = false, onImported }: {
  profile?: BrowserProfile; showDestination?: boolean; disabled?: boolean; onImported?: () => void;
}) {
  const { t } = useLocale();
  const { pending, failure, run, clearFailure } = useTransferRequest();
  const [preview, setPreview] = useState<ImportPreview>();
  const [replaceIds, setReplaceIds] = useState<string[]>([]);
  const [importResult, setImportResult] = useState<PasswordImportResult>();
  const [exportResult, setExportResult] = useState<number>();
  const id = useId();
  const unavailable = disabled || pending;

  function previewImport() {
    setPreview(undefined);
    setReplaceIds([]);
    setImportResult(undefined);
    setExportResult(undefined);
    void run<ImportPreview | null>("credentials.importCsvPreview", {}, (result) => {
      if (result) setPreview(result);
    });
  }

  function applyImport() {
    if (!preview) return;
    const { token } = preview;
    setPreview(undefined);
    setReplaceIds([]);
    void run<PasswordImportResult | null>("credentials.importCsvApply", { token, replaceIds }, (result) => {
      if (result) { setImportResult(result); onImported?.(); }
    });
  }

  function exportPasswords() {
    setImportResult(undefined);
    setExportResult(undefined);
    void run<{ exported: number } | null>("credentials.exportCsv", {}, (result) => {
      if (result) setExportResult(result.exported);
    });
  }

  return <div className="password-transfer stack" aria-busy={pending}>
    {showDestination && <TransferDestination profile={profile} />}
    <div className="form-row">
      <button type="button" disabled={unavailable || !!preview} aria-describedby={id} onClick={previewImport}>
        {t("Import password CSV")}
      </button>
      <button type="button" disabled={unavailable || !!preview} aria-describedby={id} onClick={exportPasswords}>
        {t("Export password CSV")}
      </button>
    </div>
    <p className="muted" id={id}>{t("Password CSV files contain readable passwords. Keep these files private.")}</p>
    {preview && <section className="transfer-review stack" aria-label={t("Review password import")}>
      <h4>{t("Review password import")}</h4>
      <ul className="transfer-counts" aria-label={t("Import summary")}>
        <li>{t("{count} new", { count: preview.added })}</li>
        <li>{t("{count} already saved", { count: preview.duplicate })}</li>
        <li>{t("{count} invalid", { count: preview.invalid })}</li>
        <li>{t("{count} conflicts", { count: preview.conflicts.length })}</li>
      </ul>
      {!!preview.conflicts.length && <fieldset className="transfer-conflicts">
        <legend>{t("Select saved passwords to replace")}</legend>
        {preview.conflicts.map(({ id: conflictId, site, username }) => <label className="check" key={conflictId}>
          <input type="checkbox" checked={replaceIds.includes(conflictId)} disabled={unavailable}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setReplaceIds((current) => checked ? [...current, conflictId] : current.filter((value) => value !== conflictId));
            }} />
          <span><bdi>{site}</bdi><small dir="auto">{username}</small></span>
        </label>)}
      </fieldset>}
      <div className="form-row">
        <button type="button" className="primary" disabled={unavailable || preview.added + replaceIds.length === 0}
          onClick={applyImport}>{t("Import selected passwords")}</button>
        <button type="button" disabled={unavailable} onClick={() => { clearFailure(); setPreview(undefined); setReplaceIds([]); }}>
          {t("Cancel")}
        </button>
      </div>
    </section>}
    {importResult && <p className="notice" role="status">
      {t("{imported} passwords added · {replaced} replaced · {skipped} skipped", { ...importResult })}
    </p>}
    {exportResult !== undefined && <p className="notice" role="status">{t("{count} passwords exported.", { count: exportResult })}</p>}
    <ErrorLine error={failure ? t(failure) : ""} />
  </div>;
}
