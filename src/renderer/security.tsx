import { Disclosure } from "./disclosure";
import { confirmAction } from "./app-confirm";
import { useEffect, useState } from "react";
import { call, receive, type BrowserState, type Extension, type PrivacyStatus, type Transfer } from "./api";
import { ErrorLine, errorText, Field, Icon, useData, useLocale } from "./ui";
import "./security.css";

interface Report {
  origin?: string;
  rules: Record<string, Record<string, string>>;
  collect: boolean;
  ephemeral: boolean;
  totals: { blocked: number; cleaned: number }[];
  domains: string[];
  embedded: string[];
  cookiePass?: { embedded: string; until: number };
  dns: string;
  threatEnabled: boolean;
  threatCount: number;
  updated: number;
  pause?: number;
}
const keys = ["microphone", "camera", "speaker-selection", "sound", "geolocation", "notifications"];
const labels = ["Microphone", "Camera", "Headphone / speaker selection", "Sound", "Location", "Notifications"];

export function ShieldButton({ state, open }: { state: BrowserState; open: () => void }) {
  const { t } = useLocale();
  const { data, setData } = useData<PrivacyStatus | null>("privacy.status", null);
  useEffect(() => receive<PrivacyStatus>("privacy.state", setData), [setData]);
  const active = state.tabs.find((tab) => tab.id === state.activeId);
  const paused =
    state.paused || (!active?.isolated && !!data?.exceptions?.some((site) => state.url.startsWith(site + "/")));
  const off = !data?.available || (!active?.isolated && !data.enabled);
  const status = state.unusual
    ? "Review this address"
    : paused
      ? "Protection paused"
      : off
        ? "Tracking protection inactive"
        : "Privacy Shield";
  return (
    <button
      type="button"
      className="icon-button shield-control"
      aria-label={t("Privacy Shield")}
      title={t(status)}
      data-warning={!!state.unusual || paused}
      data-off={off}
      onClick={open}
    >
      <Icon name="shield" />
      {(state.unusual || paused || off || !!state.blocked || !!active?.access?.length) && (
        <small>
          {state.unusual || paused ? "!" : off ? "–" : active?.access?.length ? "●" : Math.min(999, state.blocked ?? 0)}
        </small>
      )}
    </button>
  );
}

