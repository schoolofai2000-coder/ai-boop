// Thin-line category icons (stroke = currentColor), used instead of emoji for a calmer, premium look.
// The floating card keeps a copy of these paths in src/content/widget.js (content scripts can't import modules).
const P = {
  launch: 'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z M18.5 3v3.5 M16.75 4.75h3.5',
  breaking: 'M4 5.5h12.5v13.5H6.5A2.5 2.5 0 0 1 4 16.5z M16.5 9H20v7.5a2.5 2.5 0 0 1-2.5 2.5 M7.5 9h5.5 M7.5 12.5h5.5 M7.5 15.5h3.5',
  tools: 'M3.5 5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z M7.5 9.5l3 2.5-3 2.5 M12.5 15h4',
  research: 'M7 3.5h7l5 5v12H7z M14 3.5v5h5 M10 13h6 M10 16.5h6',
  trending: 'M3.5 17l5.5-5.5 4 4 7.5-7.5 M15 8h5.5v5.5',
  opensource: 'M12 3.8l2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z',
  curators: 'M4.5 19.5l3.8-.9L19 7.9a2.1 2.1 0 0 0-3-3L5.4 15.7z M14.5 6.4l3 3',
  outage: 'M12 4L2.8 19.5h18.4z M12 10v4.2 M12 16.9v.1',
};
export const ICONS = Object.fromEntries(Object.entries(P).map(([k, d]) => [k,
  `<svg class="cat-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`]));
export const icon = (cat) => ICONS[cat] || '';
