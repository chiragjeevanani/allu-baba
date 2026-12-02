import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { GoldCard, Logo, Pill, Verified } from '../components/brand';
import { FadeIn, Pressy, Wiggle } from '../components/motion';
import PagedList from '../components/PagedList';
import PostCard, { compact } from '../components/PostCard';
import { Art, Avatar, Button, Icon, Page, Txt } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useFormat, useGet, usePaged } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors, glow } from '../theme';

// My Profile and About Me, as the client sent them on 2 Dec 2026. Other members' profiles use the same top part.
// Matches module/user/pages/MyProfile.jsx on the website, so change both together.

const SITE = 'https://allu-baba.vercel.app';

/** Shares a link to a profile. */
export function shareProfile(t, profile) {
  Share.share({
    message: t('me.shareText', { name: profile.display_name, link: `${SITE}/u/${profile.username}` }),
  }).catch(() => {});
}

const Instagram = ({ size = 40 }) => (
  <View style={[s.brand, s.instagram, { width: size, height: size, borderRadius: size / 2 }]}>
    <Icon name="camera" size={size * 0.48} color="#fff" />
  </View>
);
const YouTube = ({ size = 40 }) => (
  <View style={[s.brand, s.youtube, { width: size, height: size, borderRadius: size / 2 }]}>
    <Icon name="play" size={size * 0.42} color="#fff" />
  </View>
);

