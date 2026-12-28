// Our own line drawings, 24 by 24. `solid` ones are filled.
const DRAWINGS = {
  style: ['<path d="M9 18h6M10 21.5h4M8.5 14.5a6 6 0 1 1 7 0c-.7.6-1 1.3-1 2V18h-5v-1.5c0-.7-.3-1.4-1-2z"/>'],
  colours: ['<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/>'],
  levels: ['<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.700 1.700M17.300 17.300 19 19M19 5l-1.700 1.700M6.700 17.300 5 19"/>'],
  energy: ['<path d="M3 10v4M7.500 6v12M12 3v18M16.500 7v10M21 10v4"/>'],
  bolt: ['<path d="M13.500 2 4.500 13.500H11L9.500 22l10-12H13z"/>', 'solid'],
  flashes: ['<circle cx="12" cy="12" r="9.500"/><path d="M13 6.500 8.500 12.800h3.200L11 17.500l4.500-6.300h-3.200z" fill="currentColor" stroke-width="1"/>'],
  refresh: ['<path d="M20 12a8 8 0 1 1-2.400-5.700M20 3.500v4.300h-4.300"/>'],
  tempo: ['<path d="M8 3h8l4 18H4zM12 15l5-8"/>'],
  shift: ['<path d="M4 8h13m-3-3 3 3-3 3M20 16H7m3-3-3 3 3 3"/>'],
  timing: ['<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'],
  lyrics: ['<path d="M4 6h16M4 12h11M4 18h14"/>'],
  strip: ['<path d="M3 12h.01M8 12h.01M13 12h.01M18 12h.01"/>'],
  settings: ['<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>'],
  moon: ['<path d="M20 14.500A8.500 8.500 0 1 1 9.500 4 7 7 0 0 0 20 14.500z"/>', 'solid'],
  burst: ['<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.300 3.300M15.700 15.700 19 19M19 5l-3.300 3.300M8.300 15.700 5 19"/>'],
  drop: ['<path d="M12 4v14M5.500 12 12 18.500 18.500 12"/>'],
  check: ['<path d="m5 12.500 4.500 4.500L19 7"/>'],
  close: ['<path d="M6 6l12 12M18 6 6 18"/>'],
  search: ['<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.500 4.500"/>'],
  back: ['<path d="m15 5-7 7 7 7"/>'],
  next: ['<path d="m9 5 7 7-7 7"/>'],
  guide: ['<path d="M5 21V4M5 4h12l-2.500 4L17 12H5"/>'],
  common: ['<path d="m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/>'],
  sound: ['<path d="M4 9.500v5h4l5 4v-13l-5 4zM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>'],
  music: ['<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'],
  device: ['<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M10 2.500V6M14 2.500V6M10 18v3.500M14 18v3.500M2.500 10H6M2.500 14H6M18 10h3.500M18 14h3.500"/>'],
  advanced: ['<circle cx="12" cy="12" r="9"/><path d="M12 7.500v5l3 2"/>'],
};

/** An icon as HTML, for a piece's view. */
export function icon(name) {
  const [shapes, kind = ''] = DRAWINGS[name];
  return `<svg class="icon ${kind}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${shapes}</svg>`;
}
