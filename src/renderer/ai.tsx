import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { call, perform, receive, type AiResult, type AiStatus, type Model, type Panel, type Source } from "./api";
import { byteLabel, coreLocales, localeLabels, webUrl } from "./logic";
import { ErrorLine, errorText, Field, Icon, useLocale, useWindowVisible } from "./ui";

interface Request {
  prompt: string;
  approvalToken?: string;
  modelId?: string;
  task?: "assistant" | "control" | "tabs" | "bookmarks";
  mode?: "fast";
  imageToken?: string;
}

type NanoResult = { state: "proposal"; modelId: "nano"; approvalToken: string;
  proposal: { id: string; action: string; label: string; query?: string } };

interface AiSession {
  data: AiStatus | null;
  error: string;
  prompt: string;
  setPrompt: (value: string) => void;
  result: string;
  modelId: string;
  running: boolean;
  pending: { request: Request; reason?: string } | null;
  proposal: NanoResult | null;
  run: (request: Request) => Promise<void>;
  stop: () => Promise<void>;
  cancel: () => void;
  apply: () => Promise<void>;
  change: (action: string, payload: Record<string, unknown>) => Promise<void>;
}

const AiContext = createContext<AiSession | null>(null);

export function AiProvider({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  const visible = useWindowVisible();
  const [data, setData] = useState<AiStatus | null>(null);
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState("");
  const [modelId, setModelId] = useState("");
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState<AiSession["pending"]>(null);
  const [proposal, setProposal] = useState<NanoResult | null>(null);
  const runningRef = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    const update = () => {
      void call("ai.models").then(
        (state) => { if (live) setData(state); },
        (failure: unknown) => { if (live) setError(errorText(failure)); },
      );
    };
    update();
    const timer = visible ? window.setInterval(update, 2500) : undefined;
    const cleanup = receive<{ text: string; modelId: string }>("ai.delta", (value) => {
      if (!runningRef.current) return;
      setModelId(value.modelId);
      setResult((previous) => previous + value.text);
    });
    return () => { live = false; cleanup(); window.clearInterval(timer); };
  }, [allowed, visible]);

  async function change(action: string, payload: Record<string, unknown>) {
    setError("");
    try {
      const state = await perform(action, payload);
      if (state && typeof state === "object" && "models" in state && "settings" in state) setData(state as AiStatus);
      else setData(await call("ai.models"));
    } catch (failure) { setError(errorText(failure)); }
  }

  async function run(request: Request) {
    if (!allowed || runningRef.current || !request.prompt.trim()) return;
    runningRef.current = true;
    const current = ++generation.current;
    setRunning(true); setError(""); setPending(null); setProposal(null);
    if (request.task === undefined || request.task === "assistant") setResult("");
    try {
      const response = await call<AiResult | NanoResult>("ai.run", { task: "assistant", ...request });
      if (current !== generation.current) return;
      if (response.state === "proposal") setProposal(response);
      else if (response.state === "approval-required") {
        if (!response.approvalToken) throw new Error(response.reason ?? "The model requires approval.");
        setPending({ request: { ...request, modelId: response.modelId, approvalToken: response.approvalToken }, reason: response.reason });
      } else { setModelId(response.modelId); setResult(response.text ?? ""); }
    } catch (failure) {
      if (current === generation.current) setError(errorText(failure));
    } finally {
      if (current === generation.current) { runningRef.current = false; setRunning(false); }
    }
  }

  async function stop() {
    if (!runningRef.current) return;
    try {
      if (await call<boolean>("ai.stop")) {
        ++generation.current; runningRef.current = false; setRunning(false);
      }
    } catch (failure) { setError(errorText(failure)); }
  }

  async function apply() {
    if (!proposal) return;
    const { approvalToken } = proposal;
    setProposal(null); setError("");
    try { await perform("ai.apply", { approvalToken }); }
    catch (failure) { setError(errorText(failure)); }
  }
  const session = { data, error, prompt, setPrompt, result, modelId, running, pending, proposal, run, stop,
    cancel: () => { setPending(null); setProposal(null); }, apply, change };
  return <AiContext.Provider value={allowed ? session : null}>{children}</AiContext.Provider>;
}

