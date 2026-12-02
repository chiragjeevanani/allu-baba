import { useNavigation, useRoute } from '@react-navigation/native';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import {
  Avatar,
  Button,
  Empty,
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
import { colors } from '../theme';
import { PersonRow } from './FeedScreens';
import { MyActions, ProfileHero, shareProfile } from './MyProfile';

const renderPost = ({ item }) => <PostCard post={item} />;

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
      <Row style={s.mainActions}>
        <Button
          kind={profile.follow_status ? 'secondary' : 'primary'}
          title={t(followText)}
          busy={follow.isPending}
          onPress={() => memberOnly(() => follow.mutate())}
          style={s.mainAction}
        />
        <Button
          kind="secondary"
          icon="share-2"
          title={t('me.share')}
          onPress={() => shareProfile(t, profile)}
          style={s.mainAction}
        />
      </Row>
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
    <ProfileHero
      profile={profile.data}
      actions={
        children ??
        (profile.data.is_me ? (
          <MyActions profile={profile.data} />
        ) : (
          <View style={s.others}>
            <OtherActions profile={profile.data} />
          </View>
        ))
      }
    />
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
  return <Profile id={user.id} />;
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
  mainActions: { gap: 10 },
  mainAction: { flex: 1, minHeight: 54, borderRadius: 27 },
  others: { gap: 10 },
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
