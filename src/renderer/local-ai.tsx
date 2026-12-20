import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { call, perform, receive, type AiResult, type AiStatus, type Model, type Panel } from "./api";
import { confirmAction } from "./app-confirm";
import type { ModelImportProgress } from "../shared/bridge";
import { byteLabel, coreLocales, localeLabels, webUrl } from "./logic";
import { ErrorLine, errorText, Field, Icon, IconButton, useLocale, useWindowVisible } from "./ui";
import "./local-ai.css";

type Turn = { prompt: string; answer: string; modelId: string };
type Chat = { id: string; turns: Turn[] };
type Attachment = { token: string; name: string; width: number; height: number };
type Request = { prompt: string; task: string; modelId?: string; imageToken?: string; approvalToken?: string };
type Artifact = Model & { requiredBytes?: number; projector?: string; context?: number; ready?: boolean; thinking?: boolean; architecture?: string };
type Runtime = Exclude<AiStatus["runtime"], boolean | string | undefined> & { freeBytes?: number; deviceName?: string };
type Status = Omit<AiStatus, "runtime"> & { runtime?: Runtime | boolean | string; localImport?: ModelImportProgress };
type Action = (name: string, payload: Record<string, unknown>) => Promise<void>;

const limit = 4000;
function emptyChat(): Chat { return { id: crypto.randomUUID(), turns: [] }; }
function stateOf(model: Artifact) { return model.status ?? model.state ?? (model.installed ? "installed" : "not-installed"); }
function ready(model: Artifact) { return model.ready ?? ["installed", "ready", "active", "running"].includes(stateOf(model)); }
function label(model: Artifact) { return model.name ?? model.label ?? model.id; }
function isChat(model: Artifact) { return model.id !== "medium-projector" && model.architecture !== "clip"; }
function manual(status: Status) { return ["selected", "manual"].includes(status.settings.routing ?? ""); }
function historyOf(turns: Turn[]) {
  return turns.slice(-10).flatMap(turn => [
    { role: "user", content: turn.prompt },
    { role: "assistant", content: turn.answer },
  ]);
}

