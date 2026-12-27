function icon(path: string, facet = '', facetOpacity = '') {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${facet ? `<path d="${facet}" stroke="none" fill="currentColor"${facetOpacity ? ` opacity="${facetOpacity}"` : ''}/>` : ''}<path d="${path}"/></svg>`;
}
export const ICONS = {
  calendar: icon('M4 6h16v15H4zM8 3v6m8-6v6M4 11h16', 'M8 14h4v4H8z'),
  play: icon('M7 4v16l13-8z', 'M7 4v16l13-8z'),
  pause: icon('M6 4h4v16H6zM14 4h4v16h-4z', 'M6 4h4v16H6zM14 4h4v16h-4z'),
  handoff: icon('M3 8h16l-4-4m6 12H5l4 4'),
  merge: icon('M4 4v4l8 6v6M20 4v4l-8 6M8 17l4 4 4-4'),
  fork: icon('M12 21v-7L5 7V3m7 11 7-7V3M2 6l3-3 3 3m8 0 3-3 3 3'),
  mention: icon('M4 4h16v12h-8l-5 5v-5H4zM8 9h8M8 12h5'),
  overview: icon('M8 3h8l5 5v8l-5 5H8l-5-5V8zM8 16l2-6 6-2-2 6z', 'M8 16l2-6 4 4z'),
  lens: icon('M8 3h5l4 4v6l-4 4H7l-4-4V8zM15 15l6 6M7 10l3-3', 'M16 17l2-2 4 5-2 2z'),
  lineage: icon(
    'M3 20v-6l2-2h2l2 2v6zM15 20v-7l2-2h2l2 2v7zM6 8c2-6 10-6 12-1',
    'M3 17h6v3H3zM15 17h6v3h-6z'
  ),
  island: icon('M2 15l5-4 5 1 4-2 6 5-5 4H7zM10 11V3l7 2-7 3', 'M10 3l7 2-7 3zM2 15l10 2 10-2-5 4H7z'),
  roster: icon(
    'M12 6C9 4 6 4 2 5v14c4-1 7 0 10 1 3-1 6-2 10-1V5c-4-1-7-1-10 1v14M15 10h4m-4 4h3M5 15q2-3 4 0',
    'M9 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0'
  ),
  moon: icon(
    'M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14z',
    'M17 2l1.3 3.5L22 7l-3.7 1.3L17 12l-1.3-3.7L12 7l3.7-1.5z'
  ),
  sun: icon(
    'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
    'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0'
  ),
  soundOn: icon('M11 5L6 9H3v6h3l5 4zM15 9q3 3 0 6m3-9q6 6 0 12'),
  soundOff: icon('M11 5L6 9H3v6h3l5 4zM16 10l5 5m0-5-5 5'),
  left: icon('M15 6l-6 6 6 6'),
  right: icon('M9 6l6 6-6 6'),
  arrow: icon('M3 12h18m-6-6 6 6-6 6'),
  up: icon('M6 15l6-6 6 6'),
  down: icon('M6 9l6 6 6-6'),
  close: icon('M6 6l12 12M6 18L18 6'),
  copy: icon('M9 8h11v13H9zM5 16H4V3h11v1'),
  check: icon('M4 12l5 5L20 6'),
  refresh: icon('M20 9a8 8 0 1 0 0 6M20 4v5h-5'),
  branch: icon(
    'M6 3v13m0-3c0-5 12 0 12-6M9 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0'
  ),
  guide: icon('M4 5l5-2 6 2 5-2v16l-5 2-6-2-5 2zM9 3v16m6-14v16'),
  signal: icon('M3 3l18 18M3 9l3-2m5-1q6-1 10 3M6 13q2-2 5-2m-2 6 3-1 3 1'),
  attention: icon('M12 8v5m0 3v.5M3 19L12 3l9 16z'),
  beatBefore: icon('M3 12l6-6h5l-5 6 5 6H9zM14 6l7 6-7 6-5-6z', 'M3 12l6-6h5l-5 6 5 6H9z', '.26'),
  beatWhy: icon('M12 2.5L20 10.5 12 21.5 4 10.5zM4 10.5h16M12 2.5v19', 'M12 2.5L20 10.5 12 21.5z', '.24'),
  beatAfter: icon('M12 2.5L20 6.8v9.4L12 21.5 4 16.2V6.8zM8.3 12.2l2.6 2.6 5-5.2', 'M12 2.5L20 6.8v9.4L12 21.5z', '.22'),
  beatMention: icon('M4 4.5h16v11h-8l-4.8 4.5v-4.5H4zM8 8.5h8M8 12h5', 'M20 4.5v11h-8l-4.8 4.5v-4.5z', '.22'),
  beatSource: icon('M3.5 5.5L12 3.5l8.5 2v13.5L12 17l-8.5 2zM12 3.5V17', 'M12 3.5l8.5 2v13.5L12 17z', '.22'),
};
