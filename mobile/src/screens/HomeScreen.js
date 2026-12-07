import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GoldCard, Logo, Pill, Verified } from '../components/brand';
import { FadeIn, Pressy, reduceMotion, Wiggle } from '../components/motion';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import { Avatar, Fade, GoldFill, Icon, MenuItem, Txt } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useGet, useMemberOnly, usePaged } from '../hooks';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors, glow } from '../theme';

// The home page the client sent on 2 Dec 2026: banners with the logo and Fan of the Day, the fan clubs,
// the feed choices, a box to start a post, the posts, and an offer to go premium.
// Matches module/user/pages/HomePage.jsx on the website, so change both together.

const FEEDS = [
  ['following', 'house'],
  ['latest', 'zap'],
  ['popular', 'trophy'],
  ['trending', 'flame'],
  ['tags', 'hash'],
];

/** A round button on top of the banners. */
function TopButton({ icon, label, onPress, gold, count }) {
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
      onPress={onPress}
      scaleTo={0.86}
      style={[s.topButton, gold && s.topButtonGold]}
    >
      <Icon name={icon} size={21} color={gold ? colors.accent : colors.cream} />
      {count ? (
        <View style={s.count}>
          <Txt style={s.countText} color={colors.onRed}>
            {count}
          </Txt>
        </View>
      ) : null}
    </Pressy>
  );
}

/** Today's Fan of the Day, in a dark glass card on the banners. */
function FanCard() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const fan = useGet('/fan-of-the-day').data?.items?.[0];
  const tag = fan?.fan_of && `#${pick(fan.fan_of, 'name').replace(/[^\p{L}\p{M}\p{N}]/gu, '')}Fan`;
  return (
    <View style={s.fanCard}>
      <View style={s.fanTitle}>
        <Wiggle>
          <Icon name="star" size={13} color={colors.accent} />
        </Wiggle>
        <Txt style={s.fanTitleText} color={colors.cream} numberOfLines={1}>
          {t('discover.FanOfTheDay')}
        </Txt>
      </View>
      {fan ? (
        <View style={s.fanPerson}>
          {/* The client asked for the photo to open the fan's Instagram. Without one it opens their profile. */}
          <Pressable
            accessibilityRole={fan.instagram_url ? 'link' : 'button'}
            accessibilityLabel={fan.instagram_url ? `Instagram, ${fan.display_name}` : fan.display_name}
            onPress={() =>
              fan.instagram_url
                ? openLink(fan.instagram_url, t('error.link'))
                : navigation.navigate('Profile', { id: fan.user_id })
            }
            style={s.fanRing}
          >
            <Avatar person={fan} size={34} />
            {fan.instagram_url ? (
              <View style={s.fanInsta}>
                <Icon name="camera" size={9} color="#fff" />
              </View>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.navigate('Profile', { id: fan.user_id })}
            style={s.flex}
          >
            <Txt style={s.fanName} color={colors.cream} numberOfLines={1}>
              {fan.display_name}
            </Txt>
            {tag ? (
              <Txt style={s.fanTag} color={colors.muted} numberOfLines={1}>
                {tag}
              </Txt>
            ) : null}
          </Pressable>
        </View>
      ) : null}
      <Pill
        on
        title={fan ? t('home.viewWall') : t('home.bookDay')}
        onPress={() => navigation.navigate('FanOfTheDay')}
        style={s.fanButton}
      />
    </View>
  );
}