function modelsOf(data: AiStatus | null): Model[] { return Array.isArray(data?.models) ? data.models : []; }
function modelName(model: Model | undefined, fallback = "") { return model?.name ?? model?.label ?? model?.artifact?.name ?? model?.id ?? fallback; }
function modelState(model: Model) { return model.state ?? model.status ?? (model.installed ? "installed" : "not-installed"); }
function isInstalled(model: Model) { return model.installed === true || ["installed", "ready", "active", "running"].includes(modelState(model)); }

export function AiComposer({ openPanel }: { openPanel: (panel: Panel) => void }) {
  const { t } = useLocale();
  const session = useContext(AiContext);
  const [image, setImage] = useState<{ token: string; name: string; width: number; height: number } | null>(null);
  const [imageError, setImageError] = useState("");
  if (!session) return <p className="notice">{t("The requested panel is unavailable in a private window.")}</p>;
  const status = session.data;
  const models = modelsOf(status);
  const selected = models.find(({ id }) => id !== "nano" && id === status?.settings.selected);
  const ready = models.some((model) => !["nano", "medium-projector"].includes(model.id) && isInstalled(model));
  const canPickImage = ["medium", "medium-projector"].every((id) => models.some((model) => model.id === id && isInstalled(model)));
  async function pickImage() {
    setImageError("");
    try {
      const selectedImage = await call<typeof image>("ai.pickImage");
      if (selectedImage) setImage(selectedImage);
    } catch (failure) { setImageError(errorText(failure)); }
  }
  return <div className="ai-composer">
    <div className="ai-toolbar">
      <span><Icon name="ai-core" />{t("Sapifortis AI")}</span>
      <button type="button" onClick={() => openPanel("ai-models")}>
        <Icon name="model-hub" />{modelName(selected, t("Choose AI model"))}
      </button>
    </div>
    {status && !status.settings.enabled && <div className="inline-callout">
      <span>{t("AI is off")}</span>
      <button type="button" onClick={() => { void session.change("ai.settings", { enabled: true }); }}>{t("Enable AI")}</button>
    </div>}
    {status?.settings.enabled && !ready && <div className="inline-callout">
      <span>{t("No model installed")}</span>
      <button type="button" onClick={() => openPanel("ai-models")}>{t("Open Model Hub")}</button>
    </div>}
    <form onSubmit={(event) => {
      event.preventDefault();
      if (image) {
        const { token } = image;
        setImage(null);
        void session.run({ prompt: session.prompt, modelId: "medium", mode: "fast", imageToken: token });
        return;
      }
      void session.run({ prompt: session.prompt,
        ...(selected && (selected.id === "ultra" || status?.settings.routing === "manual") ? { modelId: selected.id } : {}) });
    }}>
      <Field label={t("AI Assistant")}><textarea dir="auto" maxLength={4000} rows={3} value={session.prompt}
        onChange={(event) => session.setPrompt(event.currentTarget.value)} /></Field>
      <div className="form-row">
        <button type="submit" className="primary" disabled={!ready || !status?.settings.enabled || session.running || !session.prompt.trim()}>{t("Send")}</button>
        {session.running && <button type="button" onClick={() => { void session.stop(); }}>{t("Stop response")}</button>}
        {status?.settings.enabled && canPickImage && <button type="button" disabled={session.running} onClick={() => { void pickImage(); }}>{t("Choose PNG")}</button>}
        <button type="button" className="link-button" onClick={() => openPanel("research")}>{t("Source research")}</button>
      </div>
      {image && <div className="form-row">
        <span dir="auto">{image.name} · {image.width} × {image.height} · {t("Medium Fast")}</span>
        <button type="button" onClick={() => setImage(null)}>{t("Remove image")}</button>
      </div>}
      <ErrorLine error={imageError ? t(imageError) : ""} />
    </form>
    {session.pending && session.pending.request.task !== "control" && <section className="notice" aria-live="polite">
      <h3>{t("Switch the local model for this request?")}</h3>
      <p>{modelName(models.find(({ id }) => id === session.pending?.request.modelId), session.pending.request.modelId)}</p>
      {session.pending.reason && <p>{t(session.pending.reason)}</p>}
      <div className="form-row">
        <button type="button" className="primary" onClick={() => { if (session.pending) void session.run(session.pending.request); }}>{t("Continue")}</button>
        <button type="button" onClick={session.cancel}>{t("Cancel")}</button>
      </div>
    </section>}
    {(session.result || session.running) && <section className="ai-output" aria-busy={session.running}>
      {session.modelId && <h3>{modelName(models.find(({ id }) => id === session.modelId), session.modelId)}</h3>}
      <p dir="auto">{session.result || t("Generating…")}</p>
    </section>}
    <ErrorLine error={session.error ? t(session.error) : ""} />
    <NanoTool openPanel={openPanel} />
  </div>;
}