function useSession(allowed: boolean, profileId?: string, onOpen?: () => void) {
  const [data, setData] = useState<Status>();
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [image, setImage] = useState<Attachment | null>(null);
  const [live, setLive] = useState<Turn | null>(null);
  const [chat, setChat] = useState<Chat>(emptyChat);
  const [temporary, setTemporary] = useState(false);
  const [pending, setPending] = useState<Request | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const busy = useRef(false);
  const generation = useRef(0);
  const scope = useRef(0);
  const snapshot = useRef(0);

  // Clear sensitive state before painting a new profile or a restricted view.
  useLayoutEffect(() => {
    setData(undefined); setChat(emptyChat()); setTemporary(false);
    setError(""); setPrompt(""); setImage(null); setLive(null); setPending(null); setEditing(null);
    if (!allowed) return;
    const models = receive<Status>("ai.models", value => { ++snapshot.current; setData(value); });
    const delta = receive<{ text: string; modelId: string }>("ai.delta", value => {
      if (busy.current) setLive(turn => turn && { ...turn, answer: turn.answer + value.text, modelId: value.modelId });
    });
    return () => {
      ++generation.current; ++scope.current; ++snapshot.current;
      models(); delta();
      if (busy.current) void call("ai.stop", { profileId }).catch(() => {});
      busy.current = false;
    };
  }, [allowed, profileId]);

  useEffect(() => {
    if (!allowed) return;
    const compose = (event: Event) => {
      const input = (event as CustomEvent).detail?.prompt;
      if (typeof input !== "string" || !input.trim()) return;
      setPrompt(draft => [draft, input].filter(Boolean).join("\n\n"));
      setPending(null);
      onOpen?.();
    };
    window.addEventListener("local-ai:compose", compose);
    return () => window.removeEventListener("local-ai:compose", compose);
  }, [allowed, onOpen]);

  const refresh = useCallback(async () => {
    const ticket = ++snapshot.current;
    try {
      const state = await call<Status>("ai.models", { profileId });
      if (ticket === snapshot.current) setData(state);
    } catch (failure) {
      if (ticket === snapshot.current) setError(errorText(failure));
    }
  }, [profileId]);

  const change: Action = async (name, payload) => {
    const owner = scope.current;
    setError("");
    try {
      await perform(name, { ...payload, profileId });
      if (owner === scope.current) await refresh();
    } catch (failure) { if (owner === scope.current) setError(errorText(failure)); }
  };

  function switchChat(value: Chat, ephemeral = false) {
    if (busy.current) return;
    setTemporary(ephemeral); setChat(value); setPrompt(""); setImage(null);
    setError(""); setPending(null); setEditing(null);
  }

  async function run(request: Request, index = editing ?? chat.turns.length) {
    if (!allowed || busy.current || !request.prompt.trim() || request.prompt.length > limit) return;
    if (index >= 100) { setError("The chat is full. Start a new chat."); return; }
    const previous = chat.turns.slice(0, index);
    const id = ++generation.current;
    busy.current = true;
    setError(""); setPending(null); setImage(null);
    setLive({ prompt: request.prompt, modelId: request.modelId ?? "", answer: "" });
    setPrompt("");
    try {
      const result = await call<AiResult>("ai.run", { ...request, profileId, history: historyOf(previous) });
      if (id !== generation.current) return;
      if (result.state === "approval-required" && result.approvalToken) {
        setPending({ ...request, modelId: result.modelId, approvalToken: result.approvalToken });
        setPrompt(draft => draft || request.prompt);
        setEditing(index < chat.turns.length ? index : null);
        return;
      }
      if (result.state !== "completed" || !result.text) throw new Error(result.reason ?? "No response");
      const turn = { prompt: request.prompt, answer: result.text, modelId: result.modelId };
      // Editing an earlier message creates a branch, preserving later replies in the original.
      const next = { id: index < chat.turns.length - 1 ? crypto.randomUUID() : chat.id, turns: [...previous, turn] };
      setChat(next); setEditing(null);
      if (!temporary) {
        try { await call("ai.saveChat", { chat: next, profileId }); }
        catch (failure) { if (id === generation.current) setError(errorText(failure)); }
        if (id === generation.current) setRevision(n => n + 1);
      }
    } catch (failure) {
      if (id === generation.current) {
        setError(errorText(failure));
        setPrompt(draft => draft || request.prompt);
      }
    } finally {
      if (id === generation.current) {
        busy.current = false; setLive(null);
        void refresh();
      }
    }
  }

  async function stop() {
    if (!busy.current) return;
    ++generation.current;
    const owner = scope.current;
    try { await call("ai.stop", { profileId }); }
    catch (failure) { if (owner === scope.current) setError(errorText(failure)); }
    finally {
      if (owner === scope.current) {
        busy.current = false; setLive(null); setPrompt(draft => draft || live?.prompt || "");
        void refresh();
      }
    }
  }
  return { data, refresh, change, error, setError, chat, switchChat, prompt, setPrompt, image, setImage, temporary,
    live, run, stop, pending, setPending, editing, setEditing, revision, profileId };
}

type Session = ReturnType<typeof useSession>;
const Context = createContext<Session | null>(null);
export function LocalAiProvider({ allowed, profileId, onOpen, children }: {
  allowed: boolean; profileId?: string; onOpen?: () => void; children: ReactNode;
}) {
  const session = useSession(allowed, profileId, onOpen);
  return <Context.Provider value={allowed ? session : null}>{children}</Context.Provider>;
}

function useLocalAi() {
  const session = useContext(Context);
  const visible = useWindowVisible();
  const refresh = session?.refresh;
  const transferring = session?.data?.models.some(model => ["verifying", "installing", "downloading"].includes(stateOf(model)));
  useEffect(() => {
    if (!refresh) return;
    void refresh();
    const timer = visible && transferring ? window.setInterval(refresh, 1500) : undefined;
    return () => window.clearInterval(timer);
  }, [refresh, visible, transferring, session?.profileId]);
  return session;
}