function Stat({ icon, value, label, onPress, first }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      disabled={!onPress}
      onPress={onPress}
      style={[s.stat, !first && s.statLine]}
    >
      <Icon name={icon} size={22} color={colors.accent} />
      <Txt style={s.statValue} color={colors.cream}>
        {value}
      </Txt>
      <Txt kind="small" color={colors.ink} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/**
 * The top of a profile: photo, badge, logo, name, stats, fan clubs and social links.
 * actions are the buttons at the bottom, which differ for your own profile and someone else's.
 */
export function ProfileHero({ profile, actions }) {
  const { t, pick, user } = useApp();
  const navigation = useNavigation();
  const mine = profile.is_me;
  const upload = useAction(
    async asset => {
      const media = await api.upload(asset, 'avatar');
      return api.patch('/users/me', { avatar_media_id: media.id });
    },
    { refresh: ['/profiles', '/posts'] },
  );
  async function changePhoto() {
    const result = await launchImageLibrary({ mediaType: 'photo', maxWidth: 1024, maxHeight: 1024, quality: 0.85 });
    if (result.errorCode) Alert.alert(t('error.photos'));
    else if (result.assets?.[0]) upload.mutate(result.assets[0]);
  }
  const people = kind => (profile.can_view ? () => navigation.push('People', { id: profile.id, kind }) : undefined);
  const instagram = profile.links?.instagram;
  const youtube = profile.links?.youtube;
  const clubs = profile.clubs ?? [];
  const badge = profile.designation ? pick(profile.designation, 'name') : t('me.trueFan');

  return (
    <View style={s.hero}>
      {profile.avatar_url ? (
        <Image source={{ uri: profile.avatar_url }} blurRadius={18} style={s.heroBack} resizeMode="cover" />
      ) : null}
      <View style={s.heroShade} />

      <View style={s.top}>
        <View style={s.left}>
          <View style={s.ring}>
            <Avatar person={profile} size={124} />
            {mine && (
              <Pressy accessibilityRole="button" accessibilityLabel={t('me.changePhoto')} onPress={changePhoto} style={s.camera}>
                {upload.isPending ? <ActivityIndicator color={colors.cream} /> : <Icon name="camera" size={20} color={colors.cream} />}
              </Pressy>
            )}
          </View>
          <View style={s.badge}>
            <Wiggle>
              <Icon name="crown" size={18} color={colors.accent} />
            </Wiggle>
            <Txt style={s.badgeText} color={colors.accent} numberOfLines={2}>
              {badge}
            </Txt>
          </View>
        </View>
        <View style={s.right}>
          <Logo size={30} tagline="Fans • Connect • Celebrate" />
          <View style={s.nameRow}>
            <Txt style={s.name} color={colors.cream} numberOfLines={2} accessibilityRole="header">
              {profile.display_name}
            </Txt>
            {profile.verified && <Verified size={18} label={t('post.verified')} />}
          </View>
          <Txt kind="small" color={colors.muted} numberOfLines={1}>
            @{profile.username}
          </Txt>
          <View style={s.placeRow}>
            {profile.city ? (
              <View style={s.place}>
                <Icon name="map-pin" size={15} color={colors.cream} />
                <Txt kind="small" color={colors.cream} numberOfLines={1} style={s.shrink}>
                  {profile.city}
                </Txt>
              </View>
            ) : null}
            {mine && user?.status === 'active' && (
              <View style={s.active}>
                <View style={s.activeDot} />
                <Txt kind="small" color={colors.good} style={s.bold}>
                  {t('me.active')}
                </Txt>
              </View>
            )}
          </View>
        </View>
      </View>

      {profile.bio ? (
        <Txt style={s.quote} color={colors.cream}>
          “{profile.bio}” <Txt style={s.quote}>❤️</Txt>
        </Txt>
      ) : null}

      <GoldCard style={s.stats}>
        <Stat first icon="square-pen" value={compact(profile.posts)} label={t('profile.posts')} />
        <Stat icon="users-round" value={compact(profile.followers)} label={t('profile.followers')} onPress={people('followers')} />
        <Stat icon="user-check" value={compact(profile.following)} label={t('profile.following')} onPress={people('following')} />
        {mine ? (
          <Stat icon="coins" value={compact(user?.points_balance ?? 0)} label={t('me.coins')} onPress={() => navigation.navigate('Points')} />
        ) : (
          <Stat icon="star" value={clubs.length} label={t('me.clubs')} />
        )}
      </GoldCard>

      {clubs.length > 0 && (
        <GoldCard style={s.clubs}>
          <View style={s.clubsHead}>
            <Icon name="users-round" size={22} color={colors.accent} />
            <Txt kind="label" color={colors.cream} style={s.flex}>
              {t(mine ? 'me.myClubs' : 'me.theirClubs')}
            </Txt>
            {mine && (
              <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Clubs')} style={s.viewAll}>
                <Txt kind="small" color={colors.accent} style={s.bold}>
                  {t('home.viewAll')}
                </Txt>
                <Icon name="arrow-right" size={16} color={colors.accent} />
              </Pressy>
            )}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.clubList}>
            {clubs.map((club, i) => (
              <FadeIn key={club.id} index={i}>
                <Pressy accessibilityRole="button" onPress={() => navigation.navigate('Club', { id: club.id })} style={s.club}>
                  <Art url={club.photo_url} title={club.name} seed={club.id} bare style={s.clubArt} />
                  <Txt style={s.clubName} color={colors.cream} numberOfLines={2}>
                    {club.name}
                  </Txt>
                  <View style={s.member}>
                    <Txt style={s.memberText} color={colors.onAccent}>
                      {t('me.member')}
                    </Txt>
                    <Verified size={14} />
                  </View>
                </Pressy>
              </FadeIn>
            ))}
          </ScrollView>
        </GoldCard>
      )}

      {(mine || instagram || youtube) && (
        <Pressy
          accessibilityRole="button"
          onPress={() =>
            mine ? navigation.navigate('EditProfile') : openLink(instagram ?? youtube, t('error.link'))
          }
          scaleTo={0.98}
          style={s.social}
        >
          {(mine || instagram) && (
            <Pressable accessibilityRole="link" accessibilityLabel="Instagram" disabled={!instagram} onPress={() => openLink(instagram, t('error.link'))}>
              <Instagram />
            </Pressable>
          )}
          {(mine || youtube) && (
            <Pressable accessibilityRole="link" accessibilityLabel="YouTube" disabled={!youtube} onPress={() => openLink(youtube, t('error.link'))}>
              <YouTube />
            </Pressable>
          )}
          <View style={s.socialLine} />
          <View style={s.flex}>
            <Txt kind="label" color={colors.cream}>
              {t('me.social')}
            </Txt>
            <Txt kind="small" color={colors.muted} numberOfLines={1}>
              {t(mine ? 'me.socialHint' : 'me.socialOpen')}
            </Txt>
          </View>
          <Icon name="chevron-right" size={20} color={colors.cream} />
        </Pressy>
      )}

      {actions}
    </View>
  );
}

/** The buttons under your own profile. */
export function MyActions({ profile }) {
  const { t } = useApp();
  const navigation = useNavigation();
  return (
    <View style={s.actions}>
      <Button icon="pencil" title={t('profile.edit')} onPress={() => navigation.navigate('EditProfile')} style={s.action} />
      <Button kind="secondary" icon="share-2" title={t('me.share')} onPress={() => shareProfile(t, profile)} style={[s.action, s.shareButton]} />
    </View>
  );
}