const commands = {
  "en-US": ["Open settings", "Open help", "Bookmark this page", 'Group tabs matching "{query}"'],
  tr: ["Ayarları aç", "Yardımı aç", "Bu sayfayı yer imlerine ekle", '"{query}" eşleşen sekmeleri grupla'],
  sv: ["Öppna inställningar", "Öppna hjälp", "Bokmärk den här sidan", 'Gruppera flikar som matchar "{query}"'],
} as const;

export function NanoTool({ openPanel }: { openPanel: (panel: Panel) => void }) {
  const { t, locale } = useLocale();
  const session = useContext(AiContext);
  const [choice, setChoice] = useState(0);
  const [term, setTerm] = useState("");
  const [visible, setVisible] = useState(false);
  if (!session) return null;
  const menu = commands[locale as keyof typeof commands] ?? commands["en-US"];
  const model = modelsOf(session.data).find(({ id }) => id === "nano");
  const ready = Boolean(model && isInstalled(model));
  const eligible = ready && session.data?.settings.enabled;
  const pending = session.pending?.request.task === "control" ? session.pending : null;
  return <details className="nano-tool" onToggle={(event) => setVisible(event.currentTarget.open)}>
    <summary><Icon name="terminal" />{t("Nano browser commands")}</summary>
    {visible && <div className="stack">
      {!eligible && <div className="form-row">
        <span>{t(ready ? "AI is off" : "Nano AI is required")}</span>
        <button type="button" onClick={() => openPanel("ai-models")}>{t("Open Model Hub")}</button>
      </div>}
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const query = term.trim().replace(/["“”]/g, "");
        if (!eligible || !menu[choice] || choice === 3 && !query) return;
        void session.run({ prompt: menu[choice].replace("{query}", query), modelId: "nano", task: "control", mode: "fast" });
      }}>
        <Field label={t("Browser action")}><select value={choice} onChange={(event) => {
          setChoice(Number(event.currentTarget.value)); session.cancel();
        }}>
          {menu.map((label, index) => <option value={index} key={label}>{label.replace('"{query}"', "…")}</option>)}
        </select></Field>
        {choice === 3 && <Field label={t("Group name")}><input dir="auto" maxLength={60} value={term}
          onChange={(event) => { setTerm(event.currentTarget.value); session.cancel(); }} /></Field>}
        <div className="form-row">
          <button type="submit" disabled={!eligible || session.running || choice === 3 && !term.trim()}>{t("Prepare proposal")}</button>
          {session.running && <button type="button" onClick={() => { void session.stop(); }}>{t("Stop response")}</button>}
        </div>
      </form>
      {pending && <div className="notice" aria-live="polite"><p>{t(pending.reason ?? "Switch the local model for this request?")}</p>
        <div className="form-row"><button type="button" onClick={() => { void session.run(pending.request); }}>{t("Continue")}</button>
          <button type="button" onClick={session.cancel}>{t("Cancel")}</button></div>
      </div>}
      {session.proposal && <div className="notice" aria-live="polite">
        <p><strong>{session.proposal.proposal.label}</strong>{session.proposal.proposal.query && <> · <bdi>{session.proposal.proposal.query}</bdi></>}</p>
        <div className="form-row"><button type="button" className="primary" onClick={() => { void session.apply(); }}>{t("Apply")}</button>
          <button type="button" onClick={session.cancel}>{t("Cancel")}</button></div>
      </div>}
      <ErrorLine error={session.error ? t(session.error) : ""} />
    </div>}
  </details>;
}

