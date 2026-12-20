import { Disclosure, SectionVisible } from "./disclosure";
import { confirmAction } from "./app-confirm";
import { useContext, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { call, receive, type BrowserProfile } from "./api";
import { PasswordTransfer } from "./browser-transfer";
import { ErrorLine, Field, IconButton, errorText, useLocale } from "./ui";
import "./credential-settings.css";

interface SavedPassword { id: string; origin: string; username: string; missing?: boolean }
const addressFields = {
  name: "Full name",
  email: "Email address",
  telephone: "Phone number",
  streetAddress: "Street address",
  addressLevel2: "City",
  addressLevel1: "State or region",
  postalCode: "Postal code",
  country: "Country or country code",
} as const;
type AddressFields = { [FieldName in keyof typeof addressFields]: string };
type SavedAddress = AddressFields & { id: string };
const addressLimits: Record<keyof AddressFields, number> = {
  name: 256, email: 320, telephone: 64, streetAddress: 1024, addressLevel2: 128,
  addressLevel1: 128, postalCode: 32, country: 128,
};
interface CredentialPreferences { offerSave: boolean; fillPasswords: boolean; fillAddresses: boolean }
interface VaultStatus {
  available: boolean;
  passwords: SavedPassword[];
  addresses: SavedAddress[];
  exclusions: string[];
  settings: CredentialPreferences;
}

interface FillOptions {
  origin: string | null;
  passwords: SavedPassword[];
  addresses: SavedAddress[];
  pageToken: string | null;
  canCapture: boolean;
}

const preferenceLabels: { [Key in keyof CredentialPreferences]: string } = {
  offerSave: "Offer to save and update passwords",
  fillPasswords: "Fill saved passwords",
  fillAddresses: "Fill saved addresses",
};

function addressSummary(address: SavedAddress) {
  return [address.streetAddress, address.addressLevel2, address.email, address.telephone].filter(Boolean).join(" · ");
}

function formString(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function CredentialSettings({ section, privateMode, profile }: {
  section: "passwords" | "form-information"; privateMode: boolean; profile?: BrowserProfile;
}) {
  const { locale, t } = useLocale();
  const managesPasswords = section === "passwords";
  const preferences: (keyof CredentialPreferences)[] = managesPasswords ? ["offerSave", "fillPasswords"] : ["fillAddresses"];
  const prefix = useId();
  const [status, setStatus] = useState<VaultStatus>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [passwordEditor, setPasswordEditor] = useState<SavedPassword | "new">();
  const [addressEditor, setAddressEditor] = useState<SavedAddress | "new">();
  const [query, setQuery] = useState("");
  const [importRevision, setImportRevision] = useState(0);
  const request = useRef(0);
  const formMode = useRef(false);
  const [shown, setShown] = useState<{ id: string; password: string }>();
  const [accessing, setAccessing] = useState("");
  const [feedback, setFeedback] = useState<{ id: string; message: string; signIn?: boolean }>();
  const access = useRef(0);
  const sectionVisible = useContext(SectionVisible);
  useEffect(() => {
    if (!sectionVisible) {
      ++access.current;
      setShown(undefined);
      setAccessing("");
    }
  }, [sectionVisible]);

  useEffect(() => {
    const hide = () => setShown(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", escape, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      ++access.current;
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(undefined), 15_000);
    return () => window.clearTimeout(timer);
  }, [shown]);
  useEffect(() => {
    if (!feedback || feedback.signIn) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function accessPassword(id: string, action: "reveal" | "copy") {
    setShown(undefined);
    setFeedback(undefined);
    if (accessing || pending || privateMode || (action === "reveal" && shown?.id === id)) return;
    const ticket = ++access.current;
    setAccessing(id);
    try {
      const result = await call<{ password?: string; copied?: boolean; verificationFailed?: boolean } | null>("credentials." + action, { id });
      // Windows can finish verification just before the shell regains focus.
      if (result?.password) {
        for (let i = 0; i < 12 && ticket === access.current && !document.hasFocus(); i++) {
          await new Promise(resolve => window.setTimeout(resolve, 50));
        }
      }
      if (ticket !== access.current) return;
      if (result?.verificationFailed) {
        setFeedback({ id, signIn: true, message: t("Windows could not verify the current account. Check your sign-in options.") });
      } else if (action === "reveal" && result?.password && !document.hidden && document.hasFocus()) {
        setShown({ id, password: result.password });
      } else {
        setFeedback({ id, message: t(result?.copied ? "Password copied" : "Verification cancelled") });
      }
    } catch {
      if (ticket === access.current) setFeedback({ id, message: t("The saved password could not be accessed. Try again.") });
    } finally {
      if (ticket === access.current) setAccessing("");
    }
  }

  useEffect(() => {
    if (privateMode) return;
    const refresh = () => {
      setShown(undefined);
      if (formMode.current) return;
      const current = ++request.current;
      void call<VaultStatus>("credentials.list").then(
        (next) => { if (current === request.current) setStatus(next); },
        (failure: unknown) => { if (current === request.current) setError(errorText(failure)); },
      );
    };
    refresh();
    const unsubscribe = receive("credentials.state", refresh);
    return () => { unsubscribe(); ++request.current; formMode.current = false; };
  }, [privateMode, importRevision]);

  async function change(action: string, values: Record<string, unknown>, complete?: () => void) {
    if (formMode.current || privateMode) return;
    setShown(undefined);
    formMode.current = true;
    const current = ++request.current;
    setPending(true);
    setError("");
    try {
      await call(action, values);
      const result = await call<VaultStatus>("credentials.list");
      if (current !== request.current) return;
      setStatus(result);
      complete?.();
    } catch (failure) {
      if (current === request.current) setError(errorText(failure));
    } finally {
      if (current === request.current) { formMode.current = false; setPending(false); }
    }
  }

  function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!passwordEditor) return;
    const form = new FormData(event.currentTarget);
    const password = formString(form, "password");
    const input = event.currentTarget.elements.namedItem("password");
    if (input instanceof HTMLInputElement) input.value = "";
    const id = passwordEditor === "new" ? undefined : passwordEditor.id;
    void change("credentials.savePassword", {
      id, origin: formString(form, "origin"), username: formString(form, "username"),
      ...(password.length ? { password } : {}),
    }, () => setPasswordEditor(undefined));
  }

  function saveAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!addressEditor) return;
    const form = new FormData(event.currentTarget);
    const address = Object.fromEntries(Object.keys(addressFields).map((field) => [field, formString(form, field)]));
    const id = addressEditor === "new" ? undefined : addressEditor.id;
    void change("credentials.saveAddress", { id, ...address }, () => setAddressEditor(undefined));
  }

  function addExclusion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    void change("credentials.addExclusion", { origin: formString(new FormData(element), "origin") }, () => element.reset());
  }

  if (privateMode) return <p className="muted">{t("Open a regular window to manage saved information.")}</p>;
  if (!status) return error ? <ErrorLine error={error} /> : <p role="status">{t("Loading saved information…")}</p>;
  if (!status.available) return <p role="status">{t("Secure storage is unavailable. Try opening Settings again.")}</p>;

  const term = query.trim().toLocaleLowerCase(locale);
  const passwords = status.passwords.filter((entry) => [entry.origin, entry.username]
    .some((value) => value.toLocaleLowerCase(locale).includes(term)));
  const editingPassword = passwordEditor && passwordEditor !== "new" ? passwordEditor : undefined;
  const editingAddress = addressEditor && addressEditor !== "new" ? addressEditor : undefined;
  return <div className="credential-settings stack" aria-busy={pending}>
    <fieldset className="credential-preferences">
      <legend>{t(managesPasswords ? "Password preferences" : "Autofill preferences")}</legend>
      {preferences.map((key) => <label className="check" key={key}>
        <input type="checkbox" checked={status.settings[key]} disabled={pending}
          onChange={(event) => { void change("credentials.settings", { [key]: event.currentTarget.checked }); }} />
        {t(preferenceLabels[key])}
      </label>)}
    </fieldset>
    {managesPasswords && <section className="stack" aria-labelledby={`${prefix}-passwords`}>
      <div className="credential-heading">
        <h3 id={`${prefix}-passwords`}>{t("Saved passwords")} ({status.passwords.length})</h3>
        <button type="button" disabled={pending || passwordEditor === "new"} onClick={() => { setShown(undefined); setPasswordEditor("new"); }}>{t("Add password")}</button>
      </div>
      <PasswordTransfer profile={profile} showDestination disabled={pending} onImported={() => {
        setQuery("");
        setError("");
        setImportRevision(value => value + 1);
      }} />
      {status.passwords.length > 0 && <Field label={t("Search saved logins")}>
        <input type="search" value={query} maxLength={256} onChange={(event) => { setShown(undefined); setQuery(event.currentTarget.value); }} />
      </Field>}
      {passwordEditor && <form className="credential-form" key={editingPassword?.id ?? "new-password"} onSubmit={savePassword} autoComplete="off">
        <div className="credential-fields">
          <Field label={t("Website origin")}>
            <input type="url" name="origin" dir="ltr" required maxLength={2048} placeholder="https://example.com"
              defaultValue={editingPassword?.origin} disabled={pending} readOnly={!!editingPassword} />
          </Field>
          <Field label={t("Username")}>
            <input name="username" maxLength={320} required={editingPassword?.username !== ""}
              defaultValue={editingPassword?.username} disabled={pending} dir="auto" />
          </Field>
          <Field label={t(editingPassword ? "New password (leave blank to keep current)" : "Password")}>
            <input name="password" type="password" autoComplete="new-password" required={!editingPassword || editingPassword.missing} maxLength={4096}
              placeholder={editingPassword && !editingPassword.missing ? "\u2022".repeat(8) : undefined} disabled={pending} />
          </Field>
        </div>
        <div className="form-row">
          <button className="primary" disabled={pending} type="submit">{t("Save login")}</button>
          <button type="button" disabled={pending} onClick={() => setPasswordEditor(undefined)}>{t("Cancel")}</button>
        </div>
      </form>}
      {!status.passwords.length && <p className="muted">{t("No saved passwords")}</p>}
      {!!status.passwords.length && !passwords.length && <p className="muted">{t("No matching items")}</p>}
      {!!passwords.length && <ul className="credential-list">
        {passwords.map((entry) => <li key={entry.id} className="credential-row">
          <div><strong dir="ltr">{entry.origin}</strong>{entry.username && <span dir="auto">{entry.username}</span>}
            <div className="credential-secret">
              <bdi className="credential-mask" dir="ltr" aria-label={t("Password")}>
                {entry.missing ? t("No saved passwords") : sectionVisible && shown?.id === entry.id ? shown.password : "\u2022".repeat(8)}
              </bdi>
              <IconButton icon={shown?.id === entry.id ? "eye-off" : "eye"}
                label={t(shown?.id === entry.id ? "Hide password" : "Show password")}
                aria-pressed={shown?.id === entry.id} disabled={pending || !!accessing || entry.missing}
                onClick={() => void accessPassword(entry.id, "reveal")} />
              <IconButton icon="copy" label={t("Copy password")} disabled={pending || !!accessing || entry.missing}
                onClick={() => void accessPassword(entry.id, "copy")} />
            </div>
            {accessing === entry.id && <span role="status">{t("Waiting for Windows verification")}</span>}
            {feedback?.id === entry.id && <span role="status">{feedback.message}
              {feedback.signIn && <button type="button" className="link-button" onClick={() =>
                void call("system.signInOptions").catch(() => setError(t("Check Windows sign-in and try again.")))}>
                {t("Open Windows sign-in options")}
              </button>}
            </span>}
          </div>
          <div className="form-row">
            <button type="button" disabled={pending} aria-label={t("Edit login for {site}", { site: entry.origin })}
              onClick={() => { setShown(undefined); setPasswordEditor(entry); }}>{t("Edit")}</button>
            <button type="button" disabled={pending} aria-label={t("Remove login for {site}", { site: entry.origin })}
              onClick={async () => {
                if (await confirmAction(t("Remove the saved login for {site}?", { site: entry.origin }), t("Remove"), t("Cancel"))) {
                  void change("credentials.removePassword", { id: entry.id }, () => {
                    if (editingPassword?.id === entry.id) setPasswordEditor(undefined);
                  });
                }
              }}>{t("Remove")}</button>
          </div>
        </li>)}
      </ul>}
    </section>}
    {!managesPasswords && <section className="stack" aria-labelledby={`${prefix}-addresses`}>
      <div className="credential-heading">
        <h3 id={`${prefix}-addresses`}>{t("Addresses and contact information")}</h3>
        <button type="button" disabled={pending || addressEditor === "new"} onClick={() => setAddressEditor("new")}>{t("Add address")}</button>
      </div>
      {addressEditor && <form className="credential-form" key={editingAddress?.id ?? "new-address"} onSubmit={saveAddress} autoComplete="off">
        <div className="credential-fields">
          {(Object.keys(addressFields) as (keyof AddressFields)[]).map((key) => <Field key={key} label={t(addressFields[key])}>
            {key === "streetAddress" ? <textarea rows={2} name={key} dir="auto" defaultValue={editingAddress?.[key]}
              disabled={pending} maxLength={addressLimits[key]} /> :
              <input name={key} type={key === "email" ? "email" : key === "telephone" ? "tel" : "text"}
              dir="auto" defaultValue={editingAddress?.[key]} required={key === "name"} disabled={pending}
              maxLength={addressLimits[key]} />}
          </Field>)}
        </div>
        <div className="form-row">
          <button className="primary" type="submit" disabled={pending}>{t("Save address")}</button>
          <button type="button" disabled={pending} onClick={() => setAddressEditor(undefined)}>{t("Cancel")}</button>
        </div>
      </form>}
      {!status.addresses.length && <p className="muted">{t("No saved addresses")}</p>}
      {!!status.addresses.length && <ul className="credential-list">
        {status.addresses.map((entry) => <li className="credential-row" key={entry.id}>
          <div><strong dir="auto">{entry.name}</strong><span dir="auto">{addressSummary(entry)}</span></div>
          <div className="form-row">
            <button type="button" disabled={pending} aria-label={t("Edit address for {name}", { name: entry.name })}
              onClick={() => setAddressEditor(entry)}>{t("Edit")}</button>
            <button type="button" disabled={pending} aria-label={t("Remove address for {name}", { name: entry.name })}
              onClick={async () => {
                if (await confirmAction(t("Remove the saved address for {name}?", { name: entry.name }), t("Remove"), t("Cancel"))) {
                  void change("credentials.removeAddress", { id: entry.id }, () => {
                    if (editingAddress?.id === entry.id) setAddressEditor(undefined);
                  });
                }
              }}>{t("Remove")}</button>
          </div>
        </li>)}
      </ul>}
    </section>}
    {!managesPasswords && <Disclosure className="stack" level={3} title={t("Site exceptions")} count={status.exclusions.length} initial={false}>
      <p className="muted">{t("On these sites, skip password save offers and autofill for passwords and addresses.")}</p>
      <form className="form-row credential-exclusion" autoComplete="off" onSubmit={addExclusion}>
        <Field label={t("Website origin")}>
          <input dir="ltr" name="origin" type="url" placeholder="https://example.com" required maxLength={2048} disabled={pending} />
        </Field>
        <button type="submit" disabled={pending}>{t("Add exception")}</button>
      </form>
      {!!status.exclusions.length && <ul className="credential-list">
        {status.exclusions.map((origin) => <li key={origin} className="credential-row">
          <strong dir="ltr">{origin}</strong>
          <button type="button" disabled={pending} aria-label={t("Remove exception for {site}", { site: origin })}
            onClick={() => { void change("credentials.removeExclusion", { origin }); }}>{t("Remove")}</button>
        </li>)}
      </ul>}
    </Disclosure>}
    <ErrorLine error={error} />
  </div>;
}

