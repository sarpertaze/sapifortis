import { useLayoutEffect, useRef, useState } from "react";
import { call, type ReaderContent } from "./api";
import { webUrl } from "./logic";
import { useLocale } from "./ui";

export function Reader({ content, close }: { content: ReaderContent | null; close: () => void }) {
  const { t } = useLocale();
  if (!content) return <p role="status">{t("No readable article was found.")}</p>;
  return <Article key={content.continuation ?? content.url} content={content} close={close} />;
}

function Article({ content, close }: { content: ReaderContent; close: () => void }) {
  const { t } = useLocale();
  const [parts, setParts] = useState([content.text ?? ""]);
  const [cursor, setCursor] = useState(content.continuation);
  const [limited, setLimited] = useState(content.limited);
  const [loading, setLoading] = useState(false);
  const [changed, setChanged] = useState(false);
  const last = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (parts.length < 2 || !last.current) return;
    last.current.focus({ preventScroll: true });
    last.current.scrollIntoView({ block: "start" });
  }, [parts]);

  async function loadMore() {
    if (!cursor || loading) return;
    setLoading(true);
    try {
      const part = await call("browser.reader", { continuation: cursor });
      if (!part || part.url !== content.url) throw new Error("The page changed. Reopen Reader to continue.");
      const text = part.text;
      if (text) setParts((previous) => [...previous, text]);
      setCursor(part.continuation);
      setLimited(part.limited);
    } catch {
      setChanged(true);
      setCursor(undefined);
    } finally { setLoading(false); }
  }

  return <article className="reader-article">
    <h2 dir="auto">{content.title}</h2>
    {content.byline && <p dir="auto">{content.byline}</p>}
    {webUrl(content.url) && <button type="button" className="link-button reader-source"
      title={t("Return to the original page")} onClick={close}><bdi dir="ltr">{content.url}</bdi></button>}
    <div dir="auto" className="reader-content stack">
      {parts.map((part, index) => part && <div key={index} tabIndex={-1}
        ref={index === parts.length - 1 ? last : undefined}>{part}</div>)}
    </div>
    {cursor && <div className="inline-callout">
      <p role="status">{t("Part of the article is shown.")}</p>
      <button type="button" className="primary reader-more" disabled={loading} onClick={() => { void loadMore(); }}>
        {t(loading ? "Loading…" : "Load more")}
      </button>
    </div>}
    {(limited || changed) && <p className="notice" role="alert">{t(changed
      ? "The page changed. Reopen Reader to continue." : "Reader reached its limit. Continue on the original page.")}</p>}
    {!cursor && <button type="button" className="link-button reader-source" onClick={close}>{t("Return to the original page")}</button>}
  </article>;
}
