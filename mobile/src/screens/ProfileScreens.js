import { useNavigation, useRoute } from '@react-navigation/native';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import {
  Avatar,
  Button,
  Empty,
  Icon,
  Loading,
  MenuItem,
  Page,
  Problem,
  Row,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useGet, useMemberOnly, usePaged } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors } from '../theme';
import { PersonRow } from './FeedScreens';

const renderPost = ({ item }) => <PostCard post={item} />;

function Count({ value, label, onPress }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      disabled={!onPress}
      onPress={onPress}
      style={s.count}
    >
      <Txt kind="heading">{value}</Txt>
      <Txt kind="small" color={colors.muted}>
        {label}
      </Txt>
    </Pressable>
  );
}

function ProfileHeader({ profile, children }) {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  const people = kind =>
    profile.can_view
      ? () => navigation.push('People', { id: profile.id, kind })
      : undefined;
  const favourites = [
    ...(profile.favourite_celebrities ?? []),
    ...(profile.favourite_movies ?? []),
    ...(profile.favourite_genres ?? []),
  ].map(item => pick(item, 'name'));
  const interests = [...favourites, ...(profile.interests ?? [])];
  return (
    <View style={s.header}>
      <Row style={s.headerTop}>
        <Avatar person={profile} size={76} />
        <View style={s.flex}>
          <Txt kind="title" accessibilityRole="header">
            {profile.display_name}
          </Txt>
          <Txt color={colors.muted}>@{profile.username}</Txt>
          {profile.city ? <Txt color={colors.muted}>{profile.city}</Txt> : null}
        </View>
      </Row>
      {profile.plan && (
        <Row>
          <Icon name="crown" size={18} color={colors.wait} />
          <Txt kind="small" color={colors.wait}>
            {t('profile.plan', { plan: pick(profile.plan, 'name') })}
          </Txt>
        </Row>
      )}
      {profile.fan_of && (
        <Pressable
          accessibilityRole="button"
          disabled={!profile.fan_of.club_id}
          onPress={() =>
            navigation.navigate('Club', { id: profile.fan_of.club_id })
          }
          style={s.fanOf}
        >
          <Icon name="star" size={18} color={colors.onAccent} />
          <Txt kind="label" color={colors.onAccent}>
            {t('profile.fanOf', { name: pick(profile.fan_of, 'name') })}
          </Txt>
        </Pressable>
      )}
      {profile.bio ? <Txt>{profile.bio}</Txt> : null}
      {(profile.links?.instagram ||
        profile.links?.youtube ||
        profile.instagram_url ||
        profile.youtube_url) && (
        <Row style={s.links}>
          {[
            [
              'instagram',
              profile.links?.instagram ?? profile.instagram_url,
              'camera',
            ],
            [
              'youtube',
              profile.links?.youtube ?? profile.youtube_url,
              'circle-play',
            ],
          ]
            .filter(([, url]) => url)
            .map(([name, url, icon]) => (
              <Button
                key={name}
                kind="secondary"
                icon={icon}
                title={t(`profile.${name}`)}
                onPress={() => openLink(url, t('error.link'))}
              />
            ))}
        </Row>
      )}
      <Row style={s.counts}>
        <Count value={profile.posts} label={t('profile.posts')} />
        <Count
          value={profile.followers}
          label={t('profile.followers')}
          onPress={people('followers')}
        />
        <Count
          value={profile.following}
          label={t('profile.following')}
          onPress={people('following')}
        />
      </Row>
      {interests.length > 0 && (
        <View>
          <Txt kind="label">{t('profile.favourites')}</Txt>
          <Txt color={colors.muted}>{interests.join(', ')}</Txt>
        </View>
      )}
      {profile.clubs?.length > 0 && (
        <View>
          <Txt kind="label">{t('tabs.Clubs')}</Txt>
          {profile.clubs.map(club => (
            <Pressable
              key={club.id}
              accessibilityRole="button"
              style={s.club}
              onPress={() => navigation.navigate('Club', { id: club.id })}
            >
              <Txt color={colors.accent}>{club.name}</Txt>
            </Pressable>
          ))}
        </View>
      )}
      {children}
    </View>
  );
}

function OtherActions({ profile }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const refresh = ['/profiles', '/posts'];
  const follow = useAction(
    () =>
      profile.follow_status
        ? api.del(`/follows/${profile.id}`)
        : api.put(`/follows/${profile.id}`),
    { refresh },
  );
  const block = useAction(() => api.put(`/follows/blocked/${profile.id}`), {
    refresh: [...refresh, '/follows', '/fan-of-the-day'],
    onSuccess: () => navigation.goBack(),
  });
  const confirmBlock = () =>
    Alert.alert(t('profile.block'), t('profile.blockHint'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('profile.block'),
        style: 'destructive',
        onPress: () => block.mutate(),
      },
    ]);
  const followText =
    { accepted: 'profile.unfollow', pending: 'profile.requested' }[
      profile.follow_status
    ] ?? 'profile.follow';
  return (
    <>
      <Button
        kind={profile.follow_status ? 'secondary' : 'primary'}
        title={t(followText)}
        busy={follow.isPending}
        onPress={() => memberOnly(() => follow.mutate())}
      />
      <Row style={s.wrap}>
        <Button
          kind="secondary"
          title={t('profile.block')}
          onPress={() => memberOnly(confirmBlock)}
        />
        <Button
          kind="secondary"
          icon="flag"
          title={t('report.title')}
          onPress={() =>
            memberOnly(() =>
              navigation.navigate('Report', {
                type: 'profile',
                id: profile.id,
              }),
            )
          }
        />
      </Row>
    </>
  );
}

