import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { v1Languages, translationCode, type Language, type Reply, type Settings, type Status, type Target } from "../shared/bilgeulak";
import { call, receive, type Panel, type Source } from "./api";
import { commandDrafts, type CommandDraft } from "./command-drafts";
import { webUrl } from "./logic";
import { ErrorLine, errorText, Field, Icon, IconButton, useLocale } from "./ui";
import "./bilgeulak.css";

type Preview = Extract<Reply, { status: "preview_only" }>;
type Open = (panel: Panel, topic?: string) => void;
const names: Record<Language, string> = {
  en: "English", tr: "Türkçe", sv: "Svenska", de: "Deutsch", fr: "Français", es: "Español",
  "pt-BR": "Português (Brasil)", ru: "Русский", ar: "العربية", "zh-Hans": "简体中文",
};
const actionLabels: Record<string, string> = {
  "settings.open": "Open settings", "help.open": "Open Help Center", "bookmarks.add_active": "Bookmark this page",
  "tabs.group_matching": "Group matching tabs", "tabs.close_many": "Close selected tabs", "tabs.mute_many": "Mute selected tabs",
};
const explanations: Record<string, string> = {
  unclear_request: "Try a more specific request.", unsupported_request: "This request is unsupported.",
  no_matches: "No matching tabs.", protected_context: "Use a regular window.", invalid_proposal: "This request is unsupported.",
  busy: "Another request is running.", negated: "Nothing changed.", already_bookmarked: "This page is already bookmarked.",
  no_exclusions: "No exception matched. No tabs were closed.", disabled: "Sapifortis Bilgeulak is off.",
  missing_language: "Missing language pack", translation_failed: "This translation could not be verified.",
  no_source: "No verified article was found. Try searching Help Center.", canceled: "Canceled",
  model_unavailable: "The Bilgeulak model is unavailable.",
};
const receipts = {
  success: "Completed", partial: "Partially completed", no_change: "Nothing changed.", failed: "The operation failed.",
  unknown: "The outcome is unknown. Check the browser before trying again.", expired: "The preview expired. Review a new request.",
  canceled: "Canceled",
};
type Session = {
  status?: Status; error?: string; saving: boolean;
  load: () => void; change: (settings: Partial<Settings>) => void;
};
const AiContext = createContext<Session | null>(null);

export function AiProvider({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);
  const load = useCallback(() => {
    if (!allowed) return;
    const id = ++revision.current;
    void call<Status>("bilgeulak.status").then(value => {
      if (revision.current === id) { setStatus(value); setError(undefined); }
    }, () => { if (revision.current === id) setError("Cannot load Sapifortis Bilgeulak."); });
  }, [allowed]);
  useEffect(() => {
    if (!allowed) return;
    const off = receive<Status>("bilgeulak.state", value => {
      ++revision.current; setStatus(value); setError(undefined);
    });
    return () => { ++revision.current; off(); };
  }, [allowed]);
  async function change(settings: Partial<Settings>) {
    if (!allowed || saving) return;
    const id = ++revision.current;
    setSaving(true);
    try {
      const value = await call<Status>("bilgeulak.settings", settings);
      if (revision.current === id) { setStatus(value); setError(undefined); }
    } catch { if (revision.current === id) setError("Could not save these settings."); }
    finally { setSaving(false); }
  }
  return <AiContext.Provider value={allowed ? { status, error, load, change, saving } : null}>{children}</AiContext.Provider>;
}

function useSession() {
  const session = useContext(AiContext);
  const load = session?.load;
  useEffect(() => { load?.(); }, [load]);
  return session;
}

function missing(status: Status) {
  const pair = translationCode;
  return [pair(status.input) + "-en", "en-" + pair(status.output)].filter(direction =>
    direction !== "en-en" && !status.installed.includes(direction));
}

function StatusLine({ status, compact = false }: { status: Status; compact?: boolean }) {
  const { t } = useLocale();
  const packs = missing(status);
  return <div className="bilge-status" role="status">
    {!compact && <span><Icon name="ai-core" />Sapifortis Bilgeulak v{status.version}</span>}
    {!status.modelReady && <p>{t("The Bilgeulak model is unavailable. This pilot uses fixed command patterns and local Help articles.")}</p>}
    {packs.length > 0 ? <p>{t("Missing language pack")} · <bdi dir="ltr">{packs.join(", ")}</bdi></p> :
      status.modelReady && status.enabled && <p>{t("Available offline")}</p>}
  </div>;
}