export function ModelHub({ open, settings, language, updateLanguage }: {
  open: (url: string) => void; settings: boolean; language: string; updateLanguage: (language: string) => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const session = useContext(AiContext);
  const [review, setReview] = useState<Model | null>(null);
  const [languageError, setLanguageError] = useState("");
  if (!session) return <p className="notice">{t("The requested panel is unavailable in a private window.")}</p>;
  const state = session.data;
  const models = modelsOf(state);
  const runtime = typeof state?.runtime === "object" ? state.runtime : undefined;
  async function change(action: string, payload: Record<string, unknown>) { await session?.change(action, payload); }
  return <div className="stack">
    {settings && state && <section className="settings-card">
      <h2>{t("AI settings")}</h2>
      <label className="check"><input type="checkbox" checked={state.settings.enabled} onChange={(event) =>
        { void change("ai.settings", { enabled: event.currentTarget.checked }); }} />{t("Enable AI")}</label>
      <div className="paired">
        <Field label={t("Model routing")}><select value={state.settings.routing ?? "automatic"} onChange={(event) =>
          { void change("ai.settings", { routing: event.currentTarget.value }); }}>
          <option value="automatic">{t("Automatic")}</option><option value="selected">{t("Always Use Selected")}</option>
          <option value="ask">{t("Ask Before Switching")}</option><option value="manual">{t("Manual")}</option>
        </select></Field>
        <Field label={t("Generation mode")}><select value={state.settings.mode ?? "fast"} onChange={(event) =>
          { void change("ai.settings", { mode: event.currentTarget.value }); }}>
          <option value="fast">{t("Fast")}</option><option value="thinking">{t("Thinking")}</option>
        </select></Field>
        <Field label={t("Inference device")}><select
          value={state.settings.device ?? "cpu"} disabled={session.running}
          onChange={(event) => { void change("ai.settings", { device: event.currentTarget.value }); }}>
          <option value="cpu">CPU</option>
          <option value="vulkan" disabled={!runtime?.vulkanAvailable}>
            {runtime?.vulkanAvailable ? "Vulkan" : t("Vulkan unavailable")}
          </option>
        </select></Field>
        <Field label={t("AI response language")}><select value={language} onChange={(event) => {
          setLanguageError("");
          void updateLanguage(event.currentTarget.value).catch((failure: unknown) => setLanguageError(errorText(failure)));
        }}>
          <option value="auto">{t("Automatic")}</option>
          {coreLocales.map((id) => <option key={id} value={id}>{localeLabels[id]}</option>)}
        </select></Field>
      </div>
      <ErrorLine error={languageError ? t(languageError) : ""} />
      {runtime?.backend && <p className="muted" role="status">{t("Active inference backend")} · {runtime.backend}</p>}
      {runtime?.reason && <p className="notice" role="status">{t(runtime.reason)}</p>}
    </section>}
    <button type="button" className="model-automatic" aria-pressed={state?.settings.routing === "automatic"}
      onClick={() => { void change("ai.settings", { routing: "automatic" }); }}><Icon name="orbital" />{t("Use automatic model selection")}</button>
    {models.map((model) => {
      const installed = isInstalled(model);
      const acquisition = modelState(model);
      const bytes = model.bytes ?? model.sizeBytes ?? model.artifact?.bytes ?? model.artifact?.sizeBytes;
      const selected = state?.settings.selected === model.id;
      return <article className="item-row model-row" key={model.id}>
        <div><h3>{modelName(model)}</h3>
          <p className="muted">{t(acquisition)}{bytes !== undefined && ` · ${byteLabel(bytes, locale)}`}</p>
          {model.filename && <p dir="ltr" className="raw-url">{model.filename}</p>}
          {["official", "community", "local", "legacy"].includes(model.source ?? "") && <small>{t(model.source!)}</small>}
          {bytes !== undefined && model.receivedBytes !== undefined && acquisition === "downloading" &&
            <progress aria-label={t("Download progress")} value={Math.min(model.receivedBytes, bytes)} max={bytes} />}
          {model.id === "nano" && <small>{t("Nano browser commands")}</small>}
          {model.reason && <p className="muted">{t(model.reason)}</p>}
        </div>
        <div className="form-row">
          {installed ? <>
            {!["nano", "medium-projector"].includes(model.id) && <button type="button" className={selected ? "primary" : ""} aria-pressed={selected} onClick={() => {
              void change("ai.settings", { selected: model.id, routing: state?.settings.routing === "manual" ? "manual" : "selected" });
            }}>{t(selected ? "Selected" : "Use this model")}</button>}
            {acquisition === "verification-required" && <button type="button" onClick={() =>
              { void change("ai.verify", { id: model.id }); }}>{t("Verify")}</button>}
            <button type="button" onClick={() => {
              if (window.confirm(t("Remove model?"))) void change("ai.remove", { id: model.id });
            }}>{t("Remove")}</button>
          </> : <>
            {acquisition === "downloading" && <button type="button" onClick={() => { void change("ai.pause", { id: model.id }); }}>{t("Pause")}</button>}
            {acquisition === "paused" && <button type="button" onClick={() => { void change("ai.resume", { id: model.id }); }}>{t("Resume")}</button>}
            {["downloading", "paused"].includes(acquisition) && <button type="button" onClick={() => { void change("ai.cancel", { id: model.id }); }}>{t("Cancel")}</button>}
            {!["downloading", "paused", "queued", "verifying", "loading"].includes(acquisition) && <>
              {model.repository && <button type="button" disabled={["unavailable", "incompatible"].includes(acquisition)}
                onClick={() => setReview(model)}>{t("Review and download")}</button>}
              <button type="button" onClick={() => { void change("ai.import", { id: model.id }); }}>{t("Import GGUF")}</button>
            </>}
          </>}
        </div>
      </article>;
    })}
    {review && <section className="settings-card permission-review">
      <h2>{t("Model terms")}</h2><h3>{modelName(review)}</h3>
      <p>{review.license ?? review.artifact?.license}</p>
      {webUrl(review.publisherUrl ?? review.url ?? review.artifact?.url) && <button type="button" onClick={() =>
        open(webUrl(review.publisherUrl ?? review.url ?? review.artifact?.url)!)}>{t("Publisher")}</button>}
      <p>{t("Do you accept the model terms and want to download it?")}</p>
      <div className="form-row"><button type="button" className="primary" onClick={() => {
        void change("ai.download", { id: review.id }); setReview(null);
      }}>{t("Download")}</button><button type="button" onClick={() => setReview(null)}>{t("Cancel")}</button></div>
    </section>}
    <ModelCatalog open={open} change={change} />
    <ErrorLine error={session.error ? t(session.error) : ""} />
  </div>;
}

interface CatalogHit { id: string; repository: string; publisher: string; name: string; url: string }

function ModelCatalog({ open, change }: { open: (url: string) => void; change: (action: string, details: Record<string, unknown>) => Promise<void> }) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [repository, setRepository] = useState("");
  const [filename, setFilename] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  async function search() {
    setError(""); setWorking(true);
    try { setHits(await call<CatalogHit[]>("ai.search", { query })); }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }
  return <details className="settings-card model-catalog">
    <summary>{t("Community model catalog")}</summary>
    <form className="input-action" onSubmit={(event) => { event.preventDefault(); void search(); }}>
      <input value={query} dir="auto" maxLength={100} aria-label={t("Search model catalog")}
        onChange={(event) => setQuery(event.currentTarget.value)} />
      <button type="submit" disabled={working || !query.trim()}>{t("Search")}</button>
    </form>
    {hits.map((hit) => <div className="item-row" key={hit.id}><div><strong>{hit.name}</strong><p className="raw-url" dir="ltr">{hit.repository}</p></div>
      <div className="form-row">
        <button type="button" onClick={() => setRepository(hit.repository)}>{t("Select repository")}</button>
        {webUrl(hit.url) && <button type="button" onClick={() => open(hit.url)}>{t("Publisher")}</button>}
      </div>
    </div>)}
    <form className="stack" onSubmit={(event) => {
      event.preventDefault(); void change("ai.catalogAdd", { repository, filename });
    }}>
      <div className="paired">
        <Field label={t("Publisher repository")}><input value={repository} dir="ltr" maxLength={180}
          placeholder="publisher/repository" onChange={(event) => setRepository(event.currentTarget.value)} /></Field>
        <Field label={t("Exact GGUF filename")}><input value={filename} dir="ltr" maxLength={180}
          onChange={(event) => setFilename(event.currentTarget.value)} /></Field>
      </div>
      <div className="form-row"><button type="submit" disabled={!repository.includes("/") || !filename.toLowerCase().endsWith(".gguf")}>
        {t("Verify catalog model")}</button>
        <button type="button" onClick={() => { void change("ai.import", {}); }}>{t("Import local GGUF")}</button></div>
    </form>
    <ErrorLine error={error ? t(error) : ""} />
  </details>;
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
