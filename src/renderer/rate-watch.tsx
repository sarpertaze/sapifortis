import { useContext, useEffect, useRef, useState } from "react";
import { currencies, metalItems, metals, rateItems, type Reading } from "../shared/widgets";
import { call } from "./api";
import { SectionVisible } from "./disclosure";
import { useRowOrder } from "./row-order";
import { useLocale, useWindowVisible } from "./ui";

type Quotes = Extract<Reading,{kind:"rates"}>;

export function RateWatch({base,saved,save}: {
  base:string; saved?:string[]; save:(base:string,items:string[])=>void;
}) {
  const { t,locale } = useLocale();
  const visible = useWindowVisible();
  const shown = useContext(SectionVisible);
  const box = useRef<HTMLDivElement>(null);
  const items = rateItems(base,saved);
  const grip = useRowOrder(box,items,list=>save(base,list),base);
  const [result,setResult] = useState<{base:string; quotes:Quotes}>();
  const [attempt,retry] = useState(0);
  const [adding,setAdding] = useState(false);
  const [query,setQuery] = useState("");
  const [busy,setBusy] = useState(false);
  const names = new Intl.DisplayNames([locale],{type:"currency"});
  const key = JSON.stringify([...items].sort());
  const quotes = result?.base === base ? result.quotes : undefined;
  const failed = items.some(id=>quotes?.rates[id] == null);
  useEffect(()=>{
    if (!shown || !base || !items.length) return;
    let active = true;
    let timer: number | undefined;
    async function read() {
      setBusy(true);
      try {
        const quotes = await call<Quotes>("widgets.read",{kind:"rates",value:base,items});
        if (active) setResult({base,quotes});
      } catch {
        if (active) setResult({base,quotes:{kind:"rates",rates:{},times:{}}});
      } finally {
        if (active) {
          setBusy(false);
          if (visible) timer = window.setTimeout(read,300_000);
        }
      }
    }
    void read();
    return ()=>{active=false;window.clearTimeout(timer);};
  },[key,base,visible,shown,attempt]);
  const label = (id:string) => {
    const [code,unit] = id.split(":");
    return unit ? t(metals[code as keyof typeof metals])+" / "+unit : id+"/"+base;
  };
  const option = (id:string) => id.includes(":") ? label(id)+" · "+id.slice(0,3) : id+" · "+names.of(id);
  const normalize = (text:string)=>text.toLowerCase().normalize("NFD").replace(/ı/g,"i").replace(/\p{M}/gu,"");
  const choices = [...metalItems,...currencies].filter(id=>id!==base && !items.includes(id) &&
    normalize(option(id)).includes(normalize(query.trim())));
  function add(id:string) {
    if (!choices.includes(id)) return;
    save(base,[...items,id]);
    setAdding(false); setQuery("");
    const container = box.current;
    if (container) requestAnimationFrame(()=>{container.scrollTop=container.scrollHeight;});
  }
  return <div className="feed-widget rate-watch">
    <label>{t("Base currency")}
      <select aria-label={t("Currency")} value={base} onChange={event=>{
        const next = event.currentTarget.value;
        save(next,base ? items.map(id=>id===next ? base : id) : rateItems(next,saved));
      }}>
        <option disabled value="">{t("Choose currency")}</option>
        {currencies.map(code=><option key={code} value={code}>{option(code)}</option>)}
      </select>
    </label>
    {base && <>
      <button className="watch-add" aria-expanded={adding} onClick={()=>{setAdding(!adding);setQuery("");}}>
        {adding ? t("Cancel") : "+ "+t("Add currency or metal")}
      </button>
      {adding && <>
        <input autoFocus type="search" value={query} maxLength={64} aria-label={t("Search")} placeholder={t("Search")}
          onChange={e=>setQuery(e.currentTarget.value)} />
        <div className="index-results">
          {choices.map(id=><button key={id} data-code={id} onClick={()=>add(id)}>{option(id)}</button>)}
          {!choices.length && <small>{t("No matching items")}</small>}
        </div>
      </>}
      <div ref={box} className="watch-rows">
        {items.map((id,index)=>{
          const price = quotes?.rates[id];
          const currency = id.endsWith(":oz") ? "USD" : base;
          const time = quotes?.times[id];
          const title = label(id);
          return <div key={id} className="watch-row" data-code={id}>
            {grip(index,title)}
            <div className="rate-row" title={time ? new Date(time).toLocaleString(locale) : undefined}>
              <span>{title}</span>
              {price == null ? <small>{busy ? "…" : t("Data unavailable")}</small> :
                <strong>{id.endsWith(":g") && "≈ "}{price.toLocaleString(locale,{
                  minimumFractionDigits:id.includes(":") ? 2 : 4,maximumFractionDigits:price<0.01 ? 8 : id.includes(":") ? 2 : 4
                })}{id.includes(":") ? " "+currency : ""}</strong>}
            </div>
            <button className="watch-remove" aria-label={t("Remove from watchlist")+" · "+title}
              title={t("Remove from watchlist")} onClick={()=>save(base,items.filter(item=>item!==id))}>×</button>
          </div>;
        })}
      </div>
      {items.length>0 && <>
        {failed && !busy && <button onClick={()=>retry(attempt+1)}>{t("Retry")}</button>}
        {["Yahoo Finance","Gold-API"].map((source,i)=>{
          const times = items.filter(id=>i ? id.includes(":") : !id.includes(":")).map(id=>quotes?.times[id]).filter((n):n is number=>!!n);
          return times.length>0 && <small key={source}>{source} · {new Date(Math.min(...times)).toLocaleString(locale,{dateStyle:"short",timeStyle:"short"})}</small>;
        })}
        <small>{t("May be delayed")}</small>
      </>}
    </>}
  </div>;
}
