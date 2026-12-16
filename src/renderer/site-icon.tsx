import { memo, useState, type CSSProperties } from "react";
import { webUrl } from "./logic";
import { Icon } from "./ui";

export const TabIcon = memo(function TabIcon({ url, favicon }: { url: string; favicon?: string }) {
  const [failed, setFailed] = useState<string>();
  if (favicon && favicon !== failed && /^data:image\/(?:png|jpeg|webp|x-icon);base64,[A-Za-z0-9+/=]{1,24576}$/.test(favicon)) {
    return <img className="favicon" alt="" src={favicon} onError={() => setFailed(favicon)} />;
  }
  // Generate a recognizable fallback locally, without fetching site assets from the trusted shell.
  const host = webUrl(url) && new URL(url).hostname.replace(/^www\./, "");
  if (!host) return <Icon name="molecule" />;
  let hue = 0;
  for (const ch of host) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return <span className="favicon favicon-letter" aria-hidden="true" data-initial={host[0].toUpperCase()}
    style={{ "--site-hue": hue } as CSSProperties} />;
});
