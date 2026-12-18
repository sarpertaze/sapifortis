import { createContext, useContext, useEffect, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { call, receive } from "./api";
import type { BridgeChannel } from "../shared/bridge";
import type { Translate } from "./logic";

export const LocaleContext = createContext<{ locale: string; t: Translate }>({ locale: "en-US", t: (key) => key });
export const useLocale = () => useContext(LocaleContext);
export const WindowVisibleContext = createContext(true);
export const useWindowVisible = () => useContext(WindowVisibleContext);

export type IconName = "eye" | "eye-off" | "copy" | "ai-core" | "back" | "bookmark" | "close" | "devtools" | "download" |
  "extensions" | "forward" | "history" | "languages" | "memory" | "model-hub" | "molecule" |
  "more" | "new-tab" | "new-window" | "orbital" | "pdf" | "plus" | "private" | "reader" |
  "reload" | "search" | "settings" | "shield" | "sidebar" | "tabs" | "terminal" | "theme" | "workspace";

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <span className="icon" aria-hidden="true" style={{
    "--icon": `url(/assets/icons/${name}.svg)`, "--icon-size": `${size}px`,
  } as CSSProperties} />;
}

export function IconButton({ icon, label, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName; label: string;
}) {
  return <button type="button" {...props} className={`icon-button ${props.className ?? ""}`} aria-label={label} title={label}>
    <Icon name={icon} />{children}
  </button>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function ErrorLine({ error }: { error: string | null | undefined }) {
  return error ? <p className="notice error" role="alert">{error}</p> : null;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : String(error);
}

export function useData<T>(action: string, initial: T, refreshMs?: number, channel?: BridgeChannel) {
  const visible = useWindowVisible();
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  async function refresh() {
    setData(await call<T>(action));
    setError("");
  }
  useEffect(() => {
    let current = true;
    const update = () => {
      void call<T>(action).then(
        (value) => { if (current) { setData(value); setError(""); } },
        (failure: unknown) => { if (current) setError(errorText(failure)); },
      );
    };
    update();
    const timer = refreshMs && visible ? window.setInterval(update, refreshMs) : undefined;
    let scheduled: number | undefined;
    const unsubscribe = channel && receive(channel, () => {
      if (scheduled === undefined) scheduled = window.setTimeout(() => { scheduled = undefined; update(); }, 200);
    });
    return () => {
      current = false;
      window.clearInterval(timer);
      window.clearTimeout(scheduled);
      unsubscribe?.();
    };
  }, [action, refreshMs, visible, channel]);
  return { data, refresh, error, setData, setError };
}
