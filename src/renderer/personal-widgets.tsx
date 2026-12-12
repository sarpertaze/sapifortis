import { useContext, useEffect, useRef, useState } from "react";
import { call } from "./api";
import { SectionVisible } from "./disclosure";
import { useLocale } from "./ui";

export function Calendar() {
  const { locale, t } = useLocale();
  const [today, setToday] = useState(() => new Date());
  const [selected, select] = useState<Date>();
  const date = selected ?? today;
  const month = date.getMonth(), year = date.getFullYear();
  const at = (n: number) => new Date(year, month, n);
  const start = locale === "en-US" ? 0 : 1;
  const offset = (at(1).getDay() + 7 - start) % 7;
  const last = new Date(year, month + 1, 0).getDate();
  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="calendar-widget">
    <div className="month-nav">
      <button aria-label={t("Previous month")} onClick={() => select(new Date(year,month-1,1))}>&lsaquo;</button>
      <strong aria-live="polite">{date.toLocaleDateString(locale,{month:"long",year:"numeric"})}</strong>
      <button aria-label={t("Next month")} onClick={() => select(new Date(year,month+1,1))}>&rsaquo;</button>
    </div>
    <div className="calendar-days">
      {Array.from({length:7}, (_,i) => <small key={i}>{new Date(2024,0,7+start+i).toLocaleDateString(locale,{weekday:"narrow"})}</small>)}
      {Array.from({length:last}, (_,i) => <button key={i} aria-pressed={date.getDate() === i + 1}
        aria-current={today.toDateString() === at(i+1).toDateString() ? "date" : undefined}
        style={i === 0 ? {gridColumnStart: offset + 1} : undefined}
        onClick={() => select(at(i+1))}>{i+1}</button>)}
    </div>
    <div className="month-nav"><small>{date.toLocaleDateString(locale,{weekday:"long", day:"numeric", month:"short"})}</small>
      <button className="link-button" onClick={() => select(undefined)}>{t("Today")}</button></div>
  </div>;
}

export function Notes({profile, privateMode}: {profile:string; privateMode:boolean}) {
  const { t } = useLocale();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("Loading\u2026");
  const loaded = useRef(false);
  const previous = useRef("");
  const draft = useRef("");
  const queue = useRef(Promise.resolve());
  const timer = useRef<number>(undefined);
  function flush() {
    window.clearTimeout(timer.current);
    if (!loaded.current || privateMode) return;
    queue.current = queue.current.then(async () => {
      const value = draft.current;
      if (value !== previous.current) {
        await call("widgets.note", { profile, previous: previous.current, text: value });
        previous.current = value;
      }
      if (value === draft.current) setStatus("Saved");
    }).catch(() => setStatus("Could not save note"));
  }
  useEffect(() => {
    if (!profile || privateMode) return;
    let active = true;
    void call<string>("widgets.note", {profile}).then(value => {
      if (!active) return;
      loaded.current = true;
      previous.current = draft.current = value;
      setText(value); setStatus("");
    }, () => setStatus("Data unavailable"));
    return () => { active = false; flush(); };
  }, [profile, privateMode]);
  function change(value: string) {
    if (value.length > 8000) return;
    setText(value); draft.current = value; setStatus("Saving\u2026");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 350);
  }
  if (privateMode) return <p>{t("Notes are unavailable in private windows.")}</p>;
  const lines = text.split("\n");
  return <div className="note-widget">
    <textarea value={text} disabled={!loaded.current} rows={4} maxLength={8000} placeholder={t("Quick notes")}
      aria-label={t("Quick notes")} onChange={e => change(e.currentTarget.value)} onBlur={flush} />
    {lines.map((line,i) => /^\[[ x]\] .+/iu.test(line) && <label className="check" key={i}>
      <input type="checkbox" checked={line[1] !== " "} onChange={e => {
        lines[i] = (e.currentTarget.checked ? "[x] " : "[ ] ") + line.slice(4); change(lines.join("\n"));
      }} />{line.slice(4)}</label>)}
    <div className="month-nav"><button disabled={!loaded.current || text.length > 7995} onClick={e => {
      change(text + (text && !text.endsWith("\n") ? "\n" : "") + "[ ] ");
      const input = e.currentTarget.closest(".note-widget")?.querySelector("textarea");
      input?.focus();
      requestAnimationFrame(() => input?.setSelectionRange(input.value.length, input.value.length));
    }}>+ {t("Task")}</button><small role="status">{status ? t(status) : text.length + "/8000"}</small></div>
  </div>;
}

type Timer = { minutes: number; rest: boolean; left: number; deadline: number };
const timers = new Map<string, Timer>();
function fresh(minutes: number, rest: boolean): Timer {
  return {minutes, rest, left: minutes * (rest ? 12 : 60), deadline: 0};
}
export function FocusTimer({ profile }: {profile: string}) {
  const { t } = useLocale();
  const visible = useContext(SectionVisible);
  const [state, setState] = useState(() => timers.get(profile) ?? fresh(25,false));
  const [now, setNow] = useState(Date.now);
  function change(next: Timer) {
    setNow(Date.now()); setState(next); timers.set(profile, next);
  }
  const left = state.deadline ? Math.max(0,Math.ceil((state.deadline-now)/1000)) : state.left;
  useEffect(() => {
    if (!state.deadline || !visible || !left) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [state.deadline, visible, left === 0]);
  return <div className="feed-widget">
    <div className="feed-tabs">{[25,50].map(m => <button key={m} aria-pressed={state.minutes === m}
      disabled={!!state.deadline && left > 0} onClick={() => change(fresh(m,false))}>{m} / {m/5}</button>)}</div>
    <small role="status">{t(!left ? "Time is up" : state.rest ? "Break" : "Focus")}</small>
    <strong role="timer" dir="ltr" className="focus-time">{String(Math.floor(left/60)).padStart(2,"0")}:{String(left%60).padStart(2,"0")}</strong>
    <progress max={fresh(state.minutes,state.rest).left} value={left} aria-label={t("Focus timer")} />
    <div className="form-row">
      {left > 0 && <button className="primary" onClick={() => change({ ...state, left, deadline: state.deadline ? 0 : Date.now()+left*1000 })}>
        {t(state.deadline ? "Pause" : "Start")}</button>}
      <button onClick={() => change(fresh(state.minutes,state.rest))}>{t("Reset")}</button>
      <button onClick={() => change(fresh(state.minutes,!state.rest))}>{t(state.rest ? "Focus" : "Break")}</button>
    </div>
  </div>;
}
