import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import {
  Avatar,
  Button,
  Choices,
  Empty,
  Field,
  Icon,
  Loading,
  MenuItem,
  Page,
  Problem,
  Row,
  Toggle,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useGet, useMemberOnly, usePaged } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors } from '../theme';
import {
  SocialFields,
  StarPicker,
  useFavouriteOptions,
  withCurrent,
} from './AuthScreens';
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

export function EditProfileScreen() {
  const { t, user, setUser, languages, pick } = useApp();
  const navigation = useNavigation();
  const options = useFavouriteOptions();
  const categories = useGet('/jobs/categories').data?.items ?? [];
  const ids = list => list.map(item => item.id);
  const named = list =>
    list.map(item => ({ id: item.id, name: pick(item, 'name') }));
  const [photo, setPhoto] = useState(user.avatar_url);
  const [form, setForm] = useState({
    display_name: user.display_name,
    username: user.username,
    bio: user.bio,
    city: user.city,
    gender: user.gender ?? '',
    preferred_language: user.preferred_language,
    interests: user.interests.join(', '),
    avatar_media_id: user.avatar_media_id,
    show_city: user.show_city,
    is_private: user.is_private,
    celebrity_ids: ids(user.favourite_celebrities),
    movie_ids: ids(user.favourite_movies),
    genre_ids: ids(user.favourite_genres),
    job_category_ids: user.job_category_ids,
    fan_of_celebrity_id: user.fan_of_celebrity_id ?? '',
    instagram_url: user.instagram_url ?? '',
    youtube_url: user.youtube_url ?? '',
  });
  const set = key => value =>
    setForm(current => ({ ...current, [key]: value }));

  const upload = useAction(asset => api.upload(asset, 'avatar'), {
    onSuccess: media => {
      set('avatar_media_id')(media.id);
      setPhoto(media.url);
    },
  });
  async function choosePhoto() {
    const result = await launchImageLibrary({
      mediaType: 'photo',
      maxWidth: 1024,
      maxHeight: 1024,
      quality: 0.85,
    });
    if (result.errorCode) Alert.alert(t('error.photos'));
    else if (result.assets?.[0]) upload.mutate(result.assets[0]);
  }
  const save = useAction(
    () =>
      api.patch('/users/me', {
        ...form,
        gender: form.gender || null,
        fan_of_celebrity_id: form.fan_of_celebrity_id || undefined,
        interests: form.interests
          .split(',')
          .map(x => x.trim())
          .filter(Boolean)
          .slice(0, 15),
      }),
    {
      refresh: ['/profiles', '/posts'],
      onSuccess: updated => {
        setUser(updated);
        navigation.goBack();
      },
    },
  );

  return (
    <Page>
      <Row>
        <Avatar
          person={{ display_name: form.display_name, avatar_url: photo }}
          size={76}
        />
        <View style={s.photoButtons}>
          <Button
            kind="secondary"
            title={t('profile.photo')}
            busy={upload.isPending}
            onPress={choosePhoto}
          />
          {photo && (
            <Button
              kind="secondary"
              title={t('common.remove')}
              onPress={() => {
                set('avatar_media_id')(null);
                setPhoto(null);
              }}
            />
          )}
        </View>
      </Row>
      <Field
        label={t('profile.name')}
        value={form.display_name}
        onChangeText={set('display_name')}
        maxLength={60}
      />
      <Field
        label={t('profile.username')}
        value={form.username}
        onChangeText={set('username')}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={30}
      />
      <Field
        label={t('profile.bio')}
        value={form.bio}
        onChangeText={set('bio')}
        multiline
        maxLength={300}
      />
      <Field
        label={t('profile.city')}
        value={form.city}
        onChangeText={set('city')}
        maxLength={80}
      />
      <Toggle
        label={t('profile.showCity')}
        value={form.show_city}
        onChange={set('show_city')}
      />
      <Toggle
        label={t('profile.makePrivate')}
        hint={t('profile.makePrivateHint')}
        value={form.is_private}
        onChange={set('is_private')}
      />
      <Choices
        label={t('profile.language')}
        options={languages.map(l => ({ id: l.code, name: l.native_name }))}
        value={form.preferred_language}
        onChange={set('preferred_language')}
      />
      <Choices
        optional
        label={`${t('profile.gender')} (${t('common.optional')})`}
        options={['female', 'male', 'other', 'undisclosed'].map(id => ({
          id,
          name: t(`gender.${id}`),
        }))}
        value={form.gender}
        onChange={set('gender')}
      />
      <StarPicker
        value={form.fan_of_celebrity_id}
        onChange={set('fan_of_celebrity_id')}
      />
      <SocialFields form={form} set={set} />
      <Choices
        label={t('profile.stars')}
        options={withCurrent(
          options.celebrities,
          named(user.favourite_celebrities),
        )}
        value={form.celebrity_ids}
        onChange={set('celebrity_ids')}
      />
      <Choices
        label={t('profile.movies')}
        options={withCurrent(options.movies, named(user.favourite_movies))}
        value={form.movie_ids}
        onChange={set('movie_ids')}
      />
      <Choices
        label={t('profile.genres')}
        options={withCurrent(options.genres, named(user.favourite_genres))}
        value={form.genre_ids}
        onChange={set('genre_ids')}
      />
      <Field
        label={t('profile.interests')}
        value={form.interests}
        onChangeText={set('interests')}
        hint={t('profile.interestsHint')}
      />
      <Choices
        label={t('profile.jobAlerts')}
        options={named(categories)}
        value={form.job_category_ids}
        onChange={set('job_category_ids')}
      />
      <Button
        title={t('common.save')}
        busy={save.isPending}
        disabled={upload.isPending || form.display_name.trim().length < 2}
        onPress={() => save.mutate()}
      />
    </Page>
  );
}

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
