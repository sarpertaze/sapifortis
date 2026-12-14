import type { ButtonHTMLAttributes } from 'react';
import { useLocale } from './ui';

const paths = {
  file: 'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  folder: 'M3 19V5h7l2 2h9v4 M3 19l3-8h16l-3 8z',
  save: 'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
  print: 'M7 8V3h10v5 M7 17H3V8h18v9h-4 M7 14h10v7H7z M17 11h1',
  select: 'M5 3l14 10-7 1-4 6z',
  text: 'M4 7V4h16v3 M12 4v16 M8 20h8',
  ink: 'M4 17L16 5q3-3 5 2L9 19l-6 2z M14 7l4 4 M12 21h9',
  highlight: 'M4 16L16 4l5 5-12 12-5-5z M8 12l5 5 M2 21h5',
  box: 'M4 5h16v14H4z',
  arrow: 'M4 20L19 5 M8 5h11v11',
  undo: 'M4 10h11a5 5 0 1 1 0 10h-4 M4 10l6-6 M4 10l6 6',
  redo: 'M20 10H9a5 5 0 1 0 0 10h4 M20 10l-6-6 M20 10l-6 6',
  delete: 'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  pages: 'M3 4h18v16H3z M10 4v16 M6 8h1 M6 12h1 M6 16h1',
  rotate: 'M20 5v6h-6 M20 11a8 8 0 1 0-2 7',
  up: 'M12 20V4 M5 11l7-7 7 7',
  down: 'M12 4v16 M5 13l7 7 7-7',
  merge: 'M8 7V3h12v14h-4 M4 7h12v14H4z M7 14h6 M10 11v6',
  export: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  find: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  plus: 'M5 12h14 M12 5v14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
};

export type Glyph = keyof typeof paths;

export function PdfIcon({ icon }: { icon: Glyph }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[icon]} /></svg>;
}

export function PdfButton({ icon, label, show, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: Glyph; label: string; show?: boolean;
}) {
  const { t } = useLocale();
  return <button type="button" data-action={icon} aria-label={t(label)} title={t(label)} {...props}>
    <PdfIcon icon={icon} />{show && <span>{t(label)}</span>}
  </button>;
}