const choiceCopy: Record<string,string> = {
  de: "Wähle eine Sprache für Bilgeulak. Die Sprache des Browsers bleibt unverändert.",
  "pt-BR": "Escolha um idioma para o Bilgeulak. O idioma do navegador não mudará.",
  ru: "Выберите язык Bilgeulak. Язык браузера не изменится.",
  ar: "اختر لغة بيلغولاك. لن تتغير لغة المتصفح.",
  "zh-CN": "请选择 Bilgeulak 使用的语言。浏览器的界面语言将保持不变。",
};

function LanguageChoice({session}:{session:Session}) {
  const {locale}=useLocale();
  const label=choiceCopy[locale]??"Choose a language for Bilgeulak. Your browser language will stay the same.";
  return <div className="stack">
    <p>{label}</p>
    <div className="form-row" role="group" aria-label={label}>
      {v1Languages.map(code=><button type="button" key={code} lang={code} disabled={session.saving}
        onClick={()=>session.change({input:code,output:code})}>{names[code]}</button>)}
    </div>
  </div>;
}

export function BilgeulakSettings() {
  const { t } = useLocale();
  const session = useSession();
  if (!session) return <p>{t("Use a regular window.")}</p>;
  const { status, error, saving, change } = session;
  return <section className="settings-card stack bilge-settings">
    <h2>{t("Local commands and help")}</h2>
    <ErrorLine error={error && t(error)} />
    {!status && !error && <p role="status">{t("Checking…")}</p>}
    {status?.chooseLanguage && <LanguageChoice session={session} />}
    {status && !status.chooseLanguage && <>
      <label className="check"><input type="checkbox" checked={status.enabled} disabled={saving}
        onChange={event => change({ enabled: event.currentTarget.checked })} />{t("Enable Sapifortis Bilgeulak")}</label>
      <p>{t("Requests stay on this device. Review each proposed change before you approve it.")}</p>
      <StatusLine status={status} />
      <div className="paired">
        {(["input", "output"] as const).map(field => <Field key={field} label={t(field === "input" ? "Input language" : "Response language")}>
          <select disabled={saving} value={status[field]} onChange={event => change({ [field]: event.currentTarget.value })}>
            {v1Languages.map(code => <option key={code} value={code} lang={code}>{names[code]}</option>)}
          </select>
        </Field>)}
      </div>
      <p className="muted">{t("English runs directly. Other languages need an installed translation direction.")}</p>
      <details>
        <summary>{t("Installed translation directions")} · {status.installed.length}</summary>
        {!status.installed.length ? <p>{t("No translation packs installed")}</p> : <ul>
          {status.installed.map(pair => <li key={pair}><bdi dir="ltr">{pair.replace(/^en-/, "en → ").replace(/-en$/, " → en")}</bdi></li>)}
        </ul>}
      </details>
      <label className="check"><input type="checkbox" checked={status.agentAccess} disabled={saving || (!status.enabled && !status.agentAccess)}
        onChange={event => change({ agentAccess: event.currentTarget.checked })} />{t("Allow paired agents to request help")}</label>
      <p className="muted">{t("Agent Control manages pairing and permissions. An external client can use network services.")}</p>
    </>}
  </section>;
}

function TargetList({ items, label }: { items: Target[]; label: string }) {
  if (!items.length) return null;
  return <div className="bilge-targets">
    <strong>{label} · {items.length}</strong>
    <ol aria-label={label} tabIndex={0}>{items.map(item => <li key={item.id}>
      <bdi>{item.title}</bdi><small dir="ltr">{item.url}</small>
    </li>)}</ol>
  </div>;
}

