import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GoldCard, Logo, Pill, Script } from '../components/brand';
import { FadeIn, Pressy } from '../components/motion';
import BannerSlider from '../components/BannerSlider';
import PagedList from '../components/PagedList';
import PostCard, { compact } from '../components/PostCard';
import { Art, Avatar, Button, Empty, Icon, Loading, MenuItem, Page, Problem, TextTabs, Txt } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useGet, useMemberOnly, usePaged, usePlanOnly } from '../hooks';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors, glow, gradients } from '../theme';
import { useDelayed } from './FeedScreens';
import { NewsScreen } from './CinemaScreens';

// Discover, Book Tickets and Clubs from the client's Excel sheet (3 Dec 2026).
// Matches module/user/pages/ExplorePages.jsx on the website, so change both together.

/** A banner picture from the admin panel behind the content, or the purple gradient when there is none. */
function Backdrop({ uri, style, children }) {
  return (
    <View style={[style, s.clip, s.banner]}>
      {uri ? <Image source={{ uri }} style={s.fill} resizeMode="cover" /> : null}
      {children}
    </View>
  );
}

/** A coloured tile on Discover. */
function Tile({ gradient, icon, title, hint, live, onPress, index }) {
  const { t } = useApp();
  return (
    <FadeIn index={index} style={s.tileCell}>
      <Pressy accessibilityRole="button" accessibilityLabel={title} onPress={onPress} scaleTo={0.96} style={[s.tile, { backgroundImage: gradient }]}>
        <View style={s.tileIcon}>
          <Icon name={icon} size={34} color="#fff" />
        </View>
        <View style={[s.flex, s.tileText]}>
          {live && (
            <View style={s.live}>
              <Txt style={s.liveText} color="#fff">
                {t('discover.live')}
              </Txt>
            </View>
          )}
          <Txt style={s.tileTitle} color="#fff" numberOfLines={2}>
            {title}
          </Txt>
          <Txt style={s.tileHint} color="rgba(255,255,255,0.85)" numberOfLines={1}>
            {hint}
          </Txt>
        </View>
        <View style={s.tileArrow}>
          <Icon name="chevron-right" size={16} color="#fff" />
        </View>
      </Pressy>
    </FadeIn>
  );
}

export function DiscoverScreen() {
  const { t } = useApp();
  const navigation = useNavigation();
  const go = (screen, params) => () => navigation.navigate(screen, params);
  const tiles = [
    ['tv', 'tv', 'LiveTv', go('Live', { kind: 'tv' }), true],
    ['radio', 'radio', 'LiveRadio', go('Live', { kind: 'fm' }), true],
    ['news', 'newspaper', 'LiveNews', go('Live', { kind: 'news' })],
    ['movienews', 'file-text', 'MovieNews', go('MovieNews')],
    ['videos', 'clapperboard', 'MovieVideos', go('Watch')],
    ['movies', 'film', 'Movies', go('Movies')],
    ['ott', 'tv-minimal-play', 'OttPlatforms', go('Ott')],
    ['jobs', 'briefcase-business', 'Jobs', go('Jobs')],
    ['membership', 'crown', 'Membership', go('Membership')],
    ['referral', 'gift', 'Referral', go('Points')],
  ];
  return (
    <Page style={s.noPadding}>
      <Backdrop style={s.hero}>
        <View style={s.heroLogo}>
          <Logo size={26} />
        </View>
        <View style={s.heroText}>
          <Txt style={s.heroTitle} color={colors.cream}>
            {t('discover.hero')}
          </Txt>
          <Script size={22}>{t('discover.heroWith')}</Script>
          <View style={s.heroTag}>
            <Txt kind="small" color={colors.onAccent} style={s.bold}>
              {t('discover.heroTag')}
            </Txt>
          </View>
        </View>
      </Backdrop>
      <View style={s.tiles}>
        {tiles.map(([image, icon, key, onPress, live], i) => (
          <Tile
            key={key}
            index={i}
            gradient={gradients[image]}
            icon={icon}
            live={live}
            title={t(`discover.${key}`)}
            hint={t(`discover.${key}Hint`)}
            onPress={onPress}
          />
        ))}
      </View>
      <View style={s.more}>
        <Txt kind="heading" style={s.moreTitle}>
          {t('discover.more')}
        </Txt>
        <MenuItem icon="trophy" title={t('discover.FanOfTheDay')} detail={t('discover.FanOfTheDayHint')} onPress={go('FanOfTheDay')} />
        <MenuItem icon="star" title={t('discover.Celebrities')} detail={t('discover.CelebritiesHint')} onPress={go('Celebrities')} />
        <MenuItem icon="newspaper" title={t('discover.News')} detail={t('discover.NewsHint')} onPress={go('News')} />
      </View>
    </Page>
  );
}

