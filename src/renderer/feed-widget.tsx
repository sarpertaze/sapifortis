import { useContext, useEffect, useState } from "react";
import { matchingIndexes, indexName, type Feed, type Reading, type WidgetOption, type Period } from "../shared/widgets";
import { call } from "./api";
import { useLocale, useWindowVisible } from "./ui";
import { SectionVisible } from "./disclosure";
import "./feed-widget.css";

type FeedReading = Extract<Reading, {kind: Feed}>;

function condition(code: number) {
  if (code === 0) return ["\u2600", "Clear sky"];
  if (code <= 2) return ["\u26c5", "Partly cloudy"];
  if (code === 3) return ["\u2601", "Overcast"];
  if (code <= 48) return ["\u224b", "Fog"];
  if (code >= 95) return ["\u26a1", "Thunderstorm"];
  if ((code >= 71 && code <= 77) || code >= 85) return ["\u2744", "Snow"];
  return ["\u2602", "Rain"];
}

function Quote({ data }: { data: Extract<Reading, { kind: "market" }> }) {
  const { locale } = useLocale();
  const [cursor, setCursor] = useState<number>();
  const points = data.trend;
  const prices = points.map(p => p.price);
  const low = Math.min(...prices), high = Math.max(...prices);
  const x = (i: number) => 2 + i * 296 / (points.length - 1);
  const y = (price: number) => low === high ? 32 : 60 - (price - low) / (high - low) * 56;
  const point = cursor === undefined ? undefined : points[cursor];
  const format = (n: number) => n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 5 : 2 });
  return <div className="feed-quote" data-gain={data.percent >= 0}>
    <strong>{data.label}</strong>
    {data.name && <small>{data.name}</small>}
    <div className="feed-price" dir="ltr">{format(data.price)} {data.currency}
      <b>{(data.percent / 100).toLocaleString(locale, { style: "percent", signDisplay: "always", minimumFractionDigits: 2 })}</b>
    </div>
    {points.length > 1 && <>
      <svg viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label={data.label}
        onPointerLeave={() => setCursor(undefined)} onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          setCursor(Math.round((event.clientX - box.left) / box.width * (points.length - 1)));
        }}>
        <path d="M2 32H298" stroke="var(--line)" strokeDasharray="3 5" />
        <polyline fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round"
          points={points.map((p,i) => x(i) + "," + y(p.price)).join(" ")} />
        {point && <circle cx={x(cursor!)} cy={y(point.price)} r={4} fill="currentColor" />}
      </svg>
      <small dir="ltr">{point ? new Date(point.time).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) +
        " \u00b7 " + format(point.price) : format(low) + " \u2013 " + format(high)}</small>
    </>}
  </div>;
}