function Profile({ id, children }) {
  const { t } = useApp();
  const profile = useGet(`/profiles/${id}`);
  const posts = usePaged(
    `/profiles/${id}/posts`,
    {},
    { enabled: Boolean(profile.data?.can_view) },
  );
  if (profile.isPending) return <Loading />;
  if (profile.error)
    return <Problem error={profile.error} onRetry={profile.refetch} />;
  const header = (
    <ProfileHeader profile={profile.data}>
      {children ??
        (!profile.data.is_me && <OtherActions profile={profile.data} />)}
    </ProfileHeader>
  );
  if (!profile.data.can_view) {
    return (
      <Page result={profile} style={s.noPadding}>
        {header}
        <Empty text={t('profile.private')} />
      </Page>
    );
  }
  return (
    <PagedList
      result={posts}
      gap={false}
      renderItem={renderPost}
      header={header}
      empty={t('profile.noPosts')}
    />
  );
}

export const ProfileScreen = () => <Profile id={useRoute().params.id} />;

export function MeScreen() {
  const { t, user, ready } = useApp();
  const navigation = useNavigation();
  if (!ready) {
    return (
      <Page style={s.noPadding}>
        <Empty text={t('auth.guest')}>
          <Button
            title={t('auth.signIn')}
            onPress={() => navigation.navigate('Login')}
          />
        </Empty>
        <MenuItem
          icon="settings"
          title={t('settings.title')}
          onPress={() => navigation.navigate('Settings')}
        />
      </Page>
    );
  }
  const item = (icon, title, screen, detail) => (
    <MenuItem
      icon={icon}
      title={t(title)}
      detail={detail}
      onPress={() => navigation.navigate(screen)}
    />
  );
  return (
    <Profile id={user.id}>
      <Button
        kind="secondary"
        icon="square-pen"
        title={t('profile.edit')}
        onPress={() => navigation.navigate('EditProfile')}
      />
      <View style={s.menu}>
        {item('users-round', 'profile.requests', 'FollowRequests')}
        {item('bookmark', 'post.saved', 'Saved')}
        {item('crown', 'membership.title', 'Membership')}
        {item('gift', 'points.title', 'Points')}
        {item('briefcase', 'jobs.mine', 'MyJobs')}
        {item('settings', 'settings.title', 'Settings')}
      </View>
    </Profile>
  );
}

export function PeopleScreen() {
  const { t } = useApp();
  const { id, kind } = useRoute().params;
  return (
    <PagedList
      result={usePaged(`/profiles/${id}/${kind}`)}
      gap={false}
      empty={t('people.empty')}
      renderItem={({ item }) => <PersonRow person={item} />}
    />
  );
}

export function FollowRequestsScreen() {
  const { t } = useApp();
  const answer = useAction(
    ({ id, accept }) => api.post(`/follows/requests/${id}`, { accept }),
    {
      refresh: ['/follows/requests', '/profiles'],
    },
  );
  return (
    <PagedList
      result={usePaged('/follows/requests')}
      gap={false}
      empty={t('people.noRequests')}
      renderItem={({ item }) => (
        <View>
          <PersonRow person={item} />
          <Row style={s.answer}>
            <Button
              title={t('common.accept')}
              disabled={answer.isPending}
              onPress={() => answer.mutate({ id: item.id, accept: true })}
            />
            <Button
              kind="secondary"
              title={t('common.decline')}
              disabled={answer.isPending}
              onPress={() => answer.mutate({ id: item.id, accept: false })}
            />
          </Row>
        </View>
      )}
    />
  );
}

export function BlockedScreen() {
  const { t } = useApp();
  const unblock = useAction(id => api.del(`/follows/blocked/${id}`), {
    refresh: ['/follows/blocked', '/posts', '/profiles'],
  });
  return (
    <PagedList
      result={usePaged('/follows/blocked')}
      gap={false}
      padded
      empty={t('people.noBlocked')}
      renderItem={({ item }) => (
        <Row style={s.blocked}>
          <Avatar person={item} />
          <Txt style={s.flex}>{item.display_name}</Txt>
          <Button
            kind="secondary"
            title={t('profile.unblock')}
            disabled={unblock.isPending}
            onPress={() => unblock.mutate(item.id)}
          />
        </Row>
      )}
    />
  );
}

export { EditProfileScreen } from './ProfileForm';

const s = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flexWrap: 'wrap' },
  noPadding: { padding: 0 },
  header: {
    padding: 16,
    gap: 14,
    marginBottom: 10,
    backgroundColor: colors.surface,
  },
  headerTop: { gap: 16 },
  fanOf: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: colors.accent,
  },
  links: { flexWrap: 'wrap' },
  counts: { gap: 4 },
  count: { minWidth: 92, minHeight: 52, justifyContent: 'center' },
  club: { minHeight: 44, justifyContent: 'center' },
  menu: {
    marginHorizontal: -16,
    marginBottom: -16,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  answer: { padding: 12, paddingLeft: 70, backgroundColor: colors.surface },
  blocked: { paddingVertical: 8 },
  photoButtons: { flex: 1, gap: 8 },
});
