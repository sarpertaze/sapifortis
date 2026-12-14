import { useState } from "react";
import type { TabPerformance, TabUsage, ProtectionReason } from "../shared/tab-performance";
import { call } from "./api";
import { byteLabel } from "./logic";
import { ErrorLine, errorText, useData, useLocale } from "./ui";
import "./performance-panel.css";

const status: Record<TabUsage["state"], string> = {
  active: "Active tab", background: "In the background", protected: "Kept awake",
  sleeping: "Sleeping", unloaded: "No loaded page",
};
const reasons: Record<ProtectionReason, string> = {
  media: "Audio or video playing", capture: "Capture or device in use", kept: "Site exception",
  pinned: "Pinned tab", busy: "Page busy", tools: "Developer tools connected", unavailable: "Sleep unavailable",
};

export function PerformancePanel() {
  const { t, locale } = useLocale();
  const report = useData<TabPerformance>("browser.performance", { tabs: [], keptSites: [] }, 2500);
  const { tabs, keptSites } = report.data;
  const [pending, setPending] = useState(false);
  const measured = tabs.filter(tab => tab.reductionKiB !== undefined);
  const net = measured.reduce((sum, tab) => sum + (tab.reductionKiB ?? 0), 0);
  const bytes = (n: number) => byteLabel(Math.abs(n) * 1024, locale);
  const sign = (n: number) => n > 0 ? "−" : n < 0 ? "+" : "";
  async function change(site: string, keep: boolean, id?: string) {
    if (pending) return;
    setPending(true);
    try {
      report.setData(await call<TabPerformance>("browser.performance", { site, id, keep }));
      report.setError("");
    } catch (error) { report.setError(errorText(error)); }
    finally { setPending(false); }
  }

  return <section className="tab-performance" aria-label={t("Automatic tab management")}>
    <h3>{t("Automatic tab management")}</h3>
    <p className="muted">{t("Idle background pages sleep after about two minutes. Selecting a tab wakes it without reloading.")}</p>
    <dl className="usage-counts">
      {(["active", "background", "sleeping", "protected"] as const).map((kind, i) =>
        <div key={kind}><dt>{t(["Active tabs", "In the background", "Sleeping tabs", "Kept awake"][i])}</dt>
          <dd>{tabs.filter(tab => tab.state === kind).length}</dd></div>)}
    </dl>
    <div className="sleep-measure">
      <strong>{t("Working set change after sleep")}</strong>
      <span>{measured.length ? (net ? t(net > 0 ? "Measured decrease" : "Measured increase") + " " : "") +
        bytes(net) + " · " + t("Measured tabs: {count}", { count: measured.length }) :
        t("No comparable measurements yet")}</span>
    </div>
    <p className="muted">{t("Measured before sleep and about five seconds later for the same unshared process. Other activity can affect the result.")}</p>
    <ul className="tab-memory-list">
      {tabs.map(tab => <li key={tab.id} data-state={tab.state}>
        <div>
          <strong dir="auto">{tab.title || tab.site || t("New tab")}</strong>
          <div className="usage-details">
            <span>{t(status[tab.state])}</span>
            {tab.reason && <span>{t(reasons[tab.reason])}</span>}
            {tab.workingSetKiB !== undefined && <span>{t(tab.shared ? "Shared process" : "Working set")} · {bytes(tab.workingSetKiB)}</span>}
            {tab.reductionKiB !== undefined && <span>{sign(tab.reductionKiB)}{bytes(tab.reductionKiB)}</span>}
          </div>
        </div>
        {tab.canKeep && tab.site && <label title={tab.site}>
          <input type="checkbox" checked={tab.kept} disabled={pending}
            onChange={event => void change(tab.site!, event.currentTarget.checked, tab.id)} />
          <span>{t("Keep this site active")}<small dir="ltr">{tab.site}</small></span>
        </label>}
      </li>)}
    </ul>
    {keptSites.length > 0 && <details>
      <summary>{t("Always active sites")} ({keptSites.length})</summary>
      {keptSites.map(site => <div className="kept-site" key={site}>
        <bdi>{site}</bdi><button type="button" disabled={pending} onClick={() => void change(site, false)}
          aria-label={t("Remove") + " " + site}>{t("Remove")}</button>
      </div>)}
    </details>}
    <ErrorLine error={report.error && t(report.error)} />
  </section>;
}