/** A round logo, or the first letter on a coloured circle. */
function Logomark({ item, size = 46 }) {
  return <Avatar person={{ display_name: item.name, avatar_url: item.logo_url }} size={size} />;
}

/** Telugu groups first, as in the client's sheet (Hindi first for members reading in Hindi). Channels without a group go last. */
const orderGroups = (items, language) => {
  const rank = (g) => (!g ? 3 : /hindi/i.test(g) ? (language === 'hi' ? 0 : 2) : /telugu/i.test(g) ? (language === 'hi' ? 1 : 0) : 1);
  return [...new Set(items.map((x) => x.group || ''))].sort((a, b) => rank(a) - rank(b));
};

/** Live TV, Live News and Live Radio: channels in groups. Channels without a link yet are shown greyed out. */
export function LiveScreen() {
  const { t, language } = useApp();
  const { kind } = useRoute().params;
  const result = useGet(`/live-links?kind=${kind}`);
  const items = result.data?.items ?? [];
  const groups = orderGroups(items, language);
  return (
    <Page result={result}>
      <Txt kind="small" color={colors.muted}>
        {t('live.note')}
      </Txt>
      {items.length === 0 && <Empty text={t('live.empty')} />}
      {groups.map(group => (
        <View key={group} style={s.liveGroup}>
          {group ? <Txt kind="heading">{group}</Txt> : null}
          {/* The client's notes: channels in a sideways row for each group. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.liveRow}>
            {items
              .filter(x => (x.group || '') === group)
              .map(item => (
                <Pressy
                  key={item.id}
                  accessibilityRole="link"
                  accessibilityLabel={item.url ? item.name : `${item.name}, ${t('live.noLink')}`}
                  disabled={!item.url}
                  onPress={() => openLink(item.url, t('error.link'))}
                  scaleTo={0.95}
                  style={[s.liveCard, !item.url && s.dim]}
                >
                  <Logomark item={item} size={54} />
                  <Txt style={s.liveName} color={colors.cream} numberOfLines={2}>
                    {item.name}
                  </Txt>
                  {item.url ? (
                    <View style={s.liveBadge}>
                      <View style={s.liveDot} />
                      <Txt style={s.liveText} color="#fff">
                        {t('discover.live')}
                      </Txt>
                    </View>
                  ) : (
                    <Txt style={s.liveSoon} color={colors.muted} numberOfLines={1}>
                      {t('live.soon')}
                    </Txt>
                  )}
                </Pressy>
              ))}
          </ScrollView>
        </View>
      ))}
    </Page>
  );
}

/** Film news: the team's news, and the film news websites the client chose. */
export function MovieNewsScreen() {
  const { t, language } = useApp();
  const [tab, setTab] = useState('websites');
  const sites = useGet('/live-links?kind=website');
  const items = sites.data?.items ?? [];
  const tabs = (
    <TextTabs
      options={['websites', 'articles'].map(id => ({ id, name: t(`movienews.${id}`) }))}
      value={tab}
      onChange={setTab}
    />
  );
  if (tab === 'articles') {
    return (
      <View style={s.flexPage}>
        {tabs}
        <NewsScreen />
      </View>
    );
  }
  const groups = orderGroups(items, language);
  return (
    <View style={s.flexPage}>
      {tabs}
      <Page result={sites}>
        {groups.map(group => (
          <View key={group} style={s.liveGroup}>
            {group ? <Txt kind="heading">{group}</Txt> : null}
            {items
              .filter(x => (x.group || '') === group)
              .map((site, i) => (
                <FadeIn key={site.id} index={i}>
                  <GoldCard style={s.site}>
                    <Txt style={s.siteNumber} color={colors.accent}>
                      {i + 1}
                    </Txt>
                    <Logomark item={site} size={40} />
                    <Txt kind="label" color={colors.cream} style={s.flex} numberOfLines={1}>
                      {site.name}
                    </Txt>
                    <Pill title={t('movienews.visit')} onPress={() => openLink(site.url, t('error.link'))} />
                  </GoldCard>
                </FadeIn>
              ))}
          </View>
        ))}
      </Page>
    </View>
  );
}


// The client wants a poster tap to go straight to booking: the link for the chosen city first, BookMyShow before
// other sites, and the movie page only when there is no link at all.
const bookingLink = (movie, city) => {
  const score = (l) => (city && l.city === city ? 2 : l.city ? -1 : 0) + (/bookmyshow/i.test(l.provider) ? 1 : 0);
  return [...(movie.ticket_links ?? [])].sort((a, b) => score(b) - score(a))[0]?.url;
};

/** Book Tickets: popular movies, then the booking apps for your city. Booking happens on their own sites. */
export function BookTicketsScreen() {
  const { t, pick, user, ready } = useApp();
  const navigation = useNavigation();
  const [city, setCity] = useState(ready && user.city ? user.city : '');
  const cities = useGet('/tickets/cities').data?.items ?? [];
  const movies = useGet(`/tickets?limit=20${city ? `&city=${encodeURIComponent(city)}` : ''}`);
  const providers = useGet(`/tickets/providers${city ? `?city=${encodeURIComponent(city)}` : ''}`).data?.items ?? [];
  const allCities = [...new Set([...(user?.city ? [user.city] : []), ...cities])];
  return (
    <Page style={s.noPadding}>
      {/* The client's notes: smaller, like Home, with the pictures from the admin panel and no search box. */}
      <View style={s.ticketHead}>
        <Txt style={s.ticketTitle} color={colors.cream}>
          {t('tickets.title')}
        </Txt>
        <Txt kind="small" color={colors.muted}>
          {t('tickets.subtitle')}
        </Txt>
      </View>
      <BannerSlider placement="tickets" ratio={0.4} />
      {allCities.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.cityRow}>
          <Pill on={!city} title={t('tickets.allCities')} onPress={() => setCity('')} />
          {allCities.map(c => (
            <Pill key={c} on={c === city} icon="map-pin" title={c} onPress={() => setCity(c)} />
          ))}
        </ScrollView>
      )}
      <View style={s.sectionHead}>
        <Txt kind="heading" style={s.flex}>
          {t('tickets.popular')}
        </Txt>
        <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Movies')} style={s.viewAll}>
          <Txt kind="small" color={colors.accent} style={s.bold}>
            {t('home.viewAll')}
          </Txt>
          <Icon name="arrow-right" size={16} color={colors.accent} />
        </Pressy>
      </View>
      {movies.isPending ? (
        <Loading />
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.posters}>
          {(movies.data?.items ?? []).map((movie, i) => (
            <FadeIn key={movie.id} index={i}>
              <Pressy accessibilityRole="button" onPress={() => {
                const url = bookingLink(movie, city);
                if (url) openLink(url, t('error.link'));
                else navigation.navigate('Movie', { id: movie.id });
              }} style={s.poster}>
                <Art url={movie.poster_url} title={pick(movie, 'title')} seed={movie.id} style={s.posterArt} />
              </Pressy>
            </FadeIn>
          ))}
          {movies.data?.items?.length === 0 && <Txt color={colors.muted}>{t('tickets.empty')}</Txt>}
        </ScrollView>
      )}
      <View style={s.sectionHead}>
        <Txt kind="heading">{t('tickets.sites')}</Txt>
      </View>
      <View style={s.providers}>
        {providers.map((p, i) => (
          <FadeIn key={p.id} index={i}>
            <Pressy accessibilityRole="link" disabled={!p.url} onPress={() => openLink(p.url, t('error.link'))} scaleTo={0.98} style={s.provider}>
              <View style={s.providerLogo}>
                {p.logo_url ? (
                  <Image source={{ uri: p.logo_url }} style={s.providerImage} />
                ) : (
                  <Txt style={s.providerInitial} color={colors.onAccent}>
                    {p.name.charAt(0)}
                  </Txt>
                )}
              </View>
              <View style={s.flex}>
                <Txt kind="label" color={colors.cream}>
                  {p.name}
                </Txt>
                <Txt kind="small" color={colors.muted} numberOfLines={2}>
                  {p.description}
                </Txt>
              </View>
              <Icon name="external-link" size={18} color={colors.accent} />
            </Pressy>
          </FadeIn>
        ))}
      </View>
      <Txt kind="small" color={colors.muted} style={s.note}>
        {t('tickets.note')}
      </Txt>
    </Page>
  );
}

/** The Clubs tab: search, then the categories such as Hero and Movie Lovers. */
export function ClubCategoriesScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const [text, setText] = useState('');
  const q = useDelayed(text.trim());
  const categories = useGet('/club-categories');
  const insets = useSafeAreaInsets();
  const planOnly = usePlanOnly('club_creation_requires_subscription');
  const found = usePaged('/fan-clubs', { q }, { enabled: q.length >= 2 });
  const header = (
    <View style={[s.clubsHeader, { paddingTop: insets.top + 12 }]}>
      <View style={s.clubsBrand}>
        <Logo size={30} tagline="Fans • Connect • Celebrate" />
        <View style={s.flex}>
          <Txt kind="title" color={colors.cream}>
            {t('clubs.title')}
          </Txt>
          <Txt kind="small" color={colors.muted}>
            {t('clubs.subtitle')}
          </Txt>
        </View>
      </View>
      <View style={s.clubSearch}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('clubs.search')}
          placeholderTextColor={colors.muted}
          cursorColor={colors.accent}
          style={s.searchInput}
          accessibilityLabel={t('clubs.search')}
        />
        {text ? <Icon name="x" size={18} color={colors.muted} /> : null}
      </View>
      <View style={s.clubActions}>
        <Pill icon="users-round" title={t('club.mine')} onPress={() => memberOnly(() => navigation.navigate('MyClubs'))} />
        <Pill icon="plus" title={t('club.create')} onPress={() => planOnly(() => navigation.navigate('CreateClub'))} />
      </View>
      {q.length < 2 && <BannerSlider placement="clubs" ratio={0.36} inset={0} />}
    </View>
  );
  if (q.length >= 2) {
    return (
      <PagedList
        result={found}
        header={header}
        empty={t('club.empty')}
        renderItem={({ item }) => (
          <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Club', { id: item.id })} style={s.groupRow}>
            <Art url={item.photo_url} title={item.name} seed={item.id} bare style={s.groupArt} />
            <View style={s.flex}>
              <Txt kind="label" color={colors.cream}>
                {item.name}
              </Txt>
              <Txt kind="small" color={colors.muted}>
                {t(item.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(item.member_count) })}
              </Txt>
            </View>
            <Icon name="chevron-right" size={18} color={colors.muted} />
          </Pressy>
        )}
      />
    );
  }
  return (
    <Page result={categories} style={s.noPadding}>
      {header}
      <View style={s.categories}>
        {(categories.data?.items ?? []).map((c, i) => (
          <FadeIn key={c.id} index={i} style={s.categoryCell}>
            <Pressy accessibilityRole="button" onPress={() => navigation.navigate('ClubCategory', { id: c.id })} scaleTo={0.96} style={s.category}>
              <Art url={c.banner_url} title={pick(c, 'name')} seed={c.key ?? c.id} bare style={s.categoryArt} />
              <Txt style={s.categoryName} color={colors.cream} numberOfLines={1}>
                {pick(c, 'name')}
              </Txt>
              <Txt style={s.categoryMembers} color={colors.muted} numberOfLines={1}>
                {t(c.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(c.member_count) })}
              </Txt>
            </Pressy>
          </FadeIn>
        ))}
      </View>
    </Page>
  );
}