function ModelPicker({ session, showHub }: { session: Session; showHub?: () => void }) {
  const { t } = useLocale();
  const { data, change } = session;
  if (!data) return null;
  const models: Artifact[] = data.models.filter(isChat);
  const selected = manual(data) ? data.settings.selected : data.settings.routing === "ask" ? "ask" : "automatic";
  return <select className="local-ai-picker" aria-label={t("Choose AI model")} value={selected}
    disabled={!!session.live || !!session.pending || !!session.image} onChange={event => {
      const id = event.currentTarget.value;
      if (id === "hub") { showHub?.(); return; }
      const model = models.find(entry => entry.id === id);
      void change("ai.settings", model
        ? { selected: model.id, routing: "manual", mode: model.thinking ? data.settings.mode ?? "fast" : "fast" }
        : { routing: id });
    }}>
    <option value="automatic">{t("Automatic")}</option>
    {selected === "ask" && <option value="ask">{t("Ask Before Switching")}</option>}
    {models.map(model => <option key={model.id} disabled={!ready(model)} value={model.id}>
      {label(model)}{!ready(model) && " · " + t(stateOf(model))}
    </option>)}
    {showHub && <option value="hub">{t("Manage models")}</option>}
  </select>;
}

function Copy({ text }: { text: string }) {
  const { t } = useLocale();
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 1800);
    return () => window.clearTimeout(timer);
  }, [message]);
  return <button type="button" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setMessage("Copied"); }
    catch (failure) { setMessage(errorText(failure)); }
  }}><Icon name="copy" size={14} />{t(message || "Copy")}</button>;
}