const ABOUT = [
  [
    ['award', 'about.membership', 'about.membershipHint', 'Membership'],
    ['coins', 'about.coins', 'about.coinsHint', 'Points'],
  ],
  [
    ['bookmark', 'about.saved', 'about.savedHint', 'Saved'],
    ['send', 'about.posts', 'about.postsHint', 'MyPosts'],
    ['circle-play', 'about.videos', 'about.videosHint', 'MyVideos'],
    ['trophy', 'about.achievements', 'about.achievementsHint', 'Achievements'],
  ],
  [
    ['briefcase-business', 'about.applied', 'about.appliedHint', 'AppliedJobs'],
    ['megaphone', 'about.posted', 'about.postedHint', 'MyJobs'],
    ['user-plus', 'about.requests', 'about.requestsHint', 'FollowRequests'],
    ['settings', 'about.settings', 'about.settingsHint', 'Settings'],
  ],
];

/** About Me: your membership, then everything about your account, in groups. */
export function AboutMeScreen() {
  const { t, user, signOut } = useApp();
  const { date } = useFormat();
  const navigation = useNavigation();
  const leave = useAction(() => signOut());
  const plan = user.subscription;
  return (
    <Page>
      <GoldCard style={s.premium}>
        <View style={s.laurel}>
          <Wiggle>
            <Icon name="crown" size={40} color={colors.accent} />
          </Wiggle>
        </View>
        <View style={s.flex}>
          <Txt style={s.premiumTitle} color={colors.accent}>
            {plan ? t('about.premium') : t('about.free')}
          </Txt>
          <Txt kind="small" color={colors.cream}>
            {plan ? t('about.validTill', { date: date(plan.expires_at) }) : t('about.freeHint')}
          </Txt>
        </View>
        <Pill title={t(plan ? 'about.renew' : 'about.join')} onPress={() => navigation.navigate('Membership')} style={s.renew} />
      </GoldCard>
      {ABOUT.map((group, g) => (
        <GoldCard key={g} style={s.group}>
          {group.map(([icon, title, hint, screen], i) => (
            <Pressy
              key={screen}
              accessibilityRole="button"
              onPress={() => navigation.navigate(screen)}
              scaleTo={0.98}
              style={[s.row, i > 0 && s.rowLine]}
            >
              <Icon name={icon} size={30} color={colors.accent} />
              <View style={s.flex}>
                <Txt kind="label" color={colors.cream}>
                  {t(title)}
                </Txt>
                <Txt kind="small" color={screen === 'Points' ? colors.accent : colors.muted} numberOfLines={2}>
                  {t(hint, { n: (user.points_balance ?? 0).toLocaleString('en-IN') })}
                </Txt>
              </View>
              <Icon name="chevron-right" size={20} color={colors.cream} />
            </Pressy>
          ))}
        </GoldCard>
      ))}
      <Pressy accessibilityRole="button" onPress={() => leave.mutate()} style={s.logout}>
        {leave.isPending ? <ActivityIndicator color={colors.cream} /> : <Icon name="log-out" size={22} color={colors.cream} />}
        <Txt kind="label" color={colors.cream}>
          {t('about.logout')}
        </Txt>
      </Pressy>
    </Page>
  );
}

const renderPost = ({ item }) => <PostCard post={item} />;

export function MyPostsScreen() {
  const { t, user } = useApp();
  return <PagedList result={usePaged(`/profiles/${user.id}/posts`)} gap={false} renderItem={renderPost} empty={t('profile.noPosts')} />;
}

export function MyVideosScreen() {
  const { t, user } = useApp();
  return <PagedList result={usePaged(`/profiles/${user.id}/posts`, { kind: 'video' })} gap={false} renderItem={renderPost} empty={t('videos.empty')} />;
}