const renderPost = ({ item }) => <PostCard post={item} />;

/** A category page: banner, stats, its own club, then Top stars, Popular Groups or Recent posts. */
export function ClubCategoryScreen() {
  const { t, pick, ready } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const { id } = useRoute().params;
  const [tab, setTab] = useState('top');
  const planOnly = usePlanOnly('club_creation_requires_subscription');
  const result = useGet(`/club-categories/${id}`);
  const posts = usePaged(`/club-categories/${id}/posts`, {}, { enabled: tab === 'recent' });
  const join = useAction(clubId => api.put(`/fan-clubs/${clubId}/membership`), { refresh: [`/club-categories/${id}`, '/fan-clubs'] });
  if (result.isPending) return <Loading />;
  if (result.error) return <Problem error={result.error} onRetry={result.refetch} />;
  const c = result.data;
  const joined = ready && c.club?.membership?.status === 'active';
  const header = (
    <View>
      <Backdrop uri={c.banner_url} style={s.catHero}>
        <View style={s.catHeroText}>
          <Script size={30}>{t('clubs.categoryClub', { name: pick(c, 'name') })}</Script>
          {c.tagline ? (
            <Txt kind="small" color={colors.cream} style={s.bold}>
              {c.tagline}
            </Txt>
          ) : null}
        </View>
      </Backdrop>
      <View style={s.catBody}>
        <GoldCard style={s.catStats}>
          {[
            ['users-round', compact(c.member_count), 'clubs.membersLabel'],
            ['square-pen', compact(c.post_count), 'clubs.posts'],
            ['circle', compact(c.online_count), 'clubs.online'],
          ].map(([icon, value, label], i) => (
            <View key={label} style={[s.catStat, i > 0 && s.statLine]}>
              <Icon name={icon} size={20} color={i === 2 ? colors.good : colors.accent} />
              <Txt style={s.catStatValue} color={colors.cream}>
                {value}
              </Txt>
              <Txt kind="small" color={colors.muted}>
                {t(label)}
              </Txt>
            </View>
          ))}
        </GoldCard>
        {c.club && (
          <Button
            icon={joined ? 'check' : 'users-round'}
            title={t(joined ? 'clubs.joined' : 'clubs.join')}
            busy={join.isPending}
            onPress={() => (joined ? navigation.navigate('Club', { id: c.club.id }) : memberOnly(() => join.mutate(c.club.id)))}
          />
        )}
        <Pill icon="plus" title={t('clubs.startGroup')} onPress={() => planOnly(() => navigation.navigate('CreateClub', { categoryId: c.id }))} style={s.startGroup} />
        <TextTabs options={['top', 'groups', 'recent'].map(x => ({ id: x, name: t(`clubs.${x}`) }))} value={tab} onChange={setTab} />
      </View>
    </View>
  );
  if (tab === 'recent') {
    return <PagedList result={posts} gap={false} header={header} renderItem={renderPost} empty={t('club.noPosts')} />;
  }
  const list = tab === 'top' ? c.top : c.groups;
  return (
    <Page result={result} style={s.noPadding}>
      {header}
      {list.length === 0 && <Empty text={t(tab === 'top' ? 'clubs.noTop' : 'clubs.noGroups')} />}
      {tab === 'top' ? (
        <View style={s.stars}>
          {list.map((club, i) => (
            <FadeIn key={club.id} index={i} style={s.starCell}>
              <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Club', { id: club.id })} style={s.starTile}>
                <Art url={club.photo_url} title={pick(club.star, 'name')} seed={club.id} bare style={s.starArt} />
                <Txt style={s.starName} color={colors.cream} numberOfLines={1}>
                  {pick(club.star, 'name')}
                </Txt>
                <Txt style={s.starMembers} color={colors.muted}>
                  {t(club.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(club.member_count) })}
                </Txt>
              </Pressy>
            </FadeIn>
          ))}
        </View>
      ) : (
        <View style={s.groupList}>
          {list.map(club => (
            <Pressable key={club.id} accessibilityRole="button" onPress={() => navigation.navigate('Club', { id: club.id })} style={s.groupRow}>
              <Art url={club.photo_url} title={club.name} seed={club.id} bare style={s.groupArt} />
              <View style={s.flex}>
                <Txt kind="label" color={colors.cream}>
                  {club.name}
                </Txt>
                <Txt kind="small" color={colors.muted}>
                  {t(club.member_count === 1 ? 'clubs.member' : 'clubs.members', { n: compact(club.member_count) })}
                </Txt>
              </View>
              <Icon name="chevron-right" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      )}
    </Page>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  flexPage: { flex: 1, backgroundColor: colors.page },
  bold: { fontWeight: '700' },
  dim: { opacity: 0.5 },
  noPadding: { padding: 0, gap: 0 },
  hero: { height: 190, marginBottom: 12, justifyContent: 'center' },
  clip: { overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  banner: { backgroundImage: gradients.banner },
  heroLogo: { position: 'absolute', top: 10, left: 14 },
  heroText: { alignItems: 'flex-end', paddingRight: 16, paddingTop: 30, gap: 2 },
  heroTitle: { fontSize: 26, lineHeight: 32, fontWeight: '800', textAlign: 'right' },
  heroTag: { marginTop: 6, paddingHorizontal: 12, paddingVertical: 3, borderRadius: 12, backgroundColor: colors.accent },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12 },
  tileCell: { width: '48%', flexGrow: 1 },
  tile: {
    minHeight: 92,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    overflow: 'hidden',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    boxShadow: glow.soft,
  },
  tileIcon: {
    width: 50,
    height: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  tileTitle: { fontSize: 16, lineHeight: 20, fontWeight: '800' },
  tileHint: { fontSize: 11, lineHeight: 15 },
  tileText: { paddingRight: 18 },
  tileArrow: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  live: { alignSelf: 'flex-start', paddingHorizontal: 6, borderRadius: 4, backgroundColor: '#E81E2A', marginBottom: 2 },
  liveText: { fontSize: 10, lineHeight: 14, fontWeight: '800' },
  more: { marginTop: 18 },
  moreTitle: { paddingHorizontal: 16, paddingBottom: 6 },
  liveGroup: { gap: 8 },
  liveCard: {
    width: 108,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.5)',
    backgroundColor: colors.surface,
  },
  liveRow: { gap: 10, paddingRight: 12 },
  liveName: { fontSize: 13, lineHeight: 17, fontWeight: '700', textAlign: 'center', minHeight: 34 },
  liveSoon: { fontSize: 11, lineHeight: 14 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.line },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: '#E81E2A' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  site: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginBottom: 8 },
  siteNumber: { width: 22, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  ticketHead: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10, gap: 2 },
  ticketTitle: { fontSize: 24, lineHeight: 30, fontWeight: '800' },
  searchInput: { flex: 1, minHeight: 48, color: colors.cream, fontSize: 15 },
  cityRow: { gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  posters: { gap: 10, paddingHorizontal: 12 },
  poster: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  posterArt: { width: 112, height: 168 },
  providers: { gap: 10, paddingHorizontal: 12 },
  provider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#121A33',
  },
  providerLogo: { width: 52, height: 52, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  providerImage: { width: '100%', height: '100%' },
  providerInitial: { fontSize: 22, fontWeight: '800' },
  note: { padding: 16 },
  clubsHeader: { padding: 12, gap: 12 },
  clubsBrand: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  clubSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  clubActions: { flexDirection: 'row', gap: 8 },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12 },
  categoryCell: { width: '31%', flexGrow: 1, maxWidth: '33%' },
  category: {
    alignItems: 'center',
    gap: 2,
    paddingBottom: 8,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.5)',
    backgroundColor: colors.surface,
    boxShadow: glow.soft,
  },
  categoryArt: { width: '100%', aspectRatio: 1.25, marginBottom: 4 },
  categoryName: { fontSize: 13, lineHeight: 17, fontWeight: '700', paddingHorizontal: 4, textAlign: 'center' },
  categoryMembers: { fontSize: 11, lineHeight: 14 },
  groupArt: { width: 46, height: 46, borderRadius: 10 },
  startGroup: { alignSelf: 'flex-start' },
  catHero: { height: 190, justifyContent: 'flex-end' },
  catHeroText: { padding: 16, alignItems: 'flex-end', gap: 2 },
  catBody: { padding: 12, gap: 12 },
  catStats: { flexDirection: 'row', paddingVertical: 10 },
  catStat: { flex: 1, alignItems: 'center', gap: 2 },
  statLine: { borderLeftWidth: 1, borderLeftColor: 'rgba(245, 184, 58, 0.4)' },
  catStatValue: { fontSize: 20, lineHeight: 26, fontWeight: '800' },
  stars: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12 },
  starCell: { width: '23%', flexGrow: 1, maxWidth: '25%' },
  starTile: { borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingBottom: 6 },
  starArt: { width: '100%', aspectRatio: 0.85 },
  starName: { fontSize: 12, lineHeight: 16, fontWeight: '700', textAlign: 'center', paddingHorizontal: 2, marginTop: 4 },
  starMembers: { fontSize: 10, lineHeight: 13, textAlign: 'center' },
  groupList: { gap: 0 },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
});
