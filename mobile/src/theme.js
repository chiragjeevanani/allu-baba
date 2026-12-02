// Black and gold, as in the designs the client sent on 2 Dec 2026: a dark theatre with gold for actions,
// gold glows around cards, and poster red for alerts and celebrations.
// The website uses these same values (module/user/index.jsx turns them into CSS variables).
export const colors = {
  page: '#0B0805', // theatre black
  surface: '#16110B', // raised areas and cards
  raised: '#241B10', // pressed and nested areas, empty pictures
  line: '#2E2416',
  border: '#5C4724', // dim gold edges
  ink: '#F6F0E6', // body text
  cream: '#FFF3D6', // headings
  muted: '#A99C86',
  accent: '#F5B83A', // gold
  accentLight: '#FFE08A',
  accentDeep: '#D48A12',
  onAccent: '#1A1206',
  accentSoft: '#3B2B10',
  glow: 'rgba(245, 184, 58, 0.45)',
  heart: '#FF3D6E',
  red: '#F0432B', // poster red: alerts and celebrations
  onRed: '#FFF3D6',
  good: '#4CD07D',
  wait: '#FFCF5C',
  waitSoft: '#3A2E14',
  bad: '#FF8A7A',
  badSoft: '#3D1C22',
  shade: 'rgba(11, 8, 5, 0.7)',
};

// Bold colours for pictures that are missing. Each item always gets the same one.
export const posterColors = [
  ['#F0432B', '#FFF3D6'],
  ['#F5B83A', '#1A1206'],
  ['#1E8C7E', '#FFF3D6'],
  ['#8A5A12', '#FFF3D6'],
  ['#2F5BD8', '#FFF3D6'],
  ['#E86A2C', '#1A1206'],
];

// Headings use these font files on both the app and the website. Telugu text uses the Telugu one.
export const fonts = { display: 'AnybodyDisplay', displayTelugu: 'AnekTeluguDisplay', script: 'KaushanScript' };

/** The gold glow around cards and the chosen picture. React Native draws it with boxShadow, the website with box-shadow. */
export const glow = { soft: '0px 0px 10px rgba(245, 184, 58, 0.28)', strong: '0px 0px 16px rgba(245, 184, 58, 0.55)' };

// Telugu letters are tall, so lines need about 1.5 times the text size.
export const type = {
  display: { fontSize: 34, lineHeight: 46 },
  title: { fontSize: 24, lineHeight: 35 },
  heading: { fontSize: 18, lineHeight: 27 },
  label: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24 },
  small: { fontSize: 14, lineHeight: 21 },
};
export const displayKinds = ['display', 'title', 'heading'];

/** Picks a lasting colour for a missing picture. */
export function posterColor(seed = '') {
  let hash = 0;
  for (const char of String(seed)) hash = (hash * 31 + char.charCodeAt(0)) % 9973;
  return posterColors[hash % posterColors.length];
}