/** Badges worked out from what the member has done. */
export function AchievementsScreen() {
  const { t, user } = useApp();
  const profile = useGet(`/profiles/${user.id}`).data;
  const bookings = usePaged('/fan-of-the-day/bookings').data?.pages.flatMap(p => p.items) ?? [];
  const list = [
    ['party-popper', 'ach.joined', true],
    ['square-pen', 'ach.firstPost', user.posts >= 1],
    ['flame', 'ach.posts10', user.posts >= 10],
    ['users-round', 'ach.club', (profile?.clubs?.length ?? 0) > 0],
    ['star', 'ach.followers10', user.followers >= 10],
    ['badge-check', 'ach.verified', Boolean(user.subscription?.verified_badge)],
    ['coins', 'ach.coins', (user.points_balance ?? 0) >= 500],
    ['trophy', 'ach.fotd', bookings.some(b => ['confirmed', 'completed'].includes(b.status))],
  ];
  const earned = list.filter(([, , on]) => on).length;
  return (
    <Page>
      <Txt kind="label" color={colors.accent}>
        {t('ach.earned', { n: earned, total: list.length })}
      </Txt>
      <View style={s.achievements}>
        {list.map(([icon, key, on], i) => (
          <FadeIn key={key} index={i} style={s.achievementCell}>
            <GoldCard style={[s.achievement, !on && s.locked]}>
              <View style={[s.medal, on && s.medalOn]}>
                <Icon name={on ? icon : 'lock'} size={26} color={on ? colors.onAccent : colors.muted} />
              </View>
              <Txt kind="label" color={on ? colors.cream : colors.muted} style={s.centerText}>
                {t(key)}
              </Txt>
              <Txt kind="small" color={colors.muted} style={s.centerText}>
                {t(`${key}Hint`)}
              </Txt>
            </GoldCard>
          </FadeIn>
        ))}
      </View>
    </Page>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  shrink: { flexShrink: 1 },
  centerText: { textAlign: 'center' },
  hero: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 14, gap: 12, overflow: 'hidden' },
  heroBack: { position: 'absolute', top: 0, left: 0, right: 0, height: 260, opacity: 0.35 },
  heroShade: { position: 'absolute', top: 160, left: 0, right: 0, height: 100, backgroundColor: 'rgba(11, 8, 5, 0.4)' },
  top: { flexDirection: 'row', gap: 12 },
  left: { alignItems: 'center', gap: 10 },
  ring: { padding: 3, borderRadius: 70, borderWidth: 3, borderColor: colors.accent, boxShadow: glow.strong },
  camera: {
    position: 'absolute',
    right: -2,
    bottom: 2,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: '#1F1810',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    maxWidth: 160,
    paddingVertical: 4,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: 'rgba(11, 8, 5, 0.6)',
    boxShadow: glow.soft,
  },
  badgeText: { flexShrink: 1, fontSize: 14, lineHeight: 18, fontWeight: '700' },
  right: { flex: 1, gap: 2, paddingTop: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  name: { flexShrink: 1, fontSize: 22, lineHeight: 28, fontWeight: '700' },
  placeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  place: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  active: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.good,
    backgroundColor: 'rgba(76, 208, 125, 0.12)',
  },
  activeDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.good },
  quote: { fontSize: 17, lineHeight: 25, fontStyle: 'italic', textAlign: 'center' },
  stats: { flexDirection: 'row', paddingVertical: 12, borderRadius: 22 },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statLine: { borderLeftWidth: 1, borderLeftColor: 'rgba(245, 184, 58, 0.4)' },
  statValue: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  clubs: { padding: 12, gap: 10, borderColor: 'rgba(245, 184, 58, 0.6)' },
  clubsHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  clubList: { gap: 8 },
  club: {
    width: 104,
    alignItems: 'center',
    gap: 4,
    paddingBottom: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
    overflow: 'hidden',
  },
  clubArt: { width: '100%', height: 74 },
  clubName: { fontSize: 12, lineHeight: 15, fontWeight: '600', textAlign: 'center', minHeight: 30, paddingHorizontal: 4 },
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 10,
    paddingRight: 3,
    paddingVertical: 2,
    borderRadius: 12,
    backgroundColor: colors.accent,
  },
  memberText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  social: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    boxShadow: glow.soft,
  },
  brand: { alignItems: 'center', justifyContent: 'center' },
  instagram: { backgroundColor: '#D62976' },
  youtube: { backgroundColor: '#FF0000' },
  socialLine: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1, minHeight: 54, borderRadius: 27 },
  shareButton: { borderColor: colors.accent, borderWidth: 2 },
  premium: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: '#1F1608',
    boxShadow: glow.strong,
  },
  laurel: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(245, 184, 58, 0.5)',
  },
  premiumTitle: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  renew: { minHeight: 40, paddingHorizontal: 18, borderRadius: 20 },
  group: { overflow: 'hidden', borderRadius: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, paddingHorizontal: 16, paddingVertical: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.line },
  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 56,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#8B5CF6',
    backgroundColor: '#3B1F66',
  },
  achievements: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  achievementCell: { width: '47%', flexGrow: 1 },
  achievement: { alignItems: 'center', gap: 6, padding: 14, minHeight: 170 },
  locked: { opacity: 0.6, boxShadow: 'none' },
  medal: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  medalOn: { backgroundColor: colors.accent, borderColor: colors.accentLight, boxShadow: glow.soft },
});