export function Security({
  state,
  media = false,
  settings = false,
}: {
  state: BrowserState;
  media?: boolean;
  settings?: boolean;
}) {
  const { t, locale } = useLocale();
  const [data, set] = useState<Report>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [resolver, setResolver] = useState("");
  const [cookies, include] = useState(false);
  const [broad, review] = useState<string[]>();
  const [counts, show] = useState<{ total: number; reused: number; short: number; insecure: number }>();
  useEffect(() => {
    let current = true;
    void call<Report>("browser.security", { op: "read" }).then(
      (result) => {
        if (current) set(result);
      },
      (e) => {
        if (current) fail(errorText(e));
      },
    );
    return () => {
      current = false;
    };
  }, [state.activeId, state.profileId, state.url, state.blocked, state.paused, state.loading]);
  async function run(op: string, more: Record<string, unknown> = {}) {
    wait(true);
    fail("");
    try {
      if (op === "health") show(await call("credentials.health"));
      else if (op === "extensions") {
        const list = await call("extensions.list");
        review(
          list
            .filter(
              (extension: Extension) =>
                extension.active &&
                extension.hostPermissions?.some((scope) =>
                  ["<all_urls>", "*://*/*", "http://*/*", "https://*/*"].includes(scope),
                ),
            )
            .map((extension) => extension.name),
        );
      } else
        set(await call<Report>("browser.security", { op, id: state.activeId, origin: data?.origin, locale, ...more }));
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  const site = data?.origin;
  const rules = (site && data?.rules[site]) || {};
  const permissions = site && (
    <div className="guard-fields">
      {keys.map((key, i) => (
        <Field label={t(labels[i])} key={key}>
          <select
            disabled={busy}
            value={rules[key] ?? "ask"}
            onChange={(e) => void run("rule", { key, value: e.target.value })}
          >
            <option value="ask">
              {t(key === "sound" ? "Default" : key === "notifications" ? "Quiet block" : "Ask")}
            </option>
            {((!data?.ephemeral && site.startsWith("https:")) || key === "sound") && (
              <option value="allow">{t("Allow")}</option>
            )}
            <option value="block">{t(key === "sound" ? "Mute site" : "Block")}</option>
          </select>
        </Field>
      ))}
    </div>
  );
  const access = state.tabs.filter((tab) => !!tab.access?.length || tab.mediaPaused);
  const saved = Object.entries(data?.rules ?? {});
  return (
    <div className="stack guard">
      <ErrorLine error={error} />
      {media && (
        <section className="settings-card">
          <h2>{t("Device test")}</h2>
          <p>{t("Check your microphone, camera and speakers locally. Websites can choose their own devices.")}</p>
          <div className="form-row">
            <button type="button" className="primary" onClick={() => void run("devices")}>
              {t("Test devices")}
            </button>
            {["sound", "privacy-microphone", "privacy-webcam"].map((kind, i) => (
              <button type="button" key={kind} onClick={() => void run("windows", { kind })}>
                Windows · {t(["Sound", "Microphone", "Camera"][i])} ↗
              </button>
            ))}
          </div>
          <p className="muted">
            {t("In Meet, choose a tab, a window or an entire screen. When requested, share tab audio or sound from all apps.")}
          </p>
          <p>{t("Muting a tab does not mute its microphone.")}</p>
          {state.tabs
            .filter((tab) => tab.audible || tab.muted)
            .map((tab) => (
              <div key={tab.id} className="form-row">
                <bdi>{tab.title}</bdi>
                <button
                  type="button"
                  onClick={() =>
                    void call("browser.tabAction", { action: "mute", id: tab.id }).catch((e) => fail(errorText(e)))
                  }
                >
                  {t(tab.muted ? "Unmute tab" : "Mute tab")}
                </button>
              </div>
            ))}
        </section>
      )}
      {!!access.length && (
        <section className="settings-card">
          <h2>{t("Microphone")} · {t("Camera")}</h2>
          <p>{t("Access may remain granted after recording stops.")}</p>
          {access.map((tab) => (
            <div className="form-row" key={tab.id}>
              <bdi dir="ltr">{tab.url.split("/")[2]}</bdi>
              {tab.access?.map((name) => t(name === "screen" ? "Screen sharing" : name === "systemAudio" ? "System audio" : name === "tabAudio" ? "Tab audio" : labels[keys.indexOf(name)] ?? name)).join(" · ")}
              {tab.id !== state.activeId ?
                <button type="button" onClick={() => void call("browser.select", { id: tab.id }).catch(e => fail(errorText(e)))}>{t("Switch to tab")}</button> :
                tab.access?.length ?
                  <button type="button" disabled={busy || !site} onClick={async () => {
                    if (await confirmAction(t("Reload this page to stop microphone and camera access? Unsaved changes may be lost."), t("Stop access and reload"), t("Cancel"))) void run("pauseMedia");
                  }}>{t("Stop access and reload")}</button> :
                  <button type="button" disabled={busy || !site} onClick={() => void run("resumeMedia")}>{t("Resume site permissions")}</button>}
            </div>
          ))}
        </section>
      )}
      {site && (
        <section className="settings-card">
          <h2>
            <bdi dir="ltr">{site}</bdi>
          </h2>
          {state.unusual && <strong role="alert">{t("Review this address")}</strong>}
          {!media && (
            <>
              <p>{t(site.startsWith("https:") ? "HTTPS connection" : "Unencrypted connection")}</p>
              <details>
                <summary>
                  {t("Blocked on this page")} · {state.blocked ?? 0}
                </summary>
                {data?.domains.map((name) => (
                  <div key={name} dir="ltr">
                    {name}
                  </div>
                ))}
              </details>
              <div className="form-row">
                <button type="button" onClick={() => void run("copy")}>
                  {t("Copy clean link")}
                </button>
                <select
                  aria-label={t("Pause tracking protection")}
                  disabled={busy}
                  value=""
                  onChange={(e) => void run("pause", { value: Number(e.target.value) })}
                >
                  <option value="" disabled>
                    {t("Pause tracking protection")}
                  </option>
                  <option value="0">{t("Until tab closes")}</option>
                  <option value="15">15 min</option>
                  <option value="60">60 min</option>
                </select>
                {data?.pause !== undefined && (
                  <button type="button" onClick={() => void run("pause", { value: -1 })}>
                    {t("Resume protection")} ·{" "}
                    {data.pause ? new Date(data.pause).toLocaleTimeString(locale) : t("Until tab closes")}
                  </button>
                )}
              </div>
            </>
          )}
          {permissions}
          {!media && (
            <details>
              <summary>{t("Cross-site cookies")}</summary>
              <label className="check">
                <input
                  type="checkbox"
                  checked={rules.cookies === "block"}
                  onChange={(e) => void run("rule", { key: "cookies", value: e.target.checked ? "block" : "ask" })}
                />
                {t("Filter cross-site HTTP cookie headers on this site")}
              </label>
              {rules.cookies === "block" &&
                data?.embedded.map((name) => (
                  <div className="form-row" key={name}>
                    <bdi>{name}</bdi>
                    <button type="button" onClick={() => void run("cookiePass", { embedded: name })}>
                      {t("Allow for 15 minutes")}
                    </button>
                    {data.cookiePass?.embedded === name && new Date(data.cookiePass.until).toLocaleTimeString(locale)}
                  </div>
                ))}
            </details>
          )}
          {!media && (
            <details>
              <summary>{t("Clear site data")}</summary>
              <p>{t("Local storage, IndexedDB and service workers")}</p>
              <label className="check">
                <input type="checkbox" checked={cookies} onChange={(e) => include(e.target.checked)} />
                {t("Include cookies across the parent domain. This may sign you out.")}
              </label>
              <button type="button" onClick={() => void run("clear", { cookies })}>
                {t("Review and clear")}
              </button>
            </details>
          )}
        </section>
      )}
      {media && (
        <Disclosure className="settings-card" title={t("Saved permissions")} count={saved.length}>
          {saved.map(([name, items]) => (
            <div className="form-row" key={name}>
              <bdi>{name}</bdi>
              {Object.entries(items)
                .map(
                  ([key, v]) =>
                    t(labels[keys.indexOf(key)] ?? "Cross-site cookies") + " · " + t(v === "allow" ? "Allow" : "Block"),
                )
                .join(", ")}
              <button type="button" disabled={busy} onClick={() => void run("reset", { site: name })}>
                {t("Reset")}
              </button>
            </div>
          ))}
        </Disclosure>
      )}
      {settings && data && !data.ephemeral && (
        <>
          <Disclosure className="settings-card" title={t("Security checkup")}>
            <p>
              {t("Saved permissions")} · {saved.length} ／ HTTPS · {state.policy}
            </p>
            <div className="form-row">
              <button
                type="button"
                onClick={() => document.getElementById("browser-version-heading")?.scrollIntoView({ block: "center" })}
              >
                {t("About Sapifortis")}
              </button>
              <button type="button" onClick={() => void run("extensions")}>
                {t("Check broad site access")}
              </button>
            </div>
            {broad && (
              <p role="status">
                {t("All websites")} · {broad.length} {broad.join(", ")}
              </p>
            )}
            <button type="button" disabled={busy} onClick={() => void run("health")}>
              {t("Check saved passwords locally")}
            </button>
            {counts && (
              <p role="status">
                {t("Passwords")} · {counts.total} ／ {t("Reused")} · {counts.reused} ／ {t("Under 12 characters")} ·{" "}
                {counts.short} ／ HTTP · {counts.insecure}
              </p>
            )}
            <h3>HaGeZi TIF Mini · GPL-3.0</h3>
            {data.threatCount > 0 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={data.threatEnabled}
                  disabled={busy}
                  onChange={(e) => void run("threatToggle", { enabled: e.target.checked })}
                />
                {t("Block listed domains")}
              </label>
            )}
            {data.updated > 0 && Date.now() - data.updated > 7 * 86400000 && (
              <p role="alert">{t("List older than seven days")}</p>
            )}
            <p>
              {data.updated
                ? data.threatCount.toLocaleString(locale) + " · " + new Date(data.updated).toLocaleString(locale)
                : t("Threat list not installed")}
            </p>
            <p>{t("Downloads a domain list from GitHub for all profiles. Checks run locally.")}</p>
            <button type="button" disabled={busy} onClick={() => void run("threats")}>
              {t("Update threat list")}
            </button>
            <details>
              <summary>{t("Custom DNS over HTTPS")}</summary>
              <div className="form-row">
                <input type="url" dir="ltr" aria-label={t("Custom DNS over HTTPS")} value={resolver}
                  onChange={event=>setResolver(event.target.value)} placeholder="https://dns.quad9.net/dns-query" />
                <button type="button" disabled={busy || !resolver.startsWith("https://")}
                  onClick={()=>void run("dns",{value:resolver})}>{t("Apply")}</button>
              </div>
            </details>
            <Field label={t("Secure DNS · all profiles")}>
              <select disabled={busy} value={data.dns} onChange={(e) => void run("dns", { value: e.target.value })}>
                <option value="automatic">{t("Automatic")}</option>
                <option value="system">Windows</option>
                <option value="cloudflare">Cloudflare · DoH</option>
                <option value="quad9">Quad9 · DoH</option>
                <option value="google">Google · DoH</option>
                {data.dns.startsWith("https://") && <option value={data.dns}>{data.dns}</option>}
              </select>
            </Field>
            <p className="muted">
              {t("Named providers use strict DNS over HTTPS. VPN and local names may be affected.")}
            </p>
          </Disclosure>
          <Disclosure className="settings-card" initial={false} title={t("Privacy report")}>
            <div className="guard-metrics">
              {data.totals.map(({ blocked, cleaned }, i) => (
                <div key={i}>
                  <small>{t(["Today", "Last 7 days", "Last 30 days"][i])}</small>
                  <strong>{blocked.toLocaleString(locale)}</strong>
                  {t("Blocked requests")}
                  <p>
                    {cleaned} · {t("Clean links")}
                  </p>
                </div>
              ))}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={data.collect}
                onChange={(e) => void run("report", { enabled: e.target.checked })}
              />
              {t("Keep local totals for 30 days")}
            </label>
            <button
              type="button"
              onClick={async () => {
                if (await confirmAction(t("Clear statistics?"), t("Clear statistics"), t("Cancel"))) void run("erase");
              }}
            >
              {t("Clear statistics")}
            </button>
          </Disclosure>
        </>
      )}
    </div>
  );
}

export function Inspection({ item }: { item: Transfer }) {
  const { t } = useLocale();
  const [report, set] = useState<{
    extension: string;
    signature: string;
    marked: boolean;
    publisher: string;
    sha256: string;
    executable: boolean;
    misleading: boolean;
  }>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  return (
    <div className="guard">
      {item.url && /^https?:\/\//.test(item.url) && <bdi>{item.url.split("/")[2]}</bdi>}
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          wait(true);
          fail("");
          set(undefined);
          try {
            set(await call("downloads.inspect", { id: item.id }));
          } catch (e) {
            fail(errorText(e));
          } finally {
            wait(false);
          }
        }}
      >
        {t("Inspect file")}
      </button>
      <ErrorLine error={error} />
      {report && (
        <div dir="ltr">
          {report.extension} · {report.signature} · {report.publisher}
          {report.misleading && <strong>{t("Misleading filename")}</strong>}
          {report.executable && <p>{t("This file can run code.")}</p>}
          <p>
            {t("Windows internet zone mark")} · {t(report.marked ? "Present" : "Not verified")}
          </p>
          <code>SHA-256 · {report.sha256}</code>
        </div>
      )}
    </div>
  );
}
