// "First Day First Show": a dark theatre with marigold for actions and poster red for celebrations.
// The website uses these same values (module/user/index.jsx turns them into CSS variables).
export const colors = {
  page: '#140B1A', // theatre black
  surface: '#22132B', // curtain: raised areas
  raised: '#321D3D', // balcony: pressed and nested areas, empty pictures
  line: '#3A2546',
  border: '#5E4868',
  ink: '#F7EEF8', // body text
  cream: '#FFF1D0', // headings
  muted: '#BBA9C2',
  accent: '#FFB81C', // marigold
  onAccent: '#140B1A',
  accentSoft: '#3A2A12',
  red: '#F0432B', // poster red: celebrations only
  onRed: '#FFF1D0',
  good: '#7BE0A0',
  wait: '#FFCF5C',
  waitSoft: '#3A2E14',
  bad: '#FF8A7A',
  badSoft: '#3D1C22',
  shade: 'rgba(20, 11, 26, 0.7)',
};

// Bold colours for pictures that are missing. Each item always gets the same one.
export const posterColors = [
  ['#F0432B', '#FFF1D0'],
  ['#FFB81C', '#140B1A'],
  ['#1E8C7E', '#FFF1D0'],
  ['#7A2374', '#FFF1D0'],
  ['#2F5BD8', '#FFF1D0'],
  ['#E86A2C', '#140B1A'],
];

// Headings use these font files on both the app and the website. Telugu text uses the Telugu one.
export const fonts = { display: 'AnybodyDisplay', displayTelugu: 'AnekTeluguDisplay' };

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