export function CredentialFill({ privateMode, url, contextKey, open, onOpenChange }: {
  privateMode: boolean; url: string; contextKey: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLocale();
  const regionId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const current = useRef(0);
  const activeFill = useRef(false);
  const [options, setOptions] = useState<FillOptions>();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [loading, setLoading] = useState(false);
  const [filling, setFilling] = useState(false);
  const [retry, setRetry] = useState(0);
  const [hint, setHint] = useState("");
  const supported = !privateMode && /^https:\/\//i.test(url);

  useEffect(() => {
    setHint("");
    setError("");
    if (supported) return receive<string>("credentials.hint", setHint);
  }, [supported, contextKey]);

  async function saveCurrent() {
    if (activeFill.current) return;
    const generation = current.current;
    activeFill.current = true;
    setFilling(true);
    try {
      const next = await call<FillOptions>("credentials.suggestions");
      if (current.current !== generation || !next.canCapture || !next.pageToken) return;
      const response = await call<{ saved: boolean }>("credentials.capture", { pageToken: next.pageToken });
      if (current.current === generation && response.saved) {
        setHint("");
        setResult(t("Login saved."));
      }
    } catch (failure) {
      if (current.current === generation) { setError(errorText(failure)); onOpenChange(true); }
    } finally {
      if (current.current === generation) { activeFill.current = false; setFilling(false); }
    }
  }

  useEffect(() => {
    const generation = ++current.current;
    setOptions(undefined); setFilling(false); setLoading(false);
    activeFill.current = false;
    if (!open || !supported) return;
    setResult("");
    setLoading(true);
    void call<FillOptions>("credentials.suggestions").then(
      (next) => { if (current.current === generation) { setOptions(next); setLoading(false); } },
      (failure: unknown) => { if (current.current === generation) { setError(errorText(failure)); setLoading(false); } },
    );
    return () => { ++current.current; };
  }, [open, supported, url, contextKey, retry]);

  useEffect(() => {
    if (open && supported) region.current?.focus();
  }, [open, supported]);

  useEffect(() => {
    if (!open || !supported) return;
    const closeFromOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onOpenChange(false);
    };
    const closeOnBlur = () => { if (!activeFill.current) onOpenChange(false); };
    document.addEventListener("pointerdown", closeFromOutside);
    window.addEventListener("blur", closeOnBlur);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      window.removeEventListener("blur", closeOnBlur);
    };
  }, [open, supported, onOpenChange]);

  async function useCredential(action: "fill" | "capture", type?: "password" | "address", id?: string) {
    if (activeFill.current || !options?.pageToken || !supported) return;
    activeFill.current = true;
    const generation = current.current;
    setFilling(true);
    setError("");
    try {
      const response = await call<{ filled?: number; saved?: boolean }>(`credentials.${action}`, {
        pageToken: options.pageToken,
        ...(action === "fill" ? { type, id } : {}),
      });
      if (generation !== current.current) return;
      if (action === "fill" && !response.filled) {
        setError(t("No supported form fields were found on this page."));
        setRetry((value) => value + 1);
        return;
      }
      if (action === "capture" && !response.saved) { setRetry((value) => value + 1); return; }
      setHint("");
      setResult(t(action === "capture" ? "Login saved." : "Form fields filled."));
      onOpenChange(false);
    } catch (failure) {
      if (generation === current.current) {
        setError(errorText(failure));
        setRetry((value) => value + 1);
      }
    } finally {
      if (generation === current.current) { activeFill.current = false; setFilling(false); }
    }
  }

  if (!supported) return null;
  return <div className="credential-fill" ref={root} onKeyDown={(event) => {
    if (event.key === "Escape" && open) {
      event.preventDefault(); event.stopPropagation(); onOpenChange(false); button.current?.focus();
    }
  }} onBlur={(event) => {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false);
  }}>
    {!open && hint && <button className="primary credential-action" type="button" disabled={filling}
      onClick={() => hint === "save" ? void saveCurrent() : onOpenChange(true)}>
      {t(hint === "save" ? "Save password" : "Autofill")}
    </button>}
    <IconButton icon="private" disabled={filling} label={t("Fill saved information")} aria-expanded={open} aria-controls={open ? regionId : undefined}
      onClick={(event) => { button.current = event.currentTarget; setError(""); onOpenChange(!open); }} />
    {!!result && <span className="credential-fill-status" role="status">{result}</span>}
    {open && <div className="credential-fill-popover stack" id={regionId} role="region" aria-label={t("Fill saved information")}
      aria-busy={loading || filling} tabIndex={-1} ref={region}>
      <div className="credential-heading">
        <h2>{t("Fill saved information")}</h2>
        <IconButton icon="close" label={t("Close")} onClick={() => { onOpenChange(false); button.current?.focus(); }} />
      </div>
      {loading && <p role="status">{t("Checking this site…")}</p>}
      {options && <>
        {options.origin && <p className="muted" dir="ltr">{options.origin}</p>}
        {options.canCapture &&
          <button type="button" disabled={filling} onClick={() => { void useCredential("capture"); }}>
            {t("Save login from this page")}
          </button>}
        {!!options.passwords.length && <div className="stack">
          <h3>{t("Passwords")}</h3>
          {options.passwords.map(({ id, username }) => <button key={id} type="button" disabled={filling}
            onClick={() => { void useCredential("fill", "password", id); }} dir="auto">{username || t("Saved login")}</button>)}
        </div>}
        {!!options.addresses.length && <div className="stack">
          <h3>{t("Addresses and contact information")}</h3>
          {options.addresses.map((entry) => <button key={entry.id} type="button" disabled={filling}
            onClick={() => { void useCredential("fill", "address", entry.id); }} dir="auto">
            <strong>{entry.name}</strong><span>{addressSummary(entry)}</span>
          </button>)}
        </div>}
        {!options.canCapture && !options.passwords.length && !options.addresses.length && <p>{t("No autofill suggestions for this site.")}</p>}
      </>}
      <ErrorLine error={error} />
    </div>}
  </div>;
}
