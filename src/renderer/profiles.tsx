import { useEffect, useRef, useState } from "react";
import { profileColors, type ProfileColor } from "../shared/bridge";
import type { BrowserProfile } from "./api";
import { ErrorLine, errorText, Field, Icon, IconButton, useLocale } from "./ui";
import "./profiles.css";
import {archiveLabel} from "./archive-copy";
import { ProfileArchivePanel } from "./profile-archive";

type ProfileAction = (action: string, values: Record<string, unknown>) => Promise<void>;
const colorLabels: Record<ProfileColor, string> = { blue: "Blue", violet: "Violet", green: "Green", amber: "Amber", rose: "Rose" };

export function profileLabel(profile: BrowserProfile | undefined, t: (key: string) => string) {
  return profile?.label || t("Default profile");
}

export function ProfileAvatar({ profile }: { profile?: BrowserProfile }) {
  const { locale, t } = useLocale();
  const label = profileLabel(profile, t);
  const initial = Array.from(label.trim())[0]?.toLocaleUpperCase(locale) ?? "?";
  return <span className="profile-avatar" data-color={profile?.color ?? "blue"} aria-hidden="true">{initial}</span>;
}

export function Profiles({ profiles, activeId, action, openUrl, quick = false, close, manage }: {
  profiles: BrowserProfile[]; activeId?: string; action: ProfileAction; openUrl: (url:string)=>void; quick?: boolean;
  close?: () => void; manage?: () => void;
}) {
  const { t,locale } = useLocale();
  const [editing, setEditing] = useState<{ id?: string; label: string; color: ProfileColor }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const surface = useRef<HTMLDivElement>(null);
  const active = profiles.find(profile => profile.id === activeId);
  const others = profiles.filter(profile => profile.id !== activeId && !profile.archived);
  const archived = profiles.filter(profile => profile.archived);
  const startup = profiles.find(profile => profile.startup)?.id ?? "";

  useEffect(() => {
    if (!quick || !close) return;
    surface.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !surface.current?.contains(event.target) &&
        !event.target.closest(".profile-toolbar")) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [quick, close]);

  async function run(command: string, values: Record<string, unknown> = {}) {
    setPending(true); setError("");
    try {
      await action(`browser.profiles.${command}`, values);
      if (command === "create" || command === "rename") setEditing(undefined);
      if (quick && ["open", "create", "guest"].includes(command)) close?.();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  const add = () => { setError(""); setEditing({ label: "", color: "blue" }); };
  const rename = (profile: BrowserProfile) => {
    setError(""); setEditing({ id: profile.id, label: profileLabel(profile, t), color: profile.color });
  };
  const caption = (profile: BrowserProfile) => profile.id === activeId ? t("Current profile") :
    profile.windows ? t("Profile window open") : t("Profile ready to open");
  const editor = editing && <form className="profile-editor" onSubmit={(event) => {
    event.preventDefault();
    void run(editing.id ? "rename" : "create", editing);
  }}>
    <Field label={t("Profile name")}><input autoFocus value={editing.label} maxLength={64} required
      onChange={(event) => setEditing({ ...editing, label: event.currentTarget.value })} /></Field>
    <Field label={t("Profile color")}><select value={editing.color}
      onChange={(event) => setEditing({ ...editing, color: event.currentTarget.value as ProfileColor })}>
      {profileColors.map(color => <option value={color} key={color}>{t(colorLabels[color])}</option>)}
    </select></Field>
    <div className="form-row profile-editor-actions">
      <button type="button" disabled={pending} onClick={() => setEditing(undefined)}>{t("Cancel")}</button>
      <button type="submit" className="primary" disabled={pending || !editing.label.trim()}>{t(editing.id ? "Save" : "Add profile")}</button>
    </div>
  </form>;

  return <div ref={surface} tabIndex={quick ? -1 : undefined} id={quick ? "profile-popup" : undefined}
    role={quick ? "region" : undefined} aria-label={quick ? t("Profiles") : undefined}
    className={`browser-profiles${quick ? " profiles-quick" : ""}`}>
    <header className="profile-heading">
      <ProfileAvatar profile={active} />
      <div><strong dir="auto">{profileLabel(active, t)}</strong><span>{t("Current profile")}</span></div>
      {quick && <IconButton icon="close" label={t("Close")} onClick={close} />}
    </header>
    {active && <ProfileArchivePanel key={active.id} profile={active.id} openUrl={openUrl} />}
    <details className="profile-management">
    <summary>{archiveLabel(locale,'profiles')}</summary>
    {!quick && active && <button type="button" disabled={pending} onClick={() => rename(active)}>{t("Edit profile")}</button>}
    {!quick && <Field label={t("Profile at startup")}>
      <select value={startup} disabled={pending} onChange={(event) => { void run("startup", { id: event.currentTarget.value || null }); }}>
        <option value="">{t("Last used profile")}</option>
        {profiles.filter(profile => !profile.archived).map(profile =>
          <option key={profile.id} value={profile.id}>{profileLabel(profile, t)}</option>)}
      </select>
    </Field>}
    {!!others.length && <ul className="profile-list">
      {others.map(profile => <li key={profile.id}>
        <button type="button" className="profile-switch" disabled={pending} onClick={() => { void run("open", { id: profile.id }); }}>
          <ProfileAvatar profile={profile} />
          <span><strong dir="auto">{profileLabel(profile, t)}</strong><small>{caption(profile)}</small></span>
        </button>
        {!quick && <div className="form-row">
          <button type="button" disabled={pending} onClick={() => rename(profile)}>{t("Edit profile")}</button>
          {profile.id !== "default" && <button type="button" disabled={pending || !!profile.windows}
            title={profile.windows ? t("Close the profile windows before archiving this profile.") : undefined}
            onClick={() => { void run("archive", { id: profile.id }); }}>{t("Archive profile")}</button>}
        </div>}
      </li>)}
    </ul>}
    {!quick && !!archived.length && <details className="profile-archive">
      <summary>{t("Archived profiles")}</summary>
      <p>{t("Archived profiles keep their data and can be restored here.")}</p>
      <ul className="profile-list">{archived.map(profile => <li key={profile.id}>
        <strong dir="auto">{profileLabel(profile, t)}</strong>
        <button type="button" disabled={pending} onClick={() => { void run("restore", { id: profile.id }); }}>{t("Restore profile")}</button>
      </li>)}</ul>
    </details>}
    {editor}
    {!editing && <div className="form-row profile-footer">
      <button type="button" disabled={pending} onClick={add}><Icon name="plus" />{t("Add profile")}</button>
      <button type="button" disabled={pending} onClick={() => { void run("guest"); }}>{t("Browse as guest")}</button>
      {manage && <button type="button" disabled={pending} onClick={manage}>{t("Profile settings")}</button>}
    </div>}
    <ErrorLine error={error ? t(error) : ""} />
    </details>
  </div>;
}