/** The banners from the admin panel slide by on their own, under the logo and the top buttons. */
function Hero({ onMenu }) {
  const { t, banners: allBanners, ready, pick } = useApp();
  const banners = allBanners.filter(b => (b.placement ?? 'home') === 'home');
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const memberOnly = useMemberOnly();
  const height = insets.top + Math.max(220, width * 0.58);
  const [index, setIndex] = useState(0);
  const scroller = useRef(null);
  const alerts = usePaged('/notifications', {}, { enabled: ready, refetchInterval: 120000 });
  const unread = (ready && alerts.data?.pages[0]?.unread) || 0;

  useEffect(() => {
    if (banners.length < 2 || reduceMotion()) return undefined;
    const timer = setTimeout(() => {
      const next = (index + 1) % banners.length;
      scroller.current?.scrollTo({ x: next * width, animated: true });
      setIndex(next);
    }, 5000);
    return () => clearTimeout(timer);
  }, [index, banners.length, width]);

  const banner = banners[index];
  return (
    <View style={[s.hero, { height }]}>
      {banners.length ? (
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={e => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        >
          {banners.map((b, i) => (
            <Pressable
              key={b.id}
              accessibilityRole={b.link_url ? 'link' : 'image'}
              accessibilityLabel={`${pick(b, 'title')}. ${t('home.banner', { n: i + 1, total: banners.length })}`}
              disabled={!b.link_url}
              onPress={() => openLink(b.link_url, t('error.link'))}
              style={{ width, height }}
            >
              {b.image_url ? (
                <Image source={{ uri: b.image_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              ) : (
                <View style={[StyleSheet.absoluteFill, s.heroEmpty]} />
              )}
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <View style={[StyleSheet.absoluteFill, s.heroEmpty]} />
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.heroShade]} />
      <Fade height="40%" />

      <View style={[s.topRow, { top: insets.top + 6 }]} pointerEvents="box-none">
        <TopButton icon="menu" label={t('home.menu')} onPress={onMenu} />
        <View style={s.flex} pointerEvents="none" />
        <TopButton icon="search" label={t('screen.search')} onPress={() => navigation.navigate('Search')} />
        <TopButton
          icon="bell"
          label={t('tabs.Alerts')}
          count={unread > 99 ? '99+' : unread || null}
          onPress={() => memberOnly(() => navigation.navigate('Alerts'))}
        />
        <TopButton icon="crown" gold label={t('home.premium')} onPress={() => memberOnly(() => navigation.navigate('Membership'))} />
      </View>

      <View style={[s.logo, { top: insets.top + 46, left: width * 0.4 }]} pointerEvents="none">
        <Logo size={Math.min(44, width * 0.11)} tagline="Fans • Connect • Celebrate" />
      </View>
      <View style={[s.fanCardPlace, { top: insets.top + 62 }]}>
        <FanCard />
      </View>

      {banner ? (
        <View style={s.heroFoot} pointerEvents="none">
          <View style={s.bannerTitle}>
            <Txt style={s.bannerTitleText} color={colors.cream} numberOfLines={1}>
              {pick(banner, 'title')}
            </Txt>
          </View>
          <View style={s.dots}>
            {banners.map((b, i) => (
              <View key={b.id} style={[s.dot, i === index && s.dotOn]} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Moves a sideways list along by itself, one item every few seconds, and back to the start at the end.
 * It stops for a while when someone scrolls it by hand. Returns props for the ScrollView.
 */
function useAutoScroll(count, step) {
  const ref = useRef(null);
  const x = useRef(0);
  const max = useRef(0);
  const size = useRef({ content: 0, box: 0 });
  const pausedUntil = useRef(0);
  useEffect(() => {
    if (count < 4 || reduceMotion()) return undefined;
    const timer = setInterval(() => {
      if (Date.now() < pausedUntil.current || max.current <= 0) return;
      const next = x.current + step > max.current + 1 ? 0 : Math.min(x.current + step, max.current);
      ref.current?.scrollTo({ x: next, animated: true });
    }, 2800);
    return () => clearInterval(timer);
  }, [count, step]);
  return {
    ref,
    scrollEventThrottle: 100,
    onScroll: e => {
      x.current = e.nativeEvent.contentOffset.x;
    },
    // How far the list can move: its full width less the part on screen.
    onContentSizeChange: w => {
      size.current.content = w;
      max.current = size.current.content - size.current.box;
    },
    onLayout: e => {
      size.current.box = e.nativeEvent.layout.width;
      max.current = size.current.content - size.current.box;
    },
    onScrollBeginDrag: () => {
      pausedUntil.current = Date.now() + 8000;
    },
  };
}

/** Every approved club, biggest first, with Join or Following under each. Moves along by itself. */
function ClubStrip() {
  const { t, ready } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const clubs = useGet('/fan-clubs?limit=15').data?.items ?? [];
  const [busy, setBusy] = useState(null);
  const scroller = useAutoScroll(clubs.length, 100);
  const join = useAction(id => api.put(`/fan-clubs/${id}/membership`), {
    refresh: ['/fan-clubs', '/posts'],
    onSuccess: () => setBusy(null),
  });
  if (!clubs.length) return null;
  return (
    <View style={s.section}>
      <View style={s.sectionHead}>
        <Icon name="users-round" size={19} color={colors.cream} />
        <Txt kind="label" color={colors.cream} style={s.flex}>
          {t('home.allClubs')}
        </Txt>
        <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Clubs')} style={s.viewAll}>
          <Txt kind="small" color={colors.cream} style={s.bold}>
            {t('home.viewAll')}
          </Txt>
          <Icon name="arrow-right" size={16} color={colors.cream} />
        </Pressy>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.clubs} {...scroller}>
        {clubs.map((club, i) => {
          const status = ready ? club.membership?.status : null;
          return (
            <FadeIn key={club.id} index={i} style={s.club}>
              <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Club', { id: club.id })} style={s.clubTap}>
                <View style={s.clubRing}>
                  <Avatar person={{ display_name: club.name, avatar_url: club.photo_url }} size={62} />
                  {club.is_official && (
                    <View style={s.clubSeal}>
                      <Verified size={18} label={t('club.official')} />
                    </View>
                  )}
                </View>
                <Txt style={s.clubName} color={colors.cream} numberOfLines={2}>
                  {club.name}
                </Txt>
              </Pressable>
              {status === 'active' ? (
                <Pill on icon="check" title={t('home.joined')} onPress={() => navigation.navigate('Club', { id: club.id })} style={s.clubPill} small />
              ) : status === 'pending' ? (
                <Pill title={t('home.requested')} onPress={() => navigation.navigate('Club', { id: club.id })} style={s.clubPill} small />
              ) : (
                <Pill
                  title={t('home.join')}
                  busy={busy === club.id && join.isPending}
                  onPress={() =>
                    memberOnly(() => {
                      setBusy(club.id);
                      join.mutate(club.id);
                    })
                  }
                  style={s.clubPill}
                small
                />
              )}
            </FadeIn>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Following, Latest, Popular, Trending and Tags. The chosen one is gold. */
function FeedTabs({ feed, onChange }) {
  const { t } = useApp();
  return (
    <View style={s.feedTabs}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.feedTabsInner}>
        {FEEDS.map(([id, icon]) => {
          const on = feed === id;
          return (
            <Pressy
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(id)}
              scaleTo={0.92}
              style={[s.feedTab, on && s.feedTabOn]}
            >
              {on && <GoldFill />}
              <Icon name={icon} size={17} color={on ? colors.onAccent : colors.ink} />
              <Txt kind="small" color={on ? colors.onAccent : colors.ink} style={on && s.bold}>
                {t(`feed.${id}`)}
              </Txt>
            </Pressy>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** The box to start a post, about the member's own star. */
function Composer() {
  const { t, user, ready, pick } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const star = ready && user.fan_of ? pick(user.fan_of, 'name') : t('home.cinema');
  const open = choose => memberOnly(() => navigation.navigate('CreatePost', choose ? { choose } : undefined));
  return (
    <GoldCard style={s.composer}>
      <View style={s.composerRing}>
        {ready ? (
          <Avatar person={user} size={40} />
        ) : (
          <View style={s.guest}>
            <Icon name="user" size={20} color={colors.accent} />
          </View>
        )}
      </View>
      <Pressable accessibilityRole="button" onPress={() => open()} style={s.composerText}>
        <Txt kind="small" color={colors.muted} numberOfLines={1}>
          {t('home.composer', { star })}
        </Txt>
      </Pressable>
      <Pressy accessibilityRole="button" accessibilityLabel={t('home.addPhoto')} onPress={() => open('photo')} scaleTo={0.86} style={s.composerIcon}>
        <Icon name="image" size={21} color={colors.ink} />
      </Pressy>
      <Pressy accessibilityRole="button" accessibilityLabel={t('home.addVideo')} onPress={() => open('video')} scaleTo={0.86} style={s.composerIcon}>
        <Icon name="clapperboard" size={21} color={colors.ink} />
      </Pressy>
      <Pill on title={t('home.post')} onPress={() => open()} style={s.composerPost} />
    </GoldCard>
  );
}

const PERKS = [
  ['pencil', 'home.perkPost'],
  ['shield-check', 'home.perkVerified'],
  ['smile', 'home.perkEmoji'],
  ['ticket', 'home.perkTicket'],
  ['bell', 'home.perkJobs'],
];

/** The offer to go premium, between the posts, for members without a plan. */
export function PremiumCard() {
  const { t } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  return (
    <GoldCard style={s.premium}>
      <View style={s.premiumHead}>
        <Wiggle>
          <Icon name="crown" size={28} color={colors.accent} />
        </Wiggle>
        <Txt kind="small" color={colors.cream} style={[s.flex, s.bold]}>
          {t('home.premiumTitle')}
        </Txt>
        <Pill on title={t('home.subscribe')} onPress={() => memberOnly(() => navigation.navigate('Membership'))} />
      </View>
      <View style={s.perks}>
        {PERKS.map(([icon, key], i) => (
          <View key={key} style={[s.perk, i > 0 && s.perkLine]}>
            <Icon name={icon} size={22} color={colors.accent} />
            <Txt style={s.perkText} color={colors.cream}>
              {t(key)}
            </Txt>
          </View>
        ))}
      </View>
    </GoldCard>
  );
}

// In the order of the "Three Lines" menu in the client's Excel sheet (3 Dec 2026), then the extras.
// [icon, title, screen, members only, params]. The website has the same list in layouts/UserLayout.jsx.
const MENU = [
  ['user', 'me.title', 'Me', true],
  ['ticket', 'discover.Tickets', 'Tickets'],
  ['tv', 'discover.LiveTv', 'Live', false, { kind: 'tv' }],
  ['radio', 'discover.LiveRadio', 'Live', false, { kind: 'fm' }],
  ['file-text', 'discover.MovieNews', 'MovieNews'],
  ['tv-minimal-play', 'discover.OttPlatforms', 'Ott'],
  ['clapperboard', 'discover.MovieVideos', 'Watch'],
  ['film', 'discover.Movies', 'Movies'],
  ['briefcase-business', 'discover.Jobs', 'Jobs'],
  ['users-round', 'tabs.Clubs', 'Clubs'],
  ['trophy', 'discover.FanOfTheDay', 'FanOfTheDay'],
  ['crown', 'membership.title', 'Membership', true],
  ['coins', 'points.title', 'Points', true],
  ['bell', 'tabs.Alerts', 'Alerts', true],
  ['settings', 'settings.title', 'Settings'],
  ['life-buoy', 'grievance.title', 'Grievance'],
  ['star', 'discover.Celebrities', 'Celebrities'],
  ['newspaper', 'discover.News', 'News'],
  ['bookmark', 'post.saved', 'Saved', true],
];

/** The menu behind the button at the top left. */
function Menu({ onClose }) {
  const { t, user, ready } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const insets = useSafeAreaInsets();
  const go = (screen, members, params) => {
    onClose();
    if (members) memberOnly(() => navigation.navigate(screen, params));
    else navigation.navigate(screen, params);
  };
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={s.menuWrap}>
        <View style={[s.menu, { paddingTop: insets.top + 12, paddingBottom: insets.bottom }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => go(ready ? 'Me' : 'Login', false)}
            style={s.menuMe}
          >
            <View style={s.composerRing}>
              <Avatar person={ready ? user : null} size={52} />
            </View>
            <View style={s.flex}>
              <Txt kind="label" color={colors.cream} numberOfLines={1}>
                {ready ? user.display_name : t('auth.signIn')}
              </Txt>
              {ready ? (
                <Txt kind="small" color={colors.accent} numberOfLines={1}>
                  {user.designation ? user.designation.name : `@${user.username}`}
                </Txt>
              ) : null}
            </View>
          </Pressable>
          <ScrollView>
            {MENU.map(([icon, title, screen, members, params]) => (
              <MenuItem key={title} icon={icon} title={t(title)} onPress={() => go(screen, members, params)} />
            ))}
          </ScrollView>
        </View>
        <Pressable style={s.flex} accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} />
      </View>
    </Modal>
  );
}

const renderPost = ({ item }) => <PostCard post={item} card />;

export function HomeScreen() {
  const { t, ready, user, settings, language } = useApp();
  const memberOnly = useMemberOnly();
  const [chosen, setFeed] = useState(null);
  const [tag, setTag] = useState(null);
  const [menu, setMenu] = useState(false);
  const feed = chosen ?? (ready ? 'following' : 'latest');
  const tags = useGet('/posts/trending').data?.items ?? [];
  const activeTag = feed === 'tags' ? tag ?? tags[0]?.tag : null;
  // Posts in the member's language come first (the client's notes of 7 Dec 2026).
  const result = usePaged('/posts', feed === 'tags' ? { feed: 'latest', tag: activeTag ?? '', language } : { feed, language });
  const offerPremium = Boolean(settings.subscriptions_enabled) && !(ready && user.subscription);
  const choose = next => (next === 'following' && !ready ? memberOnly(() => setFeed(next)) : setFeed(next));

  const renderItem = ({ item, index }) => (
    <>
      {renderPost({ item })}
      {index === 0 && offerPremium && <PremiumCard />}
    </>
  );
  return (
    <View style={s.page}>
      <PagedList
        result={result}
        gap={false}
        renderItem={renderItem}
        empty={feed === 'tags' && !tags.length ? t('feed.noTags') : t(feed === 'following' ? 'feed.emptyFollowing' : 'feed.empty')}
        header={
          <View style={s.header}>
            <Hero onMenu={() => setMenu(true)} />
            <ClubStrip />
            <FeedTabs feed={feed} onChange={choose} />
            {feed === 'tags' && tags.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tags}>
                {tags.map(x => (
                  <Pill key={x.tag} on={x.tag === activeTag} title={`#${x.tag}`} onPress={() => setTag(x.tag)} />
                ))}
              </ScrollView>
            )}
            <Composer />
          </View>
        }
      />
      {menu && <Menu onClose={() => setMenu(false)} />}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  page: { flex: 1, backgroundColor: colors.page },
  header: { gap: 14, paddingBottom: 12 },
  hero: { overflow: 'hidden', backgroundColor: colors.page },
  heroEmpty: { backgroundColor: colors.raised },
  heroShade: { backgroundColor: 'rgba(11, 8, 5, 0.22)' },
  topRow: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  topButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 8, 5, 0.45)',
  },
  topButtonGold: { borderWidth: 1.5, borderColor: colors.accent, boxShadow: glow.soft },
  count: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.red,
  },
  countText: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
  logo: { position: 'absolute' },
  fanCardPlace: { position: 'absolute', right: 10 },
  fanCard: {
    width: 148,
    padding: 10,
    gap: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.6)',
    backgroundColor: 'rgba(11, 8, 5, 0.72)',
    boxShadow: glow.soft,
  },
  fanTitle: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  fanTitleText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  fanPerson: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  fanRing: { borderRadius: 19, borderWidth: 1.5, borderColor: colors.accent },
  fanInsta: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 15,
    height: 15,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#D62976',
  },
  fanName: { fontSize: 13, lineHeight: 17, fontWeight: '700' },
  fanTag: { fontSize: 10, lineHeight: 13 },
  fanButton: { minHeight: 28, alignSelf: 'stretch' },
  heroFoot: { position: 'absolute', left: 12, right: 12, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerTitle: {
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.5)',
    backgroundColor: 'rgba(11, 8, 5, 0.6)',
  },
  bannerTitleText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  dots: { flexDirection: 'row', gap: 5, marginLeft: 'auto' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 243, 214, 0.45)' },
  dotOn: { width: 16, backgroundColor: colors.accent },
  section: { gap: 10 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 },
  clubs: { gap: 12, paddingHorizontal: 16 },
  club: { width: 88, alignItems: 'center', gap: 6 },
  clubTap: { alignItems: 'center', gap: 6 },
  clubRing: { padding: 2, borderRadius: 36, borderWidth: 2, borderColor: colors.accent, boxShadow: glow.soft },
  clubSeal: { position: 'absolute', right: -2, bottom: 0 },
  clubName: { fontSize: 12, lineHeight: 15, textAlign: 'center', minHeight: 30 },
  clubPill: { minHeight: 26, paddingHorizontal: 4, gap: 3, alignSelf: 'stretch' },
  feedTabs: {
    marginHorizontal: 12,
    padding: 4,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  feedTabsInner: { gap: 4 },
  feedTab: {
    minHeight: 42,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 21,
    overflow: 'hidden',
  },
  feedTabOn: { backgroundColor: colors.accent, boxShadow: glow.soft },
  tags: { gap: 8, paddingHorizontal: 16 },
  composer: { marginHorizontal: 12, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 30 },
  composerRing: { borderRadius: 30, borderWidth: 1.5, borderColor: colors.accent },
  guest: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  composerText: { flex: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  composerIcon: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  composerPost: { minHeight: 38, paddingHorizontal: 18, borderRadius: 19 },
  premium: { marginHorizontal: 12, marginBottom: 14, padding: 12, gap: 12, borderColor: 'rgba(245, 184, 58, 0.6)', backgroundColor: '#1A1208' },
  premiumHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  perks: { flexDirection: 'row' },
  perk: { flex: 1, alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  perkLine: { borderLeftWidth: 1, borderLeftColor: 'rgba(245, 184, 58, 0.3)' },
  perkText: { fontSize: 10, lineHeight: 13, textAlign: 'center', fontWeight: '600' },
  menuWrap: { flex: 1, flexDirection: 'row', backgroundColor: colors.shade },
  menu: { width: '80%', maxWidth: 340, backgroundColor: colors.page, borderRightWidth: 1, borderRightColor: colors.border },
  menuMe: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
});