function Review({ preview, decide }: { preview: Preview; decide: (confirm: boolean) => void }) {
  const { t } = useLocale();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  const label = actionLabels[preview.action];
  return <section className="stack bilge-preview" aria-label={t("Review first")} onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); decide(false); }
  }}>
    <h3>{t(label ?? "This request is unsupported.")}</h3>
    <p>{t("In this window")} · {t("Closed or expired previews require a new request.")}</p>
    {preview.group && <p>{t("Group name")} · <bdi>{preview.group}</bdi></p>}
    {preview.action === "tabs.close_many" && <p className="notice">{t("Review the targets. Unsaved changes in closed tabs may be lost.")}</p>}
    <TargetList items={preview.targets} label={t("About to change")} />
    <TargetList items={preview.kept} label={t("Keep unchanged")} />
    <div className="form-row">
      <button type="button" ref={cancel} onClick={() => decide(false)}>{t("Cancel")}</button>
      {label && <button type="button" className={preview.action === "tabs.close_many" ? "danger" : "primary"}
        onClick={() => decide(true)}>{t(label)}{preview.targets.length > 1 ? " · " + preview.targets.length : ""}</button>}
    </div>
  </section>;
}

function Result({ reply, article }: { reply: Exclude<Reply, Preview>; article: (id: string) => void }) {
  const { t } = useLocale();
  if (reply.status === "help_answer") return <section className="bilge-answer">
    <p dir="auto" role="status">{reply.text}</p>
    <h3>{t("Help articles")}</h3>
    {reply.sources.map(source => <button type="button" className="link-button" key={source.id}
      onClick={() => article(source.id)}><Icon name="molecule" /><bdi>{source.title}</bdi></button>)}
  </section>;
  if ("reason" in reply) return <p className="notice" role="status">{t(explanations[reply.reason] ?? "This request is unsupported.")}</p>;
  return <div role="status" className="notice">
    <strong>{t(receipts[reply.status])}</strong>
    {reply.status !== "unknown" && reply.requested > 0 &&
      <p>{t("Confirmed changes")} · {reply.changed}/{reply.requested} · {t("Keep unchanged")} · {reply.kept}</p>}
  </div>;
}

function discard(requestId?: string) {
  void call("bilgeulak.cancel", requestId ? { requestId } : {}).catch(() => {});
}

