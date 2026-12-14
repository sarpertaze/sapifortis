import { useRowOrder } from "./row-order";
import { useContext, useEffect, useRef, useState } from "react";
import { indexName, normalizeWatchlist, type Reading } from "../shared/widgets";
import { call } from "./api";
import { SectionVisible } from "./disclosure";
import { FeedWidget } from "./feed-widget";
import { useLocale, useWindowVisible } from "./ui";

type Price = Extract<Reading, {kind: "market"}>;
type Prices = Record<string, Pick<Price,"price"|"currency"|"percent"|"time"|"name"> | null>;

function usePrices(symbols: string[]) {
  const { locale } = useLocale();
  const shown = useContext(SectionVisible);
  const visible = useWindowVisible();
  const [prices, setPrices] = useState<Prices>({});
  const key = JSON.stringify([...symbols].sort());
  useEffect(() => {
    if (!shown) return;
    let active = true;
    let timer: number | undefined;
    async function refresh() {
      const pending = [...symbols];
      async function worker() {
        while (active && pending.length) {
          const value = pending.shift()!;
          try {
            const { price, currency, percent, time, name } = await call<Price>("widgets.read",
              {kind:"market", value, period:"1d", locale: locale.split("-")[0]});
            if (active) setPrices(old => ({...old, [value]: {price,currency,percent,time,name}}));
          } catch {
            if (active) setPrices(old => ({...old, [value]: null}));
          }
        }
      }
      await Promise.all(Array.from({length: Math.min(3,pending.length)},worker));
      if (active && visible) timer = window.setTimeout(refresh,300_000);
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [key, locale, shown, visible]);
  return prices;
}

export function MarketWatch({selected, symbols, save}: {
  selected: string; symbols?: string[]; save: (selected: string, symbols: string[]) => void;
}) {
  const { t, locale } = useLocale();
  const list = symbols ?? (selected ? [selected] : []);
  const [adding, setAdding] = useState(false);
  const [duplicate, setDuplicate] = useState("");
  const prices = usePrices(list);
  const rows = useRef<HTMLDivElement>(null);
  const shown = useContext(SectionVisible);
  useEffect(() => {
    const box = rows.current;
    const active = box?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!shown || !box || !active) return;
    const top = active.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + active.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = top + active.offsetHeight - box.clientHeight;
  }, [selected, adding, shown]);
  const grip = useRowOrder(rows,list,next => save(selected,next),selected + String(adding));
  function choose(value: string) {
    const next = normalizeWatchlist([value])[0];
    if (!next) return;
    setAdding(false);
    if (list.includes(next)) {
      setDuplicate(next);
      save(next,list);
      return;
    }
    setDuplicate("");
    save(next, adding || !selected ? [...list,next] : list.map(item=>item===selected ? next : item));
  }
  function remove(value: string) {
    const remaining = list.filter(item=>item!==value);
    setDuplicate("");
    save(selected === value ? remaining[0] ?? "" : selected,remaining);
  }
  return <div className="market-watch">
    {list.length > 0 && !adding && <>
      <div className="watch-heading"><strong>{t("Watchlist")} ({list.length})</strong>
        <small>{t("Daily change")}</small></div>
      <div className="watch-rows" ref={rows}>
        {list.map((item,index) => {
          const quote = prices[item];
          const label = indexName(item) ?? item.replace(/^idx:/,"");
          return <div className="watch-row" key={item}>
            {grip(index,label)}
            <button type="button" aria-pressed={item===selected} className="watch-select"
              title={quote ? [quote.name || label,new Date(quote.time).toLocaleString(locale)].join(" · ") : label}
              onClick={()=>{ setDuplicate(""); if (item!==selected) save(item,list); }}>
              <strong>{label}</strong>
              {quote ? <><span>{quote.price.toLocaleString(locale,{minimumFractionDigits:2,maximumFractionDigits:quote.price<1?5:2})} {quote.currency}</span>
                <b data-up={quote.percent>=0}>{(quote.percent/100).toLocaleString(locale,{style:"percent",signDisplay:"always",minimumFractionDigits:2})}</b></> :
                <small>{quote===null ? t("Data unavailable") : "…"}</small>}
            </button>
            <button className="watch-remove" type="button" title={t("Remove from watchlist")}
              aria-label={t("Remove from watchlist")+" · "+label} onClick={()=>remove(item)}>×</button>
          </div>;
        })}
      </div>
      {duplicate && <small role="status">{t("Already on watchlist")} · {indexName(duplicate) ?? duplicate.replace(/^idx:/,"")}</small>}
      <button className="watch-add" type="button" onClick={()=>{setAdding(true);setDuplicate("");}}>+ {t("Add stock or index")}</button>
    </>}
    {adding && <strong>{t("Add stock or index")}</strong>}
    <FeedWidget key={adding ? "adding" : selected} kind="market" value={adding ? "" : selected} save={choose}/>
    {adding && <button type="button" onClick={()=>setAdding(false)}>{t("Cancel")}</button>}
  </div>;
}