function Weather({ data }: { data: Extract<Reading, { kind: "weather" }> }) {
  const { t, locale } = useLocale();
  const [icon, label] = condition(data.code);
  return <>
    <strong>{data.place}</strong>
    <div className="feed-price">{icon} {Math.round(data.temperature)}&deg;C <small>{t(label)}</small></div>
    <small>{t("Feels like")} {Math.round(data.feels)}&deg; &middot; {t("Humidity")} {data.humidity}% &middot; {data.wind} km/h</small>
    <div className="feed-days">{data.days.map(day => {
      const [mark, title] = condition(day.code);
      return <div key={day.time} title={t(title)}>
        <small>{new Date(day.time).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" })}</small>
        <span aria-label={t(title)}>{mark}</span><b>{Math.round(day.high)}&deg;</b><small>{Math.round(day.low)}&deg;</small>
      </div>;
    })}</div>
  </>;
}

export function FeedWidget({ kind, value, save }: { kind: Feed; value: string; save: (value: string) => void }) {
  const { t, locale } = useLocale();
  const shown = useContext(SectionVisible);
  const visible = useWindowVisible();
  const [edit, setEdit] = useState(!value);
  const [stock, setStock] = useState(!!value && !value.startsWith("idx:") && !indexName(value));
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<WidgetOption[]>();
  const [period, setPeriod] = useState<Period>("1d");
  const [data, setData] = useState<FeedReading>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const language = locale.split("-")[0];
  const weather = kind === "weather";
  useEffect(() => {
    if (!value || edit || !shown) return;
    let active = true;
    const load = () => {
      void call<FeedReading>("widgets.read", { kind, value, period, locale: language }).then(result => {
        if (active) { setData(result); setFailed(false); }
      }, () => { if (active) setFailed(true); });
    };
    load();
    const timer = visible ? window.setInterval(load, weather ? 900_000 : 300_000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [value, edit, kind, language, period, shown, visible, weather, attempt]);

  const indexMode = !weather && !stock;
  const matches = edit && indexMode ? matchingIndexes(query, locale) : [];
  const symbol = query.trim().toUpperCase();
  async function verify(next: string) {
    setBusy(true); setFailed(false);
    try {
      await call("widgets.read", { kind, value: next, locale: language });
      select(next);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  async function search() {
    setBusy(true); setChoices(undefined); setFailed(false);
    try {
      setChoices(await call<WidgetOption[]>("widgets.read", { kind, value: query.trim(), locale: language, search: true, index: indexMode }));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  function select(next: string) {
    if (!next) return;
    setEdit(false); setFailed(false); setChoices(undefined); setQuery(""); setData(undefined); save(next);
  }
  return <div className="feed-widget">
    {edit ? <>
      {!weather && <div className="feed-tabs">{["Index", "Stock"].map((name,i) =>
        <button type="button" key={name} disabled={busy} aria-pressed={stock === !!i}
          onClick={() => { setStock(!!i); setQuery(""); setChoices(undefined); setFailed(false); }}>{t(name)}</button>)}</div>}
      {indexMode && <select disabled={busy} aria-label={t("Choose an index")} value="" onChange={e => select(e.currentTarget.value)}>
        <option disabled value="">{t("Choose an index")}</option>
        {matches.map(([id,name]) => <option key={id} value={id}>{name}</option>)}
      </select>}
      <form onSubmit={e => { e.preventDefault(); void search(); }}>
        <input aria-label={t(weather ? "City" : indexMode ? "Index, country or symbol" : "Company or ticker")} placeholder={t(weather ? "City" : indexMode ? "Index, country or symbol" : "Company or ticker")}
          value={query} maxLength={64} disabled={busy} onChange={e => { setQuery(e.currentTarget.value); setChoices(undefined); }} />
        <button disabled={busy || query.trim().length < 2}>{t("Search")}</button>
      </form>
      {indexMode && query.trim() && <div className="index-results">{matches.map(([id,name]) =>
        <button key={id} disabled={busy} onClick={() => select(id)}>{name} · {id}</button>)}</div>}
      {!weather && (indexMode ? /^\^?[A-Z0-9][A-Z0-9.&_-]{0,39}$/ : /^[A-Z0-9][A-Z0-9.-]{0,19}$/).test(symbol) &&
        !matches.some(([id]) => id === symbol) &&
        <button className="link-button" disabled={busy} onClick={() => void verify(indexMode ? "idx:" + symbol : symbol)}>
          {t("Use symbol")} · {symbol}</button>}
      {choices?.filter(item => !matches.some(([id]) => id === item.value)).map(item => <button type="button" disabled={busy} key={item.value} onClick={() => weather ? select(item.value) : void verify(item.value)}>{item.label}</button>)}
      {choices?.length === 0 && !matches.length && <small>{t("No matching items")}</small>}
      {value && <button className="link-button" disabled={busy} onClick={() => {setEdit(false);setFailed(false);}}>{t("Cancel")}</button>}
    </> : <>
      {data?.kind === "market" && <Quote data={data} />}
      {data?.kind === "weather" && <Weather data={data} />}
      {!data && !failed && <small role="status">{t("Loading\u2026")}</small>}
      {!weather && <div className="feed-tabs">{(["1d","5d","1mo"] as const).map((p,i) =>
        <button key={p} aria-pressed={p === period} onClick={() => {
          if (p !== period) { setData(undefined); setFailed(false); setPeriod(p); }
        }}>{t(["1 day","5 days","1 month"][i])}</button>)}</div>}
      {data && <small>{new Date(data.time).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}</small>}
      <div className="form-row"><button className="link-button" onClick={() => { setEdit(true);setFailed(false); }}>{t(weather ? "Change city" : "Change instrument")}</button>
        {failed && <button onClick={() => { setFailed(false); retry(attempt + 1); }}>{t("Retry")}</button>}</div>
    </>}
    {failed && <small role="alert">{t("Data unavailable")}</small>}
    <small>{weather ? "Open-Meteo" : "Yahoo Finance \u00b7 " + t("May be delayed")}</small>
  </div>;
}
