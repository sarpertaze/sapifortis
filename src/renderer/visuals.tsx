/// <reference types="vite/client" />
import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from './i18n';

const iconUrls = import.meta.glob('../../assets/icons/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const additionalIcons: Record<string, ReactNode> = {
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
  split: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/></>,
  warning: <><path d="M10.3 4.8 3 18a1.6 1.6 0 0 0 1.4 2.3h15.2A1.6 1.6 0 0 0 21 18L13.7 4.8a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3.5h.01"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6"/>,
  enter: <path d="M19 5v8H6m4-4-4 4 4 4"/>,
  pin: <path d="m14 3 7 7-4 1.2-3.4 3.4.2 3.8-3.9-3.9-5.4 5.4M10 14.5 6 10.6l3.9.1L13.2 7z"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  note: <><path d="M14 21H5V3h14v13Zm0 0v-5h5M8 8h8M8 12h8"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  external: <path d="M13 5h6v6m0-6-8 8m6 0v6H5V7h6"/>,
  pause: <path d="M9 5v14m6-14v14"/>,
  play: <path d="m8 5 11 7-11 7Z"/>,
  volume: <><path d="M3 9v6h4l5 4V5L7 9Z"/><path d="M16 9a4 4 0 0 1 0 6m2.5-8a7 7 0 0 1 0 10"/></>,
  'volume-off': <><path d="M3 9v6h4l5 4V5L7 9Z"/><path d="m16 10 4 4m0-4-4 4"/></>,
  folder: <path d="M3 7h6l2 2h10v10H3z"/>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14m-8 4v6m4-6v6"/>,
  minus: <path d="M5 12h14"/>,
  maximize: <rect x="5" y="5" width="14" height="14" rx="1"/>,
};

export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  const path = iconUrls[`../../assets/icons/${name}.svg`];
  if (path) {
    const style = { '--icon-path': `url("${path}")`, width: size, height: size } as CSSProperties;
    return <span aria-hidden="true" className={`icon masked-icon ${className}`} style={style} />;
  }
  return <svg aria-hidden="true" className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{additionalIcons[name] ?? additionalIcons.globe}</svg>;
}

export function IconButton({ icon, label, onClick, disabled = false, pressed, className = '', size = 18 }: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
  size?: number;
}) {
  const { t } = useI18n();
  return <button type="button" className={`icon-button ${className}`} title={t(label)} aria-label={t(label)} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} size={size} /></button>;
}

export function BrandMark({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`brand-mark ${className}`} />;
}
