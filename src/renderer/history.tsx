import { Disclosure } from "./disclosure";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call, receive, type BrowserState, type Visit } from "./api";
import { searchText as normalize, webUrl } from "./logic";
import { ErrorLine, errorText, Icon, IconButton, useLocale } from "./ui";
import "./history.css";

type Mode = "quick" | "full" | "settings";
type View = { query: string; closed: boolean };
type Props = {
  mode: Mode;
  scopedProfile?: string;
  recentlyClosed?: BrowserState["recentlyClosed"];
  close?: () => void;
  fullPage?: (view: View) => void;
  initialView?: View;
  open: (url: string) => void;
  restore?: (id: string) => Promise<void>;
};

const pageSize = 100;
const idOf = ({ url, visitedAt }: Visit) => JSON.stringify([url, visitedAt]);

function hostFor(value: string) {
  const safe = webUrl(value);
  return safe ? new URL(safe).host : value;
}

export function History({ mode, scopedProfile, recentlyClosed = [], close, fullPage, initialView, open, restore }: Props) {
  const { locale, t } = useLocale();
  const [visits, setVisits] = useState<Visit[]>();
  const [query, setQuery] = useState(initialView?.query ?? "");
  const [limit, setLimit] = useState(pageSize);
  const [closed, setClosed] = useState(initialView?.closed ?? false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLElement>(null);
  const quick = mode === "quick";
  const refresh = useCallback(() => {
    const current = ++revision.current;
    return call("library.history", { limit: 5000 }).then(rows => {
      if (current !== revision.current) return;
      setVisits(rows);
      setChosen(previous => new Set(rows.filter(row => previous.has(idOf(row))).map(idOf)));
      setError("");
    }, (failure: unknown) => {
      if (current === revision.current) setError(errorText(failure));
    });
  }, []);
  useEffect(() => {
    setVisits(undefined);
    setChosen(new Set());
    void refresh();
    const release = receive("library.historyChanged", () => { void refresh(); });
    return () => { ++revision.current; release(); };
  }, [scopedProfile, refresh]);

  useEffect(() => {
    if (mode !== "settings") search.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (!quick || !close) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !surface.current?.contains(event.target) && !event.target.closest(".history-toolbar")) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [quick, close]);

  const { groups, shown, total } = useMemo(() => {
    const terms = normalize(query, locale).split(/\s+/u).filter(Boolean);
    const filtered = (visits ?? []).filter(visit => {
      if (!terms.length) return true;
      const text = normalize(`${visit.title} ${visit.url}`, locale);
      return terms.every(term => text.includes(term));
    });
    const rows = filtered.slice(0, limit);
    const days = new Map<number, Visit[]>();
    for (const visit of rows) {
      const day = new Date(visit.visitedAt);
      const start = day.setHours(0, 0, 0, 0);
      const entries = days.get(start) ?? [];
      entries.push(visit);
      days.set(start, entries);
    }
    return { groups: [...days], shown: rows, total: filtered.length };
  }, [visits, limit, query, locale]);
  const displayDate = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
  const displayTime = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dayLabel = (stamp: number) => stamp === +today ? t("Today") : stamp === +yesterday ? t("Yesterday") : displayDate.format(stamp);

  function mark(rows: Visit[], add: boolean) {
    setChosen(previous => {
      const next = new Set(previous);
      for (const row of rows) {
        if (add) next.add(idOf(row));
        else next.delete(idOf(row));
      }
      return next;
    });
  }

  async function remove(rows: Visit[]) {
    if (!rows.length || busy) return;
    setBusy(true); setError("");
    try {
      await call("library.removeHistory", { entries: rows.map(({ url, visitedAt }) => ({ url, visitedAt })) });
      await refresh();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  async function clear() {
    setBusy(true); setError("");
    try { await call("library.clearHistory"); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  const closedMatches = recentlyClosed.filter(row =>
    normalize(`${row.title} ${row.url}`, locale).includes(normalize(query, locale)));
  const selectedCount = chosen.size;
  return <section ref={surface} className={`history-view history-${mode}`} aria-label={t("History")} id={quick ? "history-popup" : undefined}>
    <div className="history-heading">
      {mode === "settings" ? null : <><Icon name="history" /><h1>{t("History")}</h1></>}
      {fullPage && <button type="button" className="history-open-full" onClick={() => fullPage({ query, closed })}>{t("Open history page")}</button>}
      {close && <IconButton icon="close" label={t("Close history")} onClick={close} />}
    </div>
    <div className="history-controls">
      <label className="history-search">
        <Icon name="search" />
        <input type="search" ref={search} aria-label={t("Search history")} placeholder={t("Search history")}
          value={query} onChange={(event) => { setQuery(event.currentTarget.value); setLimit(pageSize); setChosen(new Set()); }} />
      </label>
      {restore && <div className="history-views" role="group" aria-label={t("History views")}>
        <button type="button" aria-pressed={!closed} onClick={() => setClosed(false)}>{t("All history")}</button>
        <button type="button" aria-pressed={closed} onClick={() => setClosed(true)}>{t("Recently closed")}</button>
      </div>}
      {!closed && !quick && <div className="history-actions">
        <label className="check"><input type="checkbox" disabled={!shown.length || busy}
          checked={shown.length > 0 && shown.every(row => chosen.has(idOf(row)))}
          onChange={(event) => mark(shown, event.currentTarget.checked)} />{t("Select visible history")}</label>
        {selectedCount > 0 && <button type="button" disabled={busy} onClick={() => { void remove((visits ?? []).filter(row => chosen.has(idOf(row)))); }}>
          {t("Delete selected ({count})", { count: selectedCount })}
        </button>}
        <button type="button" className="history-clear" disabled={!visits?.length || busy} onClick={() => { void clear(); }}>
          {t("Clear history")}
        </button>
      </div>}
      <ErrorLine error={error ? t(error) : ""} />
    </div>
    <div className="history-scroll">
      {closed ? <>
        {!closedMatches.length && <p className="history-empty">{t("No recently closed tabs")}</p>}
        <ul className="history-rows">
          {closedMatches.map(row => <li key={row.id} className="history-row">
            <button type="button" title={row.url} className="history-link" disabled={busy} onClick={() => {
              setBusy(true); setError("");
              void restore?.(row.id).then(() => close?.(), failure => setError(errorText(failure))).finally(() => setBusy(false));
            }}><Icon name="tabs" /><span className="history-title" dir="auto">{row.title || hostFor(row.url)}</span>
              <span className="history-domain" dir="ltr">{hostFor(row.url)}</span></button>
          </li>)}
        </ul>
      </> : <>
        {!visits && !error && <p className="history-empty" role="status">{t("Loading…")}</p>}
        {visits && !shown.length && <p className="history-empty">{t(query ? "No matching items" : "No browsing history")}</p>}
        {groups.map(([day, rows]) => <Disclosure className="history-day" key={day + (query ? "-filtered" : "")} title={dayLabel(day)} count={rows.length}>
          <ul className="history-rows">
            {rows.map(row => <li key={idOf(row)} className="history-row" data-selected={chosen.has(idOf(row))}>
              {!quick && <input type="checkbox" checked={chosen.has(idOf(row))} disabled={busy}
                aria-label={t("Select history entry: {title}", { title: row.title || hostFor(row.url) })}
                onChange={(event) => mark([row], event.currentTarget.checked)} />}
              <button type="button" className="history-link" onClick={() => open(row.url)} title={row.url}>
                <Icon name="history" /><span className="history-title" dir="auto">{row.title || hostFor(row.url)}</span>
                <span className="history-domain" dir="ltr">{hostFor(row.url)}</span>
              </button>
              <time dateTime={new Date(row.visitedAt).toISOString()}>{displayTime.format(new Date(row.visitedAt))}</time>
              <IconButton icon="close" label={t("Remove from history")} disabled={busy} onClick={() => { void remove([row]); }} />
            </li>)}
          </ul>
        </Disclosure>)}
        {shown.length < total && <button type="button" className="history-more" onClick={() => setLimit(limit + pageSize)}>
          {t("Show more history")}
        </button>}
      </>}
    </div>
  </section>;
}
