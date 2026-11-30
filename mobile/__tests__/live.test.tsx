// @ts-nocheck
/**
 * Opens every screen with real data from the local API. It only signs in and reads.
 * Skipped unless you start the API with demo data, then run: npm run test:live
 * @format
 */
import React from 'react';
import { Text } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import App from '../App';
import { api, query, verifyOtp } from '../src/lib/api';
import { navigationRef } from '../src/navigation';
import { strings } from '../src/i18n/strings';

const live = process.env.LIVE_API ? describe : describe.skip;
jest.setTimeout(180000);

const wait = ms => act(() => new Promise(resolve => setTimeout(resolve, ms)));
const errorTexts = Object.entries(strings)
  .filter(([key]) => key.startsWith('error.'))
  .flatMap(([, texts]) => texts);

live('with the local API', () => {
  let app;
  let problems;
  let spy;

  const texts = () =>
    app.root
      .findAllByType(Text)
      .map(node => [node.props.children].flat(Infinity).filter(x => ['string', 'number'].includes(typeof x)).join(''));

  async function open(name, params) {
    await act(async () => navigationRef.navigate(name, params));
    for (let i = 0; i < 12; i++) await wait(100);
    const shown = texts();
    expect([name, navigationRef.getCurrentRoute().name]).toEqual([name, name]);
    expect([name, shown.filter(text => errorTexts.includes(text))]).toEqual([name, []]);
    // Text that still looks like a key has no translation.
    expect([name, shown.filter(text => text in strings || /^(status|error|club|jobs|ott)\.[a-z_.]+$/.test(text))]).toEqual([name, []]);
    expect([name, problems]).toEqual([name, []]);
    return shown;
  }

  beforeEach(() => {
    problems = [];
    spy = jest.spyOn(console, 'error').mockImplementation((...args) => {
      const message = args.map(String).join(' ');
      if (!/not wrapped in act|react-test-renderer is deprecated/.test(message)) problems.push(message.slice(0, 400));
    });
  });
  afterEach(async () => {
    await act(async () => app?.unmount());
    app = null;
    spy.mockRestore();
  });

  async function start() {
    await act(async () => {
      app = Renderer.create(<App />);
    });
    for (let i = 0; i < 100 && !navigationRef.isReady(); i++) await wait(100);
    for (let i = 0; i < 20; i++) await wait(100);
    // If the app did not start, show what is on screen and any errors instead.
    if (!navigationRef.isReady()) {
      throw new Error(`The app did not start.\nOn screen: ${JSON.stringify(app.toJSON())?.slice(0, 600)}\nErrors: ${problems.join('\n')}`);
    }
  }

  test('guests can browse', async () => {
    await start();
    expect(navigationRef.getCurrentRoute().name).toBe('Home');
    expect(texts().some(text => text.includes('Godavari Storm') || text.includes('GodavariStorm'))).toBe(true);
    for (const name of ['Discover', 'Clubs', 'Alerts', 'Me']) await open('Tabs', { screen: name }).catch(e => {
      // navigate('Tabs') ends on the chosen tab, so only the route-name check differs.
      if (!String(e.message).includes('"Tabs"') || navigationRef.getCurrentRoute().name !== name) throw e;
    });
    for (const name of ['Tickets', 'Ott', 'News', 'Watch', 'Jobs', 'Movies', 'Celebrities', 'FanOfTheDay', 'Search', 'Settings', 'Grievance', 'Login']) {
      await open(name);
    }
  });

  test('members can open every screen', async () => {
    const phone = '9000000012';
    const request = () => api.post('/auth/otp/request', { phone });
    const { challengeId } = await request().catch(async error => {
      // The API makes everyone wait a minute between codes, including this test.
      if (error.code !== 'OTP_COOLDOWN') throw error;
      await new Promise(resolve => setTimeout(resolve, (error.details.retryAfter + 1) * 1000));
      return request();
    });
    await verifyOtp(challengeId, '123456');
    const me = await api.get('/users/me');
    const first = async (path, values = {}) => (await api.get(path + query(values))).items[0];
    const post = await first('/posts', { feed: 'latest' });
    const club = await first('/fan-clubs', { mine: 'true' });
    const movie = await first('/movies');
    const star = await first('/celebrities');
    const ott = await first('/ott-releases');
    const unconfirmed = await first('/ott-releases', { status: 'unconfirmed' });
    const news = await first('/news');
    const job = await first('/jobs');
    const slot = (await api.get('/fan-of-the-day/slots')).items[0];
    const fullClub = await api.get(`/fan-clubs/${club.id}`);

    await start();
    expect(navigationRef.getCurrentRoute().name).toBe('Home');
    const screens = [
      ['Post', { id: post.id }],
      ['CreatePost'],
      ['CreatePost', { club: { id: club.id, name: club.name, canAnnounce: true } }],
      ['Saved'],
      ['Report', { type: 'post', id: post.id }],
      ['Profile', { id: post.author.id }],
      ['EditProfile'],
      ['People', { id: me.id, kind: 'followers' }],
      ['FollowRequests'],
      ['Blocked'],
      ['Club', { id: club.id }],
      ['CreateClub'],
      ['ClubMembers', { club: fullClub }],
      ['HidePost', { clubId: club.id, postId: post.id }],
      ['ClubAdminRequest', { id: club.id }],
      ['Movie', { id: movie.id }],
      ['Celebrity', { id: star.id }],
      ['OttRelease', { id: ott.id }],
      ['OttRelease', { id: unconfirmed.id }],
      ['NewsItem', { id: news.id }],
      ['Job', { id: job.id }],
      ['JobForm'],
      ['MyJobs'],
      ['BookSlot', { slot }],
      ['Bookings'],
      ['Payments'],
      ['Membership'],
      ['Points'],
      ['PointsHistory'],
      ['NotificationSettings'],
      ['Sessions'],
      ['Decisions'],
      ['DeleteAccount'],
      ['Legal', { slug: 'terms' }],
      ['Legal', { slug: 'privacy' }],
    ];
    for (const [name, params] of screens) {
      const shown = await open(name, params);
      expect([name, shown.length > 0]).toEqual([name, true]);
      if (name === 'OttRelease' && params.id === unconfirmed.id) {
        expect(shown).toContain(strings['ott.unconfirmed'][0]);
      }
      await act(async () => navigationRef.canGoBack() && navigationRef.goBack());
    }
  });
});
