/**
 * Small line icons for the toolbar and panels (16 × 16, stroke = currentColor). Drawn here so no icon
 * dependency is needed.
 */
import type { SVGProps } from 'react';

const P: Record<string, string> = {
  new: 'M4 1.75h5.5L12.5 4.75v9.5h-8.5z M9.25 1.75v3.25h3.25 M8.5 8v4 M6.5 10h4',
  open: 'M1.75 4.25v8.5h11l1.75-6h-10.75l-1.25 4 M1.75 4.25v-1.5h4l1.25 1.5h5v2',
  save: 'M2.25 2.25h9.25l2.25 2.25v9.25h-11.5z M5 2.25v3.5h5.5v-3.5 M4.75 13.75v-4.5h6.5v4.5',
  example: 'M3 2.25h7.5l2.5 2.5v9h-10z M5.5 6.5h5 M5.5 9h5 M5.5 11.5h3',
  undo: 'M5.5 3.5l-3 3 3 3 M2.75 6.5h6.5a4 4 0 010 8h-2.5',
  redo: 'M10.5 3.5l3 3-3 3 M13.25 6.5h-6.5a4 4 0 000 8h2.5',
  tidy: 'M2 3h5 M2 6.5h8 M2 10h5 M2 13.5h8 M12 2v12 M10.5 4l1.5-2 1.5 2 M10.5 12l1.5 2 1.5-2',
  looms: 'M3 1.5v13 M6.5 1.5v13 M10 1.5v13 M13.5 1.5v13 M1.75 8h13',
  baseline: 'M8 1.5v3 M8 11.5v3 M1.5 8h3 M11.5 8h3 M8 5a3 3 0 110 6 3 3 0 010-6',
  compare: 'M2 2.5h5v11h-5z M9 2.5h5v11h-5z M4.5 5.5v5 M11.5 5.5v5 M9.5 8h4',
  clear: 'M3.5 3.5l9 9 M12.5 3.5l-9 9',
  export: 'M8 1.75v8.5 M4.75 7l3.25 3.25 3.25-3.25 M2.25 11v3h11.5v-3',
  simulate: 'M1.5 11c2-7 3.5-7 5 0s3 7 5 0 M11.5 11c.75-2 1.5-3 3-3',
  plus: 'M8 3v10 M3 8h10',
  minus: 'M3 8h10',
  fit: 'M2 5.5v-3.5h3.5 M10.5 2h3.5v3.5 M14 10.5v3.5h-3.5 M5.5 14h-3.5v-3.5 M5.5 6h5v4h-5z',
  map: 'M1.75 3.5l4-1.5 4.5 1.5 4-1.5v10.5l-4 1.5-4.5-1.5-4 1.5z M5.75 2v10.5 M10.25 3.5v10.5',
  search: 'M7 2.5a4.5 4.5 0 110 9 4.5 4.5 0 010-9 M10.25 10.25l3.5 3.5',
  chevron: 'M6 4l4 4-4 4',
  more: 'M3.5 8h.01 M8 8h.01 M12.5 8h.01',
  import: 'M8 10.25v-8.5 M4.75 5l3.25-3.25 3.25 3.25 M2.25 11v3h11.5v-3',
  edit: 'M10.5 2.5l3 3-8 8h-3v-3z M9 4l3 3',
  trash: 'M2.5 4h11 M6 4v-2h4v2 M3.75 4l.75 10h7l.75-10 M6.5 6.5v5 M9.5 6.5v5',
  palette: 'M8 1.75a6.25 6.25 0 100 12.5c1 0 1.25-.75 1-1.5s.25-1.5 1.25-1.5h1.5a2.5 2.5 0 002.5-2.5c0-3.75-2.75-7-6.25-7 M5 6.5h.01 M8 4.5h.01 M11 6.5h.01 M5 9.5h.01',
  rename: 'M2 12.5h12 M4 10l5.5-5.5 2 2-5.5 5.5h-2z',
  info: 'M8 1.75a6.25 6.25 0 110 12.5 6.25 6.25 0 010-12.5 M8 7.25v4 M8 4.75h.01',
  check: 'M3 8.5l3 3 7-7',
  copy: 'M5.5 5.5h8v8.5h-8z M10.5 5.5v-3.5h-8.5v8.5h3.5',
  sun: 'M8 5.25a2.75 2.75 0 110 5.5 2.75 2.75 0 010-5.5 M8 1.25v1.5 M8 13.25v1.5 M1.25 8h1.5 M13.25 8h1.5 M3.2 3.2l1.07 1.07 M11.73 11.73l1.07 1.07 M3.2 12.8l1.07-1.07 M11.73 4.27l1.07-1.07',
  moon: 'M13.25 9.75a5.5 5.5 0 01-7-7 5.75 5.75 0 107 7z',
  monitor: 'M1.75 2.75h12.5v8.5h-12.5z M5.5 14.25h5 M8 11.25v3',
  keyboard: 'M1.25 4h13.5v8.5h-13.5z M3.75 6.5h.01 M6.25 6.5h.01 M8.75 6.5h.01 M11.25 6.5h.01 M5 10h6',
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      <path d={P[name]} />
    </svg>
  );
}