function Prompt({ status, helpOnly, article }: { status: Status; helpOnly: boolean; article: (id: string) => void }) {
  const { t } = useLocale();
  const [text, setText] = useState("");
  const [replacement, setReplacement] = useState<{ original?: string; placeholder?: [number, number] }>();
  const [reply, setReply] = useState<Reply>();
  const [working, setWorking] = useState<"asking" | "confirming">();
  const editable = useRef<HTMLTextAreaElement>(null);
  const examplesHeader = useRef<HTMLElement>(null);
  const pending = useRef<Preview | undefined>(undefined);
  const operation = useRef<"asking" | "confirming" | undefined>(undefined);
  const generation = useRef(0);
  const preview = reply?.status === "preview_only" ? reply : undefined;
  const retry = reply?.status === "clarify" || reply?.status === "unsupported";
  const savedDraft = replacement?.original;
  const original = retry ? text : savedDraft;

  function fillDraft(draft: CommandDraft, restore = false) {
    setReply(undefined);
    setText(draft.text);
    setReplacement({ original: restore ? undefined : original, placeholder: draft.placeholder });
  }
  // Wait for the controlled textarea to contain the new text before selecting.
  useLayoutEffect(() => {
    const field = editable.current;
    if (!replacement || !field) return;
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(...(replacement.placeholder ?? [end, end]));
    field.scrollIntoView({ block: "center", inline: "nearest" });
  }, [replacement]);
  // Center the summary between the refusal and the explanation without
  // moving keyboard focus or scrolling the entire list of examples.
  useLayoutEffect(() => {
    if (retry) examplesHeader.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [retry]);

  useEffect(() => () => {
    ++generation.current;
    if (pending.current) discard(pending.current.requestId);
    else if (operation.current === "asking") discard();
  }, []);
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => {
      if (pending.current !== preview) return;
      pending.current = undefined;
      discard(preview.requestId);
      setReply({ ...preview, status: "expired", changed: 0, kept: preview.kept.length, requested: 0 });
    }, Math.max(0, preview.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [preview]);

  async function run(request?: Preview) {
    if (operation.current || (request && request !== pending.current)) return;
    const id = ++generation.current;
    // The approved operation owns its reference even if opening Help unmounts this panel.
    pending.current = undefined;
    operation.current = request ? "confirming" : "asking";
    setReplacement(undefined);
    setWorking(operation.current); setReply(undefined);
    try {
      const answer = request ? await call<Reply>("bilgeulak.confirm", { requestId: request.requestId })
        : await call<Reply>("bilgeulak.ask", { text: text.trim().replace(/[\r\n\t]+/g, " "), helpOnly });
      if (id !== generation.current || (helpOnly && answer.status === "preview_only")) {
        if (answer.status === "preview_only") discard(answer.requestId);
        return;
      }
      if (answer.status === "preview_only") pending.current = answer;
      setReply(answer);
    } catch {
      if (id === generation.current) setReply(request
        ? { status: "unknown", requestId: request.requestId, changed: 0, kept: 0, requested: 0 }
        : { status: "unsupported", reason: "unsupported_request" });
    } finally {
      if (id === generation.current) { operation.current = undefined; setWorking(undefined); }
    }
  }
  function cancel() {
    if (operation.current === "confirming") return;
    ++generation.current;
    discard(pending.current?.requestId);
    pending.current = undefined; operation.current = undefined;
    setWorking(undefined); setReply({ status: "no_change", reason: "canceled" });
  }
  const samples = !helpOnly && !working && !preview ? commandDrafts(status.input, original) : undefined;
  const prompt = t(helpOnly ? "Ask about Sapifortis" : "Enter a command or question");
  return <>
    {!preview && <form onSubmit={event => { event.preventDefault(); if (text.trim()) void run(); }}>
      <Field label={prompt}><textarea maxLength={512} ref={editable} value={text} disabled={!!working} rows={3} dir="auto"
        onChange={event => { setText(event.currentTarget.value); setReply(undefined); }} /></Field>
      <div className="form-row">
        <span className="muted"><bdi>{names[status.input]}</bdi> → <bdi>{names[status.output]}</bdi></span>
        {savedDraft !== undefined && <button type="button" className="link-button"
          onClick={() => fillDraft({ text: savedDraft }, true)}>{t("Restore original draft")}</button>}
        {!working && <button type="submit" disabled={!text.trim()} className="primary">{t("Send")}</button>}
        {working === "asking" && <button type="button" onClick={cancel}>{t("Cancel")}</button>}
      </div>
    </form>}
    {working && <p role="status">{t("Checking…")}</p>}
    {reply && (reply.status === "preview_only"
      ? <Review preview={reply} decide={yes => yes ? void run(reply) : cancel()} />
      : <Result reply={reply} article={article} />)}
    {samples && <details className="bilge-examples" open={retry}>
      <summary ref={examplesHeader}>{t("Command examples")}</summary>
      {original !== undefined && <p className="muted">{t("Choosing an example fills the draft. No command runs.")}</p>}
      {samples.map(sample => <button type="button" key={sample.text} onClick={() => fillDraft(sample)}>
        <bdi>{sample.text}</bdi>
      </button>)}
    </details>}
  </>;
}

export function AiComposer({ openPanel, helpOnly = false, openArticle }: { openPanel: Open; helpOnly?: boolean; openArticle?: (id: string) => void }) {
  const session = useSession();
  const { t } = useLocale();
  if (!session) return <p>{t("Use a regular window.")}</p>;
  const { status, error } = session;
  return <section className="ai-composer bilge-panel" aria-label="Sapifortis Bilgeulak">
    <div className="ai-toolbar">
      <span><Icon name="ai-core" />{t(helpOnly ? "Help articles" : "Local commands and help")}{status && " · v" + status.version}</span>
      <IconButton label={t("Settings")} icon="settings" onClick={() => openPanel("ai-models")} />
    </div>
    <ErrorLine error={error && t(error)} />
    {!status && !error && <p role="status">{t("Checking…")}</p>}
    {status?.chooseLanguage && <LanguageChoice session={session} />}
    {status && !status.chooseLanguage && !status.enabled && <>
      <p>{t("Sapifortis Bilgeulak is off.")}</p>
      <p className="muted">{t("Requests stay on this device. Review each proposed change before you approve it.")}</p>
      <button type="button" onClick={() => openPanel("ai-models")}>{t("Open settings")}</button>
    </>}
    {status?.enabled && !status.chooseLanguage && <>
      <StatusLine status={status} compact />
      <Prompt key={status.input + status.output + status.agentAccess} status={status} helpOnly={helpOnly}
        article={openArticle ?? (id => openPanel("help", id))} />
    </>}
    {!helpOnly && <div className="form-row">
      <button type="button" className="link-button" onClick={() => openPanel("help")}><Icon name="molecule" />{t("Help Center")}</button>
      <button type="button" className="link-button" onClick={() => openPanel("research")}><Icon name="search" />{t("Source research")}</button>
    </div>}
  </section>;
}

export function BilgeulakShortcut({ openPanel }: { openPanel: Open }) {
  const session = useContext(AiContext);
  return session && <button type="button" className="link-button bilge-shortcut" onClick={() => openPanel("ai")}>
    <Icon name="orbital" />Sapifortis Bilgeulak
  </button>;
}

export function Research({ open }: { open: (url: string) => void }) {
  const { t, locale } = useLocale();
  const [provider, setProvider] = useState("wikipedia");
  const [mode, setMode] = useState("offline");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<Source[]>([]);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<{ query: string; provider: string; token: string } | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let active = true;
    void call<{ provider: string; mode: string }>("research.settings").then((settings) => {
      if (active) { setProvider(settings.provider); setMode(settings.mode); }
    }, (failure: unknown) => { if (active) setReason(errorText(failure)); });
    return () => { active = false; };
  }, []);
  async function search(request: { query: string; provider: string; token?: string }) {
    setWorking(true); setReason(""); setPending(null);
    try {
      const response = await call("research.search", request);
      setResult(response.sources ?? []);
      setReason(response.reason ?? "");
      if (response.token) setPending({ ...request, token: response.token });
    } catch (failure) { setReason(errorText(failure)); }
    finally { setWorking(false); }
  }
  async function change(next: { provider?: string; mode?: string }) {
    try {
      const settings = await call<{ provider: string; mode: string }>("research.settings", next);
      setMode(settings.mode); setProvider(settings.provider); setPending(null); setReason("");
    } catch (failure) { setReason(errorText(failure)); }
  }
  return <div className="stack">
    <div className="paired">
      <Field label={t("Internet access")}><select value={mode} onChange={(event) => { void change({ mode: event.currentTarget.value }); }}>
        <option value="offline">{t("Offline")}</option><option value="manual">{t("Manual Web")}</option>
        <option value="permission">{t("Permission")}</option><option value="automatic">{t("Automatic Web")}</option>
      </select></Field>
      <Field label={t("Selected provider")}><select value={provider} onChange={(event) => { void change({ provider: event.currentTarget.value }); }}>
        <option value="wikipedia">Wikipedia</option><option value="pubmed">PubMed</option>
        <option value="europe-pmc">Europe PMC</option><option value="crossref">Crossref</option>
      </select></Field>
    </div>
    <form className="input-action" onSubmit={(event) => {
      event.preventDefault(); if (query.trim()) void search({ query, provider });
    }}>
      <input value={query} dir="auto" aria-label={t("Search query")} maxLength={250}
        onChange={(event) => { setQuery(event.currentTarget.value); setPending(null); }} />
      <button className="primary" type="submit" disabled={working || !query.trim() || mode === "offline"}>{t("Search")}</button>
    </form>
    {pending && <div className="notice">
      <p>{t("Send this research request to the listed providers?")}</p><p dir="auto">{pending.query}</p>
      <div className="form-row"><button type="button" className="primary" onClick={() => { void search(pending); }}>{t("Send query")}</button>
        <button type="button" onClick={() => setPending(null)}>{t("Cancel")}</button></div>
    </div>}
    {reason && <p className="notice" role="status">{t(reason)}</p>}
    {result.map((source) => <article className="settings-card" key={source.id}>
      <h3><button className="link-button" type="button" disabled={!webUrl(source.url)} onClick={() => open(source.url)}>{source.title}</button></h3>
      <p className="muted">{source.publisher} · {t(source.status)} · {
        Number.isFinite(Date.parse(source.retrievedAt)) ? new Date(source.retrievedAt).toLocaleString(locale) : source.retrievedAt
      }</p>
      {source.excerpt && <p dir="auto">{source.excerpt}</p>}
    </article>)}
  </div>;
}
