import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentState } from "../shared/agent";
import { call, receive } from "./api";
import { Disclosure } from "./disclosure";
import { ErrorLine, useLocale } from "./ui";
import "./agent-control.css";

type Action = "state" | "enable" | "disable" | "pause" | "resume" | "stop" | "revoke" | "clear" | "export" | "decide" | "forget";
type Decision = "deny" | "once" | "session" | "remember";
type Control = {
  profile: string;
  state?: AgentState;
  failed: boolean;
  send: (action: Action, requestId?: string, decision?: Decision) => void;
};
const Agent = createContext<Control | null>(null);

export function AgentProvider({ available, profile, children }: { available: boolean; profile: string; children: ReactNode }) {
  const [state, setState] = useState<AgentState>();
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const send = useCallback(async (action: Action, requestId?: string, decision?: Decision) => {
    const current = ++revision.current;
    try {
      const next = await call<AgentState>("agent.control", action === "decide" ? { action, requestId, decision }
        : action === "forget" ? { action, requestId } : { action });
      // A pushed request or a stop must supersede an older in-flight response.
      if (current !== revision.current) return;
      if (typeof next?.enabled !== "boolean") throw Error();
      setState(next);
      setFailed(false);
    } catch {
      if (current === revision.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!available) return;
    const unsubscribe = receive<AgentState>("agent.state", next => {
      revision.current++;
      setState(next);
      setFailed(false);
    });
    void send("state");
    return () => { revision.current++; unsubscribe(); setState(undefined); };
  }, [available, send]);
  return <Agent.Provider value={available ? { profile, state, failed, send } : null}>{children}</Agent.Provider>;
}

function Mark({ size }: { size: 24 | 48 }) {
  return <img alt="Sapifortis" width={size} height={size} src={`/assets/branding/sapifortis-icon-${size}.png`}
    srcSet={size === 24 ? "/assets/branding/sapifortis-icon-48.png 2x" : "/assets/branding/sapifortis-icon-128.png 2.667x"} />;
}

const scopes: Record<string, string> = {
  connect: "Pair a local client", tabs: "Manage tabs", navigate: "Navigate", read: "Read page content",
  click: "Click on the page", type: "Enter text", select: "Select an option", scroll: "Scroll the page",
  bookmarks: "Read bookmarks", saveBookmark: "Save a bookmark", history: "Read history", downloads: "Read downloads",
  widgets: "Read widgets", editWidgets: "Change widgets", notes: "Append to Quick notes", appearance: "Change appearance",
  close: "Close a tab", windows: "Manage windows",
  bilgeulak: "Use Sapifortis Bilgeulak",
};
const decisions = { deny: "Deny", once: "Only this time", session: "Always allow this session", remember: "Remember for this scope" };
const revokeHint = "To revoke access, open Settings → AI & Integrations → Agent permissions.";
const stopHint = "Stopping ends the connection. Completed actions remain in effect.";
const failedHint = "Agent Control is unavailable. Refresh the connection status.";

function Approval({ request, control }: { request: NonNullable<AgentState["request"]>; control: Control }) {
  const { t } = useLocale();
  const pairing = request.scope === "connect";
  const choices: Decision[] = ["deny"];
  if (Object.hasOwn(scopes, request.scope) && !control.failed) {
    choices.push("once");
    if (pairing || request.remember) choices.push("session");
    if (!pairing && request.remember) choices.push("remember");
  }
  return <div className="agent-request" data-agent-scope={request.scope} role="region" aria-label={t("Permission request")}>
    <div role="alert">
      <strong>{t("Permission request")} · {Object.hasOwn(scopes, request.scope) ? t(scopes[request.scope]) : t("Unsupported request")}</strong>
      <p><bdi>{request.client}</bdi> · {t("Profile")} <bdi>{control.profile}</bdi> · <bdi dir="ltr">{request.origin || "Sapifortis"}</bdi></p>
      <p><bdi>{request.detail}</bdi></p>
      {pairing && <p>{t("Session access applies only to the same running launcher. Site access requires separate permission.")}</p>}
      <p>{t(revokeHint)}</p>
    </div>
    <div className="agent-actions">
      {choices.map(choice => <button key={choice} type="button" data-agent-decision={choice}
        onClick={() => control.send("decide", request.id, choice)}>
        {t(decisions[choice])}
      </button>)}
    </div>
  </div>;
}

function status(state: AgentState) {
  return state.paused ? "Agent paused" : state.connected ? "Connected" : state.enabled ? "Waiting for a client" : "Disabled";
}

export function useAgentBarVisible() {
  const state = useContext(Agent)?.state;
  return Boolean(state && (state.enabled || state.connected || state.request));
}

export function AgentBar({ openBilgeulak }: { openBilgeulak?: () => void } = {}) {
  const control = useContext(Agent);
  const { t } = useLocale();
  const state = control?.state;
  const visible = useAgentBarVisible();
  if (!control || !state || !visible) return null;
  const { request, paused } = state;
  const toggle = paused ? "resume" : "pause";
  return <section id="agent-bar" className="agent-bar" aria-label={t("Agent Control")} onKeyDown={event => {
    if (event.key !== "Tab") return;
    const dialog = document.querySelector('[role="dialog"][aria-owns="agent-bar"]');
    if (!dialog) return;
    const buttons = event.currentTarget.querySelectorAll("button:not(:disabled)");
    if (event.target !== buttons[event.shiftKey ? 0 : buttons.length - 1]) return;
    const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"],summary')]
      .filter(item => item.getClientRects().length > 0);
    event.preventDefault();
    controls.at(event.shiftKey ? -1 : 0)?.focus();
  }}>
    <div className="agent-summary">
      <Mark size={24} />
      <div role="status">
        <strong>{t(request ? "Permission request" : status(state))}</strong>
        {[request?.client || state.client, !request && state.origin, !request && state.operation, state.error].map((value, index) =>
          value && <span key={index}> · <bdi dir="ltr">{value}</bdi></span>)}
        {control.failed && <span> · {t(failedHint)}</span>}
      </div>
      {openBilgeulak && !request && !state.operation && <button type="button" data-agent-action="bilgeulak-settings"
        title={t("Sapifortis Bilgeulak settings")} onClick={openBilgeulak}>{t("Bilgeulak access")}</button>}
      <button type="button" data-agent-action={toggle} onClick={() => control.send(toggle)}>{t(paused ? "Resume" : "Pause")}</button>
      <button type="button" className="danger" data-agent-action="stop" title={t(stopHint)}
        onClick={() => control.send("stop")}>{t("Stop")}</button>
    </div>
    {request && <Approval key={request.id} request={request} control={control} />}
  </section>;
}

export function AgentSettings() {
  const control = useContext(Agent);
  const { t } = useLocale();
  if (!control) return <p>{t("The requested panel is unavailable in a private window.")}</p>;
  const { state, send, failed, profile } = control;
  const button = (action: Action, label: string) =>
    <button type="button" data-agent-action={action} onClick={() => send(action)}>{t(label)}</button>;
  const list = (items: string[]) => items.length
    ? <ul>{items.map((line, index) => <li key={index}><bdi>{line}</bdi></li>)}</ul> : <p>{t("No entries")}</p>;
  const grants = (sites: boolean) => {
    const rules = state?.rules?.filter(rule => Boolean(rule.origin) === sites);
    if (!rules) return list((state?.grants ?? []).filter(value => value.includes(" ") === sites));
    if (!rules.length) return <p>{t("No entries")}</p>;
    return <ul className="agent-rules">{rules.map(rule => {
      const scope = Object.hasOwn(scopes, rule.scope) ? t(scopes[rule.scope]) : rule.scope;
      return <li key={rule.id}>
        <div>
          <strong>{scope}</strong> · <bdi>{rule.client}</bdi>
          {rule.origin && <p><bdi dir="ltr">{rule.origin}</bdi></p>}
          <p>{t(rule.duration === "session" ? "This session" : "Remembered for this scope")}</p>
        </div>
        <button type="button" data-agent-action="forget" data-agent-scope={rule.scope}
          aria-label={[t("Ask every time"), scope, rule.client, rule.origin].filter(Boolean).join(" · ")}
          onClick={() => send("forget", rule.id)}>{t("Ask every time")}</button>
      </li>;
    })}</ul>;
  };
  return <div className="agent-settings stack">
    <div className="agent-brand">
      <Mark size={48} />
      <div><strong>{t("Agent Control")}</strong><p>{t("Profile")} <bdi>{profile}</bdi></p></div>
    </div>
    <ErrorLine error={failed ? t(failedHint) : state?.error} />
    <Disclosure sectionId="agent-apps" level={3} title={t("Connected applications")} className="settings-card">
      <p>{t("Enable local access, then connect from your MCP client and approve pairing here. Sidebar permissions stay separate.")}</p>
      {state && <p role="status">{t(status(state))} <bdi>{state.client}</bdi></p>}
      <div className="agent-actions">
        {state && (state.enabled ? button("disable", "Disable local access") : button("enable", "Enable local access"))}
        {button("state", "Refresh status")}
      </div>
    </Disclosure>
    {state && <>
      <Disclosure sectionId="agent-permissions" level={3} title={t("Agent permissions")} className="settings-card" initial={false}>
        {grants(false)}
        {button("revoke", "Disconnect and revoke all agent permissions")}
      </Disclosure>
      <Disclosure sectionId="agent-sites" level={3} title={t("Site exceptions")} className="settings-card" initial={false}>
        {grants(true)}
        <p>{t(revokeHint)}</p>
      </Disclosure>
      <Disclosure sectionId="agent-activity" level={3} title={t("Agent activity")} className="settings-card" initial={false}>
        {list(state.activity)}
        {button("clear", "Clear agent activity")}
      </Disclosure>
      <Disclosure sectionId="agent-diagnostics" level={3} title={t("Diagnostics")} className="settings-card" initial={false}>
        {button("export", "Export diagnostics")}
      </Disclosure>
      <Disclosure sectionId="agent-recovery" level={3} title={t("Recovery")} className="settings-card" initial={false}>
        <p>{t(stopHint)}</p>
        <p>{t("If the client cannot connect, disable local access, enable it again and request a new pairing.")}</p>
      </Disclosure>
    </>}
  </div>;
}
