// @ts-nocheck
/**
 * Checks that every text key the app uses exists in English, Telugu and Hindi.
 * @format
 */
import fs from 'fs';
import path from 'path';
import { hindi } from '../src/i18n/hindi';
import { strings } from '../src/i18n/strings';

const files = fs
  .readdirSync(path.join(__dirname, '../src'), { recursive: true })
  .filter(name => name.endsWith('.js') && !name.includes('strings'));
const source = files.map(name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8')).join('\n');

const groups = Object.keys(strings).map(key => key.split('.')[0]);
// Finds every quoted key in a known group, including keys passed around before t() is called.
const pattern = new RegExp(`'((?:${[...new Set(groups)].join('|')})\\.[A-Za-z_]+(?:\\.[a-z_]+)?)'`, 'g');
const used = [...new Set([...source.matchAll(pattern)].map(match => match[1]))];

test('every key used in the app has text', () => {
  expect(used.length).toBeGreaterThan(200);
  expect(used.filter(key => !strings[key])).toEqual([]);
});

// Keys built while the app runs, such as t(`status.${value}`).
const built = {
  status:
    'pending correction_requested approved rejected suspended active expired closed cancelled refunded created paid failed disputed held confirmed completed lapsed requested processing processed rewarded upheld overturned announced upcoming in_cinemas released postponed delayed unconfirmed removed',
  feed: 'for_you following latest popular',
  search: 'posts people',
  reaction: 'like love whistle fire blockbuster clap starstruck',
  report: 'spam harassment hate nudity violence impersonation scam copyright other',
  gender: 'female male other undisclosed',
  club: 'mine celebrity film topic public private approve reject remove ban unban list.active list.pending list.banned',
  profession: 'actor actress director other',
  ott: 'movie series',
  news: 'announcement update trailer release_date box_office celebrity industry ott',
  watch: 'videos channels tv programmes',
  jobs: 'apply.email apply.phone apply.url method.email method.phone method.url',
  payments: 'subscription fan_of_day',
  points: 'earned redeemed adjusted expired',
  referral: 'how.onboarding how.first_post',
  notify: 'social clubs jobs news featured points payments account',
  settings: 'android web admin',
  decisions: 'warning hide remove restrict suspend',
  grievance: 'grievance takedown impersonation correction',
  tabs: 'Home Clubs Discover Alerts Me',
  discover:
    'Tickets TicketsHint Ott OttHint News NewsHint Watch WatchHint Jobs JobsHint FanOfTheDay FanOfTheDayHint Movies MoviesHint Celebrities CelebritiesHint',
};

test('every key built while the app runs has text', () => {
  const keys = Object.entries(built).flatMap(([group, names]) => names.split(' ').map(name => `${group}.${name}`));
  expect(keys.filter(key => !strings[key])).toEqual([]);
});

test('both languages have text and use the same values', () => {
  const values = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  // The end of a sentence that Telugu and Hindi need but English doesn't.
  const emptyInEnglish = ['reg.agreeEnd'];
  for (const [key, [english, telugu]] of Object.entries(strings)) {
    expect([key, Boolean((english || emptyInEnglish.includes(key)) && telugu)]).toEqual([key, true]);
    expect([key, values(telugu)]).toEqual([key, values(english)]);
    if (!['news.ott', 'reg.chosen'].includes(key)) expect([key, /[ఀ-౿]/.test(telugu)]).toEqual([key, true]);
  }
});

test('Hindi has text for every key, with the same values', () => {
  const values = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  // Brand names stay in Latin letters.
  const brands = ['profile.instagram', 'profile.youtube', 'watch.youtube', 'news.ott'];
  for (const [key, [english]] of Object.entries(strings)) {
    expect([key, typeof hindi[key]]).toEqual([key, 'string']);
    expect([key, values(hindi[key])]).toEqual([key, values(english)]);
    const words = english.replace(/\{\w+\}/g, '').trim();
    if (/[a-z]/i.test(words) && !brands.includes(key)) expect([key, /[ऀ-ॿ]/.test(hindi[key])]).toEqual([key, true]);
  }
});