// Render only literal text, headings, emphasis, lists and code. No HTML, links or remote images.
function Markdown({ text }: { text: string }) {
  return <div className="local-markdown">{text.split("\u0060\u0060\u0060").map((block, i) => {
    if (i % 2) {
      const code = block.replace(/^[\w+#.-]*\r?\n/, "");
      return <div className="local-code" key={i}><Copy text={code} /><pre><code>{code}</code></pre></div>;
    }
    return block.split(/\r?\n/).map((line, j) => {
      const content = line.replace(/^#{1,6}\s+/, "").replace(/^\s*[-*]\s+/, "• ");
      return <div dir="auto" key={i + "-" + j} className={/^#{1,6}\s/.test(line) ? "local-heading" : undefined}>
        {content.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/).map((token, k) =>
          token.startsWith("**") && token.endsWith("**") ? <strong key={k}>{token.slice(2, -2)}</strong>
            : token.startsWith("\u0060") && token.endsWith("\u0060") ? <code key={k}>{token.slice(1, -1)}</code> : token)}
      </div>;
    });
  })}</div>;
}

function ChatHistory({ session }: { session: Session }) {
  const { t } = useLocale();
  const [saved, setSaved] = useState<Chat[]>([]);
  const [open, setOpen] = useState(false);
  const { live, switchChat, chat, setError, revision } = session;
  useEffect(() => {
    if (!open) return;
    let active = true;
    void call<Chat[]>("ai.history", { profileId: session.profileId }).then(chats => { if (active) setSaved(chats); },
      failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [open, revision, setError]);
  return <details className="local-history" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Icon name="history" size={16} />{t("Chat history")}</summary>
    {open && <div className="stack">
      {!saved.length && <span className="muted">{t("No saved chats")}</span>}
      {saved.map(entry => <div key={entry.id} className="local-history-row">
        <button type="button" dir="auto" disabled={!!live} aria-pressed={chat.id === entry.id}
          onClick={() => { switchChat(entry); setOpen(false); }}>{entry.turns[0]?.prompt.slice(0, 100)}</button>
        <button type="button" disabled={!!live} onClick={async () => {
          if (!await confirmAction(t("Delete this chat?"), t("Delete chat"), t("Cancel"))) return;
          try {
            setSaved(await call<Chat[]>("ai.deleteChat", { id: entry.id, profileId: session.profileId }));
            if (chat.id === entry.id) switchChat(emptyChat());
          } catch (failure) { setError(errorText(failure)); }
        }}>{t("Delete chat")}</button>
      </div>)}
    </div>}
  </details>;
}

function Composer({ session, showHub }: { session: Session; showHub: () => void }) {
  const { t } = useLocale();
  const { data, chat, live, prompt, setPrompt, switchChat, temporary, image, setImage, setError, editing, setEditing, pending } = session;
  const output = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const attachment = useRef<HTMLInputElement>(null);
  const activeChat = useRef(chat.id);
  useLayoutEffect(() => {
    activeChat.current = chat.id;
    return () => { activeChat.current = ""; };
  }, [chat.id]);
  const follow = useRef(true);
  const models: Artifact[] = data?.models ?? [];
  const selected = data && manual(data) ? models.find(model => model.id === data.settings.selected) : undefined;
  const available = selected ? ready(selected) : models.some(model => ready(model) && isChat(model));
  const canSend = available && data?.settings.enabled && !live && !pending;
  const canSee = (!selected || selected.id === "medium") && ["medium", "medium-projector"].every(id =>
    models.some(model => model.id === id && ready(model)));
  const modelName = (id: string) => models.find(model => model.id === id)?.name ?? id;
  const tasks = [
    ["Summarize", "summary"], ["Explain", "assistant"], ["Rewrite", "writing"], ["Translate", "translation"],
  ];
  const [task, setTask] = useState("assistant");
  useEffect(() => {
    const el = output.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [live, chat]);
  function submit(text: string, index?: number) {
    follow.current = true;
    void session.run({ prompt: text, task, ...(selected && { modelId: selected.id }),
      ...(image && { imageToken: image.token, mode: "fast" }) }, index);
    setTask("assistant");
  }
  return <div className="ai-composer local-ai">
    <div className="ai-toolbar">
      <span><Icon name="ai-core" />{t("Local AI")}</span>
      <div className="form-row">
        <ModelPicker session={session} showHub={showHub} />
        <IconButton label={t("Manage models")} icon="settings" onClick={showHub} />
      </div>
    </div>
    {data && !data.settings.enabled && <div className="inline-callout">
      <span>{t("AI is off")}</span>
      <button type="button" onClick={() => void session.change("ai.settings", { enabled: true })}>{t("Enable AI")}</button>
    </div>}
    {data && !available && <div className="inline-callout">
      <span>{t(models.some(model => model.installed) ? "No compatible model installed" : "No local models installed")}</span>
      <button type="button" onClick={showHub}>{t("Manage models")}</button>
    </div>}
    <div className="form-row local-actions">
      <button type="button" disabled={!!live} onClick={() => switchChat(emptyChat())}><Icon name="plus" size={16} />{t("New chat")}</button>
      <button type="button" disabled={!!live} aria-pressed={temporary} onClick={() => switchChat(emptyChat(), !temporary)}>
        <Icon name="private" size={16} />{t("Temporary chat")}</button>
      {!!chat.turns.length && <button type="button" onClick={() => {
        const text = chat.turns.map(turn => "## " + t("You") + "\n\n" + turn.prompt + "\n\n## " +
          modelName(turn.modelId) + "\n\n" + turn.answer).join("\n\n");
        void session.change("ai.exportChat", { text });
      }}>{t("Export chat")}</button>}
    </div>
    {(live || chat.turns.length > 0) && <div className="local-log" role="log" aria-busy={!!live} ref={output}
      onScroll={event => {
        const el = event.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
      }}>
      {[...chat.turns, ...(live ? [live] : [])].map((turn, i) =>
        <article className="local-turn" key={chat.id + i}>
          <div className="local-prompt" dir="auto">{turn.prompt}</div>
          <h3>{modelName(turn.modelId) || t("Local AI")}</h3>
          {turn === live ? <p dir="auto">{turn.answer || t("Generating…")}</p> : <>
            <Markdown text={turn.answer} />
            <div className="form-row">
              <Copy text={turn.answer} />
              <button type="button" disabled={!!live || !!pending} onClick={() => {
                setPrompt(turn.prompt); setEditing(i); input.current?.focus();
              }}>{t("Edit")}</button>
              {i === chat.turns.length - 1 && <button type="button" disabled={!canSend || !!image || !!prompt}
                onClick={() => submit(turn.prompt, i)}>{t("Regenerate")}</button>}
            </div>
          </>}
        </article>)}
    </div>}
    <form onSubmit={event => {
      event.preventDefault();
      if (canSend) submit(prompt);
    }}>
      <textarea aria-label={t("AI Assistant")} ref={input} rows={3} dir="auto" placeholder={t("AI Assistant")}
        value={prompt} disabled={!!pending} onChange={event => setPrompt(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend && prompt.trim() && prompt.length <= limit) submit(prompt);
          }
        }} />
      {prompt.length > limit && <ErrorLine error={t("Shorten the text to 4,000 characters.")} />}
      {editing !== null && <div className="form-row">
        <span>{t("Edit")} · {editing + 1}</span>
        <button type="button" onClick={() => { setEditing(null); setPrompt(""); session.setPending(null); }}>{t("Cancel")}</button>
      </div>}
      <div className="form-row local-actions">
        <input hidden type="file" accept=".md,.txt,.csv,.json,.log" ref={attachment} onChange={async event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          if (file.size > 256 * 1024) { setError("This file is too large."); return; }
          try {
            const text = await file.text();
            if (activeChat.current !== chat.id) return;
            setPrompt(draft => [draft, text].filter(Boolean).join("\n\n"));
          } catch (failure) { if (activeChat.current === chat.id) setError(errorText(failure)); }
        }} />
        <button type="button" disabled={!!live || !!pending} onClick={() => attachment.current?.click()}>
          <Icon name="plus" size={16} />{t("Add text file")}</button>
        {canSee && !image && <button type="button" disabled={!!live || !!pending} onClick={async () => {
          try {
            const picked = await call<Attachment | null>("ai.pickImage", { profileId: session.profileId });
            if (activeChat.current === chat.id) setImage(picked);
          } catch (failure) { if (activeChat.current === chat.id) setError(errorText(failure)); }
        }}>{t("Choose PNG")}</button>}
        {image && <button type="button" onClick={() => setImage(null)}>{image.name} · {t("Remove image")}</button>}
        <small className="muted">{prompt.length} / {limit}</small>
        {live ? <button type="button" className="primary" onClick={() => void session.stop()}>{t("Stop response")}</button>
          : <button type="submit" className="primary" disabled={!canSend || !prompt.trim() || prompt.length > limit}>{t("Send")}</button>}
      </div>
      <div className="form-row local-tasks">
        {tasks.map(([name, kind]) => <button key={name} className="link-button" type="button"
          disabled={!!live || !!pending} onClick={() => {
            setTask(kind); setPrompt(draft => t(name) + "\n\n" + draft); input.current?.focus();
          }}>{t(name)}</button>)}
      </div>
    </form>
    {pending && <section className="notice" aria-live="polite">
      <p>{t("Switch the local model for this request?")} · {modelName(pending.modelId ?? "")}</p>
      <div className="form-row">
        <button type="button" className="primary" onClick={() => void session.run(pending)}>{t("Continue")}</button>
        <button type="button" onClick={() => session.setPending(null)}>{t("Cancel")}</button>
      </div>
    </section>}
    <ErrorLine error={session.error ? t(session.error) : ""} />
    <ChatHistory session={session} />
  </div>;
}

export function LocalAiComposer({ openPanel }: { openPanel: (panel: Panel) => void }) {
  const session = useLocalAi();
  const { t } = useLocale();
  if (!session) return <p className="notice">{t("Use a regular window.")}</p>;
  return <Composer key={session.profileId} session={session} showHub={() => openPanel("local-models")} />;
}

function importing(progress?: ModelImportProgress) {
  return !!progress && progress.phase !== "complete" && progress.phase !== "existing";
}

function ImportProgress({ progress, models }: { progress: ModelImportProgress; models: Artifact[] }) {
  const { t, locale } = useLocale();
  const phases = { reading: "Checking selected GGUF", copying: "Copying into this profile",
    checking: "Checking the copied file", verifying: "Verifying installed model",
    complete: "Model imported and verified", existing: "Already installed and verified" };
  const step = Object.keys(phases).indexOf(progress.phase);
  const ratio = importing(progress) ? (step + progress.bytes / progress.total) / 4 : 1;
  const model = models.find(entry => entry.id === progress.modelId);
  return <div className="gguf-progress settings-card" role="status" data-phase={progress.phase}>
    <div><strong>{t(phases[progress.phase])}</strong><span>{Math.floor(ratio * 100)}%</span></div>
    <span>{model ? label(model) : progress.filename} · {byteLabel(progress.total, locale)}</span>
    <progress aria-label={t(phases[progress.phase])} value={ratio} max={1} />
    {importing(progress) && <span className="muted">{t("Keep Sapifortis open until verification finishes.")}</span>}
  </div>;
}

type Hardware = { cpuAvailable: boolean; freeBytes: number; vulkan?: { name: string; freeBytes: number } };
function HardwareCheck({ session }: { session: Session }) {
  const { t, locale } = useLocale();
  const [result, setResult] = useState<Hardware>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setError(""); setWorking(true); setResult(undefined);
    try { setResult(await call<Hardware>("ai.hardware", { profileId: session.profileId })); }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }
  return <div className="form-row">
    <button type="button" disabled={working || !!session.live} onClick={() => void check()}>
      {t(working ? "Checking…" : "Check hardware")}</button>
    {result && <span role="status">
      CPU {result.cpuAvailable ? "✓" : t("Unavailable")} · {t("Available memory")} · RAM {byteLabel(result.freeBytes, locale)}
      {" · "}{result.vulkan ? result.vulkan.name + " · VRAM " + byteLabel(result.vulkan.freeBytes, locale) : t("Vulkan unavailable")}
    </span>}
    <ErrorLine error={error && t(error)} />
  </div>;
}

function ModelRow({ session, model, open }: { session: Session; model: Artifact; open: (url: string) => void }) {
  const { t, locale } = useLocale();
  const [review, setReview] = useState(false);
  const { data, change } = session;
  const status = stateOf(model);
  const installed = model.installed || ready(model);
  const selected = data && manual(data) && data.settings.selected === model.id;
  const processing = ["installing", "verifying", "loading", "downloading"].includes(status);
  const publisher = webUrl(model.publisherUrl);
  const runtime = typeof data?.runtime === "object" ? data.runtime : undefined;
  function act(action: string) { void change(action, { id: model.id }); }
  return <article className="item-row model-row" data-model-id={model.id}>
    <div>
      <h3>{label(model)}</h3>
      <p className="muted">{t(status)}{model.bytes !== undefined && " · " + byteLabel(model.bytes, locale)}</p>
      <p dir="ltr" className="raw-url">{model.filename}</p>
      {model.repository && <small dir="ltr">{model.repository}</small>}
      {model.license && <small dir="ltr">{model.license}</small>}
      <div className="local-spec">
        {model.context && <small>{t("Context")} · {model.context}</small>}
        {model.requiredBytes && <small className={runtime?.freeBytes && runtime.freeBytes < model.requiredBytes ? "low-memory" : ""}>
          {t("Estimated memory")} · RAM / VRAM {isChat(model) ? "" : "+"}{byteLabel(model.requiredBytes, locale)}</small>}
        {model.thinking && <small>{t("Thinking")}</small>}
        {model.projector && <small>{t("Attach PNG images with Medium AI and its projector.")}</small>}
      </div>
      {model.reason && <p className="notice">{t(model.reason)}</p>}
      {processing && <progress aria-label={t("Download progress")} max={model.bytes}
        value={status === "downloading" ? model.receivedBytes : undefined} />}
    </div>
    <div className="form-row">
      {installed && !processing && <>
        {isChat(model) && <button type="button" className={selected ? "primary" : ""} disabled={!ready(model) || !!session.live || !!session.image}
          aria-pressed={selected} onClick={() => void change("ai.settings", { selected: model.id, routing: "manual",
            mode: model.thinking ? data?.settings.mode ?? "fast" : "fast" })}>{t(selected ? "Selected" : "Use this model")}</button>}
        <button type="button" disabled={!!session.live} onClick={() => act("ai.verify")}>{t("Verify")}</button>
        <button type="button" disabled={!!session.live} onClick={() => act("ai.remove")}>{t("Remove")}</button>
      </>}
      {status === "downloading" && <button type="button" onClick={() => act("ai.pause")}>{t("Pause")}</button>}
      {status === "paused" && <button type="button" onClick={() => act("ai.resume")}>{t("Resume")}</button>}
      {["downloading", "paused"].includes(status) && <button type="button" onClick={() => act("ai.cancel")}>{t("Cancel")}</button>}
      {!installed && !processing && status !== "paused" && <>
        {model.repository && <button type="button" disabled={["unavailable", "incompatible"].includes(status)}
          onClick={() => setReview(true)}>{t("Review and download")}</button>}
        <button type="button" disabled={importing(data?.localImport)} onClick={() => act("ai.import")}>{t("Import GGUF")}</button>
      </>}
    </div>
    {review && !installed && !processing && <section className="settings-card permission-review">
      <h3>{t("Model terms")} · {label(model)}</h3>
      <p>{model.license}</p>
      {publisher && <button type="button" onClick={() => open(publisher)}>{t("Publisher")}</button>}
      <p>{t("Do you accept the model terms and want to download it?")}</p>
      <div className="form-row">
        <button type="button" className="primary" onClick={() => { setReview(false); act("ai.download"); }}>{t("Download")}</button>
        <button type="button" onClick={() => setReview(false)}>{t("Cancel")}</button>
      </div>
    </section>}
  </article>;
}

export function ModelHub({ open }: { open: (url: string) => void }) {
  const session = useLocalAi();
  const { t, locale } = useLocale();
  if (!session) return <p className="notice">{t("Use a regular window.")}</p>;
  const { data, change } = session;
  if (!data) return <p className="notice">{t(session.error || "Checking…")}</p>;
  const { settings, localImport } = data;
  const runtime = typeof data.runtime === "object" ? data.runtime : undefined;
  const models: Artifact[] = data.models;
  const canThink = models.some(model => ready(model) && model.thinking && (!manual(data) || settings.selected === model.id));
  const update = (values: Record<string, unknown>) => void change("ai.settings", values);
  return <div className="stack local-models" key={session.profileId}>
    <section className="settings-card stack">
      <h2>{t("Local AI")}</h2>
      <label className="check"><input type="checkbox" checked={settings.enabled}
        onChange={event => update({ enabled: event.currentTarget.checked })} />{t("Enable AI")}</label>
      <p className="muted">{t("Sapifortis runs installed models locally. No AI service receives your prompts.")}</p>
      <div className="paired">
        <Field label={t("Model routing")}><ModelPicker session={session} /></Field>
        <Field label={t("Generation mode")}><select disabled={!!session.live} value={settings.mode ?? "fast"}
          onChange={event => update({ mode: event.currentTarget.value })}>
          <option value="fast">{t("Fast")}</option><option disabled={!canThink} value="thinking">{t("Thinking")}</option>
        </select></Field>
        <Field label={t("Inference device")}><select disabled={!!session.live} value={settings.device ?? "cpu"}
          onChange={event => update({ device: event.currentTarget.value })}>
          <option value="cpu">CPU</option>
          <option value="vulkan" disabled={!runtime?.vulkanAvailable}>
            {runtime?.vulkanAvailable ? "Vulkan" : t("Vulkan unavailable")}</option>
        </select></Field>
        <Field label={t("AI response language")}><select value={settings.language === "en" ? "en-US" : settings.language ?? "auto"}
          onChange={event => update({ language: event.currentTarget.value })}>
          <option value="auto">{t("Automatic")}</option>
          {coreLocales.map(code => <option key={code} value={code}>{localeLabels[code]}</option>)}
        </select></Field>
      </div>
      <div className="form-row">
        <button type="button" disabled={!!session.live || !!session.image} aria-pressed={settings.routing === "automatic"}
          onClick={() => update({ routing: "automatic" })}>{t("Use automatic model selection")}</button>
        <button type="button" disabled={!!session.live || !!session.image} aria-pressed={settings.routing === "ask"}
          onClick={() => update({ routing: "ask" })}>{t("Ask Before Switching")}</button>
        <button type="button" disabled={!!session.live} onClick={() => void change("ai.unload", {})}>{t("Unload model")}</button>
      </div>
      {runtime?.backend && <p className="muted">{t("Active inference backend")} · {runtime.backend} {runtime.deviceName}</p>}
      <HardwareCheck session={session} />
      {runtime?.reason && <p className="notice">{t(runtime.reason)}</p>}
    </section>
    <ErrorLine error={session.error ? t(session.error) : ""} />
    <h2>{t("Local Models")}</h2>
    {models.map(model => <ModelRow key={model.id} model={model} open={open} session={session} />)}
    <ModelCatalog open={open} change={change} busy={importing(localImport)} />
    {localImport && <ImportProgress progress={localImport} models={models} />}
  </div>;
}

interface CatalogHit { id: string; repository: string; publisher: string; name: string; url: string }

function ModelCatalog({ open, change, busy }: { open: (url: string) => void; change: Action; busy: boolean }) {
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
    <p className="muted">{t("Search sends the model query to Hugging Face. Compatibility depends on the exact file.")}</p>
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
        <button type="button" disabled={busy} onClick={() => { void change("ai.import", {}); }}>{t("Import local GGUF")}</button></div>
    </form>
    <ErrorLine error={error ? t(error) : ""} />
  </details>;
}
