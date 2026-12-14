import { useEffect, useState } from "react";
import { call, receive } from "./api";
import { webUrl } from "./logic";

export function useBookmarked(url: string, profileId?: string): boolean {
  const [saved, setSaved] = useState<{ url: string; profileId: string }>();
  useEffect(() => {
    setSaved(undefined);
    if (!profileId || !webUrl(url)) return;
    let version = 0;
    const refresh = () => {
      const request = ++version;
      void call("library.hasBookmark", { url }).then(present => {
        if (request === version) setSaved(present ? { url, profileId } : undefined);
      }, () => { if (request === version) setSaved(undefined); });
    };
    const stop = receive("library.state", refresh);
    refresh();
    return () => { version++; stop(); };
  }, [url, profileId]);
  return !!saved && saved.url === url && saved.profileId === profileId;
}
